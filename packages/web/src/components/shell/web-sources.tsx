import React from 'react';
import { createPortal } from 'react-dom';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { FiArrowLeft,FiBookOpen,FiGlobe,FiPlus,FiSearch,FiRefreshCw,FiTrash2,FiExternalLink } from 'react-icons/fi';
import { applyWebCapture,parseWebCapture,readWebSources,websiteUrl,webSourceRequest,writeWebSources,type SavedWebCard,type WebSource,type WebCapture,type WebSourceBounds } from '@/lib/hosts/shell/web-sources';
import './web-sources.css';

export function WebSources({scope,visible,showHeading=true}:{scope:string;visible:boolean;showHeading?:boolean}){
  const [sources,setSources]=React.useState(()=>readWebSources(scope));
  const [selected,setSelected]=React.useState<string>();
  const [adding,setAdding]=React.useState(false),[name,setName]=React.useState(''),[home,setHome]=React.useState('');
  const [tab,setTab]=React.useState<'library'|'updates'|'history'>('library'),[query,setQuery]=React.useState('');
  const [busy,setBusy]=React.useState(false),[error,setError]=React.useState(''),[notice,setNotice]=React.useState('');
  const [review,setReview]=React.useState<{source:string;capture:WebCapture;checked:Set<string>}>();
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
  const [viewer,setViewer]=React.useState<{source:WebSource;url:string;cardUrl?:string}>();
  const [viewerReady,setViewerReady]=React.useState(false);
  const dialogRef=React.useRef<HTMLDialogElement>(null),browserRef=React.useRef<HTMLDivElement>(null);
  const openSource=React.useRef<string|undefined>(undefined);
  const mounted=React.useRef(true);
  const active=React.useRef(visible);active.current=visible;
  React.useEffect(()=>{
    mounted.current=true;
    return()=>{mounted.current=false;const source=openSource.current;if(source)void webSourceRequest({kind:'close',scope,source}).catch(()=>{});};
  },[scope]);
  React.useEffect(()=>{
    if(!visible){setViewer(undefined);const source=openSource.current;openSource.current=undefined;if(source)void webSourceRequest({kind:'close',scope,source}).catch(()=>{});}
  },[scope,visible]);
  const source=sources.find(item=>item.id===selected);
  const persist=(next:WebSource[])=>{writeWebSources(scope,next);setSources(next);};
  const run=async(work:()=>Promise<void>)=>{
    if(busy)return;
    setBusy(true);setError('');setNotice('');
    try{await work();}catch(reason){if(mounted.current)setError(reason instanceof Error?reason.message:t({ id: "The website action failed.", message: "The website action failed." }));}
    finally{if(mounted.current)setBusy(false);}
  };
  const add=()=>{
    try{
      const normalized=websiteUrl(home.trim());
      if(!normalized||!name.trim()||name.trim().length>100)throw new Error(t({ id: "Enter a name and a public HTTPS website address.", message: "Enter a name and a public HTTPS website address." }));
      if(sources.length>=20)throw new Error(t({ id: "Website source limit reached.", message: "Website source limit reached." }));
      const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
      persist([...sources,{id,name:name.trim(),home:normalized,lastCapture:0,cards:[]}]);setSelected(id);setAdding(false);setName('');setHome('');setError('');
    }catch(reason){setError(reason instanceof Error?reason.message:t({ id: "Could not add this website.", message: "Could not add this website." }));}
  };
  const open=(item:WebSource,url:string,cardUrl?:string)=>{
    setError('');setNotice('');setViewerReady(false);setSelected(item.id);setViewer({source:item,url,cardUrl});
  };
  const measure=():WebSourceBounds|undefined=>{
    const box=browserRef.current?.getBoundingClientRect();
    if(!box||!innerWidth||!innerHeight||box.height<80||box.width<80)return;
    const x=Math.max(0,box.left/innerWidth),y=Math.max(0,box.top/innerHeight);
    return {x,y,width:Math.min(1-x,box.width/innerWidth),height:Math.min(1-y,box.height/innerHeight)};
  };
  const closeViewer=async()=>{
    const source=viewer?.source.id;
    if(source)await webSourceRequest({kind:'close',scope,source});
    if(openSource.current===source)openSource.current=undefined;
    setViewer(undefined);setViewerReady(false);
  };
  React.useLayoutEffect(()=>{
    if(!viewer||!visible||!dialogRef.current)return;
    const dialog=dialogRef.current,box=browserRef.current;
    if(!dialog.open)dialog.showModal();
    const bounds=measure();
    if(!bounds){setViewer(undefined);setError(t({ id: "The website viewer is too small to open.", message: "The website viewer is too small to open." }));return;}
    let alive=true,ready=false,frame=0;
    const source=viewer.source.id;
    const resize=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{
      const next=measure();if(alive&&ready&&next)void webSourceRequest({kind:'bounds',scope,source,bounds:next}).catch(()=>{});
    });};
    const observer=new ResizeObserver(resize);if(box)observer.observe(box);window.addEventListener('resize',resize);
    openSource.current=source;
    void webSourceRequest({kind:'open',scope,source,home:viewer.source.home,url:viewer.url,bounds}).then(()=>{
      if(!alive||!mounted.current||!active.current){void webSourceRequest({kind:'close',scope,source}).catch(()=>{});return;}
      ready=true;setViewerReady(true);resize();
      if(viewer.cardUrl){
        const next=readWebSources(scope).map(s=>s.id===source?{...s,cards:s.cards.map(card=>card.url===viewer.cardUrl?{...card,openedAt:Date.now()}:card)}:s);
        writeWebSources(scope,next);setSources(next);
      }
    }).catch(reason=>{if(alive){setError(reason instanceof Error?reason.message:t({ id: "Could not open website.", message: "Could not open website." }));setViewer(undefined);}});
    return()=>{
      alive=false;cancelAnimationFrame(frame);observer.disconnect();window.removeEventListener('resize',resize);
      if(dialog.open)dialog.close();
      if(openSource.current===source){openSource.current=undefined;void webSourceRequest({kind:'close',scope,source}).catch(()=>{});}
    };
  },[viewer,visible,scope]);
  const capture=async(item:WebSource)=>{
    const result=parseWebCapture(await webSourceRequest({kind:'capture',scope,source:item.id}),item.home);
    if(!mounted.current)return;
    if(!result.items.length)throw new Error(t({ id: "No recognizable cards on this page. Open the website’s saved titles page and retry; your existing shelf is unchanged.", message: "No recognizable cards on this page. Open the website’s saved titles page and retry; your existing shelf is unchanged." }));
    await closeViewer();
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
  return <section className="tsugi-web-sources" data-ui="web-sources">
    <header className="tsugi-web-sources-heading"><div>{showHeading&&<h1><Trans id="Web sources">Web sources</Trans></h1>}<p className="tsugi-watch-muted"><Trans id="Keep a shelf of the websites you already use. Sign in, read and watch on their own pages.">Keep a shelf of the websites you already use. Sign in, read and watch on their own pages.</Trans></p></div>
      <button className="tsugi-read-action tsugi-series-primary" disabled={busy||adding} onClick={()=>setAdding(true)}><FiPlus aria-hidden/><Trans id="Add website">Add website</Trans></button></header>
    {adding&&<form className="tsugi-web-source-form" onSubmit={event=>{event.preventDefault();add();}}>
      <label><Trans id="Website name">Website name</Trans><input maxLength={100} value={name} onChange={event=>setName(event.target.value)} required autoFocus/></label>
      <label><Trans id="Website address">Website address</Trans><input type="url" maxLength={2048} value={home} onChange={event=>setHome(event.target.value)} placeholder="https://" required/></label>
      <button className="tsugi-read-action tsugi-series-primary" type="submit"><Trans id="Add website">Add website</Trans></button>
      <button className="tsugi-read-action" type="button" onClick={()=>setAdding(false)}><Trans id="Cancel">Cancel</Trans></button>
    </form>}
    {error&&<p role="alert" className="tsugi-web-source-error">{error}</p>}
    {notice&&<p role="status" className="tsugi-watch-muted">{notice}</p>}
    {!sources.length&&!adding?<div className="tsugi-reading-empty"><FiGlobe aria-hidden/><h2><Trans id="Your web shelf is empty">Your web shelf is empty</Trans></h2><p><Trans id="Add a website you have access to. No websites or content are bundled.">Add a website you have access to. No websites or content are bundled.</Trans></p></div>:null}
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
    {viewer&&createPortal(<dialog ref={dialogRef} className="tsugi-web-source-viewer" aria-label={t({ id: "Website viewer", message: "Website viewer" })} onCancel={event=>{event.preventDefault();void run(closeViewer);}}>
      <header className="tsugi-web-source-viewer-header">
        <button type="button" className="tsugi-read-action" onClick={()=>void run(closeViewer)}><FiArrowLeft aria-hidden/><Trans id="Back to shelf">Back to shelf</Trans></button>
        <div><strong>{viewer.source.name}</strong><small>{new URL(viewer.source.home).hostname}</small></div>
        <div className="tsugi-web-source-actions">
          <button type="button" className="tsugi-read-action" disabled={!viewerReady||busy} title={t({ id: "Browser back", message: "Browser back" })} aria-label={t({ id: "Browser back", message: "Browser back" })} onClick={()=>void run(async()=>{await webSourceRequest({kind:'back',scope,source:viewer.source.id});})}><FiArrowLeft aria-hidden/></button>
          {!viewer.cardUrl&&<button type="button" className="tsugi-read-action tsugi-series-primary" disabled={!viewerReady||busy} onClick={()=>void run(()=>capture(viewer.source))}><FiBookOpen aria-hidden/><Trans id="Capture current page">Capture current page</Trans></button>}
        </div>
      </header>
      {error&&<p role="alert" className="tsugi-web-source-error">{error}</p>}
      <div ref={browserRef} className="tsugi-web-source-browser" data-ui="web-source-browser">{!viewerReady&&<p role="status"><Trans id="Opening website…">Opening website…</Trans></p>}</div>
    </dialog>,document.body)}
  </section>;
}
