import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { BrushBookmark } from '@/components/tsugi-icons';
import { exportReadingNotes, loadReadingNotes, READING_NOTES_CHANGED, READING_NOTES_KEY, sameNoteScope, saveReadingNotes, type ReadingNote, type ReadingNoteChange, type ReadingNoteScope, type ReadingNoteSnapshot } from './reading-notes';
import { captureNoteSelection, noteTextRange, scrollReaderRange } from './reading-note-dom';
import { readingSectionDigest, resolveReadingQuote, type ReadingQuote } from './reading-note-anchor';
import './reading-notebook.css';

export type EpubNoteSelection={scope:ReadingNoteScope;quote:ReadingQuote;locator:string;sectionTitle:string};
type EpubNotebook={edition:string;capture():Promise<EpubNoteSelection|undefined>;sendHighlights(rows:ReadingNote[]):void;jump(id:string):void;unresolved:ReadonlySet<string>};
export type NovelNotebookActions={highlight(quote:ReadingQuote):boolean;note(quote:ReadingQuote,trigger?:HTMLElement):void};
type NotebookProps={title:string;section:string}&(
  {root:React.RefObject<HTMLElement|null>;scope:ReadingNoteScope;epub?:never;actionsRef?:React.Ref<NovelNotebookActions>;onPassageJump?(quote:ReadingQuote):void}|
  {epub:EpubNotebook;root?:never;scope?:never;actionsRef?:never;onPassageJump?:never}
);
type Draft={scope:ReadingNoteScope;sectionTitle:string;quote:ReadingQuote;text:string;id?:string;locator?:string};

