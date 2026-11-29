/* eslint-disable lingui/no-unlocalized-strings -- Technical format identifiers and local storage keys. */
import type { AddonOption, AddonStreamGroup } from './stremio';

export const qualities=['4K','1080p','720p','480p'] as const;
export const codecs=['HEVC','AVC','AV1','VP9'] as const;
export const editions=['WEB','BluRay','Remux','HDTV'] as const;
type Quality=(typeof qualities)[number];
type Codec=(typeof codecs)[number];
type Edition=(typeof editions)[number];
export type PreferredVersion={sourceId:number;quality:Quality;codec?:Codec;edition?:Edition};
export type VersionScope={profileId:number;mediaType:string;itemId:string};
type Store=Pick<Storage,'getItem'|'setItem'>;
const validId=(v:unknown):v is number=>typeof v==='number'&&Number.isInteger(v)&&v>0&&v<=0xffffffff;
const known=<T extends string>(list:readonly T[],v:unknown):v is T=>typeof v==='string'&&list.some(x=>x===v);
const labelOf=(row:AddonOption)=>row.name+' '+(row.detail??'');
function only<T>(values:T[]):T|undefined{return values.length===1?values[0]:undefined;}
export function qualityOf(row:AddonOption):Quality|undefined{
  const label=labelOf(row);
  return only(qualities.filter(value=>({
    '4K':/\b(?:4k|uhd|2160p?)\b/i,
    '1080p':/\b(?:1080p?|fhd)\b/i,
    '720p':/\b720p?\b/i,
    '480p':/\b480p?\b/i,
  })[value].test(label)));
}
export function codecOf(row:AddonOption):Codec|undefined{
  const label=labelOf(row);
  return only(codecs.filter(value=>({
    HEVC:/\b(?:hevc|h[ .]?265|x265)\b/i,
    AVC:/\b(?:avc|h[ .]?264|x264)\b/i,
    AV1:/\bav1\b/i,VP9:/\bvp9\b/i,
  })[value].test(label)));
}
export function editionOf(row:AddonOption):Edition|undefined{
  const label=labelOf(row);
  // A BluRay remux is a remux, not a competing second edition.
  if(/\bremux\b/i.test(label))return 'Remux';
  return only(editions.filter(value=>({
    WEB:/web[ .-]?(?:dl|rip)|\bweb\b/i,BluRay:/blu[ .-]?ray|bdrip/i,
    Remux:/\bremux\b/i,HDTV:/\bhdtv\b/i,
  })[value].test(label)));
}
export function preferredFormat(sourceId:number,row:AddonOption):PreferredVersion|null{
  const quality=qualityOf(row);
  if(!row.supported||!quality||!validId(sourceId))return null;
  const codec=codecOf(row),edition=editionOf(row);
  return {sourceId,quality,...(codec?{codec}:{}),...(edition?{edition}:{})};
}
export function matchesPreferred(pref:PreferredVersion,sourceId:number,row:AddonOption):boolean{
  const candidate=preferredFormat(sourceId,row);
  return !!candidate&&candidate.sourceId===pref.sourceId&&candidate.quality===pref.quality
    &&(!pref.codec||candidate.codec===pref.codec)&&(!pref.edition||candidate.edition===pref.edition);
}
/** A preference is a filter, never a persistent native review capability.
 * Ambiguous matches must be reviewed manually, even with autoplay enabled. */
export function choosePreferredVersion(groups:AddonStreamGroup[],pref:PreferredVersion){
  const matches=groups.flatMap(group=>group.options?group.options.rows.flatMap((row,index)=>
    matchesPreferred(pref,group.sourceId,row)?[{result:group.options!,index}]:[]):[]);
  return only(matches);
}
function parse(value:unknown):PreferredVersion|null{
  if(!value||typeof value!=='object'||Array.isArray(value))return null;
  const v=value as Record<string,unknown>;
  if(!validId(v.sourceId)||!known(qualities,v.quality)||(v.codec!==undefined&&!known(codecs,v.codec))||(v.edition!==undefined&&!known(editions,v.edition)))return null;
  return {sourceId:v.sourceId,quality:v.quality,...(known(codecs,v.codec)?{codec:v.codec}:{}),...(known(editions,v.edition)?{edition:v.edition}:{})};
}
function keys(scope:VersionScope):[string,string]|null{
  const safe=(s:string,max:number)=>typeof s==='string'&&s.length>0&&s.length<=max&&!/[\u0000-\u001f\u007f]/u.test(s)&&!s.includes('://');
  if(!validId(scope.profileId)||!safe(scope.mediaType,40)||!safe(scope.itemId,256))return null;
  return ['tsugi-watch-preferred-version-v1:'+scope.profileId,JSON.stringify([scope.mediaType,scope.itemId])];
}
function readEntries(store:Store,key:string):Map<string,PreferredVersion>{
  const entries=new Map<string,PreferredVersion>();
  const raw=store.getItem(key);
  if(!raw||raw.length>65536)return entries;
  let value:unknown;
  try{value=JSON.parse(raw);}catch{return entries;}
  if(!Array.isArray(value)||value.length>128)return entries;
  for(const pair of value){
    if(!Array.isArray(pair)||pair.length!==2||typeof pair[0]!=='string'||pair[0].length>640)continue;
    const pref=parse(pair[1]);if(pref)entries.set(pair[0],pref);
  }
  return entries;
}
export function readPreferredVersion(scope:VersionScope,store?:Store):PreferredVersion|null{
  try{const k=keys(scope);return k?readEntries(store??localStorage,k[0]).get(k[1])??null:null;}catch{return null;}
}
export function writePreferredVersion(scope:VersionScope,pref:PreferredVersion|null,store?:Store):boolean{
  try{
    const k=keys(scope);if(!k)return false;
    const checked=pref===null?null:parse(pref);if(pref!==null&&!checked)return false;
    const storage=store??localStorage,entries=readEntries(storage,k[0]);entries.delete(k[1]);
    if(checked)entries.set(k[1],checked);
    // Bound retained titles; refreshing an explicit preference makes it newest.
    while(entries.size>128)entries.delete(entries.keys().next().value!);
    storage.setItem(k[0],JSON.stringify([...entries]));
    return true;
  }catch{return false;}
}
