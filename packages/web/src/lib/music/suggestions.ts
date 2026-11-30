import type { EclipseTrack } from './eclipse';
import type { MusicProvider } from './providers';
import type { QueueEntry } from './queue';

export type MusicSuggestions = { kind: 'radio' | 'artist'; tracks: EclipseTrack[] };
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

/** A natural end of the actual queue tail is the only continuation point.
 * Repeat, shuffle and manual skips retain their established behavior. */
export function radioContinuation<T extends { id: string }>(
  queue: readonly QueueEntry<T>[], index: number, sourceId: string, seedId: string,
  suggestions: readonly T[], options: { automatic: boolean; enabled: boolean; shuffle: boolean; repeat: 'off'|'all'|'one' }
): QueueEntry<T>[] {
  if (!options.automatic || !options.enabled || options.shuffle || options.repeat !== 'off' ||
    index < 0 || index !== queue.length - 1 || queue[index]?.queueSourceId !== sourceId || queue[index]?.id !== seedId) return [];
  const limit = Math.min(8, 1000 - queue.length);
  if (limit <= 0) return [];
  const seen = new Set(queue.filter(entry => entry.queueSourceId === sourceId).map(entry => entry.id));
  const result: QueueEntry<T>[] = [];
  for (const item of suggestions) {
    if (!item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    result.push({ ...item, queueSourceId: sourceId });
    if (result.length >= limit) break;
  }
  return result;
}
