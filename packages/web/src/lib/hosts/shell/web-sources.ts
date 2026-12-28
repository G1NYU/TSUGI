import { t } from '@lingui/core/macro';
import { appBridge, ask } from './bridge';

export type WebCard = {title:string;url:string;cover?:string|null;progress?:string|null};
export type WebCapture={url:string;truncated:boolean;items:WebCard[]};
export type SavedWebCard=WebCard & {addedAt:number;changedAt:number;openedAt:number};
export type WebSource={id:string;name:string;home:string;library?:string;lastCapture:number;cards:SavedWebCard[]};
const storageKey=(scope:string)=>'tsugi-web-sources-v1:'+scope;
const validScope=(scope:string)=>scope==='read'||/^anime-\d{1,10}$/.test(scope);
export function supportsWebSources(){return appBridge()?.platform==='windows'&&appBridge()?.backupStore===true;}
export function websiteUrl(raw:unknown,base?:string):string|undefined{
  if(typeof raw!=='string'||raw.length>2048||/[\u0000-\u001f\u007f]/.test(raw))return;
  try{
    const url=new URL(raw);
    if(url.protocol!=='https:'||url.port||url.username||url.password||!url.hostname.includes('.')||
      /(?:\.localhost|\.local|\.internal|\.lan|\.invalid)$/i.test(url.hostname.replace(/\.$/,''))||
      /^[\d.]+$/.test(url.hostname)||url.hostname.startsWith('['))return;
    if(base&&url.origin!==new URL(base).origin)return;
    for(const key of url.searchParams.keys())if(/token|password|secret|signature|credential|authorization|session|cookie|api_key|apikey|access_key|auth|code/i.test(key))return;
    if(/(?:token|password|secret|authorization|code)=/i.test(url.hash))return;
    return url.href;
  }catch{return;}
}
/** Only child-host covers and explicitly witnessed public site/CDN pairs. */
export function websiteCoverUrl(raw:unknown,home:string):string|undefined{
  const valid=websiteUrl(raw);
  if(!valid)return;
  const url=new URL(valid),source=new URL(home);
  const mangago=source.hostname==='www.mangago.me' && /^(?:i[0-9]|pic1)\.mangapicgallery\.com$/.test(url.hostname);
  return url.origin===source.origin||url.hostname.endsWith('.'+source.hostname)||mangago?valid:undefined;
}
function safeText(value:unknown,max:number):string|undefined{
  return typeof value==='string'&&value.trim().length>0&&value.length<=max&&!/[\u0000-\u001f\u007f]/.test(value)?value.trim():undefined;
}
function card(raw:unknown,home:string):WebCard|undefined{
  if(!raw||typeof raw!=='object')return;
  const r=raw as Record<string,unknown>,title=safeText(r.title,512),url=websiteUrl(r.url,home);
  if(!title||!url)return;
  return {title,url,cover:websiteCoverUrl(r.cover,home),progress:safeText(r.progress,160)};
}
export function parseWebCapture(raw:unknown,home:string):WebCapture{
  if(!raw||typeof raw!=='object')throw new Error(t`The website returned an invalid library.`);
  const r=raw as Record<string,unknown>,url=websiteUrl(r.url,home);
  if(!url||typeof r.truncated!=='boolean'||!Array.isArray(r.items)||r.items.length>80)throw new Error(t`The website returned an invalid library.`);
  const seen=new Set<string>();
  const items=r.items.flatMap(value=>{
    const item=card(value,home);
    if(!item||item.url===url||seen.has(item.url))return [];
    seen.add(item.url);return [item];
  });
  return {url,truncated:r.truncated,items};
}
const time=(x:unknown)=>typeof x==='number'&&Number.isFinite(x)&&x>=0?x:0;
export function readWebSources(scope:string):WebSource[]{
  if(!validScope(scope))return [];
  try{
    const raw:unknown=JSON.parse(localStorage.getItem(storageKey(scope))??'[]');
    if(!Array.isArray(raw))return [];
    const ids=new Set<string>();
    return raw.slice(0,20).flatMap(r=>{
      if(!r||typeof r!=='object'||typeof r.id!=='string'||!/^([a-f0-9]{32})$/.test(r.id)||ids.has(r.id))return [];
      const home=websiteUrl(r.home),name=safeText(r.name,100);
      if(!home||!name||!Array.isArray(r.cards))return [];
      ids.add(r.id);const urls=new Set<string>();
      const cards=r.cards.slice(0,1000).flatMap((raw:Record<string,unknown>)=>{
        const item=card(raw,home);if(!item||urls.has(item.url))return [];urls.add(item.url);
        return [{...item,addedAt:time(raw.addedAt),changedAt:time(raw.changedAt),openedAt:time(raw.openedAt)}];
      });
      return [{id:r.id,name,home,library:websiteUrl(r.library,home),lastCapture:time(r.lastCapture),cards}];
    });
  }catch{return [];}
}
export function writeWebSources(scope:string,sources:WebSource[]){
  if(!validScope(scope)||sources.length>20)throw new Error(t`Website source limit reached.`);
  localStorage.setItem(storageKey(scope),JSON.stringify(sources));
}
/** Merge exact source URLs only. An incomplete/empty page never deletes saved titles. */
export function applyWebCapture(source:WebSource,capture:WebCapture,selected:ReadonlySet<string>,now=Date.now()):WebSource{
  const cards=new Map(source.cards.map(card=>[card.url,card]));
  for(const item of capture.items){
    if(!selected.has(item.url))continue;
    const previous=cards.get(item.url);
    if(!previous&&cards.size>=1000)throw new Error(t`This website has reached the saved-title limit.`);
    const changed=!!source.lastCapture&&(!previous||!!item.progress&&item.progress!==previous.progress);
    cards.set(item.url,{...item,progress:item.progress??previous?.progress,addedAt:previous?.addedAt??now,changedAt:changed?now:previous?.changedAt??0,openedAt:previous?.openedAt??0});
  }
  return {...source,library:capture.url,lastCapture:now,cards:[...cards.values()]};
}
export type WebSourceBounds={x:number;y:number;width:number;height:number};
type Action={kind:'open';scope:string;source:string;home:string;url:string;bounds:WebSourceBounds}|{kind:'bounds';scope:string;source:string;bounds:WebSourceBounds}|{kind:'capture'|'back'|'close';scope:string;source:string}|{kind:'forget';scope:string;source:string;home:string};
let sequence=0;
export async function webSourceRequest(action:Action):Promise<unknown>{
  if(!supportsWebSources())throw new Error(t`Website sources require the Windows desktop app.`);
  const request='web-source-'+Date.now()+'-'+(++sequence);
  const response=await ask({type:'web-source-request',request,action},'web-source-result',{matches:m=>m.request===request,timeoutMs:15000});
  if(response.error||response.data==null)throw new Error(response.error||t`The website did not respond.`);
  return response.data;
}
