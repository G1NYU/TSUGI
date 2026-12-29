import { chapterGroups, type ReadingChapter } from './reader-utils';
import { MAX_DOWNLOAD_SELECTION, MAX_READER_DOWNLOADS } from './reader-downloads-state';

export type MangaDownloadChapter = ReadingChapter & { isDownloaded?: boolean };
export const mangaDownloadLocked = (chapter: MangaDownloadChapter) => /^🔒\s*/u.test(chapter.name);
export type MangaDownloadPreset = { kind: 'next'; count: 10 | 25 | 50 | 100 } | { kind: 'unread' } | { kind: 'range'; from: number; to: number };
export type MangaDownloadReview = { chapters: MangaDownloadChapter[]; ambiguous: number; unavailable: number; remaining: number; unknownOrder: boolean };

export function mangaDownloadReview(chapters: MangaDownloadChapter[], preset: MangaDownloadPreset, queueIds: readonly number[], queueLength: number): MangaDownloadReview {
  const queued = new Set(queueIds);
  const groups = chapterGroups(chapters);
  const numeric = (chapter: MangaDownloadChapter) => typeof chapter.chapterNumber === 'number' && Number.isFinite(chapter.chapterNumber) && chapter.chapterNumber >= 0;
  const result: MangaDownloadReview = { chapters: [], ambiguous: 0, unavailable: 0, remaining: Math.max(0, MAX_READER_DOWNLOADS - queueLength), unknownOrder: false };
  // The range uses source chapter numbers only. Never infer numbers from titles.
  if (preset.kind === 'range' && (!Number.isFinite(preset.from) || !Number.isFinite(preset.to) || preset.from < 0 || preset.from > preset.to)) return result;
  if (preset.kind === 'next' && !chapters.every(numeric)) return { ...result, unknownOrder: true };
  for (const group of groups) {
    if (preset.kind === 'range' ? !numeric(group[0]) || group[0].chapterNumber! < preset.from || group[0].chapterNumber! > preset.to : group.some(chapter => chapter.isRead)) continue;
    if (group.some(chapter => chapter.isDownloaded || queued.has(chapter.id)) || group.every(mangaDownloadLocked)) {
      result.unavailable++;
      continue;
    }
    // Alternate versions stay individually selectable, not silently guessed.
    if (group.length !== 1) { result.ambiguous++; continue; }
    result.chapters.push(group[0]);
    if (preset.kind === 'next' && result.chapters.length >= preset.count) break;
  }
  if (preset.kind === 'range') result.chapters.sort((a,b) => a.chapterNumber! - b.chapterNumber!);
  return result;
}

export function mangaReviewCanDownload(review: MangaDownloadReview) {
  return review.chapters.length > 0 && review.chapters.length <= MAX_DOWNLOAD_SELECTION && review.chapters.length <= review.remaining;
}
