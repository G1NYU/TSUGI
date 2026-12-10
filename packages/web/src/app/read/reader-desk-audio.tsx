import { useCallback, useEffect, useRef, useState } from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import {
  READER_TONES, changeReaderAudio, deviceReaderVoices, effectiveReaderAudio, persistReaderAudio,
  readReaderAudio, readerVoiceLanguage, resetReaderEditionAudio, selectReaderVoice, splitReaderSpeech,
  type ReaderAudioPreferences, type ReaderAudioSettings,
} from './reader-desk-audio-model';
import './reader-desk-audio.css';

const readAudio = () => {
  try { return readReaderAudio(globalThis.localStorage); } catch { return readReaderAudio(undefined); }
};
const localVoices = () => {
  try { return deviceReaderVoices(globalThis.speechSynthesis?.getVoices() ?? []); }
  catch { return []; }
};

/** An audition never speaks the book or moves its reading position. Both
 * modes always pass an explicitly vetted on-device voice to the engine. */
export function useReaderDeskSpeech(sessionKey: string, active: boolean, edition?: string, language?: string) {
  const [settings, setSettings] = useState(readAudio);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [mode, setMode] = useState<'reading' | 'preview' | null>(null);
  const [paragraph, setParagraph] = useState<number | null>(null);
  const [problem, setProblem] = useState(false);
  const queued = useRef<SpeechSynthesisUtterance | null>(null);
  const token = useRef(0);
  const refreshVoices = useCallback(() => setVoices(localVoices()), []);
  const cancel = useCallback(() => {
    token.current++;
    if (queued.current) {
      queued.current.onend = null;
      queued.current.onerror = null;
      queued.current = null;
      globalThis.speechSynthesis?.cancel();
    }
  }, []);
  const finish = useCallback((failed = false) => {
    queued.current = null;
    setMode(null);
    setParagraph(null);
    setProblem(failed);
  }, []);
  const stop = useCallback(() => { cancel(); finish(); }, [cancel, finish]);
  useEffect(() => {
    if (!active) return;
    const synth = globalThis.speechSynthesis;
    if (!synth) return;
    refreshVoices();
    synth.addEventListener('voiceschanged', refreshVoices);
    window.addEventListener('focus', refreshVoices);
    const timer = window.setTimeout(refreshVoices, 750); // Some engines enumerate after mount without an event.
    return () => {
      window.clearTimeout(timer);
      synth.removeEventListener('voiceschanged', refreshVoices);
      window.removeEventListener('focus', refreshVoices);
    };
  }, [active, refreshVoices]);
  useEffect(() => {
    stop();
    if (!active) return;
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', stop);
    function onVisibility() { if (document.hidden) stop(); }
    return () => { document.removeEventListener('visibilitychange', onVisibility); window.removeEventListener('pagehide', stop); cancel(); };
  }, [active, sessionKey, stop, cancel]);
  useEffect(() => {
    if (active) setSettings(readAudio());
  }, [active, edition]);

  function save(next: ReaderAudioSettings, target?: string) {
    setSettings(next);
    try { persistReaderAudio(localStorage, next, target); } catch { /* Session only when storage is disabled. */ }
  }
  function change(patch: Partial<ReaderAudioPreferences>, thisEdition = false) {
    const target = thisEdition ? edition : undefined;
    save(changeReaderAudio(settings, patch, target), target);
  }
  function reset() { if (edition) save(resetReaderEditionAudio(settings, edition), edition); }

  const selectedVoice = useCallback((id: string) => selectReaderVoice(localVoices(), id, language, globalThis.navigator?.language), [language]);
  const speak = useCallback((segment: string, voice: SpeechSynthesisVoice, values: ReaderAudioPreferences, advance: () => void, request: number) => {
    const synth = globalThis.speechSynthesis;
    if (!synth || voice.localService !== true || typeof SpeechSynthesisUtterance !== 'function') { finish(true); return; }
    const utterance = new SpeechSynthesisUtterance(segment);
    utterance.voice = voice;
    const locale = readerVoiceLanguage(voice.lang);
    if (locale) utterance.lang = locale;
    utterance.rate = values.rate;
    utterance.pitch = values.pitch;
    utterance.onend = () => { if (request === token.current) { queued.current = null; advance(); } };
    utterance.onerror = () => { if (request === token.current) finish(true); };
    queued.current = utterance;
    try { synth.speak(utterance); } catch { finish(true); }
  }, [finish]);

  const values = effectiveReaderAudio(settings, edition);
  const { voice, rate, pitch } = values;
  const start = useCallback((paragraphs: readonly string[], startIndex = 0) => {
    if (!active || !paragraphs.length) return;
    cancel();
    const local = selectedVoice(voice);
    if (!local) { refreshVoices(); finish(true); return; }
    if (voice && voice !== local.voiceURI) refreshVoices();
    setProblem(false);
    let at = Math.max(0, Math.min(paragraphs.length - 1, Math.floor(startIndex))), cursor = 0;
    let segments = splitReaderSpeech(paragraphs[at] ?? '');
    const end = Math.min(paragraphs.length, at + 2000);
    const request = ++token.current;
    const next = () => {
      if (request !== token.current) return;
      while (cursor >= segments.length && ++at < end) { segments = splitReaderSpeech(paragraphs[at] ?? ''); cursor = 0; }
      if (at >= end || !segments[cursor]) { finish(); return; }
      setMode('reading');
      setParagraph(at);
      speak(segments[cursor++], local, { voice, rate, pitch }, next, request);
    };
    next();
  }, [active, cancel, finish, pitch, rate, refreshVoices, selectedVoice, speak, voice]);

  const preview = (sample: ReaderAudioPreferences) => {
    if (!active || mode === 'reading') return;
    if (mode === 'preview') { stop(); return; }
    const local = selectedVoice(sample.voice);
    if (!local) { refreshVoices(); finish(true); return; }
    cancel();
    setProblem(false);
    setParagraph(null);
    setMode('preview');
    const request = ++token.current;
    const lang = readerVoiceLanguage(local.lang).split('-')[0];
    speak(previewText[lang] ?? t`This is a sample of the selected reading voice.`, local, sample, () => finish(), request);
  };
  const stopPreview = useCallback(() => { if (mode === 'preview') stop(); }, [mode, stop]);
  return {
    available: voices.length > 0 && typeof SpeechSynthesisUtterance === 'function', voices, settings, values, edition, change, reset,
    speaking: mode === 'reading', previewing: mode === 'preview', paragraph, problem, start, stop, preview, stopPreview, refreshVoices,
  };
}

