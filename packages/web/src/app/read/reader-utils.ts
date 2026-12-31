import { DEFAULT_READER_SHORTCUTS, originalReaderKey, type ReaderShortcutKey, type ReaderShortcuts } from './reader-shortcuts';

export type ReaderMode = 'scroll' | 'single' | 'spread';

export type ReadingChapter = {
  id: number;
  name: string;
  mangaDexChapterId?: string;
  sourceCommentId?: string;
  chapterNumber?: number;
  volumeNumber?: number;
  sourceOrder?: number;
  scanlator?: string | null;
  isRead: boolean;
  isBookmarked?: boolean;
  lastPageRead: number;
  pageCount: number;
};

export function chapterGroups<T extends ReadingChapter>(chapters: T[]) {
  // Same chapter number can have multiple translations. Keep each version
  // independently selectable rather than deleting records or their progress.
  const groups = new Map<string, T[]>();
  for (const chapter of chapters) {
    const number = chapter.chapterNumber;
    const volume = Number.isFinite(chapter.volumeNumber) && chapter.volumeNumber! >= 0 ? 'volume:' + chapter.volumeNumber + ':' : '';
    const key = volume + (typeof number === 'number' && Number.isFinite(number) && number >= 0
      ? 'number:' + number + (number === 0 ? ':' + chapter.name.trim().toLowerCase() : '') : 'name:' + chapter.name.trim().toLowerCase());
    const group = groups.get(key);
    if (group) group.push(chapter);
    else groups.set(key, [chapter]);
  }
  const result = [...groups.values()];
  // Numeric chapter lists can be returned newest-first by a source.
  const knownVolume = (group: T[]) => Number.isFinite(group[0].volumeNumber) && group[0].volumeNumber! >= 0;
  const allVolumesKnown = result.every(knownVolume);
  const uniformVolumes = allVolumesKnown || result.every(group => !knownVolume(group));
  if (uniformVolumes && result.every((group) => typeof group[0].chapterNumber === 'number' && Number.isFinite(group[0].chapterNumber) && group[0].chapterNumber! >= 0))
    result.sort((a, b) => (allVolumesKnown ? a[0].volumeNumber! - b[0].volumeNumber! : 0) || a[0].chapterNumber! - b[0].chapterNumber!);
  return result;
}

export function neighboringChapter(chapters: ReadingChapter[], current: ReadingChapter, delta: number, exactRelease = false) {
  const groups = chapterGroups(chapters);
  const position = groups.findIndex((group) => group.some((chapter) => chapter.id === current.id));
  const group = position >= 0 ? groups[position + delta] : undefined;
  if (exactRelease && group && group.length > 1) {
    const matching = group.filter(chapter => current.scanlator && chapter.scanlator === current.scanlator);
    return matching.length === 1 ? matching[0] : undefined;
  }
  return group?.find((chapter) => current.scanlator && chapter.scanlator === current.scanlator) || group?.[0];
}

/** Catch-up follows verified numeric chapter groups, never title parsing. A
 * read version satisfies that logical group; an ambiguous unread release is
 * exposed for explicit selection, not automatically opened. */
export function nextUnreadChapter<T extends ReadingChapter>(chapters: T[], lastChapterId?: number): { chapter?: T; choices: number[] } {
  const groups = chapterGroups(chapters);
  const unread = groups.filter(group => group.every(chapter => !chapter.isRead));
  if (!unread.length) return { choices: [] };
  if (unread.length === 1 && unread[0].length === 1) return { chapter: unread[0][0], choices: [unread[0][0].id] };
  // A list mixing known and unknown volumes has no unambiguous numeric order.
  const knownVolume = (chapter: T) => Number.isFinite(chapter.volumeNumber) && chapter.volumeNumber! >= 0;
  if (!(chapters.every(knownVolume) || chapters.every(chapter => !knownVolume(chapter))))
    return { choices: unread.flat().map(chapter => chapter.id) };
  if (!chapters.every(chapter => typeof chapter.chapterNumber === 'number' && Number.isFinite(chapter.chapterNumber) && chapter.chapterNumber >= 0))
    return { choices: unread.flat().map(chapter => chapter.id) };
  const group = unread[0];
  const saved = chapters.find(chapter => chapter.id === lastChapterId);
  const same = saved?.scanlator ? group.filter(chapter => chapter.scanlator === saved.scanlator) : [];
  const target = group.find(chapter => chapter.id === lastChapterId) ?? (same.length === 1 ? same[0] : group.length === 1 ? group[0] : undefined);
  return { chapter: target, choices: group.map(chapter => chapter.id) };
}

/** Only known earlier chapter numbers in the selected release family are
 * eligible. Unknown numbering, equal-number alternate versions and duplicate
 * release-family rows are deliberately left for individual selection. */
export function previousUnreadChapters<T extends ReadingChapter>(chapters: T[], anchorId: number): T[] {
  const anchor = chapters.find(chapter => chapter.id === anchorId);
  if (!anchor || typeof anchor.chapterNumber !== 'number' || !Number.isFinite(anchor.chapterNumber) || anchor.chapterNumber <= 0) return [];
  const groups = chapterGroups(chapters);
  return groups.flatMap(group => {
    const matching = group.filter(chapter => chapter.scanlator === anchor.scanlator);
    if (matching.length !== 1 || (!anchor.scanlator && group.length !== 1)) return [];
    const candidate = matching[0];
    return !candidate.isRead && typeof candidate.chapterNumber === 'number' && Number.isFinite(candidate.chapterNumber) && candidate.chapterNumber >= 0 && candidate.chapterNumber < anchor.chapterNumber!
      ? [candidate] : [];
  });
}

