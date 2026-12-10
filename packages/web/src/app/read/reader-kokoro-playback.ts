import { KOKORO_SAMPLE_RATE, type KokoroVoice } from './reader-kokoro-pack';

const TYPICAL_SCHEDULED_CLIPS = 3; // The audible clip plus two ahead.
const MAX_SCHEDULED_CLIPS = 6;
const MIN_AHEAD_SECONDS = 6;
const SHORT_OPENING_SECONDS = 2.5;
const SCHEDULE_LEAD_SECONDS = .025;

export type SpeechPart = { index: number; text: string };
type PreparedCue = { index: number; sample: number };
export type PreparedKokoroAudio = { buffer: AudioBuffer; cues: readonly PreparedCue[] };
export class KokoroPreparationLimit extends Error {}
// Temporary PCM16 and the immutable playback buffer are both bounded.
const MAX_PREPARED_SAMPLES = KOKORO_SAMPLE_RATE * 60 * 25;
const PREPARED_PHRASE_GAP = Math.round(KOKORO_SAMPLE_RATE * .15);
const PREPARED_PARAGRAPH_GAP = Math.round(KOKORO_SAMPLE_RATE * .32);
const EDGE_QUIET = .003;
const EDGE_MARGIN = Math.round(KOKORO_SAMPLE_RATE * .025);

function speechEdges(samples: Float32Array) {
  let first = 0, last = samples.length - 1;
  while (first <= last && Math.abs(samples[first]) < EDGE_QUIET) first++;
  if (first > last) return;
  while (last > first && Math.abs(samples[last]) < EDGE_QUIET) last--;
  // Keep a little room around consonants and preserve all pauses inside
  // the generated utterance. Only replace silence at the synthesis joins.
  return samples.subarray(Math.max(0, first - EDGE_MARGIN), Math.min(samples.length, last + 1 + EDGE_MARGIN));
}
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
  let workerClosed = false;
  let preparedNode: AudioBufferSourceNode | undefined;
  let preparedDone: (() => void) | undefined;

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

  function closeWorker() {
    if (workerClosed) return;
    workerClosed = true;
    worker.terminate();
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
      if (preparedNode) {
        preparedNode.onended = null;
        preparedNode.stop();
        preparedNode.disconnect();
        preparedNode = undefined;
      }
      preparedDone?.();
      preparedDone = undefined;
      notify();
      closeWorker();
      void context.close().catch(() => undefined);
    },
    async prepare(parts: readonly SpeechPart[], voice: KokoroVoice, rate: number, onProgress: (done: number, total: number) => void): Promise<PreparedKokoroAudio | undefined> {
      const blocks: { pcm: Int16Array; start: number }[] = [];
      const cues: PreparedCue[] = [];
      let samplesUsed = 0;
      let previous: number | undefined;
      for (let i = 0; i < parts.length && !stopped; i++) {
        const part = parts[i];
        const samples = await synthesize(part.text, voice, rate);
        if (stopped) return;
        const audible = speechEdges(samples);
        if (audible?.length) {
          const start = samplesUsed + (previous === undefined ? 0
            : previous === part.index ? PREPARED_PHRASE_GAP : PREPARED_PARAGRAPH_GAP);
          samplesUsed = start + audible.length;
          if (samplesUsed > MAX_PREPARED_SAMPLES) throw new KokoroPreparationLimit();
          const pcm = new Int16Array(audible.length);
          for (let j = 0; j < pcm.length; j++) pcm[j] = Math.round(Math.max(-1, Math.min(1, audible[j])) * 32767);
          blocks.push({ pcm, start });
          if (previous !== part.index) cues.push({ index: part.index, sample: start });
          previous = part.index;
        }
        onProgress(i + 1, parts.length);
      }
      if (stopped) return;
      closeWorker();
      if (!samplesUsed) throw new Error('No speech produced.');
      const buffer = context.createBuffer(1, samplesUsed, KOKORO_SAMPLE_RATE);
      const channel = buffer.getChannelData(0);
      for (const { pcm, start } of blocks) {
        for (let i = 0; i < pcm.length; i++) channel[start + i] = pcm[i] / 32767;
      }
      return { buffer, cues };
    },
    async playPrepared(audio: PreparedKokoroAudio, onAudible: (index: number) => void) {
      // Cached playback needs no worker either. No inference can interrupt this buffer.
      closeWorker();
      await resumed;
      if (stopped) return;
      const node = context.createBufferSource();
      preparedNode = node;
      node.buffer = audio.buffer;
      node.connect(context.destination);
      const at = context.currentTime + SCHEDULE_LEAD_SECONDS;
      let nextCue = 0;
      function highlight() {
        if (stopped) return;
        const played = (context.currentTime - at) * KOKORO_SAMPLE_RATE;
        const previous = nextCue;
        while (nextCue < audio.cues.length && audio.cues[nextCue].sample <= played) nextCue++;
        if (nextCue > previous) onAudible(audio.cues[nextCue - 1].index);
        const next = audio.cues[nextCue];
        if (next) highlightTimer = setTimeout(highlight, Math.max(4, (next.sample - played) / KOKORO_SAMPLE_RATE * 1000));
      }
      try {
        await new Promise<void>((resolve, reject) => {
          preparedDone = resolve;
          node.onended = () => resolve();
          try { node.start(at); highlight(); } catch (error) { reject(error); }
        });
      } finally {
        clearTimeout(highlightTimer);
        if (preparedNode === node) {
          preparedNode = undefined;
          preparedDone = undefined;
          node.onended = null;
          node.disconnect();
        }
      }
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
