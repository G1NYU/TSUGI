import type { TransportAction } from './transport-glyph';

/** The approved prototype SVG geometry, deliberately separate from Classic's
 * brush glyphs. All directions stay physical in RTL. */
/* eslint-disable lingui/no-unlocalized-strings -- SVG path geometry, not user-facing text. */
const modernFaces = {
  shuffle: 'M4 6h2c5 0 6 12 11 12h3m-3-3 3 3-3 3M4 18h2c5 0 6-12 11-12h3m-3-3 3 3-3 3',
  previous: 'M4 5h2.25v14H4zm14 0v14L7 12z',
  next: 'M20 5h-2.25v14H20zM6 5v14l11-7z',
  play: 'M8 4.7a.8.8 0 0 0-1.2.7v13.2a.8.8 0 0 0 1.2.7l11-6.6a.8.8 0 0 0 0-1.4z',
  pause: 'M6 4.5h4v15H6zm8 0h4v15h-4z',
  repeat: 'm16 3 4 4-4 4m4-4H8a4 4 0 0 0-4 4m4 10-4-4 4-4m-4 4h12a4 4 0 0 0 4-4',
};
const prismFaces = {
  previous: 'M12 6.7v10.6a1.15 1.15 0 0 1-1.8 1l-7.5-5.3a1.18 1.18 0 0 1 0-2l7.5-5.3a1.15 1.15 0 0 1 1.8 1zM21 6.7v10.6a1.15 1.15 0 0 1-1.8 1l-7.5-5.3a1.18 1.18 0 0 1 0-2l7.5-5.3a1.15 1.15 0 0 1 1.8 1z',
  next: 'M2.8 6.7v10.6a1.15 1.15 0 0 0 1.8 1l7.5-5.3a1.18 1.18 0 0 0 0-2L4.6 5.7a1.15 1.15 0 0 0-1.8 1zM12 6.7v10.6a1.15 1.15 0 0 0 1.8 1l7.5-5.3a1.18 1.18 0 0 0 0-2l-7.5-5.3a1.15 1.15 0 0 0-1.8 1z',
  play: 'M7.5 4.7v14.6a1.35 1.35 0 0 0 2.06 1.14l10.1-7.3a1.36 1.36 0 0 0 0-2.27L9.56 3.56A1.35 1.35 0 0 0 7.5 4.7z',
};

const inklineFaces = {
  play: 'M6.5 4.7a.85.85 0 0 1 1.28-.74l12.95 7.3a.85.85 0 0 1 0 1.48l-12.95 7.3a.85.85 0 0 1-1.28-.74z',
  previous: 'M4 5.3h1.7v13.4H4zM18.5 5.5v13L6.5 12z',
  next: 'M18.3 5.3H20v13.4h-1.7zM5.5 5.5v13l12-6.5z',
  shuffle: 'M3.3 6.7h2.85c4.4 0 5.55 10.6 10 10.6h4.4m-3.1-3.05 3.2 3.05-3.2 3.05M3.3 17.3h2.85c4.4 0 5.55-10.6 10-10.6h4.4m-3.1-3.05 3.2 3.05-3.2 3.05',
  repeat: 'M20.2 6.8H8.25A4.45 4.45 0 0 0 3.8 11.25M17.3 3.9l2.9 2.9-2.9 2.9M3.8 17.2h11.95a4.45 4.45 0 0 0 4.45-4.45M6.7 14.3l-2.9 2.9 2.9 2.9',
};
/* eslint-enable lingui/no-unlocalized-strings */
export function TransportStudyGlyph({ action, paused, style }: { action: TransportAction; paused: boolean; style?: 'modern'|'prism'|'inkline' }) {
  const symbol=action==='toggle'?(paused?'play':'pause'):action;
  if (style==='inkline') {
    return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false" className="tsugi-transport-study-glyph" data-prototype-glyph={symbol}>
      {symbol==='pause'
        ? <><rect x="7.5" y="4.65" width="2.85" height="14.7" rx=".7"/><rect x="13.65" y="4.65" width="2.85" height="14.7" rx=".7"/></>
        : <path d={inklineFaces[symbol]}/>}
    </svg>;
  }
  if (style) {
    const lens=style==='prism'&&symbol!=='shuffle'&&symbol!=='repeat';
    const outline=lens||symbol==='shuffle'||symbol==='repeat';
    return <svg viewBox="0 0 24 24" fill={outline?'none':'currentColor'} stroke={outline?'currentColor':undefined}
      strokeWidth={lens?2:1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"
      className="tsugi-transport-study-glyph" data-prototype-glyph={symbol}>
      {lens&&symbol==='pause'
        ? <><rect x="7" y="5" width="3.3" height="14" rx="1"/><rect x="14" y="5" width="3.3" height="14" rx="1"/></>
        : <path d={lens&&symbol in prismFaces?prismFaces[symbol as keyof typeof prismFaces]:modernFaces[symbol]}/>}
    </svg>;
  }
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
