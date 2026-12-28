import type { MusicConnection } from './connections';
import type { EclipseSearchResults, EclipseStream, EclipseTrack } from './eclipse';
import { exactDiscoveryTrack } from './metadata-discovery';

export type ResolvedMusicRecording = { source: MusicConnection; track: EclipseTrack; stream: EclipseStream };

export function eclipseSource(source: MusicConnection): boolean {
  return source.kind === undefined || source.kind === 'eclipse';
}

export function recordingSearchQuery(track: Pick<EclipseTrack, 'title' | 'artist'>): string | null {
  const title = track.title.trim(), artist = track.artist.trim();
  const query = artist + ' ' + title;
  return title && artist && query.length <= 512 && !/[\x00-\x1f\x7f]|:\/\//.test(query) ? query : null;
}

type FallbackOptions = {
  source: MusicConnection;
  alternatives: readonly MusicConnection[];
  track: EclipseTrack;
  /** Shared with a decoder-recovery sequence so a failed provider is never retried in that sequence. */
  attempted?: Set<string>;
  deadline?: number;
  allowNativeOrigin?: boolean;
  onAttempt?(source: MusicConnection): void;
  signal: AbortSignal;
  isAvailable(source: MusicConnection): boolean;
  search(source: MusicConnection, query: string, signal: AbortSignal): Promise<EclipseSearchResults>;
  resolve(source: MusicConnection, track: EclipseTrack, signal: AbortSignal): Promise<EclipseStream>;
};

/** Keep IDs bound to their source. Probe the user's connected sources in
 * order, with a bound on each request and the total wait. Don't use this on
 * arbitrary text searches, authorization errors, or unclassified media failures. */
export async function resolveEclipseFallback(options: FallbackOptions): Promise<ResolvedMusicRecording | null> {
  const { source, alternatives, track, signal, isAvailable, search, resolve } = options;
  signal.throwIfAborted();
  const query = recordingSearchQuery(track);
  if ((!eclipseSource(source) && !options.allowNativeOrigin) || !query) return null;
  const remaining = Math.min(32_000, (options.deadline ?? Infinity) - Date.now());
  if (remaining <= 0) return null;
  const budget = AbortSignal.any([signal, AbortSignal.timeout(remaining)]);
  const tried = options.attempted ?? new Set<string>();
  tried.add(source.id);
  for (const candidate of alternatives) {
    signal.throwIfAborted();
    if (budget.aborted) break;
    if (tried.has(candidate.id) || !isAvailable(candidate) ||
      !candidate.manifest.resources.includes('search') || !candidate.manifest.resources.includes('stream')) continue;
    tried.add(candidate.id);
    const attempt = AbortSignal.any([budget, AbortSignal.timeout(8_000)]);
    options.onAttempt?.(candidate);
    try {
      const result = await search(candidate, query, attempt);
      attempt.throwIfAborted();
      const match = exactDiscoveryTrack(track, result.tracks);
      if (!match || !isAvailable(candidate)) continue;
      const stream = await resolve(candidate, match, attempt);
      attempt.throwIfAborted();
      if (isAvailable(candidate)) return { source: candidate, track: match, stream };
    } catch {
      // An unavailable alternate does not hide cancellation or affect a
      // different playback session. Do not retry the same provider.
      signal.throwIfAborted();
    }
  }
  return null;
}

/** MEDIA_ERR_SRC_NOT_SUPPORTED (4) alone also covers failed HTTP/auth requests.
 * Only a definite decode/no-audio/codec failure permits automatic source recovery.
 * Never try to work around an explicitly protected or denied media response. */
export function terminalAudioFailure(error: { code?: number; message?: string } | null | undefined): boolean {
  const message = error?.message ?? '';
  if (!error || /(?:encrypt|decrypt|drm|license|licence|key system|key[_ ]?error|authori[sz]|forbidden|(?:HTTP\s*)?(?:401|403)|access denied|network|timeout|timed out)/i.test(message)) return false;
  return error.code === 3 || (error.code === 4 && /(?:NO_SUPPORTED_STREAMS|NO_AUDIO_TRACKS|no (?:supported )?audio (?:stream|track)|unsupported (?:audio )?codec|(?:audio )?codec.*not supported|incompatibleCodecsError)/i.test(message));
}
