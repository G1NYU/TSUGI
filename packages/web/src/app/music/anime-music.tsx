import { animeStarterThemes } from '@/lib/music/anime-starters';
import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { BrushHeart, BrushSearch } from '@/components/tsugi-icons';
import {
  ANIME_THEMES_SAVED_KEY, ITUNES_ANIME_CHART_PAGE, animeThemeKey, browseAnimeThemes, decodeSavedAnimeThemes,
  encodeSavedAnimeThemes, fetchAnimeChart, normalizeAnimeThemeQuery, searchAnimeThemes, toggleSavedAnimeTheme,
  type AnimeChartSong, type AnimeThemePage, type SavedAnimeTheme, type ThemeKind,
} from '@/lib/music/anime-themes';
import './anime-music.css';

type Song = { title: string; artist: string };
type Props = {
  active: boolean;
  canSearchSource: boolean;
  /** Catalogue metadata is not proof of an exact playable recording. */
  onSearchSource(song: Song): void;
};
type Shelf = 'openings' | 'endings' | 'popular' | 'series' | 'saved';
type Remote<T> = { value: T | null; pending: boolean; failed: boolean };
const idle = { value: null, pending: false, failed: false };
const loadSaved = () => {
  try { return decodeSavedAnimeThemes(localStorage.getItem(ANIME_THEMES_SAVED_KEY)); }
  catch { return []; }
};
const catalogueHome = 'https://animethemes.moe/';

function useCatalogueRequest<T>(active: boolean) {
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
    }, 10000);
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
  }, []);
  React.useEffect(() => {
    if (!active) setState(row => row.pending ? { ...row, pending: false } : row);
    return () => { controller.current?.abort(); controller.current = null; };
  }, [active]);
  return [state, run] as const;
}

function RecordSleeve({ kind, mark, variation = 0 }: { kind: 'OP' | 'ED' | 'chart'; mark: string; variation?: number }) {
  // Original catalogue typography and geometry, not provider cover art.
  return <div className="oto-anime-sleeve" data-kind={kind} data-variation={variation % 3} aria-hidden="true">
    <i/><b>{mark}</b><span><Trans>TSUGI / SOUND ARCHIVE</Trans></span>
  </div>;
}

