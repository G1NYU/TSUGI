import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { BrushSearch } from '@/components/tsugi-icons';
import { searchLocalLibrary, type LibrarySearchRecord } from '@/lib/local-library-search';
import { readLocalLibrary, type LibrarySnapshot } from '@/lib/local-library-read';
import './local-library-search.css';

export function LocalLibrarySearch({ initialQuery, books, readerReady, onClose, onOpen }: {
  initialQuery: string;
  books: boolean;
  readerReady: boolean;
  onClose(): void;
  onOpen(record:LibrarySearchRecord, signal:AbortSignal): Promise<boolean>;
}) {
  type Scope = LibrarySearchRecord['target']['kind']|'all';
  const dialog=React.useRef<HTMLDialogElement>(null), input=React.useRef<HTMLInputElement>(null);
  const title=React.useId();
  const openRequest=React.useRef<AbortController|null>(null);
  const [query,setQuery]=React.useState(initialQuery);
  const [snapshot,setSnapshot]=React.useState<LibrarySnapshot|null>(null);
  const [scope,setScope]=React.useState<Scope>('all');
  const [opening,setOpening]=React.useState(false),[error,setError]=React.useState(false);
  React.useEffect(()=>{
    const node=dialog.current;
    const previous=document.activeElement instanceof HTMLElement ? document.activeElement : null;
    node?.showModal();
    input.current?.focus();
    return ()=>{openRequest.current?.abort();node?.close();if(previous?.isConnected && previous.getClientRects().length) previous.focus({preventScroll:true});};
  },[]);
  React.useEffect(()=>{
    const task=new AbortController();
    void readLocalLibrary(task.signal,{books,readerReady}).then(result=>{
      if(!task.signal.aborted)setSnapshot(result);
    },()=>{
      if(!task.signal.aborted)setSnapshot({records:[],incomplete:true});
    });
    return ()=>task.abort();
  },[books,readerReady]);
  const labels={
    all:t`All media`,watch:t`Watch`,manga:t`Manga`,novel:t`Light Novels`,book:t`Books`,playlist:t`Music playlists`,vault:t`Vault downloads`,
  };
  const results=React.useMemo(()=>snapshot?searchLocalLibrary(snapshot.records,query,snapshot.watchProfile,scope==='all'?undefined:scope):[],[snapshot,query,scope]);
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
  return <dialog ref={dialog} className="tsugi-global-settings tsugi-library-search" aria-labelledby={title} onCancel={e=>{e.preventDefault();onClose();}}>
    <header className="tsugi-library-search-heading"><div><h2 id={title}><Trans>My Library</Trans></h2>
      <p><Trans>Find saved titles and local downloads without searching providers.</Trans></p></div>
      <button className="tsugi-read-action" type="button" onClick={onClose}><Trans>Close</Trans></button>
    </header>
    <div className="tsugi-library-search-controls">
      <label className="tsugi-reading-global"><BrushSearch aria-hidden/><input ref={input} type="search" maxLength={200} value={query} aria-label={t`Search My Library`}
        placeholder={t`Title or name`} onChange={event=>{setQuery(event.target.value);setError(false);}}/></label>
      <select className="tsugi-menu-select" aria-label={t`Library section`} value={scope} onChange={event=>setScope(event.target.value as Scope)}>
        {(Object.keys(labels) as Scope[]).map(kind=><option key={kind} value={kind}>{labels[kind]}</option>)}
      </select>
    </div>
    {!snapshot && <p role="status"><Trans>Loading your saved items…</Trans></p>}
    {snapshot?.incomplete && <p role="status"><Trans>Some local libraries could not be read. Showing the items that are available.</Trans></p>}
    {error && <p role="alert"><Trans>This saved item is no longer available in the active library.</Trans></p>}
    {snapshot && query.trim().length>=2 && !results.length && <p role="status"><Trans>No saved items matched.</Trans></p>}
    {!!results.length&&<ul className="tsugi-library-search-results" aria-label={t`Saved search results`}>
      {results.map(record=><li key={JSON.stringify(record.target)}>
        <button type="button" className="tsugi-read-row tsugi-library-search-result" disabled={opening} onClick={()=>void open(record)}>
          <span><strong>{record.title}</strong>{record.subtitle&&<small>{record.subtitle}</small>}</span><small>{labels[record.target.kind]}</small>
        </button>
      </li>)}
    </ul>}
  </dialog>;
}
