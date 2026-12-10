import { afterEach, describe, expect, it, vi } from 'vitest';
import { KOKORO_PACK_BYTES, KOKORO_VOICES, hasKokoroPack, installKokoroPack, kokoroVoice, readKokoroAsset } from '../src/app/read/reader-kokoro-pack';

describe('the optional English voice pack', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('pins exactly six US and two UK choices to one 96.54 MB pack', () => {
    expect(KOKORO_PACK_BYTES).toBe(96_542_533);
    expect(KOKORO_VOICES.filter(voice => voice.lang === 'en-US')).toHaveLength(6);
    expect(KOKORO_VOICES.filter(voice => voice.lang === 'en-GB')).toHaveLength(2);
    expect(kokoroVoice('kokoro:af_heart')?.name).toBe('Heart');
    expect(kokoroVoice('kokoro:../downloads')).toBeUndefined();
  });

  it('does not fetch until install, and discards an incomplete download', async () => {
    const match = vi.fn().mockResolvedValue(undefined);
    const put = vi.fn();
    const remove = vi.fn().mockResolvedValue(true);
    const fetch = vi.fn().mockResolvedValue(new Response('too short'));
    vi.stubGlobal('caches', { open: vi.fn().mockResolvedValue({ match, put }), delete: remove });
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('location', { origin: 'http://aiostreams.localhost' });
    expect(await hasKokoroPack()).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    await expect(readKokoroAsset('arbitrary')).rejects.toThrow('Unknown voice file');
    const signal = new AbortController().signal;
    await expect(installKokoroPack(signal, vi.fn())).rejects.toThrow('Incomplete voice file');
    expect(fetch).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/\/onnx\/model_quantized\.onnx$/), {
      signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
    });
    expect(put).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledTimes(2);
  });
});
