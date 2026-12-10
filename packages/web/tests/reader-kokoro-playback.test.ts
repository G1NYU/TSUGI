import { afterEach, describe, expect, it, vi } from 'vitest';
import { KOKORO_SAMPLE_RATE, KOKORO_VOICES } from '../src/app/read/reader-kokoro-pack';
import { openKokoroPlayback } from '../src/app/read/reader-kokoro-playback';

const voice = KOKORO_VOICES[0];
function localAudio() {
  const calls: { id: number; text: string; voice: string; rate: number }[] = [];
  const nodes: Source[] = [];
  const worker = new EventTarget();
  const terminate = vi.fn();
  const close = vi.fn(async () => {});
  class Source {
    buffer?: { duration: number };
    onended: (() => void) | null = null;
    start = vi.fn((_at: number) => {});
    stop = vi.fn();
    connect = vi.fn();
    disconnect = vi.fn();
  }
  class Context {
    currentTime = 0;
    destination = {};
    resume = async () => {};
    close = close;
    createBuffer(_channels: number, length: number, sampleRate: number) {
      const samples = new Float32Array(length);
      return { duration: length / sampleRate, copyToChannel: vi.fn(), getChannelData: () => samples };
    }
    createBufferSource() {
      const node = new Source();
      nodes.push(node);
      return node;
    }
  }
  const clock = new Context();
  vi.stubGlobal('AudioContext', function() { return clock; });
  vi.stubGlobal('Worker', function() {
    return Object.assign(worker, { terminate, postMessage: (data: typeof calls[number]) => calls.push(data) });
  });
  vi.stubGlobal('location', { origin: 'https://reader.example' });
  function result(request: number, length: number, tone = false) {
    const samples = new Float32Array(length * KOKORO_SAMPLE_RATE);
    if (tone) samples.fill(.2, KOKORO_SAMPLE_RATE, samples.length - KOKORO_SAMPLE_RATE);
    worker.dispatchEvent(new MessageEvent('message', { data: { id: calls[request].id, samples } }));
  }
  async function audioTime(value: number) {
    const elapsed = value - clock.currentTime;
    clock.currentTime = value;
    await vi.advanceTimersByTimeAsync(Math.round(elapsed * 1000));
  }
  return { calls, nodes, clock, result, audioTime, close, terminate };
}