/* eslint-disable lingui/no-unlocalized-strings -- A preview is deliberately written in its voice language, not the UI locale. */
const previewText: Record<string, string> = {
  en: 'This is a sample of the selected reading voice.', fr: 'Voici un exemple de la voix de lecture sélectionnée.',
  ja: '選択した読み上げ音声のサンプルです。', zh: '这是所选朗读语音的示例。', ko: '선택한 읽기 음성의 예시입니다.',
  es: 'Esta es una muestra de la voz de lectura seleccionada.', de: 'Dies ist eine Hörprobe der ausgewählten Stimme.',
  pt: 'Esta é uma amostra da voz de leitura selecionada.', it: 'Questo è un esempio della voce di lettura selezionata.',
  nl: 'Dit is een voorbeeld van de geselecteerde voorleesstem.', ar: 'هذا مثال على صوت القراءة المحدد.',
  ru: 'Это пример выбранного голоса для чтения.', uk: 'Це зразок вибраного голосу для читання.',
};
/* eslint-enable lingui/no-unlocalized-strings */

function voiceGroups(voices: SpeechSynthesisVoice[]) {
  let display: Intl.DisplayNames | undefined;
  try { display = new Intl.DisplayNames([globalThis.navigator?.language || 'en'], { type: 'language' }); } catch { /* BCP 47 code remains visible. */ }
  const groups = new Map<string, SpeechSynthesisVoice[]>();
  for (const voice of voices) {
    const code = readerVoiceLanguage(voice.lang).split('-')[0];
    const label = code ? (display?.of(code) ?? code) : t`Other languages`;
    const group = groups.get(label) ?? [];
    group.push(voice);
    groups.set(label, group);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([label, group]) =>
    [label, group.sort((a, b) => a.name.localeCompare(b.name) || a.lang.localeCompare(b.lang))] as const);
}

