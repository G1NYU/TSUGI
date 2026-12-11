import { animeStarterThemes, decodeSavedStarterThemes } from '@/lib/music/anime-starters';
import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { AnimeCollectionMenu, animeSeriesActions, openCollectionReference } from '@/components/media/anime-collection-menu';
import { CardContextMenu, type CardContextAction } from '@/components/media/card-context-menu';
import { musicBrainzRecordingSearchUrl, musicBrainzSoundtrackSearchUrl } from '@/lib/anime-collection-links';
import { useDesktopArea } from '@/lib/desktop-area';
import type { AnimeSeriesIntent } from '@/lib/anime-series-links';
import { BrushHeart, BrushSearch } from '@/components/tsugi-icons';
import { TransportGlyph } from './transport-glyph';
import { AnimeTvVersion } from './anime-tv-version';
import { browseOpeningsMoeVideos, type OpeningsMoeVideo } from '@/lib/music/openings-moe';
import { officialAnimeVideos, officialAnimeVideoUrl, officialVideoForCredit } from '@/lib/music/anime-official-videos';
import {
  ANIME_THEMES_SAVED_KEY, ANIME_THEME_CREDIT_SAVED_KEY, ITUNES_ANIME_CHART_PAGE, animeThemeKey, asAnimeThemeCredit, decodeSavedAnimeThemes,
  encodeSavedAnimeThemes, fetchAnimeChart, matchingSavedThemeCredits, mergeAnimeThemeCredits, normalizeAnimeThemeQuery, toggleSavedAnimeTheme,
  type AnimeChartSong, type AnimeThemeCredit, type AnimeThemePage, type AnimeThemeProvider, type AnimeThemedSeries, type SavedAnimeTheme, type ThemeKind,
} from '@/lib/music/anime-themes';
import { browseAnimeMusicWithFallback, lookupAnimeMusicByMalId, searchAnimeMusicByCredit,
  searchAnimeMusicWithFallback, type ThemeCreditSearch } from '@/lib/music/mal-anime-themes';
import './anime-music.css';

type Song = { title: string; artist: string };
type Props = {
  active: boolean;
  canSearchSource: boolean;
  savedMusicTracks?: readonly Song[];
  /** Catalogue metadata is not proof of an exact playable recording. */
  onSearchSource(song: Song, keepPlayback?: boolean): void;
  canPlayTvVersion?: boolean;
  onTvClipPlay?(): void;
  seriesIntent?: AnimeSeriesIntent | null;
  onSeriesIntentOpened?: (intent: AnimeSeriesIntent) => void;
};
type SeriesSelection = { id: number; provider?: AnimeThemeProvider };
type SearchMode = 'series' | ThemeCreditSearch;
const CATALOGUE_TIMEOUT_MS = 17_000;
type Shelf = 'openings' | 'endings' | 'videos' | 'popular' | 'series' | 'saved';
const VIDEO_PAGE_SIZE = 12;
const videoSearchText = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
type BrowseScope = 'catalogue' | 'newer';
type BrowsePage = AnimeThemePage & { scope: BrowseScope };
type Remote<T> = { value: T | null; pending: boolean; failed: boolean };
const idle = { value: null, pending: false, failed: false };
const loadSaved = () => {
  try { return decodeSavedAnimeThemes(localStorage.getItem(ANIME_THEMES_SAVED_KEY)); }
  catch { return []; }
};
const catalogueHome = 'https://animethemes.moe/';
const malCatalogueHome = 'https://api.tenrai.org/documentation';

function useCatalogueRequest<T>(active: boolean, timeoutMs = 10_000) {
  const [state, setState] = React.useState<Remote<T>>(idle);
  const controller = React.useRef<AbortController | null>(null);
  const run = React.useCallback(async (fetchValue: (signal: AbortSignal) => Promise<T>, preserve = false) => {
    controller.current?.abort();
    const pending = new AbortController();
    controller.current = pending;
    const timeout = window.setTimeout(() => {
      if (controller.current !== pending || pending.signal.aborted) return;
      pending.abort();
      controller.current = null;
      setState(row => ({ ...row, pending: false, failed: true }));
    }, timeoutMs);
    setState(row => ({ value: preserve ? row.value : null, pending: true, failed: false }));
    try {
      const value = await fetchValue(pending.signal);
      if (controller.current !== pending || pending.signal.aborted) return;
      setState({ value, pending: false, failed: false });
    } catch {
      if (controller.current === pending && !pending.signal.aborted) {
        setState(row => ({ ...row, pending: false, failed: true }));
      }
    } finally {
      window.clearTimeout(timeout);
      if (controller.current === pending) controller.current = null;
    }
  }, [timeoutMs]);
  React.useEffect(() => {
    if (!active) setState(row => row.pending ? { ...row, pending: false } : row);
    return () => { controller.current?.abort(); controller.current = null; };
  }, [active]);
  return [state, run] as const;
}

function SleeveArt({ src, eager = false }: { src?: string; eager?: boolean }) {
  const [failedSrc, setFailedSrc] = React.useState<string>();
  if (!src || src === failedSrc) return null;
  return <img src={src} alt="" draggable={false} loading={eager ? 'eager' : 'lazy'}
    decoding="async" referrerPolicy="no-referrer" onError={() => setFailedSrc(src)} />;
}

function RecordSleeve({ kind, mark, artwork, eager = false, variation = 0 }: {
  kind: 'OP' | 'ED' | 'chart'; mark: string; artwork?: string; eager?: boolean; variation?: number;
}) {
  // Original catalogue typography and geometry, not provider cover art.
  return <div className="oto-anime-sleeve" data-kind={kind} data-variation={variation % 3} aria-hidden="true">
    <i/><b>{mark}</b><span><Trans>TSUGI / SOUND ARCHIVE</Trans></span><SleeveArt src={artwork} eager={eager}/>
  </div>;
}

