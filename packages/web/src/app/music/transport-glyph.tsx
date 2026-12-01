import './transport.css';

export type TransportAction = 'toggle' | 'previous' | 'next' | 'shuffle' | 'repeat';

type TransportGlyphProps = {
  action: TransportAction;
  paused?: boolean;
  repeatOne?: boolean;
  className?: string;
};

/** Music-only glyphs. The clipped tips and tapered blades belong to TSUGI's
 * brush identity; media controls keep their physical direction in RTL. */
export function TransportGlyph({ action, paused = false, repeatOne = false, className = '' }: TransportGlyphProps) {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none"
      aria-hidden="true" focusable="false" data-glyph={action}
      data-paused={action === 'toggle' ? paused : undefined}
      data-repeat-one={action === 'repeat' ? repeatOne : undefined}
      className={`tsugi-transport-glyph ${className}`}>
      {action === 'toggle' && <>
        <g className="tsugi-transport-play" fill="currentColor">
          <path d="M5.2 3.8 19.2 10.8 20.5 12 19.2 13.2 5.2 20.2 8.3 12Z" />
        </g>
        <g className="tsugi-transport-pause" fill="currentColor">
          <path d="M5.8 5 10.4 3.8 10.4 19 5.8 20.2Z M13.6 5 18.2 3.8 18.2 19 13.6 20.2Z" />
        </g>
      </>}
      {(action === 'previous' || action === 'next') && <g
        transform={action === 'previous' ? 'translate(24 0) scale(-1 1)' : undefined}
        fill="currentColor">
        <path d="M3.8 5.1 15.6 11.1 16.5 12 15.6 12.9 3.8 18.9 6.4 12Z M18 5.4 20.8 4.7 20.8 18.6 18 19.3Z" />
      </g>}
      {action === 'shuffle' && <g stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3.3 6.2h3.2l10.7 11H19M3.3 17.2h3.2l3.2-3.3m4.2-4.4 3.3-3.3H19" />
        <path d="M16.8 3.2 21.6 6.2 16.8 9.2 18 6.2Z M16.8 14.2 21.6 17.2 16.8 20.2 18 17.2Z" fill="currentColor" stroke="none" />
      </g>}
      {action === 'repeat' && <g stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 10V7.7l2.4-2.4h12.1M20 14v2.3l-2.4 2.4H5.5" />
        <path d="M16.2 2.3 21 5.3 16.2 8.3 17.4 5.3Z M7.8 15.7 3 18.7 7.8 21.7 6.6 18.7Z" fill="currentColor" stroke="none" />
        <path className="tsugi-transport-repeat-one" d="m10.5 10 1.6-1.1v6.2m-1.5 0h3" strokeWidth="1.4" />
      </g>}
      {(action === 'shuffle' || action === 'repeat') && <path className="tsugi-transport-state"
        d="M10 22.2h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />}
    </svg>
  );
}
