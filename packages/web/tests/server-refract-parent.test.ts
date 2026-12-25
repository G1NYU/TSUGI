import { describe, expect, it } from 'vitest';
import { serverWatchIdentity, type ServerMedia } from '../src/lib/playback/server-refract-identity';

const packed = (kind: number, provider: number, media: number, id: number, season = 65535, episode = 65535) =>
  'a1' + kind.toString(16) + provider.toString(16) + media.toString(16).padStart(2, '0') +
  id.toString(16).padStart(12, '0') + season.toString(16).padStart(4, '0') + episode.toString(16).padStart(4, '0') + '000000';
const parentId = 'b2' + '1'.repeat(30);
const episode: ServerMedia = {
  Id: 'b2' + '2'.repeat(30), Type: 'Episode', Name: 'Episode title', SeriesId: parentId,
  SeriesName: 'Series title', ParentIndexNumber: 3, IndexNumber: 9,
  ProviderIds: { Imdb: 'tt9876543' }, aiostreams: { sharedId: packed(4, 1, 2, 1234567, 1, 2) },
};
const parent: ServerMedia = { Id: parentId, Type: 'Series', Name: 'Series title', ProviderIds: { Imdb: 'tt1234567' } };

describe('AIO Refract opaque parent exact identity', () => {
  it('uses shared canonical video coordinates, never the displayed coordinates or episode IMDb', () => {
    expect(serverWatchIdentity(episode)).toBeNull();
    expect(serverWatchIdentity(episode, parent)).toEqual({
      mediaType: 'series', itemId: 'tt1234567', videoId: 'tt1234567:1:2', title: 'Series title', episodeTitle: 'Episode title',
    });
  });
  it('accepts a hyphenated exact same parent and verified TMDB alias', () => {
    const id = parentId.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
    expect(serverWatchIdentity({...episode, aiostreams:{sharedId: packed(4, 2, 2, 42, 0, 3)}},
      {...parent, Id:id, ProviderIds:{Tmdb:'42'}})?.videoId).toBe('tmdb:tv:42:0:3');
  });
  it('preserves canonical anime entry episodes when the parent confirms the anime provider', () => {
    expect(serverWatchIdentity({...episode, aiostreams:{sharedId: packed(4, 5, 3, 42, 1, 4)}},
      {...parent, ProviderIds:{MyAnimeList:'42'}})?.videoId).toBe('mal:42:4');
  });
  it('rejects mismatched parent id/type/alias, missing alias, absent shared ID and wrong shared kind', () => {
    for (const bad of [{...parent, Id:'b2'+'3'.repeat(30)}, {...parent, Type:'Episode'}, {...parent, ProviderIds:{Imdb:'tt9876543'}}, {...parent, ProviderIds:{}}])
      expect(serverWatchIdentity(episode, bad)).toBeNull();
    expect(serverWatchIdentity({...episode, aiostreams: undefined}, parent)).toBeNull();
    expect(serverWatchIdentity({...episode, aiostreams:{sharedId:packed(1,1,1,1234567)}}, parent)).toBeNull();
    expect(serverWatchIdentity({...episode, Id:'opaque'}, parent)).toBeNull();
  });
});
