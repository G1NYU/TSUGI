import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import type { MihonImport } from '@/lib/backup/mihon';
import { readRequest, supportsNativeReaderRegistry } from '@/lib/hosts/shell/reading';
import { runRestoreSection } from '@/lib/backup/restore-session';
import { restoreSessionFeedback } from './restore-session-feedback';

type ImportRow = { title: string; sourceId: string; state: 'new' | 'merge' | 'local-files-required' | 'cached-title-not-in-library' | 'unresolved-source'; chapters: number; history: number; trackers: number; trackerConflicts: number; partialSkipped: number; trackerSkipped?: number; chapterSkipped?: number };
type Review = { reviewId: string; rows: ImportRow[]; categories: string[]; includesTrackers: boolean; includesPartialPages: boolean; nativeMetadataOnly?: true; atomic?: true; requestedTrackers?: boolean; requestedPartialPages?: boolean; importableTitles?: number; skippedTitles?: number; skippedChapters?: number; trackerSkipped?: number };
type Result = { status: 'imported' | 'rolled-back' | 'cancelled'; checkpointId?: string; rows?: ImportRow[] } & Partial<Review>;
const count=(value:unknown):value is number=>Number.isSafeInteger(value)&&typeof value==='number'&&value>=0;
function nativeImportReview(value:Partial<Review>,expectedId?:string): boolean {
  return value.nativeMetadataOnly===true&&value.atomic===true&&value.includesTrackers===false&&value.includesPartialPages===false&&
    typeof value.requestedTrackers==='boolean'&&typeof value.requestedPartialPages==='boolean'&&
    typeof value.reviewId==='string'&&/^[a-f\d]{32}$/.test(value.reviewId)&&(!expectedId||value.reviewId===expectedId)&&
    Array.isArray(value.rows)&&Array.isArray(value.categories)&&count(value.importableTitles)&&count(value.skippedTitles)&&count(value.skippedChapters)&&count(value.trackerSkipped)&&
    value.importableTitles+value.skippedTitles===value.rows.length&&value.rows.every(row=>
      ['new','merge','local-files-required','unresolved-source'].includes(row.state)&&row.trackers===0&&row.trackerConflicts===0&&count(row.trackerSkipped)&&count(row.chapterSkipped)&&count(row.partialSkipped));
}

