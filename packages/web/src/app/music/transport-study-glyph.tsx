import type { TransportAction } from './transport-glyph';

/** The approved prototype SVG geometry, deliberately separate from Classic's
 * brush glyphs. All directions stay physical in RTL. */
export function TransportStudyGlyph({ action, paused }: { action: TransportAction; paused: boolean }) {
  return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false"
    className="tsugi-transport-study-glyph" data-prototype-glyph={action === 'toggle' ? (paused ? 'play' : 'pause') : action}>
    {action === 'toggle' && (paused
      ? <path d="m8 4 12 8-12 8z" fill="currentColor" />
      : <path d="M6 4h4v16H6zm8 0h4v16h-4z" fill="currentColor" />)}
    {action === 'previous' && <>
      <path d="M7 5v14" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M18 5 8 12l10 7z" fill="currentColor" />
    </>}
    {action === 'next' && <>
      <path d="M17 5v14" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path d="m6 5 10 7-10 7z" fill="currentColor" />
    </>}
    {action === 'shuffle' && <path
      d="M3 7h3c4 0 5 10 10 10h4m-3-3 3 3-3 3M3 17h3c4 0 5-10 10-10h4m-3-3 3 3-3 3"
      stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />}
    {action === 'repeat' && <path d="m16 3 4 4-4 4m4-4H8a4 4 0 0 0-4 4m4 10-4-4 4-4m-4 4h12a4 4 0 0 0 4-4"
      stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />}
  </svg>;
}
