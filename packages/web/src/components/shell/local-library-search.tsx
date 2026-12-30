import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { TsugiIcon, type TsugiIconName } from '@/components/tsugi-icons';
import { SpotlightField } from './search-controls';
import { ownDirectionalKeys } from '@/lib/input/dispatch';
import { indexLocalLibrary, searchIndexedLocalLibrary, type LibrarySearchRecord } from '@/lib/local-library-search';
import { readLocalLibrary, type LibrarySnapshot } from '@/lib/local-library-read';
import { useWorkspaceScope, workspaceScope, readMemory, rememberAction, toggleActionPin, canRememberAction, orderedActions } from '@/lib/workspace-navigation-memory';
import './local-library-search.css';
import './apple-spotlight.css';

export type SpotlightAction = {id:string;label:string;icon:TsugiIconName;detail?:string;rememberable?:boolean;open():void};

export function LocalLibrarySearch({ initialQuery, initialScope='all', books, readerReady, sourceActions, actions=[], initialActions=false, onClose, onOpen }: {
  initialQuery: string;
  initialScope?: LibrarySearchRecord['target']['kind']|'all';
  books: boolean;
  readerReady: boolean;
  sourceActions?: {id:string;label:string;open():void}[];
  actions?: SpotlightAction[];
  initialActions?: boolean;
  onClose(): void;
  onOpen(record:LibrarySearchRecord, signal:AbortSignal): Promise<boolean>;
}) {
  type Scope = LibrarySearchRecord['target']['kind']|'all';
  const dialog=React.useRef<HTMLDialogElement>(null), input=React.useRef<HTMLInputElement>(null);
  const palette=!!sourceActions?.length||initialActions;
  const [actionMode,setActionMode]=React.useState(initialActions);
  function navigates(event:KeyboardEvent){
    if(event.defaultPrevented||event.isComposing||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return false;
    if(event.target===input.current)return event.key==='ArrowDown'||event.key==='ArrowUp';
    return event.target instanceof Element&&event.target.matches('[data-library-navigation]')&&['ArrowDown','ArrowUp','Home','End'].includes(event.key);
  }
  const latestNavigate=React.useRef(navigates);latestNavigate.current=navigates;
  React.useEffect(()=>ownDirectionalKeys(event=>!!dialog.current?.open&&event.target instanceof Node&&dialog.current.contains(event.target)&&latestNavigate.current(event),{insideOverlay:true}),[]);
  const title=React.useId();
  const openRequest=React.useRef<AbortController|null>(null);
  const [query,setQuery]=React.useState(initialQuery);
  const [shortcutHint,setShortcutHint]=React.useState('');
  const previewShortcut=(label:string)=>{if(!query.trim())setShortcutHint(label);};
  const prompt=actionMode?t`Find an action`:(!query.trim()&&shortcutHint)||t`Title or name`;
  const [snapshot,setSnapshot]=React.useState<LibrarySnapshot|null>(null);
  const [scope,setScope]=React.useState<Scope>(initialScope);
  const [opening,setOpening]=React.useState(false),[error,setError]=React.useState(false);
  React.useEffect(()=>{
    const node=dialog.current;
    const previous=document.activeElement instanceof HTMLElement ? document.activeElement : null;
    node?.showModal();
    input.current?.focus();
    return ()=>{openRequest.current?.abort();node?.close();if(previous?.isConnected && previous.getClientRects().length) previous.focus({preventScroll:true});};
  },[]);
  React.useEffect(()=>{
    if(actionMode)return;
    const task=new AbortController();
    void readLocalLibrary(task.signal,{books,readerReady}).then(result=>{
      if(!task.signal.aborted)setSnapshot(result);
    },()=>{
      if(!task.signal.aborted)setSnapshot({records:[],incomplete:true});
    });
    return ()=>task.abort();
  },[books,readerReady,actionMode]);
  const labels={
    all:t`All media`,watch:t`Watch`,manga:t`Manga`,novel:t`Light Novels`,book:t`Books`,playlist:t`Music playlists`,vault:t`Vault downloads`,
  };
  const index=React.useMemo(()=>snapshot?indexLocalLibrary(snapshot.records,snapshot.watchProfile):[],[snapshot]);
  const results=React.useMemo(()=>searchIndexedLocalLibrary(index,query,scope==='all'?undefined:scope),[index,query,scope]);
  const words=query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const profile=useWorkspaceScope();
  const [,refreshActions]=React.useReducer(n=>n+1,0);
  const savedMemory=readMemory(profile);
  const disallowed = new Set(actions.filter(action=>action.rememberable===false).map(action=>action.id));
  const memory={...savedMemory,pinned:savedMemory.pinned?.filter(id=>!disallowed.has(id)),recent:savedMemory.recent?.filter(id=>!disallowed.has(id))};
  const matchingActions=orderedActions(actions,memory).filter(action=>words.every(word=>
    (action.label+' '+(action.detail??'')).toLocaleLowerCase().includes(word)));
  const actionGroup=(id:string)=>memory.pinned?.includes(id)?'pinned':memory.recent?.includes(id)?'recent':'available';
  const quickActions=matchingActions.filter(action=>action.rememberable!==false&&canRememberAction(action.id)).slice(0,9);
  function invokeAction(action:SpotlightAction){
    if(openRequest.current)return;
    onClose();
    // Let the native dialog restore focus before opening a destination or settings.
    requestAnimationFrame(()=>{if(workspaceScope()!==profile)return; action.open(); if(action.rememberable!==false)rememberAction(action.id,profile);});
  }
  async function open(record:LibrarySearchRecord){
    if(openRequest.current)return;
    const controller=new AbortController();
    openRequest.current=controller;setOpening(true);setError(false);
    try {
      const ok=await onOpen(record,controller.signal);
      if(controller.signal.aborted)return;
      if(ok)onClose();else setError(true);
    } catch { if(!controller.signal.aborted)setError(true); }
    finally {if(openRequest.current===controller){openRequest.current=null;if(!controller.signal.aborted)setOpening(false);}}
  }
  return <dialog ref={dialog} className="tsugi-global-settings tsugi-library-search" data-command-palette={palette||actionMode||undefined} data-spotlight="" data-spotlight-idle={!query.trim()||undefined} aria-labelledby={title}
    onKeyDown={e=>{
      if(e.key==='Escape'&&!e.nativeEvent.isComposing){e.preventDefault();e.stopPropagation();onClose();return;}
      if(actionMode&&!e.defaultPrevented&&e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.nativeEvent.isComposing&&!e.repeat){
        const digit=/^Digit([1-9])$/.exec(e.code);
        const action=digit&&quickActions[Number(digit[1])-1];
        if(action){e.preventDefault();e.stopPropagation();invokeAction(action);return;}
      }
      if(!navigates(e.nativeEvent))return;
      const rows=Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[data-library-navigation]:not(:disabled)'));
      if(!rows.length)return;
      const current=rows.indexOf(e.target as HTMLButtonElement);
      const target=e.key==='Home'?rows[0]:e.key==='End'?rows.at(-1):e.key==='ArrowUp'
        ?current<0?rows.at(-1):current===0?input.current:rows[current-1]
        :rows[Math.min(current+1,rows.length-1)];
      e.preventDefault();e.stopPropagation();target?.focus({preventScroll:true});target?.scrollIntoView({block:'nearest',inline:'nearest'});
    }} onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget){const r=e.currentTarget.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)onClose();}}}>
    <div className="tsugi-spotlight-library-head tsugi-spotlight-entry">
    <header className="tsugi-library-search-heading"><div><h2 id={title}>{actionMode?<Trans>Actions</Trans>:<Trans>My Library</Trans>}</h2>
      <p>{actionMode?<Trans>Open a workspace, setting or playback action.</Trans>:<Trans>Find saved titles and local downloads without searching providers.</Trans>}</p></div>
    </header>
    <div className="tsugi-library-search-controls">
      <SpotlightField ref={input} maxLength={200} value={query} aria-label={actionMode?t`Search actions`:t`Search My Library`}
        onKeyDown={event=>{if(actionMode&&query.trim()&&matchingActions.length===1&&event.key==='Enter'&&!event.nativeEvent.isComposing){event.preventDefault();invokeAction(matchingActions[0]);}}}
        placeholder={prompt} onChange={event=>{setQuery(event.target.value);setError(false);}} onClear={()=>{setQuery('');setError(false);input.current?.focus({preventScroll:true});}}/>
      <button className="tsugi-library-palette-close tsugi-spotlight-close" type="button" aria-label={t`Close`} aria-keyshortcuts="Escape" onClick={onClose}><TsugiIcon name="close"/></button>
    </div>
    <div className="tsugi-spotlight-library-options">
      {!actionMode&&<select className="tsugi-menu-select" aria-label={t`Library section`} value={scope} onChange={event=>setScope(event.target.value as Scope)}>
        {(Object.keys(labels) as Scope[]).map(kind=><option key={kind} value={kind}>{labels[kind]}</option>)}
      </select>}
      {!!actions.length&&<button type="button" data-spotlight-shortcut aria-keyshortcuts={actionMode?undefined:"Control+Shift+K Meta+Shift+K"} title={actionMode?t`Return to My Library`:t`Actions (Ctrl Shift K)`} disabled={opening} onClick={()=>{setActionMode(mode=>!mode);setQuery('');setError(false);setShortcutHint('');input.current?.focus({preventScroll:true});}}><TsugiIcon name={actionMode?"bookmark":"grid"}/>{actionMode?<Trans>My Library</Trans>:<Trans>Actions</Trans>}</button>}
    </div>
    </div>
    <div className="tsugi-spotlight-results">
    {actionMode?<>{matchingActions.length===0&&<p role="status"><Trans>No matching actions.</Trans></p>}
      {!!matchingActions.length&&<ul className="tsugi-library-search-results" aria-label={t`Available actions`}>
        {matchingActions.map((action,index)=>{const label=action.label;return <React.Fragment key={action.id}>
          {!query.trim()&&(index===0||actionGroup(matchingActions[index-1].id)!==actionGroup(action.id))&&actionGroup(action.id)!=='available'&&<li className="tsugi-spotlight-action-group">{actionGroup(action.id)==='pinned'?<Trans>Pinned</Trans>:<Trans>Recent actions</Trans>}</li>}
          <li className="tsugi-spotlight-action-row" data-spotlight-group={actionGroup(action.id)}><button type="button" className="tsugi-read-row tsugi-library-search-result" data-library-navigation data-spotlight-action={action.id} aria-keyshortcuts={quickActions.includes(action)?'Alt+'+(quickActions.indexOf(action)+1):undefined} onClick={()=>invokeAction(action)}>
          <TsugiIcon name={action.icon}/><span><strong>{action.label}</strong>{action.detail&&<small>{action.detail}</small>}</span>{quickActions.includes(action)?<kbd aria-hidden="true" className="tsugi-spotlight-action-key"><Trans>Alt</Trans> {quickActions.indexOf(action)+1}</kbd>:<TsugiIcon name="right" className="tsugi-spotlight-result-cue"/>}
        </button>{profile&&action.rememberable!==false&&canRememberAction(action.id)&&<button type="button" className="tsugi-spotlight-pin" aria-label={memory.pinned?.includes(action.id)?t`Unpin ${label}`:t`Pin ${label}`} aria-pressed={memory.pinned?.includes(action.id)??false} title={memory.pinned?.includes(action.id)?t`Unpin action`:t`Pin action`} onClick={event=>{const pin=event.currentTarget;const focused=document.activeElement===pin;toggleActionPin(action.id,profile);refreshActions();if(focused)requestAnimationFrame(()=>{if(pin.isConnected)pin.focus({preventScroll:true});});}}><TsugiIcon name="bookmark"/></button>}</li></React.Fragment>;})}
      </ul>}
    </>:<>
    {!snapshot && <p role="status"><Trans>Loading your saved items…</Trans></p>}
    {snapshot?.incomplete && <p role="status"><Trans>Some local libraries could not be read. Showing the items that are available.</Trans></p>}
    {error && <p role="alert"><Trans>This saved item is no longer available in the active library.</Trans></p>}
    {snapshot && query.trim().length>=2 && !results.length && <p role="status"><Trans>No saved items matched.</Trans></p>}
    {!!results.length&&<ul className="tsugi-library-search-results" aria-label={t`Saved search results`}>
      {results.map(record=><li key={JSON.stringify(record.target)}>
        <button type="button" className="tsugi-read-row tsugi-library-search-result" data-library-navigation="" disabled={opening} onClick={()=>void open(record)}>
          <TsugiIcon name={record.target.kind==='watch'?'video':record.target.kind==='playlist'?'musicLibrary':record.target.kind==='vault'?'vault':'book'}/><span><strong>{record.title}</strong>{record.subtitle&&<small>{record.subtitle}</small>}</span><small>{labels[record.target.kind]}</small><TsugiIcon name="right" className="tsugi-spotlight-result-cue"/>
        </button>
      </li>)}
    </ul>}
    </>}
    </div>
    <div className="tsugi-library-palette-command">
      {!actionMode&&sourceActions?.length?<div className="tsugi-spotlight-library-actions">
      {sourceActions?.map(sourceAction=><button key={sourceAction.id} type="button" data-library-navigation data-spotlight-shortcut="" className="tsugi-read-row" title={sourceAction.label} disabled={opening} onPointerEnter={()=>previewShortcut(sourceAction.label)} onPointerLeave={()=>setShortcutHint('')} onFocus={()=>previewShortcut(sourceAction.label)} onBlur={()=>setShortcutHint('')} onClick={sourceAction.open}>
        <TsugiIcon name={sourceAction.id==='music'?'music':sourceAction.id==='read'?'book':'video'}/><span>{sourceAction.label}</span><TsugiIcon name="right" className="tsugi-spotlight-result-cue"/>
      </button>)}
      </div>:null}
      <div className="tsugi-search-palette-keys" aria-hidden="true">
        <span><kbd>↑</kbd><kbd>↓</kbd><Trans>Navigate</Trans></span>
        <span><kbd><Trans>Enter</Trans></kbd><Trans>Open selected</Trans></span>
        <span><kbd><Trans>Esc</Trans></kbd><Trans>Close</Trans></span>
      </div>
    </div>
  </dialog>;
}