export function AnimeMusic({ active, canSearchSource, savedMusicTracks = [], onSearchSource, canPlayTvVersion = false, onTvClipPlay, seriesIntent, onSeriesIntentOpened }: Props) {
  const searchWatch = useDesktopArea()?.openAnimeSearch;
  const [query, setQuery] = React.useState('');
  const [searchMode, setSearchMode] = React.useState<SearchMode>('series');
  const [submitted, setSubmitted] = React.useState<{ query: string; mode: SearchMode }>({ query: '', mode: 'series' });
  const [tvVersion, setTvVersion] = React.useState<{
    credit: AnimeThemeCredit; opener: HTMLElement; videoOnly?: boolean; openingsUid?: string;
  } | null>(null);
  React.useEffect(() => {
    if (!active || !canPlayTvVersion) setTvVersion(null);
  }, [active, canPlayTvVersion]);
  const [selected, setSelected] = React.useState<SeriesSelection | null>(null);
  const [linkedLookup, setLinkedLookup] = React.useState<'exact' | 'search' | null>(null);
  const opened = React.useRef<AnimeSeriesIntent | null>(null);
  const [filter, setFilter] = React.useState<'all' | ThemeKind>('all');
  const [saved, setSaved] = React.useState(loadSaved);
  const [savedStarters, setSavedStarters] = React.useState(() => {
    try { return decodeSavedStarterThemes(localStorage.getItem(ANIME_THEME_CREDIT_SAVED_KEY)); }
    catch { return new Set<string>(); }
  });
  const [saveFailed, setSaveFailed] = React.useState(false);
  const [expanded, setExpanded] = React.useState<{ OP: boolean; ED: boolean }>({ OP: false, ED: false });
  const [view, setView] = React.useState<Shelf>('openings');
  const [videoQuery, setVideoQuery] = React.useState('');
  const [videoKind, setVideoKind] = React.useState<'all' | ThemeKind>('all');
  const [videoLimit, setVideoLimit] = React.useState(VIDEO_PAGE_SIZE);
  const [videosReached, setVideosReached] = React.useState(false);
  const videoSection = React.useRef<HTMLElement | null>(null);
  const [videoCatalogue, loadVideos] = useCatalogueRequest<OpeningsMoeVideo[]>(active && videosReached);
  React.useEffect(() => {
    if (!active || videosReached || !videoSection.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setVideosReached(true);
    // eslint-disable-next-line lingui/no-unlocalized-strings -- CSS distance for loading before the section enters view
    }, { rootMargin: '100px 0px' });
    observer.observe(videoSection.current);
    return () => observer.disconnect();
  }, [active, videosReached]);
  React.useEffect(() => {
    if (active && videosReached && !videoCatalogue.value && !videoCatalogue.pending && !videoCatalogue.failed)
      void loadVideos(browseOpeningsMoeVideos);
  }, [active, videosReached, videoCatalogue, loadVideos]);
  const [chartExpanded, setChartExpanded] = React.useState(false);
  const [catalogue, fetchBrowse] = useCatalogueRequest<BrowsePage>(active, CATALOGUE_TIMEOUT_MS);
  const [chart, loadChart] = useCatalogueRequest<AnimeChartSong[]>(active);
  const [search, fetchSearch] = useCatalogueRequest<AnimeThemePage>(active, CATALOGUE_TIMEOUT_MS);
  const root = React.useRef<HTMLElement | null>(null);
  const queryInput = React.useRef<HTMLInputElement | null>(null);
  const browseAttempt = React.useRef<{page:number;provider?:AnimeThemeProvider;scope:BrowseScope}>({page:1,scope:'catalogue'});
  const focusNewer = React.useRef(false);

  const refreshChart = React.useCallback(() => void loadChart(fetchAnimeChart, true), [loadChart]);
  const loadBrowse = React.useCallback((page: number, provider?: AnimeThemeProvider, scope:BrowseScope='catalogue') => {
    browseAttempt.current = {page,provider,scope};
    void fetchBrowse(async signal=>({...await browseAnimeMusicWithFallback(page,signal,fetch,provider==='mal',scope),scope}),true);
  }, [fetchBrowse]);
  React.useEffect(() => {
    if (active && !catalogue.value && !catalogue.pending && !catalogue.failed) loadBrowse(1);
  }, [active, catalogue, loadBrowse]);
  React.useEffect(() => {
    if (active && !chart.value && !chart.pending && !chart.failed) refreshChart();
  }, [active, chart, refreshChart]);

  React.useEffect(()=>{
    if(!active){focusNewer.current=false;return;}
    if(!focusNewer.current||catalogue.pending)return;
    if(catalogue.failed){focusNewer.current=false;return;}
    if(catalogue.value?.scope!=='newer')return;
    focusNewer.current=false;
    setView('openings');
    const heading=root.current?.querySelector<HTMLElement>('[data-anime-heading="openings"]');
    heading?.focus({preventScroll:true});
    heading?.scrollIntoView({block:'start',behavior:'instant'});
  },[active,catalogue]);

  function jump(id: Shelf, input = false) {
    setView(id);
    if (id === 'videos') setVideosReached(true);
    const target = root.current?.querySelector<HTMLElement>('[data-anime-heading="' + id + '"]');
    if (input) queryInput.current?.focus({ preventScroll: true });
    else target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  React.useEffect(() => {
    if (!active || !seriesIntent || opened.current === seriesIntent) return;
    opened.current = seriesIntent;
    onSeriesIntentOpened?.(seriesIntent);
    const { title, malId } = seriesIntent;
    setQuery(title);setSearchMode('series');setSubmitted({ query: title, mode: 'series' });setSelected(null);setFilter('all');setView('series');
    setLinkedLookup(malId ? 'exact' : 'search');
    void fetchSearch(signal => malId ? lookupAnimeMusicByMalId(malId, signal) : searchAnimeMusicWithFallback(title, 1, signal));
    requestAnimationFrame(() => {
      const field = queryInput.current;
      field?.focus({ preventScroll: true });
      field?.closest('section')?.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
  }, [active, seriesIntent, onSeriesIntentOpened, fetchSearch]);

  function runSearch(term: string, number: number, exactId: number | null = null, provider?:AnimeThemeProvider, mode: SearchMode = 'series') {
    const next = normalizeAnimeThemeQuery(term);
    if (!active || next.length < 2) return;
    setSubmitted({ query: next, mode });
    setLinkedLookup(value => mode !== 'series' ? null : exactId&&provider==='mal'?'exact':value?'search':null);
    setSelected(exactId === null ? null : { id: exactId, provider });
    setFilter('all');
    void fetchSearch(signal => mode !== 'series' ? searchAnimeMusicByCredit(next, mode, number, signal) :
      exactId&&provider==='mal'?lookupAnimeMusicByMalId(exactId,signal,fetch,true):searchAnimeMusicWithFallback(next,number,signal,fetch,provider==='mal'));
  }

  function toggle(entry: AnimeThemeCredit) {
    setSaveFailed(false);
    try {
      // Read the latest device-local snapshot before a write; selection never
      // starts a player or saves a different recording to the music library.
      if (entry.animeId === undefined || entry.themeId === undefined) {
        const next = decodeSavedStarterThemes(localStorage.getItem(ANIME_THEME_CREDIT_SAVED_KEY));
        if (next.has(entry.key)) next.delete(entry.key);
        else next.add(entry.key);
        localStorage.setItem(ANIME_THEME_CREDIT_SAVED_KEY, JSON.stringify([...next]));
        setSavedStarters(next);
        return;
      }
      const current = decodeSavedAnimeThemes(localStorage.getItem(ANIME_THEMES_SAVED_KEY));
      const next = toggleSavedAnimeTheme(current, { animeId: entry.animeId, anime: entry.anime, theme: { ...entry.theme, id: entry.themeId }, artwork: entry.artwork, ...(entry.provider?{provider:entry.provider}:{}) });
      localStorage.setItem(ANIME_THEMES_SAVED_KEY, encodeSavedAnimeThemes(next));
      setSaved(next);
    } catch { setSaveFailed(true); }
  }

  const savedIds = new Set([...saved.map(entry => animeThemeKey(entry.animeId, entry.theme.id,entry.provider)), ...savedStarters]);
  const routes: [Shelf, string][] = [
    ['openings', t`Openings`], ['endings', t`Endings`], ['videos', t`Videos`],
    ['popular', t`Popular songs`], ['series', t`Find themes`], ['saved', t`Saved themes`],
  ];
  const searchFields: { id: SearchMode; label: string; input: string }[] = [
    { id: 'series', label: t`Series`, input: t`Anime title` },
    { id: 'song', label: t`Song`, input: t`Song title` },
    { id: 'artist', label: t`Artist`, input: t`Artist name` },
  ];
  const filters = [{ id: 'all', title: t`All themes` }, { id: 'OP', title: t`Openings` }, { id: 'ED', title: t`Endings` }] as const;
  const seasonLabels = { winter: t`Winter`, spring: t`Spring`, summer: t`Summer`, fall: t`Fall` };
  const page = search.value;
  // AnimeThemes and MAL can issue the same number to unrelated series.
  // When an exact context lookup falls back, leave candidates for review
  // rather than applying the old provider's selection or auto-picking one.
  const anime = selected
    ? page?.results.find(row => row.id === selected.id && row.provider === selected.provider)
    : page?.results.length === 1 ? page.results[0] : undefined;
  const credits = (series: AnimeThemedSeries) => series.themes.map(theme =>
    asAnimeThemeCredit({ animeId: series.id, anime: series.title, theme, artwork: series.artwork, ...(series.provider?{provider:series.provider}:{}) }));
  const searchCredits = page?.results.flatMap(credits) ?? [];
  const entries = searchCredits.filter(row => row.animeId === anime?.id && (filter === 'all' || row.theme.kind === filter));
  const browse = catalogue.value?.results.flatMap(credits) ?? [];
  const bookmarks = [...saved.map(asAnimeThemeCredit), ...animeStarterThemes.filter(entry => savedStarters.has(entry.key))];
  const videoArtKey = (anime: string, title: string, kind: ThemeKind, number: number | null) =>
    [videoSearchText(anime), videoSearchText(title), kind, number ?? 1].join(':');
  const videoArt = new Map<string, Set<string>>();
  for (const credit of [...browse, ...searchCredits, ...bookmarks]) {
    if (!credit.artwork) continue;
    const key = videoArtKey(credit.anime, credit.theme.title, credit.theme.kind, credit.theme.number);
    const candidates = videoArt.get(key) ?? new Set<string>();
    candidates.add(credit.artwork); videoArt.set(key, candidates);
  }
  const videoTerms = videoSearchText(videoQuery).split(' ').filter(Boolean);
  const videoSlot = ({ kind, number }: Pick<OpeningsMoeVideo, 'kind' | 'number'>) =>
    kind === 'OP' ? t`Opening ${number}` : t`Ending ${number}`;
  const matchesVideoQuery = (row: Pick<OpeningsMoeVideo, 'series' | 'title' | 'artist' | 'kind' | 'number'>) => {
    if (videoKind !== 'all' && row.kind !== videoKind) return false;
    const credited = row.title && row.artist ? row.title + ' by ' + row.artist : row.title || row.artist;
    const candidate = videoSearchText([row.series, credited, videoSlot(row)].join(' '));
    return videoTerms.every(term => candidate.includes(term));
  };
  const officialMatches = videoTerms.length ? officialAnimeVideos.filter(matchesVideoQuery) : [];
  const matchingVideos = (videoCatalogue.value ?? []).filter(matchesVideoQuery);
  const videoRows: OpeningsMoeVideo[] = [];
  let availableVideoCount = matchingVideos.length;
  if (videoTerms.length || videoKind !== 'all') videoRows.push(...matchingVideos.slice(0, videoLimit));
  else {
    // Surface both kinds and different shows before repeating any one series.
    const distinct = new Set<string>();
    const sides = [[], []] as [OpeningsMoeVideo[], OpeningsMoeVideo[]];
    for (const row of matchingVideos) {
      const identity = videoSearchText(row.series) + ':' + row.kind;
      if (distinct.has(identity)) continue;
      distinct.add(identity);
      sides[row.kind === 'OP' ? 0 : 1].push(row);
    }
    availableVideoCount = sides[0].length + sides[1].length;
    for (let i = 0; videoRows.length < videoLimit && (sides[0][i] || sides[1][i]); i++)
      for (const side of sides) if (side[i] && videoRows.length < videoLimit) videoRows.push(side[i]);
  }
  const libraryCredits = matchingSavedThemeCredits([...browse, ...searchCredits, ...bookmarks, ...animeStarterThemes], savedMusicTracks);
  const savedCredits = mergeAnimeThemeCredits(bookmarks, libraryCredits);
  const fromLibraryOnly = new Set(libraryCredits.map(entry => entry.key).filter(key => !savedIds.has(key)));
  const featured = chart.value?.[0];
  const chartRows = chart.value ?? [];
  const useStarters = catalogue.value?.scope!=='newer'&&browse.length === 0 && (catalogue.failed || !catalogue.value || catalogue.value.page === 1);
  const starterSpotlight = !featured ? (browse.find(entry=>entry.theme.kind==='OP')??(useStarters?animeStarterThemes[0]:undefined)) : undefined;
  const featuredSong = featured ?? (starterSpotlight && { title: starterSpotlight.theme.title, artist: starterSpotlight.theme.artists.join(', ') });

  function saveButton(entry: AnimeThemeCredit) {
    const title = entry.theme.title;
    const isSaved = savedIds.has(entry.key);
    const label = isSaved ? t`Remove saved theme: ${title}` : t`Save theme: ${title}`;
    return <button type="button" className="oto-anime-icon" aria-pressed={isSaved} onClick={() => toggle(entry)}
      aria-label={label} title={label}><BrushHeart aria-hidden fill={isSaved ? 'currentColor' : 'none'}/></button>;
  }
  function trackActions(title: string, artist: string, series?: string, animeId?: number, source?: { label: string; url: string }, provider?:AnimeThemeProvider): CardContextAction[] {
    const actions: CardContextAction[] = [{id:'search-music-source', label:t`Find in music source`, icon:'music', disabled:!canSearchSource,
      run:() => onSearchSource({title, artist}, !!linkedLookup)}];
    if (series) {
      actions.push({id:'browse-anime-themes', label:t`Browse this anime’s themes`, icon:'disc', focusAfterClose:() => queryInput.current, run:() => {
        setQuery(normalizeAnimeThemeQuery(series));
        setSearchMode('series');
        runSearch(series, 1, animeId ?? null,provider);
        setView('series');
      }}, ...animeSeriesActions(series, searchWatch),
      {id:'open-musicbrainz-soundtrack', label:t`Find soundtracks on MusicBrainz`, icon:'musicLibrary',
        run:() => openCollectionReference(musicBrainzSoundtrackSearchUrl(series))});
    }
    if (source) actions.push({id:'open-track-credit', label:source.label, icon:'expand', run:() => openCollectionReference(source.url)});
    actions.push({id:'open-musicbrainz', label:t`Look up recording on MusicBrainz`, icon:'disc',
      run:() => openCollectionReference(musicBrainzRecordingSearchUrl(title, artist))});
    return actions;
  }
  function more(title: string, actions: CardContextAction[]) {
    return <AnimeCollectionMenu title={title} actions={actions} className="oto-anime-icon"/>;
  }
  function tvButton(entry: AnimeThemeCredit) {
    if (!canPlayTvVersion) return null;
    return <button type="button" className="oto-anime-tv-play" aria-label={t`Play TV version`} title={t`Play TV version`}
      onClick={event => setTvVersion({ credit: entry, opener: event.currentTarget })}>
      <TransportGlyph action="toggle" paused/><Trans>TV version</Trans>
    </button>;
  }
  function themeRow(entry: AnimeThemeCredit, libraryOnly = false) {
    const theme = entry.theme;
    const official = officialVideoForCredit(entry);
    const mark = theme.kind + (theme.number ?? '');
    const actions = trackActions(theme.title, theme.artists.join(' '), entry.anime, entry.animeId,
      entry.credit ? {label:t`Open theme credit`, url:entry.credit} : undefined,entry.provider);
    return <CardContextMenu key={entry.key} title={theme.title} actions={actions}><li className="oto-anime-row">
      <RecordSleeve kind={theme.kind} mark={mark} variation={entry.themeId} artwork={entry.artwork}/>
      <div className="oto-anime-credit"><strong>{theme.title}</strong>
        <small>{[theme.artists.join(', '), entry.anime].filter(Boolean).join(' · ')}</small>
        {libraryOnly && <small><Trans>In Saved tracks</Trans></small>}
        {(entry.credit || official) && <div className="oto-anime-credit-links">
          {entry.credit && <a className="oto-anime-link" href={entry.credit} target="_blank" rel="noopener noreferrer"><Trans>Theme credit</Trans></a>}
          {official && <a className="oto-anime-link" href={officialAnimeVideoUrl(official)} target="_blank" rel="noopener noreferrer"><Trans>Official video on YouTube</Trans></a>}
        </div>}
      </div>
      <div className="oto-anime-row-actions">{tvButton(entry)}{saveButton(entry)}{more(theme.title, actions)}</div>
    </li></CardContextMenu>;
  }
  function themeCard(entry: AnimeThemeCredit) {
    const theme = entry.theme;
    const actions = trackActions(theme.title, theme.artists.join(' '), entry.anime, entry.animeId,
      entry.credit ? {label:t`Open theme credit`, url:entry.credit} : undefined,entry.provider);
    return <CardContextMenu key={entry.key} title={theme.title} actions={actions}><li className="oto-anime-cover-card">
      <div className="oto-anime-cover-wrap">
        <RecordSleeve kind={theme.kind} mark={theme.kind + (theme.number ?? '')} variation={entry.themeId} artwork={entry.artwork}/>
        {more(theme.title, actions)}
      </div>
      <div className="oto-anime-cover-copy"><div className="oto-anime-credit">
        <strong>{theme.title}</strong><small>{[theme.artists.join(', '), entry.anime].filter(Boolean).join(' · ')}</small>
        {tvButton(entry)}
        {entry.credit && <a className="oto-anime-link" href={entry.credit} target="_blank" rel="noopener noreferrer"><Trans>Theme credit</Trans></a>}
      </div>{saveButton(entry)}</div>
    </li></CardContextMenu>;
  }
  function category(kind: ThemeKind, key: 'openings' | 'endings') {
    // Give each series one slot before repeating its cover for a later theme.
    const groups = catalogue.value?.results.map(series => credits(series).filter(entry => entry.theme.kind === kind)) ?? [];
    const all = useStarters ? animeStarterThemes.filter(entry => entry.theme.kind === kind) :
      Array.from({length:Math.max(0,...groups.map(rows=>rows.length))},(_,index)=>
        groups.flatMap(rows=>rows[index]?[rows[index]]:[])).flat();
    const shown = all.slice(0, expanded[kind] ? 24 : 3);
    return <section className="oto-anime-category" aria-labelledby={'oto-anime-' + key}>
      <div className="oto-anime-side-label">{kind === 'OP' ? <Trans>Side A</Trans> : <Trans>Side B</Trans>}</div>
      <div className="oto-anime-section-head">
        <h2 id={'oto-anime-' + key} data-anime-heading={key} tabIndex={-1}>{kind === 'OP' ? <Trans>Openings</Trans> : <Trans>Endings</Trans>}</h2>
        {all.length > 3 && <button type="button" className="oto-anime-text-button" aria-expanded={expanded[kind]}
          onClick={() => setExpanded(current => ({ ...current, [kind]: !current[kind] }))}>
          {expanded[kind] ? <Trans>Show fewer</Trans> : <Trans>Show more</Trans>}
        </button>}
      </div>
      {!!shown.length && <ul className="oto-anime-cover-grid">{shown.map(themeCard)}</ul>}
      {!shown.length && catalogue.pending && <p className="oto-anime-note" role="status"><Trans>Loading themes…</Trans></p>}
      {!shown.length && !catalogue.pending && !catalogue.failed && <p className="oto-anime-note"><Trans>No themes in this selection.</Trans></p>}
    </section>;
  }

  return <section ref={root} className="oto-anime-music" aria-label={t`Anime theme catalogue`} data-ui="anime-music">
    {active && canPlayTvVersion && tvVersion && <AnimeTvVersion credit={tvVersion.credit} opener={tvVersion.opener}
      videoOnly={tvVersion.videoOnly} openingsUid={tvVersion.openingsUid}
      onClose={() => setTvVersion(null)} onClipPlay={() => onTvClipPlay?.()}
      onFindFullSong={canSearchSource && tvVersion.credit.theme.artists.length > 0 ? () => {
        setTvVersion(null);
        onSearchSource({ title: tvVersion.credit.theme.title, artist: tvVersion.credit.theme.artists.join(' ') }, !!linkedLookup);
      } : undefined}/>}
    <nav className="oto-anime-jump" aria-label={t`Anime Music on this page`}>
      {routes.map(([id, label]) => <button key={id} type="button" aria-current={view === id ? 'location' : undefined}
        onClick={() => jump(id, id === 'series')}>{label}{id === 'saved' && !!savedCredits.length && <small>{savedCredits.length}</small>}</button>)}
    </nav>

    <div className="oto-anime-feature">
      <div className="oto-anime-spotlight" data-has-chart={!!featured}>
        {active && <img className="oto-anime-spotlight-art" data-anime-banner="spotlight" src="/design/oto/hero-yuna.webp"
          width={2172} height={724} alt="" decoding="async" draggable={false}/>}
        <div className="oto-anime-spot-copy">
          <div className="oto-anime-kicker">{featured ? <Trans>From the chart</Trans> : starterSpotlight ? <Trans>Starter pick</Trans> : <Trans>Anime music archive</Trans>}</div>
          <h2 title={featuredSong?.title}>{featuredSong?.title ?? <Trans>Opening and ending themes</Trans>}</h2>
          <p>{featured ? featured.artist : starterSpotlight ? starterSpotlight.theme.artists.join(', ') + ' · ' + starterSpotlight.anime : <Trans>Find opening and ending tracks by anime title.</Trans>}</p>
          <div className="oto-anime-spot-actions">
            {featuredSong && canSearchSource
              ? <button type="button" className="tsugi-read-action" onClick={() => onSearchSource(featuredSong)}><BrushSearch aria-hidden/><Trans>Find this song</Trans></button>
              : <button type="button" className="tsugi-read-action" onClick={() => { setSearchMode('series'); jump('series', true); }}><BrushSearch aria-hidden/><Trans>Search by series</Trans></button>}
          </div>
          {featured && <a className="oto-anime-link" href={featured.link} target="_blank" rel="noopener noreferrer"><Trans>Open in Apple Music</Trans></a>}
        </div>
        <div className="oto-anime-record" aria-hidden="true">
          <div className="oto-anime-record-lockup">
            <div className="oto-anime-vinyl"><i/></div>
            <RecordSleeve kind="chart" mark={featured ? String(featured.rank).padStart(2, '0') : t`OP / ED`} artwork={featured?.artwork ?? starterSpotlight?.artwork} eager/>
          </div>
        </div>
      </div>
      <section className="oto-anime-chart" aria-labelledby="oto-anime-popular">
        <h2 id="oto-anime-popular" data-anime-heading="popular" tabIndex={-1}><Trans>Popular anime songs</Trans></h2>
        <p><Trans>iTunes Store Japan · Anime genre</Trans></p>
        {!!chartRows.length && <ol className="oto-anime-rows oto-anime-chart-rows">
          {chartRows.slice(0, chartExpanded ? 10 : 4).map(row => {
            // Apple's chart does not identify a series. Do not infer one from a track or album title.
            const actions = trackActions(row.title, row.artist, undefined, undefined, {label:t`Open in Apple Music`, url:row.link});
            return <CardContextMenu key={row.id} title={row.title} actions={actions}><li className="oto-anime-row">
            <span className="oto-anime-rank">{String(row.rank).padStart(2, '0')}</span>
            <RecordSleeve kind="chart" mark={String(row.rank).padStart(2, '0')} artwork={row.artwork}/>
            <div className="oto-anime-credit"><a href={row.link} target="_blank" rel="noopener noreferrer" title={row.title}>{row.title}</a><small>{row.artist}</small></div>
            {more(row.title, actions)}
          </li></CardContextMenu>;
          })}
        </ol>}
        {chart.pending && <p className="oto-anime-note" role="status"><Trans>Loading the chart…</Trans></p>}
        {chart.failed && <p className="oto-anime-note" role="status"><Trans>The iTunes chart is unavailable right now.</Trans></p>}
        {!chart.pending && !chart.failed && chart.value && !chartRows.length && <p className="oto-anime-note"><Trans>No chart songs are available.</Trans></p>}
        <div className="oto-anime-chart-footer">
          <a className="oto-anime-link" href={ITUNES_ANIME_CHART_PAGE} target="_blank" rel="noopener noreferrer"><Trans>Apple Music Anime chart</Trans></a>
          {chartRows.length > 4 && <button type="button" className="oto-anime-text-button" aria-expanded={chartExpanded} onClick={() => setChartExpanded(value => !value)}>
            {chartExpanded ? <Trans>Show fewer</Trans> : <Trans>Show chart</Trans>}
          </button>}
          {chart.failed && <button type="button" className="oto-anime-text-button" onClick={refreshChart}><Trans>Retry chart</Trans></button>}
        </div>
      </section>
    </div>

    <section ref={videoSection} className="oto-anime-videos" aria-labelledby="oto-anime-videos">
      <header className="oto-anime-section-head">
        <div><h2 id="oto-anime-videos" data-anime-heading="videos" tabIndex={-1}><Trans>Opening &amp; ending videos</Trans></h2>
          <p><Trans>Watch clips from Openings.moe or open a verified publisher video on YouTube.</Trans></p></div>
        <a className="oto-anime-link" href="https://openings.moe/" target="_blank" rel="noopener noreferrer"><Trans>Catalogue by Openings.moe</Trans></a>
      </header>
      <div className="oto-anime-video-toolbar">
        <label><span><Trans>Filter theme videos</Trans></span>
          <input type="search" className="tsugi-read-input" value={videoQuery} maxLength={100} placeholder={t`Anime, song or artist`}
            onChange={event => { setVideoQuery(event.currentTarget.value); setVideoLimit(VIDEO_PAGE_SIZE); }}/>
        </label>
        <div role="group" aria-label={t`Video type`} className="oto-anime-controls oto-anime-filter">
          {([{ id: 'all', title: t`All videos` }, ...filters.slice(1)] as const).map(option =>
            <button type="button" className="tsugi-read-action" key={option.id} aria-pressed={option.id === videoKind}
              onClick={() => { setVideoKind(option.id); setVideoLimit(VIDEO_PAGE_SIZE); }}>{option.title}</button>)}
        </div>
      </div>
      {videoCatalogue.pending && <p role="status" className="oto-anime-note"><Trans>Loading theme videos…</Trans></p>}
      {!videosReached && <button type="button" className="oto-anime-text-button" onClick={() => setVideosReached(true)}><Trans>Load videos</Trans></button>}
      {videoCatalogue.failed && <div className="oto-anime-section-head">
        <p role="status" className="oto-anime-note"><Trans>The Openings.moe catalogue is unavailable right now.</Trans></p>
        <button type="button" className="tsugi-read-action" onClick={() => void loadVideos(browseOpeningsMoeVideos)}><Trans>Retry videos</Trans></button>
      </div>}
      {!videoCatalogue.pending && (videoCatalogue.value || videoCatalogue.failed) && !videoRows.length && !officialMatches.length &&
        <div className="oto-anime-section-head">
          {!videoCatalogue.failed && <p className="oto-anime-note"><Trans>No videos match this filter.</Trans></p>}
          {videoTerms.length > 0 && <button className="oto-anime-text-button" type="button" onClick={() => {
            setQuery(videoQuery); setSearchMode('song'); runSearch(videoQuery, 1, null, undefined, 'song'); jump('series', true);
          }}><Trans>Search song credits</Trans></button>}
        </div>}
      {!!officialMatches.length && <ul className="oto-anime-video-grid oto-anime-rows" aria-label={t`Official publisher videos`}>
        {officialMatches.map(row => {
          const art = videoArt.get(videoArtKey(row.series, row.title, row.kind, row.number));
          return <li key={row.videoId} className="oto-anime-row">
            <RecordSleeve kind={row.kind} mark={row.kind + row.number} artwork={art?.size === 1 ? art.values().next().value : undefined}/>
            <div className="oto-anime-credit"><strong>{row.title}</strong><small>{row.series}</small><small>{row.artist}</small></div>
            <a className="oto-anime-link oto-anime-official-link" href={officialAnimeVideoUrl(row)} target="_blank" rel="noopener noreferrer"><Trans>Watch on YouTube</Trans></a>
          </li>;
        })}
      </ul>}
      {!!videoRows.length && <ul className="oto-anime-video-grid oto-anime-rows" aria-label={t`Theme videos`}>
        {videoRows.map(row => {
          const mark = row.kind + row.number;
          const art = videoArt.get(videoArtKey(row.series, row.title, row.kind, row.number));
          const artwork = art?.size === 1 ? art.values().next().value : undefined;
          const title = row.title || videoSlot(row);
          return <li key={row.uid} className="oto-anime-row">
            <RecordSleeve kind={row.kind} mark={mark} artwork={artwork}/>
            <div className="oto-anime-credit"><strong>{title}</strong><small>{row.series}</small>
              {row.artist ? <small>{row.artist}</small> : <small><Trans>No song credit listed</Trans></small>}</div>
            <button type="button" className="oto-anime-tv-play" disabled={!canPlayTvVersion} aria-label={t`Watch theme video: ${title}`}
              onClick={event => setTvVersion({ credit: { key: row.uid, anime: row.series, theme: {
                kind: row.kind, number: row.number, title, artists: row.artist ? [row.artist] : [],
              } }, opener: event.currentTarget, videoOnly: true, openingsUid: row.uid })}>
              <TransportGlyph action="toggle" paused/><Trans>Watch</Trans>
            </button>
          </li>;
        })}
      </ul>}
      {availableVideoCount > videoLimit && <button type="button"
        className="oto-anime-text-button" onClick={() => setVideoLimit(current => current + VIDEO_PAGE_SIZE)}><Trans>Show more videos</Trans></button>}
    </section>


    <div className="oto-anime-browse">
      {useStarters && <p className="oto-anime-note" role="status">
        {catalogue.failed ? <Trans>Live theme catalogues are unavailable. Showing starter picks.</Trans> : <Trans>Starter picks from official series and soundtrack credits.</Trans>}
      </p>}
      {catalogue.failed && !useStarters && <p className="oto-anime-note" role="status"><Trans>Couldn’t load more themes. The chart and saved themes are separate.</Trans></p>}
      {catalogue.value?.provider==='mal'&&<p className="oto-anime-note" role="status">{catalogue.value.scope==='newer'?
        <Trans>Current season · Theme credits from MyAnimeList via Tenrai.</Trans>:<Trans>Popular series · Theme credits from MyAnimeList via Tenrai.</Trans>}</p>}
      {catalogue.value?.scope==='newer'&&!catalogue.pending&&!catalogue.failed&&!browse.length&&<p className="oto-anime-note" role="status">
        {catalogue.value.more?<Trans>No credited themes on this page. Try the next series.</Trans>:<Trans>No credited themes on this page.</Trans>}
      </p>}
      <div className="oto-anime-theme-pair">{category('OP', 'openings')}{category('ED', 'endings')}</div>
      <div className="oto-anime-section-head oto-anime-browse-footer">
        <div className="oto-anime-controls">
          <button type="button" className="tsugi-read-action oto-anime-newer" aria-disabled={catalogue.pending||undefined} aria-busy={catalogue.pending&&browseAttempt.current.scope==='newer'||undefined} onClick={()=>{
            if(catalogue.pending)return;
            focusNewer.current=true;
            loadBrowse(1,catalogue.value?.provider,'newer');
          }}><Trans>Browse newer series</Trans></button>
          {catalogue.pending&&browseAttempt.current.scope==='newer'&&<span className="sr-only" role="status"><Trans>Loading newer series…</Trans></span>}
          {catalogue.value&&!useStarters&&<small>{catalogue.value.provider==='mal'?<Trans>MyAnimeList via Tenrai</Trans>:<Trans>Theme credits · AnimeThemes</Trans>}</small>}
        </div>
        <div className="oto-anime-controls" aria-label={t`Browse pages`}>
          {catalogue.failed && <button type="button" className="oto-anime-text-button" onClick={() => {
            const {page,provider,scope}=browseAttempt.current;
            loadBrowse(page,provider,scope);
          }}><Trans>Retry themes</Trans></button>}
          {(catalogue.value?.page ?? 1) > 1 && <button type="button" className="oto-anime-text-button" disabled={catalogue.pending}
            onClick={() => loadBrowse((catalogue.value?.page ?? 1) - 1,catalogue.value?.provider,catalogue.value?.scope)}><Trans>Previous series</Trans></button>}
          {catalogue.value?.more && <button type="button" className="oto-anime-text-button" disabled={catalogue.pending}
            onClick={() => loadBrowse((catalogue.value?.page ?? 1) + 1,catalogue.value?.provider,catalogue.value?.scope)}><Trans>Next series</Trans></button>}
        </div>
      </div>
    </div>

    <section className="oto-anime-find" aria-labelledby="oto-anime-series">
      {active && <div className="oto-anime-series-banner" aria-hidden="true">
        <img data-anime-banner="series" src="/design/launch/world-music.webp" width={960} height={540}
          alt="" decoding="async" draggable={false}/>
      </div>}
      <div className="oto-anime-section-head">
        <div><h2 id="oto-anime-series" data-anime-heading="series" tabIndex={-1}><Trans>Find anime themes</Trans></h2>
          <p><Trans>Browse a series or find a credited opening or ending by song or artist.</Trans></p></div>
        {page?.provider==='mal'?<a className="oto-anime-link" href={malCatalogueHome} target="_blank" rel="noopener noreferrer"><Trans>Catalogue by MyAnimeList via Tenrai</Trans></a>:
          <a className="oto-anime-link" href={catalogueHome} target="_blank" rel="noopener noreferrer"><Trans>Catalogue by AnimeThemes</Trans></a>}
      </div>
      <form className="oto-anime-music-search" onSubmit={event => { event.preventDefault(); runSearch(query, 1, null, undefined, searchMode); }}>
        <div role="group" aria-label={t`Search by`} className="oto-anime-controls oto-anime-filter">
          {searchFields.map(field => <button key={field.id} className="tsugi-read-action" type="button"
            aria-pressed={searchMode === field.id} onClick={() => setSearchMode(field.id)}>{field.label}</button>)}
        </div>
        <label htmlFor="anime-theme-query">{searchFields.find(field => field.id === searchMode)?.input}</label>
        <div><input id="anime-theme-query" ref={queryInput} className="tsugi-read-input" value={query} type="search" maxLength={100}
          onChange={event => setQuery(event.target.value)} />
          <button type="submit" className="tsugi-read-action" disabled={normalizeAnimeThemeQuery(query).length < 2 || search.pending}>
            <BrushSearch aria-hidden/><Trans>Search themes</Trans>
          </button>
        </div>
      </form>
      {search.pending && <p className="oto-anime-note" role="status"><Trans>Looking up anime themes…</Trans></p>}
      {search.failed && <p className="oto-anime-note" role="status"><Trans>Theme catalogues are unavailable right now. Saved themes are still available.</Trans></p>}
      {!search.pending && !search.failed && page && !page.results.length && <p className="oto-anime-note" role="status">
        {linkedLookup === 'exact' ? <Trans>No verified match for this season. Search the title to browse possible matches.</Trans> :
          submitted.mode === 'series' ? <Trans>No anime matched that title.</Trans> : <Trans>No theme credits matched that search on this page.</Trans>}
      </p>}
      {page && !!page.results.length && submitted.mode === 'series' && <>
        <ul className="oto-anime-music-series" aria-label={t`Anime results`}>
          {page.results.map(row => <li key={row.id}><button type="button" className="tsugi-read-action"
            aria-pressed={row.id === anime?.id && row.provider === anime?.provider} onClick={() => {setSelected({ id: row.id, provider: row.provider });setFilter('all');}}>
            <span>{row.title}</span>
            {(row.year || row.season) && <small>{[row.season && seasonLabels[row.season], row.year].filter(Boolean).join(' ')}</small>}
          </button></li>)}
        </ul>
      </>}
      {page && (page.page > 1 || page.more) && <div className="oto-anime-controls" aria-label={t`Catalogue pages`}>
        <button type="button" className="oto-anime-text-button" disabled={search.pending || page.page <= 1} onClick={() => runSearch(submitted.query, page.page - 1, null, page.provider, submitted.mode)}><Trans>Previous results</Trans></button>
        <button type="button" className="oto-anime-text-button" disabled={search.pending || !page.more} onClick={() => runSearch(submitted.query, page.page + 1, null, page.provider, submitted.mode)}><Trans>More results</Trans></button>
      </div>}
      {page && submitted.mode !== 'series' && searchCredits.length > 0 &&
        <ul className="oto-anime-rows" aria-label={t`Matching theme credits`}>{searchCredits.map(entry => themeRow(entry))}</ul>}
      {anime && submitted.mode === 'series' && <div className="oto-anime-selection">
        <div className="oto-anime-section-head"><h3>{anime.title}</h3>
          <div className="oto-anime-controls oto-anime-filter" role="group" aria-label={t`Theme types`}>
            {filters.map(option => <button key={option.id} className="tsugi-read-action" type="button" aria-pressed={filter === option.id} onClick={() => setFilter(option.id)}>{option.title}</button>)}
          </div>
        </div>
        {!entries.length && <p className="oto-anime-note" role="status"><Trans>No themes in this view.</Trans></p>}
        <ul className="oto-anime-rows" aria-label={t`Theme songs`}>{entries.map(entry => themeRow(entry))}</ul>
      </div>}
    </section>

    <section className="oto-anime-saved" aria-labelledby="oto-anime-saved">
      <div className="oto-anime-section-head"><div>
        <h2 id="oto-anime-saved" data-anime-heading="saved" tabIndex={-1}><Trans>Saved themes</Trans></h2>
        <p><Trans>Theme bookmarks and verified openings and endings from Saved tracks.</Trans></p>
      </div></div>
      {!savedCredits.length && <p className="oto-anime-note"><Trans>Save an opening or ending to find it here later.</Trans></p>}
      {(['OP', 'ED'] as const).map(kind => {
        const rows = savedCredits.filter(entry => entry.theme.kind === kind);
        if (!rows.length) return null;
        return <div key={kind} className="oto-anime-saved-group">
          <h3>{kind === 'OP' ? <Trans>Openings</Trans> : <Trans>Endings</Trans>}</h3>
          <ul className="oto-anime-rows" aria-label={kind === 'OP' ? t`Saved openings` : t`Saved endings`}>{rows.map(entry => themeRow(entry, fromLibraryOnly.has(entry.key)))}</ul>
        </div>;
      })}
    </section>

    <footer className="oto-anime-footer">
      {saveFailed && <p role="alert"><Trans>The change could not be saved on this device.</Trans></p>}
      <p>{canSearchSource
        ? <Trans>Theme matches are looked up in your music source. Availability and versions may vary.</Trans>
        : <Trans>Connect a music source to look up recordings.</Trans>}</p>
    </footer>
  </section>;
}
