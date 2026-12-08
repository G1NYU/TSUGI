/** AnimeThemes catalogue metadata only. This module never requests or returns media URLs. */
export const ANIME_THEMES_ORIGIN = 'https://api.animethemes.moe';
const PAGE_SIZE = 8;
export const ITUNES_ANIME_CHART = 'https://itunes.apple.com/jp/rss/topsongs/limit=10/genre=29/json';
export const ITUNES_ANIME_CHART_PAGE = 'https://music.apple.com/jp/new/top-charts/songs/?genreId=29';
const MAX_PAGE = 30;
const MAX_BYTES = 768 * 1024;
const MAX_SAVED = 250;
const MAX_SAVED_TEXT = 420_000;
export const ANIME_THEMES_SAVED_KEY = 'tsugi-anime-themes-v1';

export type ThemeKind = 'OP' | 'ED';
export type AnimeSeason = 'winter' | 'spring' | 'summer' | 'fall';
export type ThemeSong = { id: number; kind: ThemeKind; number: number | null; title: string; artists: string[] };
export type AnimeThemedSeries = { id: number; title: string; year: number | null; season: AnimeSeason | null; themes: ThemeSong[] };
export type SavedAnimeTheme = { animeId: number; anime: string; theme: ThemeSong };
export type AnimeThemePage = { results: AnimeThemedSeries[]; page: number; more: boolean };
export type AnimeChartSong = { id: string; rank: number; title: string; artist: string; link: string };

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function boundedTitle(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const title = value.trim();
  return title && title.length <= 240 && !/[\x00-\x1f\x7f]/u.test(title) ? title : undefined;
}
function integer(value: unknown, min: number, max: number): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max ? value : undefined;
}
const id = (value: unknown) => integer(value, 1, 2147483647);
const uniqueArtists = (list: unknown[]) => [...new Set(list.map(boundedTitle).filter((value): value is string => !!value))].slice(0, 12);
function song(value: unknown): ThemeSong | undefined {
  const x = object(value);
  const title = boundedTitle(x?.title), key = id(x?.id);
  if (!title || !key || (x?.kind !== 'OP' && x?.kind !== 'ED') || !Array.isArray(x.artists)) return undefined;
  return { id: key, kind: x.kind, number: integer(x.number, 1, 999) ?? null, title, artists: uniqueArtists(x.artists.slice(0, 24)) };
}
export function normalizeAnimeThemeQuery(value: string) {
  return value.trim().replace(/\s+/gu, ' ').slice(0, 100);
}
export function animeThemeRequest(query: string, page: number) {
  const q = normalizeAnimeThemeQuery(query);
  if (q.length < 2 || !integer(page, 1, MAX_PAGE)) throw Error('anime-theme-query');
  const url = new URL('/anime/', ANIME_THEMES_ORIGIN);
  url.searchParams.set('q', q);
  url.searchParams.set('page[size]', String(PAGE_SIZE));
  url.searchParams.set('page[number]', String(page));
  url.searchParams.set('include', 'animethemes.song.artists');
  return url;
}
export function animeThemeBrowseRequest(page: number) {
  if (!integer(page, 1, MAX_PAGE)) throw Error('anime-theme-page');
  const url = new URL('/anime/', ANIME_THEMES_ORIGIN);
  url.searchParams.set('page[size]', String(PAGE_SIZE));
  url.searchParams.set('page[number]', String(page));
  url.searchParams.set('include', 'animethemes.song.artists');
  url.searchParams.set('sort', '-year,-id');
  return url;
}
export function parseAnimeThemePage(raw: unknown, page: number): AnimeThemePage {
  const data = object(raw);
  if (!Array.isArray(data?.anime) || data.anime.length > PAGE_SIZE) throw Error('anime-theme-response');
  const usedAnimeIds = new Set<number>();
  const results: AnimeThemedSeries[] = [];
  for (const resource of data.anime) {
    const row = object(resource), animeId = id(row?.id), title = boundedTitle(row?.name);
    if (!row || !animeId || !title || usedAnimeIds.has(animeId)) continue;
    usedAnimeIds.add(animeId);
    const themes: ThemeSong[] = [];
    const usedThemeIds = new Set<number>();
    for (const entry of (Array.isArray(row.animethemes) ? row.animethemes : []).slice(0, 100)) {
      const t = object(entry), track = object(t?.song);
      const item = song({ id: t?.id, kind: t?.type, number: t?.sequence, title: track?.title,
        artists: (Array.isArray(track?.artists) ? track.artists : []).slice(0, 24).map(value => object(value)?.name) });
      if (!item || usedThemeIds.has(item.id)) continue;
      usedThemeIds.add(item.id);
      themes.push(item);
    }
    const rawSeason = typeof row.season === 'string' ? row.season.toLowerCase() : '';
    const season = rawSeason === 'winter' || rawSeason === 'spring' || rawSeason === 'summer' || rawSeason === 'fall' ? rawSeason : null;
    themes.sort((a,b) => (a.kind === b.kind ? 0 : a.kind === 'OP' ? -1 : 1) || (a.number ?? 1000) - (b.number ?? 1000));
    results.push({ id: animeId, title, year: integer(row.year, 1900, 2200) ?? null, season, themes });
  }
  const last = integer(object(data.meta)?.last_page, 1, 10000);
  // Construct requests locally; never follow a provider-supplied link to another host.
  const next = object(data.links)?.next;
  // AnimeThemes also uses simple pagination (no last_page). Treat its next
  // link only as a boolean availability hint, never a request target.
  return { results, page, more: page < MAX_PAGE && (last ? page < last : typeof next === 'string' && next.length > 0) };
}
async function fetchCatalogueJSON(url: URL, signal: AbortSignal, request: typeof fetch) {
  const response = await request(url, { signal, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', headers: { Accept: 'application/json' } });
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > MAX_BYTES) throw Error('anime-theme-response');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0, text = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > MAX_BYTES) throw Error('anime-theme-response');
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode()) as unknown;
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
export async function searchAnimeThemes(query: string, page: number, signal: AbortSignal, request: typeof fetch = fetch) {
  return parseAnimeThemePage(await fetchCatalogueJSON(animeThemeRequest(query, page), signal, request), page);
}
export async function browseAnimeThemes(page: number, signal: AbortSignal, request: typeof fetch = fetch) {
  return parseAnimeThemePage(await fetchCatalogueJSON(animeThemeBrowseRequest(page), signal, request), page);
}
/** Public iTunes Store Japan top songs by Anime genre, not anime play counts or
 * verified OP/ED credits. Keep provider order, with no art or preview URLs. */
