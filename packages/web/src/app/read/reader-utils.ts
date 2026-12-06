import { DEFAULT_READER_SHORTCUTS, originalReaderKey, type ReaderShortcutKey, type ReaderShortcuts } from './reader-shortcuts';

export type ReaderMode = 'scroll' | 'single' | 'spread';

export type ReadingChapter = {
  id: number;
  name: string;
  chapterNumber?: number;
  sourceOrder?: number;
  scanlator?: string | null;
  isRead: boolean;
  isBookmarked?: boolean;
  lastPageRead: number;
  pageCount: number;
};

export function chapterGroups(chapters: ReadingChapter[]) {
  // Same chapter number can have multiple translations. Keep each version
  // independently selectable rather than deleting records or their progress.
  const groups = new Map<string, ReadingChapter[]>();
  for (const chapter of chapters) {
    const number = chapter.chapterNumber;
    const key = typeof number === 'number' && Number.isFinite(number) && number >= 0
      ? 'number:' + number + (number === 0 ? ':' + chapter.name.trim().toLowerCase() : '') : 'name:' + chapter.name.trim().toLowerCase();
    const group = groups.get(key);
    if (group) group.push(chapter);
    else groups.set(key, [chapter]);
  }
  const result = [...groups.values()];
  // Numeric chapter lists can be returned newest-first by a source.
  if (result.every((group) => typeof group[0].chapterNumber === 'number' && group[0].chapterNumber! >= 0))
    result.sort((a, b) => a[0].chapterNumber! - b[0].chapterNumber!);
  return result;
}

export function neighboringChapter(chapters: ReadingChapter[], current: ReadingChapter, delta: number) {
  const groups = chapterGroups(chapters);
  const position = groups.findIndex((group) => group.some((chapter) => chapter.id === current.id));
  const group = position >= 0 ? groups[position + delta] : undefined;
  return group?.find((chapter) => current.scanlator && chapter.scanlator === current.scanlator) || group?.[0];
}

/** Resume the exact recorded edition before consulting other progress.
 * A completed chapter advances chronologically, preferring its scanlator.
 * History-entry navigation uses its exact entry separately. */
export function readerResumeChapter<T extends ReadingChapter>(chapters: T[], lastChapterId?: number): T | undefined {
  const saved = chapters.find(chapter => chapter.id === lastChapterId);
  if (saved) {
    if (!saved.isRead) return saved;
    const next = neighboringChapter(chapters, saved, 1);
    return chapters.find(chapter => chapter.id === next?.id) ?? saved;
  }
  const groups = chapterGroups(chapters);
  const started = chapters.find(chapter => !chapter.isRead && chapter.lastPageRead > 0);
  const firstUnread = groups.find(group => group.some(chapter => !chapter.isRead))?.find(chapter => !chapter.isRead);
  const fallbackId = started?.id ?? firstUnread?.id ?? groups[0]?.[0].id;
  return chapters.find(chapter => chapter.id === fallbackId);
}

export function readerWindow(index: number, count: number, mode: ReaderMode): number[] {
  const candidates = mode === 'spread' ? [index, index + 1, index + 2, index + 3, index - 1, index - 2]
    : [index, index + 1, index + 2, index - 1, index - 2];
  return [...new Set(candidates.filter((page) => page >= 0 && page < count))];
}

export function cleanSynopsis(text: string): string {
  return text.replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/^\s*[-*_]{3,}\s*$/gm, '')
    .replace(/\n{3,}/g, '\n\n').trim();
}

export function nextPageIndex(index: number, count: number, mode: ReaderMode, delta: number): number {
  const step = mode === 'spread' ? 2 : 1;
  return Math.min(Math.max(0, count - 1), Math.max(0, index + step * delta));
}

/** The final spread is a boundary even when its first page is count - 2. */
export function readerPageBoundary(index:number,count:number,mode:ReaderMode,delta:-1|1):boolean {
  if(count<1)return false;
  return delta<0 ? index<=0 : index+(mode==='spread'?1:0)>=count-1;
}

/** Completion trusts the existing resume offset but not unvisited later pages. */
export function initialReaderCoverage(start:number,count:number):Set<number> {
  const end=Number.isFinite(start)?Math.max(0,Math.min(Math.floor(start),count)):0;
  return new Set(Array.from({length:end},(_,page)=>page));
}

export function visibleReadingPage(rects: { index: number; top: number; bottom: number }[], line: number): number | undefined {
  // Select the page crossing a stable reading line; in a gap choose nearest.
  let closest: number | undefined;
  let distance = Infinity;
  for (const rect of rects) {
    const d = line < rect.top ? rect.top - line : line > rect.bottom ? line - rect.bottom : 0;
    if (d < distance) { closest = rect.index; distance = d; }
    if (distance === 0) break;
  }
  return closest;
}

/** Reader commands deliberately separate chronological chapters from RTL pages. */
export type ReaderKeyCommand =
  | { kind: 'chapter' | 'page' | 'scroll' | 'viewport' | 'zoom'; delta: -1 | 1 }
  | { kind: 'first' | 'last' | 'focus' | 'settings' | 'chapters' | 'reset-zoom' };
export function readerKeyCommand(event: ReaderShortcutKey, mode: ReaderMode, rtl: boolean, bindings:ReaderShortcuts=DEFAULT_READER_SHORTCUTS): ReaderKeyCommand | null {
  const original = originalReaderKey(event,bindings);
  if(!original)return null;
  const key = original.key.toLowerCase();
  const shift = original.shiftKey;
  if (shift && (key === 'arrowleft' || key === 'arrowright')) {
    return event.repeat ? null : { kind: 'chapter', delta: key === 'arrowright' ? 1 : -1 };
  }
  if (key === ' ' && mode === 'scroll') return { kind: 'scroll', delta: shift ? -1 : 1 };
  // Shift is used to type + on many keyboard layouts.
  if (shift && key !== '+') return null;
  if (key === 'arrowleft' || key === 'arrowright') return { kind: 'page', delta: key === (rtl && mode !== 'scroll' ? 'arrowleft' : 'arrowright') ? 1 : -1 };
  if (mode === 'scroll' && (key === 'arrowup' || key === 'arrowdown')) return { kind: 'scroll', delta: key === 'arrowdown' ? 1 : -1 };
  if (key === 'pageup' || key === 'pagedown') return { kind: mode === 'scroll' ? 'viewport' : 'page', delta: key === 'pagedown' ? 1 : -1 };
  if (key === 'home') return { kind: 'first' };
  if (key === 'end') return { kind: 'last' };
  if (key === '+' || key === '=') return { kind: 'zoom', delta: 1 };
  if (key === '-' || key === '−') return { kind: 'zoom', delta: -1 };
  if (event.repeat) return null;
  if (key === '0') return { kind: 'reset-zoom' };
  if (key === 'f') return { kind: 'focus' };
  if (key === 's') return { kind: 'settings' };
  if (key === 'c') return { kind: 'chapters' };
  return null;
}
