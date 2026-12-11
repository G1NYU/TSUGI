import { ANIME_THEMES_ORIGIN, animeThemeRequestByMalId, boundedThemeTitle, fetchAnimeCatalogueJSON, type AnimeThemeCredit } from './anime-themes';
import { findOpeningsMoeClip } from './openings-moe';

export type TvClipSource = 'animethemes' | 'openings-moe';
export type TvClip = { source: TvClipSource; url: string; media: 'audio' | 'video'; pageUrl: string };
export const TV_CLIP_SOURCES = ['animethemes', 'openings-moe'] as const;
export const TV_VIDEO_SOURCES = ['openings-moe', 'animethemes'] as const;

const record = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const rows = (value: unknown, maximum: number) => Array.isArray(value) && value.length <= maximum
  ? value.map(record).filter(row => row !== undefined) : [];
const id = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 2147483647;
const fold = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[‘’']/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function clipUrl(value: unknown, media: TvClip['media']): string | undefined {
  if (typeof value !== 'string' || value.length > 700) return;
  try {
    const url = new URL(value);
    const host = media === 'audio' ? 'a.animethemes.moe' : 'v.animethemes.moe';
    const ext = media === 'audio' ? /\.(?:ogg|opus)$/i : /\.webm$/i;
    if (url.protocol === 'https:' && url.hostname === host && !url.port && !url.username && !url.password &&
      !url.search && !url.hash && ext.test(url.pathname) && !/%(?:2f|5c|00)/i.test(url.pathname)) return url.href;
  } catch { /* Invalid provider link. */ }
}

export function animeThemesClipRequest(credit: AnimeThemeCredit): URL | null {
  const title = boundedThemeTitle(credit.anime);
  if (!title) return null;
  let url = new URL('/anime/', ANIME_THEMES_ORIGIN);
  if (credit.provider === 'mal') {
    if (!id(credit.animeId)) return null;
    url = animeThemeRequestByMalId(credit.animeId);
  } else if (id(credit.animeId)) url.searchParams.set('filter[id]', String(credit.animeId));
  else url.searchParams.set('q', title);
  const scope = credit.provider === 'mal' ? 'resources,' : '';
  url.searchParams.set('include', scope + 'animethemes.song.artists,animethemes.animethemeentries.videos.audio');
  url.searchParams.set('page[size]', '8');
  return url;
}

/** AnimeThemes supplies audio from this theme's video, not an album track.
 * Prefer that audio and only fall back to the same entry's allowed WebM. */
export function parseAnimeThemesClip(raw: unknown, credit: AnimeThemeCredit, videoOnly = false): TvClip | null {
  const data = record(raw);
  if (record(data?.links)?.next || Number(record(data?.meta)?.last_page ?? 1) > 1) return null;
  const matchingAnime = rows(data?.anime, 8).filter(row => {
    if (credit.provider === 'mal') return rows(row.resources, 100).some(resource =>
      resource.site === 'MyAnimeList' && (resource.external_id === credit.animeId || resource.external_id === String(credit.animeId)));
    if (id(credit.animeId)) return row.id === credit.animeId;
    return fold(boundedThemeTitle(row.name) ?? '') === fold(credit.anime);
  });
  const [anime] = matchingAnime;
  if (!anime || matchingAnime.length !== 1) return null;
  const intendedArtist = fold(credit.theme.artists.join(' '));
  const intendedTitle = fold(credit.theme.title);
  if (!intendedTitle) return null;
  const themes = rows(anime.animethemes, 150).filter(row => {
    if (credit.provider !== 'mal' && id(credit.themeId) && row.id !== credit.themeId) return false;
    const song = record(row.song);
    const performer = fold(rows(song?.artists, 24).map(artist => boundedThemeTitle(artist.name) ?? '').join(' '));
    return row.type === credit.theme.kind && (credit.theme.number === null || (row.sequence ?? 1) === credit.theme.number)
      && intendedTitle === fold(boundedThemeTitle(song?.title) ?? '') && (!intendedArtist || performer === intendedArtist);
  });
  const [theme] = themes;
  if (!theme || themes.length !== 1) return null;
  const slug = typeof anime.slug === 'string' && /^[a-z0-9][a-z0-9_-]{0,180}$/i.test(anime.slug) ? anime.slug : '';
  const themeSlug = typeof theme.slug === 'string' && /^[a-z0-9][a-z0-9_-]{0,40}$/i.test(theme.slug) ? theme.slug : '';
  const pageUrl = slug ? 'https://animethemes.moe/anime/' + slug + (themeSlug ? '/' + themeSlug : '') : 'https://animethemes.moe/';
  const entries = rows(theme.animethemeentries, 32).sort((a, b) => Number(a.version ?? 1) - Number(b.version ?? 1));
  for (const entry of entries) {
    if (entry.nsfw === true || entry.spoiler === true) continue;
    const videos = rows(entry.videos, 40);
    if (!videoOnly) for (const video of videos) {
      const url = clipUrl(record(video.audio)?.link, 'audio');
      if (url) return { source: 'animethemes', url, media: 'audio', pageUrl };
    }
    for (const video of videos) {
      const url = clipUrl(video.link, 'video');
      if (url) return { source: 'animethemes', url, media: 'video', pageUrl };
    }
  }
  return null;
}

export async function findAnimeThemesClip(credit: AnimeThemeCredit, signal: AbortSignal, request: typeof fetch = fetch, videoOnly = false): Promise<TvClip | null> {
  const url = animeThemesClipRequest(credit);
  if (!url) return null;
  const raw = await fetchAnimeCatalogueJSON(url, signal, request);
  signal.throwIfAborted();
  return parseAnimeThemesClip(raw, credit, videoOnly);
}

export function resolveTvClip(source: TvClipSource, credit: AnimeThemeCredit, signal: AbortSignal, options?: { videoOnly?: boolean; openingsUid?: string }) {
  return source === 'animethemes' ? findAnimeThemesClip(credit, signal, fetch, options?.videoOnly)
    : findOpeningsMoeClip(credit, signal, fetch, options?.openingsUid);
}
