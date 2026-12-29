import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { BrushDownload } from '@/components/tsugi-icons';
import { MAX_DOWNLOAD_SELECTION } from './reader-downloads-state';
import { mangaReviewCanDownload, type MangaDownloadPreset, type MangaDownloadReview } from './manga-download-presets';

type Choice = '' | '10' | '25' | '50' | '100' | 'unread' | 'range';

export function MangaDownloadTools({ disabled, prepare, download }: {
  disabled: boolean;
  prepare: (preset: MangaDownloadPreset) => Promise<MangaDownloadReview | null>;
  download: (review: MangaDownloadReview, preset: MangaDownloadPreset) => Promise<boolean>;
}) {
  const [choice, setChoice] = React.useState<Choice>('');
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const [review, setReview] = React.useState<MangaDownloadReview | null>(null);
  const [working, setWorking] = React.useState(false);
  const [needsReview, setNeedsReview] = React.useState(false);
  const choiceRef = React.useRef<HTMLSelectElement>(null);
  const rangeValid = from.trim() !== '' && to.trim() !== '' && Number.isFinite(Number(from)) && Number.isFinite(Number(to)) && Number(from) >= 0 && Number(from) <= Number(to);
  function presetForChoice(): MangaDownloadPreset | null {
    if (choice === 'range') return rangeValid ? { kind: 'range', from: Number(from), to: Number(to) } : null;
    if (choice === 'unread') return { kind: 'unread' };
    if (choice) return { kind: 'next', count: Number(choice) as 10 | 25 | 50 | 100 };
    return null;
  }
  async function reviewChoice() {
    const preset = presetForChoice();
    if (!preset || disabled || working) return;
    setWorking(true); setReview(null); setNeedsReview(false);
    try { const result = await prepare(preset); setReview(result); setNeedsReview(!result); }
    finally { setWorking(false); }
  }
  async function confirm() {
    const preset = presetForChoice();
    if (!review || !preset || !mangaReviewCanDownload(review) || disabled || working) return;
    setWorking(true);
    try {
      if (await download(review, preset)) { setChoice(''); setReview(null); }
      else { setReview(null); setNeedsReview(true); }
    } finally { setWorking(false); requestAnimationFrame(() => choiceRef.current?.focus()); }
  }
  function changeChoice(value: Choice) { setChoice(value); setReview(null); setNeedsReview(false); }
  function updateRange(setter: (value: string) => void, value: string) { setter(value); setReview(null); setNeedsReview(false); }
  const count = review?.chapters.length ?? 0;
  return <div className="manga-download-presets" data-ui="manga-download-presets">
    <div className="manga-download-preset-fields">
      <select ref={choiceRef} className="tsugi-read-input" aria-label={t({ id: 'Download chapters', message: 'Download chapters' })} value={choice} disabled={disabled || working} onChange={event => changeChoice(event.target.value as Choice)}>
        <option value=""><Trans id="Download chapters…">Download chapters…</Trans></option>
        <option value="10"><Trans id="Next 10 unread">Next 10 unread</Trans></option>
        <option value="25"><Trans id="Next 25 unread">Next 25 unread</Trans></option>
        <option value="50"><Trans id="Next 50 unread">Next 50 unread</Trans></option>
        <option value="100"><Trans id="Next 100 unread">Next 100 unread</Trans></option>
        <option value="unread"><Trans id="All unread">All unread</Trans></option>
        <option value="range"><Trans id="Chapter range">Chapter range</Trans></option>
      </select>
      {choice === 'range' && <div className="manga-download-range">
        <input type="number" min="0" step="any" className="tsugi-read-input" aria-label={t({ id: 'First chapter number', message: 'First chapter number' })} placeholder={t({ id: 'From', message: 'From' })} value={from} disabled={disabled || working} onChange={event => updateRange(setFrom,event.target.value)}/>
        <input type="number" min="0" step="any" className="tsugi-read-input" aria-label={t({ id: 'Last chapter number', message: 'Last chapter number' })} placeholder={t({ id: 'To', message: 'To' })} value={to} disabled={disabled || working} onChange={event => updateRange(setTo,event.target.value)}/>
      </div>}
      {choice && <button className="tsugi-read-action" type="button" disabled={disabled || working || (choice === 'range' && !rangeValid)} onClick={() => void reviewChoice()}><Trans id="Review chapters">Review chapters</Trans></button>}
    </div>
    {working && <p role="status" className="manga-download-review-note"><Trans id="Checking chapters and download queue…">Checking chapters and download queue…</Trans></p>}
    {needsReview && <p role="status" className="manga-download-review-note"><Trans id="Review chapters again before another download request.">Review chapters again before another download request.</Trans></p>}
    {review && <section className="manga-download-review" aria-label={t({ id: 'Chapter download review', message: 'Chapter download review' })}>
      <h4><Trans id="Chapters ready to download">Chapters ready to download</Trans> · {count}</h4>
      {review.unknownOrder && <p><Trans id="Chapter order is unknown. Use All unread or select chapters individually.">Chapter order is unknown. Use All unread or select chapters individually.</Trans></p>}
      {!review.unknownOrder && !count && <p><Trans id="No eligible chapters in this selection.">No eligible chapters in this selection.</Trans></p>}
      {!!review.unavailable && <p><Trans id="Downloaded, queued or locked chapters skipped">Downloaded, queued or locked chapters skipped</Trans> · {review.unavailable}</p>}
      {!!review.ambiguous && <p><Trans id="Chapters with alternate versions skipped; choose a version in the chapter list.">Chapters with alternate versions skipped; choose a version in the chapter list.</Trans> · {review.ambiguous}</p>}
      {count > MAX_DOWNLOAD_SELECTION && <p><Trans id="A batch can contain at most 100 chapters. Choose Next 100 unread or a smaller chapter range.">A batch can contain at most 100 chapters. Choose Next 100 unread or a smaller chapter range.</Trans></p>}
      {count > review.remaining && <p><Trans id="Download queue slots remaining">Download queue slots remaining</Trans> · {review.remaining}. <Trans id="Choose a smaller selection or wait for the queue to finish.">Choose a smaller selection or wait for the queue to finish.</Trans></p>}
      {!!count && count <= MAX_DOWNLOAD_SELECTION && <ul className="manga-download-review-list" tabIndex={0} aria-label={t({ id: 'Exact chapters to download', message: 'Exact chapters to download' })}>{review.chapters.map(chapter => <li key={chapter.id}><span>{chapter.name}</span>{chapter.scanlator && <small>{chapter.scanlator}</small>}</li>)}</ul>}
      <div className="manga-download-preset-fields">
        <button type="button" className="tsugi-read-action tsugi-series-primary" disabled={disabled || working || !mangaReviewCanDownload(review)} onClick={() => void confirm()}><BrushDownload aria-hidden/><Trans id="Download reviewed chapters">Download reviewed chapters</Trans> ({count})</button>
        <button type="button" className="tsugi-read-action" disabled={working} onClick={() => { changeChoice(''); choiceRef.current?.focus(); }}><Trans id="Cancel">Cancel</Trans></button>
      </div>
    </section>}
  </div>;
}
