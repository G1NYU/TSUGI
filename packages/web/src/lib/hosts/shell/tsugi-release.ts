import { kaiDistribution } from '../../edition';
import { appBridge,ask } from './bridge';

export type TsugiRelease={
  latestTag:string; latestCommit:string; currentCommit:string|null; currentVersion?:string;
  status:'same-build'|'different-build'|'unknown-build'|'newer-release';
  packageBytes:number; sha256:string; notes:string; canDownload?:boolean;
  packageName?:'Tsugi-windows-x64-setup.exe'|'Tsugi-windows-x64.zip'|'Tsugi-Kai-windows-x64-setup.exe'|'Tsugi-Kai-windows-x64.zip';
  portablePackage?:{name:'Tsugi-windows-x64.zip'|'Tsugi-Kai-windows-x64.zip';bytes:number;sha256:string};
};

type TransferProgress={bytesDownloaded:number; totalBytes:number; speed:number; fallback?:boolean};
type ReadyUpdate={tag:string; sha256:string};
type UpdateFailure='update-release-changed'|'update-busy'|'update-not-ready'|'update-shutdown-blocked'|'update-setup-unavailable'|'update-manual-setup-required'|'update-integrity'|'update-storage'|'update-rate-limit'|'update-network';

export type TsugiUpdate =
  | { phase:'idle' }
  | ({ phase:'downloading'|'verifying-hash'|'verifying-stage' } & TransferProgress)
  | ({ phase:'ready-to-restart'; retryError?:UpdateFailure } & ReadyUpdate)
  | { phase:'installing' }
  | { phase:'error'; error:UpdateFailure; installWhenReady:boolean };

