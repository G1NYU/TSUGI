import { kaiDistribution } from '../../edition';
import { appBridge,ask } from './bridge';

export type InstallMode='fast'|'setup';
export type TsugiRelease={
  latestTag:string; latestCommit:string; currentCommit:string|null; currentVersion?:string;
  status:'same-build'|'different-build'|'unknown-build'|'newer-release';
  packageBytes:number; sha256:string; notes:string; canDownload?:boolean;
  packageName?:'Tsugi-windows-x64-setup.exe'|'Tsugi-windows-x64.zip'|'Tsugi-Kai-windows-x64-setup.exe'|'Tsugi-Kai-windows-x64.zip';
  installMode?:InstallMode|'manual'; installReason?:'eligible'|'machine-eligible'|'all-users'|'legacy-layout'|'package-unavailable'|'repair'; setupAvailable?:boolean;
  portablePackage?:{name:'Tsugi-windows-x64.zip'|'Tsugi-Kai-windows-x64.zip';bytes:number;sha256:string};
};

type TransferProgress={bytesDownloaded:number; totalBytes:number; speed:number; mode:InstallMode};
type ReadyUpdate={tag:string; sha256:string; mode:InstallMode};
type UpdateFailure='update-authorization-cancelled'|'update-authorization-unavailable'|'update-other-session-active'|'update-fast-unavailable'|'update-release-changed'|'update-busy'|'update-not-ready'|'update-shutdown-blocked'|'update-setup-unavailable'|'update-manual-setup-required'|'update-integrity'|'update-storage'|'update-rate-limit'|'update-network';

export type TsugiUpdate =
  | { phase:'idle' }
  | ({ phase:'authorizing'|'downloading'|'verifying-hash'|'verifying-stage' } & TransferProgress)
  | ({ phase:'ready-to-restart'; retryError?:UpdateFailure } & ReadyUpdate)
  | { phase:'installing'; mode:InstallMode }
  | { phase:'error'; error:UpdateFailure; installWhenReady:boolean; mode:InstallMode };

const TAG=/^v(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/;
const SHA=/^[a-f\d]{40}$/;
const DIGEST=/^[a-f\d]{64}$/;
const AUTO_CHECK='tsugi-update-auto-check-v1';
const AUTO_DOWNLOAD='tsugi-update-auto-download-v1';
const RELEASE_FIELDS=new Set(['latestTag','latestCommit','currentCommit','status','packageBytes','sha256','notes','currentVersion','canDownload','packageName','portablePackage','installMode','installReason','setupAvailable']);
const UPDATE_ERRORS=new Set<UpdateFailure>(['update-authorization-cancelled','update-authorization-unavailable','update-other-session-active','update-fast-unavailable','update-release-changed','update-manual-setup-required','update-busy','update-not-ready','update-shutdown-blocked','update-setup-unavailable','update-integrity','update-storage','update-rate-limit','update-network']);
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
    (row.portablePackage!==undefined&&!validPortablePackage(row.portablePackage))||
    (row.installMode!==undefined&&(
      !['fast','setup','manual'].includes(String(row.installMode))||
      !['eligible','machine-eligible','all-users','legacy-layout','package-unavailable','repair'].includes(String(row.installReason))||
      typeof row.setupAvailable!=='boolean'||
      (row.installMode==='fast'&&(!['eligible','machine-eligible'].includes(String(row.installReason))||!validPortablePackage(row.portablePackage)))||
      (row.installMode==='setup'&&(!row.setupAvailable||!['all-users','legacy-layout','package-unavailable'].includes(String(row.installReason))))||
      (row.installMode==='manual'&&(row.setupAvailable||row.installReason!=='repair'))))||
    (row.installMode===undefined&&(row.installReason!==undefined||row.setupAvailable!==undefined)))throw Error('release-response');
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
        lastRelease?.sha256!==release.sha256||lastRelease?.portablePackage?.sha256!==release.portablePackage?.sha256||
        lastRelease?.installMode!==release.installMode||lastRelease?.setupAvailable!==release.setupAvailable;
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
    (proof.mode==='fast'?release.installMode==='fast'&&proof.sha256===release.portablePackage?.sha256:
      release.setupAvailable===true&&proof.sha256===release.sha256);
}
function failure(value:unknown):UpdateFailure{
  return typeof value==='string'&&UPDATE_ERRORS.has(value as UpdateFailure)?value as UpdateFailure:'update-network';
}

export function prepareTsugiUpdateInBackground(){
  if(lastRelease?.installMode==='fast'&&lastRelease.installReason==='eligible'&&readTsugiAutoCheck()&&readTsugiAutoDownload()&&update.phase==='idle')return downloadTsugiUpdate(false,'fast');
}

