import { t } from '@lingui/core/macro';
import React from 'react';
import { appBridge,ask } from '@/lib/hosts/shell/bridge';
import type { SourceInfo } from '@/lib/jellyfin/types';
import { settings, useSetting } from '@/lib/settings';
import { createLive } from '@/lib/live-value';

export const usesStreamEngine = (source?:SourceInfo) => !!(source?.aiostreams?.torrent||source?.aiostreams?.usenet);
export const hasStreamEngine = () => appBridge()?.platform==='windows' && !!appBridge()?.streamEngine;
export interface EngineStats {kind:string;state:string;waiting:string|null;problem:string|null;buffered:{bytes:number;seconds:number|null};rate:{down:number;up:number};sources:{known:number;connected:number;sending:number};detail:Record<string,unknown>}

export function syncEngineSettings() {
  if(!hasStreamEngine())return;
  const s=settings.streamEngine;
  appBridge()?.send({type:'engine-settings',torrent:s.torrent.read(),usenet:s.usenet.read(),upload:Math.max(0,Math.min(10240,s.upload.read()))*1024,cache:Math.max(0,Math.min(20,s.cache.read()))*2**30,incoming:false,vpn:null,clientVersion:null});
}

/** A selected version with a torrent/NZB is handled privately by the native engine. */
export function engineReference(source:SourceInfo) {
  const ext=source.aiostreams;
  if(!ext?.filename?.trim())return null;
  if(ext?.torrent&&!ext.usenet) return {torrent:{...ext.torrent,filename:ext.filename}};
  if(ext?.usenet&&!ext.torrent) return {usenet:{...ext.usenet,filename:ext.filename}};
  return null;
}

const basename=(value:string)=>value.split(/[\\/]/).pop()?.toLowerCase();
function loopbackUrl(value:string,expected:string) {
  try {const u=new URL(value);return basename(decodeURIComponent(u.pathname))===basename(expected)&&u.protocol==='http:'&&['127.0.0.1','[::1]'].includes(u.hostname)&&!!u.port&&!u.username&&!u.password?u.href:undefined;}catch{return undefined;}
}

export function useEngineLink(source:SourceInfo|undefined) {
  const [torrent]=useSetting(settings.streamEngine.torrent),[usenet]=useSetting(settings.streamEngine.usenet);
  const [attempt,setAttempt]=React.useState(0);
  const [stats]=React.useState(()=>createLive<EngineStats|null>(null));
  const key=usesStreamEngine(source)?source?.Id:undefined;
  const ref=React.useRef(source);ref.current=source;
  const [result,setResult]=React.useState<{key:string;attempt:number;url?:string;error?:string;status?:string}>();
  const enabled=hasStreamEngine()&&(source?.aiostreams?.torrent?torrent:usenet);
  React.useEffect(()=>{
    if(!key||!enabled)return;
    const source=ref.current;
    const native=appBridge();
    const selected=source?engineReference(source):null;
    if(!native||!selected){setResult({key,attempt,error:t`This version has no usable stream reference.`});return;}
    const id=crypto.randomUUID();let active=true,started=false;stats.set(null);
    const update=(patch:{url?:string;error?:string;status?:string})=>{if(active)setResult({key,attempt,...patch});};
    syncEngineSettings();
    const fail=(error:string)=>{if(!active)return;clearTimeout(timer);update({error});stop();native.send({type:'stream-close',id});active=false;};
    const stop=native.subscribe(m=>{
      if(!('id'in m)||m.id!==id)return;
      if(m.type==='stream-ready'){
        const url=loopbackUrl(m.url,source!.aiostreams!.filename!);if(!url)return fail(t`The stream engine returned an invalid local address.`);
        clearTimeout(timer);started=true;update({url});
      }else if(m.type==='stream-files')fail(t`This release has more than one file. Choose a version with an exact file.`);
      else if(m.type==='stream-failed'||m.type==='stream-corrupt')fail(t`The stream could not be played. Try another version.`);
      else if(m.type==='stream-stats'){
        stats.set(m.stats);if(started)return;
        const status=m.stats.waiting==='sources'?t`Finding sources…`:m.stats.waiting==='details'?t`Reading the release…`:t`Buffering the start…`;
        update({status});
      }
    });
    const timer=setTimeout(()=>fail(t`The stream took too long to start. Try another version.`),90000);
    // No implicit largest-file choice; the native host only opens an exact or unambiguous file.
    native.send({type:'stream-open',id,...selected,bitrate:null});native.send({type:'stream-stats',id,on:true});
    return ()=>{clearTimeout(timer);if(active){active=false;stop();native.send({type:'stream-close',id});}};
  },[key,enabled,attempt,stats]);
  const current=result?.key===key&&result?.attempt===attempt?result:undefined;
  const error=key&&!enabled?t`Enable the appropriate stream engine in player settings.`:current?.error;
  return {needed:!!key,url:enabled?current?.url:undefined,error,status:current?.status,stats,retry:()=>setAttempt(n=>n+1)};
}

/** Probe at most two real direct links; never use a server API URL containing an account token. */
export async function probeVersion(source:SourceInfo):Promise<boolean> {
  const bridge=appBridge();
  if(!hasStreamEngine()||!bridge||usesStreamEngine(source)||source.aiostreams?.ytId||Object.keys(source.RequiredHttpHeaders??{}).length||!source.Path)return false;
  try {
    const u=new URL(source.Path);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)return false;
    const request=crypto.randomUUID();
    const result=await ask({type:'engine-probe',request,url:source.Path,headers:{}},'engine-probed',{matches:m=>m.request===request,timeoutMs:100000});
    const expected=source.Size??source.aiostreams?.size;
    return !result.error&&(result.status===200||result.status===206)&&result.size!==0&&!(expected&&result.size&&result.size<expected/4);
  }catch{return false;}
}

/** The earlier eligible provider gets a short grace period if the later one answers first. */
export function firstReady<T>(items:readonly T[],probe:(item:T)=>Promise<boolean>,graceMs=2000):Promise<T|undefined>{
  if(!items.length)return Promise.resolve(undefined);
  return new Promise(resolve=>{
    const states=items.map(()=>false as boolean|null);let done=0,settled=false,timer:ReturnType<typeof setTimeout>|undefined;
    const finish=(item:T|undefined)=>{if(settled)return;settled=true;clearTimeout(timer);resolve(item);};
    const choose=()=>{const index=states.indexOf(true);if(index>=0){if(states.slice(0,index).every(s=>s===false))finish(items[index]);else if(!timer)timer=setTimeout(()=>finish(items[states.indexOf(true)]),graceMs);}else if(done===items.length)finish(undefined);};
    states.fill(null);items.forEach((item,index)=>void Promise.resolve().then(()=>probe(item)).catch(()=>false).then(ok=>{if(settled)return;states[index]=ok;done++;choose();}));
  });
}
