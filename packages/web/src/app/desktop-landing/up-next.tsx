import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { moviesEntryArea, readStreamingDestination, useDesktopArea } from '@/lib/desktop-area';
import { currentServer } from '@/lib/jellyfin/servers';
import { ResumeProgress, useWatchResume } from './home-continue-watching';
import { bookResumeRows, mangaResumeRows, orderedResumeRows, resumeKey, type ResumeRow } from '@/lib/up-next';
import { listBooks } from '@/app/read/book-library';
import { loadLightNovels } from '@/app/read/light-novel-library';
import { readNovelSourceLinks } from '@/app/read/lnreader-links';
import { canFetchNovelURL, installedNovelSources } from '@/app/read/lnreader-actions';
import { supportsNovelSources } from '@/app/read/lnreader-native';
import { listNovelDownloads } from '@/app/read/novel-chapter-storage';
import { exactNovelResume, findNovelResumeRoute, novelResumeFingerprint } from '@/app/read/novel-resume';
import { readRequest } from '@/lib/hosts/shell/reading';
import { navigate, to } from '@/lib/paths';

type Status = 'idle' | 'loading' | 'ready' | 'error';
type Result = { status: Status; rows: ResumeRow[] };
const empty: Result = {status:'idle', rows:[]};
// Dismissal is intentionally separate from progress, and is not persisted.
const dismissed = new Set<string>();
function mediaLabel(row: ResumeRow) {
  if (row.target.kind === 'book') return row.format === 'pdf' ? t`PDF` : t`EPUB`;
  if (row.target.kind === 'manga') return t`Manga`;
  if (row.target.kind === 'novel') return t`Light Novel`;
  if (row.target.kind === 'watch') return t`Movies & TV`;
  return t`Music`;
}
export function UpNext({open, onClose}: {open:boolean; onClose:()=>void}) {
  const actions = useDesktopArea();
  const dialog = React.useRef<HTMLDialogElement>(null);
  const [books, setBooks] = React.useState<Result>(empty);
  const [manga, setManga] = React.useState<Result>(empty);
  const [novels, setNovels] = React.useState<Result>(empty);
  const [revision, setRevision] = React.useState(0);
  const [hidden, setHidden] = React.useState(() => new Set(dismissed));
  const destination = readStreamingDestination();
  const watchPreferred = moviesEntryArea(!!currentServer(), !!actions?.openWatchPane, destination)==='watch';
  const {confirmed:watchProfile,row:watchRow} = useWatchResume(undefined,open && watchPreferred,revision);
  const canBooks = !!actions?.openBooks;
  const canNovels = !!actions?.openLightNovels && supportsNovelSources();
  const canManga = !!actions?.readerReady && !!actions.openManga;
  React.useEffect(() => {
    const node = dialog.current;
    if (open && node && !node.open) node.showModal();
    else if (!open && node?.open) node.close();
    return () => { if (node?.open) node.close(); };
  }, [open]);
  React.useEffect(() => {
    if (!open) return;
    let current = true;
    setBooks(canBooks ? {status:'loading',rows:[]} : empty);
    setManga(canManga ? {status:'loading',rows:[]} : empty);
    setNovels(canNovels ? {status:'loading',rows:[]} : empty);
    if (canBooks) void listBooks().then(value => {
      if (current) setBooks({status:'ready',rows:bookResumeRows(value)});
    }).catch(() => { if (current) setBooks({status:'error',rows:[]}); });
    if (canManga) void readRequest<unknown>({kind:'history'}).then(value => {
      if (current) setManga({status:'ready',rows:mangaResumeRows(value)});
    }).catch(() => { if (current) setManga({status:'error',rows:[]}); });
    if (canNovels) void (async()=>{
      const entries=loadLightNovels(localStorage).entries;
      const links=readNovelSourceLinks();
      const [sourceResult,downloadResult]=await Promise.allSettled([installedNovelSources(),listNovelDownloads()]);
      const sources=sourceResult.status==='fulfilled'?sourceResult.value:[];
      const copies=downloadResult.status==='fulfilled'?downloadResult.value:[];
      const rows=entries.flatMap((entry):ResumeRow[]=>{
        const link=links.get(entry.id);
        if(!link||!exactNovelResume(entry,link))return [];
        const {source,offline}=findNovelResumeRoute(link,sources,copies,canFetchNovelURL);
        return [{target:{kind:'novel',id:entry.id,fingerprint:novelResumeFingerprint(link),offline:!!offline},title:entry.title,
          subtitle:link.chapterName??'',at:0,available:!!(source||offline)}];
      });
      if(current)setNovels({status:'ready',rows});
    })().catch(()=>{if(current)setNovels({status:'error',rows:[]});});
    return () => { current = false; };
  }, [open, revision, canBooks, canManga, canNovels]);
  const rows = orderedResumeRows([...books.rows,...manga.rows,...novels.rows,...(actions?.musicResumeRows ?? [])].filter(row=>!hidden.has(resumeKey(row.target))));
  function hide(row: ResumeRow) {
    const key = resumeKey(row.target);
    if (dismissed.size >= 100) dismissed.delete(dismissed.values().next().value!);
    dismissed.add(key);
    setHidden(new Set(dismissed));
  }
  function resetHidden() { dismissed.clear(); setHidden(new Set()); }
  return <dialog ref={dialog} className="tsugi-global-settings tsugi-up-next" data-ui="tsugi-up-next" aria-labelledby="tsugi-up-next-title"
    onCancel={event=>{event.preventDefault();onClose();}}>
    <header className="flex items-start justify-between gap-4">
      <div><h2 id="tsugi-up-next-title"><Trans>Up next</Trans></h2><p><Trans>Pick up where you left off.</Trans></p></div>
      <button type="button" className="tsugi-read-action" onClick={onClose}><Trans>Close</Trans></button>
    </header>
    <div className="tsugi-up-next-tools">
      <button type="button" className="tsugi-read-action" onClick={()=>setRevision(value=>value+1)}><Trans>Refresh</Trans></button>
      {hidden.size>0 && <button type="button" className="tsugi-read-action" onClick={resetHidden}><Trans>Show hidden</Trans></button>}
      {!!actions?.openManga && !canManga && <button type="button" className="tsugi-read-action" onClick={()=>{onClose();actions.openManga?.();}}><Trans>Set up Manga to continue reading</Trans></button>}
    </div>
    {(books.status==='loading'||manga.status==='loading'||novels.status==='loading') && <p role="status"><Trans>Checking your libraries…</Trans></p>}
    {books.status==='error' && <p role="status"><Trans>Books could not be loaded. Refresh to try again.</Trans></p>}
    {manga.status==='error' && <p role="status"><Trans>Manga history could not be loaded. Refresh to try again.</Trans></p>}
    {novels.status==='error' && <p role="status"><Trans>Light Novel shortcuts could not be loaded. Refresh to try again.</Trans></p>}

    <div className="tsugi-up-next-list">
      {rows.map(row=>{ const { title, page } = row; return <article key={resumeKey(row.target)} className="tsugi-up-next-row">
        <div className="min-w-0">
          <small className="tsugi-up-next-type">{mediaLabel(row)}{row.current && <> · <Trans>Current player</Trans></>}</small>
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
      {!rows.length && books.status!=='loading' && manga.status!=='loading' && novels.status!=='loading' && <p className="tsugi-up-next-empty"><Trans>Start reading or listening to see your recent items here.</Trans></p>}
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
