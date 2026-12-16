import React from 'react';

// Share one resize listener and spread bursts of decoded posters across frames.
type Draw = () => void;
const active = new Map<Draw, HTMLImageElement>();
const decoding = new Set<Draw>();
const ready = new Set<Draw>();
const pending = new Set<Draw>();
let frame: number | undefined;
let timer: number | undefined;
let resume: number | undefined;
let quietAt = 0;

// During a first traversal let the normal image paint. Resampling and scrolling
// compete for the main thread, even when the resampling is split across frames.
function scrolling() {
  quietAt = performance.now() + 160;
}

function flush() {
  frame = undefined;
  const wait = quietAt - performance.now();
  if (wait > 0) {
    resume = window.setTimeout(() => {
      resume = undefined;
      schedule();
    }, Math.ceil(wait));
    return;
  }
  // A loaded offscreen image may have lost its decoded pixels. A synchronous
  // drawImage can otherwise spend an entire frame decoding just one poster.
  for (const draw of pending) {
    if (decoding.size + ready.size >= 6) break;
    pending.delete(draw);
    const img = active.get(draw);
    if (!img?.naturalWidth) continue;
    decoding.add(draw);
    void img.decode().then(() => {
      if (active.get(draw) === img) ready.add(draw);
    }, () => {
      // Keep the original visible on decode failure.
    }).finally(() => {
      decoding.delete(draw);
      schedule();
    });
  }
  const end = performance.now() + 3;
  for (const draw of ready) {
    ready.delete(draw);
    draw();
    if (performance.now() >= end) break;
  }
  schedule();
}

function schedule() {
  if (resume !== undefined || frame !== undefined) return;
  if (ready.size || (pending.size && decoding.size < 6)) frame = requestAnimationFrame(flush);
}

function enqueue(draw: Draw) {
  if (!decoding.has(draw) && !ready.has(draw)) pending.add(draw);
  schedule();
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
    const draw = () => {
      const w = img.clientWidth;
      const h = img.clientHeight;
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
        ctx.imageSmoothingQuality = 'medium';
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
      document.addEventListener('scroll', scrolling, { capture: true, passive: true });
    }
    img.addEventListener('load', loaded);
    img.addEventListener('error', restore);
    canvas.addEventListener('contextlost', restore);
    if (img.complete && img.naturalWidth) loaded();
    return () => {
      active.delete(draw);
      ready.delete(draw);
      pending.delete(draw);
      if (!active.size) {
        window.removeEventListener('resize', resize);
        document.removeEventListener('scroll', scrolling, true);
        window.clearTimeout(timer);
        window.clearTimeout(resume);
        if (frame !== undefined) cancelAnimationFrame(frame);
        frame = resume = undefined;
        quietAt = 0;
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
