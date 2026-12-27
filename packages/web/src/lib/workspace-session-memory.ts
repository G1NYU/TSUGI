import { useCallback, useLayoutEffect, useRef, useState, type SetStateAction } from 'react';
import { readRememberedChoice, rememberChoice, readMemory, writeMemory, useWorkspaceScope, useRememberStartup } from './workspace-navigation-memory';

// Only local browsing controls live here, for the current renderer session.
// Never persist provider credentials, an active reader/player, or transfer
// drafts. Those continue to use their existing lifecycle and storage.
interface BrowseChoices {
  'books-query': string;
  'books-filter': 'all' | 'reading';
  'books-format': 'all' | 'epub' | 'pdf';
  'books-sort': 'recent' | 'title';
  'novel-view': 'shelf' | 'catalogue' | 'sources' | 'extensions' | 'downloads' | 'settings';
  'vault-query': string;
  'vault-filter': 'all' | 'active' | 'queued' | 'done';
  'vault-kind': 'all' | 'audio' | 'books';
  'manga-query': string;
  'manga-category': number;
  'manga-sort': 'title'|'recent';
  'manga-view': 'all'|'reading'|'mal'|'anilist';
  'vault-archive': { scope: string; open: boolean; page: number } | null;
}

const sessions = new Map<string|null,{choices:Partial<BrowseChoices>;scroll:Map<string,number>}>();
function session(scope:string|null){
  let existing=sessions.get(scope);
  if(!existing){existing={choices:{},scroll:new Map()};sessions.set(scope,existing);}
  return existing;
}
export function useBrowseChoice<K extends keyof BrowseChoices>(key: K, initial: BrowseChoices[K]) {
  const scope=useWorkspaceScope(),remember=useRememberStartup();
  const read=useCallback(()=>{
    const persisted=readRememberedChoice(key,scope);
    const remembered=key==='manga-category'&&persisted!==undefined?Number(persisted):persisted;
    return (session(scope).choices[key]??remembered??initial) as BrowseChoices[K];
  },[key,scope,initial]);
  const [state,setState]=useState(()=>({scope,value:read()}));
  const value=state.scope===scope?state.value:read();
  useLayoutEffect(()=>{
    if(state.scope!==scope){setState({scope,value});return;}
    session(scope).choices[key]=value;
    if(remember)rememberChoice(key,value,scope);
  },[key,value,scope,state.scope,remember]);
  const setValue=useCallback((next:SetStateAction<BrowseChoices[K]>)=>setState(current=>({
    scope,value:typeof next==='function'?(next as (value:BrowseChoices[K])=>BrowseChoices[K])(current.scope===scope?current.value:read()):next,
  })),[scope,read]);
  return [value,setValue] as const;
}

/**
 * Capture while the workspace is displayed. Reading scrollTop after hiding
 * or unmounting a workspace is too late: the document can already have
 * clamped it to the next hub's height. Restore after real rows are ready.
 */
export function useWorkspaceScrollMemory(
  key: 'books' | 'music' | 'manga' | 'vault',
  active: boolean,
  getPort: () => Element | null,
  durable = true,
) {
  const scope=useWorkspaceScope(),rememberStartup=useRememberStartup();
  const durableRef=useRef(durable);durableRef.current=durable;
  useLayoutEffect(() => {
    if (!active) return;
    const port = getPort();
    if (!port) return;
    const target = port === document.scrollingElement ? window : port;
    const scroll=session(scope).scroll;
    const saved=scroll.get(key) ?? (rememberStartup&&durableRef.current?readMemory(scope).scroll?.[key]:undefined) ?? 0;
    // The startup splash temporarily fixes and clips #root. A scroll can
    // succeed here and then clamp back to zero when its arrival animation
    // starts, before the real scroll port is usable.
    const splashActive=()=>!!document.getElementById('splash');
    if(!splashActive()||saved===0)port.scrollTo({top:saved,behavior:'instant'});
    let restoring=saved>0&&(splashActive()||port.scrollTop+1<saved);
    let restoreFrame:number|undefined,restoreTimer:number|undefined;
    let observer:MutationObserver|undefined,resizer:ResizeObserver|undefined;
    const stopRestore=()=>{
      restoring=false;observer?.disconnect();resizer?.disconnect();
      if(restoreFrame!==undefined)cancelAnimationFrame(restoreFrame);
      window.clearTimeout(restoreTimer);restoreFrame=undefined;
    };
    const tryRestore=()=>{
      if(!restoring||restoreFrame!==undefined)return;
      restoreFrame=requestAnimationFrame(()=>{
        restoreFrame=undefined;
        if(!restoring||splashActive())return;
        port.scrollTo({top:saved,behavior:'instant'});
        if(port.scrollTop+1>=saved)stopRestore();
      });
    };
    if(restoring){
      // A folder/index or a native list can populate after the first commit.
      // Retry the bounded initial offset only until rows are ready or the
      // person starts interacting; never fight their deliberate scrolling.
      observer=new MutationObserver(tryRestore);
      observer.observe(port,{subtree:true,childList:true});
      if(splashActive()&&port!==document.scrollingElement)observer.observe(document.body,{childList:true});
      if(typeof ResizeObserver!=='undefined'){
        resizer=new ResizeObserver(tryRestore);
        resizer.observe(port);
        if(port===document.scrollingElement)resizer.observe(document.body);
      }
      restoreTimer=window.setTimeout(stopRestore,5000);
    }
    let pending:number|undefined,timer:number|undefined;
    const flush=()=>{
      window.clearTimeout(timer);timer=undefined;
      if(pending===undefined)return;
      writeMemory(scope,{scroll:{...readMemory(scope).scroll,[key]:pending}});
      pending=undefined;
    };
    const remember = () => {
      if(restoring)return;
      const top=port.scrollTop;
      scroll.set(key,top);
      if(rememberStartup&&durableRef.current){
        pending=top;
        if(timer===undefined)timer=window.setTimeout(flush,150);
      }
    };
    // Capture actual scroll changes, not a late cleanup after DOM removal.
    target.addEventListener('scroll', remember, { passive: true });
    target.addEventListener('wheel',stopRestore,{passive:true});
    target.addEventListener('pointerdown',stopRestore,{passive:true});
    target.addEventListener('touchstart',stopRestore,{passive:true});
    target.addEventListener('keydown',stopRestore);
    window.addEventListener('pagehide',flush);
    return () => {
      target.removeEventListener('scroll', remember);
      target.removeEventListener('wheel',stopRestore);
      target.removeEventListener('pointerdown',stopRestore);
      target.removeEventListener('touchstart',stopRestore);
      target.removeEventListener('keydown',stopRestore);
      stopRestore();
      window.removeEventListener('pagehide',flush);
      flush();
    };
  }, [key, active, getPort, scope, rememberStartup]);
}

export const documentScrollPort = () => document.scrollingElement;
