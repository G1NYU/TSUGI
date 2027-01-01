import { t } from '@lingui/core/macro';
import { appBridge, ask } from './bridge';

export type WebCard = {title:string;url:string;cover?:string|null;progress?:string|null};
export type WebCapture={url:string;truncated:boolean;items:WebCard[]};
export type SavedWebCard=WebCard & {resume?:{chapter:string;index:number;finished:boolean};capturedResume?:{chapter:string;digest:string;index:number};addedAt:number;changedAt:number;openedAt:number};
export type WebSource={id:string;name:string;home:string;library?:string;lastCapture:number;cards:SavedWebCard[]};
const storageKey=(scope:string)=>'tsugi-web-sources-v1:'+scope;
const validScope=(scope:string)=>scope==='read'||/^anime-\d{1,10}$/.test(scope);
export function supportsWebSources(){return appBridge()?.platform==='windows'&&appBridge()?.backupStore===true;}
export function supportsCapturedWebPages(){return supportsWebSources()&&appBridge()?.webReaderPages===true;}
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
export type WebDirectorySite={name:string;url:string;languages:string[]};
const directoryKey=(scope:string)=>'tsugi-web-directory-v1:'+scope;
const directoryLimit=8*1024*1024;
function parseDirectory(text:string):WebDirectorySite[]{
  if(text.length>directoryLimit)throw new Error(t({id:"Choose a JSON file up to 8 MB.",message:"Choose a JSON file up to 8 MB."}));
  let data:unknown;
  try{data=JSON.parse(text);}catch{throw new Error(t({id:"Could not read the JSON. Choose a Keiyoushi index.json or a list of websites.",message:"Could not read the JSON. Choose a Keiyoushi index.json or a list of websites."}));}
  if(data&&typeof data==='object'&&'extensionList' in data){
    const list=data.extensionList;
    data=list&&typeof list==='object'&&'extensions' in list?list.extensions:[];
  }
  const entries=Array.isArray(data)?data:[data];
  const sites=new Map<string,WebDirectorySite>();
  for(const entry of entries){
    if(!entry||typeof entry!=='object')continue;
    for(const row of Array.isArray(entry.sources)?entry.sources:[entry]){
      if(!row||typeof row!=='object')continue;
      const url=websiteUrl(row.homeUrl??row.baseUrl??row.url);
      if(!url||url.length>2048)continue;
      const name=safeText(row.name,100)??safeText(entry.name,100)??new URL(url).hostname;
      if(name.length>100)continue;
      const site:WebDirectorySite=sites.get(url)??{name,url,languages:[]};
      const languages=Array.isArray(row.languages)?row.languages:[row.language??row.lang??entry.lang];
      for(const lang of languages){
        if(typeof lang==='string'&&/^[a-zA-Z0-9-]{1,16}$/.test(lang)&&site.languages.length<256&&!site.languages.includes(lang))site.languages.push(lang);
      }
      sites.set(url,site);
      if(sites.size>5000)throw new Error(t({id:"Choose a list with up to 5,000 websites.",message:"Choose a list with up to 5,000 websites."}));
    }
  }
  if(!sites.size)throw new Error(t({id:"No public HTTPS websites found. Choose a Keiyoushi index.json or a list with name and url fields.",message:"No public HTTPS websites found. Choose a Keiyoushi index.json or a list with name and url fields."}));
  const collator=new Intl.Collator(undefined,{numeric:true});
  return [...sites.values()].sort((a,b)=>collator.compare(a.name,b.name));
}
export function readWebDirectory(scope:string):WebDirectorySite[]{
  if(!validScope(scope))return [];
  try{
    const text=localStorage.getItem(directoryKey(scope));
    return text?parseDirectory(text):[];
  }catch{return [];}
}
export async function importWebDirectory(scope:string,file:File):Promise<WebDirectorySite[]>{
  if(!validScope(scope))throw new Error(t({id:"This website shelf is unavailable.",message:"This website shelf is unavailable."}));
  if(file.size>directoryLimit)throw new Error(t({id:"Choose a JSON file up to 8 MB.",message:"Choose a JSON file up to 8 MB."}));
  const sites=parseDirectory(await file.text());
  localStorage.setItem(directoryKey(scope),JSON.stringify(sites));
  return sites;
}
function card(raw:unknown,home:string):WebCard|undefined{
  if(!raw||typeof raw!=='object')return;
  const r=raw as Record<string,unknown>,title=safeText(r.title,512),url=websiteUrl(r.url,home);
  if(!title||!url)return;
  return {title,url,cover:websiteCoverUrl(r.cover,home),progress:safeText(r.progress,160)};
}
export function parseWebCapture(raw:unknown,home:string,mode:"shelf"|"chapters"="shelf"):WebCapture{
  if((mode!=="shelf"&&mode!=="chapters")||!raw||typeof raw!=='object')throw new Error(t`The website returned an invalid library.`);
  const r=raw as Record<string,unknown>,url=websiteUrl(r.url,home);
  if(!url||typeof r.truncated!=='boolean'||!Array.isArray(r.items)||r.items.length>(mode==="shelf"?80:2000))throw new Error(t`The website returned an invalid library.`);
  const seen=new Set<string>();
  const items=r.items.flatMap(value=>{
    const item=card(value,home);
    if(!item||item.url===url||seen.has(item.url))return [];
    seen.add(item.url);return [mode==="chapters"?{title:item.title,url:item.url}:item];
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
        const saved=raw.resume;
        let resume:SavedWebCard['resume'];
        if(saved&&typeof saved==='object'&&'chapter' in saved&&'index' in saved&&'finished' in saved){
          const chapter=websiteUrl(saved.chapter,home),index=saved.index;
          if(chapter&&typeof index==='number'&&Number.isInteger(index)&&index>=0&&index<2000)
            resume={chapter,index,finished:saved.finished===true};
        }
        const captured=raw.capturedResume;
        let capturedResume:SavedWebCard['capturedResume'];
        if(captured&&typeof captured==='object'&&'chapter' in captured&&'digest' in captured&&'index' in captured){
          const chapter=websiteUrl(captured.chapter,home),digest=captured.digest,index=captured.index;
          if(chapter&&typeof digest==='string'&&/^[a-f0-9]{64}$/.test(digest)&&typeof index==='number'&&Number.isInteger(index)&&index>=0&&index<512)capturedResume={chapter,digest,index};
        }
        return [{...item,resume,capturedResume,addedAt:time(raw.addedAt),changedAt:time(raw.changedAt),openedAt:time(raw.openedAt)}];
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
    cards.set(item.url,{...item,resume:previous?.resume,capturedResume:previous?.capturedResume,progress:item.progress??previous?.progress,addedAt:previous?.addedAt??now,changedAt:changed?now:previous?.changedAt??0,openedAt:previous?.openedAt??0});
  }
  return {...source,library:capture.url,lastCapture:now,cards:[...cards.values()]};
}
export type WebSourceBounds={x:number;y:number;width:number;height:number};
type Action={kind:'open';scope:string;source:string;home:string;url:string;bounds:WebSourceBounds}|{kind:'bounds';scope:string;source:string;bounds:WebSourceBounds}|{kind:'navigate';scope:'read';source:string;expected_page:string;url:string}|{kind:'capture';scope:string;source:string;mode?:'chapters';expected_page?:string}|{kind:'capture-pages';scope:'read';source:string;expected_page:string}|{kind:'cancel-page-capture';scope:'read';source:string;capture_request:string}|{kind:'read-page';scope:'read';source:string;session:string;index:number}|{kind:'close-pages';scope:'read';source:string;session:string}|{kind:'back'|'close';scope:string;source:string}|{kind:'forget';scope:string;source:string;home:string};
let sequence=0;
export async function webSourceRequest(action:Action):Promise<unknown>{
  if(!supportsWebSources())throw new Error(t`Website sources require the Windows desktop app.`);
  const request='web-source-'+Date.now()+'-'+(++sequence);
  try{
    const response=await ask({type:'web-source-request',request,action},'web-source-result',{matches:m=>m.request===request,timeoutMs:action.kind==='read-page'?30000:action.kind==='capture-pages'?120000:15000});
    if(response.error||response.data==null)throw new Error(response.error||t`The website did not respond.`);
    return response.data;
  }catch(reason){
    if(action.kind==='capture-pages')void webSourceRequest({kind:'cancel-page-capture',scope:'read',source:action.source,capture_request:request}).catch(()=>{});
    throw reason;
  }
}

export type CapturedPageSummary={session:string;manifestDigest:string;count:number;capturedOnly:true};
export function parseCapturedPageSummary(raw:unknown):CapturedPageSummary{
  if(!raw||typeof raw!=='object')throw new Error(t`The captured pages could not be verified.`);
  const r=raw as Record<string,unknown>;
  if(typeof r.session!=='string'||! /^[a-f0-9]{32}$/.test(r.session)||typeof r.manifestDigest!=='string'||! /^[a-f0-9]{64}$/.test(r.manifestDigest)||typeof r.count!=='number'||!Number.isInteger(r.count)||r.count<1||r.count>512||r.capturedOnly!==true)
    throw new Error(t`The captured pages could not be verified.`);
  return {session:r.session,manifestDigest:r.manifestDigest,count:r.count,capturedOnly:true};
}
export async function readCapturedPage(source:string,summary:CapturedPageSummary,index:number,signal:AbortSignal):Promise<string>{
  signal.throwIfAborted();
  if(!Number.isInteger(index)||index<0||index>=summary.count)throw new Error(t`Invalid captured page.`);
  const raw=await webSourceRequest({kind:'read-page',scope:'read',source,session:summary.session,index});
  signal.throwIfAborted();
  if(!raw||typeof raw!=='object')throw new Error(t`Invalid captured page.`);
  const r=raw as Record<string,unknown>;
  if(r.session!==summary.session||r.index!==index||typeof r.path!=='string'||!r.path.startsWith('/__tsugi_read/page/web-'+summary.session+'-')||!/^\d+$/.test(r.path.slice(('/__tsugi_read/page/web-'+summary.session+'-').length)))throw new Error(t`Invalid captured page.`);
  // Only a native-generated same-app slot, never a website URL. Drain this
  // bounded local response before requesting another native single-slot image.
  const response=await fetch(r.path,{cache:'no-store',signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw new Error(t`Could not load this captured page.`);
  const blob=await response.blob();signal.throwIfAborted();
  if(!['image/png','image/jpeg','image/webp','image/gif'].includes(blob.type)||!blob.size||blob.size>16*1024*1024)throw new Error(t`Invalid captured page.`);
  return URL.createObjectURL(blob);
}
export function capturedPageStart(card:SavedWebCard|undefined,chapter:string,summary:CapturedPageSummary):number{
  const saved=card?.capturedResume;
  return saved?.chapter===chapter&&saved.digest===summary.manifestDigest&&Number.isInteger(saved.index)&&saved.index>=0&&saved.index<summary.count?saved.index:0;
}
