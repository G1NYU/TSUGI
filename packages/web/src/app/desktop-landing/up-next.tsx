import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { useDesktopArea } from '@/lib/desktop-area';
import { ResumeProgress } from './home-continue-watching';
import { resumeKey } from '@/lib/up-next';
import { resumeMediaLabel, type useHomeResumeLibrary } from './home-resume-library';
import { navigate, to } from '@/lib/paths';

export function UpNext({open,onClose,library}: {open:boolean;onClose:()=>void;library:ReturnType<typeof useHomeResumeLibrary>}) {
  const actions=useDesktopArea();
  const dialog=React.useRef<HTMLDialogElement>(null);
  const {rows,watchRow,watchProfile,canManga,hiddenCount,refresh,hide,resetHidden,booksStatus,mangaStatus,novelsStatus}=library;
  React.useEffect(() => {
    const node=dialog.current;
    if(open&&node&&!node.open)node.showModal();
    else if(!open&&node?.open)node.close();
    return()=>{if(node?.open)node.close();};
  },[open]);
  return <dialog ref={dialog} className="tsugi-global-settings tsugi-up-next" data-ui="tsugi-up-next" aria-labelledby="tsugi-up-next-title"
    onCancel={event=>{event.preventDefault();onClose();}}>
    <header className="flex items-start justify-between gap-4">
      <div><h2 id="tsugi-up-next-title"><Trans>Up next</Trans></h2><p><Trans>Pick up where you left off.</Trans></p></div>
      <button type="button" className="tsugi-read-action" onClick={onClose}><Trans>Close</Trans></button>
    </header>
    <div className="tsugi-up-next-tools">
      <button type="button" className="tsugi-read-action" onClick={refresh}><Trans>Refresh</Trans></button>
      {hiddenCount>0 && <button type="button" className="tsugi-read-action" onClick={resetHidden}><Trans>Show hidden</Trans></button>}
      {!!actions?.openManga && !canManga && <button type="button" className="tsugi-read-action" onClick={()=>{onClose();actions.openManga?.();}}><Trans>Set up Manga to continue reading</Trans></button>}
    </div>
    {(booksStatus==='loading'||mangaStatus==='loading'||novelsStatus==='loading') && <p role="status"><Trans>Checking your libraries…</Trans></p>}
    {booksStatus==='error' && <p role="status"><Trans>Books could not be loaded. Refresh to try again.</Trans></p>}
    {mangaStatus==='error' && <p role="status"><Trans>Manga history could not be loaded. Refresh to try again.</Trans></p>}
    {novelsStatus==='error' && <p role="status"><Trans>Light Novel shortcuts could not be loaded. Refresh to try again.</Trans></p>}

    <div className="tsugi-up-next-list">
      {rows.map(row=>{ const { title, page } = row; return <article key={resumeKey(row.target)} className="tsugi-up-next-row">
        <div className="min-w-0">
          <small className="tsugi-up-next-type">{resumeMediaLabel(row)}{row.current && <> · <Trans>Current player</Trans></>}</small>
          <h3>{row.title}</h3>
          {row.subtitle && <p>{row.subtitle}</p>}
          {row.page!==undefined && <p><Trans>Page {page}</Trans></p>}
          {row.at>0 && <p><time dateTime={new Date(row.at).toISOString()}>{new Date(row.at).toLocaleDateString()}</time></p>}
          {row.progress!==undefined && <progress max={1} value={row.progress} aria-label={t`Saved progress`}/>}
          {!row.available && <p><Trans>Original source disconnected</Trans></p>}
        </div>
        <div className="tsugi-up-next-actions">
          <button type="button" className="tsugi-read-action" disabled={!row.available && row.target.kind!=='novel'} onClick={()=>{onClose();actions?.openResume?.(row.target);}}>
            {row.target.kind==='music' ? row.current ? <Trans>Open player</Trans> : <Trans>Play again</Trans> : row.target.kind==='novel'&&row.target.offline ? <Trans>Read offline</Trans> : row.target.kind==='novel'&&!row.available ? <Trans>Reconnect source</Trans> : <Trans>Resume</Trans>}
          </button>
          <button type="button" className="tsugi-read-action" aria-label={t`Hide ${title}`} onClick={()=>hide(row)}><Trans>Hide</Trans></button>
        </div>
      </article>; })}
      {!rows.length && booksStatus!=='loading' && mangaStatus!=='loading' && novelsStatus!=='loading' && <p className="tsugi-up-next-empty"><Trans>Start reading or listening to see your recent items here.</Trans></p>}
      <article className="tsugi-up-next-row">
        <div className="min-w-0"><small className="tsugi-up-next-type"><Trans>Movies & TV</Trans></small>
          {watchRow?<><h3>{watchRow.progress.title}</h3><ResumeProgress row={watchRow}/></>:<><h3><Trans>Streaming workspace</Trans></h3><p><Trans>Open your last used streaming workspace to find your watch history.</Trans></p></>}
        </div>
        <div className="tsugi-up-next-actions"><button type="button" className="tsugi-read-action" onClick={()=>{
          onClose();
          if(watchRow&&watchProfile!==undefined&&actions?.openResume){
            const {mediaType,itemId,videoId}=watchRow.progress;
            actions.openResume({kind:'watch',profileId:watchProfile,mediaType,itemId,videoId});
          }
          else if(actions?.openMovies)actions.openMovies();
          else {actions?.openVideo();navigate(to.home);}
        }}>{watchRow?<Trans>Continue watching</Trans>:<Trans>Open Movies & TV</Trans>}</button></div>
      </article>
    </div>
    <p className="tsugi-up-next-note"><Trans>Progress stays in your libraries. Hiding a shortcut never deletes history or downloads.</Trans></p>
  </dialog>;
}
