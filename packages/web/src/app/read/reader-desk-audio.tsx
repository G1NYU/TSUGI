import { useCallback, useEffect, useRef, useState } from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import {
  changeReaderAudio, effectiveReaderAudio, persistReaderAudio, readReaderAudio, resetReaderEditionAudio,
  splitReaderSpeech, type ReaderAudioPreferences, type ReaderAudioSettings,
} from './reader-desk-audio-model';
import {
  KOKORO_VOICES, hasKokoroPack, installKokoroPack, kokoroVoice, removeKokoroPack,
  type KokoroVoice,
} from './reader-kokoro-pack';
import { KokoroPreparationLimit, openKokoroPlayback, type PreparedKokoroAudio, type SpeechPart } from './reader-kokoro-playback';
import './reader-desk-audio.css';

const readAudio = () => {
  try { return readReaderAudio(globalThis.localStorage); } catch { return readReaderAudio(undefined); }
};
const chosenVoice = (id: string) => kokoroVoice(id) ?? KOKORO_VOICES[0];
type NarrationPlaybackMode = 'quick' | 'prepared';
const PLAYBACK_MODE_KEY = 'tsugi-reader-narration-playback-v1';
function readPlaybackMode(): NarrationPlaybackMode {
  try { return localStorage.getItem(PLAYBACK_MODE_KEY) === 'prepared' ? 'prepared' : 'quick'; }
  catch { return 'quick'; }
}
const MAX_PREPARED_TEXT = 48_000;
const MAX_PREPARED_PARTS = 2_000;

