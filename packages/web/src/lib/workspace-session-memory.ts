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
  const read=()=> (session(scope).choices[key]??readRememberedChoice(key,scope)??initial) as BrowseChoices[K];
  const [state,setState]=useState(()=>({scope,value:read()}));
  const value=state.scope===scope?state.value:read();
  useLayoutEffect(()=>{
    if(state.scope!==scope){setState({scope,value});return;}
    session(scope).choices[key]=value;
    if(remember)rememberChoice(key,value,scope);
  },[key,value,scope,state.scope,remember]);
  const setValue=useCallback((next:SetStateAction<BrowseChoices[K]>)=>setState(current=>({
    scope,value:typeof next==='function'?(next as (value:BrowseChoices[K])=>BrowseChoices[K])(current.scope===scope?current.value:(session(scope).choices[key]??readRememberedChoice(key,scope)??initial) as BrowseChoices[K]):next,
  })),[scope,key,initial]);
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
    port.scrollTo({ top: scroll.get(key) ?? (rememberStartup&&durableRef.current?readMemory(scope).scroll?.[key]:undefined) ?? 0, behavior: 'instant' });
    let pending:number|undefined,timer:number|undefined;
    const flush=()=>{
      window.clearTimeout(timer);timer=undefined;
      if(pending===undefined)return;
      writeMemory(scope,{scroll:{...readMemory(scope).scroll,[key]:pending}});
      pending=undefined;
    };
    const remember = () => {
      const top=port.scrollTop;
      scroll.set(key,top);
      if(rememberStartup&&durableRef.current){
        pending=top;
        if(timer===undefined)timer=window.setTimeout(flush,150);
      }
    };
    // Capture actual scroll changes, not a late cleanup after DOM removal.
    target.addEventListener('scroll', remember, { passive: true });
    window.addEventListener('pagehide',flush);
    return () => {
      target.removeEventListener('scroll', remember);
      window.removeEventListener('pagehide',flush);
      flush();
    };
  }, [key, active, getPort, scope, rememberStartup]);
}

export const documentScrollPort = () => document.scrollingElement;
