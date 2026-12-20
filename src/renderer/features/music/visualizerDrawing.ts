export type VisualizerMode = 'spectrum' | 'aurora' | 'wave';
export type VisualizerPalette = 'aurora' | 'ember';

export const VISUAL_PALETTES = {
  aurora: ['#3ce6cb', '#5daaff', '#b384ff', '#f18bc1'],
  ember: ['#ffcf80', '#ff9d67', '#ee719c', '#b39bff'],
} as const;

export function drawMusicVisualization(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  bands: Float32Array,
  waveform: Float32Array,
  mode: VisualizerMode,
  palette: VisualizerPalette,
  energy: number,
): void {
  const colors = VISUAL_PALETTES[palette];
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#080e1c';
  ctx.fillRect(0, 0, width, height);
  const haze = ctx.createRadialGradient(
    width * 0.5,
    height * 0.62,
    0,
    width * 0.5,
    height * 0.62,
    width * 0.65,
  );
  haze.addColorStop(0, palette === 'aurora' ? '#142242' : '#332139');
  haze.addColorStop(1, '#080e1c');
  ctx.fillStyle = haze;
  ctx.fillRect(0, 0, width, height);
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#cadbff0c';
  for (let i = 1; i < 7; i++) {
    ctx.beginPath();
    ctx.moveTo(0, (height * i) / 7);
    ctx.lineTo(width, (height * i) / 7);
    ctx.stroke();
  }
  for (let i = 1; i < 17; i++) {
    ctx.beginPath();
    ctx.moveTo((width * i) / 17, 0);
    ctx.lineTo((width * i) / 17, height);
    ctx.stroke();
  }
  // Fixed atmosphere, never animated to masquerade as an audio signal.
  for (let i = 0; i < 48; i++) {
    ctx.fillStyle = '#cbdcfa22';
    ctx.fillRect((i * 137.51) % width, (i * 61.37) % (height * 0.8), 1, 1);
  }
  const gradient = ctx.createLinearGradient(0, 0, width, 0);
  colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
  const baseline = height * 0.7,
    inset = width * 0.045,
    span = width - inset * 2;
  if (mode === 'spectrum') {
    const step = span / bands.length,
      barWidth = Math.max(2, step * 0.6);
    ctx.fillStyle = gradient;
    for (let i = 0; i < bands.length; i++) {
      const value = bands[i] ?? 0,
        bar = Math.max(2, Math.pow(value, 1.25) * height * 0.52);
      const x = inset + i * step;
      ctx.globalAlpha = 0.85;
      ctx.shadowColor =
        colors[Math.min(colors.length - 1, Math.floor((i / bands.length) * colors.length))] ??
        colors[0];
      ctx.shadowBlur = value * 15;
      ctx.beginPath();
      ctx.roundRect(x, baseline - bar, barWidth, bar, Math.min(3, barWidth / 2));
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.globalAlpha = value * 0.17;
      ctx.fillRect(x, baseline + 7, barWidth, bar * 0.27);
      ctx.globalAlpha = 0.8;
      ctx.fillStyle = '#f4f7ff';
      ctx.fillRect(x, baseline - bar - 5, barWidth, 1.5);
      ctx.fillStyle = gradient;
    }
  } else if (mode === 'aurora') {
    for (let layer = 0; layer < 4; layer++) {
      ctx.beginPath();
      let previousX = inset,
        previousY = height * (0.53 + layer * 0.055);
      for (let i = 0; i <= bands.length; i++) {
        const value = bands[Math.min(bands.length - 1, i)] ?? 0;
        const x = inset + (span * i) / bands.length;
        const y = height * (0.53 + layer * 0.055) - value * height * (0.34 - layer * 0.035);
        if (i === 0) ctx.moveTo(x, y);
        else {
          const midpoint = (previousX + x) / 2;
          ctx.bezierCurveTo(midpoint, previousY, midpoint, y, x, y);
        }
        previousX = x;
        previousY = y;
      }
      ctx.strokeStyle = colors[layer] ?? colors[0];
      ctx.globalAlpha = 0.85 - layer * 0.12;
      ctx.lineWidth = 2;
      ctx.shadowColor = colors[layer] ?? colors[0];
      ctx.shadowBlur = 16;
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.lineTo(width - inset, height * 0.85);
      ctx.lineTo(inset, height * 0.85);
      ctx.closePath();
      ctx.fillStyle = colors[layer] ?? colors[0];
      ctx.globalAlpha = 0.045 + energy * 0.13;
      ctx.fill();
    }
  }
  // A real output waveform is always visible; large oscilloscope in wave mode.
  ctx.globalAlpha = mode === 'wave' ? 0.95 : 0.38;
  ctx.strokeStyle = gradient;
  ctx.lineWidth = mode === 'wave' ? 2.2 : 1.1;
  ctx.shadowColor = colors[1];
  ctx.shadowBlur = mode === 'wave' ? 16 : 0;
  ctx.beginPath();
  const centre = mode === 'wave' ? height * 0.5 : height * 0.84;
  const amplitude = mode === 'wave' ? height * 0.37 : height * 0.085;
  const points = Math.min(640, waveform.length);
  for (let i = 0; i < points; i++) {
    const value = waveform[Math.floor((i * waveform.length) / points)] ?? 0;
    const x = inset + (span * i) / Math.max(1, points - 1),
      y = centre + Math.max(-1, Math.min(1, value * 3)) * amplitude;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.globalAlpha = 1;
}
