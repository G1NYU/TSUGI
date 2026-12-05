import type { MalEntry, MalStatus } from '@/lib/mal-collection';
import { sameBinding, type Link, type CatalogueCollection, type SourceBinding } from '../../lib/backup/mal-manga';
import type { AniListEntry } from '@/lib/anilist-collection';

export type NativeLibraryTitle = {
  id: number | string; title: string; author?: string | null;
  sourceId?: string; readerIdentity?: string; inLibrary: boolean;
  unreadCount?: number; lastReadChapter?: { isRead: boolean; lastReadAt?: number | string } | null;
  categories?: { nodes: { id: number }[] };
};
export type ImportedLibraryTitle = {
  key: string; title: string; status?: MalStatus; progress?: number; total?: number;
  mal?: MalEntry; anilist?: AniListEntry; binding?: SourceBinding;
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
export type ImportedSnapshot = Pick<MalEntry,'title'|'status'|'progress'|'total'|'volumesRead'|'volumesTotal'|'score'> & {repeat?:number;repeating?:boolean};
export function importedSnapshot(entry:ImportedLibraryTitle):ImportedSnapshot{
  if(entry.mal)return entry.mal;
  if(!entry.anilist)throw Error('missing-imported-snapshot');
  const row=entry.anilist;
  const statuses={CURRENT:'active',COMPLETED:'completed',PAUSED:'on-hold',DROPPED:'dropped',PLANNING:'planned',REPEATING:'active'} as const;
  return {title:row.title,status:statuses[row.status],progress:row.progress,total:row.total,volumesRead:row.volumesRead,volumesTotal:row.volumesTotal,score:row.score/10,repeat:row.repeat,repeating:row.status==='REPEATING'};
}
/** Only explicit catalogue cross-references can merge MAL and AniList cards.
 * Conflicting saved sources or non-unique cross-references remain separate. */
export function catalogueLibraryTitles(collection:CatalogueCollection|null):ImportedLibraryTitle[]{
  if(!collection)return [];
  const titles=malLibraryTitles(collection.entries,collection.links);
  const malById=new Map(titles.map(row=>[row.mal!.malId,row]));
  const aniLinks=new Map(collection.anilistLinks.map(row=>[row.anilistId,row]));
  const counts=new Map<number,number>();
  for(const entry of collection.anilistEntries)if(entry.malId!==null)counts.set(entry.malId,(counts.get(entry.malId)??0)+1);
  for(const entry of collection.anilistEntries){
    const binding=aniLinks.get(entry.anilistId);
    const mal=entry.malId!==null&&counts.get(entry.malId)===1?malById.get(entry.malId):undefined;
    if(mal&&(!mal.binding||!binding||sameBinding(mal.binding,binding))){
      mal.anilist=entry;mal.binding=mal.binding??binding;if(entry.status==='CURRENT'||entry.status==='REPEATING')mal.status='active';continue;
    }
    const row:ImportedLibraryTitle={key:'anilist:'+entry.anilistId,title:entry.title,anilist:entry,binding};
    const snap=importedSnapshot(row);
    titles.push({...row,status:snap.status,progress:snap.progress,total:snap.total});
  }
  return titles;
}
export function importedSourceEntry(entry:ImportedLibraryTitle,collection:CatalogueCollection|null){
  // When either catalogue has a saved assignment, reopen that assignment.
  const aniLink=entry.anilist&&collection?.anilistLinks.some(row=>row.anilistId===entry.anilist?.anilistId);
  const malLink=entry.mal&&collection?.links.some(row=>row.malId===entry.mal?.malId);
  return entry.anilist&&(!entry.mal||(aniLink&&!malLink))?{id:entry.anilist.anilistId,provider:'anilist' as const}:{id:entry.mal!.malId,provider:'mal' as const};
}
export function removeCatalogueTitle(collection:CatalogueCollection,entry:ImportedLibraryTitle){
  return {entries:collection.entries.filter(row=>row.malId!==entry.mal?.malId),links:collection.links.filter(row=>row.malId!==entry.mal?.malId),
    extra:{anilistEntries:collection.anilistEntries.filter(row=>row.anilistId!==entry.anilist?.anilistId),anilistLinks:collection.anilistLinks.filter(row=>row.anilistId!==entry.anilist?.anilistId)}};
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
export function filterReaderLibrary<T extends NativeLibraryTitle>(items: readonly LibraryItem<T>[], view: 'all' | 'reading' | 'mal' | 'anilist', query: string, categoryId: number, sort: 'title' | 'recent') {
  const term = query.trim().toLocaleLowerCase();
  return items.filter(item => {
    if (view === 'mal' && !item.imported?.mal) return false;
    if (view === 'anilist' && !item.imported?.anilist) return false;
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
