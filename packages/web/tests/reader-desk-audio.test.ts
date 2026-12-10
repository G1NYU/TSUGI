import { describe, expect, it } from 'vitest';
import {
  READER_AUDIO_KEY, READER_TONES, changeReaderAudio, deviceReaderVoices, effectiveReaderAudio,
  persistReaderAudio, readReaderAudio, readerVoiceLanguage, resetReaderEditionAudio,
  selectReaderVoice, splitReaderSpeech,
} from '../src/app/read/reader-desk-audio-model';

const edition = 'a'.repeat(64);
const other = 'b'.repeat(64);
const voice = (voiceURI: string, lang: string, props?: { localService?: boolean; default?: boolean }) =>
  ({ voiceURI, lang, name: voiceURI, localService: true, default: false, ...props });

function storage() {
  const map = new Map<string, string>();
  return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => map.set(key, value), map };
}

describe('Reader narration settings', () => {
  it('retains existing voice/rate/pitch preferences and validates ranges', () => {
    const saved = storage();
    saved.setItem(READER_AUDIO_KEY, JSON.stringify({ voice: 'selected', rate: 1.4, pitch: .9 }));
    expect(readReaderAudio(saved).defaults).toEqual({ voice: 'selected', rate: 1.4, pitch: .9 });
    saved.setItem(READER_AUDIO_KEY, JSON.stringify({ voice: 'x'.repeat(350), rate: 99, pitch: 'wrong' }));
    expect(readReaderAudio(saved).defaults).toEqual({ voice: 'x'.repeat(320), rate: 2, pitch: 1 });
  });

  it('remembers only changed settings for an exact title and inherits future global choices', () => {
    const saved = storage();
    let settings = changeReaderAudio(readReaderAudio(saved), { voice: 'current' }, edition);
    persistReaderAudio(saved, settings, edition);
    settings = changeReaderAudio(readReaderAudio(saved), { ...READER_TONES.deep, voice: 'global' });
    persistReaderAudio(saved, settings);
    settings = readReaderAudio(saved);
    expect(effectiveReaderAudio(settings, edition)).toEqual({ voice: 'current', rate: 1, pitch: .8 });
    expect(effectiveReaderAudio(settings, other)).toEqual({ voice: 'global', rate: 1, pitch: .8 });
    settings = resetReaderEditionAudio(settings, edition);
    persistReaderAudio(saved, settings, edition);
    expect(effectiveReaderAudio(readReaderAudio(saved), edition)).toEqual({ voice: 'global', rate: 1, pitch: .8 });
  });

  it('bounds local preferences and never preserves malformed edition overrides', () => {
    const saved = storage();
    let settings = changeReaderAudio(readReaderAudio(saved), { voice: 'local' }, edition);
    persistReaderAudio(saved, settings, edition);
    const key = [...saved.map.keys()].find(key => key !== READER_AUDIO_KEY)!;
    saved.setItem(key, JSON.stringify([[edition, { voice: null, rate: 100, pitch: 1.2 }], [other, { pitch: -1 }], ['not-an-edition', { voice: 'local' }]]));
    settings = readReaderAudio(saved);
    expect([...settings.editions]).toEqual([[edition, { pitch: 1.2 }]]);
    expect(effectiveReaderAudio(settings, edition)).toEqual({ voice: '', rate: 1, pitch: 1.2 });
  });

  it('selects only explicit device voices, excludes duplicates and honors exact then primary document language', () => {
    const remote = voice('remote', 'fr-FR', { default: true, localService: false });
    const system = voice('system', 'en-GB', { default: true });
    const french = voice('france', 'fr-FR');
    const canada = voice('canada', 'fr-CA');
    const available = [remote, system, french, french, canada];
    expect(deviceReaderVoices(available)).toEqual([system, french, canada]);
    expect(selectReaderVoice(available, 'remote', 'fr_CA')).toBe(canada);
    expect(selectReaderVoice(available, '', 'fr-BE')).toBe(french);
    expect(selectReaderVoice(available, 'system', 'fr-FR')).toBe(system);
    expect(selectReaderVoice([remote], 'remote', 'fr-FR')).toBeUndefined();
    expect(selectReaderVoice(available, 'no-longer-installed')).toBe(system);
    expect(readerVoiceLanguage('x<script>')).toBe('');
  });

  it('chunks long speech without dividing a supplementary character', () => {
    const text = 'x'.repeat(439) + '𠮷' + 'x'.repeat(70);
    const parts = splitReaderSpeech(text);
    expect(parts[0]).toHaveLength(439);
    expect(parts[1].startsWith('𠮷')).toBe(true);
    expect(parts.join('')).toBe(text);
  });
});