export function MihonReconstruction({ parsed, includePages, busy, onBusy }: { parsed: MihonImport; includePages: boolean; busy: boolean; onBusy(value: boolean): void }) {
  const nativeRegistry=supportsNativeReaderRegistry();
  const [includeTrackers, setIncludeTrackers] = React.useState(false);
  const [review, setReview] = React.useState<Review | null>(null);
  const [result, setResult] = React.useState<Result | null>(null);
  const [error, setError] = React.useState('');
  const latest = React.useRef<string | null>(null);
  const revision = React.useRef(0);
  React.useEffect(() => {
    revision.current++;
    const previous = latest.current; latest.current = null;
    setReview(null); setResult(null); setError('');
    if (previous) void readRequest({ kind: 'cancel-mihon-import', reviewId: previous }).catch(() => undefined);
  }, [parsed, includePages, includeTrackers]);
  React.useEffect(() => () => {
    revision.current++;
    if (latest.current) void readRequest({ kind: 'cancel-mihon-import', reviewId: latest.current }).catch(() => undefined);
  }, []);
  function closed() {
    if (document.querySelector('.tsugi-chapter-reader')) throw Error('open-reader');
  }
  async function prepare() {
    const version = revision.current;
    onBusy(true); setError(''); setResult(null); setReview(null);
    try {
      closed();
      const next = await runRestoreSection('manga', undefined, undefined, () => readRequest<Review>({ kind: 'review-mihon-import', input: { ...parsed.reconstruction, includePartialPages: nativeRegistry?false:includePages, includeTrackers: nativeRegistry?false:includeTrackers } }));
      if (!/^[a-f\d]{32}$/.test(next.reviewId) || !Array.isArray(next.rows) || next.rows.length !== parsed.reconstruction.manga.length || (nativeRegistry||next.nativeMetadataOnly) && !nativeImportReview(next)) throw Error('invalid-review');
      if (version !== revision.current) { await readRequest({ kind: 'cancel-mihon-import', reviewId: next.reviewId }); return; }
      latest.current = next.reviewId; setReview(next);
    } catch (reason) {
      setError(restoreSessionFeedback(reason) ?? t`The complete import could not be reviewed. Close the current chapter, finish downloads and pause library updates, then try again. Nothing was imported.`);
    } finally { onBusy(false); }
  }
  async function apply() {
    if (!review || review.nativeMetadataOnly && review.importableTitles===0) return;
    onBusy(true); setError('');
    try {
      closed();
      const next = await runRestoreSection('manga', undefined, undefined, () => readRequest<Result>({ kind: 'apply-mihon-import', reviewId: review.reviewId }));
      if (!['imported', 'rolled-back', 'cancelled'].includes(next.status) || review.nativeMetadataOnly&&next.status==='imported'&&(!nativeImportReview(next,review.reviewId)||next.rows?.length!==review.rows.length)) throw Error('invalid-result');
      latest.current = null; setResult(next); setReview(null);
      if (next.status === 'imported') window.dispatchEvent(new Event('tsugi-reader-imported'));
    } catch (reason) {
      latest.current = null; setReview(null);
      setError(restoreSessionFeedback(reason) ?? (review.nativeMetadataOnly ? t`The native import was not confirmed. Check your library before retrying. Your original backup is unchanged.` : t`The import was not confirmed. Review the library again before retrying. If the Reader cannot start, restart Tsugi to finish native recovery.`));
    } finally { onBusy(false); }
  }
  async function cancel() {
    if (!review) return;
    const reviewId = review.reviewId; latest.current = null; setReview(null);
    await readRequest({ kind: 'cancel-mihon-import', reviewId }).catch(() => undefined);
    setResult({ status: 'cancelled' });
  }
  function report() {
    const rows = result?.rows ?? review?.rows;
    if (!rows) return;
    const body = JSON.stringify({ format: 'tsugi-mihon-complete-import-report', version: 1, result: result?.status ?? 'review',
      counts: parsed.report, rows, sourceNames: parsed.sources, identityExclusions: parsed.reconstructionSkipped,
      ...((result??review)?.nativeMetadataOnly ? {nativeMetadataOnly:true,atomic:true,importableTitles:(result??review)?.importableTitles,skippedTitles:(result??review)?.skippedTitles,skippedChapters:(result??review)?.skippedChapters,trackerSkipped:(result??review)?.trackerSkipped,includesPartialPages:false}:{}),
      trackerReferences: parsed.reconstruction.manga.flatMap(row => row.trackers.map(tracker => ({ title: row.title, sourceId: row.sourceId, ...tracker }))),
    }, null, 2);
    const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'tsugi-mihon-complete-import-report.json';
    document.body.appendChild(anchor); anchor.click(); anchor.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const rows = review?.rows ?? result?.rows;
  const nativePreview=(review??result)?.nativeMetadataOnly===true;
  const summary=review??result;
  return <section className="space-y-3" aria-label={t`Complete Mihon library import`}>
    <h4><Trans>Complete library import</Trans></h4>
    <p>{nativeRegistry ? <Trans>Import reviewed metadata only for exact admitted sources. Existing library and reading data are retained; unmatched sources, local files, partial page offsets and tracker references are not imported.</Trans> : <Trans>Reconstruct missing remote titles and chapters directly from this backup, including reading history. No source search or installation is needed for the import. Add each trusted extension separately to resume online reading. Existing progress and categories are preserved.</Trans>}</p>
    {nativeRegistry && parsed.report.trackingRecords>0 && <p className="text-sm text-[--tsugi-muted]"><Trans>Tracker references are listed in the import report only; no tracker account or mapping is written.</Trans></p>}
    {!nativeRegistry && parsed.report.trackingRecords > 0 && <label className="flex items-start gap-2"><input type="checkbox" checked={includeTrackers} disabled={busy} onChange={event => setIncludeTrackers(event.target.checked)} /><span><Trans>Import MyAnimeList and AniList title references</Trans><small className="block"><Trans>This saves public title mappings locally. It does not connect accounts or update trackers. Existing different mappings and ambiguous references are kept unchanged and reported.</Trans></small></span></label>}
    {parsed.reconstructionSkipped.length > 0 && <div role="status"><p><Trans>Some identifiers contain private credentials or an unsupported address format. These items are excluded from reconstruction. Exact existing-title merges remain available.</Trans></p><ul>{parsed.reconstructionSkipped.map((row, index) => { const { chaptersSkipped } = row; return <li key={index}>{row.title} — {row.titleSkipped ? t`Title excluded` : t`${chaptersSkipped} chapters excluded`}</li>; })}</ul></div>}
    {!review && <button type="button" className="tsugi-read-action" disabled={busy} onClick={() => void prepare()}><Trans>Review complete library import</Trans></button>}
    {rows && <>
      {nativePreview && summary && <dl className="grid grid-cols-2 gap-2 text-sm" aria-label={t`Reviewed native import totals`}><dt><Trans>Eligible titles</Trans></dt><dd>{summary.importableTitles}</dd><dt><Trans>Skipped titles</Trans></dt><dd>{summary.skippedTitles}</dd><dt><Trans>Skipped chapters</Trans></dt><dd>{summary.skippedChapters}</dd><dt><Trans>Tracker references skipped</Trans></dt><dd>{summary.trackerSkipped}</dd></dl>}
      <div className="max-h-64 overflow-auto" aria-label={t`Mihon title import review`}>{rows.map((row, index) => { const { chapters, history, trackers, trackerConflicts, partialSkipped, chapterSkipped, trackerSkipped } = row; return <div key={index} className="tsugi-read-row">
        <span className="min-w-0 break-words">{row.title}<small className="block">{row.sourceId}</small></span>
        <span className="min-w-0 text-sm">{row.state === 'new' ? t`New title` : row.state === 'merge' ? t`Merge existing title` : row.state === 'local-files-required' ? t`Skipped: local media required` : row.state==='unresolved-source' ? t`Skipped: matching source not admitted` : t`Skipped: add the cached title to your library first`}<small className="block"><Trans>{chapters} new chapters · {history} history entries · {trackers} tracker references</Trans></small>{row.trackerConflicts > 0 && <small className="block"><Trans>{trackerConflicts} tracker conflicts left unchanged</Trans></small>}{row.partialSkipped > 0 && <small className="block"><Trans>{partialSkipped} partial positions left unchanged</Trans></small>}{nativePreview&&!!row.chapterSkipped&&<small className="block"><Trans>{chapterSkipped} chapters skipped</Trans></small>}{nativePreview&&!!row.trackerSkipped&&<small className="block"><Trans>{trackerSkipped} tracker references skipped</Trans></small>}</span>
      </div>; })}</div>
      <button type="button" className="tsugi-read-action" onClick={report}><Trans>Download complete import report</Trans></button>
    </>}
    {review && <><p>{review.nativeMetadataOnly ? review.importableTitles===0 ? <Trans>No titles match admitted sources. Add or review the matching sources before trying this backup again. Nothing is imported.</Trans> : <Trans>Windows asks for confirmation before importing the reviewed metadata in a single transaction. Existing reading data is retained. The original backup is unchanged.</Trans> : <Trans>Applying creates a private recovery copy, imports only the reviewed metadata, restarts the Reader and verifies the result. A failed verification restores the previous data. A Windows confirmation appears before changes.</Trans>}</p><button type="button" className="tsugi-read-action" disabled={busy||review.nativeMetadataOnly&&review.importableTitles===0} onClick={() => void apply()}><Trans>Apply complete library import</Trans></button><button type="button" className="tsugi-read-action" disabled={busy} onClick={() => void cancel()}><Trans>Cancel import review</Trans></button></>}
    {result?.status === 'imported' && <p role="status">{result.nativeMetadataOnly ? <Trans>The reviewed library metadata was imported in one transaction. Skipped items are listed in the report.</Trans> : <Trans>The reviewed library import was verified after restart. Review skipped items in the report.</Trans>}</p>}
    {result?.status === 'rolled-back' && <p role="alert"><Trans>The import could not be verified. The previous Reader metadata was restored. Review the backup again before retrying.</Trans></p>}
    {result?.status === 'cancelled' && <p role="status"><Trans>The import was cancelled. Nothing was imported.</Trans></p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