export function AnimeMusic({ active, canSearchSource, onSearchSource }: Props) {
  const [query, setQuery] = React.useState('');
  const [submitted, setSubmitted] = React.useState('');
  const [selected, setSelected] = React.useState<number | null>(null);
  const [filter, setFilter] = React.useState<'all' | ThemeKind>('all');
  const [saved, setSaved] = React.useState(loadSaved);
  const [saveFailed, setSaveFailed] = React.useState(false);
  const [expanded, setExpanded] = React.useState<{ OP: boolean; ED: boolean }>({ OP: false, ED: false });
  const [view, setView] = React.useState<Shelf>('openings');
  const [chartExpanded, setChartExpanded] = React.useState(false);
  const [catalogue, fetchBrowse] = useCatalogueRequest<AnimeThemePage>(active);
  const [chart, loadChart] = useCatalogueRequest<AnimeChartSong[]>(active);
  const [search, fetchSearch] = useCatalogueRequest<AnimeThemePage>(active);
  const root = React.useRef<HTMLElement | null>(null);
  const queryInput = React.useRef<HTMLInputElement | null>(null);
  const browsePage = React.useRef(1);

  const refreshChart = React.useCallback(() => void loadChart(fetchAnimeChart, true), [loadChart]);
  const loadBrowse = React.useCallback((page: number) => {
    browsePage.current = page;
    void fetchBrowse(signal => browseAnimeThemes(page, signal), true);
  }, [fetchBrowse]);
  React.useEffect(() => {
    if (active && !catalogue.value && !catalogue.pending && !catalogue.failed) loadBrowse(1);
  }, [active, catalogue, loadBrowse]);
  React.useEffect(() => {
    if (active && !chart.value && !chart.pending && !chart.failed) refreshChart();
  }, [active, chart, refreshChart]);

  function jump(id: Shelf, input = false) {
    setView(id);
    const target = root.current?.querySelector<HTMLElement>('[data-anime-heading="' + id + '"]');
    if (input) queryInput.current?.focus({ preventScroll: true });
    else target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  function runSearch(term: string, number: number) {
    const next = normalizeAnimeThemeQuery(term);
    if (!active || next.length < 2) return;
    setSubmitted(next);
    setSelected(null);
    setFilter('all');
    void fetchSearch(signal => searchAnimeThemes(next, number, signal));
  }

  function toggle(entry: SavedAnimeTheme) {
    setSaveFailed(false);
    try {
      // Read the latest device-local snapshot before a write; selection never
      // starts a player or saves a different recording to the music library.
      const current = decodeSavedAnimeThemes(localStorage.getItem(ANIME_THEMES_SAVED_KEY));
      const next = toggleSavedAnimeTheme(current, entry);
      localStorage.setItem(ANIME_THEMES_SAVED_KEY, encodeSavedAnimeThemes(next));
      setSaved(next);
    } catch { setSaveFailed(true); }
  }

  const savedIds = new Set(saved.map(entry => animeThemeKey(entry.animeId, entry.theme.id)));
  const routes: [Shelf, string][] = [
    ['openings', t`Openings`], ['endings', t`Endings`], ['popular', t`Popular songs`],
    ['series', t`Search by series`], ['saved', t`Saved themes`],
  ];
  const filters = [{ id: 'all', title: t`All themes` }, { id: 'OP', title: t`Openings` }, { id: 'ED', title: t`Endings` }] as const;
  const seasonLabels = { winter: t`Winter`, spring: t`Spring`, summer: t`Summer`, fall: t`Fall` };
  const page = search.value;
  const anime = page?.results.find(row => row.id === (selected ?? (page.results.length === 1 ? page.results[0].id : null)));
  const entries = anime?.themes.filter(theme => filter === 'all' || theme.kind === filter)
    .map(theme => ({ animeId: anime.id, anime: anime.title, theme })) ?? [];
  const browse = catalogue.value?.results.flatMap(series => series.themes.map(theme => ({
    animeId: series.id, anime: series.title, theme,
  }))) ?? [];
  const featured = chart.value?.[0];
  const chartRows = chart.value ?? [];
  const useStarters = browse.length === 0 && (catalogue.failed || !catalogue.value || catalogue.value.page === 1);
  const starterSpotlight = !featured && useStarters ? animeStarterThemes[0] : undefined;

  function saveButton(entry: SavedAnimeTheme) {
    const title = entry.theme.title;
    const isSaved = savedIds.has(animeThemeKey(entry.animeId, entry.theme.id));
    const label = isSaved ? t`Remove saved theme: ${title}` : t`Save theme: ${title}`;
    return <button type="button" className="oto-anime-icon" aria-pressed={isSaved} onClick={() => toggle(entry)}
      aria-label={label} title={label}><BrushHeart aria-hidden fill={isSaved ? 'currentColor' : 'none'}/></button>;
  }
  function lookup(title: string, artist: string) {
    return <button type="button" className="oto-anime-icon" disabled={!canSearchSource}
      onClick={() => onSearchSource({ title, artist })} aria-label={t`Find in music source: ${title}`}
      title={canSearchSource ? t`Find in music source: ${title}` : t`Connect a music source to look up recordings.`}><BrushSearch aria-hidden/></button>;
  }
  function themeRow(entry: SavedAnimeTheme) {
    const theme = entry.theme;
    const mark = theme.kind + (theme.number ?? '');
    return <li key={animeThemeKey(entry.animeId, theme.id)} className="oto-anime-row">
      <RecordSleeve kind={theme.kind} mark={mark} variation={theme.id}/>
      <div className="oto-anime-credit"><strong>{theme.title}</strong>
        <small>{[theme.artists.join(', '), entry.anime].filter(Boolean).join(' · ')}</small>
      </div>
      <div className="oto-anime-row-actions">{saveButton(entry)}{lookup(theme.title, theme.artists.join(' '))}</div>
    </li>;
  }
  function openingCard(entry: SavedAnimeTheme) {
    const theme = entry.theme;
    return <li key={animeThemeKey(entry.animeId, theme.id)} className="oto-anime-cover-card">
      <div className="oto-anime-cover-wrap">
        <RecordSleeve kind={theme.kind} mark={theme.kind + (theme.number ?? '')} variation={theme.id}/>
        {lookup(theme.title, theme.artists.join(' '))}
      </div>
      <div className="oto-anime-cover-copy"><div className="oto-anime-credit">
        <strong>{theme.title}</strong><small>{[theme.artists.join(', '), entry.anime].filter(Boolean).join(' · ')}</small>
      </div>{saveButton(entry)}</div>
    </li>;
  }
  function category(kind: ThemeKind, key: 'openings' | 'endings') {
    const all = browse.filter(entry => entry.theme.kind === kind);
    const shown = all.slice(0, expanded[kind] ? 24 : 3);
    const starterRows = useStarters ? animeStarterThemes.filter(entry => entry.kind === kind) : [];
    return <section className="oto-anime-category" aria-labelledby={'oto-anime-' + key}>
      <div className="oto-anime-side-label">{kind === 'OP' ? <Trans>Side A</Trans> : <Trans>Side B</Trans>}</div>
      <div className="oto-anime-section-head">
        <h2 id={'oto-anime-' + key} data-anime-heading={key} tabIndex={-1}>{kind === 'OP' ? <Trans>Openings</Trans> : <Trans>Endings</Trans>}</h2>
        {all.length > 3 && <button type="button" className="oto-anime-text-button" aria-expanded={expanded[kind]}
          onClick={() => setExpanded(current => ({ ...current, [kind]: !current[kind] }))}>
          {expanded[kind] ? <Trans>Show fewer</Trans> : <Trans>Show more</Trans>}
        </button>}
      </div>
      {!!shown.length && <ul className={kind === 'OP' ? 'oto-anime-cover-grid' : 'oto-anime-rows'}>{shown.map(kind === 'OP' ? openingCard : themeRow)}</ul>}
      {!!starterRows.length && <ul className="oto-anime-rows">{starterRows.map((entry, index) =>
        <li key={entry.title} className="oto-anime-row">
          <RecordSleeve kind={entry.kind} mark={entry.kind} variation={index}/>
          <div className="oto-anime-credit"><strong>{entry.title}</strong>
            <small>{entry.artist} · {entry.series}</small>
            <a className="oto-anime-link" href={entry.credit} target="_blank" rel="noopener noreferrer"><Trans>Theme credit</Trans></a>
          </div>
          {lookup(entry.title, entry.artist)}
        </li>)}</ul>}
      {!shown.length && !starterRows.length && catalogue.pending && <p className="oto-anime-note" role="status"><Trans>Loading themes…</Trans></p>}
      {!shown.length && !starterRows.length && !catalogue.pending && !catalogue.failed && <p className="oto-anime-note"><Trans>No themes in this selection.</Trans></p>}
    </section>;
  }

  return <section ref={root} className="oto-anime-music" aria-label={t`Anime theme catalogue`} data-ui="anime-music">
    <nav className="oto-anime-jump" aria-label={t`Anime Music on this page`}>
      {routes.map(([id, label]) => <button key={id} type="button" aria-current={view === id ? 'location' : undefined}
        onClick={() => jump(id, id === 'series')}>{label}{id === 'saved' && !!saved.length && <small>{saved.length}</small>}</button>)}
    </nav>

    <div className="oto-anime-feature">
      <div className="oto-anime-spotlight" data-has-chart={!!featured}>
        <div className="oto-anime-spot-copy">
          <div className="oto-anime-kicker">{featured ? <Trans>From the chart</Trans> : starterSpotlight ? <Trans>Starter pick</Trans> : <Trans>Anime music archive</Trans>}</div>
          <h2 title={featured?.title ?? starterSpotlight?.title}>{featured?.title ?? starterSpotlight?.title ?? <Trans>Opening and ending themes</Trans>}</h2>
          <p>{featured ? featured.artist : starterSpotlight ? starterSpotlight.artist + ' · ' + starterSpotlight.series : <Trans>Find opening and ending tracks by anime title.</Trans>}</p>
          <div className="oto-anime-spot-actions">
            {(featured || starterSpotlight) && canSearchSource
              ? <button type="button" className="tsugi-read-action" onClick={() => { const track = featured ?? starterSpotlight; if (track) onSearchSource(track); }}><BrushSearch aria-hidden/><Trans>Find this song</Trans></button>
              : <button type="button" className="tsugi-read-action" onClick={() => jump('series', true)}><BrushSearch aria-hidden/><Trans>Search by series</Trans></button>}
          </div>
          {featured && <a className="oto-anime-link" href={featured.link} target="_blank" rel="noopener noreferrer"><Trans>Open in Apple Music</Trans></a>}
        </div>
        <div className="oto-anime-record" aria-hidden="true">
          <div className="oto-anime-vinyl"><i/></div>
          <RecordSleeve kind="chart" mark={featured ? String(featured.rank).padStart(2, '0') : t`OP / ED`}/>
        </div>
      </div>
      <section className="oto-anime-chart" aria-labelledby="oto-anime-popular">
        <h2 id="oto-anime-popular" data-anime-heading="popular" tabIndex={-1}><Trans>Popular anime songs</Trans></h2>
        <p><Trans>iTunes Store Japan · Anime genre</Trans></p>
        {!!chartRows.length && <ol className="oto-anime-rows oto-anime-chart-rows">
          {chartRows.slice(0, chartExpanded ? 10 : 4).map(row => <li key={row.id} className="oto-anime-row">
            <span className="oto-anime-rank">{String(row.rank).padStart(2, '0')}</span>
            <div className="oto-anime-credit"><a href={row.link} target="_blank" rel="noopener noreferrer" title={row.title}>{row.title}</a><small>{row.artist}</small></div>
            {lookup(row.title, row.artist)}
          </li>)}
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

    <div className="oto-anime-browse">
      {useStarters && <p className="oto-anime-note" role="status">
        {catalogue.failed ? <Trans>The AnimeThemes catalogue is unavailable. Showing starter picks.</Trans> : <Trans>Starter picks from official series and soundtrack credits.</Trans>}
      </p>}
      {catalogue.failed && !useStarters && <p className="oto-anime-note" role="status"><Trans>The AnimeThemes catalogue is unavailable. The chart and saved themes are separate.</Trans></p>}
      <div className="oto-anime-theme-pair">{category('OP', 'openings')}{category('ED', 'endings')}</div>
      <div className="oto-anime-section-head oto-anime-browse-footer">
        <a className="oto-anime-link" href={catalogueHome} target="_blank" rel="noopener noreferrer">{useStarters ? <Trans>Live catalogue · AnimeThemes</Trans> : <Trans>Newer series · AnimeThemes</Trans>}</a>
        <div className="oto-anime-controls" aria-label={t`Browse pages`}>
          {catalogue.failed && <button type="button" className="oto-anime-text-button" onClick={() => loadBrowse(browsePage.current)}><Trans>Retry themes</Trans></button>}
          {(catalogue.value?.page ?? 1) > 1 && <button type="button" className="oto-anime-text-button" disabled={catalogue.pending}
            onClick={() => loadBrowse((catalogue.value?.page ?? 1) - 1)}><Trans>Previous series</Trans></button>}
          {catalogue.value?.more && <button type="button" className="oto-anime-text-button" disabled={catalogue.pending}
            onClick={() => loadBrowse((catalogue.value?.page ?? 1) + 1)}><Trans>Next series</Trans></button>}
        </div>
      </div>
    </div>

    <section className="oto-anime-find" aria-labelledby="oto-anime-series">
      <div className="oto-anime-section-head">
        <div><h2 id="oto-anime-series" data-anime-heading="series" tabIndex={-1}><Trans>Search by series</Trans></h2>
          <p><Trans>Choose a series or season to see its themes.</Trans></p></div>
        <a className="oto-anime-link" href={catalogueHome} target="_blank" rel="noopener noreferrer"><Trans>Catalogue by AnimeThemes</Trans></a>
      </div>
      <form className="oto-anime-music-search" onSubmit={event => { event.preventDefault(); runSearch(query, 1); }}>
        <label htmlFor="anime-theme-query"><Trans>Anime title</Trans></label>
        <div><input id="anime-theme-query" ref={queryInput} className="tsugi-read-input" value={query} type="search" maxLength={100}
          onChange={event => setQuery(event.target.value)} />
          <button type="submit" className="tsugi-read-action" disabled={normalizeAnimeThemeQuery(query).length < 2 || search.pending}>
            <BrushSearch aria-hidden/><Trans>Search themes</Trans>
          </button>
        </div>
      </form>
      {search.pending && <p className="oto-anime-note" role="status"><Trans>Looking up anime themes…</Trans></p>}
      {search.failed && <p className="oto-anime-note" role="status"><Trans>AnimeThemes is unavailable right now. Saved themes are still available.</Trans></p>}
      {!search.pending && !search.failed && page && !page.results.length && <p className="oto-anime-note" role="status"><Trans>No anime matched that title.</Trans></p>}
      {page && !!page.results.length && <>
        <ul className="oto-anime-music-series" aria-label={t`Anime results`}>
          {page.results.map(row => <li key={row.id}><button type="button" className="tsugi-read-action"
            aria-pressed={row.id === anime?.id} onClick={() => {setSelected(row.id);setFilter('all');}}>
            <span>{row.title}</span>
            {(row.year || row.season) && <small>{[row.season && seasonLabels[row.season], row.year].filter(Boolean).join(' ')}</small>}
          </button></li>)}
        </ul>
        {(page.page > 1 || page.more) && <div className="oto-anime-controls" aria-label={t`Catalogue pages`}>
          <button type="button" className="oto-anime-text-button" disabled={search.pending || page.page <= 1} onClick={() => runSearch(submitted, page.page - 1)}><Trans>Previous results</Trans></button>
          <button type="button" className="oto-anime-text-button" disabled={search.pending || !page.more} onClick={() => runSearch(submitted, page.page + 1)}><Trans>More results</Trans></button>
        </div>}
      </>}
      {anime && <div className="oto-anime-selection">
        <div className="oto-anime-section-head"><h3>{anime.title}</h3>
          <div className="oto-anime-controls oto-anime-filter" role="group" aria-label={t`Theme types`}>
            {filters.map(option => <button key={option.id} className="tsugi-read-action" type="button" aria-pressed={filter === option.id} onClick={() => setFilter(option.id)}>{option.title}</button>)}
          </div>
        </div>
        {!entries.length && <p className="oto-anime-note" role="status"><Trans>No themes in this view.</Trans></p>}
        <ul className="oto-anime-rows" aria-label={t`Theme songs`}>{entries.map(themeRow)}</ul>
      </div>}
    </section>

    <section className="oto-anime-saved" aria-labelledby="oto-anime-saved">
      <div className="oto-anime-section-head"><div>
        <h2 id="oto-anime-saved" data-anime-heading="saved" tabIndex={-1}><Trans>Saved themes</Trans></h2>
        <p><Trans>Kept on this device.</Trans></p>
      </div></div>
      {!saved.length && <p className="oto-anime-note"><Trans>Save an opening or ending to find it here later.</Trans></p>}
      {!!saved.length && <ul className="oto-anime-rows" aria-label={t`Saved theme songs`}>{saved.map(themeRow)}</ul>}
    </section>

    <footer className="oto-anime-footer">
      {saveFailed && <p role="alert"><Trans>The change could not be saved on this device.</Trans></p>}
      <p>{canSearchSource
        ? <Trans>Theme matches are looked up in your music source. Availability and versions may vary.</Trans>
        : <Trans>Connect a music source to look up recordings.</Trans>}</p>
    </footer>
  </section>;
}
