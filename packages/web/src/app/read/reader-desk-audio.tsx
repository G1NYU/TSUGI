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
import { inspectPocket, installPocket, pocketVoice, removePocket, type PocketStatus } from './reader-pocket';
import { openPocketPlayback, PocketBufferUnderrun } from './reader-pocket-playback';
import { POCKET_VOICE_NAMES } from './reader-pocket-voice';
import './reader-desk-audio.css';

const readAudio = () => {
  try { return readReaderAudio(globalThis.localStorage); } catch { return readReaderAudio(undefined); }
};
const chosenVoice = (id: string) => kokoroVoice(id) ?? KOKORO_VOICES[0];
const MAX_PREPARED_TEXT = 48_000;
const MAX_PREPARED_PARTS = 2_000;

/** Only explicitly installed offline voices. Changing packs never changes an explicit voice selection. */
export function useReaderDeskSpeech(sessionKey: string, active: boolean, edition?: string) {
  const [settings, setSettings] = useState(readAudio);
  const [mode, setMode] = useState<'reading' | 'preview' | null>(null);
  const [paragraph, setParagraph] = useState<number | null>(null);
  const [problem, setProblem] = useState<'speech' | 'limit' | 'buffer' | null>(null);
  const [preparing, setPreparing] = useState<number | null>(null);
  const prepared = useRef<{ key: string; audio: PreparedKokoroAudio } | null>(null);
  const [packReady, setPackReady] = useState(false);
  const [pocket, setPocket] = useState<PocketStatus | null>(null);
  const pocketPlayback = useRef<ReturnType<typeof openPocketPlayback> | null>(null);
  const localPlayback = useRef<ReturnType<typeof openKokoroPlayback> | null>(null);
  const token = useRef(0);
  const refreshPack = useCallback(async () => { setPackReady(await hasKokoroPack()); }, []);
  const refreshPocket = useCallback(async () => { setPocket(await inspectPocket()); }, []);
  const cancel = useCallback(() => {
    token.current++;
    localPlayback.current?.stop();
    localPlayback.current = null;
    pocketPlayback.current?.stop();
    pocketPlayback.current = null;
  }, []);
  const finish = useCallback((failure: 'speech' | 'limit' | 'buffer' | null = null) => {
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
      void refreshPack();
      void refreshPocket();
    }
  }, [active, edition, refreshPack, refreshPocket]);

  function save(next: ReaderAudioSettings, target?: string) {
    setSettings(next);
    try { persistReaderAudio(localStorage, next, target); } catch { /* Session only when storage is disabled. */ }
  }
  function change(patch: Partial<ReaderAudioPreferences>, thisEdition = false) {
    const target = thisEdition ? edition : undefined;
    save(changeReaderAudio(settings, patch, target), target);
  }
  function reset() { if (edition) save(resetReaderEditionAudio(settings, edition), edition); }
  useEffect(() => { if (!packReady) prepared.current = null; }, [packReady]);
  const values = effectiveReaderAudio(settings, edition);
  const defaultVoice = packReady || !pocket?.installed ? 'kokoro:af_heart' : 'pocket:eve';
  const selectedVoice = values.voice || defaultVoice;
  const canPlay = useCallback((id: string) => typeof AudioContext === 'function' &&
    (pocketVoice(id) ? pocket?.installed === true : packReady && typeof Worker === 'function'), [pocket?.installed, packReady]);
  const available = canPlay(selectedVoice);
  const prepareVoice = useCallback((id: string) => {
    cancel();
    if (!canPlay(id)) return false;
    try {
      if (pocketVoice(id)) pocketPlayback.current = openPocketPlayback();
      else localPlayback.current = openKokoroPlayback();
      setProblem(null);
      return true;
    } catch { finish('speech'); return false; }
  }, [canPlay, cancel, finish]);
  const speak = useCallback((parts: Iterable<{ text: string; index: number }>, voiceId: string, rate: number, request: number, reading = false) => {
    const onAudible = (index: number) => {
      if (reading && request === token.current) setParagraph(index);
    };
    void (async () => {
      const fastVoice = pocketVoice(voiceId);
      if (fastVoice) {
        const playback = pocketPlayback.current;
        if (!playback) throw Error('unavailable');
        await playback.play(parts, fastVoice, rate, onAudible, !reading);
        return;
      }
      const playback = localPlayback.current;
      if (!playback) throw Error('unavailable');
      const voice: KokoroVoice = chosenVoice(voiceId);
      if (reading) {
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
      .catch(error => { if (request === token.current) finish(error instanceof KokoroPreparationLimit ? 'limit' : error instanceof PocketBufferUnderrun ? 'buffer' : 'speech'); });
  }, [finish]);
  const { rate } = values;
  const start = useCallback((paragraphs: readonly string[], startIndex = 0) => {
    if (!active || !paragraphs.length || !prepareVoice(selectedVoice)) return;
    const at = Math.max(0, Math.min(paragraphs.length - 1, Math.floor(startIndex)));
    const end = Math.min(paragraphs.length, at + 2000);
    if (end !== paragraphs.length || paragraphs.slice(at).some(text => text.length > 24000)) {
      reportPreparationLimit();
      return;
    }
    function* chunks() {
      for (let index = at; index < end; index++) {
        for (const text of splitReaderSpeech(paragraphs[index] ?? '', 320)) yield { index, text };
      }
    }
    setMode('reading');
    setParagraph(null);
    const request = ++token.current;
    speak(chunks(), selectedVoice, rate, request, true);
  }, [active, prepareVoice, rate, reportPreparationLimit, selectedVoice, speak]);

  const preview = (sample: ReaderAudioPreferences) => {
    if (!active || mode === 'reading') return;
    if (mode === 'preview') { stop(); return; }
    const id = sample.voice || defaultVoice;
    if (!prepareVoice(id)) return;
    setParagraph(null);
    setMode('preview');
    const request = ++token.current;
    speak([{ index: 0, text: previewText }], id, sample.rate, request);
  };
  const stopPreview = useCallback(() => { if (mode === 'preview') stop(); }, [mode, stop]);
  return {
    available, packReady, refreshPack, pocket, refreshPocket, defaultVoice, canPlay, settings, values, edition, change, reset,
    speaking: mode === 'reading', previewing: mode === 'preview', paragraph, problem, start, stop, preview, stopPreview,
    preparing, reportPreparationLimit,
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
    ? <Trans>This section is too long to read at once. Start farther into it.</Trans>
    : problem === 'buffer'
      ? <Trans>Pocket could not keep up at this speed. Lower the speed or choose a Kokoro voice to prepare the chapter first.</Trans>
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
  const voice = values.voice || speech.defaultVoice;
  const previewStop = useRef(speech.stopPreview);
  useEffect(() => { previewStop.current = speech.stopPreview; }, [speech.stopPreview]);
  useEffect(() => () => previewStop.current(), []);
  function change(patch: Partial<ReaderAudioPreferences>) {
    if (patch.voice || patch.rate !== undefined) speech.stop();
    else speech.stopPreview();
    speech.change(patch, thisEdition);
  }
  return <section className="rd-setting-group rd-audio" data-ui="reader-desk-audio">
    <h3><Trans>Text to speech</Trans></h3>
    {(speech.packReady || speech.pocket?.installed) && <>
      <div className="rd-setting-actions rd-audio-actions">
        <button type="button" className="rd-primary" disabled={!speech.available} onClick={speech.speaking ? speech.stop : onRead}>
          {speech.preparing !== null ? <Trans>Cancel preparation</Trans> : speech.speaking ? <Trans>Stop reading</Trans> : <Trans>Read aloud</Trans>}
        </button>
        <button type="button" disabled={!speech.canPlay(voice) || speech.speaking} onClick={() => speech.preview(values)}>
          {speech.previewing ? <Trans>Stop preview</Trans> : <Trans>Preview voice</Trans>}
        </button>
      </div>
      {speech.preparing !== null && <NarrationProgress percent={speech.preparing}/>}
      {speech.problem && <p role="status" className="rd-hint"><NarrationProblem problem={speech.problem}/></p>}
      <p className="rd-hint">{pocketVoice(voice)
        ? <Trans>Pocket reads as it goes. It briefly buffers audio before speaking.</Trans>
        : <Trans>Prepare first: Kokoro generates the audio before reading so it cannot pause to generate more.</Trans>}</p>
      {speech.edition && <div className="rd-audio-scope">
        <div className="rd-setting-actions" role="group" aria-label={t`Voice settings scope`}>
          <button type="button" aria-pressed={!thisEdition} onClick={() => { speech.stopPreview(); setScope('all'); }}><Trans>All reading</Trans></button>
          <button type="button" aria-pressed={thisEdition} onClick={() => { speech.stopPreview(); setScope('title'); }}>{editionLabel}</button>
        </div>
        {thisEdition && speech.settings.editions.has(speech.edition) && <button className="rd-audio-reset" type="button" onClick={() => { speech.stopPreview(); speech.reset(); }}><Trans>Use default voice settings</Trans></button>}
        {!thisEdition && speech.settings.editions.has(speech.edition) && <p className="rd-hint"><Trans>This title uses its own voice settings when reading.</Trans></p>}
      </div>}
      <label className="rd-setting-row"><span className="rd-setting-label"><Trans>Voice</Trans></span>
        <select value={voice} onChange={event => change({ voice: event.target.value })}>
          {(speech.pocket?.installed || pocketVoice(voice)) && <optgroup label={t`Pocket · US English`}>
            <option value="pocket:eve" disabled={!speech.pocket?.installed}>{POCKET_VOICE_NAMES.eve}</option>
            <option value="pocket:michael" disabled={!speech.pocket?.installed}>{POCKET_VOICE_NAMES.michael}</option>
          </optgroup>}
          <optgroup label={t`Kokoro · US English`} disabled={!speech.packReady}>
            {KOKORO_VOICES.filter(voice => voice.lang === 'en-US').map(voice => <option key={voice.id} value={`kokoro:${voice.id}`}>{voice.name}</option>)}
          </optgroup>
          <optgroup label={t`Kokoro · UK English`} disabled={!speech.packReady}>
            {KOKORO_VOICES.filter(voice => voice.lang === 'en-GB').map(voice => <option key={voice.id} value={`kokoro:${voice.id}`}>{voice.name}</option>)}
          </optgroup>
        </select>
      </label>
      <label className="rd-range-row"><span className="rd-setting-row"><Trans>Reading speed</Trans><output>{values.rate.toFixed(1)}×</output></span>
        <input type="range" aria-label={t`Reading speed`} min={.6} max={2} step={.1} value={values.rate} onChange={event => change({ rate: Number(event.target.value) })}/>
      </label>
      <p className="rd-hint"><Trans>Text stays on-device. Changes apply the next time you start reading.</Trans></p>
    </>}
    <PocketPackControls speech={speech} />
    <KokoroPackControls speech={speech} />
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

function PocketPackControls({ speech }: { speech: ReaderSpeech }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const task = useRef<AbortController | null>(null);
  useEffect(() => () => task.current?.abort(), []);
  if (!speech.pocket) return null;
  const { installed, supported } = speech.pocket;

  async function toggle() {
    if (busy) return;
    const controller = new AbortController();
    task.current = controller;
    setBusy(true);
    setError(false);
    speech.stop();
    try {
      if (installed) await removePocket();
      else await installPocket(controller.signal);
      await speech.refreshPocket();
    } catch { if (!controller.signal.aborted) setError(true); }
    finally { task.current = null; setBusy(false); }
  }
  return <div className="rd-audio-pack">
    <strong><Trans>Pocket</Trans></strong>
    <p className="rd-hint">{!supported
      ? <Trans>This Windows PC cannot run the Pocket voice pack. Kokoro is still available.</Trans>
      : installed
        ? <Trans>Two US English voices installed. Choose Eve or Michael in the Voice menu.</Trans>
        : <Trans>Two US English voices for live reading. Download once (77 MB) and listen offline.</Trans>}</p>
    {busy ? <>
      <progress aria-label={t`Updating Pocket voices`}/>
      {!installed && <button type="button" className="rd-audio-reset" onClick={() => task.current?.abort()}><Trans>Cancel Pocket download</Trans></button>}
    </> : supported && <button type="button" className="rd-audio-reset" onClick={() => void toggle()}>
      {installed ? <Trans>Remove Pocket voices</Trans> : <Trans>Download Pocket voices</Trans>}
    </button>}
    {error && <p role="status" className="rd-hint"><Trans>Could not update Pocket voices. Check your connection and free space, then try again.</Trans></p>}
  </div>;
}
