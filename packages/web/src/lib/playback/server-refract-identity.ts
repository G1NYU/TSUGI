/** Exact packed AIOStreams IDs; see core/src/jellyfin/ids.ts tryPack and unpack.
 * Do not interpret opaque IDs, raw paths or titles as external identities. An
 * AIOStreams hashed episode may supply its own exact packed sharedId. No credentials enter the native scope. */
export type ServerMedia = {
  Id?: string | null; Type?: string | null; Name?: string | null;
  SeriesId?: string | null; SeriesName?: string | null;
  ParentIndexNumber?: number | null; IndexNumber?: number | null;
  aiostreams?: { sharedId?: string };
  ProviderIds?: Record<string, string | null> | null;
};
export type ServerWatchIdentity = {
  mediaType: 'movie' | 'series'; itemId: string; videoId: string;
  title: string; episodeTitle: string | null;
};
function guidHex(id: unknown): string | null {
  return typeof id === 'string' && /^(?:[\da-f]{32}|[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})$/i.test(id)
    ? id.replace(/-/g, '').toLowerCase() : null;
}
function packed(id: unknown) {
  const hex = guidHex(id);
  if (!hex) return null;
  if (!hex.startsWith('a1') || hex.slice(26) !== '000000') return null;
  const kind = Number.parseInt(hex[2], 16), provider = Number.parseInt(hex[3], 16), media = Number.parseInt(hex.slice(4, 6), 16);
  const number = Number.parseInt(hex.slice(6, 18), 16);
  const season = Number.parseInt(hex.slice(18, 22), 16), episode = Number.parseInt(hex.slice(22, 26), 16);
  if (!Number.isSafeInteger(number) || number < 1 || ![1, 2, 3, 4, 5, 6, 7, 8].includes(provider) || ![1, 2, 3].includes(media)) return null;
  return { kind, provider, media, number, season, episode };
}
function externalId(p: NonNullable<ReturnType<typeof packed>>, movie: boolean): string | null {
  if (p.provider === 1 && p.number <= 999999999999) return 'tt' + String(p.number).padStart(7, '0');
  if (p.number > 0xffffffff) return null;
  if (p.provider === 2) return `tmdb:${movie ? 'movie' : 'tv'}:${p.number}`;
  if (p.provider === 3 && !movie) return `tvdb:${p.number}`;
  // Match AIOStreams' pinned IdParser namespaces. The native Refract
  // resolver validates the exact anime entry and episode mapping.
  const animeProvider = ({ 4: 'kitsu', 5: 'mal', 6: 'anilist', 7: 'anidb' } as Record<number, string>)[p.provider];
  return animeProvider ? `${animeProvider}:${p.number}` : null;
}
/** The movie DTO contains exact title-level provider identities. Never use
 * episode ProviderIds as series IDs: those identify the episode itself. */
