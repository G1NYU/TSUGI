import React from 'react';
import { ChapterReader, type ChapterTransport } from '@/app/read/chapter-reader';
import { createPortal } from 'react-dom';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { FiArrowLeft,FiBookOpen,FiGlobe,FiPlus,FiSearch,FiRefreshCw,FiTrash2,FiExternalLink,FiUpload } from 'react-icons/fi';
import { applyWebCapture,importWebDirectory,parseWebCapture,readWebDirectory,readWebSources,websiteUrl,webSourceRequest,writeWebSources,type SavedWebCard,type WebSource,type WebCapture,type WebSourceBounds,type WebDirectorySite, type CapturedPageSummary, parseCapturedPageSummary, readCapturedPage, capturedPageStart, supportsCapturedWebPages } from '@/lib/hosts/shell/web-sources';
import './web-sources.css';

export function WebSources({scope,visible,showHeading=true}:{scope:string;visible:boolean;showHeading?:boolean}){
  const chapterCapture=scope==='read';
  const [sources,setSources]=React.useState(()=>readWebSources(scope));
  const [selected,setSelected]=React.useState<string>();
  const [panel,setPanel]=React.useState<'manual'|'directory'>(),[name,setName]=React.useState(''),[home,setHome]=React.useState('');
  const [directory,setDirectory]=React.useState(()=>readWebDirectory(scope));
  const fileInput=React.useRef<HTMLInputElement>(null);
  const [tab,setTab]=React.useState<'library'|'updates'|'history'>('library'),[query,setQuery]=React.useState('');
  const [busy,setBusy]=React.useState(false),[error,setError]=React.useState(''),[notice,setNotice]=React.useState('');
  const [review,setReview]=React.useState<{source:string;capture:WebCapture;checked:Set<string>}>();
  const addingDisabled=busy||!!review||panel==='manual';
  const reviewHeadingRef=React.useRef<HTMLHeadingElement>(null),reviewOriginRef=React.useRef<HTMLButtonElement>(null);
  const reviewCapture=review?.capture;
  React.useEffect(()=>{
    if(!reviewCapture||!visible)return;
    const heading=reviewHeadingRef.current;
    heading?.focus({preventScroll:true});
    heading?.scrollIntoView({block:'nearest'});
  },[reviewCapture,visible]);
  const dismissReview=()=>{setReview(undefined);reviewOriginRef.current?.focus();};
  const [forget,setForget]=React.useState<string>();
  type CapturedReaderState={source:WebSource;cardUrl:string;chapterUrl:string;chapterTitle:string;title:string;summary:CapturedPageSummary;start:number};
  const [captured,setCaptured]=React.useState<CapturedReaderState>();
  const activeCaptured=React.useRef<CapturedReaderState|undefined>(undefined);
  const closeCaptured=()=>{
    const current=activeCaptured.current;
    if(!current)return;
    activeCaptured.current=undefined;
    void webSourceRequest({kind:'close-pages',scope:'read',source:current.source.id,session:current.summary.session}).catch(()=>{});
  };
  const [chapterFilter,setChapterFilter]=React.useState('');
  const [series,setSeries]=React.useState<{sourceId:string;cardUrl:string;chapters:WebCapture}>();
  type Viewer={instance:number;source:WebSource;url:string;cardUrl?:string;chapter?:boolean};
  const viewerSequence=React.useRef(0);
  const [viewer,setViewer]=React.useState<Viewer>();
  const viewerRef=React.useRef<Viewer|undefined>(undefined);
  const [viewerReady,setViewerReady]=React.useState(false);
  const dialogRef=React.useRef<HTMLDialogElement>(null),browserRef=React.useRef<HTMLDivElement>(null);
  const openSource=React.useRef<string|undefined>(undefined);
  const mounted=React.useRef(true);
  const active=React.useRef(visible);active.current=visible;
  React.useEffect(()=>{
    mounted.current=true;
    return()=>{mounted.current=false;closeCaptured();viewerRef.current=undefined;const source=openSource.current;if(source)void webSourceRequest({kind:'close',scope,source}).catch(()=>{});};
  },[scope]);
  React.useEffect(()=>{
    if(!visible){closeCaptured();setCaptured(undefined);viewerRef.current=undefined;setViewer(undefined);const source=openSource.current;openSource.current=undefined;if(source)void webSourceRequest({kind:'close',scope,source}).catch(()=>{});}
  },[scope,visible]);
  const source=sources.find(item=>item.id===selected);
  const persist=(next:WebSource[])=>{writeWebSources(scope,next);setSources(next);};
  const run=async(work:()=>Promise<void>)=>{
    if(busy)return;
    setBusy(true);setError('');setNotice('');
    try{await work();}catch(reason){if(mounted.current)setError(reason instanceof Error?reason.message:t({ id: "The website action failed.", message: "The website action failed." }));}
    finally{if(mounted.current)setBusy(false);}
  };
  const add=(site?:WebDirectorySite)=>{
    try{
      const normalized=websiteUrl(site?.url??home.trim()),label=site?.name??name.trim();
      if(!normalized||!label||label.length>100)throw new Error(t({ id: "Enter a name and a public HTTPS website address.", message: "Enter a name and a public HTTPS website address." }));
      let item=site&&sources.find(s=>s.home===normalized);
      if(!item){
        const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
        item={id,name:label,home:normalized,lastCapture:0,cards:[]};
        persist([...sources,item]);
      }
      setPanel(undefined);setForget(undefined);setQuery('');setTab('library');
      if(site)open(item,item.home);
      else{setSelected(item.id);setName('');setHome('');setError('');}
    }catch(reason){setError(reason instanceof Error?reason.message:t({ id: "Could not add this website.", message: "Could not add this website." }));}
  };
  const open=(item:WebSource,url:string,cardUrl?:string,chapter?:boolean)=>{
    setError('');setNotice('');setViewerReady(false);setSelected(item.id);
    const next={instance:++viewerSequence.current,source:item,url,cardUrl,chapter};viewerRef.current=next;setViewer(next);
  };
  const measure=():WebSourceBounds|undefined=>{
    const box=browserRef.current?.getBoundingClientRect();
    if(!box||!innerWidth||!innerHeight||box.height<80||box.width<80)return;
    const x=Math.max(0,box.left/innerWidth),y=Math.max(0,box.top/innerHeight);
    return {x,y,width:Math.min(1-x,box.width/innerWidth),height:Math.min(1-y,box.height/innerHeight)};
  };
  const currentViewer=(expected:Viewer)=>mounted.current&&active.current&&viewerRef.current===expected;
  const closeViewer=async()=>{
    const expected=viewer;
    if(!expected||!currentViewer(expected))return false;
    const source=expected.source.id;
    await webSourceRequest({kind:'close',scope,source});
    if(!currentViewer(expected))return false;
    if(openSource.current===source)openSource.current=undefined;
    viewerRef.current=undefined;setViewer(undefined);setViewerReady(false);
    return true;
  };
  const viewerInstance=viewer?.instance;
  React.useLayoutEffect(()=>{
    // The native child belongs to this explicit open, not to the current
    // selected chapter. In-place chapter navigation preserves the child.
    const viewer=viewerRef.current;
    if(!viewer||viewer.instance!==viewerInstance||!visible||!dialogRef.current)return;
    const dialog=dialogRef.current,box=browserRef.current;
    if(!dialog.open)dialog.showModal();
    const bounds=measure();
    if(!bounds){viewerRef.current=undefined;setViewer(undefined);setError(t({ id: "The website viewer is too small to open.", message: "The website viewer is too small to open." }));return;}
    let alive=true,ready=false,frame=0;
    const source=viewer.source.id;
    const resize=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{
      const next=measure();if(alive&&ready&&next)void webSourceRequest({kind:'bounds',scope,source,bounds:next}).catch(()=>{});
    });};
    const observer=new ResizeObserver(resize);if(box)observer.observe(box);window.addEventListener('resize',resize);
    openSource.current=source;
    void webSourceRequest({kind:'open',scope,source,home:viewer.source.home,url:viewer.url,bounds}).then(()=>{
      if(!alive||!currentViewer(viewer))return;
      ready=true;setViewerReady(true);resize();
      if(viewer.cardUrl){
        const next=readWebSources(scope).map(s=>s.id===source?{...s,cards:s.cards.map(card=>card.url===viewer.cardUrl?{...card,openedAt:Date.now()}:card)}:s);
        writeWebSources(scope,next);setSources(next);
      }
    }).catch(reason=>{if(alive&&currentViewer(viewer)){setError(reason instanceof Error?reason.message:t({ id: "Could not open website.", message: "Could not open website." }));viewerRef.current=undefined;setViewer(undefined);}});
    return()=>{
      alive=false;cancelAnimationFrame(frame);observer.disconnect();window.removeEventListener('resize',resize);
      if(dialog.open)dialog.close();
      if(openSource.current===source){openSource.current=undefined;void webSourceRequest({kind:'close',scope,source}).catch(()=>{});}
    };
  },[viewerInstance,visible,scope]);
  const navigateCapturedChapter=async(url:string)=>{
    const expected=viewerRef.current;
    if(scope!=='read'||!expected?.cardUrl||!viewerReady||!currentViewer(expected)||
       series?.sourceId!==expected.source.id||series.cardUrl!==expected.cardUrl)return;
    const chapter=url!==expected.cardUrl;
    if(!websiteUrl(url,expected.source.home)||(chapter&&!series.chapters.items.some(row=>row.url===url)))return;
    if(url===expected.url)return;
    await webSourceRequest({kind:'navigate',scope:'read',source:expected.source.id,expected_page:expected.url,url});
    if(!currentViewer(expected))return;
    const next={...expected,url,chapter};viewerRef.current=next;setViewer(next);
  };
  const captureChapters=async()=>{
    const expected=viewer;
    if(!expected?.cardUrl||expected.chapter||!viewerReady||!chapterCapture||!currentViewer(expected))return;
    let result:WebCapture;
    try {
      result=parseWebCapture(await webSourceRequest({kind:'capture',scope,source:expected.source.id,mode:'chapters',expected_page:expected.url}),expected.source.home,'chapters');
    }catch(reason){if(currentViewer(expected))throw reason;return;}
    if(!currentViewer(expected))return;
    if(result.url!==expected.url)throw new Error(t({id:"The website changed pages. Return to the selected title and retry.",message:"The website changed pages. Return to the selected title and retry."}));
    if(!result.items.length)throw new Error(t({id:"No chapter links found. Expand the chapter list and retry.",message:"No chapter links found. Expand the chapter list and retry."}));
    if(!await closeViewer())return;
    setChapterFilter('');
    setSeries({sourceId:expected.source.id,cardUrl:expected.cardUrl,chapters:result});
  };
  const capturePages=async()=>{
    const expected=viewer;
    if(!expected?.cardUrl||!expected.chapter||!viewerReady||!chapterCapture||!supportsCapturedWebPages()||!currentViewer(expected))return;
    const currentTitle=readWebSources(scope).find(s=>s.id===expected.source.id)?.cards.find(card=>card.url===expected.cardUrl);
    const chapterTitle=series?.chapters.items.find(row=>row.url===expected.url)?.title;
    if(!currentTitle||!chapterTitle)return;
    let summary:CapturedPageSummary;
    try{summary=parseCapturedPageSummary(await webSourceRequest({kind:'capture-pages',scope:'read',source:expected.source.id,expected_page:expected.url}));}
    catch(reason){if(currentViewer(expected))throw reason;return;}
    if(!currentViewer(expected)){
      void webSourceRequest({kind:'close-pages',scope:'read',source:expected.source.id,session:summary.session}).catch(()=>{});return;
    }
    // Native has replaced the exact isolated child with this opaque session.
    if(openSource.current===expected.source.id)openSource.current=undefined;
    viewerRef.current=undefined;setViewer(undefined);setViewerReady(false);
    const next={source:expected.source,cardUrl:expected.cardUrl,chapterUrl:expected.url,chapterTitle,title:currentTitle.title,summary,start:capturedPageStart(currentTitle,expected.url,summary)};
    activeCaptured.current=next;setCaptured(next);
  };
  const capture=async(item:WebSource)=>{
    const expected=viewer;
    if(!expected||!currentViewer(expected)||expected.source.id!==item.id||expected.cardUrl)return;
    let result:WebCapture;
    try{result=parseWebCapture(await webSourceRequest({kind:'capture',scope,source:item.id}),item.home);}
    catch(reason){if(currentViewer(expected))throw reason;return;}
    if(!currentViewer(expected))return;
    if(!result.items.length)throw new Error(t({ id: "No recognizable cards on this page. Open the website’s saved titles page and retry; your existing shelf is unchanged.", message: "No recognizable cards on this page. Open the website’s saved titles page and retry; your existing shelf is unchanged." }));
    if(!await closeViewer())return;
    setReview({source:item.id,capture:result,checked:new Set(result.items.map(card=>card.url))});
  };
  const apply=()=>{
    if(!review)return;
    try{
      const item=sources.find(s=>s.id===review.source);
      if(!item)throw new Error(t({ id: "This website is no longer saved.", message: "This website is no longer saved." }));
      persist(sources.map(s=>s.id===item.id?applyWebCapture(s,review.capture,review.checked):s));
      dismissReview();setNotice(t({ id: "Website library saved. Existing titles not present in the capture were kept.", message: "Website library saved. Existing titles not present in the capture were kept." }));setTab('library');
    }catch(reason){setError(reason instanceof Error?reason.message:t({ id: "Could not save this library.", message: "Could not save this library." }));}
  };
  const forgetSource=async(item:WebSource)=>{
    await webSourceRequest({kind:'forget',scope,source:item.id,home:item.home});
    if(!mounted.current)return;
    if(openSource.current===item.id)openSource.current=undefined;
    persist(sources.filter(s=>s.id!==item.id));setForget(undefined);setSelected(undefined);setReview(undefined);
  };
  const rows=sources.filter(s=>!selected||s.id===selected).flatMap(s=>s.cards.map(card=>({s,card})))
    .filter(({card})=>tab==='updates'?!!card.changedAt:tab==='history'?!!card.openedAt:true)
    .filter(({card,s})=>[card.title,card.progress,s.name].some(v=>v?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())))
    .sort((a,b)=>tab==='updates'?b.card.changedAt-a.card.changedAt:tab==='history'?b.card.openedAt-a.card.openedAt:a.card.title.localeCompare(b.card.title));
  const toggleReview=(url:string)=>setReview(old=>{if(!old)return old;const checked=new Set(old.checked);if(checked.has(url))checked.delete(url);else checked.add(url);return {...old,checked};});
  const cardArtwork=(card:SavedWebCard|WebCapture['items'][number])=>card.cover?<img src={card.cover} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={event=>{event.currentTarget.hidden=true;}}/>:null;
  const site=sources.find(item=>item.id===series?.sourceId);
  const title=site?.cards.find(card=>card.url===series?.cardUrl);
  const chapters=series?.chapters.items??[];
  function openChapter(url:string){
    if(!series||!site||!title||!websiteUrl(url,site.home)||!chapters.some(row=>row.url===url))return;
    open(site,url,title.url,true);
  }
  if(captured)return <CapturedChapterReader key={captured.summary.session} value={captured} visible={visible} onSave={index=>{
    if(activeCaptured.current!==captured)throw new Error(t({id:"The captured chapter is no longer open.",message:"The captured chapter is no longer open."}));
    const all=readWebSources(scope);
    if(!all.some(s=>s.id===captured.source.id&&s.cards.some(c=>c.url===captured.cardUrl)))throw new Error(t({id:"This website title is no longer saved.",message:"This website title is no longer saved."}));
    persist(all.map(s=>s.id!==captured.source.id?s:{...s,cards:s.cards.map(card=>card.url!==captured.cardUrl?card:{...card,openedAt:Date.now(),capturedResume:{chapter:captured.chapterUrl,digest:captured.summary.manifestDigest,index}})}));
  }} onClose={()=>{activeCaptured.current=undefined;setCaptured(undefined);}} onFallback={()=>{activeCaptured.current=undefined;setCaptured(undefined);open(captured.source,captured.chapterUrl,captured.cardUrl,true);}}/>;
  return <section className="tsugi-web-sources" data-ui="web-sources">
    {series&&site&&title?<section className="tsugi-web-chapters">
      <button className="tsugi-read-action" onClick={()=>setSeries(undefined)}><FiArrowLeft aria-hidden/>{t({id:"Back to shelf",message:"Back to shelf"})}</button>
      <div className="flex items-center gap-5 py-5"><span className="tsugi-web-source-art w-32 shrink-0">{cardArtwork(title)}</span>
        <div><small>{site.name}</small><h2 className="text-2xl font-semibold">{title.title}</h2><p>{chapters.length} {t({id:"chapters detected",message:"chapters detected"})}</p></div>
      </div>
      <p className="tsugi-watch-muted">{t({id:"Chapters open in the isolated website viewer. Site progress is not changed by Tsugi.",message:"Chapters open in the isolated website viewer. Site progress is not changed by Tsugi."})}</p>
      {series.chapters.truncated&&<p role="status">{t({id:"Only part of this chapter list was captured.",message:"Only part of this chapter list was captured."})}</p>}
      <label className="tsugi-web-source-search"><FiSearch aria-hidden/><input aria-label={t({id:"Find a chapter",message:"Find a chapter"})} placeholder={t({id:"Find a chapter",message:"Find a chapter"})} value={chapterFilter} onChange={event=>setChapterFilter(event.target.value)}/></label>
      {chapters.filter(row=>row.title.toLowerCase().includes(chapterFilter.trim().toLowerCase())).map(row=><button className="tsugi-read-row w-full text-left" key={row.url} onClick={()=>openChapter(row.url)}>
        <span className="grow">{row.title}</span><small>{t({id:"Open in viewer",message:"Open in viewer"})}</small>
      </button>)}
    </section>:<>
    <header className="tsugi-web-sources-heading"><div>{showHeading&&<h1><Trans id="Web sources">Web sources</Trans></h1>}<p className="tsugi-watch-muted">{chapterCapture?t({id:"Open a saved title to capture its chapters and read them in the isolated website viewer.",message:"Open a saved title to capture its chapters and read them in the isolated website viewer."}):<Trans id="Keep a shelf of the websites you already use. Sign in, read and watch on their own pages.">Keep a shelf of the websites you already use. Sign in, read and watch on their own pages.</Trans>}</p></div>
      <div className="tsugi-web-source-actions">
        <input ref={fileInput} hidden type="file" accept=".json,application/json" aria-label={t({id:"Source JSON file",message:"Source JSON file"})} onChange={event=>{
          const file=event.target.files?.[0];
          event.target.value='';
          if(file)void run(async()=>{
            const sites=await importWebDirectory(scope,file);
            if(mounted.current){setDirectory(sites);setPanel('directory');}
          });
        }}/>
        <button type="button" className="tsugi-read-action" disabled={addingDisabled} onClick={()=>fileInput.current?.click()}><FiUpload aria-hidden/><Trans id="Import JSON">Import JSON</Trans></button>
        {!!directory.length&&<button type="button" className="tsugi-read-action" aria-expanded={panel==='directory'} disabled={addingDisabled} onClick={()=>setPanel(panel==='directory'?undefined:'directory')}><FiGlobe aria-hidden/><Trans id="Browse websites">Browse websites</Trans></button>}
        <button className="tsugi-read-action tsugi-series-primary" disabled={addingDisabled} onClick={()=>setPanel('manual')}><FiPlus aria-hidden/><Trans id="Add website">Add website</Trans></button>
      </div>
    </header>
    {panel==='manual'&&<form className="tsugi-web-source-form" onSubmit={event=>{event.preventDefault();add();}}>
      <label><Trans id="Website name">Website name</Trans><input maxLength={100} value={name} onChange={event=>setName(event.target.value)} required autoFocus/></label>
      <label><Trans id="Website address">Website address</Trans><input type="url" maxLength={2048} value={home} onChange={event=>setHome(event.target.value)} placeholder="https://" required/></label>
      <button className="tsugi-read-action tsugi-series-primary" type="submit"><Trans id="Add website">Add website</Trans></button>
      <button className="tsugi-read-action" type="button" onClick={()=>setPanel(undefined)}><Trans id="Cancel">Cancel</Trans></button>
    </form>}
    {error&&<p role="alert" className="tsugi-web-source-error">{error}</p>}
    {notice&&<p role="status" className="tsugi-watch-muted">{notice}</p>}
    {panel==='directory'&&<WebsiteDirectory sites={directory} disabled={addingDisabled} onSelect={add}/>}
    {!sources.length&&!panel?<div className="tsugi-reading-empty"><FiGlobe aria-hidden/><h2><Trans id="Your web shelf is empty">Your web shelf is empty</Trans></h2><p><Trans id="Add a website or import a Keiyoushi index.json to choose one from a list.">Add a website or import a Keiyoushi index.json to choose one from a list.</Trans></p></div>:null}
    {!!sources.length&&<div className="tsugi-web-source-list">
      <button type="button" className="tsugi-read-action" aria-pressed={!selected} disabled={busy} onClick={()=>{setSelected(undefined);setReview(undefined);}}><Trans id="All websites">All websites</Trans></button>
      {sources.map(item=><button type="button" className="tsugi-read-action" aria-pressed={selected===item.id} key={item.id} disabled={busy} onClick={()=>{setSelected(item.id);setReview(undefined);setForget(undefined);}}><FiGlobe aria-hidden/>{item.name}<span className="tsugi-watch-muted">{item.cards.length}</span></button>)}
    </div>}
    {source&&<section className="tsugi-web-source-tools" aria-label={source.name}>
      <div><h2>{source.name}</h2><p className="tsugi-watch-muted">{new URL(source.home).hostname}{source.library&&<> · <Trans id="Library linked">Library linked</Trans></>}</p></div>
      <div className="tsugi-web-source-actions">
        <button ref={reviewOriginRef} className="tsugi-read-action" disabled={busy} onClick={()=>open(source,source.home)}><FiExternalLink aria-hidden/><Trans id="Open website">Open website</Trans></button>
        {source.library&&<button className="tsugi-read-action" disabled={busy} onClick={()=>open(source,source.library!)}><FiRefreshCw aria-hidden/><Trans id="Open library page">Open library page</Trans></button>}
        <button className="tsugi-read-action" title={t({ id: "Forget website", message: "Forget website" })} aria-label={t({ id: "Forget website", message: "Forget website" })} disabled={busy} onClick={()=>setForget(source.id)}><FiTrash2 aria-hidden/></button>
      </div>
      <p className="tsugi-watch-muted"><Trans id="Open the website and sign in, navigate to your saved titles, then select Capture current page in the viewer. Review the titles before saving.">Open the website and sign in, navigate to your saved titles, then select Capture current page in the viewer. Review the titles before saving.</Trans></p>
      {forget===source.id&&<div className="tsugi-web-source-confirm" role="group" aria-label={t({ id: "Forget website", message: "Forget website" })}><p><Trans id="Remove this website, its saved cards and its isolated browser data from this device? This does not change your account or library on the website.">Remove this website, its saved cards and its isolated browser data from this device? This does not change your account or library on the website.</Trans></p><button className="tsugi-read-action" disabled={busy} onClick={()=>void run(()=>forgetSource(source))}><Trans id="Forget website">Forget website</Trans></button><button className="tsugi-read-action" onClick={()=>setForget(undefined)}><Trans id="Cancel">Cancel</Trans></button></div>}
    </section>}
    {review&&<section className="tsugi-web-source-review" data-ui="web-source-review" aria-labelledby={`web-source-review-${scope}`}>
      <header className="tsugi-web-source-review-head">
        <div>
          <h2 ref={reviewHeadingRef} id={`web-source-review-${scope}`} tabIndex={-1}><Trans id="Review captured titles">Review captured titles</Trans></h2>
          <p className="tsugi-watch-muted" role="status">{review.capture.items.length} <Trans id="found">found</Trans> · <strong>{review.checked.size} <Trans id="selected">selected</Trans></strong></p>
        </div>
        <div className="tsugi-web-source-actions">
          <button type="button" className="tsugi-read-action" onClick={dismissReview}><Trans id="Cancel">Cancel</Trans></button>
          <button type="button" className="tsugi-read-action tsugi-series-primary" disabled={!review.checked.size} onClick={apply}><Trans id="Save selected titles">Save selected titles</Trans></button>
        </div>
      </header>
      <div className="tsugi-web-source-review-notes">
        {review.capture.truncated&&<p role="status"><Trans id="Only the first set of visible titles was captured. You can capture additional pages separately. No saved titles will be removed.">Only the first set of visible titles was captured. You can capture additional pages separately. No saved titles will be removed.</Trans></p>}
        <p className="tsugi-watch-muted"><Trans id="Only site-reported chapter or episode labels are shown. Exact reading positions are not synchronized.">Only site-reported chapter or episode labels are shown. Exact reading positions are not synchronized.</Trans></p>
      </div>
      <div className="tsugi-web-source-review-selection">
        <button type="button" disabled={review.checked.size===review.capture.items.length} onClick={()=>setReview(old=>old&&({...old,checked:new Set(old.capture.items.map(card=>card.url))}))}><Trans id="Select all">Select all</Trans></button>
        <button type="button" disabled={!review.checked.size} onClick={()=>setReview(old=>old&&({...old,checked:new Set()}))}><Trans id="Clear selection">Clear selection</Trans></button>
      </div>
      <div className="tsugi-web-source-review-list">
        {review.capture.items.map(card=><label key={card.url}>
          <input type="checkbox" checked={review.checked.has(card.url)} onChange={()=>toggleReview(card.url)}/>
          <span className="tsugi-web-source-review-art"><FiBookOpen aria-hidden/>{cardArtwork(card)}</span>
          <span className="tsugi-web-source-review-copy">
            <span className="tsugi-web-source-review-title" title={card.title}>{card.title}</span>
            {card.progress&&<small title={card.progress}>{card.progress}</small>}
          </span>
        </label>)}
      </div>
    </section>}
    {!!sources.length&&<>
      <div className="tsugi-web-source-library-head"><nav className="tsugi-watch-text-tabs" aria-label={t({ id: "Website shelf", message: "Website shelf" })}>{(['library','updates','history'] as const).map(value=><button key={value} type="button" aria-pressed={tab===value} onClick={()=>setTab(value)}>{value==='library'?t({ id: "Library", message: "Library" }):value==='updates'?t({ id: "Updates", message: "Updates" }):t({ id: "History", message: "History" })}</button>)}</nav>
        <label className="tsugi-web-source-search"><FiSearch aria-hidden/><input aria-label={t({ id: "Search saved website titles", message: "Search saved website titles" })} placeholder={t({ id: "Search saved titles", message: "Search saved titles" })} value={query} onChange={event=>setQuery(event.target.value)}/></label>
      </div>
      {rows.length?<div className="tsugi-web-source-grid">{rows.map(({s,card})=><button className="tsugi-web-source-card" key={s.id+card.url} disabled={busy} onClick={()=>open(s,card.url,card.url)}><span className="tsugi-web-source-art"><FiBookOpen aria-hidden/>{cardArtwork(card)}</span><strong>{card.title}</strong><small>{card.progress||t({ id: "No progress reported", message: "No progress reported" })}</small><small>{s.name}</small></button>)}</div>:<p className="tsugi-watch-muted" role="status">{tab==='updates'?t({ id: "No changes detected in reviewed captures yet.", message: "No changes detected in reviewed captures yet." }):tab==='history'?t({ id: "No titles opened from this shelf yet.", message: "No titles opened from this shelf yet." }):t({ id: "No saved titles match.", message: "No saved titles match." })}</p>}
    </>}
    <p className="tsugi-watch-muted"><Trans id="Website libraries are local to this device. The isolated browser inside TSUGI retains site sessions but does not access TSUGI accounts or transfer cookies. Only same-site HTTPS pages are supported. Sites that require external sign-in or cannot be read from visible cards may not work.">Website libraries are local to this device. The isolated browser inside TSUGI retains site sessions but does not access TSUGI accounts or transfer cookies. Only same-site HTTPS pages are supported. Sites that require external sign-in or cannot be read from visible cards may not work.</Trans></p>
    </>}
    {viewer&&createPortal(<dialog ref={dialogRef} className="tsugi-web-source-viewer" aria-label={t({ id: "Website viewer", message: "Website viewer" })} onCancel={event=>{event.preventDefault();void run(async()=>{await closeViewer();});}}>
      <header className="tsugi-web-source-viewer-header">
        <button type="button" className="tsugi-read-action" disabled={busy} onClick={()=>void run(async()=>{await closeViewer();})}><FiArrowLeft aria-hidden/>{series?t({id:"Back to chapters",message:"Back to chapters"}):t({id:"Back to shelf",message:"Back to shelf"})}</button>
        <div><strong>{viewer.source.name}</strong><small>{new URL(viewer.source.home).hostname}</small></div>
        <div className="tsugi-web-source-actions">
          <button type="button" className="tsugi-read-action" disabled={!viewerReady||busy} title={t({ id: "Browser back", message: "Browser back" })} aria-label={t({ id: "Browser back", message: "Browser back" })} onClick={()=>void run(async()=>{await webSourceRequest({kind:'back',scope,source:viewer.source.id});})}><FiArrowLeft aria-hidden/></button>
          {viewer.cardUrl&&series?.sourceId===viewer.source.id&&series.cardUrl===viewer.cardUrl&&chapterCapture&&<select className="tsugi-read-action max-w-48 truncate" aria-label={t({id:"Choose a captured chapter",message:"Choose a captured chapter"})} value={viewer.url} disabled={!viewerReady||busy} onChange={event=>void run(()=>navigateCapturedChapter(event.target.value))}>
            <option value={viewer.cardUrl}>{t({id:"Series page",message:"Series page"})}</option>
            {series.chapters.items.map(row=><option key={row.url} value={row.url}>{row.title}</option>)}
          </select>}
          {viewer.cardUrl&&viewer.chapter&&chapterCapture&&supportsCapturedWebPages()&&<button className="tsugi-read-action" disabled={!viewerReady||busy} title={t({id:"Optional native reader for supported public images",message:"Optional native reader for supported public images"})} onClick={()=>void run(capturePages)}><Trans id="Read captured pages">Read captured pages</Trans></button>}
          {viewer.cardUrl&&!viewer.chapter&&chapterCapture&&<button className="tsugi-read-action tsugi-series-primary" disabled={!viewerReady||busy} onClick={()=>void run(captureChapters)}>
            <Trans id="Capture chapters">Capture chapters</Trans>
          </button>}
          {!viewer.cardUrl&&<button type="button" className="tsugi-read-action tsugi-series-primary" disabled={!viewerReady||busy} onClick={()=>void run(()=>capture(viewer.source))}><FiBookOpen aria-hidden/><Trans id="Capture current page">Capture current page</Trans></button>}
        </div>
      </header>
      {error&&<p role="alert" className="tsugi-web-source-error">{error}</p>}
      <div ref={browserRef} className="tsugi-web-source-browser" data-ui="web-source-browser">{!viewerReady&&<p role="status"><Trans id="Opening website…">Opening website…</Trans></p>}</div>
    </dialog>,document.body)}
  </section>;
}

