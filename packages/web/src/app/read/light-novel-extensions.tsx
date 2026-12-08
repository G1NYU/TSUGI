import { useEffect, useRef, useState } from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { BrushBook, BrushSearch } from '@/components/tsugi-icons';
import { LNREADER_PROJECT_URL, LNREADER_REPOSITORY_URL } from './lnreader-source-directory';
import { type LNReaderExtensionDescriptor } from './lnreader-extension-package';
import {
  canFetchNovelURL, installNovelSource, installedNovelSources, loadNovelRepository, readSourceChapter, readSourceChapterPage, readSourceEdition, readSourceNovels, removeNovelSource, runNovelSource, sourceCoverBlob,
  type InstalledNovelSource, type SourceChapter, type SourceEdition, type SourceNovel,
} from './lnreader-actions';
import { type NovelSourceLink } from './lnreader-links';

type NovelCandidate = { source:InstalledNovelSource; novel:SourceNovel };
type Detail = NovelCandidate & { shelfId?:string; edition:SourceEdition; loadedPage:number; resume?:NovelSourceLink };
type Reading = { chapter:SourceChapter; blocks:string[]; at:number };
export type NovelSourceTarget = { id:string; title:string; link?:NovelSourceLink };
const resultKey=(row:NovelCandidate)=>JSON.stringify([row.source.sourceKey,row.novel.path]);
const profileRepoKey='tsugi-lnreader-repository-v1';
const pageSize=24;

function readRepo() {
  try { return localStorage.getItem(profileRepoKey)||LNREADER_REPOSITORY_URL; }
  catch { return LNREADER_REPOSITORY_URL; }
}
function sourceError(error:unknown) {
  const code=error instanceof Error?error.message:'';
  if(code==='lnreader-site-moved')return t`This source has moved to another site. Update its extension before trying again.`;
  if(code==='lnreader-site-denied')return t`This site did not allow the request. Try another source.`;
  if(code==='lnreader-site-rate-limited')return t`This site is limiting requests. Try again later.`;
  if(code==='lnreader-site-unavailable')return t`This site is temporarily unavailable.`;
  if(code==='lnreader-source-limit')return t`This extension took too long to process the page.`;
  if(code==='lnreader-source-unsupported')return t`This extension needs features TSUGI does not support yet.`;
  if(code==='lnreader-empty-chapter')return t`This source returned no readable chapter text.`;
  if(code==='lnreader-storage'||code==='lnreader-edition-link')return t`TSUGI could not save this change on the device.`;
  if(/cancelled/iu.test(code))return t`Installation cancelled.`;
  return t`This source could not respond. Try again or choose another source.`;
}

export function LNSourceCover({source,cover,enabled=true}:{source:InstalledNovelSource;cover?:string;enabled?:boolean}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [url,setUrl]=useState('');
  useEffect(()=>{
    if(!cover||!enabled||!ref.current)return;
    const controller=new AbortController();
    let seenURL='';
    const observer=new IntersectionObserver(rows=>{
      if(!rows.some(row=>row.isIntersecting))return;
      observer.disconnect();
      void sourceCoverBlob(source,cover,controller.signal).then(blob=>{
        if(controller.signal.aborted)return;
        seenURL=URL.createObjectURL(blob);setUrl(seenURL);
      },()=>{});
    });
    observer.observe(ref.current);
    return ()=>{observer.disconnect();controller.abort();if(seenURL)URL.revokeObjectURL(seenURL);};
  },[source,cover,enabled]);
  return <span className="tsugi-novel-cover" ref={ref} aria-hidden="true"><BrushBook aria-hidden/>{url&&<img src={url} alt="" onError={()=>setUrl('')}/>}</span>;
}

