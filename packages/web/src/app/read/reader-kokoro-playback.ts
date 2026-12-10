import { KOKORO_SAMPLE_RATE, type KokoroVoice } from './reader-kokoro-pack';

/** One local worker and output stream per reading session. No text leaves the worker. */
export function openKokoroPlayback() {
  const context = new AudioContext();
  // Called in the click handler, before awaiting model inference.
  const resumed = context.resume();
  void resumed.catch(() => undefined);
  let worker: Worker;
  try {
    worker = new Worker(new URL('/tsugi-kokoro/worker.mjs', location.origin), { type: 'module' });
  } catch (error) {
    void context.close().catch(() => undefined);
    throw error;
  }
  let source: AudioBufferSourceNode | undefined;
  let prefetched: { segment: string; samples: Promise<Float32Array<ArrayBuffer>> } | undefined;
  let abortPending: (() => void) | undefined;
  let id = 0;
  let stopped = false;

  function synthesize(segment: string, voice: KokoroVoice, rate: number): Promise<Float32Array<ArrayBuffer>> {
    return new Promise((resolve, reject) => {
      const current = ++id;
      function clear() {
        clearTimeout(timeout);
        worker.removeEventListener('message', receive);
        worker.removeEventListener('error', fail);
        worker.removeEventListener('messageerror', fail);
        abortPending = undefined;
      }
      function fail() { clear(); reject(new Error('Offline speech could not start.')); }
      function receive(event: MessageEvent) {
        if (event.data?.id !== current) return;
        const samples = event.data.samples;
        if (!(samples instanceof Float32Array) || !(samples.buffer instanceof ArrayBuffer)) { fail(); return; }
        clear();
        resolve(new Float32Array(samples.buffer, samples.byteOffset, samples.length));
      }
      const timeout = setTimeout(fail, 90_000);
      abortPending = fail;
      worker.addEventListener('message', receive);
      worker.addEventListener('error', fail);
      worker.addEventListener('messageerror', fail);
      try { worker.postMessage({ id: current, text: segment, voice: voice.id, rate }); } catch { fail(); }
    });
  }

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      abortPending?.();
      prefetched = undefined;
      if (source) {
        source.onended = null;
        source.stop();
        source.disconnect();
        source = undefined;
      }
      worker.terminate();
      void context.close().catch(() => undefined);
    },
    async play(segment: string, voice: KokoroVoice, rate: number, done: () => void, upcoming?: string) {
      const queued = prefetched?.segment === segment ? prefetched.samples : undefined;
      prefetched = undefined;
      const samples = await (queued ?? synthesize(segment, voice, rate));
      if (stopped) return;
      if (!samples.length) { done(); return; }
      await resumed;
      if (stopped) return;
      const buffer = context.createBuffer(1, samples.length, KOKORO_SAMPLE_RATE);
      buffer.copyToChannel(samples, 0);
      const next = context.createBufferSource();
      next.buffer = buffer;
      next.connect(context.destination);
      next.onended = () => {
        source = undefined;
        next.disconnect();
        if (!stopped) done();
      };
      next.start();
      source = next;
      // Prepare at most one segment while the current one is audible.
      if (upcoming) {
        const samples = synthesize(upcoming, voice, rate);
        void samples.catch(() => undefined); // Observed when that segment is consumed.
        prefetched = { segment: upcoming, samples };
      }
    },
  };
}
