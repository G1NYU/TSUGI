import type { ReactNode } from 'react';
import { Trans } from '@lingui/react/macro';
import { musicTime } from '@/lib/music/player-visuals';
import type { MusicPlayerProps } from './player';
import './tape-deck.css';

// VFD transport drawing adapted from SynthKit (Cory Williams, MIT).
// See packages/web/public/licenses/synthkit.txt. The reels use actual playback state, not the demo clock.
const TAU = Math.PI * 2;
function point(cx:number, radius:number, angle:number) {
  return `${cx + Math.cos(angle) * radius} ${51 + Math.sin(angle) * radius}`;
}
function Reel({ center }: { center:number }) {
  return <g className="oto-tape-reel" style={{transformOrigin:`${center}px 51px`}}>
    {Array.from({ length:8 }, (_, segment) => {
      const start = segment * TAU / 8 + .08;
      const end = (segment + 1) * TAU / 8 - .08;
      return <path key={segment} opacity={segment % 4 === 0 ? 1 : .28}
        d={`M ${point(center,32,start)} A32 32 0 0 1 ${point(center,32,end)} L ${point(center,20,end)} A20 20 0 0 0 ${point(center,20,start)} Z`} />;
    })}
    <circle cx={center} cy="51" r="7" />
  </g>;
}

export function TapeDeck({ p, artwork, metadata, source, timeline, transport, tools, volume, status }: {
  p: Pick<MusicPlayerProps,'position'|'duration'|'paused'|'loading'|'error'|'visible'>;
  artwork:ReactNode; metadata:ReactNode; source:ReactNode; timeline:ReactNode;
  transport:ReactNode; tools:ReactNode; volume:ReactNode; status:ReactNode;
}) {
  const hasDuration = Number.isFinite(p.duration) && p.duration > 0;
  const position = Number.isFinite(p.position) ? Math.max(0, p.position) : 0;
  const percent = hasDuration ? Math.min(100, 100 * position / p.duration) : 0;
  const active = !p.paused && !p.loading && !p.error && p.visible !== false;
  return <section className="oto-tape" data-ui="tape-deck" data-playing={active}>
    <div className="oto-tape-deck">
      <div className="oto-tape-name"><span><Trans>Tape Deck</Trans></span><span><Trans>TSUGI / MUSIC</Trans></span></div>
      <div className="oto-tape-glass">
        <div className="oto-tape-display-head"><span className="oto-tape-lamp">{p.error ? <Trans>Unavailable</Trans> : p.loading ? <Trans>Loading</Trans> : active ? <Trans>Playing</Trans> : <Trans>Paused</Trans>}</span><span aria-hidden="true">VFD</span></div>
        <svg className="oto-tape-cassette" data-ui="tape-reels" viewBox="0 0 240 118" aria-hidden="true">
          <rect x="2" y="3" width="236" height="112" rx="8" className="oto-tape-outline" />
          <path d="M92 101h56l11 12H81z M76 91h88 M56 91Q46 91 46 81 M184 91Q194 91 194 81" className="oto-tape-outline"/>
          <path d="M106 42h28v18h-28z" className="oto-tape-outline"/>
          <Reel center={73} /><Reel center={167} />
        </svg>
        <div className="oto-tape-readout">
          <div className="oto-tape-counter"><span><Trans>Elapsed</Trans></span><strong>{musicTime(position)}</strong><small>{hasDuration ? musicTime(p.duration) : '—'}</small></div>
          {hasDuration && <div className="oto-tape-progress" data-ui="tape-progress" aria-hidden="true">
            <svg viewBox="0 0 72 72"><circle cx="36" cy="36" r="31"/><circle cx="36" cy="36" r="31" pathLength="100" strokeDasharray="100" style={{strokeDashoffset:100-percent}}/></svg>
            <span>{Math.floor(percent)}%</span>
          </div>}
        </div>
      </div>
      <div className="oto-tape-seek">{timeline}</div>
      <div className="oto-tape-keybank">{transport}{volume}</div>
      <div className="oto-tape-actions">{tools}</div>
      {status}
    </div>
    <aside className="oto-tape-sleeve">
      {artwork}{metadata}{source}
    </aside>
  </section>;
}
