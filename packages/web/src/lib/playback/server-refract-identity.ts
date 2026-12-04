/** Exact packed AIOStreams IDs; see core/src/jellyfin/ids.ts tryPack and unpack.
 * Do not interpret hashed/opaque IDs, raw paths, titles, or alternate episode
 * numbering as an external identity. No credentials enter the native scope. */
export type ServerMedia = {
  Id?: string | null; Type?: string | null; Name?: string | null;
  SeriesId?: string | null; SeriesName?: string | null;
  ParentIndexNumber?: number | null; IndexNumber?: number | null;
};
export type ServerWatchIdentity = {
  mediaType: 'movie' | 'series'; itemId: string; videoId: string;
  title: string; episodeTitle: string | null;
};
function packed(id: string | null | undefined) {
  if (!id || !/^(?:[\da-f]{32}|[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})$/i.test(id)) return null;
  const hex = id.replace(/-/g, '').toLowerCase();
  if (!hex.startsWith('a1') || hex.slice(26) !== '000000') return null;
  const kind = Number.parseInt(hex[2], 16), provider = Number.parseInt(hex[3], 16), media = Number.parseInt(hex.slice(4, 6), 16);
  const number = Number.parseInt(hex.slice(6, 18), 16);
  const season = Number.parseInt(hex.slice(18, 22), 16), episode = Number.parseInt(hex.slice(22, 26), 16);
  if (!Number.isSafeInteger(number) || number < 1 || ![1, 2, 3, 4, 5, 6, 7].includes(provider) || ![1, 2, 3].includes(media)) return null;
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
function cleanTitle(s: string | null | undefined) {
  if (typeof s !== 'string') return '';
  return s.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120);
}
export function serverWatchIdentity(item: ServerMedia): ServerWatchIdentity | null {
  const p = packed(item.Id);
  if (!p) return null;
  if (item.Type === 'Movie' && p.kind === 1 && (p.media === 1 || p.media === 3) && p.season === 0xffff && p.episode === 0xffff) {
    const id = externalId(p, true), title = cleanTitle(item.Name);
    return id && title ? { mediaType: 'movie', itemId: id, videoId: id, title, episodeTitle: null } : null;
  }
  if (item.Type !== 'Episode' || p.kind !== 4 || (p.media !== 2 && p.media !== 3) || p.season === 0xffff || p.episode === 0xffff || p.episode < 1 || p.season !== item.ParentIndexNumber || p.episode !== item.IndexNumber) return null;
  const parent = packed(item.SeriesId);
  if (!parent || parent.kind !== 2 || parent.media !== p.media || parent.provider !== p.provider || parent.number !== p.number || parent.season !== 0xffff || parent.episode !== 0xffff) return null;
  const id = externalId(p, false), title = cleanTitle(item.SeriesName);
  // Anime-specific generators encode an entry-relative episode only. The
  // packed season still has to agree with the DTO, but is not Refract numbering.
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
