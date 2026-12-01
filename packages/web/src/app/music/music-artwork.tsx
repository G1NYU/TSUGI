import React from 'react';
import { BrushDisc } from '@/components/tsugi-icons';
import { artworkCandidates, artworkAcceptable, artworkPixelTarget, ArtworkChoiceCache } from '@/lib/music/artwork';

const choices = new ArtworkChoiceCache();

/** Choose resolution by rendered context; retry a same-image variant on a
 * failed or implausibly small decode. Local and signed images remain intact. */
export function MusicArtwork({ source, className, target = 1024, loading = 'eager', responsive = false, readable = false, projection = false }: {
  source: string; className: string; target?: number; loading?: 'eager' | 'lazy'; responsive?: boolean; readable?: boolean; projection?: boolean;
}) {
  if (responsive) return <ResponsiveArtwork key={source + ':' + readable} source={source} className={className} target={target} loading={loading} readable={readable} />;
  return <ArtworkImage key={source + ':' + target + ':' + readable + ':' + projection} source={source} className={className} target={target} loading={loading} readable={readable} projection={projection} />;
}

function ResponsiveArtwork({ source, className, target, loading, readable }: {
  source: string; className: string; target: number; loading: 'eager' | 'lazy'; readable: boolean;
}) {
  const [element, setElement] = React.useState<HTMLImageElement | HTMLSpanElement | null>(null);
  const [pixels, setPixels] = React.useState(target);
  const measure = React.useCallback(() => {
    if (!element) return;
    const { width, height } = element.getBoundingClientRect();
    const image = element instanceof HTMLImageElement ? element : null;
    const required = artworkPixelTarget(target, width, height, window.devicePixelRatio, image?.naturalWidth, image?.naturalHeight);
    // Keep a sharper loaded image when the window shrinks. A source change
    // resets this component; enlargement/zoom may request a larger candidate.
    setPixels(current => Math.max(current, required));
  }, [element, target]);
  React.useEffect(() => {
    if (!element) return;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener('resize', measure);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
  }, [element, measure]);
  return <ArtworkImage key={pixels} source={source} className={className} target={pixels} loading={loading}
    elementRef={setElement} onDecoded={measure} readable={readable} />;
}

function ArtworkImage({ source, className, target, loading, elementRef, onDecoded, readable, projection = false }: {
  source: string; className: string; target: number; loading: 'eager' | 'lazy'; readable: boolean;
  elementRef?: React.RefCallback<HTMLImageElement | HTMLSpanElement>; onDecoded?: () => void; projection?: boolean;
}) {
  const [candidates] = React.useState(() => {
    const all = artworkCandidates(source, target);
    const remembered = choices.get(source, target);
    // A heavily blurred decorative projection does not need a large decode.
    // Start with the exact source already used by the cover, then try the same
    // bounded variants if that URL is unavailable. No provider/access changes.
    if (projection) return [...new Set([source, ...all])];
    return remembered && all.includes(remembered) ? [remembered, ...all.filter(url => url !== remembered)] : all;
  });
  const [attempt, setAttempt] = React.useState(0);
  const [readBlocked, setReadBlocked] = React.useState(false);
  const [best, setBest] = React.useState<{ url: string; size: number } | null>(null);
  const exhausted = attempt >= candidates.length;
  const current = candidates[attempt] ?? best?.url;
  const retry = () => setAttempt(value => value === attempt ? value + 1 : value);
  if (!current) return <span ref={elementRef} aria-hidden className={className + ' grid place-items-center'} style={{background:'var(--tsugi-surface)',color:'var(--tsugi-muted)'}}><BrushDisc className="size-1/3" /></span>;
  // Opt-in artwork sampling uses anonymous CORS on the existing image only.
  // If the host refuses, retry the same candidate as the ordinary artwork.
  const crossOrigin = readable && !readBlocked && /^https:\/\//i.test(current) ? 'anonymous' : undefined;
  return <img key={current + ':' + (crossOrigin ?? '')} ref={elementRef} crossOrigin={crossOrigin} src={current} alt="" draggable={false} referrerPolicy="no-referrer"
    loading={loading} decoding="async" className={className} onError={() => crossOrigin ? setReadBlocked(true) : exhausted ? setBest(null) : retry()}
    onLoad={event => {
      onDecoded?.();
      if (exhausted) return;
      const { naturalWidth, naturalHeight } = event.currentTarget;
      const size = Math.min(naturalWidth, naturalHeight);
      if (size > (best?.size ?? 0)) setBest({ url: current, size });
      if (!artworkAcceptable(current, source, naturalWidth, naturalHeight, target)) retry();
      // If every high-resolution request was undersized or failed, retain the
      // best successful decode instead of replacing it with a smaller original.
      else if (current === source && best && best.size > size) setAttempt(candidates.length);
      else choices.remember(source, target, current, naturalWidth, naturalHeight);
    }} />;
}
