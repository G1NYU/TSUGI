/** Pure MN6 identity matching. No network, playback sources or persistent data. */
export type MusicBrainzQuery =
  | { kind: 'artist'; name: string }
  | { kind: 'release-group'; title: string; artist: string; artistId?: string }
  | { kind: 'recording'; title: string; artist: string; artistId?: string; isrc?: string };

export type MusicBrainzMatch = { kind: MusicBrainzQuery['kind']; id: string; title: string };
export const MUSICBRAINZ_LIMIT = 12;

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function mbid(value: unknown): string | undefined {
  return typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)
    ? value.toLowerCase() : undefined;
}

function clean(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 200 ||
      /[\u0000-\u001f\u007f]|:\/\/|^\s*(?:[a-z]:[\\/]|[\\/]{2}|file:|data:|blob:)/i.test(value)) return;
  return value.trim().normalize('NFC') || undefined;
}

function normalized(value: unknown): string | undefined {
  return clean(value)?.replace(/\s+/gu, ' ').toLowerCase();
}

function normalizedIsrc(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 20) return;
  const code = value.replace(/-/g, '').toUpperCase();
  return /^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$/.test(code) ? code : undefined;
}

const phrase = (value: string) => '"' + value.replace(/[\\"]/g, '\\$&') + '"';

/** The native client will own endpoint, identification, throttling and timeouts. */
export function musicBrainzSearchQuery(lookup: MusicBrainzQuery): string | undefined {
  if (lookup.kind === 'artist') {
    const name = clean(lookup.name);
    return name ? 'artist:' + phrase(name) : undefined;
  }
  const title = clean(lookup.title), artist = clean(lookup.artist), artistId = mbid(lookup.artistId);
  if (!title || !artist || (lookup.artistId && !artistId)) return;
  if (lookup.kind === 'recording' && lookup.isrc) {
    const isrc = normalizedIsrc(lookup.isrc);
    return isrc ? 'isrc:' + isrc : undefined;
  }
  const titleField = lookup.kind === 'release-group' ? 'releasegroup' : 'recording';
  const credit = artistId ? 'arid:' + artistId : 'artistname:' + phrase(artist);
  return titleField + ':' + phrase(title) + ' AND ' + credit;
}

/** Never use search rank as identity. Same-name releases/recordings, partial
 * result pages and mismatched credits leave the original metadata untouched. */
export function matchMusicBrainz(lookup: MusicBrainzQuery, response: unknown): MusicBrainzMatch | undefined {
  if (!musicBrainzSearchQuery(lookup) || !object(response)) return;
  const field = lookup.kind === 'artist' ? 'artists' : lookup.kind === 'release-group' ? 'release-groups' : 'recordings';
  const rows = response[field];
  if (!Array.isArray(rows) || rows.length > MUSICBRAINZ_LIMIT ||
      typeof response.count !== 'number' || !Number.isSafeInteger(response.count) ||
      response.count !== rows.length || response.offset !== 0) return;
  if (lookup.kind === 'artist') {
    const name = normalized(lookup.name);
    const matches = new Map<string, MusicBrainzMatch>();
    for (const row of rows) {
      if (!object(row)) continue;
      const title = clean(row.name), id = mbid(row.id);
      if (title && id && normalized(title) === name) matches.set(id, { kind: 'artist', id, title });
    }
    return matches.size === 1 ? matches.values().next().value : undefined;
  }
  const artist = normalized(lookup.artist), title = normalized(lookup.title), artistId = mbid(lookup.artistId);
  const isrc = lookup.kind === 'recording' ? normalizedIsrc(lookup.isrc) : undefined;
  const matches = new Map<string, MusicBrainzMatch>();
  for (const row of rows) {
    if (!object(row)) continue;
    const id = mbid(row.id), displayTitle = clean(row.title), credits = row['artist-credit'];
    if (!id || !displayTitle || normalized(displayTitle) !== title || !Array.isArray(credits) ||
        credits.length === 0 || credits.length > 16) continue;
    if (credits.length > 1 && !artistId && !isrc) continue;
    const creditMatches = credits.some(entry => object(entry) && object(entry.artist) &&
      !!mbid(entry.artist.id) && (artistId ? mbid(entry.artist.id) === artistId
        : normalized(entry.name) === artist || normalized(entry.artist.name) === artist));
    if (!creditMatches || (isrc && (!Array.isArray(row.isrcs) || row.isrcs.length > 32 ||
        !row.isrcs.some(code => normalizedIsrc(code) === isrc)))) continue;
    matches.set(id, { kind: lookup.kind, id, title: displayTitle });
  }
  return matches.size === 1 ? matches.values().next().value : undefined;
}

type ArtworkSelection = {
  hasProviderArtwork: boolean;
  view: 'release-group' | 'release';
  group?: MusicBrainzMatch;
  exactEdition?: { releaseId: string; releaseGroupId: string };
};

type CoverCandidate = {
  scope: 'release-group' | 'release';
  url: string;
};

/** A release-group hit does not establish an edition's artwork. The caller must
 * resolve an exact edition separately and retain working provider artwork. */
export function musicBrainzCoverCandidate(selection: ArtworkSelection): CoverCandidate | undefined {
  if (selection.hasProviderArtwork || selection.group?.kind !== 'release-group') return;
  const groupId = mbid(selection.group.id);
  if (!groupId) return;
  if (selection.view === 'release-group') {
    return { scope:'release-group', url:'https://coverartarchive.org/release-group/' + groupId + '/front-500' };
  }

  const releaseId = mbid(selection.exactEdition?.releaseId);
  if (!releaseId || mbid(selection.exactEdition?.releaseGroupId) !== groupId) return;
  return { scope:'release', url:'https://coverartarchive.org/release/' + releaseId + '/front-500' };
}