const sample = [
  { index: 4, text: 'Yes.' },
  { index: 5, text: 'This is a longer paragraph after a very short line of dialogue.' },
  { index: 6, text: 'Another short line.' },
  { index: 7, text: 'This should not be synthesized while the queue is full.' },
];

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Local Kokoro narration playback', () => {
  it('prefills a short opener, schedules adjacent buffers, and stops when the future clips have enough audio', async () => {
    vi.useFakeTimers();
    const env = localAudio();
    const audible = vi.fn();
    const playback = openKokoroPlayback();
    const played = playback.play(sample, voice, 1.2, audible);
    env.result(0, .6);
    await vi.advanceTimersByTimeAsync(0);
    expect(env.calls.map(call => call.text)).toEqual(sample.slice(0, 2).map(part => part.text));
    expect(env.nodes).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(4500); // Much slower than the first line's 600ms duration.
    env.result(1, 7);
    await vi.advanceTimersByTimeAsync(0);
    expect(env.nodes).toHaveLength(2);
    expect(env.nodes[1].start.mock.calls[0][0]).toBeCloseTo(env.nodes[0].start.mock.calls[0][0] + .6, 8);
    expect(env.calls[2].text).toBe(sample[2].text);
    expect(env.calls.every(call => call.voice === voice.id && call.rate === 1.2)).toBe(true);
    env.result(2, 1);
    await vi.advanceTimersByTimeAsync(0);
    expect(env.nodes[2].start.mock.calls[0][0]).toBeCloseTo(env.nodes[1].start.mock.calls[0][0] + 7, 8);
    expect(env.calls).toHaveLength(3);
    expect(audible).not.toHaveBeenCalled();
    await env.audioTime(.03);
    expect(audible.mock.calls).toEqual([[4]]);
    await env.audioTime(.63);
    expect(audible.mock.calls).toEqual([[4], [5]]);
    // Do not deliver the first ended event until the second clip is audible.
    env.nodes[0].onended?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(env.calls[3].text).toBe(sample[3].text);
    playback.stop();
    await played;
  });

  it('renders past two very short clips while the long passage is still audible', async () => {
    vi.useFakeTimers();
    const env = localAudio();
    const playback = openKokoroPlayback();
    const audible = vi.fn();
    const played = playback.play(sample, voice, 1, audible);
    env.result(0, 8);
    await vi.advanceTimersByTimeAsync(0);
    await env.audioTime(.03);
    env.result(1, .6);
    await vi.advanceTimersByTimeAsync(0);
    env.result(2, .8);
    await vi.advanceTimersByTimeAsync(0);
    expect(env.calls[3]?.text).toBe(sample[3].text);
    // The following line takes longer than both intervening clips combined.
    await env.audioTime(3.83);
    env.result(3, 5);
    await vi.advanceTimersByTimeAsync(0);
    expect(env.nodes.map(node => node.start.mock.calls[0][0])).toEqual([.025, 8.025, 8.625, 9.425]);
    expect(audible.mock.calls).toEqual([[4]]);
    await env.audioTime(8.03);
    await env.audioTime(8.63);
    await env.audioTime(9.43);
    expect(audible.mock.calls).toEqual([[4], [5], [6], [7]]);
    playback.stop();
    await played;
  });

  it('keeps the extended lookahead bounded on consecutive short lines', async () => {
    vi.useFakeTimers();
    const env = localAudio();
    const playback = openKokoroPlayback();
    const audible = vi.fn();
    const parts = Array.from({ length: 10 }, (_, index) => ({ index, text: 'Short line ' + index }));
    const played = playback.play(parts, voice, 1, audible);
    for (let index = 0; index < 6; index++) {
      expect(env.calls).toHaveLength(index + 1);
      env.result(index, .5);
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(env.calls).toHaveLength(6);
    expect(env.nodes).toHaveLength(6);
    // Let an audible clip finish, freeing a slot for one pending request.
    await env.audioTime(.53);
    env.nodes[0].onended?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(env.calls).toHaveLength(7);
    playback.stop();
    await played;
    env.result(6, .5);
    expect(env.nodes).toHaveLength(6);
    expect(env.nodes.slice(1).every(node => node.stop.mock.calls.length === 1)).toBe(true);
    expect(env.terminate).toHaveBeenCalledOnce();
  });

  it('prepares every clip at the chosen cadence before starting one buffer, even if synthesis is much slower', async () => {
    vi.useFakeTimers();
    const env = localAudio();
    const audible = vi.fn();
    const progress = vi.fn();
    const playback = openKokoroPlayback();
    const render = playback.prepare(sample, voice, 1, progress);
    for (let i = 0; i < sample.length; i++) {
      expect(env.nodes).toHaveLength(0);
      expect(env.calls[i]).toMatchObject({text:sample[i].text, voice:voice.id, rate:1});
      await env.audioTime((i + 1) * 7);
      // One second of speech surrounded by two seconds of generated silence.
      env.result(i, 3, true);
      await vi.advanceTimersByTimeAsync(0);
    }
    const audio = (await render)!;
    expect(progress.mock.calls).toEqual([[1,4],[2,4],[3,4],[4,4]]);
    expect(env.terminate).toHaveBeenCalledOnce();
    expect(audio.buffer.duration).toBeCloseTo(4 * 1.05 + 3 * .32, 4);
    expect(audio.cues.map(cue => cue.index)).toEqual([4,5,6,7]);
    expect(env.nodes).toHaveLength(0);
    const played = playback.playPrepared(audio, audible);
    await vi.advanceTimersByTimeAsync(0);
    expect(env.nodes).toHaveLength(1);
    expect(env.nodes[0].start).toHaveBeenCalledWith(28.025);
    await env.audioTime(28.03);
    expect(audible.mock.calls).toEqual([[4]]);
    await env.audioTime(29.4);
    expect(audible.mock.calls).toEqual([[4],[5]]);
    // No calls to the worker or extra start events during or after the long play.
    await env.audioTime(35);
    expect(env.calls).toHaveLength(4);
    expect(env.nodes).toHaveLength(1);
    env.nodes[0].onended?.();
    await played;
    playback.stop();
    expect(env.nodes[0].disconnect).toHaveBeenCalledOnce();
  });

  it('can cancel preparation without starting audio or queueing further synthesis', async () => {
    vi.useFakeTimers();
    const env = localAudio();
    const playback = openKokoroPlayback();
    const rendering = playback.prepare(sample, voice, 1, vi.fn());
    const rejected = expect(rendering).rejects.toThrow('Offline speech could not start');
    playback.stop();
    await rejected;
    env.result(0, 3, true);
    expect(env.calls).toHaveLength(1);
    expect(env.nodes).toHaveLength(0);
    expect(env.terminate).toHaveBeenCalledOnce();
  });

  it('starts a full opening paragraph without waiting, pulls only the next clip, and cancels in-flight speech on stop', async () => {
    vi.useFakeTimers();
    const env = localAudio();
    const audible = vi.fn();
    const playback = openKokoroPlayback();
    const played = playback.play(sample, voice, 1, audible);
    env.result(0, 5);
    await vi.advanceTimersByTimeAsync(0);
    expect(env.nodes).toHaveLength(1);
    expect(env.calls).toHaveLength(2);
    playback.stop();
    await played;
    env.result(1, 5); // Simulate a worker result already waiting in the event queue.
    await env.audioTime(10);
    expect(env.nodes).toHaveLength(1);
    expect(env.nodes[0].stop).toHaveBeenCalledOnce();
    expect(env.nodes[0].disconnect).toHaveBeenCalledOnce();
    expect(env.terminate).toHaveBeenCalledOnce();
    expect(env.close).toHaveBeenCalledOnce();
    expect(audible).not.toHaveBeenCalled();
  });
});
