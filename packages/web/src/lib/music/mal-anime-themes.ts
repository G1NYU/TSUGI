import { sha256 } from '@noble/hashes/sha2.js';
import { boundedThemeTitle, browseAnimeThemes, fetchAnimeCatalogueJSON, fetchAnimeThemesByMalId, malThemeArtwork, normalizeAnimeThemeQuery, searchAnimeThemes,
  type AnimeSeason, type AnimeThemedSeries, type AnimeThemePage, type ThemeKind, type ThemeSong } from './anime-themes';

const BASE='https://api.jikan.moe';
// Hand-selected, stable MAL season IDs. Catalog rows and artwork are fetched
// live; these IDs are not title guesses, a popularity claim or a media source.
const BROWSE_MAL_IDS=[[52991,5114,16498],[19,12031,20583]] as const;
const object=(value:unknown):Record<string,unknown>|undefined=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:undefined;
const exactId=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=1&&n<=2147483647;
const boundedSlice=(s:AbortSignal,ms:number)=>AbortSignal.any([s,AbortSignal.timeout(ms)]);
const identity=(kind:ThemeKind,title:string,artist:string)=>{
  const data=sha256(new TextEncoder().encode(JSON.stringify([kind,title.normalize('NFKC').toLowerCase(),artist.normalize('NFKC').toLowerCase()])));
  return (new DataView(data.buffer).getUint32(0)&0x7ffffffe)+1;
};

/** Jikan carries the credited text, not separate song IDs, player rights or links. */
export function readMalTheme(raw:unknown,kind:ThemeKind):ThemeSong|undefined {
  if(typeof raw!=='string'||raw.length>480||/[\x00-\x1f\x7f]/u.test(raw))return;
  const value=raw.trim().replace(/\s*\((?:eps?\.?|episodes?)\s+[^)]{1,40}\)\s*$/iu,'');
  const match=/^(?:(?:#\s*)?(\d{1,3}):\s*)?"([^"]{1,240})"(?:\s+by\s+(.+))?$/iu.exec(value);
  if(!match)return;
  const title=boundedThemeTitle(match[2]);
  const artist=match[3]?boundedThemeTitle(match[3]):'';
  if(!title||artist===undefined)return;
  const number=match[1]?Number(match[1]):null;
  return {id:identity(kind,title,artist),kind,number:number&&number>0?number:null,title,artists:artist?[artist]:[]};
}

export function parseMalThemeSeries(value:unknown,malId:number):AnimeThemedSeries|undefined {
  const row=object(object(value)?.data);
  if(!row||!exactId(malId)||row.mal_id!==malId||row.rating==='Rx - Hentai')return;
  const title=boundedThemeTitle(row.title_english)??boundedThemeTitle(row.title);
  const data=object(row.theme);
  if(!title||!data||!Array.isArray(data.openings)||!Array.isArray(data.endings))return;
  const themes=new Map<number,ThemeSong>();
  for(const [kind,rows] of [['OP',data.openings],['ED',data.endings]] as const){
    for(const text of rows.slice(0,40)){
      const song=readMalTheme(text,kind);
      if(song&&!themes.has(song.id))themes.set(song.id,song);
    }
  }
  const year=typeof row.year==='number'&&Number.isInteger(row.year)&&row.year>=1900&&row.year<=2100?row.year:null;
  const season=(['winter','spring','summer','fall'] as AnimeSeason[]).find(season=>season===row.season)??null;
  const jpg=object(object(row.images)?.jpg);
  const artwork=malThemeArtwork(jpg?.large_image_url)??malThemeArtwork(jpg?.image_url);
  return {id:malId,title,year,season,themes:[...themes.values()],provider:'mal',...(artwork?{artwork}:{})};
}

async function getMalThemes(id:number,signal:AbortSignal,request:typeof fetch){
  if(!exactId(id))throw Error('mal-theme-id');
  return parseMalThemeSeries(await fetchAnimeCatalogueJSON(new URL('/v4/anime/'+id+'/full',BASE),signal,request),id);
}
async function readMalTitles(ids:readonly number[],signal:AbortSignal,request:typeof fetch,deadline:number){
  const results=await Promise.allSettled(ids.map(id=>getMalThemes(id,boundedSlice(signal,deadline),request)));
  signal.throwIfAborted();
  if(results.every(result=>result.status==='rejected'))throw Error('mal-theme-unavailable');
  return results.flatMap(result=>result.status==='fulfilled'&&result.value?[result.value]:[]);
}
async function fallback(primary:(signal:AbortSignal)=>Promise<AnimeThemePage>,secondary:()=>Promise<AnimeThemePage>,signal:AbortSignal){
  try{
    const page=await primary(boundedSlice(signal,3800));
    if(page.results.length)return page;
    try{return await secondary();}
    catch{signal.throwIfAborted();return page;}
  }catch{signal.throwIfAborted();return secondary();}
}
export function browseAnimeMusicWithFallback(page:number,signal:AbortSignal,request:typeof fetch=fetch){
  return fallback(s=>browseAnimeThemes(page,s,request),async()=>{
    const ids=BROWSE_MAL_IDS[page-1];
    if(!ids)throw Error('mal-theme-page');
    const results=(await readMalTitles(ids,signal,request,4800)).filter(row=>row.themes.length);
    if(!results.length)throw Error('mal-theme-empty');
    return {results,page,more:page<BROWSE_MAL_IDS.length,provider:'mal'};
  },signal);
}
export function lookupAnimeMusicByMalId(id:number,signal:AbortSignal,request:typeof fetch=fetch,preferMal=false){
  const fromMal=async():Promise<AnimeThemePage>=>{
    const entry=await getMalThemes(id,boundedSlice(signal,4800),request);
    return {results:entry?[entry]:[],page:1,more:false,provider:'mal'};
  };
  return preferMal?fromMal():fallback(s=>fetchAnimeThemesByMalId(id,s,request),fromMal,signal);
}
export function searchAnimeMusicWithFallback(title:string,page:number,signal:AbortSignal,request:typeof fetch=fetch){
  return fallback(s=>searchAnimeThemes(title,page,s,request),async()=>{
    const q=normalizeAnimeThemeQuery(title);
    if(q.length<2||!exactId(page)||page>30)throw Error('mal-theme-query');
    const target=new URL('/v4/anime',BASE);
    target.search=new URLSearchParams({q,sfw:'true',limit:'2',page:String(page)}).toString();
    const data=object(await fetchAnimeCatalogueJSON(target,boundedSlice(signal,2300),request));
    if(!Array.isArray(data?.data)||data.data.length>2)throw Error('mal-theme-response');
    const ids=[...new Set(data.data.map(row=>object(row)?.mal_id).filter(exactId))];
    const results=ids.length?await readMalTitles(ids,signal,request,3000):[];
    return {results,page,more:object(data.pagination)?.has_next_page===true&&page<30,provider:'mal'};
  },signal);
}