export function ReadingNotebook({root,scope,title,section,epub,actionsRef,onPassageJump}:NotebookProps){
  const edition=scope?.edition??epub?.edition??'';
  const dialog=React.useRef<HTMLDialogElement>(null);
  const button=React.useRef<HTMLButtonElement>(null);
  const heading=React.useId();
  const [snapshot,setSnapshot]=React.useState<ReadingNoteSnapshot|null>(null);
  const [opened,setOpened]=React.useState(false);
  const [draft,setDraft]=React.useState<Draft|null>(null);
  const requestId=React.useRef(0);
  const returnTo=React.useRef<HTMLElement|undefined>(undefined);
  const [confirm,setConfirm]=React.useState<string>();
  const [notice,setNotice]=React.useState('');
  function refresh(){
    try{setSnapshot(loadReadingNotes(localStorage));setNotice('');}
    catch{setSnapshot(null);setNotice(t`Could not read local notes. No notes were overwritten.`);}
  }
  React.useEffect(()=>{
    refresh();
    const read=(event:StorageEvent)=>{if(!event.key||event.key===READING_NOTES_KEY)refresh();};
    window.addEventListener('storage',read);
    window.addEventListener(READING_NOTES_CHANGED,refresh);
    return()=>{window.removeEventListener('storage',read);window.removeEventListener(READING_NOTES_CHANGED,refresh);};
  },[]);
  const epubHighlights=epub?.sendHighlights;
  const notes=React.useMemo(()=>snapshot?.notes.filter(note=>scope?sameNoteScope(note.scope,scope):note.scope.kind==='epub'&&note.scope.edition===edition)??[],[snapshot,scope,edition]);
  React.useEffect(()=>{epubHighlights?.(notes);},[epubHighlights,notes]);
  const documentText=root?.current?.textContent;
  const positions=React.useMemo(()=>{
    if(documentText===undefined||documentText===null||!notes.length)return new Map<string,{from:number;to:number}>();
    const digest=readingSectionDigest(documentText);
    return new Map(notes.flatMap(note=>{
      const position=resolveReadingQuote(documentText,note.quote,digest);
      return position.kind==='resolved'?[[note.id,position] as const]:[];
    }));
  },[documentText,notes]);
  React.useEffect(()=>{
    const node=root?.current;
    if(!node||typeof CSS==='undefined'||!CSS.highlights||typeof Highlight==='undefined')return;
    const ranges=[...positions.values()].flatMap(({from,to})=>{const range=noteTextRange(node,from,to);return range?[range]:[];});
    if(!ranges.length)return;
    const highlight=new Highlight(...ranges);
    CSS.highlights.set('tsugi-reading-note',highlight);
    return()=>{if(CSS.highlights.get('tsugi-reading-note')===highlight)CSS.highlights.delete('tsugi-reading-note');};
  },[positions,root]);
  function open(){
    returnTo.current=undefined;
    const request=++requestId.current;
    const pending=epub?.capture();
    const node=root?.current;
    const quote=node&&captureNoteSelection(node,window.getSelection());
    setDraft(quote&&scope?{scope,sectionTitle:section,quote,text:''}:null);setConfirm(undefined);setOpened(true);
    dialog.current?.showModal();
    void pending?.then(captured=>{if(captured&&requestId.current===request&&dialog.current?.open)setDraft({...captured,text:''});});
  }
  function close(){
    if(!opened)return;
    ++requestId.current;setOpened(false);setDraft(null);setConfirm(undefined);
    dialog.current?.close();
    const target=returnTo.current;returnTo.current=undefined;
    requestAnimationFrame(()=>(target?.isConnected?target:button.current)?.focus({preventScroll:true}));
  }
  function change(action:ReadingNoteChange){
    if(!snapshot)return false;
    try{setSnapshot(saveReadingNotes(localStorage,snapshot,action));setNotice('');window.dispatchEvent(new Event(READING_NOTES_CHANGED));return true;}
    catch{
      refresh();setNotice(t`Could not save this note. Review the current notebook before retrying.`);return false;
    }
  }
  function save(){
    if(!draft||!snapshot)return;
    const at=Date.now();
    const operation:ReadingNoteChange=draft.id?{kind:'edit',scope:draft.scope,id:draft.id,text:draft.text,at}:{kind:'add',note:{
      id:crypto.randomUUID().replaceAll('-',''),scope:draft.scope,title:title.slice(0,400),sectionTitle:draft.sectionTitle.slice(0,400),quote:draft.quote,text:draft.text,createdAt:at,updatedAt:at,
      ...(draft.locator?{locator:draft.locator}:{}),
    }};
    if(change(operation))setDraft(null);
  }
  React.useImperativeHandle(actionsRef,()=>({
    note(quote,trigger){
      if(!scope||!dialog.current||dialog.current.open)return;
      ++requestId.current;returnTo.current=trigger;
      setDraft({scope,sectionTitle:section,quote,text:''});setConfirm(undefined);setOpened(true);
      dialog.current.showModal();
    },
    highlight(quote){
      if(!scope)return false;
      try{
        const latest=loadReadingNotes(localStorage);
        if(latest.notes.some(note=>sameNoteScope(note.scope,scope)&&note.quote.from===quote.from&&note.quote.sectionDigest===quote.sectionDigest&&note.quote.text===quote.text))return true;
        const at=Date.now();
        setSnapshot(saveReadingNotes(localStorage,latest,{kind:'add',note:{id:crypto.randomUUID().replaceAll('-',''),scope,
          title:title.slice(0,400),sectionTitle:section.slice(0,400),quote,text:'',createdAt:at,updatedAt:at}}));
        window.dispatchEvent(new Event(READING_NOTES_CHANGED));return true;
      }catch{return false;}
    },
  }));
  function jump(id:string){
    if(epub){epub.jump(id);close();return;}
    const note=notes.find(row=>row.id===id);
    if(note&&onPassageJump){close();onPassageJump(note.quote);return;}
    const node=root?.current,position=positions.get(id);
    if(!node||!position)return;
    const range=noteTextRange(node,position.from,position.to);
    const block=range?.startContainer.parentElement;
    if(block&&range){
      const frame=node.closest<HTMLElement>('.novel-desk-scroll');
      close();requestAnimationFrame(()=>{if(!frame||!scrollReaderRange(node,range,frame))block.scrollIntoView({block:'center',behavior:'instant'});});
    }
  }
  function download(){
    if(!snapshot)return;
    const url=URL.createObjectURL(new Blob([exportReadingNotes(snapshot,edition)],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download='tsugi-reading-notes.json';link.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <>
    <button ref={button} type="button" className="tsugi-read-action tsugi-reading-note-button" onMouseDown={event=>event.preventDefault()} onClick={open} aria-haspopup="dialog" aria-label={t`Notes`}>
      <BrushBookmark aria-hidden/><span><Trans>Notes</Trans></span>
    </button>
    <dialog ref={dialog} className="tsugi-global-settings tsugi-reading-notebook" aria-labelledby={heading}
      onCancel={event=>{event.preventDefault();close();}}>
      <header><div><h2 id={heading}><Trans>Reading notes</Trans></h2><p>{section}</p></div><button type="button" className="tsugi-read-action" onClick={close}><Trans>Done</Trans></button></header>
      {notice&&<p role="alert">{notice}</p>}
      {draft?<form onSubmit={event=>{event.preventDefault();save();}} className="tsugi-reading-note-edit">
        <blockquote>{draft.quote.text}</blockquote>
        <label><Trans>Note (optional)</Trans><textarea autoFocus value={draft.text} maxLength={2000} onChange={event=>setDraft({...draft,text:event.target.value})}/></label>
        <div><button className="tsugi-read-action" type="submit" disabled={!snapshot}><Trans>Save</Trans></button><button type="button" className="tsugi-read-action" onClick={()=>setDraft(null)}><Trans>Cancel</Trans></button></div>
      </form>:<>{notes.length?<ol>{notes.map(note=><li key={note.id}>
        <blockquote>{note.quote.text}</blockquote>{note.text&&<p>{note.text}</p>}
        {epub&&note.sectionTitle&&<small>{note.sectionTitle}</small>}
        {(epub?epub.unresolved.has(note.id):!positions.has(note.id))&&<small><Trans>Passage not found in this chapter.</Trans></small>}
        <div className="tsugi-reading-note-actions">
          {(epub?!epub.unresolved.has(note.id):positions.has(note.id))&&<button type="button" className="tsugi-read-action" onClick={()=>jump(note.id)}><Trans>Go to passage</Trans></button>}
          <button type="button" className="tsugi-read-action" onClick={()=>setDraft({scope:note.scope,sectionTitle:note.sectionTitle,quote:note.quote,text:note.text,id:note.id,locator:note.locator})}><Trans>Edit</Trans></button>
          {confirm===note.id?<><button type="button" className="tsugi-read-action" onClick={()=>{if(change({kind:'remove',id:note.id,scope:note.scope}))setConfirm(undefined);}}><Trans>Confirm removal</Trans></button>
            <button type="button" className="tsugi-read-action" onClick={()=>setConfirm(undefined)}><Trans>Cancel</Trans></button></>:<button type="button" className="tsugi-read-action" onClick={()=>setConfirm(note.id)}><Trans>Remove</Trans></button>}
        </div>
      </li>)}</ol>:<p><Trans>Select text in the chapter, then open Notes to save a highlight or write a note.</Trans></p>}</>}
      {snapshot?.notes.some(note=>note.scope.edition===edition)&&<button type="button" className="tsugi-read-action" onClick={download}><Trans>Export notes for this title</Trans></button>}
    </dialog>
  </>;
}
