import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const bridge = vi.hoisted(() => ({ appBridge: vi.fn(), ask: vi.fn() }));
vi.mock('../src/lib/hosts/shell/bridge', () => bridge);
vi.mock('@lingui/core/macro', () => ({ t: ({ message }: { message: string }) => message }));
import { readEngineCover, readEnginePage, readImage } from '../src/lib/hosts/shell/reading';

describe('Reader cover delivery', () => {
  const fetchImage = vi.fn();
  const cover = (id: number) => ({ kind: 'cover' as const, id });
  const reply = (token: number, extra?: object) => ({ data: { path: '/__tsugi_read/page/' + token, ...extra } });
  const png = () => new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
    headers: { 'Content-Type': 'image/png' },
  });
  const missing = () => new Response(null, { status: 404 });

  beforeEach(() => {
    bridge.appBridge.mockReturnValue({ platform: 'windows', reading: true });
    bridge.ask.mockReset();
    fetchImage.mockReset();
    vi.stubGlobal('fetch', fetchImage);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('lets a pending page run before restaging an expired Suwayomi cover and keeps its successful bytes', async () => {
    bridge.ask.mockResolvedValueOnce(reply(1)).mockResolvedValueOnce(reply(2, { index: 0 })).mockResolvedValueOnce(reply(3));
    fetchImage.mockResolvedValueOnce(missing()).mockResolvedValueOnce(png()).mockResolvedValueOnce(png());
    const loaded = readImage(cover(10));
    URL.revokeObjectURL(await readImage({ kind: 'page', chapterId: 1, index: 0 }));
    URL.revokeObjectURL(await loaded);
    URL.revokeObjectURL(await readImage(cover(10)));
    expect(bridge.ask.mock.calls.map(([message]) => message.action.kind)).toEqual(['cover', 'page', 'cover']);
    expect(fetchImage.mock.calls.map(([path]) => path)).toEqual(['/__tsugi_read/page/1', '/__tsugi_read/page/2', '/__tsugi_read/page/3']);
  });

  it('retries one native busy rejection for Kotatsu using the same title identity', async () => {
    const identity = { engine: 'kotatsu-redo', kind: 'manga', id: 'PROJECT_SUKI:85' } as const;
    bridge.ask.mockResolvedValueOnce({ error: 'Reading is busy. Try again.' }).mockResolvedValueOnce(reply(4, { mangaId: identity.id }));
    fetchImage.mockResolvedValueOnce(png());
    URL.revokeObjectURL(await readEngineCover(identity));
    expect(bridge.ask.mock.calls.map(([message]) => message.action.request.manga)).toEqual([identity, identity]);
    expect(fetchImage).toHaveBeenCalledTimes(1);
  });

  it('allows still AVIF for exact Kotatsu page and cover capabilities', async () => {
    const chapter = { engine: 'kotatsu-redo', kind: 'chapter', id: 'PROJECT_SUKI:85:71' } as const;
    const manga = { engine: 'kotatsu-redo', kind: 'manga', id: 'PROJECT_SUKI:86' } as const;
    const session = 'redo-00000000000000000000000000000001';
    const avif = () => new Response(new Uint8Array([0x61, 0x76, 0x69, 0x66]), { headers: { 'Content-Type': 'image/avif' } });
    bridge.ask.mockResolvedValueOnce(reply(20, { index: 1, session })).mockResolvedValueOnce(reply(21, { mangaId: manga.id }));
    fetchImage.mockResolvedValueOnce(avif()).mockResolvedValueOnce(avif());
    const pageUrl = await readEnginePage({ kind: 'session-page', chapter, session, index: 1 });
    const coverUrl = await readEngineCover(manga);
    expect(pageUrl).toMatch(/^blob:/);
    expect(coverUrl).toMatch(/^blob:/);
    URL.revokeObjectURL(pageUrl);
    URL.revokeObjectURL(coverUrl);
    expect(fetchImage.mock.calls.map(([path]) => path)).toEqual(['/__tsugi_read/page/20', '/__tsugi_read/page/21']);
  });

  it('does not broaden AVIF MIME to other native engines, icons or invalid capabilities', async () => {
    const chapter = { engine: 'kotatsu-redo', kind: 'chapter', id: 'PROJECT_SUKI:86:72' } as const;
    const session = 'redo-00000000000000000000000000000002';
    const page = { kind: 'session-page', chapter, session, index: 1 } as const;
    const kaisokuManga = { engine: 'kaisoku', kind: 'manga', id: 'fixture:100' } as const;
    const response = (type: string) => new Response(new Uint8Array([0x61, 0x76, 0x69, 0x66]), { headers: { 'Content-Type': type } });
    bridge.ask.mockResolvedValueOnce(reply(22, { index: 1, session }))
      .mockResolvedValueOnce(reply(23, { index: 1, session }))
      .mockResolvedValueOnce(reply(24, { mangaId: kaisokuManga.id }))
      .mockResolvedValueOnce(reply(25))
      .mockResolvedValueOnce(reply(26, { index: 0, session }))
      .mockResolvedValueOnce(reply(27, { index: 1, session: 'wrong' }))
      .mockResolvedValueOnce(reply(28, { index: 1, session }))
      .mockResolvedValueOnce(reply(29, { index: 1, session }));
    fetchImage.mockResolvedValueOnce(response('image/avif'))
      .mockResolvedValueOnce(response('image/avif'))
      .mockResolvedValueOnce(response('image/avif'))
      .mockResolvedValueOnce(response('image/avif'))
      .mockResolvedValueOnce(response('image/heic'))
      .mockResolvedValueOnce(response('application/octet-stream'));
    await expect(readEnginePage({ ...page, chapter: { ...chapter, engine: 'kaisoku' } })).rejects.toThrow('Invalid reading image.');
    await expect(readEnginePage({ ...page, chapter: { ...chapter, engine: 'suwayomi' } })).rejects.toThrow('Invalid reading image.');
    await expect(readEngineCover(kaisokuManga)).rejects.toThrow('Invalid reading image.');
    await expect(readImage({ kind: 'extension-icon', package: 'fixture.avif.icon' })).rejects.toThrow('Invalid reading image.');
    await expect(readEnginePage(page)).rejects.toThrow('Invalid reading image.');
    await expect(readEnginePage(page)).rejects.toThrow('Invalid reading image.');
    await expect(readEnginePage(page)).rejects.toThrow('Invalid reading image.');
    await expect(readEnginePage(page)).rejects.toThrow('Invalid reading image.');
    expect(fetchImage.mock.calls.map(([path]) => path)).toEqual(['/__tsugi_read/page/22', '/__tsugi_read/page/23', '/__tsugi_read/page/24', '/__tsugi_read/page/25', '/__tsugi_read/page/28', '/__tsugi_read/page/29']);
  });

  it('stops after the second missing capability', async () => {
    bridge.ask.mockResolvedValueOnce(reply(5)).mockResolvedValueOnce(reply(6));
    fetchImage.mockImplementation(async () => missing());
    await expect(readImage(cover(11))).rejects.toThrow('Could not load reading image.');
    expect(bridge.ask).toHaveBeenCalledTimes(2);
  });

  it('does not retry a provider refusal or an invalid native path or a missing chapter image', async () => {
    bridge.ask.mockResolvedValueOnce({ error: 'Source extension reported access denied.' })
      .mockResolvedValueOnce({ data: { path: 'https://example.invalid/cover.png' } })
      .mockResolvedValueOnce(reply(7, { index: 0 }));
    fetchImage.mockResolvedValueOnce(missing());
    await expect(readImage(cover(12))).rejects.toThrow('Source extension reported access denied.');
    await expect(readImage(cover(13))).rejects.toThrow('Invalid reading image.');
    await expect(readImage({ kind: 'page', chapterId: 1, index: 0 })).rejects.toThrow('Could not load reading image.');
    expect(bridge.ask).toHaveBeenCalledTimes(3);
    expect(fetchImage).toHaveBeenCalledTimes(1);
  });
});