/** Narration and previews use only the explicitly installed local Kokoro pack. */
export function useReaderDeskSpeech(sessionKey: string, active: boolean, edition?: string) {
  const [settings, setSettings] = useState(readAudio);
  const [mode, setMode] = useState<'reading' | 'preview' | null>(null);
  const [paragraph, setParagraph] = useState<number | null>(null);
  const [problem, setProblem] = useState<'speech' | 'limit' | null>(null);
  const [playbackMode, setPlaybackMode] = useState(readPlaybackMode);
  const [preparing, setPreparing] = useState<number | null>(null);
  const prepared = useRef<{ key: string; audio: PreparedKokoroAudio } | null>(null);
  const [packReady, setPackReady] = useState(false);
  const localPlayback = useRef<ReturnType<typeof openKokoroPlayback> | null>(null);
  const token = useRef(0);
  const refreshPack = useCallback(async () => { setPackReady(await hasKokoroPack()); }, []);
  const cancel = useCallback(() => {
    token.current++;
    localPlayback.current?.stop();
    localPlayback.current = null;
  }, []);
  const finish = useCallback((failure: 'speech' | 'limit' | null = null) => {
    cancel();
    setMode(null);
    setParagraph(null);
    setPreparing(null);
    setProblem(failure);
  }, [cancel]);
  const stop = useCallback(() => finish(), [finish]);
  const reportPreparationLimit = useCallback(() => finish('limit'), [finish]);
  useEffect(() => {
    prepared.current = null;
    stop();
    if (!active) return;
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', stop);
    function onVisibility() { if (document.hidden) stop(); }
    return () => { document.removeEventListener('visibilitychange', onVisibility); window.removeEventListener('pagehide', stop); cancel(); };
  }, [active, sessionKey, stop, cancel]);
  useEffect(() => {
    if (active) {
      setSettings(readAudio());
      setPlaybackMode(readPlaybackMode());
      void refreshPack();
    }
  }, [active, edition, refreshPack]);

  function save(next: ReaderAudioSettings, target?: string) {
    setSettings(next);
    try { persistReaderAudio(localStorage, next, target); } catch { /* Session only when storage is disabled. */ }
  }
  function change(patch: Partial<ReaderAudioPreferences>, thisEdition = false) {
    const target = thisEdition ? edition : undefined;
    save(changeReaderAudio(settings, patch, target), target);
  }
  function reset() { if (edition) save(resetReaderEditionAudio(settings, edition), edition); }
  function changePlaybackMode(value: NarrationPlaybackMode) {
    stop();
    setPlaybackMode(value);
    try { localStorage.setItem(PLAYBACK_MODE_KEY, value); } catch { /* Session only when storage is disabled. */ }
  }
  useEffect(() => { if (!packReady) prepared.current = null; }, [packReady]);

  const available = packReady && typeof AudioContext === 'function' && typeof Worker === 'function';
  const prepareVoice = useCallback(() => {
    cancel();
    if (!available) return false;
    try {
      localPlayback.current = openKokoroPlayback();
      setProblem(null);
      return true;
    } catch { finish('speech'); return false; }
  }, [available, cancel, finish]);
  const speak = useCallback((parts: Iterable<{ text: string; index: number }>, voice: KokoroVoice, rate: number, request: number, reading = false) => {
    const playback = localPlayback.current;
    if (!playback) { finish('speech'); return; }
    const onAudible = (index: number) => {
      if (reading && request === token.current) setParagraph(index);
    };
    void (async () => {
      if (reading && playbackMode === 'prepared') {
        setPreparing(0);
        const selection: SpeechPart[] = [];
        let length = 0;
        for (const part of parts) {
          length += part.text.length;
          if (length > MAX_PREPARED_TEXT || selection.length >= MAX_PREPARED_PARTS) throw new KokoroPreparationLimit();
          selection.push(part);
        }
        if (!selection.length) return;
        // Exact voice, cadence, paragraph indices and source text. Cache only
        // the latest selection in memory; no book text/audio written to disk.
        const payload = JSON.stringify([voice.id, rate, selection.map(part => [part.index, part.text])]);
        const key = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload)))).join(',');
        if (request !== token.current) return;
        if (prepared.current?.key !== key) prepared.current = null;
        const audio = prepared.current?.audio ?? await playback.prepare(selection, voice, rate, (done, total) => {
          if (request === token.current) setPreparing(Math.min(99, Math.floor(done / total * 100)));
        });
        if (!audio || request !== token.current) return;
        prepared.current = { key, audio };
        setPreparing(null);
        await playback.playPrepared(audio, onAudible);
      } else {
        await playback.play(parts, voice, rate, onAudible);
      }
    })().then(() => { if (request === token.current) finish(); })
      .catch(error => { if (request === token.current) finish(error instanceof KokoroPreparationLimit ? 'limit' : 'speech'); });
  }, [finish, playbackMode]);
  const values = effectiveReaderAudio(settings, edition);
  const { voice, rate } = values;
  const start = useCallback((paragraphs: readonly string[], startIndex = 0) => {
    if (!active || !paragraphs.length || !prepareVoice()) return;
    const at = Math.max(0, Math.min(paragraphs.length - 1, Math.floor(startIndex)));
    const end = Math.min(paragraphs.length, at + 2000);
    if (playbackMode === 'prepared' && (end !== paragraphs.length || paragraphs.slice(at).some(text => text.length > 24000))) {
      reportPreparationLimit();
      return;
    }
    function* chunks() {
      for (let index = at; index < end; index++) {
        for (const text of splitReaderSpeech(paragraphs[index] ?? '', playbackMode === 'prepared' ? 320 : 200)) yield { index, text };
      }
    }
    setMode('reading');
    setParagraph(null);
    const request = ++token.current;
    speak(chunks(), chosenVoice(voice), rate, request, true);
  }, [active, playbackMode, prepareVoice, rate, reportPreparationLimit, speak, voice]);

  const preview = (sample: ReaderAudioPreferences) => {
    if (!active || mode === 'reading') return;
    if (mode === 'preview') { stop(); return; }
    if (!prepareVoice()) return;
    setParagraph(null);
    setMode('preview');
    const request = ++token.current;
    speak([{ index: 0, text: previewText }], chosenVoice(sample.voice), sample.rate, request);
  };
  const stopPreview = useCallback(() => { if (mode === 'preview') stop(); }, [mode, stop]);
  return {
    available, packReady, refreshPack, settings, values, edition, change, reset,
    speaking: mode === 'reading', previewing: mode === 'preview', paragraph, problem, start, stop, preview, stopPreview,
    playbackMode, changePlaybackMode, preparing, reportPreparationLimit,
  };
}

