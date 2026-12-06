import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFollowedArtists, writeArtistFollowing } from '../src/lib/music/followed-artists';

const first = 'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
const second = 'c5732070-b4c4-4690-98e9-fe4660aa5edc';
const artist = { sourceId: first, artistId: 'UCfixture', title: 'Same artist label' };

afterEach(() => vi.unstubAllGlobals());

function stub() {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value) });
  return storage;
}

describe('Music artist follows', () => {
  it('persists distinct original provider and artist identities, never a song snapshot', () => {
    const backing = stub();
    expect(writeArtistFollowing({ ...artist, artworkURL: 'https://private.test/token' } as typeof artist, true)).toEqual([artist]);
    const otherOwner = { ...artist, sourceId: second };
    const otherArtist = { ...artist, artistId: 'UCotherArtist' };
    writeArtistFollowing(otherOwner, true);
    writeArtistFollowing(otherArtist, true);
    writeArtistFollowing(artist, true);
    expect(readFollowedArtists()).toEqual([artist, otherOwner, otherArtist]);
    expect([...backing.values()].join('')).not.toContain('private.test');
    expect(writeArtistFollowing(artist, false)).toEqual([otherOwner, otherArtist]);
  });

  it('rejects opaque URLs, control characters, foreign IDs and failed persistence', () => {
    stub();
    for (const row of [{ ...artist, artistId: 'https://private.test/id' }, { ...artist, title: 'line\nbreak' },
      { ...artist, sourceId: 'a' }, { ...artist, artistId: 'file:secret' }]) {
      expect(writeArtistFollowing(row, true)).toBeNull();
    }
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('storage'); } });
    expect(writeArtistFollowing(artist, true)).toBeNull();
    expect(readFollowedArtists()).toEqual([]);
  });
});
