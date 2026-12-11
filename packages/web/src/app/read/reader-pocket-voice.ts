/* eslint-disable lingui/no-unlocalized-strings -- Preset voice names are proper names. */
export const POCKET_VOICES = [
  { id: 'eve', name: 'Eve', language: 'en-US', extra: false },
  { id: 'jane', name: 'Jane', language: 'en-US', extra: true },
  { id: 'mary', name: 'Mary', language: 'en-US', extra: true },
  { id: 'michael', name: 'Michael', language: 'en-US', extra: false },
  { id: 'george', name: 'George', language: 'en-US', extra: true },
  { id: 'anna', name: 'Anna', language: 'en-GB', extra: true },
  { id: 'charles', name: 'Charles', language: 'en-GB', extra: true },
  { id: 'paul', name: 'Paul', language: 'en-GB', extra: true },
] as const;
/* eslint-enable lingui/no-unlocalized-strings */

export type PocketVoice = typeof POCKET_VOICES[number]['id'];
export const DEFAULT_POCKET_VOICE = 'pocket:eve';
export const pocketVoice = (id: string): PocketVoice | undefined =>
  POCKET_VOICES.find(voice => id === `pocket:${voice.id}`)?.id;
export const isExtraPocketVoice = (id: PocketVoice) =>
  POCKET_VOICES.some(voice => voice.id === id && voice.extra);
