import { renderPocket, type PocketVoice } from './reader-pocket';
import { stretchPocketVoice } from './reader-pocket-speed';
import { narrationVolume, type AudiblePassage } from './reader-desk-audio-model';
type SpeechPart = AudiblePassage & { text: string };

const SAMPLE_RATE = 24_000;
const MIN_START = 3.25; // Seconds in playback time, not seconds of input PCM.
const AHEAD_LIMIT = 12;
const LAUNCH_LEAD = .045;
const EDGE_TAPER = Math.round(SAMPLE_RATE * .006);
export class PocketBufferUnderrun extends Error {}

type Clip = AudiblePassage & { buffer: AudioBuffer };
type Scheduled = { clip: Clip; node: AudioBufferSourceNode; at: number; end: number };

function edgeTrim(pcm: Float32Array<ArrayBuffer>) {
  let start = 0, end = pcm.length;
  while (start < end && Math.abs(pcm[start]) < .003) start++;
  if (start === end) return pcm.subarray(0, 0);
  while (end > start + 1 && Math.abs(pcm[end - 1]) < .003) end--;
  return pcm.subarray(Math.max(0, start - 480), Math.min(pcm.length, end + 480));
}

/** Independently decoded PCM can have a nonzero sample at either edge.
 * Taper those edges to silence without shifting a clip or adding any samples. */
export function taperPocketEdges(pcm: Float32Array<ArrayBuffer>) {
  if (!pcm.length) return pcm;
  const length = Math.min(EDGE_TAPER, Math.floor(pcm.length / 2));
  pcm[0] = 0;
  pcm[pcm.length - 1] = 0;
  for (let i = 1; i < length; i++) {
    const weight = (1 - Math.cos(Math.PI * i / length)) / 2;
    pcm[i] *= weight;
    pcm[pcm.length - 1 - i] *= weight;
  }
  return pcm;
}

export function openPocketPlayback(volume = 1) {
  const context = new AudioContext();
  const gain = context.createGain();
  gain.gain.value = narrationVolume(volume);
  gain.connect(context.destination);
  const resumed = context.resume();
  void resumed.catch(() => undefined);
  const abort = new AbortController();
  const scheduled = new Set<Scheduled>();
  let highlight: ReturnType<typeof setTimeout> | undefined;
  let wake: (() => void) | undefined;
  let announceCurrent: (() => void) | undefined;
  let paused = false;

  function notify() { const callback = wake; wake = undefined; callback?.(); }
  const changed = () => new Promise<void>(resolve => { wake = resolve; });

  return {
    async pause() {
      if (abort.signal.aborted || paused) return;
      paused = true;
      clearTimeout(highlight);
      // Stop the audio clock rather than the sources. Their unplayed PCM,
      // offsets, and prebuffered successors remain exactly where they are.
      await context.suspend();
    },
    async resume() {
      if (abort.signal.aborted || !paused) return;
      paused = false;
      await context.resume();
      if (!paused && !abort.signal.aborted) announceCurrent?.();
    },
    setVolume(level: number) {
      if (abort.signal.aborted) return;
      const now = context.currentTime;
      gain.gain.cancelAndHoldAtTime(now);
      gain.gain.linearRampToValueAtTime(narrationVolume(level), now + .02);
    },
    stop() {
      if (abort.signal.aborted) return;
      abort.abort();
      clearTimeout(highlight);
      for (const { node } of scheduled) {
        node.onended = null;
        node.stop();
        node.disconnect();
      }
      scheduled.clear();
      gain.disconnect();
      announceCurrent = undefined;
      notify();
      void context.close().catch(() => undefined);
    },
    async play(parts: Iterable<SpeechPart>, voice: PocketVoice, rate: number, onAudible: (passage: AudiblePassage) => void, preview = false) {
      const initial: Clip[] = [];
      let initialDuration = 0;
      let end = 0;
      let index: number | undefined;
      let current: Scheduled | undefined;
      let final = false;
      let failBuffer: (() => void) | undefined;
      const underflow = new Promise<never>((_, reject) => {
        failBuffer = () => reject(new PocketBufferUnderrun());
      });
      rate = Math.min(2, Math.max(.6, rate));

      function announce() {
        clearTimeout(highlight);
        if (abort.signal.aborted || paused) return;
        const now = context.currentTime;
        const row = Array.from(scheduled).find(item => item.at <= now && now < item.end);
        if (row && row !== current) { current = row; onAudible({ index: row.clip.index, offset: row.clip.offset }); }
        const next = Array.from(scheduled).find(item => item.at > now);
        if (next) highlight = setTimeout(announce, Math.max(4, (next.at - now) * 1000));
      }
      announceCurrent = announce;

      function enqueue(clip: Clip) {
        if (abort.signal.aborted) return;
        const now = context.currentTime;
        if (end && end < now - .02) throw new PocketBufferUnderrun();
        const node = context.createBufferSource();
        node.buffer = clip.buffer;
        node.connect(gain);
        const pause = index === undefined ? 0 : index === clip.index ? .045 : .13;
        const at = (end || now + LAUNCH_LEAD) + pause;
        end = at + clip.buffer.duration;
        index = clip.index;
        const row = { clip, node, at, end };
        scheduled.add(row);
        node.onended = () => {
          node.disconnect();
          scheduled.delete(row);
          notify();
          if (!final && !abort.signal.aborted && scheduled.size === 0) failBuffer?.();
        };
        node.start(at);
        announce();
      }

      async function generateAndSchedule() {
        await resumed;
        const queue = parts[Symbol.iterator]();
        let item = queue.next();
        while (!item.done && !abort.signal.aborted) {
          const part = item.value;
          item = queue.next(); // Know that it's the final piece before audio starts.
          while (!abort.signal.aborted && end - context.currentTime > AHEAD_LIMIT) await changed();
          if (abort.signal.aborted) return;
          const pcm = stretchPocketVoice(edgeTrim(await renderPocket(part.text, voice, abort.signal)), rate);
          if (abort.signal.aborted) return;
          if (!pcm.length) continue;
          const buffer = context.createBuffer(1, pcm.length, SAMPLE_RATE);
          buffer.copyToChannel(taperPocketEdges(pcm), 0);
          const clip = { index: part.index, offset: part.offset, buffer };
          if (item.done) final = true;
          if (!end) {
            initial.push(clip);
            initialDuration += buffer.duration;
            if (initialDuration >= MIN_START || preview || final) {
              for (const queued of initial.splice(0)) enqueue(queued);
            }
          } else enqueue(clip);
        }
        final = true;
        if (!end) for (const queued of initial.splice(0)) enqueue(queued);
        while (!abort.signal.aborted && scheduled.size) await changed();
      }
      await Promise.race([generateAndSchedule(), underflow]);
    },
  };
}
