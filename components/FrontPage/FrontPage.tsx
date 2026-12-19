import React, { useCallback, useEffect, useRef, useState } from 'react';
import { WEATHER_LAYERS } from '../../services/audioManifest';
import { createStreetPainter } from './street';
import styles from './FrontPage.module.css';

const soundLabels = {
  starting: 'Starting sound…',
  playing: 'Sound on',
  muted: 'Sound off',
  blocked: 'Enable sound',
  failed: 'Retry sound',
};

const SoundControl: React.FC = () => {
  const [status, setStatus] = useState<keyof typeof soundLabels>('starting');
  const tracks = useRef<HTMLAudioElement[]>([]);

  const start = useCallback(async () => {
    const current = tracks.current;
    setStatus('starting');
    try {
      await Promise.all(current.map(track => track.play()));
      if (tracks.current === current) setStatus('playing');
    } catch (error) {
      if (tracks.current !== current) return;
      current.forEach(track => track.pause());
      setStatus(error instanceof DOMException && error.name === 'NotAllowedError' ? 'blocked' : 'failed');
    }
  }, []);

  useEffect(() => {
    const rain = new Audio(WEATHER_LAYERS.rain_light.file);
    const music = new Audio('/front-page/shadows-of-baker-street.mp3');
    rain.volume = 0.35;
    music.volume = 0.38;
    rain.loop = music.loop = true;
    tracks.current = [rain, music];
    start();
    return () => {
      tracks.current = [];
      rain.pause();
      music.pause();
    };
  }, [start]);

  // If autoplay was blocked, retry on the first interaction with the cover.
  // The sound button handles its own click and Play leaves this screen.
  useEffect(() => {
    if (status !== 'blocked') return;
    const unlock = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent && event.key === 'Tab') return;
      if (event.target instanceof Element && event.target.closest('button')) return;
      start();
    };
    document.addEventListener('click', unlock);
    document.addEventListener('keydown', unlock);
    return () => {
      document.removeEventListener('click', unlock);
      document.removeEventListener('keydown', unlock);
    };
  }, [status, start]);

  const playing = status === 'playing';
  const toggle = () => {
    if (!playing) return start();
    tracks.current.forEach(track => track.pause());
    setStatus('muted');
  };

  return (
    <>
      <button type="button" aria-label="Ambient sound" aria-pressed={playing}
        title={soundLabels[status]} disabled={status === 'starting'} onClick={toggle}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M2 9h4l6-5v16l-6-5H2z" />
          <path d={playing ? 'M16 8q4 4 0 8m3-11q7 7 0 14' : 'm16 9 6 6m0-6-6 6'} />
        </svg>
        <span>{soundLabels[status]}</span>
      </button>
      {status === 'failed' && (
        <span className={styles.error} role="status">Couldn’t play the rain and music. Try again.</span>
      )}
    </>
  );
};

const Street: React.FC<{ moving: boolean }> = ({ moving }) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const painter = useRef<ReturnType<typeof createStreetPainter> | null>(null);
  const elapsed = useRef(0);

  useEffect(() => {
    if (!moving) return;
    const ctx = canvas.current.getContext('2d');
    if (!ctx) return;
    const draw = painter.current ??= createStreetPainter(ctx);
    let frame: number;
    let lastTime = performance.now();
    const paint = (now: number) => {
      frame = requestAnimationFrame(paint);
      if (now - lastTime < 1000 / 30 - 1) return;
      elapsed.current += Math.min(now - lastTime, 80) / 1000;
      lastTime = now;
      draw(elapsed.current);
    };
    frame = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(frame);
  }, [moving]);

  return (
    <div className={styles.street}>
      <div className={styles.plate}>
        <img src="/front-page/whitechapel.webp" width="1672" height="941"
          alt="Watson stands beneath a gas lamp, medical bag in hand, as Holmes strides ahead into the Whitechapel fog." />
        <canvas ref={canvas} width="1072" height="941" aria-hidden="true" />
      </div>
    </div>
  );
};

export const FrontPage: React.FC<{ onPlay: () => void }> = ({ onPlay }) => {
  const [motion, setMotion] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [visible, setVisible] = useState(() => !document.hidden);
  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setMotion(!preference.matches);
    const onVisibility = () => setVisible(!document.hidden);
    preference.addEventListener('change', onChange);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      preference.removeEventListener('change', onChange);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const motionLabel = motion ? 'Pause motion' : 'Resume motion';
  return (
    <main className={styles.page}>
      <Street moving={motion && visible} />
      <header>
        <div className={styles.date}>
          <svg viewBox="0 0 48 56" aria-hidden="true">
            <path d="M13 41C20 24 31 13 42 4M18 31Q18 21 24 14L25 19 27 11Q35 4 46 2L42 13 36 16 41 15Q38 23 32 25L27 26 32 27Q26 32 18 32" />
            <path d="M7 39h13v4l5 4v6H2v-6l5-4zm0 4h13M2 48h23M7 50h13m9 3h13M31 11l-3 8m11-9-7 4m3 6-8 3m-1 5-5 1" />
          </svg>
          London, 1888
        </div>
        <div className={styles.controls}>
          <button type="button" aria-label="Street animation" aria-pressed={motion}
            title={motionLabel} onClick={() => setMotion(value => !value)}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              {motion ? <path d="M8 5v14m8-14v14" strokeWidth="3" /> : <path d="M6 4l13 8-13 8z" />}
            </svg>
            <span>{motionLabel}</span>
          </button>
          <SoundControl />
        </div>
      </header>
      <div className={styles.cover}>
        <h1>
          <span className={styles.title}><span>London</span> <span>Bleeds</span></span>
          The Whitechapel Diaries
        </h1>
        <p>Play as Dr Watson alongside Sherlock Holmes in a dark text adventure set during the Whitechapel murders.</p>
        <button type="button" className={styles.play} onClick={onPlay}>Play the game</button>
      </div>
    </main>
  );
};
