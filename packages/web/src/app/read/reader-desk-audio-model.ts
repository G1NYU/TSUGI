export const READER_AUDIO_KEY = 'tsugi-reader-desk-audio-v1';
const EDITION_KEY = 'tsugi-reader-desk-edition-audio-v1';
const MAX_EDITIONS = 250;
const MAX_STORAGE = 160_000;

export type ReaderAudioPreferences = { voice: string; rate: number; pitch: number };
export const DEFAULT_READER_AUDIO: ReaderAudioPreferences = { voice: '', rate: 1, pitch: 1 };
export const READER_TONES = {
  balanced: { rate: 1, pitch: 1 },
  calm: { rate: .9, pitch: .9 },
  bright: { rate: 1.1, pitch: 1.2 },
  deep: { rate: 1, pitch: .8 },
} as const;
export type ReaderTone = keyof typeof READER_TONES;
export type ReaderAudioSettings = {
  defaults: ReaderAudioPreferences;
  editions: Map<string, Partial<ReaderAudioPreferences>>;
};

type ReadStorage = Pick<Storage, 'getItem'>;
type WriteStorage = Pick<Storage, 'setItem'>;
const validEdition = (x: unknown): x is string => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
const fields = ['voice', 'rate', 'pitch'] as const;
const bounded = (x: unknown, min: number, max: number) => typeof x === 'number' && Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : 1;

function normalize(value: unknown): ReaderAudioPreferences {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULT_READER_AUDIO };
  const { voice, rate, pitch } = value as Record<string, unknown>;
  return {
    voice: typeof voice === 'string' ? voice.slice(0, 320) : '',
    rate: bounded(rate, .6, 2),
    pitch: bounded(pitch, .7, 1.3),
  };
}

export function readReaderAudio(storage: ReadStorage | undefined): ReaderAudioSettings {
  let defaults = { ...DEFAULT_READER_AUDIO };
  const editions: ReaderAudioSettings['editions'] = new Map();
  try { defaults = normalize(JSON.parse(storage?.getItem(READER_AUDIO_KEY) ?? 'null')); } catch { /* Optional preferences. */ }
  try {
    const raw = storage?.getItem(EDITION_KEY);
    if (!raw || raw.length > MAX_STORAGE) return { defaults, editions };
    const rows: unknown = JSON.parse(raw);
    if (!Array.isArray(rows) || rows.length > MAX_EDITIONS) return { defaults, editions };
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== 2 || !validEdition(row[0]) || !row[1] || typeof row[1] !== 'object' || Array.isArray(row[1]) || editions.has(row[0])) continue;
      const valid = normalize(row[1]);
      const patch = Object.fromEntries(fields.filter(key => Object.hasOwn(row[1], key) && valid[key] === row[1][key]).map(key => [key, valid[key]]));
      if (Object.keys(patch).length) editions.set(row[0], patch);
    }
  } catch { /* A bad edition record never blocks reading. */ }
  return { defaults, editions };
}

export function effectiveReaderAudio(settings: ReaderAudioSettings, edition?: string): ReaderAudioPreferences {
  return { ...settings.defaults, ...(edition ? settings.editions.get(edition) : undefined) };
}

export function changeReaderAudio(settings: ReaderAudioSettings, patch: Partial<ReaderAudioPreferences>, edition?: string): ReaderAudioSettings {
  if (!validEdition(edition)) return { ...settings, defaults: normalize({ ...settings.defaults, ...patch }) };
  const selected = normalize({ ...effectiveReaderAudio(settings, edition), ...patch });
  const override = Object.fromEntries(fields.filter(key => selected[key] !== settings.defaults[key]).map(key => [key, selected[key]]));
  const editions = new Map(settings.editions);
  if (Object.keys(override).length) {
    editions.delete(edition);
    editions.set(edition, override);
    if (editions.size > MAX_EDITIONS) editions.delete(editions.keys().next().value!);
  } else editions.delete(edition);
  return { ...settings, editions };
}

export function resetReaderEditionAudio(settings: ReaderAudioSettings, edition: string): ReaderAudioSettings {
  const editions = new Map(settings.editions);
  editions.delete(edition);
  return { ...settings, editions };
}

export function persistReaderAudio(storage: WriteStorage, settings: ReaderAudioSettings, edition?: string) {
  if (validEdition(edition)) {
    const encoded = JSON.stringify([...settings.editions]);
    if (encoded.length > MAX_STORAGE) throw Error('reader-audio-settings-limit');
    storage.setItem(EDITION_KEY, encoded);
  } else storage.setItem(READER_AUDIO_KEY, JSON.stringify(settings.defaults));
}

/** Never let a browser choose an implicit (possibly remote) voice. */
export function deviceReaderVoices<T extends Pick<SpeechSynthesisVoice, 'localService' | 'voiceURI' | 'name' | 'lang'>>(voices: readonly T[]): T[] {
  const seen = new Set<string>();
  return voices.filter(voice => {
    if (voice.localService !== true || !voice.voiceURI || voice.voiceURI.length > 320 || !voice.name || seen.has(voice.voiceURI)) return false;
    seen.add(voice.voiceURI);
    return true;
  });
}

export function readerVoiceLanguage(language: unknown): string {
  if (typeof language !== 'string' || language.length > 48 || !/^[a-z]{2,3}([_-][\da-z]{2,8})*$/i.test(language)) return '';
  try { return Intl.getCanonicalLocales(language.replaceAll('_', '-'))[0] ?? ''; } catch { return ''; }
}

export function selectReaderVoice<T extends Pick<SpeechSynthesisVoice, 'localService' | 'voiceURI' | 'name' | 'lang' | 'default'>>(
  voices: readonly T[], savedVoice: string, documentLanguage?: string, systemLanguage?: string,
): T | undefined {
  const local = deviceReaderVoices(voices);
  const match = (language: unknown) => {
    const canonical = readerVoiceLanguage(language);
    const primary = canonical.split('-')[0];
    if (!primary) return undefined;
    const matching = local.filter(voice => readerVoiceLanguage(voice.lang).split('-')[0] === primary);
    const exact = matching.filter(voice => readerVoiceLanguage(voice.lang) === canonical);
    return exact.find(voice => voice.default) ?? exact[0] ?? matching.find(voice => voice.default) ?? matching[0];
  };
  return local.find(voice => savedVoice && voice.voiceURI === savedVoice) ?? match(documentLanguage) ??
    local.find(voice => voice.default) ?? match(systemLanguage) ?? local[0];
}

export function splitReaderSpeech(text: string) {
  let remainder = text.trim().slice(0, 24_000);
  const parts: string[] = [];
  while (remainder.length > 440) {
    const space = remainder.slice(0, 441).search(/\s\S*$/u);
    let at = space >= 100 ? space : 440;
    // Avoid splitting a supplementary-plane character across utterances.
    if (/[\uD800-\uDBFF]/.test(remainder[at - 1])) at--;
    parts.push(remainder.slice(0, at));
    remainder = remainder.slice(at).trimStart();
  }
  if (remainder) parts.push(remainder);
  return parts;
}
