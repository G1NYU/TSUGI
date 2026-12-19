import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { useLingui } from '@lingui/react';
import { FiBookmark } from 'react-icons/fi';
import { useDesktopArea } from '@/lib/desktop-area';
import { readListenJournal, loadReadJournal, type JournalSource } from '@/lib/hosts/shell/taste-journal-media';
import { TsugiMediaIcon } from '@/components/tsugi-brand';
import { MediaPlannerKeyMenu } from '@/components/media-planner-key';
import { readWatchArtworkCandidates } from '@/lib/hosts/shell/watch-artwork';
import { Artwork } from '@/components/media/cards';
import { watchLandscapeSources, watchPosterSources } from '@/lib/watch-poster-pattern';
import { listWatchHistory, listMalAnime, loadAddonMetadata, loadTmdbTitle, type WatchCollectionItem, type WatchHistoryEntry } from '@/lib/hosts/shell/stremio';
import { tasteHistory, tasteJournalDays, tasteKinds, unseenTasteTitles, type TasteKind, type TasteSeed, type TasteTitle } from '@/lib/hosts/shell/watch-taste';
import { loadExactPublicAnime, loadPublicAnimeGenre } from './anime-public-discovery';
import { WatchHype } from './watch-hype';
import './watch-taste.css';

type Shelf = { items: TasteTitle[]; seed?: string; failed?: boolean };
type Filter = TasteKind | 'all';
type Medium = 'watch' | 'read' | 'listen';
const media = ['watch','read','listen'] as const;
const mediumLabel = (kind: Medium) => kind === 'read' ? t`Read` : kind === 'listen' ? t`Listen` : t`Watch`;
const deviceActivityKey = (profileId: number) => 'tsugi-taste-device-activity:' + profileId;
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
  return <div className="tsugi-taste-pills" role="group" aria-label={group}>
    {(['all', ...tasteKinds] as const).map(kind => <button key={kind} type="button" aria-pressed={kind === value} onClick={() => choose(kind)}>{label(kind)}</button>)}
  </div>;
}