function WebsiteDirectory({sites,disabled,onSelect}:{sites:WebDirectorySite[];disabled:boolean;onSelect:(site:WebDirectorySite)=>void}){
  const [search,setSearch]=React.useState('');
  const list=React.useRef<HTMLDivElement>(null);
  const term=search.trim().toLocaleLowerCase();
  const matches=term?sites.filter(site=>[site.name,site.url,...site.languages].some(value=>value.toLocaleLowerCase().includes(term))):sites;
  return <section className="tsugi-web-directory">
    <header className="tsugi-web-source-library-head">
      <div>
        <h2><Trans id="Website directory">Website directory</Trans> <span className="tsugi-watch-muted" role="status">{matches.length}</span></h2>
        <p className="tsugi-watch-muted"><Trans id="Choose a site to open it and capture titles for your shelf.">Choose a site to open it and capture titles for your shelf.</Trans></p>
      </div>
      <label className="tsugi-web-source-search"><FiSearch aria-hidden/><input autoFocus type="search" aria-label={t({id:"Search websites",message:"Search websites"})} placeholder={t({id:"Search websites",message:"Search websites"})} maxLength={200} value={search} onChange={event=>{setSearch(event.target.value);list.current?.scrollTo(0,0);}}/></label>
    </header>
    {matches.length?<div className="tsugi-web-directory-list" ref={list}>
      {matches.map(site=><button type="button" key={site.url} disabled={disabled} onClick={()=>onSelect(site)} title={site.url}>
        <span><strong dir="auto">{site.name}</strong><small dir="ltr">{site.url.slice(8).replace(/\/$/,'')}</small></span>
        {!!site.languages.length&&<small title={site.languages.join(", ")}>{site.languages.join(", ")}</small>}
        <FiExternalLink aria-hidden/>
      </button>)}
    </div>:<p role="status" className="tsugi-watch-muted"><Trans id="No websites match your search.">No websites match your search.</Trans></p>}
  </section>;
}