export function parseAnimeChart(raw: unknown): AnimeChartSong[] {
  const feed = object(object(raw)?.feed), entries = feed?.entry;
  if (!Array.isArray(entries) || entries.length > 10) throw Error('anime-chart-response');
  const seen = new Set<string>();
  const songs: AnimeChartSong[] = [];
  for (const [index, rawEntry] of entries.entries()) {
    const row = object(rawEntry), itemId = object(row?.id);
    const category = object(object(row?.category)?.attributes)?.['im:id'];
    const trackId = object(itemId?.attributes)?.['im:id'];
    const title = boundedTitle(object(row?.['im:name'])?.label);
    const artist = boundedTitle(object(row?.['im:artist'])?.label);
    const link = itemId?.label;
    if ((category !== '29' && category !== 29) || typeof trackId !== 'string' ||
      !/^\d{1,20}$/u.test(trackId) || seen.has(trackId) || !title || !artist || typeof link !== 'string' || link.length > 1200) continue;
    try {
      const url = new URL(link);
      if ((url.origin !== 'https://music.apple.com' && url.origin !== 'https://itunes.apple.com') ||
        url.username || url.password || !/^\/jp\/album\/(?:[^/]+\/)?(?:id)?[1-9]\d{0,19}$/u.test(url.pathname) ||
        url.searchParams.get('i') !== trackId) continue;
      seen.add(trackId);
      url.search = '';
      url.searchParams.set('i', trackId);
      url.hash = '';
      songs.push({ id: trackId, rank: index + 1, title, artist, link: url.href });
    } catch { /* Discard malformed/unofficial track links. */ }
  }
  return songs;
}
export async function fetchAnimeChart(signal: AbortSignal, request: typeof fetch = fetch) {
  return parseAnimeChart(await fetchCatalogueJSON(new URL(ITUNES_ANIME_CHART), signal, request));
}
export const animeThemeKey = (animeId: number, themeId: number) => animeId + ':' + themeId;
export function decodeSavedAnimeThemes(raw: string | null): SavedAnimeTheme[] {
  if (!raw || raw.length > MAX_SAVED_TEXT) return [];
  try {
    const data = object(JSON.parse(raw));
    if (data?.version !== 1 || !Array.isArray(data.themes) || data.themes.length > MAX_SAVED) return [];
    const rows = new Map<string, SavedAnimeTheme>();
    for (const row of data.themes) {
      const entry = object(row), animeId = id(entry?.animeId), anime = boundedTitle(entry?.anime), theme = song(entry?.theme);
      if (animeId && anime && theme) rows.set(animeThemeKey(animeId, theme.id), { animeId, anime, theme });
    }
    return [...rows.values()];
  } catch { return []; }
}
export function encodeSavedAnimeThemes(themes: readonly SavedAnimeTheme[]) {
  if (themes.length > MAX_SAVED) throw Error('anime-theme-save-limit');
  const raw = JSON.stringify({ version: 1, themes });
  if (raw.length > MAX_SAVED_TEXT) throw Error('anime-theme-save-limit');
  return raw;
}
export function toggleSavedAnimeTheme(rows: readonly SavedAnimeTheme[], entry: SavedAnimeTheme) {
  const index = rows.findIndex(row => row.animeId === entry.animeId && row.theme.id === entry.theme.id);
  if (index >= 0) return rows.filter((_, i) => i !== index);
  if (rows.length >= MAX_SAVED) throw Error('anime-theme-save-limit');
  if (!id(entry.animeId) || !boundedTitle(entry.anime) || !song(entry.theme)) throw Error('anime-theme-save-entry');
  return [entry, ...rows];
}
