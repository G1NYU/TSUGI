import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { BrushBack, BrushLeft, BrushRight, BrushExpand, BrushShrink, BrushList, BrushSliders, BrushClose } from '@/components/tsugi-icons';
import { appBridge } from '@/lib/hosts/shell/bridge';
import { storage } from '@/lib/storage';
import { useMediaPresence } from '@/lib/rich-presence';
import { updateBook, validBookProgress, type BookEntry } from './book-library';
import { ReadingCat, ReaderCatSetting } from '@/components/reading-cat';

type Tone = 'dark' | 'paper' | 'light';
type Flow = 'paginated' | 'scrolled';
type Appearance = {
  font: number; tone: Tone; flow: Flow; family: 'serif' | 'sans'; line: number; measure: 'narrow' | 'balanced' | 'wide';
};
type TocItem = { label: string; target: string; depth: number };
const defaultAppearance: Appearance = { font: 18, tone: 'dark', flow: 'paginated', family: 'serif', line: 1.65, measure: 'balanced' };
const key = 'tsugi-ebook-appearance-v1';
function initialAppearance(): Appearance {
  const saved = storage.get<Partial<Appearance>>(key);
  return {
    font: typeof saved?.font === 'number' && saved.font >= 12 && saved.font <= 42 ? saved.font : defaultAppearance.font,
    tone: saved?.tone === 'paper' || saved?.tone === 'light' ? saved.tone : 'dark',
    flow: saved?.flow === 'scrolled' ? 'scrolled' : 'paginated',
    family: saved?.family === 'sans' ? 'sans' : 'serif',
    line: typeof saved?.line === 'number' && saved.line >= 1.35 && saved.line <= 2.15 ? saved.line : defaultAppearance.line,
    measure: saved?.measure === 'narrow' || saved?.measure === 'wide' ? saved.measure : 'balanced',
  };
}
function isolatedOrigin() {
  if (location.origin === 'http://aiostreams.localhost') return 'http://tsugi-books.localhost';
  if (location.hostname === '127.0.0.1' && location.protocol === 'http:') return new URL(location.href.replace('127.0.0.1', 'localhost')).origin;
  return null;
}
function tocItems(input: unknown): TocItem[] {
  return Array.isArray(input) ? input.filter((item): item is TocItem =>
    !!item && typeof item.label === 'string' && item.label.length <= 1000 &&
    typeof item.target === 'string' && item.target.length <= 4000 && Number.isInteger(item.depth) && item.depth >= 0 && item.depth <= 8).slice(0, 500) : [];
}