function CapturedChapterReader({value,visible,onSave,onClose,onFallback}:{value:{source:WebSource;chapterTitle:string;title:string;summary:CapturedPageSummary;start:number};visible:boolean;onSave:(index:number)=>void;onClose:()=>void;onFallback:()=>void}){
  const saveRef=React.useRef(onSave);saveRef.current=onSave;
  const {summary}=value;
  const transport=React.useMemo<ChapterTransport>(()=>({
    page:(index,signal)=>readCapturedPage(value.source.id,summary,index,signal),
    save:async(index,finished)=>{
      if(finished||!Number.isInteger(index)||index<0||index>=summary.count)throw new Error(t({id:"Captured pages cannot mark a chapter finished.",message:"Captured pages cannot mark a chapter finished."}));
      saveRef.current(index);return {index,finished:false};
    },
    close:async()=>{await webSourceRequest({kind:'close-pages',scope:'read',source:value.source.id,session:summary.session});}
  }),[value.source.id,summary]);
  const chapter={id:1,name:value.chapterTitle,isRead:false,lastPageRead:value.start,pageCount:summary.count};
  return <ChapterReader title={value.title} visible={visible} chapter={chapter} session={summary.session} count={summary.count} start={value.start} chapters={[chapter]} onClose={onClose} onChapter={()=>{}} onSaved={()=>{}} transport={transport} capturedOnly onCapturedFallback={onFallback}/>;
}
