import { KOKORO_SAMPLE_RATE, type KokoroVoice } from './reader-kokoro-pack';

const TYPICAL_SCHEDULED_CLIPS = 3; // The audible clip plus two ahead.
const MAX_SCHEDULED_CLIPS = 6;
const MIN_AHEAD_SECONDS = 6;
const SHORT_OPENING_SECONDS = 2.5;
const SCHEDULE_LEAD_SECONDS = .025;

type SpeechPart = { index: number; text: string };
type Clip = { index: number; buffer: AudioBuffer };
type Scheduled = { index: number; node: AudioBufferSourceNode; at: number; end: number };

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

  const scheduled = new Set<Scheduled>();
  let highlightTimer: ReturnType<typeof setTimeout> | undefined;
  let wake: (() => void) | undefined;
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
        resolve(samples as Float32Array<ArrayBuffer>);
      }
      const timeout = setTimeout(fail, 90_000);
      abortPending = fail;
      worker.addEventListener('message', receive);
      worker.addEventListener('error', fail);
      worker.addEventListener('messageerror', fail);
      try { worker.postMessage({ id: current, text: segment, voice: voice.id, rate }); } catch { fail(); }
    });
  }

  function notify() {
    const resolve = wake;
    wake = undefined;
    resolve?.();
  }
  const waitForChange = () => new Promise<void>(resolve => { wake = resolve; });

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      abortPending?.();
      clearTimeout(highlightTimer);
      for (const clip of scheduled) {
        clip.node.onended = null;
        clip.node.stop();
        clip.node.disconnect();
      }
      scheduled.clear();
      notify();
      worker.terminate();
      void context.close().catch(() => undefined);
    },
    async play(parts: Iterable<SpeechPart>, voice: KokoroVoice, rate: number, onAudible: (index: number) => void) {
      const queue = parts[Symbol.iterator]();
      let audioEnd = 0;
      let announced: Scheduled | undefined;

      async function prepareNext(): Promise<Clip | undefined> {
        while (!stopped) {
          const part = queue.next();
          if (part.done) return;
          const samples = await synthesize(part.value.text, voice, rate);
          if (stopped) return;
          if (!samples.length) continue;
          const buffer = context.createBuffer(1, samples.length, KOKORO_SAMPLE_RATE);
          buffer.copyToChannel(samples, 0);
          return { index: part.value.index, buffer };
        }
      }

      function highlight() {
        clearTimeout(highlightTimer);
        if (stopped) return;
        const now = context.currentTime;
        for (const clip of scheduled) {
          if (clip.at > now) {
            // Highlight from the audio clock, not the worker's prefetch/submit time.
            highlightTimer = setTimeout(highlight, Math.max(4, (clip.at - now) * 1000));
            return;
          }
          if (clip.end > now && clip !== announced) {
            announced = clip;
            onAudible(clip.index);
          }
        }
      }

      function enqueue(clip: Clip) {
        const node = context.createBufferSource();
        node.buffer = clip.buffer;
        node.connect(context.destination);
        const now = context.currentTime;
        // Already-buffered speech follows the last sample, independent of how
        // promptly the renderer processes the earlier source's ended event.
        const at = audioEnd > now ? audioEnd : now + SCHEDULE_LEAD_SECONDS;
        const entry = { index: clip.index, node, at, end: at + clip.buffer.duration };
        audioEnd = entry.end;
        node.onended = () => {
          node.disconnect();
          scheduled.delete(entry);
          if (announced === entry) announced = undefined;
          notify();
          highlight();
        };
        node.start(at);
        scheduled.add(entry);
        highlight();
      }

      function lookaheadFull() {
        if (scheduled.size < TYPICAL_SCHEDULED_CLIPS) return false;
        if (scheduled.size >= MAX_SCHEDULED_CLIPS) return true;
        const now = context.currentTime;
        // Count future audio after the audible clip, not just future clips.
        // Two short dialogue lines may carry less than a second of headroom.
        for (const clip of scheduled) {
          if (clip.end > now) return audioEnd - clip.end >= MIN_AHEAD_SECONDS;
        }
        return false;
      }

      async function drain() {
        while (!stopped && scheduled.size) await waitForChange();
      }

      try {
        const first = await prepareNext();
        if (!first || stopped) return;
        await resumed;
        if (stopped) return;
        if (first.buffer.duration < SHORT_OPENING_SECONDS) {
          // A short line of dialogue cannot hide the next paragraph's
          // inference on its own. Prefill one clip at this starting boundary.
          const second = await prepareNext();
          if (stopped) return;
          enqueue(first);
          if (second) enqueue(second);
          else { await drain(); return; }
        } else {
          enqueue(first);
        }
        while (!stopped) {
          if (lookaheadFull()) {
            await waitForChange();
            continue;
          }
          // Keep the worker filling its bounded window rather than waiting
          // for the active paragraph to end before preparing another one.
          const clip = await prepareNext();
          if (!clip || stopped) break;
          enqueue(clip);
        }
      } catch (error) {
        await drain();
        if (!stopped) throw error;
      }
      await drain();
    },
  };
}
