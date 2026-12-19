import { appBridge, ask } from './bridge';

export function hasTsugiCommunity(key: string): boolean {
  const bridge = appBridge();
  return bridge?.communityThreads?.includes(key) === true ||
    (bridge?.communityMediaThreads === true &&
      /^(?:manga:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|(?:movie|series):(?:tt\d{1,12}|tmdb:[1-9]\d{0,9})|anime:(?:mal|anilist):[1-9]\d{0,9})$/.test(key));
}

export function watchCommunityKey(kind: 'movie' | 'series' | 'anime', id: string): string {
  const tmdb = /^tmdb:(?:(movie|tv):)?([1-9]\d{0,9})$/.exec(id);
  if ((kind === 'movie' || kind === 'series') && tmdb &&
      (!tmdb[1] || tmdb[1] === (kind === 'movie' ? 'movie' : 'tv'))) {
    return kind + ':tmdb:' + tmdb[2];
  }
  return kind + ':' + id;
}

export async function openTsugiCommunity(key: string) {
  const request = crypto.randomUUID();
  const result = await ask({ type: 'open-community', request, key }, 'open-community-result',
    { matches: response => response.request === request, timeoutMs: 12000 });
  if (!result.opened) throw new Error('community-unavailable');
}
