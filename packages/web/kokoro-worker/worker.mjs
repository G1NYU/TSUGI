import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm';
import { KOKORO_MODEL, KOKORO_TOKENS, KOKORO_VOICES, readKokoroAsset } from '../src/app/read/reader-kokoro-pack';
import { phonemize } from './phonemize.mjs';

env.wasm.numThreads = 1;
env.wasm.proxy = false;
env.wasm.wasmPaths = {
  wasm: new URL('./ort-wasm-simd-threaded.wasm', import.meta.url).href,
  mjs: new URL('./ort-wasm-simd-threaded.mjs', import.meta.url).href,
};

let engine;
let voiceId;
let style;
async function loadEngine() {
  const tokens = JSON.parse(new TextDecoder().decode(await readKokoroAsset(KOKORO_TOKENS))).model.vocab;
  const session = await InferenceSession.create(await readKokoroAsset(KOKORO_MODEL), { executionProviders: ['wasm'] });
  return { tokens, session };
}

async function generate(text, language, rate, tokens, session, vectors) {
  const phonemes = await phonemize(text, language);
  const ids = Array.from(phonemes).filter(symbol => Object.hasOwn(tokens, symbol)).map(symbol => tokens[symbol]);
  if (!ids.length) return new Float32Array(0);
  // Long digit strings can expand far beyond the model token limit.
  if (ids.length > 509) {
    const points = Array.from(text);
    if (points.length <= 1) throw new Error('Voice input too long.');
    const middle = Math.floor(points.length / 2);
    let at = middle;
    for (let distance = 0; distance < Math.floor(middle / 2); distance++) {
      if (/\s/u.test(points[middle - distance])) { at = middle - distance; break; }
      if (/\s/u.test(points[middle + distance])) { at = middle + distance; break; }
    }
    const first = await generate(points.slice(0, at).join(''), language, rate, tokens, session, vectors);
    const rest = await generate(points.slice(at).join(''), language, rate, tokens, session, vectors);
    const samples = new Float32Array(first.length + rest.length);
    samples.set(first);
    samples.set(rest, first.length);
    return samples;
  }
  const input = BigInt64Array.from([0, ...ids, 0].map(number => BigInt(number)));
  const start = ids.length * 256;
  const result = await session.run({
    input_ids: new Tensor('int64', input, [1, input.length]),
    style: new Tensor('float32', vectors.slice(start, start + 256), [1, 256]),
    speed: new Tensor('float32', Float32Array.of(rate), [1]),
  });
  const waveform = result.waveform;
  try {
    if (!(waveform.data instanceof Float32Array) || !waveform.data.length) throw new Error('No speech produced.');
    return waveform.data.slice();
  } finally { waveform.dispose(); }
}

let busy = false;
self.addEventListener('message', async ({ data }) => {
  const { id, text, voice, rate } = data ?? {};
  if (!Number.isSafeInteger(id) || busy) return;
  const selected = KOKORO_VOICES.find(entry => entry.id === voice);
  if (!selected || typeof text !== 'string' || text.length > 440 || !Number.isFinite(rate) || rate < .6 || rate > 2) {
    self.postMessage({ id, error: true });
    return;
  }
  busy = true;
  try {
    engine ??= loadEngine();
    const { tokens, session } = await engine;
    if (voiceId !== voice) {
      style = new Float32Array(await readKokoroAsset(`voices/${voice}.bin`));
      voiceId = voice;
    }
    const samples = await generate(text, selected.lang === 'en-US' ? 'a' : 'b', rate, tokens, session, style);
    self.postMessage({ id, samples }, [samples.buffer]);
  } catch {
    // Don't report chapter text, even in initialization errors.
    self.postMessage({ id, error: true });
  } finally { busy = false; }
});
