import React from 'react';

// Share one resize listener and spread bursts of decoded posters across frames.
type Draw = (width: number, height: number) => void;
const active = new Map<Draw, HTMLImageElement>();
const pending = new Set<Draw>();
let frame: number | undefined;
let timer: number | undefined;

function flush() {
  // Prepare new arrivals before the next paint instead of waiting until the
  // end of a scroll. Limit each batch so input can run between busy shelves.
  const end = performance.now() + 3;
  // Read the batch together. Each canvas write can invalidate layout.
  const batch: [Draw, number, number][] = [];
  for (const draw of pending) {
    const img = active.get(draw);
    if (img) batch.push([draw, img.clientWidth, img.clientHeight]);
    if (batch.length === 12) break;
  }
  for (const [draw, width, height] of batch) {
    pending.delete(draw);
    draw(width, height);
    if (performance.now() >= end) break;
  }
  frame = pending.size ? requestAnimationFrame(flush) : undefined;
}

function enqueue(draw: Draw) {
  pending.add(draw);
  frame ??= requestAnimationFrame(flush);
}

function resize() {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => active.forEach((_, draw) => enqueue(draw)), 180);
}

/** Paint only the centered object-cover crop. Never fetch or export protected pixels. */
export function CataloguePoster({
  source,
  className,
}: {
  source: React.RefObject<HTMLImageElement | null>;
  className?: string;
}) {
  const surface = React.useRef<HTMLCanvasElement>(null);
  React.useLayoutEffect(() => {
    const img = source.current;
    const canvas = surface.current;
    if (!img || !canvas || !img.closest('[data-watch-home] [data-ui="watch-catalogue-shelf"] [data-ui="poster-card-image"]')) return;

    const original = img.style.opacity;
    const restore = () => {
      if (canvas.hidden) return;
      img.style.opacity = original;
      canvas.hidden = true;
      canvas.width = 0;
      canvas.height = 0;
    };
    const draw: Draw = (w, h) => {
      const sw = img.naturalWidth;
      const sh = img.naturalHeight;
      if (!w || !h || !sw || !sh) return restore();
      // Leave headroom for hover zoom and fractional Windows display scales.
      const scale = window.devicePixelRatio * 1.25;
      const width = Math.ceil(w * scale);
      const height = Math.ceil(h * scale);
      if (sw <= width || sh <= height || sw * sh < width * height * 2) return restore();
      if (!canvas.hidden && canvas.width === width && canvas.height === height) return;
      try {
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx || ctx.isContextLost?.()) return restore();
        const ratio = Math.min(sw / w, sh / h);
        const cw = w * ratio;
        const ch = h * ratio;
        canvas.width = width;
        canvas.height = height;
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(img, (sw - cw) / 2, (sh - ch) / 2, cw, ch, 0, 0, width, height);
        canvas.hidden = false;
        img.style.opacity = '0';
      } catch {
        restore();
      }
    };
    const loaded = () => enqueue(draw);
    active.set(draw, img);
    if (active.size === 1) {
      window.addEventListener('resize', resize);
    }
    img.addEventListener('load', loaded);
    img.addEventListener('error', restore);
    canvas.addEventListener('contextlost', restore);
    if (img.complete && img.naturalWidth) loaded();
    return () => {
      active.delete(draw);
      pending.delete(draw);
      if (!active.size) {
        window.removeEventListener('resize', resize);
        window.clearTimeout(timer);
        if (frame !== undefined) cancelAnimationFrame(frame);
        frame = undefined;
      }
      img.removeEventListener('load', loaded);
      img.removeEventListener('error', restore);
      canvas.removeEventListener('contextlost', restore);
      restore();
    };
  }, [source]);

  return <canvas ref={surface} data-ui="artwork" data-catalogue-preview="" aria-hidden="true"
    hidden width={0} height={0} className={className} />;
}
