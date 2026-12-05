import React from 'react';
import { BrushBook } from '@/components/tsugi-icons';
import { storedMap } from '@/lib/storage';
import { lookupImportedMangaMetadata, trustedLibraryCover, type ImportedMangaMetadata } from './series-artwork';
import type { MalEntry } from '@/lib/mal-collection';

const cache = storedMap<ImportedMangaMetadata>('tsugi-imported-manga-artwork-v1', 250);
const misses = new Map<number, number>();
let tail: Promise<unknown> = Promise.resolve();
function cached(id: number): ImportedMangaMetadata | undefined {
  const value = cache.get(String(id));
  if (!value || typeof value !== 'object') return;
  const cover = trustedLibraryCover(value.cover);
  const description = typeof value.description === 'string' ? value.description.slice(0, 1600) : undefined;
  const author = typeof value.author === 'string' ? value.author.slice(0, 200) : undefined;
  if (cover || description || author) return { cover, description, author };
}
/** A bounded visible page queues only its intersecting cards. Imported
 * progress, source identifiers and account data never enter metadata calls. */
function resolve(entry: MalEntry, signal: AbortSignal) {
  const known = cached(entry.malId);
  if (known || signal.aborted || (misses.get(entry.malId) ?? 0) > Date.now()) return Promise.resolve(known);
  const work = tail.then(async () => {
    if (signal.aborted) return;
    const saved = cached(entry.malId);
    if (saved) return saved;
    const value = await lookupImportedMangaMetadata(entry.malId, entry.title, signal);
    if (signal.aborted) return;
    if (value) cache.set(String(entry.malId), value);
    else {
      misses.set(entry.malId, Date.now() + 5 * 60_000);
      while (misses.size > 250) misses.delete(misses.keys().next().value!);
    }
    return value;
  });
  tail = work.catch(() => undefined);
  return work;
}
export function useImportedMangaMetadata(entry: MalEntry, active: boolean, target?: React.RefObject<HTMLDivElement | null>) {
  const [metadata, setMetadata] = React.useState(() => cached(entry.malId));
  React.useEffect(() => {
    const known = cached(entry.malId);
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
  }, [entry.malId, entry.title, active, target]);
  return metadata;
}
export function ImportedMangaCover({ entry, active, metadata }: { entry: MalEntry; active: boolean; metadata?: ImportedMangaMetadata }) {
  const target = React.useRef<HTMLDivElement>(null);
  const found = useImportedMangaMetadata(entry, active && !metadata, target);
  const url = (metadata ?? found)?.cover;
  const [failed, setFailed] = React.useState('');
  return <div ref={target} className="tsugi-manga-cover">{url && url !== failed ? <img src={url} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" data-cover-origin="metadata" onError={() => setFailed(url)} /> : <span className="yomi-cover-fallback" aria-hidden="true"><BrushBook/><span>{entry.title}</span></span>}</div>;
}
