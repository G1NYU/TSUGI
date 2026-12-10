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
import { openKokoroPlayback } from './reader-kokoro-playback';
import './reader-desk-audio.css';

const readAudio = () => {
  try { return readReaderAudio(globalThis.localStorage); } catch { return readReaderAudio(undefined); }
};
const chosenVoice = (id: string) => kokoroVoice(id) ?? KOKORO_VOICES[0];

/** Narration and previews use only the explicitly installed local Kokoro pack. */
export function useReaderDeskSpeech(sessionKey: string, active: boolean, edition?: string) {
  const [settings, setSettings] = useState(readAudio);
  const [mode, setMode] = useState<'reading' | 'preview' | null>(null);
  const [paragraph, setParagraph] = useState<number | null>(null);
  const [problem, setProblem] = useState(false);
  const [packReady, setPackReady] = useState(false);
  const localPlayback = useRef<ReturnType<typeof openKokoroPlayback> | null>(null);
  const token = useRef(0);
  const refreshPack = useCallback(async () => { setPackReady(await hasKokoroPack()); }, []);
  const cancel = useCallback(() => {
    token.current++;
    localPlayback.current?.stop();
    localPlayback.current = null;
  }, []);
  const finish = useCallback((failed = false) => {
    cancel();
    setMode(null);
    setParagraph(null);
    setProblem(failed);
  }, [cancel]);
  const stop = useCallback(() => finish(), [finish]);
  useEffect(() => {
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

  const available = packReady && typeof AudioContext === 'function' && typeof Worker === 'function';
  const prepareVoice = useCallback(() => {
    cancel();
    if (!available) return false;
    try {
      localPlayback.current = openKokoroPlayback();
      setProblem(false);
      return true;
    } catch { finish(true); return false; }
  }, [available, cancel, finish]);
  const speak = useCallback((segment: string, voice: KokoroVoice, rate: number, advance: () => void, request: number, upcoming?: string) => {
    const playback = localPlayback.current;
    if (!playback) { finish(true); return; }
    void playback.play(segment, voice, rate, () => {
      if (request === token.current) advance();
    }, upcoming).catch(() => { if (request === token.current) finish(true); });
  }, [finish]);
  const values = effectiveReaderAudio(settings, edition);
  const { voice, rate } = values;
  const start = useCallback((paragraphs: readonly string[], startIndex = 0) => {
    if (!active || !paragraphs.length || !prepareVoice()) return;
    const at = Math.max(0, Math.min(paragraphs.length - 1, Math.floor(startIndex)));
    const end = Math.min(paragraphs.length, at + 2000);
    function* chunks() {
      for (let index = at; index < end; index++) {
        for (const text of splitReaderSpeech(paragraphs[index] ?? '', 200)) yield { index, text };
      }
    }
    const queue = chunks();
    let pending = queue.next().value;
    const request = ++token.current;
    const local = chosenVoice(voice);
    const next = () => {
      if (request !== token.current) return;
      const part = pending;
      if (!part) { finish(); return; }
      pending = queue.next().value;
      setMode('reading');
      setParagraph(part.index);
      speak(part.text, local, rate, next, request, pending?.text);
    };
    next();
  }, [active, finish, prepareVoice, rate, speak, voice]);

  const preview = (sample: ReaderAudioPreferences) => {
    if (!active || mode === 'reading') return;
    if (mode === 'preview') { stop(); return; }
    if (!prepareVoice()) return;
    setParagraph(null);
    setMode('preview');
    const request = ++token.current;
    speak(previewText, chosenVoice(sample.voice), sample.rate, () => finish(), request);
  };
  const stopPreview = useCallback(() => { if (mode === 'preview') stop(); }, [mode, stop]);
  return {
    available, packReady, refreshPack, settings, values, edition, change, reset,
    speaking: mode === 'reading', previewing: mode === 'preview', paragraph, problem, start, stop, preview, stopPreview,
  };
}

// eslint-disable-next-line lingui/no-unlocalized-strings -- Kokoro previews are deliberately in the voice's language.
const previewText = 'This is a sample of the selected reading voice.';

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
          {speech.speaking ? <Trans>Stop reading</Trans> : <Trans>Read aloud</Trans>}
        </button>
        <button type="button" disabled={!speech.available || speech.speaking} onClick={() => speech.preview(values)}>
          {speech.previewing ? <Trans>Stop preview</Trans> : <Trans>Preview voice</Trans>}
        </button>
      </div>
      {speech.problem && <p role="status" className="rd-hint"><Trans>The voice could not start. Try previewing again or reinstall the voice pack.</Trans></p>}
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
