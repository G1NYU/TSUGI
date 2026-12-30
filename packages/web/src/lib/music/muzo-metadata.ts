/* eslint-disable lingui/no-unlocalized-strings -- fixed provider protocol, never shown as raw errors */
import type { MusicConnection } from './connections';
import { parseManifest, type EclipseTrack } from './eclipse';

/** Muzo's public addon manifest does not advertise a generic radio resource.
 * This is a separate, explicitly enabled metadata adapter for the documented
 * official REST API. Never fetch stream, lyrics, canvas or media URLs here.
 * https://data.kouzu.in/addon · https://data.kouzu.in/docs.md */
export const MUZO_METADATA_CREDIT = 0.25;
export const MUZO_RADIO_LIMIT = 8;
const MUZO_ORIGIN = 'https://data.kouzu.in';
const MUZO_MANIFEST = 'in.kouzu.muzo.addon';
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const MAX_BODY_BYTES = 512 * 1024;
const CACHE_MS = 10 * 60 * 1000;

type Obj = Record<string, unknown>;
export type MuzoMetadataStatus = 'used' | 'empty' | 'unavailable' | 'rate-limited' | 'access-denied' | 'cost-changed';
export type MuzoMetadataNotice = { status: MuzoMetadataStatus; remaining?: number };
export type MuzoMetadataResult = MuzoMetadataNotice & { tracks: EclipseTrack[] };
type Session = {
  checked: boolean; busy: boolean; blocked?: MuzoMetadataNotice; resetAt?: number; remaining?: number;
  cached: Map<string, { at: number; result: MuzoMetadataResult }>;
};
// Session holds bounded public metadata/quota only, not a second API key.
const sessions = new WeakMap<MusicConnection, Session>();
function object(value:unknown): Obj | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Obj : null;
}
function text(value:unknown,max=300): string | undefined {
  return typeof value==='string' && value.trim() && value.length<=max && !/[\x00-\x1f\x7f]|:\/\//.test(value)
    ? value.trim() : undefined;
}
function credential(source: MusicConnection): string | null {
  if ((source.kind!==undefined && source.kind!=='eclipse') || source.manifest.id!==MUZO_MANIFEST ||
      !source.manifest.resources.includes('search') || !source.manifest.resources.includes('stream')) return null;
  try {
    const url=new URL(source.url);
    if(url.origin!==MUZO_ORIGIN || url.username || url.password || url.search || url.hash || url.href!==source.url) return null;
    // Only the two documented API-key forms. Other opaque addon paths are
    // valid generic addons, but are never repurposed as REST credentials.
    return /^\/addon\/(muzo_(?:live|app)_[a-f0-9]{48})\/manifest\.json$/.exec(url.pathname)?.[1]??null;
  } catch { return null; }
}
export function supportsMuzoMetadata(source:MusicConnection):boolean {return credential(source)!==null;}
function numberHeader(value:string|null):number|undefined {
  if(value===null||!/^\d{1,9}(?:\.\d{1,2})?$/.test(value))return;
  const n=Number(value);return Number.isFinite(n)&&n>=0?n:undefined;
}
function tomorrowUtc():number {
  const d=new Date();return Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()+1);
}
function result(status:MuzoMetadataStatus,remaining?:number,tracks:EclipseTrack[]=[]):MuzoMetadataResult{
  return {status,tracks,...(remaining===undefined?{}:{remaining})};
}
function clone(value:MuzoMetadataResult):MuzoMetadataResult {
  return {...value,tracks:value.tracks.map(track=>({...track}))};
}
async function boundedJson(response:Response):Promise<unknown>{
  if(!/^application\/json(?:\s*;|$)/i.test(response.headers.get('Content-Type')??''))throw new Error('Unsupported metadata response.');
  const length=numberHeader(response.headers.get('Content-Length'));
  if(length!==undefined&&length>MAX_BODY_BYTES)throw new Error('Metadata response too large.');
  const reader=response.body?.getReader();
  if(!reader)throw new Error('Empty metadata response.');
  const chunks:Uint8Array[]=[];let total=0;
  try{
    while(true){
      const {done,value}=await reader.read();if(done)break;
      total+=value.byteLength;if(total>MAX_BODY_BYTES){await reader.cancel();throw new Error('Metadata response too large.');}
      chunks.push(value);
    }
  }finally{reader.releaseLock();}
  const all=new Uint8Array(total);let at=0;
  for(const chunk of chunks){all.set(chunk,at);at+=chunk.byteLength;}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(all));
}
function safeRequest(signal:AbortSignal,headers:Record<string,string>):RequestInit{
  return {method:'GET',signal,headers,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store'};
}
/** A verified Muzo autoqueue uses the same documented 11-character video ID
 * namespace as its own addon search and stream endpoint. Only compatible
 * audio rows with an exact ID are admitted; never infer or substitute a
 * differing ID, and never copy any response URL or arbitrary fields. */
export function parseMuzoAutoqueue(value:unknown,seedId:string):EclipseTrack[]{
  const doc=object(value);if(!doc||!Array.isArray(doc.tracks)||doc.tracks.length>200)throw new Error('Invalid Muzo radio metadata.');
  if(doc.count!==undefined&&(!Number.isInteger(doc.count)||doc.count!==doc.tracks.length))throw new Error('Invalid Muzo radio count.');
  const seen=new Set<string>([seedId]);const output:EclipseTrack[]=[];
  for(const raw of doc.tracks){
    const row=object(raw);if(!row)continue;
    const id=text(row.id,11)??text(row.videoId,11);
    if(!id||!VIDEO_ID.test(id)||seen.has(id)||(row.id!==undefined&&row.id!==id)||(row.videoId!==undefined&&row.videoId!==id))continue;
    if(row.type==='video'||row.recordingType==='video'||row.isSongItem===false)continue;
    if(row.type!=='song'&&row.type!=='track'&&row.recordingType!=='song'&&row.isSongItem!==true)continue;
    const title=text(row.title);
    const artists=Array.isArray(row.artists)&&row.artists.length<=10?row.artists.map(value=>text(value,120)??text(object(value)?.name,120)):undefined;
    const artist=artists?.length&&artists.every(Boolean)?artists.join(', '):text(row.artist);
    if(!title||!artist||artist.length>300)continue;
    const album=text(row.album)??text(object(row.album)?.name);
    const duration=typeof row.duration==='number'&&Number.isFinite(row.duration)&&row.duration>0&&row.duration<=24*60*60?row.duration:undefined;
    const isrc=typeof row.isrc==='string'&&/^[A-Za-z]{2}[A-Za-z0-9]{3}\d{7}$/.test(row.isrc)?row.isrc.toUpperCase():undefined;
    output.push({id,title,artist,recordingType:'song',...(album?{album}:{}),...(duration?{duration}:{}),...(isrc?{isrc}:{})});
    seen.add(id);if(output.length===MUZO_RADIO_LIMIT)break;
  }
  return output;
}
export async function muzoMetadataRadio(source:MusicConnection,seed:EclipseTrack,signal?:AbortSignal,request:typeof fetch=fetch):Promise<MuzoMetadataResult>{
  if(signal?.aborted)throw new DOMException('','AbortError');
  // Opt-in is checked here too, not only in the settings UI/provider factory.
  if(source.muzoMetadata!==true||!supportsMuzoMetadata(source)||!VIDEO_ID.test(seed.id)||seed.recordingType==='video')return result('unavailable');
  let session=sessions.get(source);
  if(!session){session={checked:false,busy:false,cached:new Map()};sessions.set(source,session);}
  if(session.blocked){
    if(session.resetAt===undefined||Date.now()<session.resetAt)return result(session.blocked.status,session.blocked.remaining);
    session.blocked=undefined;session.resetAt=undefined;session.remaining=undefined;
  }
  const cached=session.cached.get(seed.id);
  if(cached&&Date.now()-cached.at<CACHE_MS)return clone(cached.result);
  if(session.remaining!==undefined&&session.remaining<MUZO_METADATA_CREDIT){
    session.blocked={status:'rate-limited',remaining:session.remaining};session.resetAt=tomorrowUtc();
    return result('rate-limited',session.remaining);
  }
  if(session.busy)return result('unavailable',session.remaining);
  session.busy=true;
  const combined=signal?AbortSignal.any([signal,AbortSignal.timeout(8000)]):AbortSignal.timeout(8000);
  const blocked=(status:MuzoMetadataStatus,resetAt?:number)=>{
    session!.blocked={status,remaining:session!.remaining};session!.resetAt=resetAt;
    return result(status,session!.remaining);
  };
  const remember=(value:MuzoMetadataResult)=>{
    if(session!.cached.size>=32)session!.cached.delete(session!.cached.keys().next().value!);
    session!.cached.set(seed.id,{at:Date.now(),result:clone(value)});return value;
  };
  try{
    if(!session.checked){
      // A remembered manifest is not a fresh provider witness. The free
      // manifest must answer successfully with the exact installed identity
      // before any metered REST request can be sent.
      const manifest=await request(source.url,safeRequest(combined,{'Accept':'application/json'}));
      if(!manifest.ok){
        void manifest.body?.cancel().catch(()=>undefined);
        if(manifest.status===401||manifest.status===403)return blocked('access-denied');
        if(manifest.status===429)return blocked('rate-limited',tomorrowUtc());
        return remember(result('unavailable'));
      }
      const current=parseManifest(await boundedJson(manifest));
      if(current.id!==MUZO_MANIFEST||current.version!==source.manifest.version||!supportsMuzoMetadata({...source,manifest:current}))return blocked('unavailable');
      session.checked=true;
    }
    combined.throwIfAborted();
    const key=credential(source);
    if(!key||source.muzoMetadata!==true)return result('unavailable');
    const url=new URL(MUZO_ORIGIN+'/api/v1/ytm/autoqueue');
    url.searchParams.set('id',seed.id);url.searchParams.set('limit',String(MUZO_RADIO_LIMIT));url.searchParams.set('includeSeed','false');
    // Key stays in its existing addon URL storage. Extract only for this exact
    // official origin's documented header; no arbitrary URL, query or redirect.
    const response=await request(url.href,safeRequest(combined,{'Accept':'application/json','X-API-Key':key}));
    const remaining=numberHeader(response.headers.get('X-RateLimit-Remaining'));
    if(remaining!==undefined)session.remaining=remaining;
    const cost=numberHeader(response.headers.get('X-RateLimit-Cost'));
    if(!response.ok||cost!==undefined&&cost>MUZO_METADATA_CREDIT){
      void response.body?.cancel().catch(()=>undefined);
      if(response.status===401||response.status===403)return blocked('access-denied');
      if(response.status===429)return blocked('rate-limited',tomorrowUtc());
      if(cost!==undefined&&cost>MUZO_METADATA_CREDIT)return blocked('cost-changed');
      return remember(result('unavailable',session.remaining));
    }
    const tracks=parseMuzoAutoqueue(await boundedJson(response),seed.id);
    combined.throwIfAborted();
    return remember(result(tracks.length?'used':'empty',session.remaining,tracks));
  }catch{
    if(signal?.aborted)throw new DOMException('','AbortError');
    // Never log a thrown fetch error or raw provider payload; either can
    // contain the private manifest path or key.
    return remember(result('unavailable',session.remaining));
  }finally{session.busy=false;}
}
