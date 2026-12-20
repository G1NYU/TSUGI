import { isEclipseCatalogueId, type EclipseTrack } from './eclipse';
import type { MusicProvider } from './providers';
import type { QueueEntry } from './queue';
import { exactDiscoveryTrack } from './metadata-discovery';

export type MusicSuggestions = { kind: 'radio' | 'artist' | 'related'; tracks: EclipseTrack[] };
const artistLabel = (name: string) => name.normalize('NFKC').trim().replace(/\s+/g, ' ');
const artistKey = (name: string) => artistLabel(name).toLowerCase();

/** Artist search is not radio. Only exact artist matches become suggestions;
 * no guessed similar artists, new provider, or public tracking service. */
export async function fetchMusicSuggestions(provider: Pick<MusicProvider,'search'|'radio'>, seed: EclipseTrack, signal?: AbortSignal): Promise<MusicSuggestions> {
  const kind = provider.radio ? 'radio' : 'artist';
  const query = seed.artist.trim();
  if (signal?.aborted) throw new DOMException('', 'AbortError');
  if (!provider.radio && (!query || query.length > 200 || /[\x00-\x1f\x7f]|:\/\//.test(query))) return { kind, tracks: [] };
  const tracks = provider.radio ? await provider.radio(seed, signal) : (await provider.search(query, signal)).tracks;
  if (signal?.aborted) throw new DOMException('', 'AbortError');
  return { kind, tracks: uniqueSuggestions(tracks, seed, kind === 'artist' ? artistKey(query) : undefined) };
}

function uniqueSuggestions(tracks: EclipseTrack[], seed: EclipseTrack, artist?: string): EclipseTrack[] {
  const seen = new Set([seed.id]);
  const result: EclipseTrack[] = [];
  for (const track of tracks) {
    if (!track.id || !track.title.trim() || seen.has(track.id) || (artist !== undefined && artistKey(track.artist) !== artist)) continue;
    seen.add(track.id);
    result.push(track);
    if (result.length >= 24) break;
  }
  return result;
}

type SearchProvider = Pick<MusicProvider, 'search'> & Partial<Pick<MusicProvider, 'detail'>>;
type MetadataRadio = Pick<MusicProvider, 'search' | 'radio'>;

type RecordingIdentity = Partial<Pick<EclipseTrack, 'title' | 'artist' | 'isrc'>>;
function recordingKey(track: RecordingIdentity): string {
  const artist = artistKey(track.artist ?? ''), title = artistKey(track.title ?? '');
  return artist && title ? artist + '\u0000' + title : '';
}
function sameRecording(a: RecordingIdentity, b: RecordingIdentity): boolean {
  const key = recordingKey(a);
  return (!!key && key === recordingKey(b)) || (!!a.isrc && !!b.isrc && a.isrc.toUpperCase() === b.isrc.toUpperCase());
}
function metadataQuery(track: EclipseTrack): string | null {
  const title = track.title.trim(), artist = track.artist.trim();
  const query = artist + ' ' + title;
  // Only public track identity, never an addon ID, URL, token or stream URL.
  return title && artist && query.length <= 200 && !/[\x00-\x1f\x7f]|:\/\//.test(query) ? query : null;
}

async function bounded<T>(task: (signal: AbortSignal) => Promise<T>, parent: AbortSignal | undefined, ms: number): Promise<T> {
  if (parent?.aborted) throw new DOMException('', 'AbortError');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  parent?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, ms);
  try {
    const value = await task(controller.signal);
    if (controller.signal.aborted) throw new DOMException('', 'AbortError');
    return value;
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', cancel);
  }
}

async function fetchEclipseArtistSuggestions(addon: SearchProvider, seed: EclipseTrack, signal: AbortSignal, sourceId?: string): Promise<MusicSuggestions> {
  const fallback = (tracks: EclipseTrack[]): MusicSuggestions => ({ kind: 'artist', tracks });
  if (!metadataQuery(seed)) return fallback([]);
  const name = artistKey(seed.artist);
  const known = seed.artistLinks?.filter(link => link.provider === 'eclipse' && link.sourceId === sourceId &&
    link.kind === 'artist' && artistKey(link.title) === name && isEclipseCatalogueId(link.id)) ?? [];
  if (addon.detail && known.length === 1) {
    const link = known[0];
    const detail = await addon.detail({ id: link.id, title: link.title, type: 'artist' }, signal);
    return fallback(detail.id === link.id ? uniqueSuggestions(detail.tracks, seed, name) : []);
  }

  const result = await addon.search(seed.artist.trim(), signal);
  const candidates = [...new Map(result.artists.filter(item => item.type === 'artist' &&
    artistKey(item.title) === name && isEclipseCatalogueId(item.id)).map(item => [item.id, item])).values()];
  // Track-only add-ons have no artist catalogue. Keep their existing suggestions.
  if (!candidates.length) return fallback(uniqueSuggestions(result.tracks, seed, name));
  // An artist label is not an identity. Verify the catalogue contains the
  // actual seed recording before choosing between same-name artists.
  if (!addon.detail) return fallback([]);
  const detail = addon.detail.bind(addon);
  const acceptsSeed = (track: EclipseTrack) => artistKey(track.artist) === name &&
    (track.id === seed.id || (!!track.isrc && !!seed.isrc && track.isrc.toUpperCase() === seed.isrc.toUpperCase()));
  const checked = await Promise.all(candidates.slice(0, 5).map(async item => {
    try {
      const owned = await detail(item, signal);
      return owned.id === item.id && owned.tracks.some(acceptsSeed) ? owned : null;
    } catch { return null; }
  }));
  const matched = checked.filter(item => item !== null);
  const exact = matched.find(item => artistLabel(item.title) === artistLabel(seed.artist));
  // An archive may index case variants as separate artist pages. Treat them
  // as aliases only when they prove the seed and return the same recordings.
  const trackIds = (tracks: EclipseTrack[]) => JSON.stringify([...new Set(tracks.map(track => track.id))].sort());
  const alias = exact && matched.length > 1 &&
    new Set(matched.map(item => artistLabel(item.title))).size === matched.length &&
    matched.every(item => trackIds(item.tracks) === trackIds(exact.tracks));
  const owner = matched.length === 1 ? matched[0] : alias ? exact : undefined;
  return fallback(owner ? uniqueSuggestions(owner.tracks.filter(track => !acceptsSeed(track)), seed, name) : []);
}

/** Eclipse itself generates radio outside the addon protocol. On explicit
 * Automix opt-in, use the existing metadata-only YouTube radio, then match
 * each identity back to the original addon. Never load a YouTube audio URL
 * or queue a foreign ID; skip unavailable or nonmatching recordings.
 * Without metadata capability or matches, use honest same-artist results. */
export async function fetchEclipseRecommendations(addon: SearchProvider, seed: EclipseTrack,
  metadata: MetadataRadio | undefined, signal?: AbortSignal, sourceId?: string,
  onMatch?: (tracks: EclipseTrack[]) => void): Promise<MusicSuggestions> {
  const query = metadataQuery(seed);
  if (metadata?.radio && query) {
    const result: EclipseTrack[] = [];
    try {
      await bounded(async inner => {
        const matchedSeed = exactDiscoveryTrack(seed, (await metadata.search(query, inner)).tracks);
        if (!matchedSeed || inner.aborted) return;
        const radio = await metadata.radio!(matchedSeed, inner);
        const candidates: EclipseTrack[] = [];
        for (const track of radio) {
          if (!metadataQuery(track) || sameRecording(track, seed) || candidates.some(item => sameRecording(item, track))) continue;
          candidates.push(track);
          if (candidates.length === 8) break;
        }
        let cursor = 0;
        async function match() {
          while (!inner.aborted && cursor < candidates.length) {
            const index = cursor++;
            const track = candidates[index]!;
            let found: EclipseTrack | null;
            try {
              found = await bounded(async attempt =>
                exactDiscoveryTrack(track, (await addon.search(metadataQuery(track)!, attempt)).tracks), inner, 5_000);
            } catch { continue; }
            if (inner.aborted || !found || found.id === seed.id || sameRecording(found, seed) ||
              result.some(item => !!item && (item.id === found.id || sameRecording(item, found)))) continue;
            result[index] = found;
            // Do not hold a confirmed recording behind an unrelated slow search.
            onMatch?.(result.filter(Boolean));
          }
        }
        await Promise.all([match(), match()]);
      }, signal, 24_000);
    } catch {
      if (signal?.aborted) throw new DOMException('', 'AbortError');
    }
    const tracks = result.filter(Boolean);
    if (tracks.length) return { kind: 'related', tracks };
  }
  return bounded(inner => fetchEclipseArtistSuggestions(addon, seed, inner, sourceId), signal, 12_000);
}

/** A natural end of the actual queue tail is the only continuation point.
 * Repeat, shuffle and manual skips retain their established behavior. */
export function radioContinuation<T extends { id: string } & RecordingIdentity>(
  queue: readonly QueueEntry<T>[], index: number, sourceId: string, seedId: string,
  suggestions: readonly T[], options: { automatic: boolean; enabled: boolean; shuffle: boolean; repeat: 'off'|'all'|'one'; distinctRecordings?: boolean }
): QueueEntry<T>[] {
  if (!options.automatic || !options.enabled || options.shuffle || options.repeat !== 'off' ||
    index < 0 || index !== queue.length - 1 || queue[index]?.queueSourceId !== sourceId || queue[index]?.id !== seedId) return [];
  const limit = Math.min(8, 1000 - queue.length);
  if (limit <= 0) return [];
  const previous = queue.filter(entry => entry.queueSourceId === sourceId);
  const seen = new Set(previous.map(entry => entry.id));
  const result: QueueEntry<T>[] = [];
  for (const item of suggestions) {
    if (!item.id || seen.has(item.id) || (options.distinctRecordings &&
      (previous.some(entry => sameRecording(entry, item)) || result.some(entry => sameRecording(entry, item))))) continue;
    seen.add(item.id);
    result.push({ ...item, queueSourceId: sourceId });
    if (result.length >= limit) break;
  }
  return result;
}


/** Stage an Eclipse-only tail using the already-matched addon recordings.
 * Shuffle is a transport preference, not a reason to discard radio matches. */
export function eclipseAutoMixTracks<T extends { id: string } & RecordingIdentity>(
  queue: readonly QueueEntry<T>[], index: number, sourceId: string, seedId: string, suggestions: readonly T[],
): QueueEntry<T>[] {
  return radioContinuation(queue, index, sourceId, seedId, suggestions.filter(item => !queue.some(entry => sameRecording(entry, item))), {
    automatic: true, enabled: true, shuffle: false, repeat: 'off', distinctRecordings: true,
  }).map(item => ({ ...item, autoMix: true }));
}
