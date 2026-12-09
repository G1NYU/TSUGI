const key = 'tsugi-novel-position-marks-v1';
const max = 500;
const digest = /^[a-f\d]{16,128}$/u;
type StorageRead = Pick<Storage, 'getItem'>;
type StorageWrite = Pick<Storage, 'getItem' | 'setItem'>;

export type NovelPositionMark = { edition: string; section: string; paragraph: number; at: number };

export function readNovelPositionMarks(storage: StorageRead = localStorage): NovelPositionMark[] {
  const serialized = storage.getItem(key);
  if (!serialized) return [];
  if (serialized.length > 200_000) throw Error('novel-position-marks');
  const raw: unknown = JSON.parse(serialized);
  if (!Array.isArray(raw) || raw.length > max || raw.some(row => !row ||
    typeof row.edition !== 'string' || !digest.test(row.edition) ||
    typeof row.section !== 'string' || !digest.test(row.section) ||
    !Number.isSafeInteger(row.paragraph) || row.paragraph < 0 ||
    !Number.isSafeInteger(row.at) || row.at < 0)) throw Error('novel-position-marks');
  return raw as NovelPositionMark[];
}

export function toggleNovelPositionMark(mark: NovelPositionMark, storage: StorageWrite = localStorage) {
  const rows = readNovelPositionMarks(storage);
  const same = (row: NovelPositionMark) => row.edition === mark.edition && row.section === mark.section;
  const next = rows.some(same) ? rows.filter(row => !same(row)) : [...rows, mark];
  if (next.length > max) throw Error('novel-position-marks');
  storage.setItem(key, JSON.stringify(next));
  return next;
}
