/**
 * services/AudioManager.ts
 *
 * Framework-agnostic audio layer on the Web Audio API. A single instance owns
 * the AudioContext, gates playback on the user's settings, and cross-fades
 * ambient beds. It is pure presentation — it never reads or writes game state
 * or the engine.
 *
 * Two independent layers:
 *   - SFX: fire-and-forget one-shots, decoded once and played from game-event
 *     emission points.
 *   - Ambient: a looping location "bed" plus an optional weather layer on top,
 *     both cross-faded on change. Each streams from an <audio> element through
 *     its own GainNode, so a long file is never decoded whole and fades are
 *     gain ramps (an element's own volume is read-only on iOS).
 */

import { AMBIENT_BEDS, WEATHER_LAYERS, SFX_FILES, SFX_TRIM, type SfxId } from './audioManifest';

const FADE_S = 1.2;
// The Act 0 prototype's mix: beds well under the prose, one-shots at about half
// the bed (docs/audio-prompts.md).
const BED_VOLUME = 0.35;
const SFX_VOLUME = BED_VOLUME * 0.5;

/** A looping layer: a streamed <audio> element through its own gain. */
interface Layer { key: string; el: HTMLAudioElement; gain: GainNode }
/** The front page's sound on its way out. */
interface Cover { rain: Layer; music: Layer }

class AudioManager {
  private ctx: AudioContext | null = null;
  private sfxEnabled = false;
  private ambientEnabled = false;
  private sfxBuffers = new Map<SfxId, Promise<AudioBuffer>>();
  /** One-shots sounding now, so turning effects off silences them. */
  private playing = new Set<AudioBufferSourceNode>();
  private bed: Layer | null = null;
  private weather: Layer | null = null;
  private cover: Promise<Cover | null> = Promise.resolve(null);

  /** Made on first use; one made before the first gesture starts suspended until unlock(). */
  private context(): AudioContext {
    return (this.ctx ??= new AudioContext());
  }

  /** Call on the first user gesture to satisfy browser autoplay policy. */
  unlock(): void {
    const ctx = this.context();
    if (ctx.state === 'suspended') void ctx.resume();
    // A bed started before the first gesture (ambient remembered as on) was refused: start it now.
    for (const layer of [this.bed, this.weather]) if (layer?.el.paused) void layer.el.play().catch(() => {});
  }

  setEnabled({ sfx, ambient }: { sfx: boolean; ambient: boolean }): void {
    this.sfxEnabled = sfx;
    this.ambientEnabled = ambient;
    if (!sfx) this.playing.forEach(source => source.stop());
    if (!ambient) this.stopAmbient();
  }

  /** Play a one-shot, optionally after a delay so it lands with the prose it belongs to. */
  playSfx(id: SfxId, delayMs = 0): void {
    if (delayMs > 0) { window.setTimeout(() => this.playSfx(id), delayMs); return; }
    const file = SFX_FILES[id];
    // Before the first gesture a one-shot would wait in the suspended context and land late: drop it.
    if (!this.sfxEnabled || !file || this.ctx?.state !== 'running') return;
    const ctx = this.ctx;
    let buffer = this.sfxBuffers.get(id);
    if (!buffer) {
      buffer = fetch(file).then(r => r.arrayBuffer()).then(b => ctx.decodeAudioData(b));
      this.sfxBuffers.set(id, buffer);
    }
    buffer.then(buf => {
      if (!this.sfxEnabled) return;
      const source = ctx.createBufferSource();
      source.buffer = buf;
      const gain = ctx.createGain();
      gain.gain.value = SFX_VOLUME * (SFX_TRIM[id] ?? 1);
      source.connect(gain).connect(ctx.destination);
      source.onended = () => this.playing.delete(source);
      this.playing.add(source);
      source.start();
    }).catch(() => this.sfxBuffers.delete(id));
  }