const TAG=/^v(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/;
const SHA=/^[a-f\d]{40}$/;
const DIGEST=/^[a-f\d]{64}$/;
const AUTO_CHECK='tsugi-update-auto-check-v1';
const AUTO_DOWNLOAD='tsugi-update-auto-download-v1';
const RELEASE_FIELDS=new Set(['latestTag','latestCommit','currentCommit','status','packageBytes','sha256','notes','currentVersion','canDownload','packageName','portablePackage']);
const UPDATE_ERRORS=new Set<UpdateFailure>(['update-release-changed','update-manual-setup-required','update-busy','update-not-ready','update-shutdown-blocked','update-setup-unavailable','update-integrity','update-storage','update-rate-limit','update-network']);
export const TSUGI_RELEASES=kaiDistribution?'https://github.com/G1NYU/TSUGI-KAI/releases':'https://github.com/G1NYU/TSUGI/releases';
const SETUP_PACKAGE=kaiDistribution?'Tsugi-Kai-windows-x64-setup.exe':'Tsugi-windows-x64-setup.exe';
const PORTABLE_PACKAGE=kaiDistribution?'Tsugi-Kai-windows-x64.zip':'Tsugi-windows-x64.zip';

function validPackageBytes(value:unknown):value is number {
  return typeof value==='number'&&Number.isSafeInteger(value)&&value>=1&&value<=2*1024*1024*1024;
}
function validPortablePackage(value:unknown){
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const row=value as Record<string,unknown>;
  return Object.keys(row).length===3&&row.name===PORTABLE_PACKAGE&&validPackageBytes(row.bytes)&&
    typeof row.sha256==='string'&&DIGEST.test(row.sha256);
}
export function parseTsugiRelease(value:unknown):TsugiRelease {
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('release-response');
  const row=value as Record<string,unknown>;
  if(Object.keys(row).some(key=>!RELEASE_FIELDS.has(key))||
    typeof row.latestTag!=='string'||!TAG.test(row.latestTag)||
    typeof row.latestCommit!=='string'||!SHA.test(row.latestCommit)||
    !(row.currentCommit===null||(typeof row.currentCommit==='string'&&SHA.test(row.currentCommit)))||
    (row.status!==(row.currentCommit===null?'unknown-build':row.currentCommit===row.latestCommit?'same-build':'different-build')&&!(row.status==='newer-release'&&row.currentCommit!==null&&row.currentCommit!==row.latestCommit))||
    !validPackageBytes(row.packageBytes)||
    typeof row.sha256!=='string'||!DIGEST.test(row.sha256)||typeof row.notes!=='string'||[...row.notes].length>12000||
    (row.currentVersion!==undefined&&(typeof row.currentVersion!=='string'||!TAG.test('v'+row.currentVersion)))||
    (row.canDownload!==undefined&&typeof row.canDownload!=='boolean')||
    (row.packageName!==undefined&&row.packageName!==PORTABLE_PACKAGE&&row.packageName!==SETUP_PACKAGE)||
    (row.canDownload===true&&(row.packageName!==SETUP_PACKAGE||row.status!=='newer-release'))||
    (row.portablePackage!==undefined&&!validPortablePackage(row.portablePackage)))throw Error('release-response');
  return row as TsugiRelease;
}

/** Release notes may link only to this edition's own GitHub repository. */
export function safeTsugiReleaseNotesLink(href:string){
  try{
    const url=new URL(href);
    const repository=new URL(TSUGI_RELEASES);
    const repoPrefix=repository.pathname.slice(0, -'releases'.length);
    if(url.origin===repository.origin&&!url.username&&!url.password&&url.pathname.startsWith(repoPrefix))return url.href;
  }catch{}
  return '';
}

export function tsugiReleasePage(release:TsugiRelease){
  if(!TAG.test(release.latestTag))throw Error('release-tag');
  return TSUGI_RELEASES+'/tag/'+release.latestTag;
}
export function supportsTsugiReleaseCheck(){return appBridge()?.platform==='windows'&&appBridge()?.tsugiReleaseCheck===true;}
export function supportsTsugiReleaseInstall(){return supportsTsugiReleaseCheck()&&appBridge()?.tsugiReleaseInstall===true;}
export function readTsugiInstalledBuild(){
  const bridge=appBridge();
  if(!supportsTsugiReleaseCheck()||!bridge)return {};
  const rawTag=bridge.tsugiInstalledVersion;
  const tag=typeof rawTag==='string'?(rawTag.startsWith('v')?rawTag:'v'+rawTag):'';
  const commit=bridge.tsugiInstalledCommit;
  return {version:TAG.test(tag)?tag.slice(1):undefined,commit:typeof commit==='string'&&SHA.test(commit)?commit:undefined};
}

export function readTsugiAutoCheck(){
  try{return localStorage.getItem(AUTO_CHECK)!=='off';}
  catch{return false;}
}
export function writeTsugiAutoCheck(enabled:boolean){
  localStorage.setItem(AUTO_CHECK,enabled?'on':'off');
}
export function readTsugiAutoDownload(){
  try{return localStorage.getItem(AUTO_DOWNLOAD)==='on';}
  catch{return false;}
}
export function writeTsugiAutoDownload(enabled:boolean){
  localStorage.setItem(AUTO_DOWNLOAD,enabled?'on':'off');
}

let seq=0;
function requestId(){return 'tsugi-release-'+Date.now()+'-'+(++seq);}
let checkFlight:Promise<TsugiRelease>|null=null;
let lastRelease:TsugiRelease|null=null;
const releaseListeners=new Set<()=>void>();
export const getTsugiReleaseSnapshot=()=>lastRelease;
export function subscribeTsugiRelease(listener:()=>void){
  releaseListeners.add(listener);
  return ()=>{releaseListeners.delete(listener);};
}

export async function checkTsugiRelease():Promise<TsugiRelease>{
  if(!supportsTsugiReleaseCheck())throw Error('unsupported');
  if(checkFlight)return checkFlight;
  const request=requestId();
  checkFlight=ask({type:'tsugi-release-check',request},'tsugi-release-result',{timeoutMs:75000,matches:message=>message.request===request})
    .then(reply=>{
      if(reply.error==='release-rate-limit'||reply.error==='GitHub is limiting update checks. Try again later.')throw Error('release-rate-limit');
      if(reply.error||!reply.data)throw Error('release-unavailable');
      const release=parseTsugiRelease(reply.data);
      const changedOffer=lastRelease?.latestCommit!==release.latestCommit||lastRelease?.latestTag!==release.latestTag||
        lastRelease?.sha256!==release.sha256||lastRelease?.portablePackage?.sha256!==release.portablePackage?.sha256;
      if((update.phase==='ready-to-restart'&&!matchesUpdate(release,update))||(update.phase==='error'&&
        (update.error==='update-release-changed'||(update.error==='update-manual-setup-required'&&changedOffer))))setUpdate({phase:'idle'});
      lastRelease=release;
      releaseListeners.forEach(listener=>listener());
      void prepareTsugiUpdateInBackground();
      return release;
    })
    .finally(()=>{checkFlight=null;});
  return checkFlight;
}

let update:TsugiUpdate={phase:'idle'};
const updateListeners=new Set<()=>void>();
export const getTsugiUpdateSnapshot=()=>update;
export function subscribeTsugiUpdate(listener:()=>void){
  updateListeners.add(listener);
  return ()=>{updateListeners.delete(listener);};
}
function setUpdate(next:TsugiUpdate){
  update=next;
  updateListeners.forEach(listener=>listener());
}
function matchesUpdate(release:TsugiRelease|null,proof:ReadyUpdate){
  return release?.canDownload===true&&proof.tag===release.latestTag&&
    (proof.sha256===release.sha256||proof.sha256===release.portablePackage?.sha256);
}
function failure(value:unknown):UpdateFailure{
  return typeof value==='string'&&UPDATE_ERRORS.has(value as UpdateFailure)?value as UpdateFailure:'update-network';
}

export function prepareTsugiUpdateInBackground(){
  if(readTsugiAutoCheck()&&readTsugiAutoDownload()&&update.phase==='idle')return downloadTsugiUpdate(false);
}

export async function downloadTsugiUpdate(installWhenReady=true){
  const release=lastRelease, bridge=appBridge();
  if(!bridge||!supportsTsugiReleaseInstall()||!release?.canDownload||(update.phase!=='idle'&&update.phase!=='error'))return;
  const request=requestId(), portable=release.portablePackage;
  // Until native admission selects a package, two possible totals mean no measured transfer.
  const selected:{offer?:'setup'|'portable'}={offer:portable?undefined:'setup'};
  setUpdate({phase:'downloading',bytesDownloaded:0,totalBytes:portable?0:release.packageBytes,speed:0});
  const stop=bridge.subscribe(event=>{
    if(event.type!=='tsugi-update-progress'||event.request!==request)return;
    if(update.phase!=='downloading'&&update.phase!=='verifying-hash'&&update.phase!=='verifying-stage')return;
    const {bytesDownloaded,totalBytes,speed,phase}=event;
    const isSetup=totalBytes===release.packageBytes, isPortable=!!portable&&totalBytes===portable.bytes;
    if(!validPackageBytes(totalBytes)||(!isSetup&&!isPortable)||!Number.isSafeInteger(bytesDownloaded)||bytesDownloaded<0||bytesDownloaded>totalBytes||
      !Number.isFinite(speed)||speed<0)return;
    const candidate=isSetup===isPortable?undefined:isSetup?'setup':'portable';
    const sameTotal=update.totalBytes===0||update.totalBytes===totalBytes;
    if(phase==='downloading'){
      // Native may fall back to Setup before any restart. No other regression is accepted.
      const fallback=!!portable&&isSetup&&selected.offer!=='setup'&&(!sameTotal||update.phase!=='downloading');
      if(!fallback&&(update.phase!=='downloading'||!sameTotal))return;
      if(fallback)selected.offer='setup';
      else if(candidate)selected.offer=candidate;
      setUpdate({phase,bytesDownloaded,totalBytes,speed,fallback:fallback||update.fallback});
    }else if(phase==='verifying-hash'&&bytesDownloaded===totalBytes){
      // A cached Setup can jump directly to hash verification after a failed ZIP attempt.
      // Equal-size offers remain ambiguous until native sends an explicit transfer transition.
      const fallback=!!portable&&isSetup&&!isPortable&&selected.offer==='portable';
      if(!fallback&&(!sameTotal||update.phase==='verifying-stage'))return;
      if(fallback)selected.offer='setup';
      else if(candidate)selected.offer=candidate;
      setUpdate({phase,bytesDownloaded,totalBytes,speed:0,fallback:fallback||update.fallback});
    }else if(phase==='verifying-stage'&&isPortable&&sameTotal&&selected.offer!=='setup'&&
      (update.phase==='verifying-hash'||update.phase==='verifying-stage')&&bytesDownloaded===totalBytes){
      selected.offer='portable';
      setUpdate({phase,bytesDownloaded,totalBytes,speed:0});
    }
  });
  try {
    const reply=await ask({type:'tsugi-update-download',request},'tsugi-update-result',{timeoutMs:45*60*1000,matches:message=>message.request===request});
    if(reply.error){setUpdate({phase:'error',error:failure(reply.error),installWhenReady});return;}
    const proof=reply.data;
    if(proof&&typeof proof==='object'&&'stage' in proof&&proof.stage==='ready-to-restart'&&'tag' in proof&&
      typeof proof.tag==='string'&&TAG.test(proof.tag)&&proof.tag!==release.latestTag){
      setUpdate({phase:'error',error:'update-release-changed',installWhenReady});return;
    }
    if(!proof||typeof proof!=='object'||!('stage' in proof)||proof.stage!=='ready-to-restart'||
      !('tag' in proof)||proof.tag!==release.latestTag||!('sha256' in proof)||typeof proof.sha256!=='string'){
      setUpdate({phase:'error',error:'update-integrity',installWhenReady});return;
    }
    const ready={tag:release.latestTag,sha256:proof.sha256};
    if(!matchesUpdate(release,ready)||!matchesUpdate(lastRelease,ready)||
      (selected.offer==='setup'&&ready.sha256!==release.sha256)||(selected.offer==='portable'&&ready.sha256!==portable?.sha256)){
      setUpdate({phase:'error',error:'update-integrity',installWhenReady});return;
    }
    setUpdate({phase:'ready-to-restart',...ready});
    if(installWhenReady)await installTsugiUpdate();
  } catch {
    setUpdate({phase:'error',error:'update-network',installWhenReady});
  } finally {stop();}
}

export async function installTsugiUpdate(){
  if(!supportsTsugiReleaseInstall()||update.phase!=='ready-to-restart'||!matchesUpdate(lastRelease,update))return;
  const {tag,sha256}=update;
  const request=requestId();
  setUpdate({phase:'installing'});
  try {
    const reply=await ask({type:'tsugi-update-install',request},'tsugi-update-result',{timeoutMs:60000,matches:message=>message.request===request});
    if(reply.error){
      const error=failure(reply.error);
      if(error==='update-shutdown-blocked'||error==='update-setup-unavailable'||error==='update-busy'){
        setUpdate({phase:'ready-to-restart',tag,sha256,retryError:error});return;
      }
      setUpdate({phase:'error',error,installWhenReady:true});return;
    }
    const result=reply.data;
    if(!result||typeof result!=='object'||!('stage' in result)||result.stage!=='installing')setUpdate({phase:'error',error:'update-not-ready',installWhenReady:true});
  } catch {setUpdate({phase:'error',error:'update-setup-unavailable',installWhenReady:true});}
}