// eslint-disable-next-line lingui/no-unlocalized-strings -- Kokoro previews are deliberately in the voice's language.
const previewText = 'This is a sample of the selected reading voice.';

type ReaderSpeech = ReturnType<typeof useReaderDeskSpeech>;

function NarrationProgress({ percent }: { percent: number }) {
  return <div className="rd-narration-progress" data-ui="reader-narration-preparation">
    <strong role="status"><Trans>Preparing audio…</Trans></strong>
    <progress aria-label={t`Narration preparation`} max={100} value={percent}/>
    <output aria-hidden="true">{percent}%</output>
  </div>;
}

function NarrationProblem({ problem }: { problem: NonNullable<ReaderSpeech['problem']> }) {
  return problem === 'limit'
    ? <Trans>This section is too long to prepare at once. Start farther into it or choose Start right away.</Trans>
    : <Trans>The voice could not start. Try previewing again or reinstall the voice pack.</Trans>;
}

export function ReaderNarrationNotice({ speech }: { speech: ReaderSpeech }) {
  if (speech.preparing === null && !speech.problem) return null;
  return <div className="rd-narration-notice">
    {speech.preparing !== null ? <>
      <NarrationProgress percent={speech.preparing}/>
      <button type="button" className="rd-outline" onClick={speech.stop}><Trans>Cancel preparation</Trans></button>
    </> : speech.problem && <>
      <p role="status"><NarrationProblem problem={speech.problem}/></p>
      <button type="button" className="rd-outline" onClick={speech.stop}><Trans>Dismiss</Trans></button>
    </>}
  </div>;
}

export function ReaderDeskAudioControls({ speech, onRead, editionLabel }: {
  speech: ReturnType<typeof useReaderDeskSpeech>; onRead: () => void; editionLabel: string;
}) {
  const [scope, setScope] = useState(() => speech.edition && speech.settings.editions.has(speech.edition) ? 'title' : 'all');
  const thisEdition = scope === 'title' && !!speech.edition;
  const values = thisEdition ? speech.values : speech.settings.defaults;
  const previewStop = useRef(speech.stopPreview);
  useEffect(() => { previewStop.current = speech.stopPreview; }, [speech.stopPreview]);
  useEffect(() => () => previewStop.current(), []);
  function change(patch: Partial<ReaderAudioPreferences>) {
    speech.stopPreview();
    speech.change(patch, thisEdition);
  }
  return <section className="rd-setting-group rd-audio" data-ui="reader-desk-audio">
    <h3><Trans>Text to speech</Trans></h3>
    {!speech.packReady ? <KokoroPackControls speech={speech} /> : <>
      <div className="rd-setting-actions rd-audio-actions">
        <button type="button" className="rd-primary" disabled={!speech.available} onClick={speech.speaking ? speech.stop : onRead}>
          {speech.preparing !== null ? <Trans>Cancel preparation</Trans> : speech.speaking ? <Trans>Stop reading</Trans> : <Trans>Read aloud</Trans>}
        </button>
        <button type="button" disabled={!speech.available || speech.speaking} onClick={() => speech.preview(values)}>
          {speech.previewing ? <Trans>Stop preview</Trans> : <Trans>Preview voice</Trans>}
        </button>
      </div>
      {speech.preparing !== null && <NarrationProgress percent={speech.preparing}/>}
      {speech.problem && <p role="status" className="rd-hint"><NarrationProblem problem={speech.problem}/></p>}
      <label className="rd-setting-row"><span className="rd-setting-label"><Trans>Playback</Trans></span>
        <select value={speech.playbackMode} onChange={event => speech.changePlaybackMode(event.target.value === 'prepared' ? 'prepared' : 'quick')}>
          <option value="quick"><Trans>Start right away</Trans></option>
          <option value="prepared"><Trans>Prepare first</Trans></option>
        </select>
      </label>
      <p className="rd-hint">{speech.playbackMode === 'prepared'
        ? <Trans>Prepares the audio before reading so it cannot pause to generate more. The first wait depends on your computer.</Trans>
        : <Trans>Starts sooner, but can pause if audio generation falls behind. Choose Prepare first to avoid those pauses.</Trans>}</p>
      {speech.edition && <div className="rd-audio-scope">
        <div className="rd-setting-actions" role="group" aria-label={t`Voice settings scope`}>
          <button type="button" aria-pressed={!thisEdition} onClick={() => { speech.stopPreview(); setScope('all'); }}><Trans>All reading</Trans></button>
          <button type="button" aria-pressed={thisEdition} onClick={() => { speech.stopPreview(); setScope('title'); }}>{editionLabel}</button>
        </div>
        {thisEdition && speech.settings.editions.has(speech.edition) && <button className="rd-audio-reset" type="button" onClick={() => { speech.stopPreview(); speech.reset(); }}><Trans>Use default voice settings</Trans></button>}
        {!thisEdition && speech.settings.editions.has(speech.edition) && <p className="rd-hint"><Trans>This title uses its own voice settings when reading.</Trans></p>}
      </div>}
      <label className="rd-setting-row"><span className="rd-setting-label"><Trans>Voice</Trans></span>
        <select value={`kokoro:${chosenVoice(values.voice).id}`} onChange={event => change({ voice: event.target.value })}>
          <optgroup label={t`US English`}>
            {KOKORO_VOICES.filter(voice => voice.lang === 'en-US').map(voice => <option key={voice.id} value={`kokoro:${voice.id}`}>{voice.name}</option>)}
          </optgroup>
          <optgroup label={t`UK English`}>
            {KOKORO_VOICES.filter(voice => voice.lang === 'en-GB').map(voice => <option key={voice.id} value={`kokoro:${voice.id}`}>{voice.name}</option>)}
          </optgroup>
        </select>
      </label>
      <label className="rd-range-row"><span className="rd-setting-row"><Trans>Reading speed</Trans><output>{values.rate.toFixed(1)}×</output></span>
        <input type="range" aria-label={t`Reading speed`} min={.6} max={2} step={.1} value={values.rate} onChange={event => change({ rate: Number(event.target.value) })}/>
      </label>
      <KokoroPackControls speech={speech} />
      <p className="rd-hint"><Trans>Text stays on-device. Changes apply the next time you start reading.</Trans></p>
    </>}
  </section>;
}

