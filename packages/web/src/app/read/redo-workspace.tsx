import {beginRedoHealthAttempt,forgetRedoHealth,noteRedoReadFailure,noteRedoCatalogue} from './redo-local-health';
import { nativeRedoStatus, nativeRedoStatuses } from './redo-source-availability';
import { REDO_HEALTH_CHANGED } from './redo-local-health';
import { DetailBackButton } from '@/components/detail-back-button';
import { ExtensionHealthBadge } from '@/components/shell/source-health';
import { readerLanguageMatches } from './source-metadata';
import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { CompactSearch } from '@/components/shell/search-controls';
import { BrushBookmark as FiBookmark, BrushBook as FiBookOpen, BrushCheck as FiCheck, BrushRight as FiChevronRight, BrushGrid as FiGrid } from '@/components/tsugi-icons';
import { BrushHeading } from '@/components/brush-heading';
import { MangaChapterJump, MangaReadingPosition } from './manga-chapter-jump';
import { magneticAction } from '@/components/interaction-motion';
import { SeriesSynopsis, SeriesReadingProgress, SeriesRatings, SeriesMetadataExtras, seriesProviderName, seriesStatus, seriesCountry, seriesFormat } from './reader-series-metadata-ui';
import { useReaderSeriesMetadata } from './use-reader-series-metadata';
import { SeriesBackdrop } from './series-backdrop';
import { BrushBook, BrushRight, TsugiIcon } from '@/components/tsugi-icons';
import { readEngineRequest, readEngineCover, peekEngineCover, readEnginePage, type ReadAction } from '@/lib/hosts/shell/reading';
import type { EngineCatalogue, EngineChapter, EngineDetails, EngineOpenChapter, EngineProgress,
  EngineReadRequest, EngineSaved, EngineSource, EngineSourceInventory, ReaderEngineCapabilities, ReaderIdentity, RedoRepositorySnapshot } from '@/lib/hosts/shell/reader-engines';
import { ChapterReader, type ChapterTransport } from './chapter-reader';
import { chapterGroups, cleanSynopsis, neighboringChapter, readerResumeChapter, readerResumeChoiceGroup, type ReadingChapter } from './reader-utils';
import { SourceIcon } from './source-icon';
import { ReaderRepositoryOrigin } from './repository-origin';

type Mode = 'popular' | 'latest' | 'search';
type View = 'repositories' | 'catalogue' | 'library' | 'history' | 'details';
type Send = <T>(action: ReadAction) => Promise<T>;
type SavedRow = EngineSaved['items'][number];
type Catalogue = { result: EngineCatalogue; mode: Mode; query: string; page: number };
const ENGINE = 'kotatsu-redo';
const SOURCE_PAGE = 40;

function sameIdentity<K extends 'source' | 'manga' | 'chapter'>(left: ReaderIdentity<K>, right: ReaderIdentity<K>) {
  return left.kind === right.kind && left.engine === right.engine && left.id === right.id;
}
function checkedProgress(value: EngineProgress, count: number) {
  return !!value && Number.isSafeInteger(value.index) && value.index >= 0 && value.index < count &&
    value.pageCount === count && typeof value.finished === 'boolean';
}
function belongsToManga(chapter: ReaderIdentity<'chapter'> | null | undefined, manga: ReaderIdentity<'manga'>) {
  if (chapter?.engine !== ENGINE || chapter.kind !== 'chapter' || typeof chapter.id !== 'string' ||
      !chapter.id.startsWith(manga.id + ':')) return false;
  const suffix = chapter.id.slice(manga.id.length + 1);
  if (!/^(?:0|-?[1-9]\d{0,18})$/.test(suffix)) return false;
  const id = BigInt(suffix);
  return id >= -9223372036854775808n && id <= 9223372036854775807n;
}
function invalid() {
  return new Error(t({ id: 'Could not verify the Reader engine response.', message: 'Could not verify the Reader engine response.' }));
}
async function closeChapter(open: EngineOpenChapter) {
  const result = await readEngineRequest<{ closed: boolean }>({ kind: 'close-chapter', chapter: open.identity, session: open.session });
  if (typeof result?.closed !== 'boolean') throw invalid();
  return result.closed;
}
async function readerIdentityKey(identity: ReaderIdentity<'manga' | 'chapter'>) {
  try {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([identity.kind==='manga' ? 'tsugi-reader-engine' : 'tsugi-source-chapter-v1', identity.engine, identity.id])));
    return Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join('');
  } catch { return undefined; }
}

