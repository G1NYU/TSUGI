import type { MalEntry, MalStatus } from '@/lib/mal-collection';
import type { Link } from '@/lib/backup/mal-manga';

export type NativeLibraryTitle = {
  id: number | string; title: string; author?: string | null;
  sourceId?: string; readerIdentity?: string; inLibrary: boolean;
  unreadCount?: number; lastReadChapter?: { isRead: boolean; lastReadAt?: number | string } | null;
  categories?: { nodes: { id: number }[] };
};
export type ImportedLibraryTitle = {
  key: string; title: string; status?: MalStatus; progress?: number; total?: number;
  mal?: MalEntry; binding?: { mangaId: number; sourceId: string; identity: string };
};
export type LibraryItem<T extends NativeLibraryTitle> =
  | { kind: 'native'; key: string; title: string; manga: T; imported?: ImportedLibraryTitle }
  | { kind: 'imported'; key: string; title: string; imported: ImportedLibraryTitle };

export function malLibraryTitles(entries: readonly MalEntry[], links: readonly Link[]): ImportedLibraryTitle[] {
  const bindings = new Map(links.map(link => [link.malId, link]));
  return entries.map(entry => ({
    key: 'mal:' + entry.malId, title: entry.title, status: entry.status,
    progress: entry.progress, total: entry.total, mal: entry, binding: bindings.get(entry.malId),
  }));
}
function nativeKey(id: number | string, sourceId?: string, identity?: string) {
  return JSON.stringify([String(id), sourceId, identity]);
}
/** Membership never depends on extension availability. Only a verified
 * persisted binding can merge an imported record with a native library row. */
export function projectReaderLibrary<T extends NativeLibraryTitle>(native: readonly T[], imported: readonly ImportedLibraryTitle[]): LibraryItem<T>[] {
  const bindings = new Map<string, ImportedLibraryTitle>();
  for (const entry of imported) {
    const link = entry.binding;
    if (link) bindings.set(nativeKey(link.mangaId, link.sourceId, link.identity), entry);
  }
  const resolved = new Set<string>();
  const items: LibraryItem<T>[] = native.filter(row => row.inLibrary).map<LibraryItem<T>>(manga => {
    const entry = bindings.get(nativeKey(manga.id, manga.sourceId, manga.readerIdentity));
    if (entry) resolved.add(entry.key);
    return { kind: 'native', key: 'native:' + manga.id, title: entry?.title ?? manga.title, manga, imported: entry };
  });
  for (const entry of imported) if (!resolved.has(entry.key))
    items.push({ kind: 'imported', key: entry.key, title: entry.title, imported: entry });
  return items;
}
export function filterReaderLibrary<T extends NativeLibraryTitle>(items: readonly LibraryItem<T>[], view: 'all' | 'reading' | 'mal', query: string, categoryId: number, sort: 'title' | 'recent') {
  const term = query.trim().toLocaleLowerCase();
  return items.filter(item => {
    if (view === 'mal' && !item.imported?.mal) return false;
    const native = item.kind === 'native' ? item.manga : undefined;
    if (view === 'reading' && item.imported?.status !== 'active' && !(native?.lastReadChapter && (!native.lastReadChapter.isRead || native.unreadCount))) return false;
    if (categoryId && !native?.categories?.nodes.some(category => category.id === categoryId)) return false;
    return !term || [item.title, native?.title, native?.author].some(value => value?.toLocaleLowerCase().includes(term));
  }).sort((a,b) => {
    const recent = sort === 'recent' ? Number(b.kind === 'native' ? b.manga.lastReadChapter?.lastReadAt || 0 : 0) - Number(a.kind === 'native' ? a.manga.lastReadChapter?.lastReadAt || 0 : 0) : 0;
    return recent || a.title.localeCompare(b.title) || a.key.localeCompare(b.key);
  });
}
export const IMPORTED_LIBRARY_PAGE_SIZE = 60;
export function libraryWindow<T>(items: readonly T[], page: number, paginated: boolean) {
  const size = paginated ? IMPORTED_LIBRARY_PAGE_SIZE : Math.max(1, items.length);
  const pages = Math.max(1, Math.ceil(items.length / size));
  const current = Math.max(0, Math.min(page, pages - 1));
  return { rows: items.slice(current * size, (current + 1) * size), current, pages };
}
