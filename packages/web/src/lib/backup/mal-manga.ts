import { validateMalEntries, mergeMalEntries, type MalEntry } from '../mal-collection';
import { mergeAniListEntries, validateAniListEntries, type AniListEntry } from '../anilist-collection';
import { isReaderIdentity } from '../../app/read/reader-preferences';

export type SourceBinding = { mangaId:number; sourceId:string; identity:string };
export type Link = SourceBinding & { malId:number };
export type AniListLink = SourceBinding & { anilistId:number };
type Extra = { anilistEntries:AniListEntry[]; anilistLinks:AniListLink[] };
export type CatalogueCollection = { raw:string|null; entries:MalEntry[]; links:Link[] } & Extra;

const KEY='tsugi-mal-manga-v1';
export const MAL_LIBRARY_CHANGED='tsugi-mal-library-changed';
export function sourceId(value:unknown):value is string{
  if(typeof value!=='string'||!(/^-?[1-9][0-9]{0,18}$/).test(value))return false;
  const n=BigInt(value);
  return n>=-9223372036854775808n&&n<=9223372036854775807n;
}
export function positive(value:unknown):value is number{
  return typeof value==='number'&&Number.isSafeInteger(value)&&value>0&&value<=2147483647;
}
export function sameBinding(a:SourceBinding,b:SourceBinding){
  return a.mangaId===b.mangaId&&a.sourceId===b.sourceId&&a.identity===b.identity;
}
function decodeLinks<K extends 'malId'|'anilistId'>(value:unknown,key:K,ids:Set<number>):(SourceBinding & Record<K,number>)[]{
  if(!Array.isArray(value)||value.length>ids.size)throw Error('mal-store');
  const linked=new Set<number>(),identities=new Set<string>();
  return value.map((row:unknown)=>{
    if(!row||typeof row!=='object'||Array.isArray(row))throw Error('mal-store');
    const r=row as Record<string,unknown>,id=r[key];
    if(Object.keys(r).length!==4||!positive(id)||!ids.has(id)||linked.has(id)||
      !positive(r.mangaId)||!sourceId(r.sourceId)||!isReaderIdentity(r.identity)||identities.has(r.identity))throw Error('mal-store');
    linked.add(id);identities.add(r.identity);
    return {[key]:id,mangaId:r.mangaId,sourceId:r.sourceId,identity:r.identity} as SourceBinding & Record<K,number>;
  });
}
type CatalogueSnapshot = {version:number;entries:MalEntry[];links:Link[]} & Partial<Extra>;
function snapshot(entries:MalEntry[],links:Link[],extra:Extra):CatalogueSnapshot{
  return extra.anilistEntries.length?{version:2,entries,links,...extra}:{version:1,entries,links};
}
export function decode(raw:string|null):CatalogueCollection{
  if(raw===null)return {raw,entries:[],links:[],anilistEntries:[],anilistLinks:[]};
  if(raw.length>3*1024*1024||new TextEncoder().encode(raw).length>3*1024*1024)throw Error('mal-store');
  const data=JSON.parse(raw);
  if(!data||typeof data!=='object'||Array.isArray(data)||!((data.version===1&&Object.keys(data).length===3)||(data.version===2&&Object.keys(data).length===5)))throw Error('mal-store');
  const entries=validateMalEntries(data.entries,'manga'),links=decodeLinks(data.links,'malId',new Set(entries.map(row=>row.malId)));
  const anilistEntries=data.version===2?validateAniListEntries(data.anilistEntries):[];
  const anilistLinks=data.version===2?decodeLinks(data.anilistLinks,'anilistId',new Set(anilistEntries.map(row=>row.anilistId))):[];
  // A shared native binding is permitted only for independently verified
  // cross-catalogue IDs. Never merge titles merely because their names agree.
  const malByIdentity=new Map(links.map(link=>[link.identity,link]));
  const aniById=new Map(anilistEntries.map(row=>[row.anilistId,row]));
  for(const link of anilistLinks){
    const mal=malByIdentity.get(link.identity);
    if(mal&&(aniById.get(link.anilistId)?.malId!==mal.malId||!sameBinding(mal,link)))throw Error('mal-store');
  }
  return {raw,entries,links,anilistEntries,anilistLinks};
}
export function load():CatalogueCollection{return decode(localStorage.getItem(KEY));}
export function safeLoad():CatalogueCollection|null{try{return load();}catch{return null;}}
export function persist(current:CatalogueCollection,entries:MalEntry[],links:Link[],extra:Extra=current):CatalogueCollection{
  if(localStorage.getItem(KEY)!==current.raw)throw Error('mal-stale');
  // Do not spread the live collection (which also contains raw and legacy
  // fields) into the serialized v2 payload.
  const next=decode(JSON.stringify(snapshot(entries,links,{anilistEntries:extra.anilistEntries,anilistLinks:extra.anilistLinks})));
  if(next.raw===null)throw Error('mal-store');
  localStorage.setItem(KEY,next.raw);
  if(localStorage.getItem(KEY)!==next.raw)throw Error('mal-store');
  if(typeof window!=='undefined')window.dispatchEvent(new Event(MAL_LIBRARY_CHANGED));
  return next;
}
export function captureMalManga() {
  const {entries,links,anilistEntries,anilistLinks}=load();
  return snapshot(entries,links,{anilistEntries,anilistLinks});
}

export function reviewMalManga(payload:string) {
  const incoming=decode(payload),current=load();
  const entries=mergeMalEntries(current.entries,incoming.entries,'manga');
  const anilistEntries=mergeAniListEntries(current.anilistEntries,incoming.anilistEntries);
  const links=[...current.links],anilistLinks=[...current.anilistLinks];
  const aniById=new Map(anilistEntries.map(row=>[row.anilistId,row]));
  const malByIdentity=new Map(links.map(link=>[link.identity,link]));
  const aniByIdentity=new Map(anilistLinks.map(link=>[link.identity,link]));
  const malAssigned=new Set(links.map(link=>link.malId)),aniAssigned=new Set(anilistLinks.map(link=>link.anilistId));
  for(const link of incoming.links){
    const ani=aniByIdentity.get(link.identity);
    if(malAssigned.has(link.malId)||malByIdentity.has(link.identity)||
      (ani&&(aniById.get(ani.anilistId)?.malId!==link.malId||!sameBinding(ani,link))))continue;
    links.push(link);malAssigned.add(link.malId);malByIdentity.set(link.identity,link);
  }
  for(const link of incoming.anilistLinks){
    const mal=malByIdentity.get(link.identity);
    if(aniAssigned.has(link.anilistId)||aniByIdentity.has(link.identity)||
      (mal&&(aniById.get(link.anilistId)?.malId!==mal.malId||!sameBinding(mal,link))))continue;
    anilistLinks.push(link);aniAssigned.add(link.anilistId);aniByIdentity.set(link.identity,link);
  }
  const extra={anilistEntries,anilistLinks};
  decode(JSON.stringify(snapshot(entries,links,extra)));
  return {current,entries,links,extra,added:entries.length-current.entries.length+anilistEntries.length-current.anilistEntries.length,
    assigned:links.length-current.links.length+anilistLinks.length-current.anilistLinks.length};
}
