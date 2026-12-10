export type PocketVoice = 'eve' | 'michael';
export const pocketVoice = (id: string): PocketVoice | undefined =>
  id === 'pocket:eve' ? 'eve' : id === 'pocket:michael' ? 'michael' : undefined;

// Voice names are proper names and intentionally do not translate.
export const POCKET_VOICE_NAMES = { eve: 'Eve', michael: 'Michael' } as const;

