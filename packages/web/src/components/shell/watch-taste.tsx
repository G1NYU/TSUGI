import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { useLingui } from '@lingui/react';
import { FiBookmark, FiCheck, FiMessageSquare, FiSearch } from 'react-icons/fi';
import { useDesktopArea } from '@/lib/desktop-area';
import { readListenJournal, loadReadJournal, type JournalSource } from '@/lib/hosts/shell/taste-journal-media';
import { TsugiMediaIcon } from '@/components/tsugi-brand';
import { askMediaQuestion, supportsMediaPlanner, useMediaPlannerPreference } from '@/lib/media-planner';
import { MediaPlannerKeyMenu } from '@/components/media-planner-key';
import { hasTsugiCommunity, openTsugiCommunity, watchCommunityKey } from '@/lib/hosts/shell/community';
import { readWatchArtworkCandidates } from '@/lib/hosts/shell/watch-artwork';
import { watchResumePresentation } from '@/lib/hosts/shell/watch-presentation';
import { Artwork } from '@/components/media/cards';
import { watchLandscapeSources, watchPosterSources } from '@/lib/watch-poster-pattern';
import { listWatchHistory, listMalAnime, loadAddonMetadata, loadTmdbTitle, type WatchCollectionItem, type WatchHistoryEntry } from '@/lib/hosts/shell/stremio';
import { tasteHistory, tasteJournalDays, tasteKind, tasteKinds, unseenTasteTitles, type TasteKind, type TasteSeed, type TasteTitle } from '@/lib/hosts/shell/watch-taste';
import { loadExactPublicAnime, loadPublicAnimeGenre } from './anime-public-discovery';
import { WatchHype } from './watch-hype';
import { SelectionGlide } from './selection-glide';
import { WatchTasteWave } from './watch-taste-wave';
import { parseTasteCommand, type TasteCommandScope } from './watch-taste-command';
import './watch-taste.css';

type Shelf = { items: TasteTitle[]; seed?: string; failed?: boolean };
type Filter = TasteKind | 'all';
type Medium = 'watch' | 'read' | 'listen';
const media = ['watch','read','listen'] as const;
const mediumLabel = (kind: Medium) => kind === 'read' ? t`Read` : kind === 'listen' ? t`Listen` : t`Watch`;
const deviceActivityKey = (profileId: number) => 'tsugi-taste-device-activity:' + profileId;
type LibraryView = 'library' | 'taste' | 'saved';
type Pick = { item: TasteTitle; kind: TasteKind; seed?: string };
const titleKey = (item: WatchCollectionItem) => JSON.stringify([item.mediaType, item.id]);
const label = (kind: Filter) => kind === 'anime' ? t`Anime` : kind === 'series' ? t`Series` : kind === 'movie' ? t`Movies` : t`All`;
const count = (rows: { medium: Medium }[], medium: Medium) => rows.filter(row => row.medium === medium).length;

function storedDismissals(profileId: number) {
  try {
    const state: unknown = JSON.parse(localStorage.getItem('tsugi-watch-taste-dismissed:' + profileId) ?? 'null');
    return Array.isArray(state) ? state.filter((key): key is string => typeof key === 'string' && key.length <= 512).slice(0, 100) : [];
  } catch { return []; }
}

async function readRelated(profileId: number, kind: TasteKind, seed: TasteSeed, signal: AbortSignal) {
  if (kind !== 'anime') return (await loadTmdbTitle(profileId, kind, seed.id)).related ?? [];
  const genres = seed.malId !== undefined
    ? (await loadExactPublicAnime('mal:' + seed.malId, signal))?.genres
    : (await loadAddonMetadata(profileId, 0, seed.mediaType, seed.id, true)).genres;
  for (const genre of genres?.slice(0, 3) ?? []) {
    if (signal.aborted) return [];
    const items = await loadPublicAnimeGenre(genre, signal);
    if (items.length) return items;
  }
  return [];
}

function JournalFilters({ value, choose, group }: { value: Filter; choose(value: Filter): void; group: string }) {
  return <div className="tsugi-taste-pills" role="group" aria-label={group} data-selection-glide="pill" data-glide-finish="cinematic">
    {(['all','movie','series','anime'] as const).map(kind => <button key={kind} type="button" aria-pressed={kind === value} onClick={() => choose(kind)}>{label(kind)}</button>)}
    <SelectionGlide kind="pill" selection={value} keyboard/>
  </div>;
}

function TasteFlap({value}: {value: number | '–'}) {
  const text = String(value);
  const [frame,setFrame] = React.useState({previous:text,current:text});
  if (frame.current!==text) setFrame({previous:frame.current,current:text});
  const size = Math.max(frame.previous.length,text.length);
  const previous = frame.previous.padStart(size,' ');
  const current = text.padStart(size,' ');
  return <strong className="tsugi-taste-flap">
    <span className="sr-only">{text}</span>
    <span className="tsugi-taste-flap-digits" aria-hidden="true">
      {Array.from(current,(digit,index)=><span className="tsugi-taste-flap-digit" key={index}>
        <span>{digit}</span>
        {previous[index]!==digit && <React.Fragment key={previous[index]+digit}>
          <i data-flap="old-top">{previous[index]}</i><i data-flap="old-bottom">{previous[index]}</i>
          <i data-flap="new-bottom">{digit}</i>
        </React.Fragment>}
      </span>)}
    </span>
  </strong>;
}