function movieProviderId(ids: ServerMedia['ProviderIds']): string | null {
  const imdb = ids?.Imdb;
  if (typeof imdb === 'string' && /^tt[0-9]{1,12}$/.test(imdb) && Number(imdb.slice(2)) > 0) return imdb;
  const tmdb = ids?.Tmdb;
  if (typeof tmdb === 'string' && /^[1-9][0-9]{0,9}$/.test(tmdb) && Number(tmdb) <= 0xffffffff) return `tmdb:movie:${tmdb}`;
  return null;
}
function cleanTitle(s: string | null | undefined) {
  if (typeof s !== 'string') return '';
  return s.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120);
}
function confirmsOpaqueParent(item: ServerMedia, parent: ServerMedia | null | undefined, p: NonNullable<ReturnType<typeof packed>>, id: string): boolean {
  const parentHex = guidHex(item.SeriesId);
  if (!parentHex?.startsWith('b2') || parent?.Type !== 'Series' || guidHex(parent.Id) !== parentHex) return false;
  // A B2 series cannot be decoded. Corroborate the shared episode's exact
  // canonical title ID from this same server/user's fetched parent DTO.
  const key = ({ 1: 'Imdb', 2: 'Tmdb', 3: 'Tvdb', 4: 'Kitsu', 5: 'MyAnimeList', 6: 'AniList', 7: 'AniDB' } as Record<number, string>)[p.provider];
  if (!key) return false;
  const expected = p.provider === 1 ? id : String(p.number);
  return parent.ProviderIds?.[key] === expected;
}
export function serverWatchIdentity(item: ServerMedia, exactParent?: ServerMedia | null): ServerWatchIdentity | null {
  const hex = guidHex(item.Id);
  const own = packed(item.Id);
  // Opaque AIO movie IDs can still carry verified external provider IDs
  // from that exact movie DTO. Do not decode the hash or search by title.
  if (item.Type === 'Movie' && !own && hex?.startsWith('b2')) {
    const id = movieProviderId(item.ProviderIds), title = cleanTitle(item.Name);
    return id && title ? { mediaType: 'movie', itemId: id, videoId: id, title, episodeTitle: null } : null;
  }
  // Upstream emits sharedId only for an episode whose authoritative video ID
  // differs from its stored parent. The opaque b2 ID itself is never decoded.
  const shared = !own && item.Type === 'Episode' && guidHex(item.Id)?.startsWith('b2')
    ? packed(item.aiostreams?.sharedId) : null;
  const p = own ?? shared;
  if (!p) {
    // Anime providers encode alternate-entry videos without a season; older
    // AIO sharedEpisodeId implementations omit a shared ID for such videos.
    // The exact selected Episode DTO's own provider IDs may still be available.
    // Keep them distinctly typed: never confuse them with a series ID or
    // substitute the displayed numbering for an unknown entry.
    const parent = packed(item.SeriesId);
    if (item.Type === 'Episode' && hex?.startsWith('b2') && !item.aiostreams?.sharedId &&
        parent?.kind === 2 && parent.media === 3 && parent.season === 0xffff && parent.episode === 0xffff) {
      const ids = item.ProviderIds;
      const validNumber = (n: unknown): n is string => typeof n === 'string' && /^[1-9][0-9]{0,9}$/.test(n) && Number(n) <= 0xffffffff;
      const imdb = ids?.Imdb;
      const id = validNumber(ids?.Tvdb) ? `tvdb-episode:${ids.Tvdb}`
        : typeof imdb === 'string' && /^tt[0-9]{1,12}$/.test(imdb) && Number(imdb.slice(2)) > 0 ? `imdb-episode:${imdb}`
        : validNumber(ids?.Tmdb) ? `tmdb-episode:${ids.Tmdb}` : null;
      const title = cleanTitle(item.SeriesName);
      return id && title ? { mediaType: 'series', itemId: id, videoId: id, title, episodeTitle: cleanTitle(item.Name) || null } : null;
    }
    return null;
  }
  if (item.Type === 'Movie' && p.kind === 1 && (p.media === 1 || p.media === 3) && p.season === 0xffff && p.episode === 0xffff) {
    const id = externalId(p, true) ?? movieProviderId(item.ProviderIds), title = cleanTitle(item.Name);
    return id && title ? { mediaType: 'movie', itemId: id, videoId: id, title, episodeTitle: null } : null;
  }
  // AIO's unpack/entryEpisode contract explicitly accepts 0xffff as the
  // no-season sentinel for entry-relative episode IDs. The displayed DTO
  // coordinates may have been remapped through watch-state matching.
  const entryRelative = p.season === 0xffff && p.provider >= 4 && p.provider <= 7;
  if (item.Type !== 'Episode' || p.kind !== 4 || (p.media !== 2 && p.media !== 3) ||
      (p.season === 0xffff && !entryRelative) || p.episode === 0xffff || p.episode < 1) return null;
  if (!shared && !entryRelative && (p.season !== item.ParentIndexNumber || p.episode !== item.IndexNumber)) return null;
  const parent = packed(item.SeriesId);
  const id = externalId(p, false);
  if (!id) return null;
  if (!parent) {
    // Only the server-issued shared ID supplies exact canonical coordinates
    // for an opaque episode. Display season/episode and episode-level
    // ProviderIds are insufficient evidence of the matching series.
    if (!shared || !confirmsOpaqueParent(item, exactParent, p, id)) return null;
  } else {
    if (parent.kind !== 2 || parent.media !== p.media || parent.season !== 0xffff || parent.episode !== 0xffff) return null;
    if (!shared && (parent.provider !== p.provider || parent.number !== p.number)) return null;
  }
  const title = cleanTitle(item.SeriesName) || (!parent ? cleanTitle(exactParent?.Name) : '');
  // Anime-specific generators encode an entry-relative episode only, not a
  // Refract season. Server-supplied shared IDs use their canonical video slot.
  const videoId = p.provider >= 4 ? `${id}:${p.episode}` : `${id}:${p.season}:${p.episode}`;
  return id && title ? { mediaType: 'series', itemId: id, videoId, title, episodeTitle: cleanTitle(item.Name) || null } : null;
}
export function serverWatchProgress(identity: ServerWatchIdentity, positionMs: number, durationMs: number, completed = false) {
  if (!Number.isFinite(positionMs) || !Number.isFinite(durationMs) || durationMs < 1 || durationMs > 604800000 || positionMs < 0 || (!completed && positionMs < 1000)) return null;
  const duration = Math.floor(durationMs);
  return { ...identity, durationMs: duration, positionMs: completed ? duration : Math.min(duration, Math.floor(positionMs)), completed };
}
export async function serverRefractScope(base: string, userId: string | null | undefined): Promise<string | null> {
  if (!base || base.length > 4096 || !userId || userId.length > 256 || !globalThis.crypto?.subtle) return null;
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(['tsugi-refract-server-v1', base, userId])));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
}