  /** Cross-fade to the bed and weather layer the Story names (PlayerView.ambience). An unknown or null id is silent. */
  setAmbient(bed: string | null, weather: string | null): void {
    if (!this.ambientEnabled) return;
    const file = bed ? AMBIENT_BEDS[bed] : undefined;
    this.bed = this.swap(this.bed, file ? { key: file, file, volume: BED_VOLUME } : null);
    const layer = weather ? WEATHER_LAYERS[weather] : undefined;
    // `volume` lets one file serve several intensities, so it is part of the key.
    this.weather = this.swap(this.weather, layer ? { key: `${weather}:${layer.volume}`, ...layer } : null);
  }

  /**
   * Take over the front page's rain and music as the player goes in, so they sink instead of stopping. In fog they
   * also turn muffled, as if heard from indoors. Music the browser had refused until this press starts here.
   */
  takeCover(rainEl: HTMLAudioElement, musicEl: HTMLAudioElement, fog: boolean): void {
    this.cover = (async () => {
      const wasSilent = musicEl.paused;
      // The game's own ambient sound is off: the front page's does not follow the player in.
      if (wasSilent && !this.ambientEnabled) return null;
      const ctx = this.context();
      if (ctx.state !== 'running') await Promise.race([ctx.resume(), new Promise(r => window.setTimeout(r, 500))]);
      if (ctx.state !== 'running') { rainEl.pause(); musicEl.pause(); return null; }
      const muffle = ctx.createBiquadFilter();
      muffle.type = 'lowpass';
      muffle.frequency.setValueAtTime(20000, ctx.currentTime);
      if (fog) muffle.frequency.exponentialRampToValueAtTime(700, ctx.currentTime + 2.6);
      muffle.connect(ctx.destination);
      const layer = (key: string, el: HTMLAudioElement): Layer => {
        const gain = ctx.createGain();
        gain.gain.value = wasSilent ? 0 : 1; // on top of the element's own volume
        ctx.createMediaElementSource(el).connect(gain).connect(muffle);
        if (el.paused) void el.play().catch(() => {});
        return { key, el, gain };
      };
      const cover = { rain: layer('cover-rain', rainEl), music: layer('cover-music', musicEl) };
      if (this.ambientEnabled) {
        this.ramp(cover.rain.gain, 0.25, fog ? 2.5 : 1);
        this.ramp(cover.music.gain, 0.55, fog ? 2.5 : 1);
      } else {
        this.fadeOut(cover.rain);
        this.fadeOut(cover.music);
      }
      return cover;
    })();
  }

  /** The game is in view: the rain goes, and the music sinks away under the first lines. */
  settleCover(): void {
    void this.cover.then(c => { if (c) { this.fadeOut(c.rain, 1.5); this.fadeOut(c.music, 9); } });
  }

  /** Whatever is left of the front page's sound, out now. */
  stopCover(): void {
    void this.cover.then(c => { if (c) { this.fadeOut(c.rain); this.fadeOut(c.music); } });
    this.cover = Promise.resolve(null);
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  private swap(current: Layer | null, next: { key: string; file: string; volume: number } | null): Layer | null {
    if (next && current?.key === next.key) {
      // Same layer: restore its level after a dip or a curtain fade.
      this.ramp(current.gain, next.volume);
      return current;
    }
    if (current) this.fadeOut(current);
    return next ? this.fadeIn(next.key, next.file, next.volume) : null;
  }

  private stopAmbient(): void {
    if (this.bed) this.fadeOut(this.bed);
    if (this.weather) this.fadeOut(this.weather);
    this.bed = this.weather = null;
  }

  private fadeIn(key: string, file: string, volume: number): Layer {
    const ctx = this.context();
    const el = new Audio(file);
    el.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    ctx.createMediaElementSource(el).connect(gain).connect(ctx.destination);
    void el.play().catch(() => {}); // refused before the first gesture; unlock() retries
    this.ramp(gain, volume);
    return { key, el, gain };
  }

  private fadeOut(layer: Layer, seconds = FADE_S): void {
    this.ramp(layer.gain, 0, seconds);
    window.setTimeout(() => { layer.el.pause(); layer.gain.disconnect(); }, seconds * 1000);
  }

  private ramp(gain: GainNode, to: number, seconds = FADE_S): void {
    const now = this.context().currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(to, now + seconds);
  }
}

export const audioManager = new AudioManager();
