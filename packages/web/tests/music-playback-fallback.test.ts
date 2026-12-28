import { afterEach, describe, expect, it, vi } from 'vitest';
import { isEclipseTrackUnavailable, resolveTrack, type EclipseStream, type EclipseTrack } from '../src/lib/music/eclipse';
import type { MusicConnection, MusicProviderKind } from '../src/lib/music/connections';
import { recordingSearchQuery, resolveEclipseFallback, terminalAudioFailure } from '../src/lib/music/playback-fallback';

function source(id: string, kind: MusicProviderKind = 'eclipse'): MusicConnection {
  return { id, kind, url: `https://${id}.example/manifest.json`, manifest: { id, name: id, version: '1', resources: ['search', 'stream'] } };
}
const original = source('first'), one = source('second'), two = source('third', 'youtube-music'), three = source('fourth');
const track = { id: 'original-private-id', title: 'The Album Song', artist: 'Same Artist', duration: 196, album: 'Original album', isrc: 'GBABC2100001' };
const result = (tracks: EclipseTrack[]) => ({ tracks, albums: [], artists: [], playlists: [] });
const stream: EclipseStream = { url: 'https://media.example/exact.wav' };

afterEach(() => vi.unstubAllGlobals());

describe('ordered fallback for an explicit Eclipse song miss', () => {
  it('skips near matches, sends only title and artist, and stops on a verified exact recording', async () => {
    const sameTrack = { ...track, id: 'third-owned-id' };
    const search = vi.fn(async (candidate: MusicConnection) => candidate.id === one.id
      ? result([{ ...track, id: 'wrong', title: track.title + ' (live)', isrc: undefined }])
      : result([sameTrack]));
    const resolve = vi.fn().mockResolvedValue(stream);
    const found = await resolveEclipseFallback({
      source: original, alternatives: [original, one, one, two, three], track,
      signal: new AbortController().signal, isAvailable: () => true, search, resolve,
    });
    expect(found).toEqual({ source: two, track: sameTrack, stream });
    expect(search.mock.calls.map(([candidate]) => candidate.id)).toEqual([one.id, two.id]);
    expect(search).toHaveBeenNthCalledWith(2, two, 'Same Artist The Album Song', expect.any(AbortSignal));
    expect(resolve).toHaveBeenCalledExactlyOnceWith(two, sameTrack, expect.any(AbortSignal));
  });

  it('does not resolve ambiguous, duration-mismatched or unavailable alternate recordings', async () => {
    const search = vi.fn(async (candidate: MusicConnection) => candidate.id === two.id
      ? result([{ ...track, id: 'a' }, { ...track, id: 'b' }])
      : result([{ ...track, id: 'c', duration: 227 }]));
    const resolve = vi.fn();
    const found = await resolveEclipseFallback({
      source: original, alternatives: [one, two, three], track,
      signal: new AbortController().signal, isAvailable: candidate => candidate.id !== one.id, search, resolve,
    });
    expect(found).toBeNull();
    expect(search.mock.calls.map(([candidate]) => candidate.id)).toEqual([two.id, three.id]);
    expect(resolve).not.toHaveBeenCalled();
  });

  it('moves past an alternate whose matching stream is missing', async () => {
    const search = vi.fn(async (candidate: MusicConnection) => result([{ ...track, id: candidate.id + '-own-id' }]));
    const resolve = vi.fn().mockRejectedValueOnce(new Error('missing')).mockResolvedValueOnce(stream);
    const found = await resolveEclipseFallback({
      source: original, alternatives: [one, two, three], track,
      signal: new AbortController().signal, isAvailable: () => true, search, resolve,
    });
    expect(found?.source).toBe(two);
    expect(resolve.mock.calls.map(([candidate]) => candidate.id)).toEqual([one.id, two.id]);
  });

  it('drops the result if a new playback intent or a disconnect wins the race', async () => {
    const controller = new AbortController();
    const resolve = vi.fn();
    const available = new Set([one.id, two.id]);
    const search = vi.fn(async (candidate: MusicConnection) => {
      if (candidate.id === one.id) available.delete(one.id);
      if (candidate.id === two.id) controller.abort();
      return result([{ ...track, id: candidate.id }]);
    });
    await expect(resolveEclipseFallback({
      source: original, alternatives: [one, two, three], track, signal: controller.signal,
      isAvailable: candidate => available.has(candidate.id), search, resolve,
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(resolve).not.toHaveBeenCalled();
  });

  it('allows a connected native origin only when playback recovery explicitly enables it', async () => {
    const search=vi.fn().mockResolvedValue(result([{...track,id:'owned-by-alternate'}]));
    const onAttempt=vi.fn();
    const found=await resolveEclipseFallback({source:two,alternatives:[two,one],track,allowNativeOrigin:true,
      signal:new AbortController().signal,isAvailable:()=>true,search,resolve:vi.fn().mockResolvedValue(stream),onAttempt});
    expect(found?.source).toBe(one);
    expect(onAttempt).toHaveBeenCalledExactlyOnceWith(one);
  });

  it('does not turn a native provider, missing artist or opaque string into an automatic fallback', async () => {
    const search = vi.fn();
    expect(recordingSearchQuery({ title: 'https://example.com/song', artist: 'A' })).toBeNull();
    expect(recordingSearchQuery({ title: 'Track', artist: '' })).toBeNull();
    await expect(resolveEclipseFallback({
      source: two, alternatives: [one], track, signal: new AbortController().signal,
      isAvailable: () => true, search, resolve: vi.fn(),
    })).resolves.toBeNull();
    expect(search).not.toHaveBeenCalled();
  });
});

describe('Eclipse stream miss classification', () => {
  it.each([404, 410, 401, 403, 429, 500])('classifies only definite HTTP misses: %i', async status => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status })));
    const err = await resolveTrack(original.url, track).catch(error => error);
    expect(isEclipseTrackUnavailable(err)).toBe(status === 404 || status === 410);
  });

  it.each([
    [null, true], [{ url: null }, true], [{ url: null, error: 'login required' }, false],
    [{ url: 'http://example.test/stream' }, false], [{ error: 'invalid' }, false], [{url:null,error:'Track not found',code:404},true], [{error:'Song not found'},true], [{error:'Track not found',code:403},false], [{error:'Track not found; login required'},false],
  ])('does not mistake malformed or protected stream responses for a miss: %j', async (value, miss) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(value)));
    const err = await resolveTrack(original.url, track).catch(error => error);
    expect(isEclipseTrackUnavailable(err)).toBe(miss);
  });
});


