import { describe, expect, it, vi } from 'vitest';
import { type AnimeThemeCredit } from '../src/lib/music/anime-themes';
import { browseOpeningsMoeVideos, findOpeningsMoeClip } from '../src/lib/music/openings-moe';

const credit: AnimeThemeCredit = { key: 'series:op:1', anime: 'Fixture Series: Season 2',
  theme: { kind: 'OP', number: 1, title: 'Same Song!', artists: ['Two & Two', 'Other Artist'] } };
const listed = { uid: 'Opening1-FixtureSeries:Season2', source: credit.anime,
  song: { title: credit.theme.title, artist: 'Two & Two and Other Artist' } };
const detail = { ...listed, title: 'Opening 1', type: 'OP', path: 'video', file: 'Fixture (Season 2)-OP01',
  mime: ['video/mp4', 'video/webm;codecs="vp9,opus"'] };
const signal = () => new AbortController().signal;
const provider = (catalogue: unknown[] = [listed], selection: unknown = detail) =>
  vi.fn(async (input: URL | RequestInfo, _init?: RequestInit) =>
    Response.json(String(input).endsWith('/api/list.php') ? catalogue : { data: selection })) as
  ReturnType<typeof vi.fn<typeof fetch>>;

describe('Openings.moe exact TV-version clip', () => {
  it('uses the public strict UID API, local media origin, and a cached metadata list', async () => {
    const request = provider();
    const expected = {
      source: 'openings-moe', media: 'video',
      url: 'https://openings.moe/video/Fixture%20(Season%202)-OP01.mp4',
      pageUrl: 'https://openings.moe/?uid=Opening1-FixtureSeries%3ASeason2&strict=1',
    };
    await expect(findOpeningsMoeClip(credit, signal(), request)).resolves.toEqual(expected);
    await expect(findOpeningsMoeClip(credit, signal(), request)).resolves.toEqual(expected);
    expect(request.mock.calls.map(([url]) => url.toString())).toEqual([
      'https://openings.moe/api/list.php',
      'https://openings.moe/api/details.php?uid=Opening1-FixtureSeries%3ASeason2&strict=1',
      'https://openings.moe/api/details.php?uid=Opening1-FixtureSeries%3ASeason2&strict=1',
    ]);
    expect(request.mock.calls[0]?.[1]).toMatchObject({ credentials: 'omit', redirect: 'error' });
  });

  it.each([
    [{ ...listed, source: 'Fixture Series: Season 1' }],
    [{ ...listed, song: { ...listed.song, title: 'A different song' } }],
    [{ ...listed, song: { ...listed.song, artist: 'Uncredited Artist' } }],
    [{ ...listed, uid: 'Ending1-FixtureSeries:Season2' }],
    [{ ...listed, uid: 'Opening2-FixtureSeries:Season2' }],
  ])('does not request details for a mismatched credit: %j', async row => {
    const request = provider([row]);
    await expect(findOpeningsMoeClip(credit, signal(), request)).resolves.toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('rejects swapped opening and ending labels instead of trusting the series and slot alone', async () => {
    const exactOpening: AnimeThemeCredit = { key: '11eyes:op:1', anime: '11eyes',
      theme: { kind: 'OP', number: 1, title: 'Arrival of Tears', artists: ['Ayane'] } };
    const swapped = [
      { uid: 'Opening1-11eyes', source: '11eyes', song: { title: 'Sequentia', artist: 'Asriel' } },
      { uid: 'Ending1-11eyes', source: '11eyes', song: { title: 'Arrival of Tears', artist: 'Ayane' } },
    ];
    const request = provider(swapped);
    await expect(findOpeningsMoeClip(exactOpening, signal(), request)).resolves.toBeNull();
    expect(request).toHaveBeenCalledTimes(1);

    // Check the separately resolved record too: the list is not proof that
    // an exact UID endpoint actually serves the same song.
    const expected = { ...swapped[0], song: swapped[1].song };
    const wrongDetail = { ...swapped[0], type: 'OP', path: 'video', file: '11eyes-OP01', mime: ['video/mp4'] };
    await expect(findOpeningsMoeClip(exactOpening, signal(), provider([expected], wrongDetail))).resolves.toBeNull();
  });

  it('rejects ambiguity instead of playing a random version', async () => {
    const request = provider([listed, { ...listed, uid: 'Opening1a-FixtureSeries:Season2' }]);
    await expect(findOpeningsMoeClip(credit, signal(), request)).resolves.toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([
    { uid: 'Opening1-NotTheSame' },
    { type: 'ED' },
    { hidden: true },
    { file: '../elsewhere' },
    { file: 'https://not-openings.test/track' },
    { file: 'Clip%2Fpayload' },
    { path: '//not-openings.test/' },
    { path: 'uploads' },
    { mime: ['audio/ogg'] },
    { source: 'Fixture Series' },
    { song: { ...listed.song, title: 'Wrong song' } },
  ])('rejects unexpected detail or unsafe media path: %j', async change => {
    await expect(findOpeningsMoeClip(credit, signal(), provider([listed], { ...detail, ...change }))).resolves.toBeNull();
  });

  it('keeps video list display names and a selected version UID, without guessing between versions', async () => {
    const second = { ...listed, uid: 'Opening1a-FixtureSeries:Season2' };
    const request = provider([listed, second], { ...detail, uid: second.uid });
    const all = await browseOpeningsMoeVideos(signal(), request);
    expect(all).toHaveLength(2);
    expect(all[1]).toMatchObject({ title: credit.theme.title, series: credit.anime, kind: 'OP', number: 1 });
    await expect(findOpeningsMoeClip(credit, signal(), request)).resolves.toBeNull();
    await expect(findOpeningsMoeClip(credit, signal(), request, second.uid)).resolves.toMatchObject({ source: 'openings-moe' });
    expect(request.mock.calls[1][0].toString()).toContain('uid=Opening1a-FixtureSeries');
  });

  it('keeps WebM where MP4 is not offered', async () => {
    const clip = await findOpeningsMoeClip(credit, signal(), provider([listed], { ...detail, mime: ['video/webm;codecs="vp9,opus"'] }));
    expect(clip?.url).toBe('https://openings.moe/video/Fixture%20(Season%202)-OP01.webm');
  });

  it('does not request metadata for an aborted playback intent', async () => {
    const request = provider();
    await expect(findOpeningsMoeClip(credit, AbortSignal.abort(), request)).rejects.toMatchObject({ name: 'AbortError' });
    expect(request).not.toHaveBeenCalled();
  });
});
