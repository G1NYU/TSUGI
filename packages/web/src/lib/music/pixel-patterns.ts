/** Audio-driven matrix shapes; a native level history is temporal, not FFT. */
export const REACTIVE_MATRIX_MODES = ['columns', 'rings', 'terrain'] as const;
export type ReactiveMatrixMode = typeof REACTIVE_MATRIX_MODES[number];
export function isReactiveMatrix(mode: unknown): mode is ReactiveMatrixMode {
  return REACTIVE_MATRIX_MODES.some(value => value === mode);
}
const unit = (value: number) => Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
export type MatrixSignal = { level: number; bins?: Uint8Array | null; history: Float32Array };
/** The only motion input is the measured amplitude or measured sample data.
 * No clock-driven oscillators or reconstructed native frequency bins. */
export function paintReactiveMatrix(ctx: Pick<CanvasRenderingContext2D, 'fillRect' | 'globalAlpha'>,
  mode: ReactiveMatrixMode, width: number, height: number, signal: MatrixSignal): void {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 24 || height < 24) return;
  const level = unit(signal.level);
  const active = level > .012;
  const sample = (position: number) => {
    const data = signal.bins?.length ? signal.bins : signal.history;
    if (!active || !data.length) return 0;
    const extent = signal.bins?.length ? .65 : 1;
    const index = Math.min(data.length - 1, Math.max(0, Math.floor(position * extent * data.length)));
    return unit(data[index] / (signal.bins?.length ? 255 : 1));
  };
  const dot = (x: number, y: number, size: number, alpha: number) => {
    if (x - size / 2 < 0 || y - size / 2 < 0 || x + size / 2 > width || y + size / 2 > height) return;
    ctx.globalAlpha = unit(alpha);
    ctx.fillRect(x - size / 2, y - size / 2, size, size);
  };
  if (mode === 'columns') {
    const count = Math.max(12, Math.min(100, Math.floor(width / 13)));
    const step = Math.min(9, height * .017);
    const bottom = height * .86;
    for (let x = 0; x < count; x++) {
      const p = x / (count - 1), value = sample(p);
      const filled = Math.round(Math.sqrt(value) * 14);
      const xpos = width * (.05 + .9 * p);
      for (let y = 0; y < 15; y++) {
        const lit = y < filled;
        dot(xpos, bottom - y * step, Math.min(4, step * .62), lit ? .24 + .48 * (1 - y / 15) : y === 0 ? .13 : .045);
      }
    }
  } else if (mode === 'rings') {
    const maxRadius = Math.min(width * .44, height * .43);
    for (let ring = 0; ring < 6; ring++) {
      const p = ring / 5;
      const radius = maxRadius * (.25 + .70 * p + (active ? level * .08 : 0));
      const count = Math.max(12, Math.min(110, Math.round(radius * .65)));
      const measured = sample(p);
      const alpha = active ? .12 + .52 * Math.sqrt(measured) : .065;
      for (let i = 0; i < count; i++) {
        const angle = 2 * Math.PI * i / count;
        dot(width / 2 + radius * Math.cos(angle), height * .48 + radius * Math.sin(angle), 2 + 2 * (active ? level : 0), alpha);
      }
    }
  } else {
    const count = Math.max(12, Math.min(96, Math.floor(width / 12)));
    for (let row = 0; row < 7; row++) {
      const depth = row / 6;
      for (let x = 0; x < count; x++) {
        const p = x / (count - 1);
        const value = sample(p);
        const span = .54 + .40 * depth;
        const lift = Math.sqrt(value) * height * .12 * (.35 + .65 * depth);
        const y = height * (.55 + .31 * depth) - lift;
        dot(width * (.5 + (p - .5) * span), y, 1.8 + depth * 2.2, active ? .12 + .44 * value * (.4 + .6 * depth) : .08);
      }
    }
  }
  ctx.globalAlpha = 1;
}