export function ReaderDeskAudioControls({ speech, onRead, editionLabel }: {
  speech: ReturnType<typeof useReaderDeskSpeech>; onRead: () => void; editionLabel: string;
}) {
  const [scope, setScope] = useState(() => speech.edition && speech.settings.editions.has(speech.edition) ? 'title' : 'all');
  const thisEdition = scope === 'title' && !!speech.edition;
  const values = thisEdition ? speech.values : speech.settings.defaults;
  const unavailable = !!values.voice && !speech.voices.some(voice => voice.voiceURI === values.voice);
  const tone = (Object.keys(READER_TONES) as (keyof typeof READER_TONES)[]).find(key =>
    values.rate === READER_TONES[key].rate && values.pitch === READER_TONES[key].pitch) ?? 'custom';
  const tones = { balanced: t`Balanced`, calm: t`Calm`, bright: t`Bright`, deep: t`Deep` };
  const previewStop = useRef(speech.stopPreview);
  useEffect(() => { previewStop.current = speech.stopPreview; }, [speech.stopPreview]);
  useEffect(() => () => previewStop.current(), []);
  function change(patch: Partial<ReaderAudioPreferences>) {
    speech.stopPreview();
    speech.change(patch, thisEdition);
  }
  return <section className="rd-setting-group rd-audio" data-ui="reader-desk-audio">
    <h3><Trans>Text to speech</Trans></h3>
    <div className="rd-setting-actions rd-audio-actions">
      <button type="button" className="rd-primary" disabled={!speech.available} onClick={speech.speaking ? speech.stop : onRead}>
        {speech.speaking ? <Trans>Stop reading</Trans> : <Trans>Read aloud</Trans>}
      </button>
      <button type="button" disabled={!speech.available || speech.speaking} onClick={() => speech.preview(values)}>
        {speech.previewing ? <Trans>Stop preview</Trans> : <Trans>Preview voice</Trans>}
      </button>
    </div>
    {!speech.available && <p className="rd-hint"><Trans>No on-device voice is available. Install a system speech voice to read aloud.</Trans></p>}
    {speech.problem && <p role="status" className="rd-hint"><Trans>The selected voice could not start. Try another system voice.</Trans></p>}
    {speech.edition && <div className="rd-audio-scope">
      <div className="rd-setting-actions" role="group" aria-label={t`Voice settings scope`}>
        <button type="button" aria-pressed={!thisEdition} onClick={() => { speech.stopPreview(); setScope('all'); }}><Trans>All reading</Trans></button>
        <button type="button" aria-pressed={thisEdition} onClick={() => { speech.stopPreview(); setScope('title'); }}>{editionLabel}</button>
      </div>
      {thisEdition && speech.settings.editions.has(speech.edition) && <button className="rd-audio-reset" type="button" onClick={() => { speech.stopPreview(); speech.reset(); }}><Trans>Use default voice settings</Trans></button>}
      {!thisEdition && speech.settings.editions.has(speech.edition) && <p className="rd-hint"><Trans>This title uses its own voice settings when reading.</Trans></p>}
    </div>}
    <label className="rd-setting-row"><span className="rd-setting-label"><Trans>Voice</Trans></span>
      <select value={values.voice} onChange={event => change({ voice: event.target.value })}>
        <option value=""><Trans>System default</Trans></option>
        {unavailable && <option value={values.voice} disabled>{t`Saved voice unavailable`}</option>}
        {voiceGroups(speech.voices).map(([label, group]) => <optgroup key={label} label={label}>
          {group.map(voice => <option key={voice.voiceURI} value={voice.voiceURI}>{voice.name} ({voice.lang})</option>)}
        </optgroup>)}
      </select>
    </label>
    {unavailable && <p className="rd-hint"><Trans>Reading and previews use an available on-device voice until the saved voice returns.</Trans></p>}
    <label className="rd-setting-row"><span className="rd-setting-label"><Trans>Tone</Trans></span>
      <select value={tone} onChange={event => {
        const key = event.target.value;
        if (Object.hasOwn(READER_TONES, key)) change(READER_TONES[key as keyof typeof READER_TONES]);
      }}>
        {Object.keys(tones).map(key => <option key={key} value={key}>{tones[key as keyof typeof tones]}</option>)}
        <option value="custom" disabled><Trans>Custom</Trans></option>
      </select>
    </label>
    <label className="rd-range-row"><span className="rd-setting-row"><Trans>Reading speed</Trans><output>{values.rate.toFixed(1)}×</output></span>
      <input type="range" aria-label={t`Reading speed`} min={.6} max={2} step={.1} value={values.rate} onChange={event => change({ rate: Number(event.target.value) })}/>
    </label>
    <label className="rd-range-row"><span className="rd-setting-row"><Trans>Voice pitch</Trans><output>{values.pitch.toFixed(1)}×</output></span>
      <input type="range" aria-label={t`Voice pitch`} min={.7} max={1.3} step={.1} value={values.pitch} onChange={event => change({ pitch: Number(event.target.value) })}/>
    </label>
    <details className="rd-audio-voices">
      <summary><Trans>Add or refresh voices</Trans></summary>
      <p className="rd-hint"><Trans>On Windows, go to Settings → Time &amp; language → Speech → Manage voices → Add voices. Then refresh this list or reopen TSUGI if the voice still doesn’t appear.</Trans></p>
      <button type="button" className="rd-audio-reset" onClick={speech.refreshVoices}><Trans>Refresh voices</Trans></button>
    </details>
    <p className="rd-hint"><Trans>Voice availability depends on your device. Text stays on-device. Changes apply the next time you start reading.</Trans></p>
  </section>;
}
