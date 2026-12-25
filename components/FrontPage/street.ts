const random = (min: number, max: number) => min + Math.random() * (max - min);

function glow(context: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, colour: string, opacity: number) {
  context.save();
  context.translate(x, y);
  context.scale(rx, ry);
  const gradient = context.createRadialGradient(0, 0, 0, 0, 0, 1);
  gradient.addColorStop(0, colour);
  gradient.addColorStop(1, colour + '00');
  context.fillStyle = gradient;
  context.globalAlpha = opacity;
  context.fillRect(-1, -1, 2, 2);
  context.restore();
}

// Paint a seamless strip once, from broad clouds down to fine wisps.
// Wrap strokes over the ends so the wind can carry them steadily down the lane.
export function fogStrip() {
  const bank = document.createElement('canvas');
  bank.width = 768;
  bank.height = 192;
  const brush = bank.getContext('2d');
  for (let scale = 1; scale <= 8; scale *= 2) {
    for (let i = 0; i < 44 * scale; i++) {
      const x = random(0, bank.width);
      const angle = x / bank.width * Math.PI * 2;
      const y = 96 + 21 * Math.sin(3 * angle) + 12 * Math.sin(7 * angle) + random(-18, 18);
      const rx = random(60, 136) / scale;
      const ry = random(20, 44) / scale;
      const opacity = random(.06, .24);
      glow(brush, x, y, rx, ry, '#c2deef', opacity);
      if (x < rx || x > bank.width - rx) {
        glow(brush, x < rx ? x + bank.width : x - bank.width, y, rx, ry, '#c2deef', opacity);
      }
    }
  }
  return bank;
}
// The canvas covers the right-hand 1072 pixels of the 1672 × 941 painting.
// Draw in the painting's coordinates so highlights stay registered when cropped.
export function createStreetPainter(ctx: CanvasRenderingContext2D) {
  ctx.setTransform(1, 0, 0, 1, -600, 0);
  const mist = fogStrip();
  const fogMask = ctx.createLinearGradient(732, 0, 1200, 0);
  fogMask.addColorStop(0, 'transparent');
  fogMask.addColorStop(.27, 'white');
  fogMask.addColorStop(.75, 'white');
  fogMask.addColorStop(1, 'transparent');

  function drawFog(t: number) {
    // Leftward breeze follows the line of Holmes's cape. Nearer strands overtake
    // the distant haze, thinning and gathering around his ankles as they pass.
    function drift(offset: number, y: number, height: number, opacity: number) {
      const start = 732 - offset % mist.width;
      ctx.globalAlpha = opacity;
      ctx.drawImage(mist, start, y - height / 2, mist.width, height);
      ctx.drawImage(mist, start + mist.width, y - height / 2, mist.width, height);
    }
    drift(110 + 11 * t, 315 + 9 * Math.sin(t / 4), 240, .30);
    drift(380 + 24 * t, 456 + 13 * Math.cos(t / 3), 210, .46);
    drift(42 * t, 512 + 8 * Math.sin(t / 2), 115, .47);
    drift(260 + 54 * t, 574 + 14 * Math.cos(t / 4), 145, .23);
    // Mask only the mist, before compositing lamplight and rain.
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = fogMask;
    ctx.fillRect(600, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.globalCompositeOperation = 'source-over';
  }

  function drawLight(t: number) {
    const flutter = Math.sin(13 * t) * .06 + Math.sin(23 * t) * .04;
    const light = .55 + .17 * Math.sin(3 * t) + flutter - .34 * Math.pow(Math.sin(1.32 * t), 32);
    glow(ctx, 1462, 132, 134, 146, '#ffb448', light * .35);
    glow(ctx, 1462, 132, 49, 58, '#fff2b4', light * .45);
    glow(ctx, 1462, 132 + 4 * flutter, 8, 10 + light * 16, '#ffffec', light);
    glow(ctx, 1466, 854, 86, 118, '#ffac3c', light * .32);
    glow(ctx, 1570, 210, 125, 184, '#ffac42', light * .13);
  }

  // Each short streak ends at its own point on the street. A brighter impact
  // and a widening, foreshortened ripple linger in the pools of reflected light.
  const drops = Array.from({length: 56}, () => {
    const x = random(850, 1510);
    // Keep impacts clear of Watson's boots and the base of the lamp.
    const y = x < 1140 ? random(605, 940) : random(825, 940);
    return {period: random(.85, 1.9), delay: random(0, 2), x, y, speed: random(860, 1280)};
  });
  function drawRain(t: number) {
    for (const drop of drops) {
      const {x, y, speed} = drop;
      const age = (t + drop.delay) % drop.period - .56;
      const depth = (y - 505) / 435;
      ctx.strokeStyle = x > 1090 ? '#ffdfa7' : '#cef0ff';
      if (age < 0) {
        const height = -age * speed;
        const length = 6 + depth * 13;
        const nearLamp = x + height * .14 > 1400;
        ctx.globalAlpha = (nearLamp ? .23 : .12) * depth * Math.min(1, (age + .56) * 9);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(x + height * .14, y - height);
        ctx.lineTo(x + (height + length) * .14, y - height - length);
        ctx.stroke();
      } else if (age < .42) {
        const progress = age / .42;
        const radius = (2 + 16 * Math.sqrt(progress)) * depth;
        ctx.globalAlpha = .64 * (1 - progress) * depth;
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.ellipse(x, y, radius, radius * .22, 0, 0, Math.PI * 2);
        if (age < .1) {
          ctx.moveTo(x - 2, y - 4 * depth);
          ctx.lineTo(x, y);
          ctx.lineTo(x + 3, y - 6 * depth);
        }
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  return (elapsed: number) => {
    ctx.clearRect(600, 0, ctx.canvas.width, ctx.canvas.height);
    drawFog(elapsed);
    drawLight(elapsed);
    drawRain(elapsed);
  };
}
