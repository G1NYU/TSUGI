/** Provider-owned identities only. Searching this index never opens or connects a source. */
export type LibraryTarget =
  | { kind: 'watch'; profileId: number; mediaType: 'movie' | 'series' | 'anime' | 'anime.movie'; id: string }
  | { kind: 'manga'; mangaId: number; sourceId: string }
  | { kind: 'novel'; id: string }
  | { kind: 'book'; id: string }
  | { kind: 'playlist'; id: string; sourceId?: string }
  | { kind: 'vault'; jobId: string };

export type LibrarySearchRecord = { target: LibraryTarget; title: string; subtitle?: string; available?: boolean };
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;
const VALID_ID = /^[\w:./+%-]{1,512}$/u;
const MAX_INPUT = 24_000;
const own = (value: string) => typeof value === 'string' && VALID_ID.test(value) && !value.includes('://') && !value.startsWith('//') && !value.split('/').includes('..');
function text(value: unknown, limit: number) {
  if (typeof value !== 'string' || value.length > limit || CONTROL.test(value)) return '';
  return value.trim().replace(/\s+/gu, ' ');
}
function normalized(value: string) {
  return value.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase();
}
function positive(value: number) {
  return Number.isSafeInteger(value) && value > 0;
}
function exactKey(target: LibraryTarget, activeWatchProfile?: number) {
  switch (target.kind) {
    case 'watch':
      return positive(target.profileId) && target.profileId === activeWatchProfile && own(target.id) &&
        ['movie', 'series','anime','anime.movie'].includes(target.mediaType)
        ? JSON.stringify([target.kind,target.profileId,target.mediaType,target.id]) : '';
    case 'manga':
      return positive(target.mangaId) && /^-?(?:0|[1-9]\d{0,18})$/.test(target.sourceId)
        ? JSON.stringify([target.kind,target.mangaId,target.sourceId]) : '';
    case 'playlist':
      return own(target.id) && (target.sourceId === undefined || own(target.sourceId))
        ? JSON.stringify([target.kind,target.id,target.sourceId ?? null]) : '';
    case 'novel':
    case 'book':
      return own(target.id) ? JSON.stringify([target.kind,target.id]) : '';
    case 'vault':
      return own(target.jobId) ? JSON.stringify([target.kind,target.jobId]) : '';
  }
}
function rank(title: string, subtitle: string, query: string, terms: string[]) {
  if (title === query) return 4;
  if (title.startsWith(query)) return 3;
  if (title.includes(query)) return 2;
  if (terms.every(term => title.includes(term))) return 1;
  if (terms.every(term => title.includes(term) || subtitle.includes(term))) return 0;
  return -1;
}

type IndexedRecord = {
  key: string;
  record: LibrarySearchRecord;
  title: string;
  subtitle: string;
  normalizedTitle: string;
  normalizedSubtitle: string;
};

/** The snapshot is immutable for one library dialog; keep validation and folding off the keystroke path. */
export function indexLocalLibrary(records: readonly LibrarySearchRecord[], activeWatchProfile?: number): IndexedRecord[] {
  const indexed: IndexedRecord[] = [];
  for (const record of records.slice(0, MAX_INPUT)) {
    const key = exactKey(record.target, activeWatchProfile);
    if (!key) continue;
    const title = text(record.title, 512), subtitle = text(record.subtitle, 512);
    if (!title) continue;
    // Keep duplicate identities until query time: the first *matching* row wins.
    indexed.push({key,record,title,subtitle,normalizedTitle:normalized(title),normalizedSubtitle:normalized(subtitle)});
  }
  return indexed;
}

export function searchIndexedLocalLibrary(
  indexed: readonly IndexedRecord[], query: string, kind?: LibraryTarget['kind'], limit = 48
) {
  const clean = normalized(text(query, 200));
  if (clean.length < 2) return [];
  const terms = clean.split(' ').slice(0,16);
  const hits = new Map<string,{ item: IndexedRecord; score: number }>();
  for (const item of indexed) {
    if ((kind && kind !== item.record.target.kind) || hits.has(item.key)) continue;
    const score = rank(item.normalizedTitle, item.normalizedSubtitle, clean, terms);
    if (score >= 0) hits.set(item.key,{item,score});
  }
  return [...hits.values()].sort((a,b) => b.score-a.score || a.item.title.localeCompare(b.item.title))
    .slice(0, Math.min(96,Math.max(1,Math.trunc(limit)))).map(({item})=>({...item.record,title:item.title,subtitle:item.subtitle || undefined}));
}

export function searchLocalLibrary(
  records: readonly LibrarySearchRecord[], query: string, activeWatchProfile?: number, kind?: LibraryTarget['kind'], limit = 48
) {
  if (normalized(text(query, 200)).length < 2) return [];
  return searchIndexedLocalLibrary(indexLocalLibrary(records, activeWatchProfile),query,kind,limit);
}
