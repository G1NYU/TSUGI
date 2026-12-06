import { appBridge } from './bridge';
import { matchMusicBrainz, musicBrainzSearchQuery, type MusicBrainzMatch, type MusicBrainzQuery } from '@/lib/music/musicbrainz';

export class MusicBrainzUnavailable extends Error {
  constructor(readonly busy = false) { super(busy ? 'busy' : 'unavailable'); }
}

/** Only an explicit UI action sends album title and artist. The native app
 * owns the destination, identification, rate limit and projected cache. */
export function lookupMusicBrainz(lookup: MusicBrainzQuery, signal: AbortSignal): Promise<MusicBrainzMatch | undefined> {
  const bridge = appBridge();
  const album = lookup.kind === 'release-group';
  if (signal.aborted) return Promise.reject(new DOMException('', 'AbortError'));
  if (!bridge || !(album ? bridge.musicBrainzAlbum : bridge.musicBrainzCatalogue) || !musicBrainzSearchQuery(lookup))
    return Promise.reject(new MusicBrainzUnavailable());
  const request = 'musicbrainz-' + Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      unsubscribe();
      signal.removeEventListener('abort', abort);
    };
    const stop = (error: Error) => {
      finish();
      try { bridge.send({ type: 'music-brainz-cancel', request }); } catch { /* The native request is also bounded by its own timeout. */ }
      reject(error);
    };
    const abort = () => stop(new DOMException('', 'AbortError'));
    const timer = setTimeout(() => stop(new MusicBrainzUnavailable()), 9_000);
    const unsubscribe = bridge.subscribe(message => {
      if (message.type !== (album ? 'music-brainz-album-result' : 'music-brainz-catalogue-result') || message.request !== request) return;
      finish();
      if (message.error || message.data == null) reject(new MusicBrainzUnavailable(message.error === 'busy'));
      else resolve(matchMusicBrainz(lookup, message.data));
    });
    signal.addEventListener('abort', abort, { once: true });
    try {
      if (lookup.kind === 'release-group') bridge.send({ type: 'music-brainz-album-lookup', request, title: lookup.title, artist: lookup.artist });
      else {
        const input = lookup.kind === 'artist' ? { kind: 'artist', name: lookup.name }
          : { kind: 'recording', title: lookup.title, artist: lookup.artist, ...(lookup.isrc ? { isrc: lookup.isrc } : {}) };
        bridge.send({ type: 'music-brainz-catalogue-lookup', request, lookup: input });
      }
    }
    catch { stop(new MusicBrainzUnavailable()); }
  });
}