export async function downloadTsugiUpdate(installWhenReady=true,mode:InstallMode|undefined=lastRelease?.installMode==='fast'?'fast':lastRelease?.installMode==='setup'?'setup':undefined){
  const release=lastRelease, bridge=appBridge();
  if(!bridge||!supportsTsugiReleaseInstall()||!release?.canDownload||!mode||(update.phase!=='idle'&&update.phase!=='error'))return;
  if(mode==='fast'&&(release.installMode!=='fast'||(!installWhenReady&&release.installReason!=='eligible'))||
    mode==='setup'&&(!release.setupAvailable||!installWhenReady))return;
  const request=requestId(), portable=release.portablePackage;
  const total=mode==='fast'?portable?.bytes:release.packageBytes;
  if(!total)return;
  setUpdate({phase:'downloading',mode,bytesDownloaded:0,totalBytes:total,speed:0});
  const stop=bridge.subscribe(event=>{
    if(event.type!=='tsugi-update-progress'||event.request!==request)return;
    if(update.phase!=='authorizing'&&update.phase!=='downloading'&&update.phase!=='verifying-hash'&&update.phase!=='verifying-stage')return;
    const {bytesDownloaded,totalBytes,speed,phase}=event;
    // Never switch packages under consent for this exact mode.
    if(totalBytes!==total||!Number.isSafeInteger(bytesDownloaded)||bytesDownloaded<0||bytesDownloaded>totalBytes||
      !Number.isFinite(speed)||speed<0)return;
    if(phase==='authorizing'&&mode==='fast'&&release.installReason==='machine-eligible'&&
      (update.phase==='authorizing'||update.phase==='downloading'&&update.bytesDownloaded===0)&&bytesDownloaded===0&&speed===0){
      setUpdate({phase,mode,bytesDownloaded,totalBytes,speed});
    }else if(phase==='downloading'&&(update.phase==='authorizing'||update.phase==='downloading')){
      setUpdate({phase,mode,bytesDownloaded,totalBytes,speed});
    }else if(phase==='verifying-hash'&&update.phase!=='verifying-stage'&&bytesDownloaded===totalBytes){
      setUpdate({phase,mode,bytesDownloaded,totalBytes,speed:0});
    }else if(phase==='verifying-stage'&&mode==='fast'&&(update.phase==='verifying-hash'||update.phase==='verifying-stage')&&bytesDownloaded===totalBytes){
      setUpdate({phase,mode,bytesDownloaded,totalBytes,speed:0});
    }
  });
  const fail=(error:UpdateFailure)=>setUpdate({phase:'error',mode,error,installWhenReady});
  try {
    const reply=await ask({type:'tsugi-update-download',request,mode},'tsugi-update-result',{timeoutMs:45*60*1000,matches:message=>message.request===request});
    if(reply.error){fail(failure(reply.error));return;}
    const proof=reply.data;
    if(proof&&typeof proof==='object'&&'stage' in proof&&proof.stage==='ready-to-restart'&&'tag' in proof&&
      typeof proof.tag==='string'&&TAG.test(proof.tag)&&proof.tag!==release.latestTag){
      fail('update-release-changed');return;
    }
    if(!proof||typeof proof!=='object'||!('stage' in proof)||proof.stage!=='ready-to-restart'||
      !('mode' in proof)||proof.mode!==mode||!('tag' in proof)||proof.tag!==release.latestTag||!('sha256' in proof)||typeof proof.sha256!=='string'){
      fail('update-integrity');return;
    }
    const ready={tag:release.latestTag,sha256:proof.sha256,mode};
    if(!matchesUpdate(release,ready)||!matchesUpdate(lastRelease,ready)){fail('update-integrity');return;}
    setUpdate({phase:'ready-to-restart',...ready});
    if(installWhenReady)await installTsugiUpdate();
  } catch {fail('update-network');}
  finally {stop();}
}

export async function installTsugiUpdate(){
  if(!supportsTsugiReleaseInstall()||update.phase!=='ready-to-restart'||!matchesUpdate(lastRelease,update))return;
  const {tag,sha256,mode}=update;
  const request=requestId();
  setUpdate({phase:'installing',mode});
  try {
    const reply=await ask({type:'tsugi-update-install',request},'tsugi-update-result',{timeoutMs:60000,matches:message=>message.request===request});
    if(reply.error){
      const error=failure(reply.error);
      if(error==='update-shutdown-blocked'||error==='update-setup-unavailable'||error==='update-busy'){
        setUpdate({phase:'ready-to-restart',tag,sha256,mode,retryError:error});return;
      }
      setUpdate({phase:'error',mode,error,installWhenReady:true});return;
    }
    const result=reply.data;
    if(!result||typeof result!=='object'||!('stage' in result)||result.stage!=='installing')setUpdate({phase:'error',mode,error:'update-not-ready',installWhenReady:true});
  } catch {setUpdate({phase:'error',mode,error:'update-setup-unavailable',installWhenReady:true});}
}