const tasteAnswerPreviewLimit = 120;

function TasteAnswer({ answer }: { answer: string }) {
  const [expanded, setExpanded] = React.useState(false);
  const id = React.useId();
  const compact = answer.replace(/\s+/gu, ' ').trim();
  const segments = new Intl.Segmenter().segment(compact);
  const boundary = segments.containing(tasteAnswerPreviewLimit)?.index;
  const canExpand = boundary !== undefined || answer.split("\n").length > 2;
  let preview = compact;
  if (boundary !== undefined) {
    const sentence = new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(compact).containing(0)?.segment.trim();
    const prefix = compact.slice(0, boundary);
    const space = prefix.lastIndexOf(' ');
    preview = sentence && sentence.length <= boundary
      ? sentence
      : (space > boundary / 2 ? prefix.slice(0, space) : prefix).trimEnd() + '…';
  }
  return <div className="tsugi-taste-answer">
    <div role="status">
      <small><Trans>AI answer · Not checked against your library or catalogue</Trans></small>
      <p id={id} dir="auto">{expanded || !canExpand ? answer : preview}</p>
    </div>
    {canExpand && <button type="button" className="tsugi-taste-link" data-focus="own" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(value => !value)}>
      {expanded ? t`Collapse answer` : t`Expand answer`}
    </button>}
  </div>;
}

