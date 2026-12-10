export type PocketVoice = 'eve' | 'michael';
export const pocketVoice = (id: string): PocketVoice | undefined =>
  id === 'pocket:eve' ? 'eve' : id === 'pocket:michael' ? 'michael' : undefined;

// eslint-disable-next-line lingui/no-unlocalized-strings -- Pocket voice names are proper names.
export const POCKET_VOICE_NAMES = { eve: 'Eve', michael: 'Michael' } as const;