function KokoroPackControls({ speech }: { speech: ReturnType<typeof useReaderDeskSpeech> }) {
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState(false);
  const task = useRef<AbortController | null>(null);
  useEffect(() => () => task.current?.abort(), []);

  async function install() {
    if (task.current) return;
    const controller = new AbortController();
    task.current = controller;
    setProgress(0);
    setError(false);
    try {
      await installKokoroPack(controller.signal, setProgress);
      await speech.refreshPack();
    } catch { if (!controller.signal.aborted) setError(true); }
    finally { task.current = null; setProgress(null); }
  }
  async function remove() {
    setError(false);
    speech.stop();
    try {
      await removeKokoroPack();
      await speech.refreshPack();
    } catch { setError(true); }
  }
  return <div className="rd-audio-pack">
    <strong><Trans>Natural English voices</Trans></strong>
    <p className="rd-hint">{speech.packReady
      ? <Trans>8 voices installed. Choose one in the Voice menu.</Trans>
      : <Trans>Six US and two UK voices. Download once (97 MB), then listen offline.</Trans>}</p>
    {progress !== null ? <>
      <progress aria-label={t`Downloading natural voices`} max={100} value={Math.floor(progress * 100)} />
      <button type="button" className="rd-audio-reset" onClick={() => task.current?.abort()}><Trans>Cancel download</Trans></button>
    </> : speech.packReady
      ? <button type="button" className="rd-audio-reset" onClick={() => void remove()}><Trans>Remove voice pack</Trans></button>
      : <button type="button" className="rd-audio-reset" onClick={() => void install()}><Trans>Download natural voices</Trans></button>}
    {error && <p role="status" className="rd-hint"><Trans>Could not update the voice pack. Check your connection and free space, then try again.</Trans></p>}
  </div>;
}
