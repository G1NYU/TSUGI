export type PocketVoice = 'eve' | 'michael';
export const pocketVoice = (id: string): PocketVoice | undefined =>
  id === 'pocket:eve' ? 'eve' : id === 'pocket:michael' ? 'michael' : undefined;