export function WatchTaste({ profileId, active, hidden, busy, headingId, posterPattern, openTitle, favorites, changeFavorite, openFavorites, openContinue, searchWatch, actions }: {
  profileId: number;
  active: boolean;
  hidden: boolean;
  busy: boolean;
  headingId: string;
  posterPattern?: string;
  openTitle(item: TasteTitle, opener?: HTMLElement): void;
  favorites?: WatchCollectionItem[];
  changeFavorite(item: TasteTitle, enabled: boolean): Promise<boolean>;
  openFavorites(): void;
  openContinue(): void;
  searchWatch(kind: TasteKind, query: string): void;
  actions?: React.ReactNode;
}) {
  const { i18n } = useLingui();
  const desktop = useDesktopArea();
  const [shelves, setShelves] = React.useState<Partial<Record<TasteKind, Shelf>>>({});
  const [history, setHistory] = React.useState<WatchHistoryEntry[]>();
  const [historyFailed, setHistoryFailed] = React.useState(false);
  const [retry, setRetry] = React.useState(0);
  const [showHype, setShowHype] = React.useState(false);
  const hypeRef = React.useRef<HTMLElement>(null);
  const [view, setView] = React.useState<LibraryView>('library');
  const [libraryFilter, setLibraryFilter] = React.useState<Filter>('all');
  const [featuredKey, setFeaturedKey] = React.useState('');
  const [commandScope, setCommandScope] = React.useState<TasteCommandScope>('library');
  const [commandQuery, setCommandQuery] = React.useState('');
  const preference = useMediaPlannerPreference();
  const [asking, setAsking] = React.useState(false);
  const [answer, setAnswer] = React.useState('');
  const [commandStatus, setCommandStatus] = React.useState('');
  const [commandShelf, setCommandShelf] = React.useState<Shelf>();
  const commandFlight = React.useRef<AbortController|null>(null);
  const commandInput = React.useRef<HTMLInputElement>(null);
  const plannerRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!active || hidden) commandFlight.current?.abort();
    return () => commandFlight.current?.abort();
  },[active,hidden]);
  const [communityStatus, setCommunityStatus] = React.useState<'idle'|'opening'|'error'>('idle');
  const libraryRef = React.useRef<HTMLElement>(null);
  const chartRef = React.useRef<HTMLDivElement>(null);
  const [day, setDay] = React.useState(6);
  const [activityFilter, setActivityFilter] = React.useState<Medium | 'all'>('all');
  const [deviceActivity, setDeviceActivity] = React.useState(() => {
    try { return localStorage.getItem(deviceActivityKey(profileId)) === 'on'; } catch { return false; }
  });
  const [deviceSources, setDeviceSources] = React.useState<Partial<Record<'music'|'books'|'manga',JournalSource>>>({});
  const [pickFilter, setPickFilter] = React.useState<Filter>('all');
  const [selected, setSelected] = React.useState('');
  const [dismissed, setDismissed] = React.useState(() => storedDismissals(profileId));
  const [feedback, setFeedback] = React.useState('');
  const journalRef = React.useRef<HTMLElement>(null), builderRef = React.useRef<HTMLElement>(null);
  const language = i18n.locale;
  const artwork = React.useMemo(() => history ? readWatchArtworkCandidates(profileId) : () => [],[profileId,history]);

  React.useEffect(() => {
    if (!active || hidden) return;
    const controller = new AbortController();
    const { signal } = controller;

    async function refresh() {
      setHistoryFailed(false);
      try {
        const [entries, anime] = await Promise.all([listWatchHistory(profileId), listMalAnime(profileId).catch(() => undefined)]);
        if (signal.aborted) return;
        setHistory(entries);
        const seen = tasteHistory(entries, anime?.matches ?? []);
        for (const kind of tasteKinds) {
          void (async () => {
            let shelf: Shelf = { items: [] };
            for (const seed of seen[kind].seeds) {
              if (signal.aborted) return;
              try {
                const results = await readRelated(profileId, kind, seed, signal);
                const items = unseenTasteTitles(kind, results, seen[kind]);
                if (items.length) {
                  shelf = { items, seed: seed.title };
                  break;
                }
              } catch {
                shelf.failed = true;
              }
            }
            if (!signal.aborted) setShelves(previous => ({ ...previous, [kind]: shelf }));
          })();
        }
      } catch {
        if (!signal.aborted) setHistoryFailed(true);
      }
    }

    void refresh();
    return () => controller.abort();
  }, [profileId, active, hidden, retry]);

  React.useEffect(() => {
    if (!active || hidden || !deviceActivity) return;
    let live = true;
    setDeviceSources({music:readListenJournal()});
    for (const source of ['books','manga'] as const) {
      void loadReadJournal(source).then(result => { if (live) setDeviceSources(previous => ({...previous,[source]:result})); });
    }
    return () => { live = false; };
  },[active,hidden,deviceActivity]);

  const now = new Date();
  const weekDays = tasteJournalDays(history ?? [], now);
  const enabledSources=Object.values(deviceSources);
  const localRows = deviceActivity ? enabledSources.flatMap(source => source.rows) : [];
  const days = weekDays.map(({date,entries}, i) => {
    const nextDate = weekDays[i + 1]?.date ?? new Date(now.getFullYear(),now.getMonth(),now.getDate() + 1);
    const watch = entries.map(({kind,entry}) => ({medium:'watch' as const,kind,at:entry.updatedAt,
      key:JSON.stringify([entry.progress.mediaType,entry.progress.itemId,entry.progress.videoId]),title:entry.progress.title,
      detail:entry.progress.episodeTitle, state:entry.progress.completed ? t`Finished` : t`In progress`,
      item:{id:entry.progress.itemId,mediaType:entry.progress.mediaType,name:entry.progress.title},art:artwork(entry.progress),
    }));
    const local = localRows.flatMap((row, index) => row.at !== null && row.at >= +date && row.at < +nextDate ? [{
      medium:row.kind === 'music' ? 'listen' as const : 'read' as const,
      at:row.at,key:'device:' + index,title:row.title,detail:row.subtitle,rowKind:row.kind,
    }] : []);
    return { date, entries:[...watch,...local].sort((a,b) => b.at - a.at) };
  });
  const currentDay = days[day], week = days.reduce((total, date) => total + date.entries.length, 0);
  const max = Math.max(1, ...days.map(date => date.entries.length));
  const metricReady=(kind: Medium)=>kind==='watch' ? !!history : deviceActivity &&
    (kind==='listen' ? deviceSources.music?.status==='ready' :
      deviceSources.books?.status==='ready' || deviceSources.manga?.status==='ready');
  const activity = currentDay.entries.filter(row => activityFilter === 'all' || row.medium === activityFilter);
  const allPicks: Pick[] = tasteKinds.flatMap(kind => {
    const shelf = kind==='anime' && commandShelf ? commandShelf : shelves[kind];
    return shelf?.items.map(item => ({ kind, item, seed:shelf.seed })) ?? [];
  });
  const picks = allPicks.filter(({kind,item}) => (pickFilter === 'all' || pickFilter === kind) && !dismissed.includes(titleKey(item)));
  const index = Math.max(0, picks.findIndex(({item}) => titleKey(item) === selected));
  const pick = picks[index];
  const sameKind = pick ? allPicks.filter(({kind,item}) => kind === pick.kind && !dismissed.includes(titleKey(item))) : [];
  const seedTitle = pick?.seed;
  const saved = pick && favorites?.some(item => titleKey(item) === titleKey(pick.item));
  const pending = !historyFailed && tasteKinds.some(kind => !shelves[kind]);
  const recent = React.useMemo(() => {
    const seen = new Set<string>();
    return [...(history ?? [])].sort((a,b) => b.updatedAt-a.updatedAt).flatMap(({progress,updatedAt}) => {
      const kind = tasteKind(progress.mediaType,progress.itemId);
      const item = {id:progress.itemId,mediaType:progress.mediaType,name:progress.title};
      const key = titleKey(item);
      if (!kind || seen.has(key)) return [];
      seen.add(key);
      return [{item,kind,key,art:artwork(progress),detail:progress.episodeTitle,progress,updatedAt}];
    }).slice(0,12);
  },[history,artwork]);
  const featured = recent.find(({key})=>key===featuredKey) ?? recent[0];
  const featuredArt = featured?.art ?? [];
  const featuredResume=featured ? watchResumePresentation(featured.progress) : undefined;
  const featuredPercent=featured?.progress.completed ? 100 : featuredResume?.percent;
  const featuredDate=featured && Number.isFinite(featured.updatedAt)
    ? new Date(featured.updatedAt).toLocaleDateString(language,{day:'numeric',month:'short'}) : undefined;
  const remainingMinutes=featuredResume?.remainingMinutes;
  const discussionKey = featured ? watchCommunityKey(featured.kind,featured.item.id) : undefined;
  const hasDiscussion = discussionKey !== undefined && hasTsugiCommunity(discussionKey);
  const hasWelcome = hasTsugiCommunity('welcome');
  const libraryRows = view==='saved'
    ? (favorites ?? []).flatMap(item=>{
        const kind=tasteKind(item.mediaType,item.id);
        return kind ? [{item,kind,key:titleKey(item),art:[],detail:undefined}] : [];
      }) : recent;
  const visibleLibrary = libraryRows.filter(({kind}) => libraryFilter==='all'||kind===libraryFilter).slice(0,view==='library'?9:6);
  const scopeOptions: {scope:TasteCommandScope;title:string;ready:boolean}[] = [
    {scope:'library',title:t`My Library`,ready:!!desktop?.openLibrarySearch},
    {scope:'movie',title:t`Movies`,ready:true},
    {scope:'series',title:t`Series`,ready:true},
    {scope:'anime',title:t`Anime`,ready:true},
    {scope:'music',title:t`Music`,ready:!!desktop?.openMusicSearch},
    {scope:'manga',title:t`Manga`,ready:!!desktop?.openMangaSeriesSearch},
    {scope:'books',title:t`Books`,ready:!!desktop?.openBooks && !!desktop?.openLibrarySearch},
    {scope:'light-novels',title:t`Light Novels`,ready:!!desktop?.openNovelSeriesSearch},
  ];
  const commandIntent = parseTasteCommand(commandQuery,commandScope);
  async function ask(question: string) {
    if (!supportsMediaPlanner()) { setCommandStatus(t`AI questions aren’t available in this build. You can still search for a title.`); return; }
    if (!preference.key) { setCommandStatus(t`Add an AI key in AI settings to answer questions. Title search doesn’t need a key.`); return; }
    const questionDomain = commandScope === 'library' ? 'media' : commandScope === 'movie' ? 'movies' : commandScope;
    commandFlight.current?.abort();
    const request = new AbortController();
    commandFlight.current = request;
    setAsking(true); setAnswer(''); setCommandStatus('');
    try {
      const result = await askMediaQuestion({domain:questionDomain,question,preference,signal:request.signal});
      if (request.signal.aborted) return;
      if (result.status === 'answered') setAnswer(result.answer);
      else setCommandStatus(result.status === 'out-of-scope' ? t`Ask about the selected media category.` : t`The AI provider could not answer. Check your key or try again.`);
    } catch { if (!request.signal.aborted) setCommandStatus(t`Could not get an answer. Try again.`); }
    finally { setAsking(false); }
  }
  async function runCommand(event: React.FormEvent) {
    event.preventDefault();
    if (!commandQuery.trim() || busy || asking) return;
    const intent = commandIntent;
    commandFlight.current?.abort();
    setCommandStatus(''); setAnswer('');
    if (intent.kind==='question') { await ask(intent.question); return; }
    if (intent.kind==='continue') { openContinue(); return; }
    if (intent.kind==='library' && desktop?.openLibrarySearch) { desktop.openLibrarySearch(); return; }
    if (intent.kind==='mix' && desktop?.openMusicMix) { desktop.openMusicMix(intent.prompt); return; }
    if (intent.kind==='double-feature') {
      setView('taste');
      requestAnimationFrame(()=>{
        const panel = plannerRef.current?.querySelector('details');
        if (!panel) return;
        panel.open=true;
        panel.scrollIntoView({block:'nearest'});
        panel.querySelector('input')?.focus({preventScroll:true});
      });
      return;
    }
    if (intent.kind==='related-anime') {
      const match = history?.find(({progress,importedStremio})=>!importedStremio && progress.completed &&
        tasteKind(progress.mediaType,progress.itemId)==='anime' &&
        progress.title.normalize('NFKC').toLowerCase()===intent.title.toLowerCase());
      const seed = match && tasteHistory([match],[]).anime.seeds[0];
      if (!seed) {
        setCommandStatus(t`This works with a supported anime you finished in Watch. Search Anime by title to find something else.`);
        return;
      }
      const task=new AbortController();
      commandFlight.current=task;
      setCommandStatus(t`Looking for related anime…`);
      try {
        const results=unseenTasteTitles('anime',await readRelated(profileId,'anime',seed,task.signal),tasteHistory(history??[],[]).anime);
        if(task.signal.aborted)return;
        if(!results.length){setCommandStatus(t`No related catalogue titles found.`);return;}
        setCommandShelf({items:results,seed:seed.title});
        setPickFilter('anime');setSelected('');setFeedback('');setCommandStatus('');
        showLibrary('taste');
      }catch{if(!task.signal.aborted)setCommandStatus(t`Couldn’t load related anime. Try again.`);}
      return;
    }
    if (intent.kind==='search') {
      const {scope,query}=intent;
      if (!scopeOptions.some(option=>option.scope===scope && option.ready)) {
        setCommandStatus(t`This search is not available in the current workspace.`);return;
      }
      if(scope==='music')desktop?.openMusicSearch?.(query);
      else if(scope==='manga')desktop?.openMangaSeriesSearch?.(query);
      else if(scope==='light-novels')desktop?.openNovelSeriesSearch?.(query);
      else if(scope==='books')desktop?.openLibrarySearch?.(query,'book');
      else if(scope==='library')desktop?.openLibrarySearch?.(query);
      else searchWatch(scope,query);
      return;
    }
    setCommandStatus(t`Try a title, a media question, or one of the example commands.`);
  }
  async function openDiscussion(key: string) {
    if (!hasTsugiCommunity(key)) return;
    setCommunityStatus('opening');
    try { await openTsugiCommunity(key); setCommunityStatus('idle'); }
    catch { setCommunityStatus('error'); }
  }

  const dateText = currentDay.date.toLocaleDateString(language, { day:'numeric', month:'long', weekday:'long' });

  function jump(node: HTMLElement | null) {
    node?.focus({ preventScroll:true });
    node?.scrollIntoView({ block:'start' });
  }

  function openHype() {
    setShowHype(true);
    requestAnimationFrame(() => jump(hypeRef.current));
  }
  function showLibrary(next: LibraryView) {
    setView(next);
    requestAnimationFrame(() => jump(next==='taste' ? builderRef.current : libraryRef.current));
  }

  function toggleDeviceActivity() {
    try { localStorage.setItem(deviceActivityKey(profileId),deviceActivity ? 'off' : 'on'); } catch { /* Session choice still applies. */ }
    if (deviceActivity && activityFilter !== 'watch') setActivityFilter('all');
    if (!deviceActivity) setDeviceSources({});
    setDeviceActivity(!deviceActivity);
  }

  function browse(step: number) {
    const next = picks[(index + step + picks.length) % picks.length];
    if (next) { setSelected(titleKey(next.item)); setFeedback(''); }
  }

  function storeDismissals(next: string[], message: string) {
    setDismissed(next);
    try {
      localStorage.setItem('tsugi-watch-taste-dismissed:' + profileId, JSON.stringify(next));
      setFeedback(message);
    } catch { setFeedback(t`This change applies until you close the journal.`); }
  }

  return <section className="tsugi-taste" data-ui="watch-taste" aria-labelledby={headingId} hidden={hidden} inert={hidden}>
    <div className="tsugi-taste-topline"><nav aria-label={t`Journal sections`}>
      <button type="button" onClick={()=>jump(journalRef.current)}><Trans>Daily</Trans></button>
      <button type="button" onClick={openHype}><Trans>Hype</Trans></button>
    </nav><time dateTime={currentDay.date.toISOString()}>{dateText}</time><MediaPlannerKeyMenu disabled={busy} questions/></div>

    <section className="tsugi-taste-hero" ref={journalRef} tabIndex={-1} aria-label={t`Daily watch journal`}>
      <div className="tsugi-taste-hero-art" aria-hidden="true">
        <img src="/design/watch/watch-taste-waterfront.webp" alt="" draggable={false}/>
        {!!featuredArt.length && <Artwork key={featured?.key} src={featuredArt} alt="" eager highPriority className="tsugi-taste-featured-backdrop"/>}
      </div>
      <div className="tsugi-taste-hero-copy" key={featured?.key ?? 'empty'} data-taste-stage>
        <p className="tsugi-taste-eyebrow"><Trans>Featured from your history</Trans></p>
        <h2>{featured?.item.name ?? t`Your viewing journal`}</h2>
        <p className="tsugi-taste-muted">{featured ? featured.detail ?? label(featured.kind) : historyFailed
          ? t`Watch activity could not be refreshed.` : history ? t`Titles appear here after you watch them.` : t`Loading watch activity…`}</p>
        <div className="tsugi-taste-actions">
          <button type="button" data-primary onClick={()=>showLibrary('library')}><Trans>Browse library</Trans></button>
          {featured && <button type="button" disabled={busy} onClick={event=>openTitle(featured.item,event.currentTarget)}><Trans>Featured details</Trans></button>}
        </div>
        {featuredPercent!==undefined && <div className="tsugi-taste-signal">
          <span><Trans>Watch progress</Trans></span><progress aria-label={t`Watch progress`} value={featuredPercent} max={100}/>
        </div>}
      </div>
      <div className="tsugi-taste-stream">
        <header className="tsugi-taste-section-head"><h3><Trans>Featured activity</Trans></h3><small><Trans>Watch history</Trans></small></header>
        {featured ? <dl>
          <div><dt><Trans>Status</Trans></dt><dd>{featured.progress.completed ? t`Finished` : t`In progress`}</dd></div>
          {featuredDate && <div><dt><Trans>Last recorded</Trans></dt><dd>{featuredDate}</dd></div>}
          <div><dt><Trans>Media type</Trans></dt><dd>{label(featured.kind)}</dd></div>
          {!featured.progress.completed && remainingMinutes!==undefined && <div><dt><Trans>Time left</Trans></dt><dd><Trans>{remainingMinutes} min left</Trans></dd></div>}
        </dl> : <p className="tsugi-taste-muted"><Trans>Nothing recorded yet.</Trans></p>}
        {recent.length > 0 && <><p className="tsugi-taste-eyebrow"><Trans>Recently watched</Trans></p><div className="tsugi-taste-hero-queue" role="group" aria-label={t`Select a featured title`}>
          {recent.slice(0,3).map(row=><button type="button" key={row.key} aria-label={row.item.name} aria-pressed={featured?.key===row.key} onClick={()=>{setFeaturedKey(row.key);setCommunityStatus('idle');}}>
            <span className="tsugi-taste-queue-art"><Artwork src={watchLandscapeSources(row.item,posterPattern,...row.art)} alt="" eager standIn={row.item.name}/></span>
          </button>)}
        </div></>}
      </div>
    </section>

    <section className="tsugi-taste-command tsugi-taste-panel" aria-label={t`TSUGI Command`}>
      <header className="tsugi-taste-section-head"><h2><Trans>TSUGI Command</Trans></h2><small><Trans>Search a title or ask a question</Trans></small></header>
      <form className="tsugi-taste-command-form" onSubmit={event=>void runCommand(event)}>
        <select aria-label={t`Search in`} value={commandScope} onChange={event=>setCommandScope(event.target.value as TasteCommandScope)}>
          {scopeOptions.map(({scope,title,ready})=><option key={scope} value={scope} disabled={!ready}>{title}</option>)}
        </select>
        <input ref={commandInput} aria-label={t`Search or ask`} type="search" maxLength={200} value={commandQuery} placeholder={t`Enter a title or ask about media`} onChange={event=>setCommandQuery(event.target.value)}/>
        <button type="submit" className="tsugi-taste-link" disabled={busy||asking||!commandQuery.trim()}><FiSearch aria-hidden/>{asking ? t`Asking…` : commandIntent.kind==='question' ? t`Ask AI` : t`Search`}</button>
      </form>
      <p className="tsugi-taste-muted"><Trans>Try “What did I leave unfinished?”, “Make a mix”, or “Find anime like” followed by a title you’ve finished. Local books stay on this device.</Trans></p>
      {supportsMediaPlanner() && <p className="tsugi-taste-muted"><Trans>Press Enter to search or ask. Questions go to your configured AI provider. Your library and activity are not shared.</Trans></p>}
      {answer && <TasteAnswer answer={answer}/>}
      {commandStatus && <p className="tsugi-taste-muted" role="status">{commandStatus}</p>}
    </section>

    <div className="tsugi-taste-columns">
      <div className="tsugi-taste-stack">
        <section className="tsugi-taste-metrics tsugi-taste-panel" aria-label={t`Library and activity`}>
          <header className="tsugi-taste-section-head"><h2><Trans>Library &amp; activity</Trans></h2><small>{day===6 ? t`Today` : dateText}</small></header>
          <div className="tsugi-taste-meter-grid">
            <div className="tsugi-taste-meter"><TasteFlap value={history ? currentDay.entries.length : '–'}/><small><Trans>Recorded updates</Trans></small></div>
            {media.map(kind=><div key={kind} className="tsugi-taste-meter" data-kind={kind}>
              <TasteFlap value={metricReady(kind) ? count(currentDay.entries,kind) : '–'}/><small>{mediumLabel(kind)}</small>
            </div>)}
          </div>
        </section>
        <section className="tsugi-taste-media tsugi-taste-panel" ref={libraryRef} tabIndex={-1} aria-label={t`Media library`}>
          <header className="tsugi-taste-section-head"><h2><Trans>Media library</Trans></h2>
            {desktop?.openLibrarySearch && <button type="button" className="tsugi-taste-link" onClick={()=>desktop.openLibrarySearch?.()}><Trans>Search My Library</Trans></button>}
          </header>
          <div className="tsugi-taste-library-controls">
            <JournalFilters value={view==='taste'?pickFilter:libraryFilter} choose={kind=>{if(view==='taste'){setPickFilter(kind);setSelected('');setFeedback('');}else setLibraryFilter(kind);}} group={view==='taste'?t`Filter suggestions`:t`Filter media`}/>
            <div className="tsugi-taste-library-tabs" role="group" aria-label={t`Library views`} data-selection-glide="pill" data-glide-finish="cinematic">
              <button type="button" aria-pressed={view==='library'} onClick={()=>setView('library')}><Trans>Library</Trans></button>
              <button type="button" aria-pressed={view==='taste'} onClick={()=>setView('taste')}><Trans>Taste Builder</Trans></button>
              <button type="button" aria-pressed={view==='saved'} onClick={()=>setView('saved')}><Trans>Saved picks</Trans></button>
              <SelectionGlide kind="pill" selection={view} keyboard/>
            </div>
          </div>
          {view!=='taste' && <>
            {visibleLibrary.length>0 ? <div className="tsugi-taste-library-grid" key={view+':'+libraryFilter} data-taste-results>
              {visibleLibrary.map(row=><button type="button" key={row.key} className="tsugi-taste-library-card" disabled={busy} onClick={event=>openTitle(row.item,event.currentTarget)}>
                <span className="tsugi-taste-library-art"><Artwork src={watchLandscapeSources(row.item,posterPattern,...row.art,...watchPosterSources(row.item,posterPattern))} alt="" standIn={<FiBookmark aria-hidden/>}/></span>
                <strong>{row.item.name}</strong><small>{row.detail ?? label(row.kind)}</small>
              </button>)}
            </div> : <p className="tsugi-taste-muted" role="status">{view==='saved' ? t`No saved picks in this view.` : t`No watched titles in this view yet.`}</p>}
            {view==='saved' && <button type="button" className="tsugi-taste-link" onClick={openFavorites}><Trans>Open Favorites</Trans></button>}
          </>}
          {view==='taste' && <section className="tsugi-taste-builder" data-taste-results ref={builderRef} tabIndex={-1} aria-label={t`Taste Builder`}>
      <header className="tsugi-taste-section-head"><h2><Trans>Taste Builder</Trans></h2>
        {picks.length > 1 && <div className="tsugi-taste-pagination">
          <span aria-live="polite">{index + 1} / {picks.length}</span>
          <button type="button" className="tsugi-taste-link" onClick={() => browse(1)}><Trans>Next pick</Trans></button>
        </div>}
      </header>
      {(historyFailed || tasteKinds.some(kind => shelves[kind]?.failed)) && <div className="tsugi-taste-loading">
        <p role="status" className="tsugi-taste-muted"><Trans>Some suggestions could not be refreshed.</Trans></p>
        <button type="button" className="tsugi-read-action" disabled={busy} onClick={() => setRetry(value => value + 1)}><Trans>Try again</Trans></button>
      </div>}
      {pick ? <article className="tsugi-taste-pick" data-taste-shelf={pick.kind}>
        <div className="tsugi-taste-pick-art"><Artwork key={titleKey(pick.item)} src={watchLandscapeSources(pick.item,posterPattern,pick.item.background,...watchPosterSources(pick.item,posterPattern))} alt="" eager/></div>
        <div className="tsugi-taste-pick-copy">
          <p className="tsugi-taste-kicker" data-kind={pick.kind}>{label(pick.kind)}{pick.item.releaseInfo?.match(/^\d{4}/)?.[0] && ' · ' + pick.item.releaseInfo.slice(0,4)}</p>
          <h3 aria-live="polite"><button type="button" disabled={busy} onClick={event => openTitle(pick.item,event.currentTarget)}>{pick.item.name}</button></h3>
          {seedTitle && <p className="tsugi-taste-reason"><Trans>Because you watched {seedTitle}</Trans></p>}
          {pick.item.description && <p className="tsugi-taste-description">{pick.item.description}</p>}
          <div className="tsugi-taste-actions">
            <button type="button" data-primary disabled={busy} onClick={event => openTitle(pick.item,event.currentTarget)}><Trans>Open title</Trans></button>
            <button type="button" className="tsugi-taste-morph" aria-label={saved ? t`Saved` : t`Save`} aria-pressed={!!saved} disabled={busy || !favorites} onClick={() => {
              void changeFavorite(pick.item,!saved).then(ok => { if (ok) setFeedback(saved ? t`Removed from Favorites.` : t`Saved to Favorites.`); });
            }}><span data-save-label="save" aria-hidden="true"><FiBookmark/><Trans>Save</Trans></span>
              <span data-save-label="saved" aria-hidden="true"><FiCheck/><Trans>Saved</Trans></span></button>
            <button type="button" disabled={busy || sameKind.length < 2} onClick={() => {
              const next = sameKind[(sameKind.findIndex(({item}) => titleKey(item) === titleKey(pick.item)) + 1) % sameKind.length];
              setPickFilter(pick.kind); setSelected(titleKey(next.item)); setFeedback('');
            }}><Trans>Another pick</Trans></button>
            <button type="button" disabled={busy} onClick={() => {
              storeDismissals([titleKey(pick.item),...dismissed].slice(0,100),t`Suggestion dismissed.`);
              if (picks.length === 1) jump(builderRef.current);
            }}><Trans>Dismiss</Trans></button>
          </div>
        </div>
      </article> : <p className="tsugi-taste-muted" role="status">{pending
        ? t`Finding suggestions from your watch history…`
        : allPicks.some(({kind}) => pickFilter === 'all' || pickFilter === kind) ? t`No more suggestions in this category.`
        : t`Suggestions appear when a title you’ve finished has matches in the catalogue.`}</p>}
      <p className="tsugi-taste-feedback" role="status">{feedback}</p>
      {!!dismissed.length && <button type="button" className="tsugi-taste-link" onClick={() => {
        storeDismissals([],t`Dismissed suggestions restored.`);
        jump(builderRef.current);
      }}><Trans>Restore dismissed</Trans></button>}
      <div className="tsugi-taste-planner" ref={plannerRef}>{actions}</div>
    </section>}
        </section>
      </div>
      <div className="tsugi-taste-stack">
      <section className="tsugi-taste-panel" aria-label={t`Activity`}>
        <header className="tsugi-taste-section-head"><h2><Trans>Activity</Trans></h2>
          <div className="tsugi-taste-pills" role="group" aria-label={t`Filter activity`}>
            {(['all',...media] as const).map(kind => <button key={kind} type="button" aria-pressed={kind===activityFilter} onClick={() => setActivityFilter(kind)}>{kind==='all'?label('all'):mediumLabel(kind)}</button>)}
          </div>
        </header>
        <div className="tsugi-taste-daily-title">
          <h3>{day===6 ? t`Today` : dateText}</h3>
          {day!==6 && <button type="button" className="tsugi-taste-link" onClick={()=>{
            setDay(6);
            requestAnimationFrame(()=>chartRef.current?.querySelector<HTMLButtonElement>('button[aria-pressed=true]')?.focus({preventScroll:true}));
          }}><Trans>Back to today</Trans></button>}
        </div>
        <div className="tsugi-taste-device">
          <button type="button" className="tsugi-taste-link" aria-pressed={deviceActivity} onClick={toggleDeviceActivity}>
            {deviceActivity ? t`Hide device activity` : t`Include Read & Listen`}
          </button>
          <p className="tsugi-taste-muted">{deviceActivity ? t`Read and Listen are from this device, not this Watch profile.` : t`Show local reading and listening activity from this device.`}</p>
          {deviceActivity && enabledSources.some(source=>source.status === 'unavailable') && <p className="tsugi-taste-muted" role="status"><Trans>Some device activity is unavailable.</Trans></p>}
          {deviceActivity && enabledSources.some(source=>source.status === 'disabled') && <p className="tsugi-taste-muted"><Trans>Listening history is off in Music settings.</Trans></p>}
        </div>
        {historyFailed && <p className="tsugi-taste-muted" role="status"><Trans>Watch activity could not be refreshed.</Trans></p>}
        {!history && !historyFailed && <p className="tsugi-taste-muted" role="status"><Trans>Loading watch activity…</Trans></p>}
        {(history || localRows.length > 0) && (activity.length === 0
          ? <p className="tsugi-taste-muted">{!deviceActivity && (activityFilter==='read'||activityFilter==='listen') ? t`Include device activity to see these updates.` : t`No recorded updates for this day.`}</p>
          : <ul className="tsugi-taste-activity">{activity.map(row => {
            const stamp = new Date(row.at);
            const open = 'item' in row ? (event: React.MouseEvent<HTMLButtonElement>) => openTitle(row.item,event.currentTarget)
              : row.rowKind==='music' ? desktop?.openMusic : row.rowKind==='book' ? desktop?.openBooks : desktop?.openManga;
            const content = <>
              <time dateTime={stamp.toISOString()}>{stamp.toLocaleTimeString(language,{hour:'numeric',minute:'2-digit'})}</time>
              <span className="tsugi-taste-row-art"><TsugiMediaIcon area={row.medium==='watch'?'video':row.medium==='listen'?'music':'read'}/>
                {'item' in row && <Artwork src={[...watchPosterSources(row.item,posterPattern),...row.art]} alt=""/>}</span>
              <span className="tsugi-taste-row-copy"><small>{'kind' in row ? label(row.kind) : mediumLabel(row.medium)}</small><b>{row.title}</b>{row.detail && <span>{row.detail}</span>}
                {'state' in row && <span>{row.state}</span>}</span>
            </>;
            return <li key={row.key}>{open ? <button type="button" data-kind={row.medium} className="tsugi-taste-row" disabled={busy} onClick={open}>{content}</button>
              : <div data-kind={row.medium} className="tsugi-taste-row">{content}</div>}</li>;
          })}</ul>)}
      </section>
      <aside className="tsugi-taste-week tsugi-taste-panel" aria-label={t`This week`}>
        <header className="tsugi-taste-section-head"><h2><Trans>This week</Trans></h2><span><Trans>Last 7 days</Trans></span></header>
        <div className="tsugi-taste-week-count"><strong>{history ? week : '–'}</strong><span><Trans>Recorded updates</Trans></span></div>
        <div className="tsugi-taste-chart" ref={chartRef}>{days.map(({date,entries}, i) => {
          const dayLabel = date.toLocaleDateString(language,{weekday:'long',month:'short',day:'numeric'});
          const updates = entries.length;
          const known=!!history || updates>0;
          return <button key={+date} type="button" aria-pressed={i===day} aria-label={known?t`${dayLabel}: ${updates} recorded updates`:dayLabel} onClick={() => setDay(i)}>
            <span className="tsugi-taste-bar" aria-hidden="true">{media.map(kind => <i key={kind} data-kind={kind} style={{height:(count(entries,kind) / max * 100) + '%'}}/>)}</span>
            <span>{date.toLocaleDateString(language,{weekday:'short'})}</span>
          </button>;
        })}</div>
        <div className="tsugi-taste-note">
          <h3><Trans>Taste notes</Trans></h3>
          <p>{seedTitle ? t`Explore what connects to ${seedTitle}.` : t`Finish a title to start shaping what shows up here.`}</p>
          <button type="button" className="tsugi-taste-link" onClick={()=>showLibrary('taste')}><Trans>Explore your picks</Trans></button>
        </div>
      </aside>
      </div>
    </div>

    <section className="tsugi-taste-community tsugi-taste-panel" aria-label={t`TSUGI Community`}>
      <header className="tsugi-taste-section-head"><h2><Trans>TSUGI Community</Trans></h2></header>
      <div className="tsugi-taste-community-info">
        <FiMessageSquare className="tsugi-taste-community-glyph" aria-hidden="true"/>
        <h3><Trans>Join the discussion</Trans></h3>
        <p className="tsugi-taste-muted">{hasDiscussion ? t`Read the public discussion and sign in with GitHub to reply in the community window.` : featured
          ? t`No in-app discussion for this title yet.` : t`Watch a title to find its discussion here.`}</p>
        <div className="tsugi-taste-actions">
          {hasDiscussion && discussionKey && <button type="button" data-primary disabled={communityStatus==='opening'} onClick={()=>void openDiscussion(discussionKey)}><Trans>Open discussion</Trans></button>}
          {hasWelcome && <button type="button" disabled={communityStatus==='opening'} onClick={()=>void openDiscussion('welcome')}><Trans>Open community welcome</Trans></button>}
          {!showHype && <button type="button" onClick={openHype}><Trans>Explore Hype</Trans></button>}
        </div>
        {communityStatus==='error' && <p role="status"><Trans>Couldn’t open the discussion. Try again.</Trans></p>}
      </div>
      {showHype && <section className="tsugi-hype" ref={hypeRef} tabIndex={-1} aria-label={t`Hype`}>
        {active && !hidden && <WatchHype key={profileId} profileId={profileId} history={history} historyFailed={historyFailed} refresh={()=>setRetry(value=>value+1)} manga={localRows}/>}
      </section>}
    </section>
    <WatchTasteWave state={asking?'asking':answer?'answer':preference.key?'ready':'standby'} onOpen={()=>jump(commandInput.current)}/>
  </section>;
}