export function useRedoWorkspace({ probe, active, inventoryActive, visible, busy, releaseChapter, request }: {
  probe: boolean; active: boolean; inventoryActive: boolean; visible: boolean; busy: boolean; releaseChapter: boolean; request: Send;
}) {
  const [capability, setCapability] = React.useState<ReaderEngineCapabilities | null | undefined>();
  const [inventory, setInventory] = React.useState<EngineSourceInventory | null>(null);
  const [health,setHealth]=React.useState(0);
  React.useEffect(()=>{const changed=()=>setHealth(n=>n+1);window.addEventListener(REDO_HEALTH_CHANGED,changed);return()=>window.removeEventListener(REDO_HEALTH_CHANGED,changed);},[]);
  const sourceStatuses=React.useMemo(()=>nativeRedoStatuses(inventory),[inventory,health]);
  const [repositories, setRepositories] = React.useState<RedoRepositorySnapshot | null>(null);
  const [view, setView] = React.useState<View>('repositories');
  const [source, setSource] = React.useState<EngineSource | null>(null);
  const [sourceRepository, setSourceRepository] = React.useState<string | null>(null);
  const [catalogue, setCatalogue] = React.useState<Catalogue | null>(null);
  const [catalogueRetry, setCatalogueRetry] = React.useState<{ source: EngineSource; mode: Mode; query: string; next: boolean } | null>(null);
  const [chapterRetry, setChapterRetry] = React.useState<EngineChapter | null>(null);
  const [detailRetry, setDetailRetry] = React.useState<{ manga: ReaderIdentity<'manga'>; previous?: SavedRow } | null>(null);

  const [saved, setSaved] = React.useState<EngineSaved | null>(null);
  const [details, setDetails] = React.useState<EngineDetails | null>(null);
  const [open, setOpen] = React.useState<EngineOpenChapter | null>(null);
  const [lastOpened, setLastOpened] = React.useState<string>();
  const [progress, setProgress] = React.useState<Record<string, EngineProgress>>({});
  const [readerKey, setReaderKey] = React.useState<string>();
  const [chapterCommentId, setChapterCommentId] = React.useState<string>();
  const [healthAttempt,setHealthAttempt]=React.useState<ReturnType<typeof beginRedoHealthAttempt>>();
  const [error, setError] = React.useState('');
  const [working, setWorking] = React.useState(false);
  const returnView = React.useRef<View>('catalogue');
  const alive = React.useRef(false), scope = React.useRef(active), revision = React.useRef(0);
  const attempted = React.useRef(false), flight = React.useRef(false);
  React.useLayoutEffect(() => {
    alive.current = true;
    return () => { alive.current = false; revision.current++; };
  }, []);
  React.useLayoutEffect(() => {
    scope.current = active;
    if (!active) {
      revision.current++;
      attempted.current = false;
      setOpen(null); setDetails(null); setSource(null); setSourceRepository(null); setCatalogue(null); setCatalogueRetry(null); setChapterRetry(null); setDetailRetry(null); setSaved(null); setRepositories(null);
      setView('repositories'); setProgress({}); setLastOpened(undefined); setError('');
    }
  }, [active]);
  React.useLayoutEffect(() => {
    if (releaseChapter) { revision.current++; setOpen(null); }
  }, [releaseChapter]);
  React.useEffect(() => {
    if (!probe || capability !== undefined) return;
    let current = true;
    void readEngineRequest<ReaderEngineCapabilities[]>({ kind: 'capabilities' }).then(rows => {
      if (current) setCapability(Array.isArray(rows) ? rows.find(row => row.engine === ENGINE && row.inventory === true) ?? null : null);
    }).catch(() => { if (current) setCapability(null); });
    return () => { current = false; };
  }, [probe, capability]);

  const send = <T,>(action: EngineReadRequest) => request<T>({ kind: 'engine-read', request: action });
  async function run(operation: (current: () => boolean) => Promise<void>) {
    if (flight.current || busy || !scope.current || !visible) return false;
    flight.current = true; setWorking(true); setError(''); setChapterRetry(null); setDetailRetry(null); setCatalogueRetry(null);
    const stamp = revision.current;
    const current = () => alive.current && scope.current && stamp === revision.current;
    try { await operation(current); return current(); }
    catch (reason) { if (current()) setError(reason instanceof Error ? reason.message : String(reason)); return false; }
    finally { flight.current = false; if (alive.current) setWorking(false); }
  }
  function loadSources() {
    return run(async current => {
      const result = await send<EngineSourceInventory>({ kind: 'source-inventory', engine: ENGINE });
      if (!current()) return;
      if (result?.engine !== ENGINE || result.complete !== true || !Array.isArray(result.nodes) ||
          result.totalCount !== result.nodes.length || result.nodes.length > 10_000 ||
          result.nodes.some(row => row.identity?.engine !== ENGINE || row.identity.kind !== 'source' ||
            typeof row.identity.id !== 'string' || typeof row.name !== 'string' || typeof row.lang !== 'string') ||
          new Set(result.nodes.map(row => row.identity.id)).size !== result.nodes.length) throw invalid();
      setInventory(result);
    });
  }
  React.useEffect(() => {
    if (!inventoryActive || !visible || !capability?.inventory || inventory || attempted.current || busy || working || flight.current) return;
    attempted.current = true; void loadSources();
  }, [inventoryActive, visible, capability, inventory, busy, working]);

  function repositoryAction(kind: 'repositories' | 'add-repository' | 'refresh-repository' | 'remove-repository' | 'repository-sources', url?: string) {
    return run(async current => {
      setView('repositories'); setDetails(null);
      const result = await send<RedoRepositorySnapshot>(kind === 'repositories'
        ? { kind, engine: ENGINE } : { kind, engine: ENGINE, url: url ?? '' });
      if (!current()) return;
      const validSummary = (row: RedoRepositorySnapshot['repositories'][number]) =>
        typeof row?.url === 'string' && Number.isSafeInteger(row.siteCount) && row.siteCount > 0 && row.siteCount <= 10_000 &&
        Number.isSafeInteger(row.languageCount) && row.languageCount > 0 && row.languageCount <= row.siteCount &&
        Number.isSafeInteger(row.matchedCount) && row.matchedCount >= 0 && row.matchedCount <= row.siteCount;
      if (!result || !Array.isArray(result.repositories) || result.repositories.length > 8 ||
          !result.repositories.every(validSummary) ||
          new Set(result.repositories.map(row => row.url)).size !== result.repositories.length ||
          (result.selected !== null && (!validSummary(result.selected?.summary) ||
            !result.repositories.some(row => row.url === result.selected!.summary.url) ||
            !Array.isArray(result.selected.entries) || result.selected.entries.length !== result.selected.summary.siteCount ||
            result.selected.entries.some(row => typeof row?.name !== 'string' || typeof row.lang !== 'string' ||
              typeof row.contentType !== 'string' || typeof row.upstreamBroken !== 'boolean' ||
              (row.parserId !== null && typeof row.parserId !== 'string'))))) throw invalid();
      setRepositories(result);
    });
  }
  function showCatalogueOrigin() {
    if (flight.current) return;
    revision.current++; setOpen(null); setDetails(null); setError(''); setView('repositories'); setCatalogueRetry(null); setChapterRetry(null); setDetailRetry(null);
  }
  function reviewed(item: EngineSource) {
    return capability?.browse === true && !item.upstreamBroken && item.pageSupport!=='viewer-required' && sourceStatuses.get(item.identity.id)!=='unavailable' &&
      (item.desktopReadable ?? capability.reviewedSources?.includes(item.identity.id)) === true;
  }
  function browse(item: EngineSource, mode: Mode, query = '', next = false, repository?: string | null) {
    if (!reviewed(item) || (mode === 'latest' && item.supportsLatest === false) ||
      (mode === 'search' && item.supportsSearch === false)) return Promise.resolve();
    const term = mode === 'search' ? query.trim() : '';
    if (mode === 'search' && !term) return Promise.resolve();
    const page = next ? catalogue?.result.nextPage : 1;
    if (!page || (next && (!catalogue || catalogue.mode !== mode || catalogue.query !== term ||
      !sameIdentity(catalogue.result.source, item.identity)))) return Promise.resolve();
    return run(async current => {
      setSource(item); if(repository!==undefined)setSourceRepository(repository); setView('catalogue');
      if (!catalogue || !sameIdentity(catalogue.result.source, item.identity)) setCatalogue(null);
      setCatalogueRetry({ source: item, mode, query: term, next });
      let result:EngineCatalogue;
      try{result=await send<EngineCatalogue>({ kind: 'catalogue', source: item.identity, page, mode, ...(term ? { query: term } : {}) });}catch(e){if(current()&&!(e instanceof DOMException&&e.name==='AbortError'))forgetRedoHealth(inventory,item.identity.id);throw e;}
      if (!current()) return;
      if (result?.engine !== ENGINE || !result.source || !sameIdentity(result.source, item.identity) ||
          !Array.isArray(result.items) || result.items.some(row => row.identity?.engine !== ENGINE || row.identity.kind !== 'manga') ||
          (result.nextPage !== null && result.nextPage !== page + 1)) throw invalid();
      noteRedoCatalogue(inventory,item.identity.id,result.items);
      const items = next && catalogue ? [...catalogue.result.items, ...result.items] : result.items;
      setCatalogue({ mode, query: term, page, result: { ...result, items: [...new Map(items.map(row => [row.identity.id, row])).values()] } });
      setCatalogueRetry(null);
    });
  }
  function showSaved(kind: 'library' | 'history') {
    return run(async current => {
      if (view !== kind) setSaved(null);
      setView(kind); setDetails(null);
      const result = await send<EngineSaved>({ kind, engine: ENGINE });
      if (!current()) return;
      if (result?.engine !== ENGINE || !Array.isArray(result.items) ||
          result.items.some(row => row.identity?.engine !== ENGINE || row.identity.kind !== 'manga')) throw invalid();
      setSaved(result);
    });
  }
  function showDetails(manga: ReaderIdentity<'manga'>, previous?: SavedRow) {
    return run(async current => {
      setDetailRetry({ manga, previous });
      let result:EngineDetails;
      try{result=await send<EngineDetails>({ kind: 'manga', manga });}catch(e){if(current()&&!(e instanceof DOMException&&e.name==='AbortError'))forgetRedoHealth(inventory,manga.id.split(':')[0]);throw e;}
      if (!current()) return;
      if (!result?.title?.identity || !sameIdentity(result.title.identity, manga) || !Array.isArray(result.chapters) ||
          result.chapters.length > 10_000 || result.chapters.some(chapter => !belongsToManga(chapter?.identity,manga)) ||
          typeof result.saved !== 'boolean' || (result.lastChapter !== null && !belongsToManga(result.lastChapter,manga)) ||
          !result.chapterProgress || typeof result.chapterProgress !== 'object' || Array.isArray(result.chapterProgress)) throw invalid();
      const ids = new Set(result.chapters.map(chapter => chapter.identity.id));
      const entries = Object.entries(result.chapterProgress);
      if (ids.size !== result.chapters.length || entries.length > ids.size || entries.some(([id,progress]) =>
          !ids.has(id) || !progress || !Number.isSafeInteger(progress.pageCount) || progress.pageCount < 1 ||
          progress.pageCount > 2000 || !checkedProgress(progress,progress.pageCount))) throw invalid();
      returnView.current = view;
      setLastOpened(result.lastChapter?.id);
      setProgress(Object.fromEntries(entries));
      setDetails(result); setDetailRetry(null); setView('details');
    });
  }
  function back() {
    if (flight.current) return;
    const target = returnView.current;
    setDetails(null); setError('');
    if (target === 'library' || target === 'history') void showSaved(target);
    else setView(target === 'catalogue' && source ? 'catalogue' : 'repositories');
  }
  function toggleLibrary() {
    if (!details || (!details.saved&&nativeRedoStatus(inventory,details.title.identity.id.split(':')[0])==='unavailable')) return Promise.resolve();
    const manga = details.title.identity, inLibrary = !details.saved;
    return run(async current => {
      const result = await send<{ identity: ReaderIdentity<'manga'>; inLibrary: boolean }>({ kind: 'set-library', manga, inLibrary });
      if (!current()) return;
      if (!result?.identity || !sameIdentity(result.identity, manga) || result.inLibrary !== inLibrary) throw invalid();
      setDetails(previous => previous && sameIdentity(previous.title.identity, manga) ? { ...previous, saved: inLibrary } : previous);
    });
  }
  function openChapter(chapter: EngineChapter) {
    if (!details || releaseChapter || nativeRedoStatus(inventory,details.title.identity.id.split(':')[0])==='unavailable' || !details.chapters.some(row => sameIdentity(row.identity, chapter.identity))) return Promise.resolve();
    const manga = details.title.identity;
    return run(async current => {
      // The shared reader saves and closes before a chapter switch. On an
      // unsuccessful next open, return to the confirmed detail list.
      setOpen(null); setChapterRetry(chapter);
      const [key, commentId] = await Promise.all([readerIdentityKey(manga),readerIdentityKey(chapter.identity)]);
      if (!current()) return;
      setHealthAttempt(undefined);
      let result:EngineOpenChapter;
      try{result=await send<EngineOpenChapter>({kind:'chapter',chapter:chapter.identity});}catch(e){if(current()&&!(e instanceof DOMException&&e.name==='AbortError'))noteRedoReadFailure(inventory,manga.id.split(':')[0],e);throw e;}
      const validSession = !!result?.identity && sameIdentity(result.identity, chapter.identity) && /^redo-[0-9a-f]{32}$/.test(result.session);
      if (!validSession || !Number.isSafeInteger(result.pageCount) ||
          result.pageCount < 1 || result.pageCount > 2000 || !checkedProgress(result.resume, result.pageCount)) {
        if (validSession) await closeChapter(result).catch(() => {});
        if(current())forgetRedoHealth(inventory,manga.id.split(':')[0]);
        throw invalid();
      }
      if (!current()) { await closeChapter(result).catch(() => {}); return; }
      const sessionDigest=await readerIdentityKey({kind:'chapter',engine:ENGINE,id:result.session});
      if (!current()) { await closeChapter(result).catch(() => {}); return; }
      setHealthAttempt(beginRedoHealthAttempt(inventory,manga,commentId,sessionDigest,result.pageCount,result.resume.index));
      setReaderKey(key);
      setChapterCommentId(commentId);
      setLastOpened(chapter.identity.id);
      setProgress(previous => ({ ...previous, [chapter.identity.id]: result.resume }));
      setOpen(result); setChapterRetry(null);
    });
  }
  function savedProgress(index: number, finished: boolean) {
    if (!open) return;
    setProgress(previous => ({ ...previous, [open.identity.id]: { index, pageCount: open.pageCount, finished: finished || !!previous[open.identity.id]?.finished } }));
  }
  return { capability, inventory, sourceStatuses, view, source, sourceRepository, catalogue, saved, details, open, progress, lastOpened, readerKey, chapterCommentId, healthAttempt,error,
    busy: busy || working, reviewed, loadSources, browse, showSaved, showDetails, back, toggleLibrary, openChapter,
    repositories, repositoryAction, showCatalogueOrigin, catalogueRetry, chapterRetry, detailRetry,
    savedProgress, closeReader: () => setOpen(null) };
}
type Workspace = ReturnType<typeof useRedoWorkspace>;

