/** Opaque native-owned receipt only; no source URL or generic image-cache key. */
export type ScancoreCoverSelection = { id:number; source:string; language:string; receipt:string };
export type ScancoreCoverAction = ScancoreCoverSelection & { kind:'scancore-cover' };
function record(value:unknown):value is Record<string,unknown>{
  return !!value && typeof value==='object' && !Array.isArray(value);
}
function exactKeys(value:Record<string,unknown>,keys:string[]):boolean{
  return Object.keys(value).length===keys.length&&keys.every(key=>Object.prototype.hasOwnProperty.call(value,key));
}
function sourceId(value:unknown):value is string{
  if(typeof value!=='string'||! /^-?[1-9]\d{0,18}$/.test(value))return false;
  const negative=value.startsWith('-'),digits=negative?value.slice(1):value;
  return digits.length<19||digits<=(negative?'9223372036854775808':'9223372036854775807');
}
export function parseScancoreCover(value:unknown,id:number|string,source:unknown):ScancoreCoverSelection|undefined{
  if(!record(value)||!exactKeys(value,['id','source','language','receipt'])||
    typeof value.id!=='number'||!Number.isInteger(value.id)||value.id<1||value.id>2147483647||String(value.id)!==String(id)||
    !sourceId(value.source)||value.source!==source||typeof value.language!=='string'||! /^[A-Za-z0-9-]{1,32}$/.test(value.language)||
    typeof value.receipt!=='string'||! /^[a-f0-9]{64}$/.test(value.receipt)||/^0+$/.test(value.receipt))return undefined;
  return {id:value.id,source:value.source,language:value.language,receipt:value.receipt};
}
export function matchesScancoreCoverResponse(value:unknown,expected:ScancoreCoverSelection):boolean{
  return record(value)&&exactKeys(value,['path','mangaId','source','language','receipt'])&&
    typeof value.path==='string'&&/^\/__tsugi_read\/page\/cover-[a-f0-9]{64}$/.test(value.path)&&!/^0+$/.test(value.path.slice(-64))&&value.mangaId===expected.id&&value.source===expected.source&&
    value.language===expected.language&&value.receipt===expected.receipt;
}
export function isScancoreCoverMutation(kind:string):boolean{
  return ['install-extension','update-extension','uninstall-extension','revoke-source-permissions',
    'review-source-permissions','apply-source-preference','remove-store','refresh-extensions','add-store'].includes(kind);
}
// No compressed cache for this source lane. Explicit mutation invalidates
// queued/in-flight jobs and mounted object URLs before native mutation begins.
let epoch:object={};
const subscribers=new Set<()=>void>();
export const scancoreCoverEpoch=()=>epoch;
export function invalidateScancoreCovers(){
  epoch={};
  for(const cb of [...subscribers]){try{cb();}catch{/* do not block native revocation */}}
}
export function subscribeScancoreCoverInvalidation(cb:()=>void):()=>void{
  subscribers.add(cb);return ()=>{subscribers.delete(cb);};
}