export function LightNovelExtensions({active,target,clearTarget,onLink,onProgress,onInstalled,onLeaveReader}:{
  active:boolean;target:NovelSourceTarget|null;clearTarget():void;
  onLink(candidate:NovelCandidate,shelfId?:string):string;
  onProgress(id:string,link:NovelSourceLink):void;
  onInstalled(rows:InstalledNovelSource[]):void;
  onLeaveReader?():void;
}) {
  const [tab,setTab]=useState<'browse'|'extensions'>('browse');
  const [repository,setRepository]=useState(readRepo);
  const [available,setAvailable]=useState<LNReaderExtensionDescriptor[]>([]);
  const [installed,setInstalled]=useState<InstalledNovelSource[]>([]);
  const [repoName,setRepoName]=useState('');
  const [selection,setSelection]=useState('');
  const [query,setQuery]=useState('');
  const [filter,setFilter]=useState('');
  const [language,setLanguage]=useState('');
  const [limit,setLimit]=useState(pageSize);
  const [results,setResults]=useState<NovelCandidate[]>([]);
  const [resultQuery,setResultQuery]=useState<string|null>(null);
  const [resultPage,setResultPage]=useState(1);
  const [searchSource,setSearchSource]=useState('');
  const [sourceProgress,setSourceProgress]=useState('');
  const [detail,setDetail]=useState<Detail|null>(null);
  const [reading,setReading]=useState<Reading|null>(null);
  const [busy,setBusy]=useState<string|null>(null);
  const [problem,setProblem]=useState('');
  const [failedSources,setFailedSources]=useState<Array<{name:string;reason:unknown}>>([]);
  const [message,setMessage]=useState('');
  const [bookFont,setBookFont]=useState(()=>Number(localStorage.getItem('tsugi-lnreader-font-v1'))||19);
  const [bookMeasure,setBookMeasure]=useState(()=>Number(localStorage.getItem('tsugi-lnreader-measure-v1'))||68);
  const [bookSpacing,setBookSpacing]=useState(()=>Number(localStorage.getItem('tsugi-lnreader-spacing-v1'))||1.7);
  const controller=useRef<AbortController|null>(null);
  const titleField=useRef<HTMLInputElement>(null);
  const reader=useRef<HTMLElement>(null);
  const chapterField=useRef<HTMLHeadingElement>(null);
  const lastParagraph=useRef(0);

  const installedIndex=new Map(installed.map(row=>[row.sourceKey,row]));
  const languages=[...new Set(available.map(row=>row.language))].sort();
  const filtered=available.filter(row=>(!language||row.language===language) &&
    (row.name+' '+row.language+' '+row.sourceOrigin).toLowerCase().includes(filter.trim().toLowerCase()));
  useEffect(()=>{
    if(!active)return;
    let live=true;
    void installedNovelSources().then(rows=>{if(live){setInstalled(rows);onInstalled(rows);}},reason=>{if(live)setProblem(sourceError(reason));});
    return ()=>{live=false;controller.current?.abort();controller.current=null;};
  },[active,onInstalled]);
  function start(step:string) {
    controller.current?.abort();
    const next=new AbortController(); controller.current=next;
    setBusy(step);setProblem('');setMessage('');
    return next;
  }
  function stop(next:AbortController) {
    if(controller.current===next){controller.current=null;setBusy(null);}
  }
  useEffect(()=>{
    if(active)return;
    setBusy(null);
  },[active]);

  async function loadRepo() {
    const task=start('repo');
    try {
      const rows=await loadNovelRepository(repository,task.signal);
      task.signal.throwIfAborted();
      setAvailable(rows);setRepoName(repository);setLimit(pageSize);setLanguage('');
      localStorage.setItem(profileRepoKey,repository);
    } catch { if(!task.signal.aborted)setProblem(t`Could not load a compatible LNReader repository. Check the URL and try again.`); }
    finally{stop(task);}
  }

  async function install(row:LNReaderExtensionDescriptor) {
    const task=start(row.sourceKey);
    try {
      await installNovelSource(row,task.signal);
      if(task.signal.aborted)return;
      const refreshed=await installedNovelSources();
      setInstalled(refreshed);onInstalled(refreshed);
      const name=row.name;
      setMessage(t`Installed ${name}.`);
    } catch(reason){if(!task.signal.aborted)setProblem(sourceError(reason));}
    finally{stop(task);}
  }
  async function remove(row:InstalledNovelSource) {
    const task=start(row.sourceKey);
    try {
      await removeNovelSource(row);
      if(task.signal.aborted)return;
      const refreshed=await installedNovelSources();
      setInstalled(refreshed);onInstalled(refreshed);
      if(selection===row.sourceKey)setSelection('');
      setResults(current=>current.filter(entry=>entry.source.sourceKey!==row.sourceKey));
      const name=row.name;
      setMessage(t`Removed ${name}. Your shelf and reading position are unchanged.`);
    } catch(reason){if(!task.signal.aborted)setProblem(sourceError(reason));}
    finally{stop(task);}
  }

  async function search(term:string,only:string, current=installed, page=1) {
    const q=term.trim();
    if(q.length<2 && !only)return;
    const subset=only?current.filter(row=>row.sourceKey===only):current;
    if(!subset.length)return;
    const task=start('search');
    setFailedSources([]);setResultQuery(q);setResultPage(page);setSearchSource(only);setResults([]); setDetail(null);setReading(null);
    const bad:Array<{name:string;reason:unknown}>=[];
    for(const source of subset){
      if(task.signal.aborted)break;
      setSourceProgress(source.name);
      try{
        const raw=await runNovelSource(source,q?'searchNovels':'popularNovels',q?[q,page]:[page,{}],task.signal);
        task.signal.throwIfAborted();
        const rows=readSourceNovels(raw,source);
        setResults(current=>[...current,...rows.map(novel=>({source,novel}))].slice(0,1200));
      }catch(reason){if(!task.signal.aborted)bad.push({name:source.name,reason});}
    }
    if(!task.signal.aborted)setFailedSources(bad);
    stop(task);
  }
  function cancelSearch() {
    controller.current?.abort();
    controller.current=null;
    setBusy(null);
  }

  async function open(candidate:NovelCandidate,shelfId?:string,resume?:NovelSourceLink) {
    const task=start('edition');
    setReading(null);
    try {
      const raw=await runNovelSource(candidate.source,'parseNovel',[candidate.novel.path],task.signal);
      const edition=readSourceEdition(raw,candidate.novel,candidate.source);
      task.signal.throwIfAborted();
      const next={...candidate,edition,shelfId,resume,loadedPage:1};
      setDetail(next);
    } catch(reason){if(!task.signal.aborted)setProblem(sourceError(reason));}
    finally{stop(task);}
  }
  useEffect(()=>{
    if(!active||!target)return;
    let live=true;
    setTab('browse');setDetail(null);setReading(null);setQuery(target.title);setSelection('');setFailedSources([]);setResults([]);setResultQuery(null);
    void installedNovelSources().then(rows=>{
      if(!live)return;
      setInstalled(rows);onInstalled(rows);
      const source=rows.find(row=>row.sourceKey===target.link?.sourceKey);
      if(source && target.link) void open({source,novel:target.link.novel},target.id,target.link);
      else if(rows.length)void search(target.title,'',rows);
      else {setTab('extensions');setMessage(t`Install an extension to find a readable edition for this title.`);}
    },reason=>{if(live)setProblem(sourceError(reason));});
    return ()=>{live=false;};
    // Changes to the target, not transient list state, initiate one finder.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[active,target]);

  async function loadMoreChapters(row:Detail) {
    if(row.loadedPage>=row.edition.totalPages)return;
    const next=row.loadedPage+1,task=start('chapter-page');
    try {
      const raw=await runNovelSource(row.source,'parsePage',[row.novel.path,String(next)],task.signal);
      const chapters=readSourceChapterPage(raw,row.source);
      task.signal.throwIfAborted();
      const indexed=new Map([...row.edition.chapters,...chapters].map(chapter=>[chapter.path,chapter]));
      setDetail({...row,loadedPage:next,edition:{...row.edition,chapters:[...indexed.values()].slice(0,7200)}});
    }catch(error){if(!task.signal.aborted)setProblem(sourceError(error));}
    finally{stop(task);}
  }

  function siteLink(row:Detail,chapter?:SourceChapter,paragraph?:number):NovelSourceLink {
    return {sourceKey:row.source.sourceKey,novel:row.novel,...(chapter?{chapter:chapter.path,chapterName:chapter.name,paragraph:paragraph??0}:{})};
  }
  function bind(row:Detail) {
    try {
      const linked={...row,novel:{ ...row.novel, ...(row.edition.cover?{cover:row.edition.cover}:{}), ...(row.edition.author?{author:row.edition.author}:{}) }};
      const id=onLink(linked,row.shelfId??target?.id);
      setDetail({...linked,shelfId:id});
      setMessage(t`Edition linked to your shelf.`);
      return id;
    } catch(reason){setProblem(sourceError(reason));}
  }
  async function readChapter(row:Detail,chapter:SourceChapter,resumeAt=0) {
    const task=start('chapter');
    try {
      const text=readSourceChapter(await runNovelSource(row.source,'parseChapter',[chapter.path],task.signal));
      task.signal.throwIfAborted();
      const at=Math.min(text.length-1,Math.max(0,resumeAt));
      setReading({chapter,blocks:text,at});lastParagraph.current=at;
      if(row.shelfId) onProgress(row.shelfId,siteLink(row,chapter,at));
    } catch(reason){if(!task.signal.aborted)setProblem(sourceError(reason));}
    finally{stop(task);}
  }
  useEffect(()=>{
    if(!reading) return;
    requestAnimationFrame(()=>{
      if(reading.at) reader.current?.querySelector('[data-paragraph="'+reading.at+'"]')?.scrollIntoView({block:'start'});
      chapterField.current?.focus({preventScroll:true});
    });
  },[reading]);
  useEffect(()=>{
    if(!reading||!detail?.shelfId)return;
    const pane=reader.current;
    let parent=pane?.parentElement;
    while(parent && !/(auto|scroll)/u.test(getComputedStyle(parent).overflowY)) parent=parent.parentElement;
    const scroll=parent ?? window;
    let elapsed=0;
    const save=()=>{
      if(Date.now()-elapsed<250)return;
      elapsed=Date.now();
      const blocks=reader.current?.querySelectorAll('[data-paragraph]');
      if(!blocks?.length)return;
      const top=scroll instanceof HTMLElement?scroll.getBoundingClientRect().top:0;
      const match=[...blocks].findIndex(block=>block.getBoundingClientRect().bottom>=top+100);
      if(match<0||match===lastParagraph.current)return;
      lastParagraph.current=match;
      onProgress(detail.shelfId!,siteLink(detail,reading.chapter,match));
    };
    scroll.addEventListener('scroll',save,{passive:true});
    return()=>scroll.removeEventListener('scroll',save);
    // Progress is attached to one open edition and chapter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[detail,reading]);
  const folder='https://raw.githubusercontent.com/';
  const repoOrigin=repoName?new URL(repoName).origin:folder;
  function show(next:typeof tab){setTab(next);setDetail(null);setReading(null);setMessage('');setProblem('');}
  const resume=detail?.resume;
  const priorChapter=resume?.chapter&&detail&&canFetchNovelURL(resume.chapter,detail.source.sourceOrigin)
    ? detail.edition.chapters.find(ch=>ch.path===resume.chapter) ?? {path:resume.chapter,name:resume.chapterName??t`Saved chapter`}
    : undefined;
  const readIndex=reading&&detail?detail.edition.chapters.findIndex(ch=>ch.path===reading.chapter.path):-1;
  function changeChapter(by:number) {
    if(!detail||!reading||busy||readIndex<0)return;
    const chapter=detail.edition.chapters[readIndex+by];
    if(chapter)void readChapter(detail,chapter);
  }
  const sourceTitle=target?.title??'';
  const unavailableList=failedSources.map(row=>row.name).join(', ');

  return <section hidden={!active} className="tsugi-novel-discovery tsugi-novel-extensions" data-ui="lnreader-extensions" aria-labelledby="lnreader-extension-heading">
    {!reading && <div className="tsugi-novel-discovery-heading">
      <h2 id="lnreader-extension-heading"><Trans>Novel sources</Trans></h2>
      <p>{target?<Trans>Find a reading source for {sourceTitle}.</Trans>:<Trans>Install an extension, then browse its books and read chapters in TSUGI.</Trans>}</p>
    </div>}
    {!detail&&<nav aria-label={t`Novel source views`} className="tsugi-novel-nav">
      <button type="button" aria-pressed={tab==='browse'} disabled={!!busy} onClick={()=>show('browse')}><Trans>Browse sources</Trans></button>
      <button type="button" aria-pressed={tab==='extensions'} disabled={!!busy} onClick={()=>show('extensions')}><Trans>Extensions</Trans></button>
    </nav>}
    {target&&!detail&&<button type="button" className="tsugi-read-action tsugi-lnreader-exit" onClick={()=>{controller.current?.abort();clearTarget();}}><Trans>Back to shelf</Trans></button>}
    {message&&<p role="status" className="tsugi-novel-feedback">{message}</p>}
    {problem&&<p role="alert" className="tsugi-read-error tsugi-novel-feedback">{problem}</p>}

    {!detail&&tab==='extensions'&&<>
      <form className="tsugi-lnreader-repository" aria-label={t`Add a novel repository`} onSubmit={event=>{event.preventDefault();void loadRepo();}}>
        <label><span><Trans>Repository URL</Trans></span><input type="url" required maxLength={1024} className="tsugi-read-input" value={repository} onChange={event=>setRepository(event.target.value)} /></label>
        <button type="submit" className={'tsugi-read-action'+(repoName===repository?'':' tsugi-series-primary')} disabled={!!busy}>{repoName===repository?<Trans>Refresh repository</Trans>:<Trans>Load repository</Trans>}</button>
        <a href={LNREADER_PROJECT_URL} target="_blank" rel="noopener noreferrer"><Trans>LNReader project</Trans></a>
      </form>
      {busy==='repo'&&<p role="status" className="tsugi-novel-feedback"><Trans>Loading repository…</Trans></p>}
      <h3 className="tsugi-novel-results-heading"><Trans>Installed extensions</Trans></h3>
      {!installed.length&&<p className="tsugi-novel-feedback"><Trans>No novel extensions installed.</Trans></p>}
      <ul className="tsugi-novel-results" aria-label={t`Installed novel extensions`}>
        {installed.map(row=><li key={row.sourceKey}><div className="tsugi-novel-result-title"><h4>{row.name}</h4><p>{row.language} · {row.version}</p></div>
          <div className="tsugi-lnreader-actions"><button type="button" className="tsugi-read-action" disabled={!!busy} onClick={()=>{setSelection(row.sourceKey);show('browse');void search('',row.sourceKey);}}><Trans>Browse</Trans></button>
            <button type="button" className="tsugi-read-action" disabled={!!busy} onClick={()=>void remove(row)}><Trans>Uninstall</Trans></button></div></li>)}
      </ul>
      {repoName&&<>
        <h3 className="tsugi-novel-results-heading"><Trans>Available extensions</Trans></h3>
        <p className="tsugi-novel-credit">{repoOrigin}</p>
        <div className="tsugi-lnreader-filters">
          <label className="tsugi-reading-global"><BrushSearch aria-hidden/><input type="search" aria-label={t`Filter available novel extensions`} value={filter} onChange={event=>{setFilter(event.target.value);setLimit(pageSize);}}/></label>
          <select className="tsugi-read-input" aria-label={t`Extension language`} value={language} onChange={event=>{setLanguage(event.target.value);setLimit(pageSize);}}>
            <option value=""><Trans>All languages</Trans></option>{languages.map(label=><option key={label} value={label}>{label}</option>)}
          </select>
        </div>
        <ul className="tsugi-novel-results" aria-label={t`Available novel extensions`}>
          {filtered.slice(0,limit).map(row=>{
            const { name }=row;
            const prior=installedIndex.get(row.sourceKey),same=prior?.version===row.version;
            return <li key={row.sourceKey}><div className="tsugi-novel-result-title"><h4>{row.name}</h4>
              <p>{row.language} · {new URL(row.sourceOrigin).hostname}</p></div>
              {same?<span className="tsugi-novel-source"><Trans>Installed</Trans></span>:
                <button type="button" className="tsugi-read-action" disabled={!!busy} aria-label={prior?t`Update ${name}`:t`Install ${name}`}
                  onClick={()=>void install(row)}>{prior?<Trans>Update</Trans>:<Trans>Install</Trans>}</button>}
            </li>;
          })}
        </ul>
        {!filtered.length&&<p className="tsugi-novel-feedback"><Trans>No extensions match those filters.</Trans></p>}
        {limit<filtered.length&&<button type="button" className="tsugi-read-action tsugi-lnreader-more" onClick={()=>setLimit(current=>current+pageSize)}><Trans>Show more extensions</Trans></button>}
      </>}
    </>}

    {!detail&&tab==='browse'&&<>
      {!installed.length?<p className="tsugi-novel-feedback"><Trans>No installed sources yet.</Trans>{' '}
        <button className="tsugi-read-action" type="button" onClick={()=>show('extensions')}><Trans>Find extensions</Trans></button></p>:
        <form className="tsugi-lnreader-browse" onSubmit={event=>{event.preventDefault();void search(query,selection);}} aria-label={t`Search installed novel sources`}>
          <label className="tsugi-reading-global"><BrushSearch aria-hidden/>
            <input ref={titleField} type="search" maxLength={220} value={query} aria-label={t`Novel title or author`} placeholder={t`Novel title or author`} onChange={event=>setQuery(event.target.value)}/>
          </label>
          <select className="tsugi-read-input" value={selection} aria-label={t`Installed source`} onChange={event=>setSelection(event.target.value)}>
            <option value=""><Trans>All installed sources</Trans></option>{installed.map(row=><option key={row.sourceKey} value={row.sourceKey}>{row.name}</option>)}
          </select>
          <button type="submit" className="tsugi-read-action tsugi-series-primary" disabled={!!busy||(!selection&&query.trim().length<2)}>{query.trim().length>=2?<Trans>Search</Trans>:<Trans>Browse</Trans>}</button>
        </form>}
      {busy==='search'&&<div className="tsugi-lnreader-actions">
        <p className="tsugi-novel-feedback" role="status"><Trans>Searching {sourceProgress}…</Trans></p>
        <button type="button" className="tsugi-read-action" onClick={cancelSearch}><Trans>Cancel search</Trans></button>
      </div>}
      {!!failedSources.length&&<p className="tsugi-novel-feedback" role="status">{failedSources.length===1 ? unavailableList+': '+sourceError(failedSources[0].reason) : <Trans>Sources unavailable: {unavailableList}</Trans>}</p>}
      {!busy&&resultQuery!==null&&!results.length&&!failedSources.length&&<p className="tsugi-novel-feedback"><Trans>No titles matched.</Trans></p>}
      {!!results.length&&<ul className="tsugi-novel-results" aria-label={t`Matching source editions`}>
        {results.map(row=>{
          const name=row.novel.name;
          return <li key={resultKey(row)}>
            <div className="tsugi-novel-cover-row"><LNSourceCover source={row.source} cover={row.novel.cover} enabled={!busy}/>
              <div className="tsugi-novel-result-title"><h4><bdi>{name}</bdi></h4>
                <p>{[row.source.name,row.novel.author].filter(Boolean).join(' · ')}</p><small>{row.novel.path}</small>
              </div></div>
            <button type="button" className="tsugi-read-action" disabled={!!busy} aria-label={t`View chapters for ${name}`} onClick={()=>void open(row)}><Trans>View chapters</Trans></button>
          </li>;
        })}
      </ul>}
      {searchSource&&resultQuery!==null&&<div className="tsugi-lnreader-actions">
        <button type="button" className="tsugi-read-action" disabled={!!busy||resultPage<=1} onClick={()=>void search(resultQuery,searchSource,installed,resultPage-1)}><Trans>Previous results</Trans></button>
        <button type="button" className="tsugi-read-action" disabled={!!busy||!results.length||resultPage>=100} onClick={()=>void search(resultQuery,searchSource,installed,resultPage+1)}><Trans>More results</Trans></button>
      </div>}
    </>}

    {detail&&!reading&&<div className="tsugi-novel-edition">
      <button type="button" className="tsugi-read-action" disabled={!!busy} onClick={()=>setDetail(null)}><Trans>Back to sources</Trans></button>
      <div className="tsugi-novel-cover-row"><LNSourceCover source={detail.source} cover={detail.edition.cover} enabled={!busy}/>
        <div><h3>{detail.edition.name}</h3><p>{[detail.source.name,detail.edition.author].filter(Boolean).join(' · ')}</p></div>
      </div>
      {detail.edition.summary&&<p>{detail.edition.summary}</p>}
      <div className="tsugi-lnreader-actions">
        <button type="button" className={'tsugi-read-action'+(detail.shelfId?'':' tsugi-series-primary')} disabled={!!detail.shelfId||!!busy} onClick={()=>bind(detail)}>
          {detail.shelfId?<Trans>On your shelf</Trans>:target?<Trans>Link this edition</Trans>:<Trans>Add to shelf</Trans>}</button>
        {priorChapter&&<button type="button" className="tsugi-read-action tsugi-series-primary" disabled={!!busy} onClick={()=>void readChapter(detail,priorChapter,resume?.paragraph)}><Trans>Resume chapter</Trans></button>}
      </div>
      <h4><Trans>Chapters</Trans></h4>
      {!detail.edition.chapters.length&&<p className="tsugi-novel-feedback"><Trans>This source did not return any chapters.</Trans></p>}
      <ol className="tsugi-lnreader-chapters" aria-label={t`Source chapters`}>
        {detail.edition.chapters.map(chapter=><li key={chapter.path}><button type="button" className="tsugi-read-action" disabled={!!busy}
          onClick={()=>void readChapter(detail,chapter)}>{chapter.name}</button></li>)}
      </ol>
      {detail.loadedPage<detail.edition.totalPages&&<button type="button" className="tsugi-read-action" disabled={!!busy}
        onClick={()=>void loadMoreChapters(detail)}><Trans>Load more chapters</Trans></button>}
    </div>}

    {detail&&reading&&<article className="tsugi-lnreader-reading" ref={reader} aria-labelledby="lnreader-extension-heading" onKeyDown={event=>{
      if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||event.repeat||
        (event.target instanceof HTMLElement&&event.target.closest('input,button,select,textarea,summary,[contenteditable="true"]')))return;
      if(event.key==='ArrowLeft'||event.key==='ArrowRight'){event.preventDefault();changeChapter(event.key==='ArrowRight'?1:-1);}
    }}>
      <header className="tsugi-lnreader-reading-tools">
        <button type="button" className="tsugi-read-action" disabled={!!busy} onClick={()=>{setReading(null);onLeaveReader?.();}}><Trans>Chapter list</Trans></button>
        <button type="button" className="tsugi-read-action" disabled={readIndex<=0||!!busy} onClick={()=>void readChapter(detail,detail.edition.chapters[readIndex-1])}><Trans>Previous chapter</Trans></button>
        <button type="button" className="tsugi-read-action" disabled={readIndex<0||readIndex+1>=detail.edition.chapters.length||!!busy} onClick={()=>void readChapter(detail,detail.edition.chapters[readIndex+1])}><Trans>Next chapter</Trans></button>
        {!detail.shelfId&&<button type="button" className="tsugi-read-action" onClick={()=>{
          const id=bind(detail);
          if(id)onProgress(id,siteLink(detail,reading.chapter,lastParagraph.current));
        }}><Trans>Save and remember position</Trans></button>}
        <details><summary><Trans>Reading settings</Trans></summary>
          <label><Trans>Text size</Trans><input type="range" min={14} max={34} value={bookFont} onChange={e=>{setBookFont(Number(e.target.value));localStorage.setItem('tsugi-lnreader-font-v1',e.target.value);}}/></label>
          <label><Trans>Line width</Trans><input type="range" min={36} max={90} value={bookMeasure} onChange={e=>{setBookMeasure(Number(e.target.value));localStorage.setItem('tsugi-lnreader-measure-v1',e.target.value);}}/></label>
          <label><Trans>Line spacing</Trans><input type="range" min={1.2} max={2.2} step={0.1} value={bookSpacing} onChange={e=>{setBookSpacing(Number(e.target.value));localStorage.setItem('tsugi-lnreader-spacing-v1',e.target.value);}}/></label>
        </details>
      </header>
      <div className="tsugi-lnreader-copy" style={{fontSize:Math.min(34,Math.max(14,bookFont)),maxWidth:Math.min(90,Math.max(36,bookMeasure))+'ch',lineHeight:Math.min(2.2,Math.max(1.2,bookSpacing))}}>
        <h2 ref={chapterField} tabIndex={-1} id="lnreader-extension-heading">{reading.chapter.name}</h2>
        {reading.blocks.map((block,i)=><p key={i} data-paragraph={i}>{block}</p>)}
      </div>
    </article>}
  </section>;
}
