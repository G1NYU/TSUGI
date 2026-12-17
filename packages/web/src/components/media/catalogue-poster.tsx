import React from 'react';

// Share one resize listener and spread bursts of decoded posters across frames.
const active = new Set<() => void>();
const pending = new Set<() => void>();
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
      if (pending.size) frame = requestAnimationFrame(flush);
    }, Math.ceil(wait));
    return;
  }
  const end = performance.now() + 3;
  for (const draw of pending) {
    pending.delete(draw);
    draw();
    if (performance.now() >= end) break;
  }
  frame = pending.size ? requestAnimationFrame(flush) : undefined;
}

function enqueue(draw: () => void) {
  pending.add(draw);
  if (resume === undefined) frame ??= requestAnimationFrame(flush);
}

function resize() {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => active.forEach(enqueue), 180);
}

/** Paint only the centered object-cover crop. Never fetch or export protected pixels. */
export function CataloguePoster({
  source,
  originalVisibility,
  alt,
  className,
}: {
  source: React.RefObject<HTMLImageElement | null>;
  originalVisibility?: React.CSSProperties['visibility'];
  alt?: string;
  className?: string;
}) {
  const surface = React.useRef<HTMLCanvasElement>(null);
  React.useLayoutEffect(() => {
    const img = source.current;
    const canvas = surface.current;
    if (!img || !canvas || !img.closest('[data-watch-home] [data-ui="watch-catalogue-shelf"] [data-ui="poster-card-image"]')) return;

    const original = originalVisibility ?? '';
    const restore = () => {
      if (canvas.style.display === 'none') return;
      img.style.visibility = original;
      canvas.style.display = 'none';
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
      if (canvas.style.display !== 'none' && canvas.width === width && canvas.height === height) return;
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
        // Changing hidden or role here invalidates ancestor :has() selectors.
        // Leave the source measurable so a resize can still use its box.
        canvas.style.display = 'block';
        img.style.visibility = 'hidden';
      } catch {
        restore();
      }
    };
    const loaded = () => enqueue(draw);
    active.add(draw);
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
  }, [source, originalVisibility]);

  return <canvas ref={surface} data-ui="artwork" data-catalogue-preview=""
    role={alt ? 'img' : undefined} aria-label={alt || undefined} aria-hidden={!alt || undefined}
    style={{ display: 'none' }} width={0} height={0} className={className} />;
}
