import type { EclipseTrack } from './eclipse';
import type { MusicProvider } from './providers';
import type { QueueEntry } from './queue';
import { exactDiscoveryTrack } from './metadata-discovery';

export type MusicSuggestions = { kind: 'radio' | 'artist' | 'related'; tracks: EclipseTrack[] };
const artistKey = (name: string) => name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

/** Artist search is not radio. Only exact artist matches become suggestions;
 * no guessed similar artists, new provider, or public tracking service. */
export async function fetchMusicSuggestions(provider: Pick<MusicProvider,'search'|'radio'>, seed: EclipseTrack, signal?: AbortSignal): Promise<MusicSuggestions> {
  const kind = provider.radio ? 'radio' : 'artist';
  const query = seed.artist.trim();
  if (signal?.aborted) throw new DOMException('', 'AbortError');
  if (!provider.radio && (!query || query.length > 200 || /[\x00-\x1f\x7f]|:\/\//.test(query))) return { kind, tracks: [] };
  const tracks = provider.radio ? await provider.radio(seed, signal) : (await provider.search(query, signal)).tracks;
  if (signal?.aborted) throw new DOMException('', 'AbortError');
  const seen = new Set([seed.id]);
  const result: EclipseTrack[] = [];
  for (const track of tracks) {
    if (!track.id || !track.title.trim() || seen.has(track.id) || (kind === 'artist' && artistKey(track.artist) !== artistKey(query))) continue;
    seen.add(track.id);
    result.push(track);
    if (result.length >= 24) break;
  }
  return { kind, tracks: result };
}

type SearchProvider = Pick<MusicProvider, 'search'>;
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

/** Eclipse itself generates radio outside the addon protocol. On explicit
 * Automix opt-in, use the existing metadata-only YouTube radio, then match
 * each identity back to the original addon. Never load a YouTube audio URL
 * or queue a foreign ID; skip unavailable or nonmatching recordings.
 * Without metadata capability or matches, use honest same-artist results. */
export async function fetchEclipseRecommendations(addon: SearchProvider, seed: EclipseTrack,
  metadata: MetadataRadio | undefined, signal?: AbortSignal): Promise<MusicSuggestions> {
  const query = metadataQuery(seed);
  if (metadata?.radio && query) {
    try {
      const related = await bounded(async inner => {
        const matchedSeed = exactDiscoveryTrack(seed, (await metadata.search(query, inner)).tracks);
        if (!matchedSeed || inner.aborted) return [];
        const radio = await metadata.radio!(matchedSeed, inner);
        const candidates: EclipseTrack[] = [];
        for (const track of radio) {
          if (!metadataQuery(track) || sameRecording(track, seed) || candidates.some(item => sameRecording(item, track))) continue;
          candidates.push(track);
          if (candidates.length === 8) break;
        }
        const result: EclipseTrack[] = [];
        // Bounded fan-out; an unavailable recording never blocks every result.
        for (let at = 0; at < candidates.length && !inner.aborted; at += 2) {
          const matches = await Promise.all(candidates.slice(at, at + 2).map(async track => {
            try {
              return exactDiscoveryTrack(track, (await addon.search(metadataQuery(track)!, inner)).tracks);
            } catch { return null; }
          }));
          for (const match of matches) {
            if (match && match.id !== seed.id && !sameRecording(match, seed) &&
              !result.some(item => item.id === match.id || sameRecording(item, match))) result.push(match);
          }
        }
        return result;
      }, signal, 24_000);
      if (related.length) return { kind: 'related', tracks: related };
    } catch {
      if (signal?.aborted) throw new DOMException('', 'AbortError');
    }
  }
  return bounded(inner => fetchMusicSuggestions(addon, seed, inner), signal, 8_000);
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