function languageLabel(code: string) {
  if (!code) return t({ id: 'Unknown language', message: 'Unknown language' });
  if (code === 'all') return t({ id: 'Multilingual', message: 'Multilingual' });
  try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) || code; }
  catch { return code; }
}
function LanguageBadge({ code }: { code: string }) {
  return <span className="tsugi-search-language shrink-0" title={languageLabel(code)} data-source-language={code}>{code ? code.toUpperCase() : '?'}</span>;
}
function sourcePageSupport(source?: EngineSource | null) {
  if (source?.pageSupport === 'viewer-required') return t({id:'Native reading unavailable',message:'Native reading unavailable'});
  if (source?.pageSupport === 'conditional-images') return t({id:'Some chapter images may not be supported',message:'Some chapter images may not be supported'});
}
export function EngineCover({ identity, title, visible, hero, author, cacheScope }: { hero?: boolean; author?: string; cacheScope?: string; identity: ReaderIdentity<'manga'>; title: string; visible: boolean }) {
  const box = React.useRef<HTMLDivElement>(null);
  const [url, setUrl] = React.useState('');
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    setUrl(''); setFailed(false);
    const node = box.current;
    // Feed cards may reuse only the exact bound-source cache while that worker
    // is inactive. No observer or native request is created for stale rows.
    const cached = cacheScope && peekEngineCover(identity,cacheScope);
    if(cached){const image=URL.createObjectURL(cached);setUrl(image);return ()=>URL.revokeObjectURL(image);}
    if (!visible || !node) return;
    const controller = new AbortController();
    let objectUrl = '';
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void readEngineCover(identity, controller.signal,cacheScope).then(image => {
        if (controller.signal.aborted) { URL.revokeObjectURL(image); return; }
        objectUrl = image; setUrl(image);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    }, { rootMargin: '160px' });
    observer.observe(node);
    return () => { controller.abort(); observer.disconnect(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [identity.engine, identity.id, visible, cacheScope]);
  return <>
    {hero && <SeriesBackdrop identity={{title,author}} active={visible} cover={url && !failed ? {url,provider:'source',kind:'cover'} : failed ? null : undefined}/>}
    <div ref={box} className="tsugi-manga-cover">{url && !failed
    ? <img src={url} alt="" decoding="async" data-cover-origin="source" onError={() => setFailed(true)}/>
    : <span className="yomi-cover-fallback" role={hero ? "img" : undefined} aria-label={hero ? title : undefined} aria-hidden={hero ? undefined : true}><BrushBook aria-hidden/><span aria-hidden="true">{title}</span></span>}</div>
  </>;
}
function chapterName(chapter: EngineChapter, index: number) {
  if (chapter.title) return chapter.title;
  const number = chapter.number ?? index + 1;
  return t({ id: 'Chapter {number}', message: `Chapter ${number}` });
}

export function RedoRepositoryPane({ workspace: w, manage = false, onManage, onBrowse, onAdd, isAdded, enabledLanguages = [] }: { workspace: Workspace; manage?: boolean; onManage?: () => void; onBrowse?: (source:EngineSource,repository:string)=>void; onAdd?: (source:EngineSource)=>void; isAdded?: (source:EngineSource)=>boolean; enabledLanguages?: readonly string[] }) {
  // Managed directories are persisted by the native engine, not seeded from the
  // bundled parser inventory. A removed directory stays removed on re-entry.
  const attempted = React.useRef(false);
  React.useEffect(() => {
    if (!w.busy && !w.repositories && (manage || w.inventory) && !attempted.current) {
      attempted.current = true;
      void w.repositoryAction('repositories');
    }
  }, [w.busy, w.repositories, w.inventory, manage, w.repositoryAction]);
  const [url,setUrl] = React.useState('');
  const [filter,setFilter] = React.useState('');
  const [language,setLanguage] = React.useState('*');
  const [page,setPage] = React.useState(0);
  const [matchedOnly,setMatchedOnly] = React.useState(false);
  const [hideWarnings,setHideWarnings] = React.useState(false);
  const selected = w.repositories?.selected;
  React.useEffect(() => { setFilter(''); setLanguage('*'); setPage(0); }, [selected?.summary.url]);
  const rows = (selected?.entries ?? []).filter(row => readerLanguageMatches(row.lang, enabledLanguages));
  const languages = [...new Set(rows.map(row=>row.lang))].sort((a,b)=>languageLabel(a).localeCompare(languageLabel(b)));
  const term=filter.trim().toLocaleLowerCase();
  const sourceIndex = new Map(w.inventory?.nodes.map(row => [row.identity.id, row]));
  const actualSource = (id: string | null) => id ? sourceIndex.get(id) : undefined;
  const available = (row: typeof rows[number]) => {
    const source=actualSource(row.parserId);
    return !row.upstreamBroken && !!source && w.reviewed(source);
  };
  const effectiveLanguage = languages.includes(language) ? language : '*';
  const matches=rows.filter(row=>(!matchedOnly||available(row))&&(!hideWarnings||!row.upstreamBroken)&&(effectiveLanguage==='*'||row.lang===effectiveLanguage)&&
    (!term||[row.name,row.lang,languageLabel(row.lang)].join(' ').toLocaleLowerCase().includes(term)))
    .sort((a,b)=>Number(available(b))-Number(available(a))||a.name.localeCompare(b.name));
  const pages=Math.max(1,Math.ceil(matches.length/SOURCE_PAGE)), currentPage=Math.min(page,pages-1);
  return <section data-ui="redo-repositories">
    {manage && <>
    {w.error && <p role="alert" className="tsugi-read-error">{w.error}</p>}
    <form className="yomi-repository-form" onSubmit={event=>{event.preventDefault(); if(url.trim()) void w.repositoryAction('add-repository',url.trim()).then(ok=>{if(ok)setUrl('');});}}>

      <label className="yomi-repository-field">
        <span><Trans id="Kotatsu repository URL">Kotatsu repository URL</Trans></span>
        <input type="url" className="tsugi-read-input" required maxLength={2048} value={url}
          onChange={event=>setUrl(event.target.value)} placeholder="https://example.org/kotatsu.json"/>
      </label>
      <button type="submit" className="tsugi-read-action" disabled={w.busy||!url.trim()}><Trans id="Add repository">Add repository</Trans></button>
    </form>
    </>}
    {w.error && !w.repositories && (manage || w.inventory) && <button type="button" className="tsugi-read-action" disabled={w.busy} onClick={()=>void w.repositoryAction('repositories')}><Trans id="Retry">Retry</Trans></button>}
    <div className="mb-5">
      {(w.repositories?.repositories??[]).map(repo=><div key={repo.url} className="yomi-redo-repository-row">
        {manage ? <div className="yomi-repository-identity">
          <strong>{repo.url}</strong>
          <span><Trans id="Matched parsers">Matched parsers</Trans> <span data-count-badge="compact">{repo.matchedCount} / {repo.siteCount}</span></span>
        </div> : <button type="button" className="tsugi-read-row text-left" aria-pressed={selected?.summary.url===repo.url} disabled={w.busy} onClick={()=>void w.repositoryAction('repository-sources',repo.url)}>
          <span className="yomi-repository-identity"><strong>{repo.url}</strong><span><Trans id="Matched parsers">Matched parsers</Trans> <span data-count-badge="compact">{repo.matchedCount} / {repo.siteCount}</span></span></span><BrushRight aria-hidden/>
        </button>}
        {manage && <div className="flex flex-wrap gap-2">
          <button type="button" className="tsugi-read-action" disabled={w.busy} onClick={()=>void w.repositoryAction('refresh-repository',repo.url)}><Trans id="Refresh">Refresh</Trans></button>
          <button type="button" className="tsugi-read-action" disabled={w.busy} onClick={()=>void w.repositoryAction('remove-repository',repo.url)}><Trans id="Remove">Remove</Trans></button>
        </div>}
      </div>)}
      {w.repositories&&!w.repositories.repositories.length&&<p className="py-4 text-sm text-[--tsugi-muted]"><Trans id="No Kotatsu repositories added.">No Kotatsu repositories added.</Trans></p>}
    </div>
    {!manage && !w.inventory && w.error && <button type="button" className="tsugi-read-action mb-5" disabled={w.busy} onClick={()=>void w.loadSources()}><Trans id="Reload sources">Reload sources</Trans></button>}
    {!manage && onManage && w.repositories && <button type="button" className="tsugi-read-action mb-5" disabled={w.busy} onClick={onManage}><Trans id="Manage repositories">Manage repositories</Trans></button>}
    {!manage && selected&&<section data-ui="redo-repository-sources">
      <div className="mb-3">
        <h3 className="reader-chapter-heading"><Trans id="Repository sources">Repository sources</Trans> <span data-count-badge="heading">{selected.summary.siteCount}</span></h3>
        <ReaderRepositoryOrigin index={selected.summary.url}/>
      </div>
      <div className="tsugi-reading-filters mb-3">
        <CompactSearch fieldClass="grow" maxLength={200} value={filter} onChange={event=>{setFilter(event.target.value);setPage(0);}} aria-label={t({id:'Filter repository sources',message:'Filter repository sources'})} placeholder={t({id:'Filter sources',message:'Filter sources'})}/>
        <select className="tsugi-read-input" aria-label={t({id:'Repository source language',message:'Repository source language'})} value={effectiveLanguage} onChange={event=>{setLanguage(event.target.value);setPage(0);}}>
          <option value="*"><Trans id="All languages">All languages</Trans></option>{languages.map(code=><option key={code} value={code}>{languageLabel(code)}</option>)}
        </select>
      </div>
      <label className="mb-3 me-5 inline-flex items-center gap-2 text-sm text-[--tsugi-muted]">
        <input type="checkbox" checked={matchedOnly} onChange={event=>{setMatchedOnly(event.target.checked);setPage(0);}} />
        <Trans id="Only sources with a matching parser">Only sources with a matching parser</Trans>
      </label>
      <label className="mb-3 inline-flex items-center gap-2 text-sm text-[--tsugi-muted]">
        <input type="checkbox" disabled={matchedOnly} checked={matchedOnly||hideWarnings} onChange={event=>{setHideWarnings(event.target.checked);setPage(0);}} />
        <Trans id="Hide sources marked broken upstream">Hide sources marked broken upstream</Trans>
      </label>
      <p className="mb-3 text-xs text-[--tsugi-muted]" role="status">{matches.length} / {rows.length} <Trans id="sources shown">sources shown</Trans></p>
      {matches.slice(currentPage*SOURCE_PAGE,(currentPage+1)*SOURCE_PAGE).map((row,index)=>{
        const source=actualSource(row.parserId);
        const pageSupport=source&&w.sourceStatuses.get(source.identity.id)==='unavailable'?t({id:'Native reading unavailable',message:'Native reading unavailable'}):sourcePageSupport(source);
        return <div key={currentPage*SOURCE_PAGE+index} className="tsugi-read-row flex-wrap gap-3">
          <button type="button" data-repository-source={row.name} className="flex min-w-0 flex-1 items-center gap-3 text-left" disabled={w.busy||!available(row)} onClick={()=>{if(source){if(onBrowse)onBrowse({...source,lang:row.lang},selected.summary.url);else void w.browse({...source,lang:row.lang},'popular','',false,selected.summary.url);}}}>
            <SourceIcon/><span className="min-w-0 flex-1"><span className="block break-words font-medium">{row.name}</span><small className="text-[--tsugi-muted]">{languageLabel(row.lang)} · {row.contentType}</small>{pageSupport&&<small data-page-support={source?.pageSupport} className="block text-[--tsugi-muted]">{pageSupport}</small>}</span><LanguageBadge code={row.lang}/><BrushRight aria-hidden className="shrink-0"/>
          </button>
          {source&&available(row)&&w.sourceStatuses.get(source.identity.id)==='readable'&&onAdd&&<button type="button" className="tsugi-read-action" disabled={w.busy||isAdded?.(source)} onClick={()=>onAdd(source)}>{isAdded?.(source)?<Trans id="Added">Added</Trans>:<Trans id="Add source">Add source</Trans>}</button>}
          {row.upstreamBroken ? <ExtensionHealthBadge status="upstream-broken" /> : <span className="text-xs text-[--tsugi-muted]">{available(row)?<Trans id="Parser matched · Live status unknown">Parser matched · Live status unknown</Trans>:row.matchStatus==='ambiguous'?<Trans id="Multiple parser matches">Multiple parser matches</Trans>:row.matchStatus==='unsupported'?<Trans id="Unsupported on desktop">Unsupported on desktop</Trans>:<Trans id="Parser not available">Parser not available</Trans>}</span>}
        </div>;
      })}
      {!matches.length&&<p className="py-6 text-[--tsugi-muted]"><Trans id="No sources match these filters.">No sources match these filters.</Trans></p>}
      {pages>1&&<div className="mt-4 flex items-center justify-between"><button className="tsugi-read-action" disabled={!currentPage} onClick={()=>setPage(currentPage-1)}><Trans id="Previous">Previous</Trans></button><span>{currentPage+1} / {pages}</span><button className="tsugi-read-action" disabled={currentPage+1>=pages} onClick={()=>setPage(currentPage+1)}><Trans id="Next">Next</Trans></button></div>}
    </section>}
  </section>;
}

export function RedoBrowser({ workspace: w, visible, onManage, onReturnToSources, onReturnFromDetails, enabledLanguages = [], header }: { onReturnToSources?: () => void; onReturnFromDetails?: () => void; header: React.ReactNode; workspace: Workspace; visible: boolean; onManage: () => void; enabledLanguages?: readonly string[] }) {
  const [query, setQuery] = React.useState('');
  const catalogueUnavailable=!!w.source&&w.sourceStatuses.get(w.source.identity.id)==='unavailable';
  const card = (row: {identity: ReaderIdentity<'manga'>; title: string}, saved?: SavedRow) =>
    <button type="button" className="tsugi-manga-card" key={row.identity.id} disabled={w.busy||(!saved&&catalogueUnavailable)} onClick={() => void w.showDetails(row.identity,saved)}>
      <EngineCover identity={row.identity} title={row.title} visible={visible}/><span className="tsugi-manga-title">{row.title}</span>
      {saved&&w.sourceStatuses.get(row.identity.id.split(':')[0])==='unavailable'&&<small className="text-[--tsugi-muted]"><Trans id="Native reading unavailable">Native reading unavailable</Trans></small>}
      {saved?.progress && <span className="text-xs text-[--tsugi-muted]">{saved.progress.finished ? <Trans id="Read">Read</Trans> : <Trans id="Resume">Resume</Trans>} · {saved.progress.index + 1}/{saved.progress.pageCount}</span>}
    </button>;
  const failedManga = w.details?.title.identity;
  const failedSourceId = failedManga?.id.split(':')[0];
  const failedSource = w.inventory?.nodes.find(row=> row.identity.id === failedSourceId);
  const readingUnavailable = !!failedSource && w.sourceStatuses.get(failedSource.identity.id)==='unavailable';
  const feedback = <>
    {w.error && <div role="alert" className="tsugi-read-error mb-4 flex flex-wrap items-center gap-2"><span className="grow">{w.error}</span>
      {!readingUnavailable && w.chapterRetry && w.view === 'details' && <button type="button" className="tsugi-read-action" disabled={w.busy} onClick={() => { if (w.chapterRetry) void w.openChapter(w.chapterRetry); }}><Trans id="Retry chapter">Retry chapter</Trans></button>}
      {w.detailRetry && <button type="button" className="tsugi-read-action" disabled={w.busy} onClick={() => { if (w.detailRetry) void w.showDetails(w.detailRetry.manga, w.detailRetry.previous); }}><Trans id="Retry opening title">Retry opening title</Trans></button>}
      {!w.chapterRetry && !w.detailRetry && (w.view === 'library' || w.view === 'history') && <button type="button" className="tsugi-read-action" disabled={w.busy} onClick={() => { if (w.view === 'library' || w.view === 'history') void w.showSaved(w.view); }}><Trans id="Retry">Retry</Trans></button>}
    </div>}
    {w.busy && <p role="status" className="yomi-loading"><Trans id="Loading…">Loading…</Trans></p>}
  </>;
  if (w.view === 'details' && w.details) return <section data-ui="redo-workspace">
    <RedoDetails key={w.details.title.identity.id} workspace={w} details={w.details} visible={visible} onBack={onReturnFromDetails} header={<>{header}{feedback}</>}/>
  </section>;
  return <section data-ui="redo-workspace">
    {w.view !== 'catalogue' && <div className="tsugi-reading-list-header">
      <h2 className="text-xl font-semibold"><Trans id="Kotatsu collection">Kotatsu collection</Trans></h2>
      <nav className="tsugi-hub-source-filters flex flex-wrap gap-2" aria-label={t({ id: 'Kotatsu sections', message: 'Kotatsu sections' })}>
        <button type="button" disabled={w.busy} onClick={onReturnToSources??w.showCatalogueOrigin}><Trans id="Sources">Sources</Trans></button>
        {w.capability?.library && <><button type="button" aria-pressed={w.view === 'library'} disabled={w.busy} onClick={() => void w.showSaved('library')}><Trans id="Library">Library</Trans></button>
        <button type="button" aria-pressed={w.view === 'history'} disabled={w.busy} onClick={() => void w.showSaved('history')}><Trans id="History">History</Trans></button></>}
      </nav>
    </div>}
    {feedback}
    {w.view === 'repositories' ? <RedoRepositoryPane workspace={w} onManage={onManage} enabledLanguages={enabledLanguages}/> : w.view === 'catalogue' && w.source ? <section data-ui="redo-catalogue">
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <DetailBackButton disabled={w.busy} onClick={onReturnToSources??w.showCatalogueOrigin} label={t({id:"Sources",message:"Sources"})}/>
        <div className="mr-auto min-w-0">
          <h3 className="text-xl font-semibold">{w.source.name}</h3>
          {w.sourceRepository && <ReaderRepositoryOrigin index={w.sourceRepository}/>}
          {sourcePageSupport(w.source)&&<p data-page-support={w.source.pageSupport} className="mt-1 text-xs text-[--tsugi-muted]">{sourcePageSupport(w.source)}</p>}
        </div>
        {catalogueUnavailable&&<p role="status" className="text-sm text-[--tsugi-muted]"><Trans id="Native reading unavailable">Native reading unavailable</Trans></p>}
        <LanguageBadge code={w.source.lang}/>
        <button className="tsugi-read-action" disabled={w.busy||catalogueUnavailable} aria-pressed={w.catalogue?.mode === 'popular'} onClick={() => void w.browse(w.source!,'popular')}><Trans id="Popular">Popular</Trans></button>
        <button className="tsugi-read-action" disabled={w.busy || catalogueUnavailable || w.source.supportsLatest === false} aria-pressed={w.catalogue?.mode === 'latest'} onClick={() => void w.browse(w.source!,'latest')}><Trans id="Latest">Latest</Trans></button>
      </div>
      {w.source.supportsSearch !== false && <form className="mb-5 flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); if (query.trim()) void w.browse(w.source!,'search',query); }}>
        <CompactSearch fieldClass="grow" maxLength={200} value={query} onChange={event => setQuery(event.target.value)} aria-label={t({ id: 'Search manga', message: 'Search manga' })} placeholder={t({ id: 'Search manga', message: 'Search manga' })}/>
        <button className="tsugi-read-action" disabled={w.busy || catalogueUnavailable || !query.trim()}><Trans id="Search">Search</Trans></button>
      </form>}
      {w.error && w.catalogueRetry && sameIdentity(w.catalogueRetry.source.identity, w.source.identity) && <div className="mb-3 flex flex-wrap items-center gap-2">{!!w.catalogue?.result.items.length && <span className="text-sm text-[--tsugi-muted]"><Trans id="Showing the last successful results. Retry to refresh them.">Showing the last successful results. Retry to refresh them.</Trans></span>}<button type="button" className="tsugi-read-action" disabled={w.busy} onClick={() => { const failed = w.catalogueRetry; if (failed) void w.browse(failed.source, failed.mode, failed.query, failed.next); }}><Trans id="Retry">Retry</Trans></button></div>}
      <div className="tsugi-manga-grid">{w.catalogue?.result.items.map(row => card(row))}</div>
      {w.catalogue && !w.catalogue.result.items.length && <p className="py-6 text-[--tsugi-muted]"><Trans id="No manga found.">No manga found.</Trans></p>}
      {w.catalogue?.result.nextPage && <button className="tsugi-read-action mt-4" disabled={w.busy||catalogueUnavailable} onClick={() => void w.browse(w.source!,w.catalogue!.mode,w.catalogue!.query,true)}><Trans id="More results">More results</Trans></button>}
    </section> : <section data-ui="redo-saved">
      <p className="mb-4 text-sm text-[--tsugi-muted]"><Trans id="This collection belongs to Kotatsu Redo. Your Suwayomi library is unchanged.">This collection belongs to Kotatsu Redo. Your Suwayomi library is unchanged.</Trans></p>
      <div className="tsugi-manga-grid">{w.saved?.items.map(row => card(row,row))}</div>
      {w.saved && !w.saved.items.length && <p className="py-6 text-[--tsugi-muted]"><Trans id="No saved titles yet.">No saved titles yet.</Trans></p>}
    </section>}
  </section>;
}

// Local row numbers are presentation-only. Every request uses the exact engine chapter.
function readingChapters(details: EngineDetails, progress: Workspace['progress']) {
  const volumes = new Set(details.chapters.map(chapter => chapter.volume).filter(volume => volume !== null && Number.isFinite(volume) && volume >= 0));
  return details.chapters.map((chapter,index) => {
    const saved = progress[chapter.identity.id];
    const volume = chapter.volume !== null && Number.isFinite(chapter.volume) && chapter.volume >= 0 ? chapter.volume : undefined;
    const name = chapterName(chapter,index);
    const release = [...new Set([chapter.branch?.trim(),chapter.scanlator?.trim()].filter(Boolean))].join(' · ');
    return {
      id: index + 1, name: volumes.size > 1 && volume !== undefined ? t({id:'Volume {volume} · {name}',message:`Volume ${volume} · ${name}`}) : name, chapterNumber: chapter.number ?? undefined, volumeNumber: volume,
      sourceOrder: index, scanlator: release, isRead: !!saved?.finished,
      lastPageRead: saved?.index ?? 0, pageCount: saved?.pageCount ?? 0,
    } satisfies ReadingChapter;
  });
}

function RedoDetails({ workspace: w, details, visible, header, onBack }: { onBack?:()=>void; header: React.ReactNode; workspace: Workspace; details: EngineDetails; visible: boolean }) {
  const [filter,setFilter] = React.useState('');
  const [status,setStatus] = React.useState('all');
  const [newest,setNewest] = React.useState(false);
  const list = React.useRef<HTMLDivElement>(null);
  const sourceId = details.title.identity.id.split(':')[0];
  const source = w.source?.identity.id === sourceId ? w.source : w.inventory?.nodes.find(row => row.identity.id === sourceId);
  const sourceName = source?.displayName || source?.name || sourceId;
  const readingUnavailable=w.sourceStatuses.get(sourceId)==='unavailable'||source?.pageSupport==='viewer-required';
  const pageSupport = sourcePageSupport(source);
  // Only public title and actual creator credits reach the existing, exact-match catalogue hook.
  const author = details.title.authors.filter(name => typeof name === 'string' && name.trim()).join('; ');
  const metadata = useReaderSeriesMetadata(visible && author ? {title:details.title.title,author} : null,details.title.identity.id);
  const records = metadata.records;
  const primary = records.find(row => row.provider === 'anilist' && (row.status || row.year)) ?? records.find(row => row.status || row.year) ?? records[0];
  const publicationStatus=seriesStatus(primary?.status);
  const format=seriesFormat(records.find(row=>row.provider==='mal'&&row.format)?.format??primary?.format);
  const origin=records.find(row=>row.origin);
  const chapters = React.useMemo(() => readingChapters(details,w.progress),[details,w.progress]);
  const groups = React.useMemo(() => chapterGroups(chapters),[chapters]);
  const last = chapters.find(row => details.chapters[row.sourceOrder].identity.id === w.lastOpened);
  const synopsis = cleanSynopsis(details.description ?? '');
  const resume = w.lastOpened && !last ? undefined : readerResumeChapter(chapters,last?.id);
  const choiceGroup = resume || (w.lastOpened && !last) ? undefined : readerResumeChoiceGroup(chapters,last?.id);
  const readCount = groups.filter(group=>group.some(row=>row.isRead)).length;
  const releaseGroups = [...new Set(chapters.map(row=>row.scanlator).filter(Boolean))];
  const query = filter.trim().toLowerCase();
  const rows = groups.map(group => group.filter(row =>
    (status === 'all' || row.isRead === (status === 'read')) &&
    [row.name,row.scanlator,row.chapterNumber].some(value => value?.toString().toLowerCase().includes(query))
  )).filter(group => group.length);
  if (newest) rows.reverse();

  function jumpToVersions(group?: ReadingChapter[]) {
    setFilter(''); setStatus('all');
    requestAnimationFrame(() => {
      if (!group?.length) {
        const heading = list.current?.querySelector<HTMLElement>('.reader-chapter-heading');
        heading?.scrollIntoView({block:'center'});
        heading?.focus({preventScroll:true});
        return;
      }
      const row = list.current?.querySelector<HTMLButtonElement>(`[data-reader-chapter-id="${group[0].id}"]`);
      const versions = row?.closest('details');
      if (versions) versions.open = true;
      row?.scrollIntoView({block:'center'});
      row?.focus({preventScroll:true});
    });
  }

  function chapterRow(row: typeof chapters[number]) {
    const chapter = details.chapters[row.sourceOrder];
    return <div key={chapter.identity.id} className="tsugi-chapter-list-item" data-read-state={row.isRead ? 'read' : row.pageCount ? 'resume' : 'unread'}>
      <button type="button" className="tsugi-read-row tsugi-chapter-row w-full focus-visible:rounded-md focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-[-2px] focus-visible:outline-[--tsugi-accent]" data-engine-chapter={chapter.identity.id} data-reader-chapter-id={row.id} disabled={w.busy||readingUnavailable} onClick={() => void w.openChapter(chapter)}>
        <span className="reader-chapter-main">
          <span className="reader-chapter-number" aria-hidden="true">{row.chapterNumber?.toString().padStart(2,'0')}</span>
          <span className="reader-chapter-title font-medium">{row.name}</span>
          <span className="reader-chapter-release">{row.scanlator && <TsugiIcon name="people" aria-hidden/>}{row.scanlator}</span>
        </span>
        <span className="manga-chapter-status text-xs text-[--tsugi-muted]">
          <span className="reader-chapter-state">{row.isRead ? <><FiCheck aria-hidden/><Trans id="Read">Read</Trans></> : row.pageCount ? <><TsugiIcon name="play" aria-hidden/><Trans id="Resume">Resume</Trans></> : <Trans id="Unread">Unread</Trans>}</span>
          {row.pageCount > 0 && !row.isRead && <small>{row.lastPageRead + 1} / {row.pageCount}</small>}
        </span>
      </button>
    </div>;
  }

  return <section data-ui="redo-details" className="tsugi-series-layout reader-manga-edition">
    <aside className="tsugi-manga-detail yomi-series-hero reader-edition-hero" data-ui="manga-detail-panel" data-read-hero="series">
      <div className="manga-detail-header">
        {header}
        <DetailBackButton disabled={w.busy} onClick={onBack??w.back} label={t({id:"Back",message:"Back"})}/>
      </div>
      <EngineCover hero identity={details.title.identity} title={details.title.title} author={author} visible={visible}/>
      <div className="min-w-0">
        <BrushHeading as="h2" className="text-3xl font-semibold tracking-tight">{details.title.title}</BrushHeading>
        {!!details.title.authors.length && <div className="reader-series-credits"><TsugiIcon name="people" className="reader-series-credit-icon" aria-hidden/><strong className="break-words">{details.title.authors.join(' · ')}</strong></div>}
        <div className="reader-series-meta">
          {format && <span><TsugiIcon name="file" aria-hidden/>{format}</span>}
          {publicationStatus && <span className="reader-series-status" data-status={publicationStatus.tone} title={primary?seriesProviderName(primary.provider):undefined}><i aria-hidden/>{publicationStatus.text}</span>}
          {primary?.year && <span title={seriesProviderName(primary.provider)}><TsugiIcon name="calendar" aria-hidden/>{primary.year}</span>}
          <span className="reader-series-count"><TsugiIcon name="musicLibrary" aria-hidden/><strong>{groups.length}</strong> <Trans id="source chapters">source chapters</Trans></span>
          {details.saved && <span className="reader-series-saved"><FiBookmark aria-hidden/><Trans id="In library">In library</Trans></span>}
          <span><img src="/reader-marks/kotatsu.png" alt="" width="14" height="14" data-provider-mark="kotatsu"/><Trans id="Kotatsu Redo">Kotatsu Redo</Trans> · {sourceName}</span>
          {pageSupport&&<span data-page-support={source?.pageSupport}><TsugiIcon name={source?.pageSupport === 'viewer-required' ? 'panel' : 'file'} aria-hidden/>{pageSupport}</span>}
        </div>
        <SeriesRatings records={records}/>
        {w.lastOpened && !last && <p role="status" className="mt-2 text-sm text-[--tsugi-muted]"><Trans id="The saved chapter is no longer available. Choose an exact chapter from the list.">The saved chapter is no longer available. Choose an exact chapter from the list.</Trans></p>}
        {synopsis && <div className="reader-series-intro"><a href="#kotatsu-synopsis"><Trans id="Full synopsis">Full synopsis</Trans><FiChevronRight aria-hidden/></a></div>}
        {(!w.lastOpened||last)&&<MangaReadingPosition chapters={chapters} lastChapterId={last?.id}/>}
        {readingUnavailable&&<p role="status" className="mt-2 text-sm text-[--tsugi-muted]"><Trans id="Native reading unavailable">Native reading unavailable</Trans>. <Trans id="Saved reading progress is retained.">Saved reading progress is retained.</Trans></p>}
        <div className="tsugi-series-actions">
          {!!groups.length && <button type="button" {...magneticAction} className="tsugi-read-action tsugi-series-primary" disabled={w.busy||readingUnavailable}
            onClick={() => resume ? void w.openChapter(details.chapters[resume.sourceOrder]) : jumpToVersions(choiceGroup)}>
            <FiBookOpen aria-hidden/><span><Trans id="Start or resume reading">Start or resume reading</Trans></span>
          </button>}
          <button className="tsugi-read-action" disabled={w.busy||(!details.saved&&readingUnavailable)} onClick={() => void w.toggleLibrary()}>{details.saved ? <Trans id="Remove from library">Remove from library</Trans> : <Trans id="Add to library">Add to library</Trans>}</button>
        </div>
      </div>
    </aside>
    <div className="yomi-series-body">
      <div className="tsugi-series-chapters" ref={list}>
        <div className="tsugi-reading-list-header">
          <h3 className="reader-chapter-heading" tabIndex={-1}><Trans id="Chapters">Chapters</Trans> <span className="reader-chapter-count" data-count-badge="heading">{rows.length}</span></h3>
          <div className="tsugi-reading-filters">
            <CompactSearch fieldClass="tsugi-reading-global reader-manga-chapter-search" value={filter} onChange={event => setFilter(event.target.value)} aria-label={t({id:'Find a chapter',message:'Find a chapter'})} placeholder={t({id:'Find a chapter',message:'Find a chapter'})}/>
            <select className="tsugi-read-input" aria-label={t({id:'Chapter status',message:'Chapter status'})} value={status} onChange={event => setStatus(event.target.value)}>
              <option value="all"><Trans id="All chapters">All chapters</Trans></option>
              <option value="unread"><Trans id="Unread">Unread</Trans></option>
              <option value="read"><Trans id="Read">Read</Trans></option>
            </select>
            <button type="button" className="tsugi-read-action" onClick={() => setNewest(!newest)}>{newest ? <Trans id="Newest first">Newest first</Trans> : <Trans id="Oldest first">Oldest first</Trans>}</button>
          </div>
        </div>
        {!!groups.length && <details className="reader-chapter-jump-disclosure">
          <summary><FiGrid aria-hidden/><Trans id="Jump to chapter">Jump to chapter</Trans><span>{groups.length}</span><FiChevronRight aria-hidden/></summary>
          <MangaChapterJump chapters={chapters} lastChapterId={last?.id} disabled={w.busy||readingUnavailable}
            onOpen={row => void w.openChapter(details.chapters[row.sourceOrder])} onVersions={jumpToVersions}/>
        </details>}
        {!groups.length ? <p><Trans id="No chapters found.">No chapters found.</Trans></p> : !rows.length && <p className="py-6 text-[--tsugi-muted]"><Trans id="No chapters match your filters.">No chapters match your filters.</Trans></p>}
        {rows.map(group => group.length === 1 ? chapterRow(group[0]) :
          <details key={group[0].id} className="tsugi-chapter-versions" open={!!last && group.includes(last)}>
            <summary><span className="font-medium">{group[0].name}</span><span className="text-xs text-[--tsugi-muted]">{group.length} <Trans id="versions">versions</Trans></span></summary>
            <div className="manga-version-rows">{group.map(chapterRow)}</div>
          </details>)}
      </div>
      <aside className="yomi-series-summary reader-series-inspector" id="kotatsu-synopsis">
        <SeriesReadingProgress read={readCount} total={groups.length} knownOnly/>
        <SeriesSynopsis text={synopsis}/>
        <section className="reader-series-details">
          <h3><Trans id="Series details">Series details</Trans></h3>
          <dl className="yomi-facts">
            <div className="reader-series-fact-count"><dt><Trans id="Source chapters">Source chapters</Trans></dt><dd>{groups.length}</dd></div>
            {primary&&(publicationStatus||primary.year)&&<div className="reader-series-fact-year"><dt><Trans id="Publication">Publication</Trans> · {seriesProviderName(primary.provider)}</dt><dd>{publicationStatus?.text}{publicationStatus&&primary.year?' · ':''}{primary.year}</dd></div>}
            {origin?.origin&&<div><dt><Trans id="Origin">Origin</Trans> · {seriesProviderName(origin.provider)}</dt><dd>{seriesCountry(origin.origin)}</dd></div>}
            {records.map(row=><React.Fragment key={row.provider}>{row.publicationChapters!==undefined&&<div className="reader-series-fact-count"><dt>{seriesProviderName(row.provider)} <Trans id="published chapters">published chapters</Trans></dt><dd>{row.publicationChapters}</dd></div>}{row.publicationVolumes!==undefined&&<div className="reader-series-fact-count"><dt>{seriesProviderName(row.provider)} <Trans id="volumes">volumes</Trans></dt><dd>{row.publicationVolumes}</dd></div>}</React.Fragment>)}
            {details.chapters.length!==groups.length&&<div><dt><Trans id="Available releases">Available releases</Trans></dt><dd>{details.chapters.length}</dd></div>}
            {format&&<div><dt><Trans id="Format">Format</Trans></dt><dd>{format}</dd></div>}
            <div><dt><Trans id="Source">Source</Trans></dt><dd>{sourceName}</dd></div>
            {source?.lang&&<div><dt><Trans id="Language">Language</Trans></dt><dd>{languageLabel(source.lang)}</dd></div>}
            {!!releaseGroups.length&&<div><dt><Trans id="Release groups">Release groups</Trans></dt><dd>{releaseGroups.join(' · ')}</dd></div>}
            {!!details.title.authors.length&&<div><dt><Trans id="Author">Author</Trans></dt><dd>{details.title.authors.join(' · ')}</dd></div>}
          </dl>
        </section>
        <SeriesMetadataExtras records={records} status={metadata.status} title={details.title.title}/>
      </aside>
    </div>
  </section>;
}

export function RedoReader({ workspace: w, visible, onMusic, onAppSettings }: { workspace: Workspace; visible: boolean; onMusic?: () => void; onAppSettings?: () => void }) {
  const open = w.open!, details = w.details!;
  const chapters = readingChapters(details,w.progress);
  const index = details.chapters.findIndex(chapter => sameIdentity(chapter.identity,open.identity));
  const chapter = chapters[index];
  const transport = React.useMemo<ChapterTransport>(() => ({
    page: async (index, signal) => {
      try{const url=await readEnginePage({kind:'session-page',chapter:open.identity,session:open.session,index},signal);if(!signal.aborted)w.healthAttempt?.fetched(index,url);return url;}catch(e){if(!signal.aborted&&!(e instanceof DOMException&&e.name==='AbortError'))w.healthAttempt?.failed(e);throw e;}
    },
    save: async (index, finished) => {
      const result = await readEngineRequest<EngineProgress>({ kind: 'progress', chapter: open.identity, session: open.session, index, finished });
      if (!checkedProgress(result,open.pageCount) || result.index !== index || (finished && !result.finished)) throw invalid();
      w.healthAttempt?.saved(result.index);
      return result;
    },
    close: async () => {const confirmed=await closeChapter(open);w.healthAttempt?.closed(confirmed);},
    observe: w.healthAttempt?.visible,
    decodeFailed: w.healthAttempt?.decodeFailed,
  }), [open,w.healthAttempt]);
  if (!chapter) return <p role="alert">{t({ id: 'Could not verify the Reader engine response.', message: 'Could not verify the Reader engine response.' })}</p>;
  return <ChapterReader key={open.session} transport={transport} title={details.title.title} identity={w.readerKey}
    visible={visible} onMusic={onMusic} onAppSettings={onAppSettings} chapter={{...chapter,sourceCommentId:w.chapterCommentId}} session={open.session}
    count={open.pageCount} start={open.resume.index} chapters={chapters}
    previous={neighboringChapter(chapters,chapter,-1,true)} next={neighboringChapter(chapters,chapter,1,true)}
    onClose={w.closeReader} onChapter={row => { const selected = details.chapters[row.id - 1]; if (selected) void w.openChapter(selected); }}
    onSaved={w.savedProgress}/>;
}
