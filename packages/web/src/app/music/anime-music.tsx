import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { BrushDisc, BrushHeart, BrushSearch } from '@/components/tsugi-icons';
import {
  ANIME_THEMES_SAVED_KEY, animeThemeKey, decodeSavedAnimeThemes, encodeSavedAnimeThemes, normalizeAnimeThemeQuery,
  searchAnimeThemes, toggleSavedAnimeTheme, type AnimeThemePage, type SavedAnimeTheme,
  type ThemeKind,
} from '@/lib/music/anime-themes';
import './anime-music.css';

type Props = {
  active: boolean;
  canSearchSource: boolean;
  /** Catalogue metadata is not proof of an exact playable recording. */
  onSearchSource(song: { title: string; artist: string }): void;
};
const loadSaved = () => {
  try { return decodeSavedAnimeThemes(localStorage.getItem(ANIME_THEMES_SAVED_KEY)); }
  catch { return []; }
};

export function AnimeMusic({ active, canSearchSource, onSearchSource }: Props) {
  const [query, setQuery] = React.useState('');
  const [submitted, setSubmitted] = React.useState('');
  const [page, setPage] = React.useState<AnimeThemePage | null>(null);
  const [selected, setSelected] = React.useState<number | null>(null);
  const [filter, setFilter] = React.useState<'all' | ThemeKind>('all');
  const [savedView, setSavedView] = React.useState(false);
  const [saved, setSaved] = React.useState(loadSaved);
  const [loading, setLoading] = React.useState(false);
  const [searchFailed, setSearchFailed] = React.useState(false);
  const [saveFailed, setSaveFailed] = React.useState(false);
  const controller = React.useRef<AbortController | null>(null);

  React.useEffect(() => {
    if (!active && controller.current) {
      controller.current.abort();
      controller.current = null;
      setLoading(false);
    }
    return () => { controller.current?.abort(); };
  }, [active]);

  async function search(term: string, number: number) {
    const next = normalizeAnimeThemeQuery(term);
    if (!active || next.length < 2) return;
    controller.current?.abort();
    const pending = new AbortController();
    controller.current = pending;
    const timeout = window.setTimeout(() => {
      if (controller.current !== pending || pending.signal.aborted) return;
      pending.abort();
      setSearchFailed(true);
      setLoading(false);
    }, 10000);
    setSubmitted(next);
    setSavedView(false);
    setLoading(true);
    setSearchFailed(false);
    setSaveFailed(false);
    if (number === 1) { setPage(null); setSelected(null); }
    try {
      const result = await searchAnimeThemes(next, number, pending.signal);
      if (controller.current !== pending || pending.signal.aborted) return;
      setPage(result);
      setSelected(result.results.length === 1 ? result.results[0].id : null);
    } catch {
      if (controller.current === pending && !pending.signal.aborted) setSearchFailed(true);
    } finally {
      window.clearTimeout(timeout);
      if (controller.current === pending) {
        controller.current = null;
        setLoading(false);
      }
    }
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

  const anime = page?.results.find(row => row.id === selected);
  const entries = (savedView ? saved : anime?.themes.map(theme => ({ animeId: anime.id, anime: anime.title, theme })) ?? [])
    .filter(row => filter === 'all' || row.theme.kind === filter);
  const savedIds = new Set(saved.map(entry => animeThemeKey(entry.animeId, entry.theme.id)));
  const filters = [{ id: 'all', title: t`All themes` }, { id: 'OP', title: t`Openings` }, { id: 'ED', title: t`Endings` }] as const;
  const seasonLabels = { winter: t`Winter`, spring: t`Spring`, summer: t`Summer`, fall: t`Fall` };
  const songsVisible = savedView || !!anime;
  return <section className="oto-anime-music" aria-label={t`Anime theme catalogue`} data-ui="anime-music">
    <div className="oto-anime-music-intro">
      <div><h2><Trans>Opening and ending themes</Trans></h2>
        <p><Trans>Search by anime title, then look up a theme in your music source.</Trans></p></div>
      <a href="https://animethemes.moe/" target="_blank" rel="noopener noreferrer"><Trans>Catalogue by AnimeThemes</Trans></a>
    </div>
    <form className="oto-anime-music-search" onSubmit={event => { event.preventDefault(); void search(query, 1); }}>
      <label htmlFor="anime-theme-query"><Trans>Anime title</Trans></label>
      <div><input id="anime-theme-query" className="tsugi-read-input" value={query} maxLength={100} onChange={event => setQuery(event.target.value)} />
        <button type="submit" className="tsugi-read-action" disabled={normalizeAnimeThemeQuery(query).length < 2 || loading}>
          <BrushSearch aria-hidden/><Trans>Search themes</Trans>
        </button>
      </div>
    </form>
    <div className="oto-anime-music-tabs oto-library-tabs" role="group" aria-label={t`Theme library`}>
      <button type="button" className="tsugi-read-action" aria-pressed={!savedView} onClick={() => setSavedView(false)}><Trans>Catalogue</Trans></button>
      <button type="button" className="tsugi-read-action" aria-pressed={savedView} onClick={() => {setSaved(loadSaved());setSavedView(true);}}><BrushHeart aria-hidden/><Trans>Saved themes</Trans> <span>{saved.length}</span></button>
    </div>
    {!savedView && <>
      {loading && <p role="status"><Trans>Looking up anime themes…</Trans></p>}
      {searchFailed && <p role="status"><Trans>AnimeThemes is unavailable right now. Saved themes are still available.</Trans></p>}
      {!loading && !searchFailed && page && !page.results.length && <p role="status"><Trans>No anime matched that title.</Trans></p>}
      {page && !!page.results.length && <>
        <ul className="oto-anime-music-series" aria-label={t`Anime results`}>
          {page.results.map(row => <li key={row.id}><button type="button" className="tsugi-read-action"
            aria-pressed={row.id === selected} onClick={() => setSelected(row.id)}>
            <BrushDisc aria-hidden/><span>{row.title}</span>
            {(row.year || row.season) && <small>{[row.season && seasonLabels[row.season], row.year].filter(Boolean).join(' ')}</small>}
          </button></li>)}
        </ul>
        {(page.page > 1 || page.more) && <div className="oto-anime-music-tabs" aria-label={t`Catalogue pages`}>
          <button type="button" className="tsugi-read-action" disabled={loading || page.page <= 1} onClick={() => void search(submitted, page.page - 1)}><Trans>Previous results</Trans></button>
          <button type="button" className="tsugi-read-action" disabled={loading || !page.more} onClick={() => void search(submitted, page.page + 1)}><Trans>More results</Trans></button>
        </div>}
      </>}
    </>}
    {saveFailed && <p role="alert"><Trans>The change could not be saved on this device.</Trans></p>}
    {songsVisible && <div className="oto-anime-music-selection">
      <h3>{savedView ? <Trans>Saved themes</Trans> : anime?.title}</h3>
      <div className="oto-anime-music-tabs oto-catalog-filters" role="group" aria-label={t`Theme types`}>
        {filters.map(option => <button key={option.id} className="tsugi-read-action" type="button" aria-pressed={filter === option.id} onClick={() => setFilter(option.id)}>{option.title}</button>)}
      </div>
      {!entries.length && <p role="status"><Trans>No themes in this view.</Trans></p>}
      <ul className="oto-anime-music-tracks" aria-label={t`Theme songs`}>
        {entries.map(entry => {
          const { theme } = entry;
          const { title } = theme;
          const key = animeThemeKey(entry.animeId, theme.id), isSaved = savedIds.has(key);
          return <li key={key}>
            <span className="oto-anime-music-kind">{theme.kind}{theme.number ?? ''}</span>
            <div className="oto-anime-music-credit"><strong>{theme.title}</strong>
              <small>{[theme.artists.join(', '), savedView ? entry.anime : ''].filter(Boolean).join(' · ')}</small>
            </div>
            <div className="oto-anime-music-row-actions">
              <button type="button" className="tsugi-read-action" aria-pressed={isSaved} onClick={() => toggle(entry)}
                aria-label={isSaved ? t`Remove saved theme: ${title}` : t`Save theme: ${title}`}>
                <BrushHeart aria-hidden fill={isSaved ? 'currentColor' : 'none'}/><span>{isSaved ? <Trans>Saved</Trans> : <Trans>Save</Trans>}</span>
              </button>
              <button type="button" className="tsugi-read-action" disabled={!canSearchSource}
                onClick={() => onSearchSource({title: theme.title, artist: theme.artists.join(' ')})}><BrushSearch aria-hidden/><Trans>Find in music source</Trans></button>
            </div>
          </li>;
        })}
      </ul>
      {!!entries.length && !canSearchSource && <p><Trans>Connect a music source to look up recordings.</Trans></p>}
    </div>}
  </section>;
}