export function BookReader({ entry, file, onClose, fromNovels = false }: { entry: BookEntry; file: File; onClose: () => void; fromNovels?: boolean }) {
  const origin = isolatedOrigin();
  const frame = useRef<HTMLIFrameElement>(null);
  const reader = useRef<HTMLElement>(null);
  const full = useRef(false);
  const [fullscreen, setFullscreen] = useState(false);
  const sent = useRef(false);
  const writing = useRef<Promise<void>>(Promise.resolve());
  const [appearance, setAppearance] = useState(initialAppearance);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [title, setTitle] = useState(entry.title);
  const [fraction, setFraction] = useState(entry.fraction || 0);
  const [toc, setToc] = useState<TocItem[]>([]);
  const [chapter, setChapter] = useState('');
  const [panel, setPanel] = useState<'contents' | 'appearance' | null>(null);
  const [chapterQuery, setChapterQuery] = useState('');
  const openContents = useRef<HTMLButtonElement>(null);
  const openAppearance = useRef<HTMLButtonElement>(null);
  const panelTitle = useRef<HTMLHeadingElement>(null);
  const chapterField = useRef<HTMLInputElement>(null);
  const chapterList = useRef<HTMLOListElement>(null);
  const lastProgress = useRef({ position: entry.position, fraction: entry.fraction });
  const [pages, setPages] = useState(0);
  const [reflowable, setReflowable] = useState(false);
  const [page, setPage] = useState(typeof entry.position === 'number' ? entry.position : 1);
  const [closing, setClosing] = useState(false);
  const [mascotPage, setMascotPage] = useState<string | null>(null);
  const [completedAt, setCompletedAt] = useState(0);
  const previousProgress = useRef<number | null>(typeof entry.fraction === 'number' ? entry.fraction : null);
  const percentage = Math.round(fraction * 100);
  const currentChapter = toc.find(item => item.target === chapter);
  const chapterMatch = chapterQuery.trim().toLocaleLowerCase();
  const chapters = toc.filter(item => !chapterMatch || item.label.toLocaleLowerCase().includes(chapterMatch));
  const dismissPanel = useCallback(() => {
    setPanel(null);
    if (panel === 'contents') openContents.current?.focus();
    if (panel === 'appearance') openAppearance.current?.focus();
  }, [panel]);
  useEffect(() => {
    if (panel === 'contents') {
      chapterField.current?.focus();
      const list = chapterList.current;
      const active = list?.querySelector<HTMLButtonElement>('[aria-current="location"]');
      if (list && active) list.scrollTop += active.getBoundingClientRect().top - list.getBoundingClientRect().top - list.clientHeight / 3;
    }
    if (panel === 'appearance') panelTitle.current?.focus();
  }, [panel]);
  useMediaPresence(ready && !error && !closing ? { media: 'books', title,
    subtitle: entry.format === 'pdf' && pages > 0 ? t`Reading · Page ${page} / ${pages}` : t`Reading · ${percentage}%`,
    imdb: null, position: 0, duration: null, paused: false, browsing: false,
  } : null);
  const send = useCallback((type: string, data: Record<string, unknown> = {}) => {
    if (origin) frame.current?.contentWindow?.postMessage({ channel: 'tsugi-ebook', type, ...data }, origin);
  }, [origin]);
  const exitFullscreen = useCallback(() => {
    if (!full.current) return;
    full.current = false; setFullscreen(false);
    const bridge = appBridge();
    if (bridge) bridge.send({ type: 'fullscreen', value: false });
    else if (document.fullscreenElement === reader.current) void document.exitFullscreen().catch(() => {});
  }, []);
  const toggleFullscreen = useCallback(async () => {
    if (full.current) { exitFullscreen(); return; }
    const node = reader.current;
    if (!node) return;
    try {
      const bridge = appBridge();
      if (bridge) bridge.send({ type: 'fullscreen', value: true });
      else if (node.requestFullscreen) await node.requestFullscreen();
      else return;
      full.current = true; setFullscreen(true);
    } catch { /* Denied fullscreen leaves the book and progress untouched. */ }
  }, [exitFullscreen]);
  useEffect(() => {
    const node = reader.current;
    const sync = () => { if (!appBridge() && full.current && document.fullscreenElement !== node) { full.current = false; setFullscreen(false); } };
    const stop = appBridge()?.subscribe(message => {
      if (message.type === 'fullscreen' && !message.value && full.current) { full.current = false; setFullscreen(false); }
    });
    document.addEventListener('fullscreenchange', sync);
    return () => {
      stop?.(); document.removeEventListener('fullscreenchange', sync);
      if (full.current) {
        full.current = false;
        const bridge = appBridge();
        if (bridge) bridge.send({ type: 'fullscreen', value: false });
        else if (document.fullscreenElement === node) void document.exitFullscreen().catch(() => {});
      }
    };
  }, []);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const target = event.target;
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key === 'Escape' && panel) { event.preventDefault(); dismissPanel(); return; }
      if (event.key === 'Escape' && full.current) { event.preventDefault(); exitFullscreen(); return; }
      if (target instanceof Element && target.closest('input,textarea,select,button,[contenteditable]:not([contenteditable="false"]),[role="textbox"]')) return;
      if (!ready || closing || error) return;
      const direction = { ArrowLeft: 'left', ArrowRight: 'right', PageUp: 'prev', PageDown: 'next' }[event.key];
      if (!panel && typeof direction === 'string') { event.preventDefault(); send(direction); }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [ready, closing, error, send, exitFullscreen, panel, dismissPanel]);
  const persist = useCallback((patch: Parameters<typeof updateBook>[1], onSaved?: () => void) => {
    writing.current = writing.current.catch(() => {}).then(async () => { await updateBook(entry.id, patch); onSaved?.(); }).catch(() => {
      setError(t`Could not save local reading progress.`);
    });
  }, [entry.id]);
  const init = useCallback(() => {
    if (sent.current) return;
    sent.current = true;
    send('open', { file, position: entry.position, hasCover: !!entry.cover, ...appearance });
  }, [file, entry.position, entry.cover, appearance, send]);
  useEffect(() => {
    if (!origin) return;
    const receive = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow || event.data?.channel !== 'tsugi-ebook') return;
      const message = event.data;
      if (message.type === 'ready') init();
      if (message.type === 'exit-fullscreen') { if (panel) dismissPanel(); else exitFullscreen(); }
      if (message.type === 'error') setError(t`This ebook could not be opened or rendered.`);
      if (message.type === 'opened' && message.format === entry.format) {
        setReady(true);
        if (typeof message.title === 'string' && message.title.length <= 1000) {
          setTitle(message.title); persist({ title: message.title });
        }
        setToc(tocItems(message.toc));
        setReflowable(message.reflowable === true);
        if (typeof message.pages === 'number' && Number.isSafeInteger(message.pages) && message.pages > 0 && message.pages <= 20000) setPages(message.pages);
      }
      if (message.type === 'cover' && message.cover instanceof Blob) persist({ cover: message.cover });
      if (message.type === 'progress') {
        const progress = validBookProgress(entry.format, message.position, message.fraction);
        if (!progress) return;
        if (entry.format === 'epub') setChapter(typeof message.chapter === 'string' && message.chapter.length <= 4000 ? message.chapter : '');
        if (lastProgress.current?.position === progress.position && lastProgress.current.fraction === progress.fraction) return;
        lastProgress.current = progress;
        setFraction(progress.fraction);
        if (typeof progress.position === 'number') setPage(progress.position);
        const finished = previousProgress.current !== null && previousProgress.current < 1 && progress.fraction === 1;
        previousProgress.current = progress.fraction;
        setMascotPage(String(progress.position));
        persist(progress, finished ? () => setCompletedAt(Date.now()) : undefined);
      }
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [entry.format, init, origin, persist, exitFullscreen, panel, dismissPanel]);
  useEffect(() => {
    if (ready || error || !origin) return;
    const timer = window.setTimeout(() => setError(t`The isolated ebook engine did not respond.`), 30000);
    return () => window.clearTimeout(timer);
  }, [ready, error, origin]);
  function change(next: Appearance) {
    setAppearance(next); storage.set(key, next); send('appearance', next);
  }
  async function close() {
    setClosing(true);
    exitFullscreen();
    await writing.current;
    onClose();
  }
  return <section ref={reader} className="tsugi-book-reader yomi-book-reader" data-ui="tsugi-book-reader" data-fullscreen={fullscreen} tabIndex={-1}>
    <header className="tsugi-chapter-toolbar tsugi-book-toolbar">
      <button type="button" className="tsugi-read-action tsugi-book-back" aria-label={fromNovels ? t`Back to Light Novels` : t`Back to books`} disabled={closing} onClick={() => void close()}><BrushBack aria-hidden/><span>{fromNovels ? <Trans>Light Novels</Trans> : <Trans>Books</Trans>}</span></button>
      <div className="tsugi-book-heading">
        <h1 className="truncate" title={title}>{title}</h1>
        {currentChapter && <p className="truncate" title={currentChapter.label} data-ui="book-chapter">{currentChapter.label}</p>}
      </div>
      <span data-ui="book-progress">{percentage}%</span>
      <div className="tsugi-book-tools">
        {!!toc.length && <button type="button" ref={openContents} className="tsugi-read-action" aria-label={t`Contents`} title={t`Contents`} aria-expanded={panel === 'contents'} aria-controls={panel === 'contents' ? 'ebook-reader-panel' : undefined} onClick={() => { setChapterQuery(''); setPanel(panel === 'contents' ? null : 'contents'); }}><BrushList aria-hidden/></button>}
        <button type="button" ref={openAppearance} className="tsugi-read-action" aria-label={t`Reading settings`} title={t`Reading settings`} aria-expanded={panel === 'appearance'} aria-controls={panel === 'appearance' ? 'ebook-reader-panel' : undefined} disabled={!ready || closing} onClick={() => setPanel(panel === 'appearance' ? null : 'appearance')}><BrushSliders aria-hidden/></button>
        <button type="button" className="tsugi-read-action" aria-label={t`Previous page`} title={t`Previous page`} disabled={!ready || closing} onClick={() => send('prev')}><BrushLeft aria-hidden/></button>
        {entry.format === 'pdf' && pages > 0 && <span className="tsugi-pdf-page" title={t`Page ${page} of ${pages}`}>{page}/{pages}</span>}
        <button type="button" className="tsugi-read-action" aria-label={t`Next page`} title={t`Next page`} disabled={!ready || closing} onClick={() => send('next')}><BrushRight aria-hidden/></button>
        <button type="button" className="tsugi-read-action" aria-label={fullscreen?t`Exit fullscreen`:t`Fullscreen`} title={fullscreen?t`Exit fullscreen`:t`Fullscreen`} aria-pressed={fullscreen} disabled={closing} onClick={() => void toggleFullscreen()}>{fullscreen?<BrushShrink aria-hidden/>:<BrushExpand aria-hidden/>}</button>
      </div>
    </header>
    {panel && <aside id="ebook-reader-panel" className="tsugi-book-panel" aria-labelledby="ebook-panel-title" data-panel={panel}
      onKeyDownCapture={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        event.stopPropagation();
        dismissPanel();
      }}>
      <div className="tsugi-book-panel-heading">
        <h2 id="ebook-panel-title" tabIndex={-1} ref={panelTitle}>{panel === 'contents' ? <Trans>Contents</Trans> : <Trans>Reading settings</Trans>}</h2>
        <button type="button" className="tsugi-read-action" aria-label={t`Close panel`} onClick={dismissPanel}><BrushClose aria-hidden/></button>
      </div>
      {panel === 'contents' ? <>
        <input ref={chapterField} className="tsugi-read-input" type="search" maxLength={150} aria-label={t`Find a chapter`} placeholder={t`Find a chapter`} value={chapterQuery} onChange={event => setChapterQuery(event.target.value)}/>
        {chapters.length ? <ol ref={chapterList} className="tsugi-ebook-chapters">
          {chapters.map((item, i) => <li key={i}><button type="button" aria-current={item.target === chapter ? 'location' : undefined} style={{paddingInlineStart: 10 + Math.min(item.depth, 3) * 12}} onClick={() => { dismissPanel(); send('go', { target: item.target }); }}>{item.label}</button></li>)}
        </ol> : <p><Trans>No matching chapters</Trans></p>}
      </> : <div className="tsugi-book-preferences">
        {reflowable ? <>
          <label><span><Trans>Font size</Trans></span><input type="range" min={12} max={42} value={appearance.font} onChange={event => change({ ...appearance, font: Number(event.target.value) })}/><span className="tsugi-book-value" aria-hidden="true">{appearance.font} px</span></label>
          <label><span><Trans>Typeface</Trans></span><select className="tsugi-read-input" value={appearance.family} onChange={event => change({ ...appearance, family: event.target.value === 'sans' ? 'sans' : 'serif' })}><option value="serif"><Trans>Serif</Trans></option><option value="sans"><Trans>Sans-serif</Trans></option></select></label>
          <label><span><Trans>Line spacing</Trans></span><input type="range" min={1.35} max={2.15} step={0.05} value={appearance.line} onChange={event => change({ ...appearance, line: Number(event.target.value) })}/><span className="tsugi-book-value" aria-hidden="true">{appearance.line.toFixed(2)}</span></label>
          <label><span><Trans>Reading width</Trans></span><select className="tsugi-read-input" value={appearance.measure} onChange={event => change({ ...appearance, measure: event.target.value as Appearance['measure'] })}><option value="narrow"><Trans>Narrow</Trans></option><option value="balanced"><Trans>Balanced</Trans></option><option value="wide"><Trans>Wide</Trans></option></select></label>
          <label><span><Trans>Page layout</Trans></span><select className="tsugi-read-input" value={appearance.flow} onChange={event => change({ ...appearance, flow: event.target.value === 'scrolled' ? 'scrolled' : 'paginated' })}><option value="paginated"><Trans>Paginated</Trans></option><option value="scrolled"><Trans>Continuous scroll</Trans></option></select></label>
          <label><span><Trans>Paper</Trans></span><select className="tsugi-read-input" value={appearance.tone} onChange={event => change({ ...appearance, tone: event.target.value === 'paper' ? 'paper' : event.target.value === 'light' ? 'light' : 'dark' })}><option value="dark"><Trans>Dark</Trans></option><option value="paper"><Trans>Sepia</Trans></option><option value="light"><Trans>Light</Trans></option></select></label>
          <button type="button" className="tsugi-read-action tsugi-book-reset" onClick={() => change(defaultAppearance)}><Trans>Reset text and layout</Trans></button>
        </> : pages > 0 ? <form onSubmit={event => { event.preventDefault(); const next = Number(new FormData(event.currentTarget).get('page')); if (Number.isInteger(next) && next >= 1 && next <= pages) { send('go', { target: next }); dismissPanel(); } }}>
          <label><span><Trans>Page</Trans></span><input className="tsugi-read-input" type="number" name="page" min={1} max={pages} defaultValue={page} required/></label>
          <button type="submit" className="tsugi-read-action"><Trans>Go to page</Trans></button>
        </form> : <p className="tsugi-book-layout-note"><Trans>This edition uses fixed pages; text and layout cannot be changed.</Trans></p>}
        <ReaderCatSetting compact />
      </div>}
    </aside>}
    {!ready && !error && <p role="status"><Trans>Opening local book…</Trans></p>}
    {error && <p role="alert" className="tsugi-read-error">{error}</p>}
    <div className="tsugi-book-reading-body">
      {origin ? <iframe ref={frame} title={t`Isolated ebook renderer`} sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer" src={new URL('/tsugi-books/index.html', origin).href} onLoad={() => send('hello')}/> : <p role="alert"><Trans>The isolated ebook engine requires a supported Windows build.</Trans></p>}
      <ReadingCat visible={ready && !error && !fullscreen && !closing} pageToken={mascotPage} completedAt={completedAt} />
    </div>
  </section>;
}
