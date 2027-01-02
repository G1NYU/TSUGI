import type { EngineCatalogue,EngineSource,EngineSourceInventory,EngineTitle,ReaderIdentity } from '@/lib/hosts/shell/reader-engines';
import { currentRedoSource,type SavedRedoSource } from './redo-source-preferences';
import { nativeRedoStatuses } from './redo-source-availability';
import { readerLanguageMatches } from './source-metadata';
export const REDO_GLOBAL_LIMIT=20;
export type RedoSearchGroup={source:EngineSource;selection:SavedRedoSource;items:EngineTitle[];term:string;error?:string};
export function checkedRedoInventory(i:EngineSourceInventory){
  if(i?.engine!=='kotatsu-redo'||i.complete!==true||!Array.isArray(i.nodes)||i.totalCount!==i.nodes.length||i.nodes.length>10000||!i.revision||!/^[a-f0-9]{40}$/.test(i.revision)||i.nodes.some(r=>r.identity?.engine!=='kotatsu-redo'||r.identity.kind!=='source'||typeof r.identity.id!=='string')||new Set(i.nodes.map(r=>r.identity.id)).size!==i.nodes.length)throw Error('Reader source inventory could not be verified.');
  return i;
}
export function redoSearchCandidates(i:EngineSourceInventory,saved:readonly SavedRedoSource[],enabled:readonly string[]){
  const statuses=nativeRedoStatuses(i);
  const matches=saved.flatMap(selection=>{const source=currentRedoSource(i,selection,statuses);return source&&statuses.get(selection.id)==='readable'&&source.supportsSearch===true&&readerLanguageMatches(source.lang,enabled)?[{selection,source}]:[]});
  return {rows:matches.slice(0,REDO_GLOBAL_LIMIT),skipped:Math.max(0,matches.length-REDO_GLOBAL_LIMIT)};
}
export function belongsToManga(chapter: ReaderIdentity<'chapter'> | null | undefined, manga: ReaderIdentity<'manga'>) {
  if (chapter?.engine !== 'kotatsu-redo' || chapter.kind !== 'chapter' || typeof chapter.id !== 'string' ||
      !chapter.id.startsWith(manga.id + ':')) return false;
  const suffix = chapter.id.slice(manga.id.length + 1);
  if (!/^(?:0|-?[1-9]\d{0,18})$/.test(suffix)) return false;
  const id = BigInt(suffix);
  return id >= -9223372036854775808n && id <= 9223372036854775807n;
}
export function checkedRedoResults(result:EngineCatalogue,source:EngineSource,page=1):EngineTitle[]{
  const prefix=source.identity.id+':';
  if(result?.engine!=='kotatsu-redo'||result.source?.engine!=='kotatsu-redo'||result.source.kind!=='source'||result.source.id!==source.identity.id||!Array.isArray(result.items)||result.items.length>500||result.nextPage!==null&&result.nextPage!==page+1||result.items.some(row=>{
    if(row?.identity?.engine!=='kotatsu-redo'||row.identity.kind!=='manga'||typeof row.identity.id!=='string'||!row.identity.id.startsWith(prefix)||typeof row.title!=='string'||!row.title.trim()||row.title.length>500)return true;
    const tail=row.identity.id.slice(prefix.length);if(!/^(?:0|-?[1-9]\d{0,18})$/.test(tail))return true;
    const id=BigInt(tail);return id< -9223372036854775808n||id>9223372036854775807n;
  }))throw Error('Reader search response could not be verified.');
  if(new Set(result.items.map(row=>row.identity.id)).size!==result.items.length)throw Error('Reader search response could not be verified.');
  return result.items;
}
