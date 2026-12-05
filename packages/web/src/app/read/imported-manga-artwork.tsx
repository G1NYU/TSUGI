import React from 'react';
import { BrushBook } from '@/components/tsugi-icons';
import { storedMap } from '@/lib/storage';
import { lookupImportedMangaMetadata, lookupImportedAniListMetadata, trustedLibraryCover, type ImportedMangaMetadata } from './series-artwork';
import type { ImportedLibraryTitle } from './library-items';

const cache = storedMap<ImportedMangaMetadata>('tsugi-imported-manga-artwork-v1', 250);
const misses = new Map<string, number>();
let tail: Promise<unknown> = Promise.resolve();
function cached(id: string): ImportedMangaMetadata | undefined {
  const value = cache.get(id) ?? (id.startsWith('mal:') ? cache.get(id.slice(4)) : undefined);
  if (!value || typeof value !== 'object') return;
  const cover = trustedLibraryCover(value.cover);
  const description = typeof value.description === 'string' ? value.description.slice(0, 1600) : undefined;
  const author = typeof value.author === 'string' ? value.author.slice(0, 200) : undefined;
  const aliases=Array.isArray(value.aliases)?value.aliases.filter(name=>typeof name==='string'&&name.length>0&&name.length<=200&&!/[\u0000-\u001f\u007f-\u009f]/u.test(name)).slice(0,8):undefined;
  if (cover || description || author || aliases?.length) return { cover, description, author, aliases };
}
/** A bounded visible page queues only its intersecting cards. Imported
 * progress, source identifiers and account data never enter metadata calls. */
function resolve(entry: ImportedLibraryTitle, signal: AbortSignal) {
  const known = cached(entry.key);
  if (known || signal.aborted || (misses.get(entry.key) ?? 0) > Date.now()) return Promise.resolve(known);
  const work = tail.then(async () => {
    if (signal.aborted) return;
    const saved = cached(entry.key);
    if (saved) return saved;
    const value = entry.anilist?await lookupImportedAniListMetadata(entry.anilist.anilistId,entry.title,signal):entry.mal?await lookupImportedMangaMetadata(entry.mal.malId,entry.title,signal):undefined;
    if (signal.aborted) return;
    if (value) cache.set(entry.key, value);
    else {
      misses.set(entry.key, Date.now() + 5 * 60_000);
      while (misses.size > 250) misses.delete(misses.keys().next().value!);
    }
    return value;
  });
  tail = work.catch(() => undefined);
  return work;
}
export function useImportedMangaMetadata(entry: ImportedLibraryTitle, active: boolean, target?: React.RefObject<HTMLDivElement | null>) {
  const [metadata, setMetadata] = React.useState(() => cached(entry.key));
  React.useEffect(() => {
    const known = cached(entry.key);
    setMetadata(known);
    if (!active || known) return;
    const controller = new AbortController();
    const load = () => { void resolve(entry, controller.signal).then(result => {
      if (!controller.signal.aborted && result) setMetadata(result);
    }).catch(() => undefined); };
    const node = target?.current;
    if (!target) { load(); return () => controller.abort(); }
    if (!node) return;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(item => item.isIntersecting)) return;
      observer.disconnect(); load();
    }, { rootMargin: '160px' });
    observer.observe(node);
    return () => { controller.abort(); observer.disconnect(); };
  }, [entry.key, entry.title, entry.anilist?.anilistId, active, target]);
  return metadata;
}
export function ImportedMangaCover({ entry, active, metadata }: { entry: ImportedLibraryTitle; active: boolean; metadata?: ImportedMangaMetadata }) {
  const target = React.useRef<HTMLDivElement>(null);
  const found = useImportedMangaMetadata(entry, active && !metadata && !entry.anilist?.cover, target);
  const url = (metadata ?? found)?.cover ?? entry.anilist?.cover;
  const [failed, setFailed] = React.useState('');
  return <div ref={target} className="tsugi-manga-cover">{url && url !== failed ? <img src={url} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" data-cover-origin="metadata" onError={() => setFailed(url)} /> : <span className="yomi-cover-fallback" aria-hidden="true"><BrushBook/><span>{entry.title}</span></span>}</div>;
}
