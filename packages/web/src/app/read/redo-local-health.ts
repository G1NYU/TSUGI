import type { EngineSourceInventory, ReaderIdentity } from '@/lib/hosts/shell/reader-engines';

// Device-local observations of actual viewed pages; never shared/telemetry or a
// claim of provider-wide availability. No title, URL, or raw chapter ID is saved.
export const REDO_HEALTH_CHANGED='tsugi-redo-local-health-changed';
const KEY='tsugi.redo.local-health.v1', WEEK=7*24*60*60*1000, MAX=1500, MAX_BYTES=1024*1024;
const hex=(s:unknown,n:number):s is string=>typeof s==='string'&&s.length===n&&/^[0-9a-f]+$/.test(s);
const sourceId=(s:unknown):s is string=>typeof s==='string'&&/^[A-Z_][A-Z_0-9]{3,255}$/.test(s);
const stamp=(n:unknown,now:number):n is number=>Number.isSafeInteger(n)&&Number(n)>=0&&Number(n)<=now&&now-Number(n)<WEEK;
const fields=(x:object,names:string[])=>Object.keys(x).length===names.length&&Object.keys(x).every(k=>names.includes(k));
type Binding={sourceId:string;revision:string;runtimeRevision:string;sourceBinding:string};
export type LocalRedoHealthReceipt=Binding&{checkedAt:number;status:'readable'|'unavailable'};
type Pending=Binding&{checkedAt:number;chapterHash:string;sessionHash:string;count:number;resume:number};
type State={receipts:LocalRedoHealthReceipt[];pending:Pending[]};
const bindingFields=['sourceId','revision','runtimeRevision','sourceBinding'];
function isBinding(x:unknown):x is Binding {const v=x as Binding;return !!v&&typeof v==='object'&&sourceId(v.sourceId)&&hex(v.revision,40)&&hex(v.runtimeRevision,64)&&hex(v.sourceBinding,64);}
const key=(x:Binding)=>[x.sourceId,x.revision,x.runtimeRevision,x.sourceBinding].join(':');
function parse(raw:string|null,now:number):State {
  const empty=()=>({receipts:[],pending:[]});
  if(!raw||raw.length>MAX_BYTES||!Number.isSafeInteger(now))return empty();
  try{
    const v=JSON.parse(raw) as State;
    if(!v||typeof v!=='object'||!fields(v,['receipts','pending'])||!Array.isArray(v.receipts)||!Array.isArray(v.pending)||v.receipts.length+v.pending.length>MAX)return empty();
    const receipts=v.receipts.filter(r=>isBinding(r)&&fields(r,[...bindingFields,'checkedAt','status'])&&(r.status==='readable'||r.status==='unavailable')&&stamp(r.checkedAt,now));
    const pending=v.pending.filter(p=>isBinding(p)&&fields(p,[...bindingFields,'checkedAt','chapterHash','sessionHash','count','resume'])&&stamp(p.checkedAt,now)&&hex(p.chapterHash,64)&&hex(p.sessionHash,64)&&Number.isSafeInteger(p.count)&&p.count>=1&&p.count<=2000&&Number.isSafeInteger(p.resume)&&p.resume>=0&&p.resume<p.count);
    // Duplicate/conflicting exact keys are not evidence.
    const unique=<T extends Binding>(rows:T[])=>{const counts=new Map<string,number>();for(const r of rows)counts.set(key(r),(counts.get(key(r))??0)+1);return rows.filter(r=>counts.get(key(r))===1)};
    return {receipts:unique(receipts),pending:unique(pending)};
  }catch{return empty()}
}
function state(now:number):State {try{return parse(localStorage.getItem(KEY),now)}catch{return {receipts:[],pending:[]}}}
function write(v:State){try{
  const combined=[...v.receipts.map(row=>({row,kind:'receipts' as const})),...v.pending.map(row=>({row,kind:'pending' as const}))].sort((a,b)=>b.row.checkedAt-a.row.checkedAt).slice(0,MAX);
  const next={receipts:combined.filter(r=>r.kind==='receipts').map(r=>r.row),pending:combined.filter(r=>r.kind==='pending').map(r=>r.row)};
  const raw=JSON.stringify(next);if(raw.length>MAX_BYTES)return;
  localStorage.setItem(KEY,raw);window.dispatchEvent(new Event(REDO_HEALTH_CHANGED));
}catch{/* Storage denial never interrupts reading. */}}
function binding(inventory:EngineSourceInventory|null,id:string):Binding|undefined {
  if(!inventory||inventory.engine!=='kotatsu-redo'||!inventory.complete||!hex(inventory.revision,40)||!hex(inventory.healthRuntime,64)||!sourceId(id))return;
  const row=inventory.nodes.find(r=>r.identity.engine==='kotatsu-redo'&&r.identity.kind==='source'&&r.identity.id===id);
  if(!row||!row.desktopReadable||row.upstreamBroken||row.pageSupport==='viewer-required'||!hex(row.sourceBinding,64))return;
  return {sourceId:id,revision:inventory.revision,runtimeRevision:inventory.healthRuntime,sourceBinding:row.sourceBinding};
}
export function localRedoHealthReceipts(inventory:EngineSourceInventory|null,now=Date.now()):LocalRedoHealthReceipt[]{return state(now).receipts.filter(r=>{const current=binding(inventory,r.sourceId);return !!current&&key(current)===key(r)})}
const witnessed=new Map<string,number>(); // ephemeral exact catalogue IDs, never persisted
function witnessKey(b:Binding,id:string){return `${key(b)}:${id}`}
export function noteRedoCatalogue(inventory:EngineSourceInventory|null,id:string,items:readonly {identity:ReaderIdentity<'manga'>}[],now=Date.now()){
  const b=binding(inventory,id);if(!b||!Number.isSafeInteger(now))return;
  for(const item of items.slice(0,1500)){const row=item.identity;if(row?.engine==='kotatsu-redo'&&row.kind==='manga'&&typeof row.id==='string'&&row.id.startsWith(id+':')&&/^-?(?:0|[1-9]\d{0,18})$/.test(row.id.slice(id.length+1))){const k=witnessKey(b,row.id);witnessed.delete(k);witnessed.set(k,now);}}
  while(witnessed.size>MAX)witnessed.delete(witnessed.keys().next().value!);
}
export function forgetRedoHealth(inventory:EngineSourceInventory|null,id:string,now=Date.now()){
  const b=binding(inventory,id);if(!b)return;forget(b,now);
}
// Failed chapter/page is a recent device-local observation, not a verdict on
// every chapter. Retry is permitted; only a genuine complete observation replaces it.
export function markRedoReadUnavailable(inventory:EngineSourceInventory|null,id:string,now=Date.now()){
  const b=binding(inventory,id);if(b)markUnavailable(b,now);
}
// Native closed error strings only. Infrastructure, cancellation and transient
// provider errors may invalidate earlier confidence but do not assert unreadability.
const unavailableMessages=new Set([
  'This source requires a feature Kotatsu Reader does not support.',
  'This source requires browser verification.',
  'The Kotatsu source returned no chapter images. The source may have changed.',
  'The Kotatsu source returned an invalid chapter page list.',
  'The Kotatsu source returned an unsupported page image address.',
  'The Kotatsu source returned an unsupported image format instead of a readable image.',
  'The Kotatsu source returned invalid or oversized image data.',
  'The Kotatsu source denied access to the request.',
  'The requested Kotatsu source content is unavailable.',
]);
export function noteRedoReadFailure(inventory:EngineSourceInventory|null,id:string,error:unknown,now=Date.now()){
  const b=binding(inventory,id);if(!b)return;
  if(error instanceof Error&&error.name==='AbortError')return;
  if(error instanceof Error&&unavailableMessages.has(error.message))markUnavailable(b,now);
  else forget(b,now);
}
function markUnavailable(b:Binding,now:number){
  if(!stamp(now,now))return;
  const v=state(now),k=key(b);
  v.pending=v.pending.filter(p=>key(p)!==k);
  v.receipts=[...v.receipts.filter(r=>key(r)!==k),{...b,checkedAt:now,status:'unavailable'}];
  write(v);
}
function forget(b:Binding,now:number){const v=state(now),k=key(b);const receipts=v.receipts.filter(r=>key(r)!==k||r.status==='unavailable'),pending=v.pending.filter(r=>key(r)!==k);if(receipts.length!==v.receipts.length||pending.length!==v.pending.length)write({receipts,pending});}
export function beginRedoHealthAttempt(inventory:EngineSourceInventory|null,manga:ReaderIdentity<'manga'>,chapterHash:string|undefined,sessionHash:string|undefined,count:number,resume:number,clock=Date.now){
  const id=manga?.id?.split(':')[0];const b=typeof id==='string'?binding(inventory,id):undefined;
  if(!b||manga.engine!=='kotatsu-redo'||manga.kind!=='manga'||!hex(chapterHash,64)||!hex(sessionHash,64)||!Number.isSafeInteger(count)||count<1||count>2000||!Number.isSafeInteger(resume)||resume<0||resume>=count)return;
  const k=key(b),now=clock(),v=state(now),prior=v.pending.find(p=>key(p)===k&&p.chapterHash===chapterHash&&p.count===count&&p.resume===resume&&p.sessionHash!==sessionHash);
  const initial=stamp(witnessed.get(witnessKey(b,manga.id)),now), fetched=new Map<number,string>(),seen=new Set<number>();let saved:number|undefined,failed=false,closed=false;
  const wanted=new Set([0,Math.floor(count/2),resume]);
  function fail(error:unknown){if(!failed&&!closed){
    if(error instanceof Error&&error.name==='AbortError')return;
    failed=true;
    if(error instanceof Error&&unavailableMessages.has(error.message))markUnavailable(b!,clock());
    else forget(b!,clock());
  }}
  return {
    fetched(index:number,url:string){if(!closed&&!failed&&Number.isSafeInteger(index)&&index>=0&&index<count&&typeof url==='string'&&url.startsWith('blob:'))fetched.set(index,url)},
    visible(index:number,url:string){if(closed||failed||!wanted.has(index)||fetched.get(index)!==url)return;seen.add(index);
      if(prior&&index===resume){const time=clock(),latest=state(time);if(!stamp(time,time)||!latest.pending.some(p=>key(p)===k&&p.chapterHash===chapterHash&&p.sessionHash===prior.sessionHash&&p.count===count&&p.resume===resume))return;
        latest.pending=latest.pending.filter(p=>key(p)!==k);latest.receipts=[...latest.receipts.filter(r=>key(r)!==k),{...b,checkedAt:time,status:'readable'}];write(latest);
      }
    },
    saved(index:number){if(!closed&&!failed&&Number.isSafeInteger(index)&&index>=0&&index<count)saved=index;},
    closed(confirmed:boolean){if(closed)return;closed=true;if(!confirmed||failed||!initial||prior||saved===undefined||!seen.has(0)||!seen.has(Math.floor(count/2)))return;
      const time=clock(),latest=state(time);if(!stamp(time,time))return;
      latest.pending=[...latest.pending.filter(p=>key(p)!==k),{...b,checkedAt:time,chapterHash,sessionHash,count,resume:saved}];write(latest);
    },
    failed:fail,
    decodeFailed(index:number,url:string){if(!closed&&!failed&&fetched.get(index)===url){failed=true;markUnavailable(b!,clock());}},
  };
}
