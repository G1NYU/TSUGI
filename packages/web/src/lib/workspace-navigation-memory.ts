import { useSyncExternalStore } from 'react';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { storage, STORAGE_CHANGED } from './storage';
import { currentServer } from './jellyfin/servers';
import { readCredentials, signedOut } from './jellyfin/credentials';
import { asksWho, stayingUser } from './jellyfin/session';
import { JellyfinClient } from './jellyfin/client';
import { kaiEdition } from './edition';
import { readStartupArea } from './desktop-area';

import { safeChoice, sanitizeMemory, record, canRememberAction, type Workspace, type Memory } from './workspace-navigation-state';
export { safeWorkspace, canRememberAction, orderedActions, type Workspace } from './workspace-navigation-state';
const KEY = 'tsugi-workspace-navigation-v1';
const MAX_PROFILES = 8;
// An unverified launch cannot consume or overwrite that profile's memory.
let blocked: {scope:string;token:string}|undefined;

export function workspaceScope():string|null {
  try {
    const base=currentServer();
    if(!base)return kaiEdition||storage.get('tsugi.landscape.local-only')===true?'local':null;
    const credentials=readCredentials(base);
    if(!credentials||signedOut(base)||asksWho(base)||stayingUser(base)!==credentials.userId)return null;
    const scope='profile-'+bytesToHex(sha256(utf8ToBytes(JSON.stringify([base,credentials.userId]))));
    if(blocked?.scope===scope&&blocked.token===credentials.token)return null;
    return scope;
  }catch{return null;}
}
function subscribe(callback:()=>void){
  const onChange=()=>callback();
  window.addEventListener(STORAGE_CHANGED,onChange);
  window.addEventListener('storage',onChange);
  return ()=>{window.removeEventListener(STORAGE_CHANGED,onChange);window.removeEventListener('storage',onChange);};
}
export function useWorkspaceScope(){return useSyncExternalStore(subscribe,workspaceScope,()=>null);}
export function readMemory(scope=workspaceScope()):Memory{
  return sanitizeMemory(scope?record(storage.get(KEY))[scope]:undefined);
}
export function writeMemory(scope:string|null,patch:Partial<Memory>){
  if(!scope||scope!==workspaceScope())return;
  const all=record(storage.get(KEY));
  const others=Object.entries(all).filter(([key])=>key!==scope&&(key==='local'||/^profile-[a-f0-9]{64}$/.test(key))).map(([key,value]):[string,Memory]=>[key,sanitizeMemory(value)]);
  others.push([scope,sanitizeMemory({...readMemory(scope),...patch})]);
  storage.set(KEY,Object.fromEntries(others.slice(-MAX_PROFILES)));
}
export function useRememberStartup(){return useSyncExternalStore(subscribe,()=>readStartupArea()==='last',()=>false);}
export function rememberChoice(key:string,value:unknown,scope=workspaceScope()){
  if(readStartupArea()!=='last'||!scope)return;
  const choices={...readMemory(scope).choices};
  const safe=safeChoice(key,value);
  if(safe===undefined)delete choices[key];else choices[key]=safe;
  writeMemory(scope,{choices});
}
export function readRememberedChoice(key:string,scope=workspaceScope()):string|undefined{
  return readStartupArea()==='last'?readMemory(scope).choices?.[key]:undefined;
}
export async function restoreStartupWorkspace(signal:AbortSignal):Promise<Workspace|undefined>{
  if(readStartupArea()!=='last')return;
  const scope=workspaceScope(),workspace=readMemory(scope).workspace;
  if(!scope||!workspace)return;
  const base=currentServer();
  if(!base)return workspace.area==='video'?undefined:workspace;
  const credentials=readCredentials(base);
  if(!credentials)return;
  const request=new AbortController();
  const cancel=()=>request.abort();
  signal.addEventListener('abort',cancel,{once:true});
  if(signal.aborted)cancel();
  const timeout=window.setTimeout(cancel,5000);
  try{
    const me=await new JellyfinClient(base,credentials.token).get<{Id?:string}>('/Users/Me',undefined,request.signal);
    if(!request.signal.aborted&&me.Id===credentials.userId&&workspaceScope()===scope&&readCredentials(base)?.token===credentials.token)return workspace;
  }catch{}finally{window.clearTimeout(timeout);signal.removeEventListener('abort',cancel);}
  // A slow or unreachable server should not erase saved pins or preferences.
  // Hide this profile's memory for this launch, retry on a subsequent launch
  // or after sign-in changes the credential.
  if(!signal.aborted&&workspaceScope()===scope)blocked={scope,token:credentials.token};
}
export function rememberAction(id:string,scope:string|null){
  if(!canRememberAction(id))return;
  writeMemory(scope,{recent:[id,...(readMemory(scope).recent??[]).filter(value=>value!==id)].slice(0,5)});
}
export function toggleActionPin(id:string,scope:string|null){
  if(!canRememberAction(id))return;
  const pinned=readMemory(scope).pinned??[];
  writeMemory(scope,{pinned:pinned.includes(id)?pinned.filter(value=>value!==id):[...pinned,id]});
}
