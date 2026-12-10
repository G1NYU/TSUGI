/** Kokoro v1.0: the shared int8 model plus only the eight shipped English voices. */
/* eslint-disable lingui/no-unlocalized-strings -- Kokoro voice names are proper names. */
export const KOKORO_VOICES = [
  { id: 'af_heart', name: 'Heart', lang: 'en-US' },
  { id: 'af_bella', name: 'Bella', lang: 'en-US' },
  { id: 'af_nicole', name: 'Nicole', lang: 'en-US' },
  { id: 'am_michael', name: 'Michael', lang: 'en-US' },
  { id: 'am_fenrir', name: 'Fenrir', lang: 'en-US' },
  { id: 'am_puck', name: 'Puck', lang: 'en-US' },
  { id: 'bf_emma', name: 'Emma', lang: 'en-GB' },
  { id: 'bm_george', name: 'George', lang: 'en-GB' },
] as const;
/* eslint-enable lingui/no-unlocalized-strings */
export type KokoroVoice = typeof KOKORO_VOICES[number];
export const kokoroVoice = (value: string): KokoroVoice | undefined =>
  KOKORO_VOICES.find(voice => value === `kokoro:${voice.id}`);

const ROOT = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/73d73390d733dc015140aae0ccd665e54088a30d/';
const CACHE = 'tsugi-reader-kokoro-en-v1';
export const KOKORO_MODEL = 'onnx/model_quantized.onnx';
export const KOKORO_TOKENS = 'tokenizer.json';
export const KOKORO_SAMPLE_RATE = 24_000;
const readyKey = 'verified';
const manifest = [
  [KOKORO_MODEL, 92361116, 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478'],
  [KOKORO_TOKENS, 3497, '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34'],
  ['voices/af_bella.bin', 522240, 'f69d836209b78eb8c66e75e3cda491e26ea838a3674257e9d4e5703cbaf55c8b'],
  ['voices/af_heart.bin', 522240, 'd583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b'],
  ['voices/af_nicole.bin', 522240, 'cd2191ab31b914ed7b318416b0e4440fdf392ddad9106a060819aa600a64f59a'],
  ['voices/am_fenrir.bin', 522240, 'c27989f741f7ee34d273a39d8a595cc0837d35f5ced9a29b7cc162614616df43'],
  ['voices/am_michael.bin', 522240, '1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1'],
  ['voices/am_puck.bin', 522240, 'fcf73c989033e9233e0b98713eca600c8c74dcc1614b37009d5450ff4a2274a0'],
  ['voices/bf_emma.bin', 522240, '669fe0647f9dd04fcab92f1439a40eeb4c8b4ab1f82e4996fe3d918ce4a63b73'],
  ['voices/bm_george.bin', 522240, 'c4b235a4c1f2cd3b939fed08b899ce9385638b763f7b73a59616c4fc9bd6c9bc'],
] as const;
export const KOKORO_PACK_BYTES = manifest.reduce((total, [, size]) => total + size, 0);
const key = (path: string) => new URL(`/tsugi-kokoro/pack/${path}`, globalThis.location.origin).href;

export async function hasKokoroPack(): Promise<boolean> {
  try {
    const cache = await globalThis.caches.open(CACHE);
    if (!await cache.match(key(readyKey))) return false;
    const entries = new Set((await cache.keys()).map(request => request.url));
    return manifest.every(([path]) => entries.has(key(path)));
  } catch { return false; }
}

let installing = false;
export async function installKokoroPack(signal: AbortSignal, progress: (fraction: number) => void) {
  if (installing) throw new Error('Voice download already running.');
  installing = true;
  try {
    if (await hasKokoroPack()) return;
    signal.throwIfAborted();
    await globalThis.caches.delete(CACHE);
    const cache = await globalThis.caches.open(CACHE);
    let complete = 0;
    for (const [path, size, hash] of manifest) {
      const response = await fetch(ROOT + path, { signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
      if (!response.ok || !response.body) throw new Error('Voice download unavailable.');
      const bytes = new Uint8Array(size);
      let offset = 0;
      const reader = response.body.getReader();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value.byteLength > size - offset) throw new Error('Wrong voice file size.');
          bytes.set(value, offset);
          offset += value.byteLength;
          progress((complete + offset) / KOKORO_PACK_BYTES);
        }
      } catch (error) {
        await reader.cancel().catch(() => undefined);
        throw error;
      } finally { reader.releaseLock(); }
      if (offset !== size) throw new Error('Incomplete voice file.');
      const checksum = await crypto.subtle.digest('SHA-256', bytes);
      if (Array.from(new Uint8Array(checksum), byte => byte.toString(16).padStart(2, '0')).join('') !== hash) {
        throw new Error('Voice file verification failed.');
      }
      signal.throwIfAborted();
      await cache.put(key(path), new Response(bytes));
      complete += size;
    }
    signal.throwIfAborted();
    await cache.put(key(readyKey), new Response('1'));
  } catch (error) {
    await globalThis.caches?.delete(CACHE).catch(() => undefined);
    throw error;
  } finally { installing = false; }
}

export async function removeKokoroPack() {
  if (installing) throw new Error('Voice download already running.');
  await globalThis.caches.delete(CACHE);
}

export async function readKokoroAsset(path: string) {
  if (!manifest.some(([asset]) => asset === path)) throw new Error('Unknown voice file.');
  const cache = await globalThis.caches.open(CACHE);
  if (!await cache.match(key(readyKey))) throw new Error('Voice pack not installed.');
  const response = await cache.match(key(path));
  if (!response) throw new Error('Voice file not found.');
  return response.arrayBuffer();
}