export function WatchTaste({ profileId, active, hidden, busy, headingId, posterPattern, openTitle, favorites, changeFavorite, openFavorites, actions }: {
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
  const [day, setDay] = React.useState(6);
  const [activityFilter, setActivityFilter] = React.useState<Medium | 'all'>('all');
  const [deviceActivity, setDeviceActivity] = React.useState(() => {
    try { return localStorage.getItem(deviceActivityKey(profileId)) === 'on'; } catch { return false; }
  });
  const [deviceSources, setDeviceSources] = React.useState<JournalSource[]>([]);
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
    setDeviceSources([readListenJournal()]);
    for (const source of ['books','manga'] as const) {
      void loadReadJournal(source).then(result => { if (live) setDeviceSources(previous => [...previous,result]); });
    }
    return () => { live = false; };
  },[active,hidden,deviceActivity]);

  const now = new Date();
  const weekDays = tasteJournalDays(history ?? [], now);
  const localRows = deviceActivity ? deviceSources.flatMap(source => source.rows) : [];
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
  const activity = currentDay.entries.filter(row => activityFilter === 'all' || row.medium === activityFilter);
  const allPicks: Pick[] = tasteKinds.flatMap(kind => shelves[kind]?.items.map(item => ({ kind, item, seed: shelves[kind]?.seed })) ?? []);
  const picks = allPicks.filter(({kind,item}) => (pickFilter === 'all' || pickFilter === kind) && !dismissed.includes(titleKey(item)));
  const index = Math.max(0, picks.findIndex(({item}) => titleKey(item) === selected));
  const pick = picks[index];
  const sameKind = pick ? allPicks.filter(({kind,item}) => kind === pick.kind && !dismissed.includes(titleKey(item))) : [];
  const seedTitle = pick?.seed;
  const saved = pick && favorites?.some(item => titleKey(item) === titleKey(pick.item));
  const pending = !historyFailed && tasteKinds.some(kind => !shelves[kind]);
  const dateText = currentDay.date.toLocaleDateString(language, { day:'numeric', month:'long', weekday:'long' });

  function jump(node: HTMLElement | null) {
    node?.focus({ preventScroll:true });
    node?.scrollIntoView({ block:'start' });
  }

  function openSection(hype: boolean, ref: React.RefObject<HTMLElement | null>) {
    if (showHype === hype) { jump(ref.current); return; }
    setShowHype(hype);
    requestAnimationFrame(() => jump(ref.current));
  }

  function toggleDeviceActivity() {
    try { localStorage.setItem(deviceActivityKey(profileId),deviceActivity ? 'off' : 'on'); } catch { /* Session choice still applies. */ }
    if (deviceActivity && activityFilter !== 'watch') setActivityFilter('all');
    if (!deviceActivity) setDeviceSources([]);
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
      <button type="button" onClick={() => openSection(false,journalRef)}><Trans>Daily</Trans></button>
      <button type="button" onClick={() => openSection(false,builderRef)}><Trans>Taste Builder</Trans></button>
      <button type="button" aria-current={showHype ? 'page' : undefined} onClick={() => openSection(true,hypeRef)}><Trans>Hype</Trans></button>
      <button type="button" onClick={openFavorites}><FiBookmark aria-hidden/><Trans>Saved</Trans></button>
      </nav>{!showHype && <><time dateTime={currentDay.date.toISOString()}>{dateText}</time><MediaPlannerKeyMenu disabled={busy}/></>}</div>

    {showHype && <section className="tsugi-hype" ref={hypeRef} tabIndex={-1} aria-label={t`Hype`}>
      {active && !hidden && <WatchHype key={profileId} profileId={profileId} history={history} historyFailed={historyFailed} refresh={() => setRetry(value => value + 1)} manga={localRows}/>}
    </section>}
    <div hidden={showHype}>
    <section className="tsugi-taste-hero" ref={journalRef} tabIndex={-1} aria-label={t`Daily watch journal`}>
      <div className="tsugi-taste-hero-art" aria-hidden="true"><img src="/design/watch/watch-taste-waterfront.webp" alt="" draggable={false}/></div>
      <div className="tsugi-taste-summary">
        <div className="tsugi-taste-daily-title">
          <h2>{day === 6 ? t`Today` : currentDay.date.toLocaleDateString(language,{day:'numeric',month:'short'})}</h2>
          {day !== 6 && <button type="button" className="tsugi-taste-link" onClick={() => setDay(6)}><Trans>Back to today</Trans></button>}
        </div>
        <p className="tsugi-taste-total"><strong>{history ? currentDay.entries.length : '–'}</strong> <span><Trans>Activity updates</Trans></span></p>
        <p className="tsugi-taste-muted"><Trans>Your latest progress and plays.</Trans></p>
        <div className="tsugi-taste-stack" aria-hidden="true">{media.map(kind => <i key={kind} data-kind={kind} style={{flex:count(currentDay.entries,kind)}}/>)}</div>
        <dl>{media.map(kind => <div data-kind={kind} key={kind}><dt><TsugiMediaIcon area={kind==='watch'?'video':kind==='listen'?'music':'read'}/>{mediumLabel(kind)}</dt><dd>{history && (kind === 'watch' || deviceActivity) ? count(currentDay.entries,kind) : '–'}</dd></div>)}</dl>
      </div>
    </section>

    <div className="tsugi-taste-columns">
      <section aria-label={t`Activity`}>
        <header className="tsugi-taste-section-head"><h2><Trans>Activity</Trans></h2>
          <div className="tsugi-taste-pills" role="group" aria-label={t`Filter activity`}>
            {(['all',...media] as const).map(kind => <button key={kind} type="button" aria-pressed={kind===activityFilter} onClick={() => setActivityFilter(kind)}>{kind==='all'?label('all'):mediumLabel(kind)}</button>)}
          </div>
        </header>
        <div className="tsugi-taste-device">
          <button type="button" className="tsugi-taste-link" aria-pressed={deviceActivity} onClick={toggleDeviceActivity}>
            {deviceActivity ? t`Hide device activity` : t`Include Read & Listen`}
          </button>
          <p className="tsugi-taste-muted">{deviceActivity ? t`Read and Listen are from this device, not this Watch profile.` : t`Show local reading and listening activity from this device.`}</p>
          {deviceActivity && deviceSources.some(source=>source.status === 'unavailable') && <p className="tsugi-taste-muted" role="status"><Trans>Some device activity is unavailable.</Trans></p>}
          {deviceActivity && deviceSources.some(source=>source.status === 'disabled') && <p className="tsugi-taste-muted"><Trans>Listening history is off in Music settings.</Trans></p>}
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
      <aside className="tsugi-taste-week" aria-label={t`This week`}>
        <header className="tsugi-taste-section-head"><h2><Trans>This week</Trans></h2><span><Trans>Last 7 days</Trans></span></header>
        <div className="tsugi-taste-week-count"><strong>{history ? week : '–'}</strong><span><Trans>Recorded updates</Trans></span></div>
        <div className="tsugi-taste-chart">{days.map(({date,entries}, i) => {
          const dayLabel = date.toLocaleDateString(language,{weekday:'long',month:'short',day:'numeric'});
          const updates = entries.length;
          return <button key={+date} type="button" aria-pressed={i===day} aria-label={t`${dayLabel}: ${updates} recorded updates`} onClick={() => setDay(i)}>
            <span className="tsugi-taste-bar" aria-hidden="true">{media.map(kind => <i key={kind} data-kind={kind} style={{height:(count(entries,kind) / max * 100) + '%'}}/>)}</span>
            <span>{date.toLocaleDateString(language,{weekday:'short'})}</span>
          </button>;
        })}</div>
        <div className="tsugi-taste-note">
          <h3><Trans>Taste notes</Trans></h3>
          <p>{seedTitle ? t`Explore what connects to ${seedTitle}.` : t`Finish a title to start shaping what shows up here.`}</p>
          <button type="button" className="tsugi-taste-link" onClick={() => jump(builderRef.current)}><Trans>Explore your picks</Trans></button>
        </div>
      </aside>
    </div>

    <section className="tsugi-taste-builder" ref={builderRef} tabIndex={-1} aria-label={t`Taste Builder`}>
      <header className="tsugi-taste-section-head"><h2><Trans>Taste Builder</Trans></h2>
        {picks.length > 1 && <div className="tsugi-taste-pagination">
          <span aria-live="polite">{index + 1} / {picks.length}</span>
          <button type="button" className="tsugi-taste-link" onClick={() => browse(1)}><Trans>Next pick</Trans></button>
        </div>}
      </header>
      <JournalFilters value={pickFilter} choose={kind => {setPickFilter(kind);setSelected('');setFeedback('');}} group={t`Filter suggestions`}/>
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
            <button type="button" aria-pressed={!!saved} disabled={busy || !favorites} onClick={() => {
              void changeFavorite(pick.item,!saved).then(ok => { if (ok) setFeedback(saved ? t`Removed from Favorites.` : t`Saved to Favorites.`); });
            }}><FiBookmark aria-hidden/>{saved ? t`Saved` : t`Save`}</button>
            <button type="button" disabled={busy || sameKind.length < 2} onClick={() => {
              const next = sameKind[(sameKind.findIndex(({item}) => titleKey(item) === titleKey(pick.item)) + 1) % sameKind.length];
              setPickFilter(pick.kind); setSelected(titleKey(next.item)); setFeedback('');
            }}><Trans>More like this</Trans></button>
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
      <div className="tsugi-taste-planner">{actions}</div>
    </section>
    </div>
  </section>;
}
