export type NovelReaderPreferences = {
  fontSize: number;
  lineWidth: number;
  lineHeight: number;
  paragraphGap: number;
  font: 'app' | 'serif';
  paper: 'app' | 'dark' | 'paper' | 'light';
  align: 'start' | 'justify';
  chapterKeys: boolean;
};

export const NOVEL_READER_PREFS_KEY = 'tsugi-lnreader-appearance-v1';
export const NOVEL_READER_DEFAULTS: Readonly<NovelReaderPreferences> = {
  fontSize: 19, lineWidth: 68, lineHeight: 1.7, paragraphGap: 1.1,
  font: 'app', paper: 'app', align:'start', chapterKeys: true,
};

const bounded = (value: unknown, min: number, max: number, fallback: number, step = 1) =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.max(min, Math.min(max, Math.round(value / step) / (1 / step)))
    : fallback;

export function normalizeNovelReaderPreferences(input: unknown): NovelReaderPreferences {
  const value: Partial<NovelReaderPreferences> = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const defaults = NOVEL_READER_DEFAULTS;
  return {
    fontSize: bounded(value.fontSize, 14, 34, defaults.fontSize),
    lineWidth: bounded(value.lineWidth, 36, 90, defaults.lineWidth),
    lineHeight: bounded(value.lineHeight, 1.2, 2.2, defaults.lineHeight, 0.1),
    paragraphGap: bounded(value.paragraphGap, 0.5, 1.8, defaults.paragraphGap, 0.1),
    font: value.font === 'serif' ? 'serif' : defaults.font,
    paper: value.paper === 'dark' || value.paper === 'paper' || value.paper === 'light' ? value.paper : defaults.paper,
    align: value.align === 'justify' ? 'justify' : defaults.align,
    chapterKeys: typeof value.chapterKeys === 'boolean' ? value.chapterKeys : defaults.chapterKeys,
  };
}

export function readNovelReaderPreferences(storage: Pick<Storage, 'getItem'>): NovelReaderPreferences {
  try {
    const saved = storage.getItem(NOVEL_READER_PREFS_KEY);
    if (saved !== null) return normalizeNovelReaderPreferences(JSON.parse(saved));
    // Keep the three original in-chapter sliders for existing profiles.
    const read = (key: string) => {
      const value = storage.getItem(key);
      return value?.trim() ? Number(value) : undefined;
    };
    return normalizeNovelReaderPreferences({
      fontSize: read('tsugi-lnreader-font-v1'),
      lineWidth: read('tsugi-lnreader-measure-v1'),
      lineHeight: read('tsugi-lnreader-spacing-v1'),
    });
  } catch {
    return { ...NOVEL_READER_DEFAULTS };
  }
}

export function writeNovelReaderPreferences(storage: Pick<Storage, 'setItem'>, value: NovelReaderPreferences) {
  try { storage.setItem(NOVEL_READER_PREFS_KEY, JSON.stringify(value)); }
  catch { /* The current session can still use the chosen settings. */ }
}