describe('definite audio decoder failure classification', () => {
  it.each([
    [{ code: 3, message: 'PIPELINE_ERROR_DECODE' }, true],
    [{ code: 4, message: 'DEMUXER_ERROR_NO_SUPPORTED_STREAMS' }, true],
    [{ code: 4, message: 'No audio tracks' }, true],
    [{ code: 4, message: 'MEDIA_ERR_SRC_NOT_SUPPORTED' }, false],
    [{ code: 4, message: 'HTTP 403 Forbidden' }, false],
    [{ code: 3, message: 'DRM license failed' }, false],
    [{ code: 3, message: 'Network timed out' }, false],
    [{ code: 2, message: 'network error' }, false],
    [{ code: 1, message: 'aborted' }, false],
    [null, false],
  ] as const)('only recovers terminal decode / no audio errors: %j', (error, expected) => {
    expect(terminalAudioFailure(error)).toBe(expected);
  });

  it('carries already attempted sources across a chain of decoder failures without loops', async () => {
    const tried = new Set([original.id]);
    const alternatives = [original, one, two, three];
    const search = vi.fn(async (candidate: MusicConnection) => result([{ ...track, id: candidate.id + '-own-id' }]));
    const resolve = vi.fn().mockResolvedValue(stream);
    const options = { source: original, alternatives, track, attempted: tried, deadline: Date.now()+60_000,
      signal: new AbortController().signal, isAvailable: () => true, search, resolve };
    for (const candidate of [one, two, three]) expect((await resolveEclipseFallback(options))?.source.id).toBe(candidate.id);
    expect(await resolveEclipseFallback(options)).toBeNull();
    expect(search.mock.calls.map(([candidate]) => candidate.id)).toEqual([one.id, two.id, three.id]);
  });
});