/** Resume the exact recorded edition before consulting other progress.
 * A completed chapter advances chronologically, preferring its scanlator.
 * History-entry navigation uses its exact entry separately. */
export function readerResumeChapter<T extends ReadingChapter>(chapters: T[], lastChapterId?: number): T | undefined {
  const saved = chapters.find(chapter => chapter.id === lastChapterId);
  if (lastChapterId !== undefined && !saved) return undefined;
  if (saved) {
    if (!saved.isRead) return saved;
    const groups = chapterGroups(chapters);
    const position = groups.findIndex(group => group.some(chapter => chapter.id === saved.id));
    const next = groups[position + 1];
    if (!next) return saved;
    const matching = next.filter(chapter => chapter.scanlator === saved.scanlator);
    return matching.length === 1 && (saved.scanlator || next.length === 1) ? matching[0] : undefined;
  }
  const started = chapters.filter(chapter => !chapter.isRead && chapter.lastPageRead > 0);
  if (started.length) return started.length === 1 ? started[0] : undefined;
  const unread = nextUnreadChapter(chapters);
  if (unread.choices.length) return unread.chapter;
  const first = chapterGroups(chapters)[0];
  return first?.length === 1 ? first[0] : undefined;
}

/** Focus the relevant release choices, without guessing an edition or a removed chapter. */
export function readerResumeChoiceGroup<T extends ReadingChapter>(chapters: T[], lastChapterId?: number): T[] | undefined {
  const groups = chapterGroups(chapters);
  if (lastChapterId !== undefined) {
    const saved = chapters.find(chapter => chapter.id === lastChapterId);
    if (!saved?.isRead) return undefined;
    return groups[groups.findIndex(group => group.some(chapter => chapter.id === lastChapterId)) + 1];
  }
  if (chapters.some(chapter => !chapter.isRead && chapter.lastPageRead > 0)) return undefined;
  const choices = nextUnreadChapter(chapters).choices;
  return choices.length ? groups.find(group => choices.every(id => group.some(chapter => chapter.id === id))) : groups[0];
}

export type ReaderColumns = 1 | 2 | 3;
export function readerViewportColumns(width: number): ReaderColumns {
  return width >= 1200 ? 3 : width >= 720 ? 2 : 1;
}
export function readerWindow(index: number, count: number, mode: ReaderMode, columns: ReaderColumns = 2): number[] {
  const candidates = mode === 'spread' && columns === 3 ? [index, index + 1, index + 2, index + 3, index - 1, index - 2, index + 4, index + 5, index - 3]
    : mode === 'spread' ? [index, index + 1, index + 2, index + 3, index - 1, index - 2]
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

/** Unlike legacy two-up, configured layouts group from the start of the
 * chapter, so seek/resume on the second or third page reopens the same spread. */
export function readerSpreadStart(index: number, coverFirst = false, columns: ReaderColumns = 2, fixed = coverFirst): number {
  if (!fixed || index === 0) return index;
  const offset = coverFirst ? 1 : 0;
  return offset + Math.floor((index - offset) / columns) * columns;
}
export function readerDisplayedPages(index: number, count: number, mode: ReaderMode, coverFirst = false, columns: ReaderColumns = 2, fixed = coverFirst): number[] {
  const start = mode === 'spread' ? readerSpreadStart(index, coverFirst, columns, fixed) : index;
  if (start < 0 || start >= count) return [];
  const visible = mode === 'spread' && !(coverFirst && start === 0) ? Math.min(columns, count - start) : 1;
  return Array.from({length:visible}, (_, offset) => start + offset);
}
export function readerGroupTurn(index: number, count: number, delta: -1 | 1, coverFirst: boolean, columns: ReaderColumns): number {
  const start = readerSpreadStart(index, coverFirst, columns, true);
  if (delta < 0) return Math.max(0, start - columns);
  return Math.min(count - 1, start + (coverFirst && start === 0 ? 1 : columns));
}
export function readerClickCommand(position: number, reversed: boolean): -1 | 1 | null {
  if (!Number.isFinite(position) || position < 0 || position > 1 || (position >= 0.3 && position <= 0.7)) return null;
  return (position > 0.7) !== reversed ? 1 : -1;
}

/** The final spread is a boundary even when its first page is count - 2. */
export function readerPageBoundary(index:number,count:number,mode:ReaderMode,delta:-1|1,coverFirst=false,columns:ReaderColumns=2,fixed=coverFirst):boolean {
  if(count<1)return false;
  if (mode === 'spread' && fixed) return delta < 0 ? readerSpreadStart(index,coverFirst,columns,true) === 0
    : (readerDisplayedPages(index,count,mode,coverFirst,columns,true).at(-1) ?? index) >= count - 1;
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
export function readerKeyCommand(event: ReaderShortcutKey, mode: ReaderMode, rtl: boolean, bindings:ReaderShortcuts=DEFAULT_READER_SHORTCUTS, verticalPages=false): ReaderKeyCommand | null {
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
  if (key === 'arrowleft' || key === 'arrowright') return { kind: 'page', delta: key === (rtl && mode !== 'scroll' && !(mode === 'single' && verticalPages) ? 'arrowleft' : 'arrowright') ? 1 : -1 };
  if ((mode === 'scroll' || (mode === 'single' && verticalPages)) && (key === 'arrowup' || key === 'arrowdown'))
    return { kind: mode === 'scroll' ? 'scroll' : 'page', delta: key === 'arrowdown' ? 1 : -1 };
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
