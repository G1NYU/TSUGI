import type { ReactNode, Ref } from 'react';
import { t } from '@lingui/core/macro';
import { SynthKit } from './synthkit/synthkit';
import { Case } from './synthkit/case';
import { Print } from './synthkit/print';
import { Lamp } from './synthkit/lamp';
import { Ribbon } from './synthkit/ribbon';
import { SlideSwitch } from './synthkit/slide-switch';
import { Button } from './synthkit/button';
import { Pad } from './synthkit/pad';
import { Grille } from './synthkit/grille';
import { Screw } from './synthkit/screw';
import { TransportStudyGlyph } from './transport-study-glyph';
import { TapeMonitorGlass } from './tape-monitor-glass';
import { Trans } from '@lingui/react/macro';
import { musicTime } from '@/lib/music/player-visuals';
import type { MusicPlayerProps } from './player';
import './synthkit/synthkit.css';
import './synthkit/case.css';
import './synthkit/print.css';
import './synthkit/lamp.css';
import './synthkit/ribbon.css';
import './synthkit/slide-switch.css';
import './synthkit/button.css';
import './synthkit/pad.css';
import './synthkit/grille.css';
import './synthkit/screw.css';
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


export function TapeDeck({ p, artwork, metadata, source, volume, status, queueOpen, queueRef, lyricRef, onQueue, onLyrics }: {
  p: MusicPlayerProps;
  artwork:ReactNode; metadata:ReactNode; source:ReactNode; volume:ReactNode; status:ReactNode;
  queueOpen:boolean; queueRef:Ref<HTMLButtonElement>; lyricRef:Ref<HTMLButtonElement>;
  onQueue():void; onLyrics():void;
}) {
  const hasDuration = Number.isFinite(p.duration) && p.duration > 0;
  const rawTime = Number.isFinite(p.position) ? Math.max(0, p.position) : 0;
  const position = hasDuration ? Math.min(rawTime, p.duration) : rawTime;
  const percent = hasDuration ? 100 * position / p.duration : 0;
  const elapsed = musicTime(position), total = musicTime(p.duration);
  const active = !p.paused && !p.loading && !p.error && p.visible !== false;
  const state = p.error ? t`Unavailable` : p.loading ? t`Loading` : active ? t`Playing` : t`Paused`;
  const modes = {off:t`Off`,all:t`All`,one:t`One`};
  return <section className="oto-tape" data-ui="tape-deck" data-playing={active}>
    <SynthKit className="tsugi-tape-console sk-kit" silent sun="top-left">
      <Case className="oto-tape-case" finish="brushed" color="graphite" bed="none">
        <div className="oto-tape-layout">
          <div className="oto-tape-mast">
            <Print text={t`TSUGI / MUSIC`} ink="cream" span="4x0.5" />
            <Lamp on={active || p.loading || !!p.error} tone={p.error ? 'alert' : 'active'} label={state} span="2x0.5" />
          </div>
          <div className="oto-tape-cassette-well">
            <div className="oto-tape-cartridge">
              <div className="oto-tape-cartridge-label">
                {artwork}<div className="oto-tape-track">{metadata}</div>
              </div>
              <svg className="oto-tape-cassette" data-ui="tape-reels" viewBox="0 0 240 103" aria-hidden="true">
                <rect x="36" y="12" width="168" height="77" rx="33" className="oto-tape-window" />
                <path d="M92 90h56l11 12H81z M76 86h88 M106 42h28v18h-28z" className="oto-tape-outline" />
                <path d="M110 46h20v10h-20z" fill="#55555d"/>
                <Reel center={73} /><Reel center={167} />
              </svg>
              <Screw drive="cross" className="oto-tape-fastener" style={{insetInlineStart:6}} />
              <Screw drive="cross" className="oto-tape-fastener" style={{insetInlineEnd:6}} />
            </div>
          </div>
          <TapeMonitorGlass artworkURL={p.track?.artworkURL}>
            <div className="oto-tape-readout">
              <div className="oto-tape-counter"><span><Trans>Elapsed</Trans></span><strong>{elapsed}</strong><small>{hasDuration ? total : '—'}</small></div>
              {hasDuration && <div className="oto-tape-progress" data-ui="tape-progress" aria-hidden="true">
                <svg viewBox="0 0 72 72"><circle cx="36" cy="36" r="31"/><circle cx="36" cy="36" r="31" pathLength="100" strokeDasharray="100" style={{strokeDashoffset:100-percent}}/></svg>
                <span>{Math.floor(percent)}%</span>
              </div>}
            </div>
            <div className="oto-tape-source">{source}</div>
            {status}
          </TapeMonitorGlass>
          <div className="oto-tape-ribbon">
            <Ribbon flush span="5x0.5" value={hasDuration ? position : 0} max={hasDuration ? p.duration : 1}
              disabled={!hasDuration || p.loading} aria-label={t`Seek position`}
              aria-valuetext={hasDuration ? t`${elapsed} of ${total}` : undefined} onValueChange={p.onSeek} />
          </div>
          <div className="oto-tape-controls">
            <div className="oto-tape-transport">
              <Button color="putty" aria-label={t`Previous track`} data-transport-action="previous" onClick={p.onPrevious}><TransportStudyGlyph action="previous" paused={p.paused} style="inkline" /></Button>
              <Button color="tangerine" aria-label={p.paused ? t`Play` : t`Pause`} data-transport-action="toggle"
                disabled={p.loading} onClick={p.onToggle}><TransportStudyGlyph action="toggle" paused={p.paused} style="inkline" /></Button>
              <Button color="putty" aria-label={t`Next track`} data-transport-action="next" onClick={()=>p.onNext()}><TransportStudyGlyph action="next" paused={p.paused} style="inkline" /></Button>
            </div>
            <div className="oto-tape-pads">
              <Pad legend={t`Shuffle`} aria-label={t`Shuffle`} aria-pressed={p.shuffle} lit={p.shuffle} indicator="ring" onClick={()=>p.onShuffle(!p.shuffle)} />
              <Pad legend={t`Save`} aria-label={t`Favorite`} aria-pressed={p.isFavorite} lit={p.isFavorite} disabled={!p.canFavorite} indicator="ring" onClick={p.onFavorite} />
              <Pad legend={t`Lyrics`} controlRef={lyricRef} indicator="ring" onClick={onLyrics} />
              <Pad legend={t`Queue`} controlRef={queueRef} aria-expanded={queueOpen} lit={queueOpen} indicator="ring" onClick={onQueue} />
            </div>
          </div>
          <div className="oto-tape-output">
            <div className="oto-tape-repeat"><span><Trans>Repeat</Trans></span>
              <SlideSwitch color="graphite" cap="tangerine" options={Object.values(modes)} value={modes[p.repeat]}
                aria-label={t`Repeat`} onValueChange={value=>p.onRepeat(value === modes.all ? 'all' : value === modes.one ? 'one' : 'off')} />
            </div>
            <div className="oto-tape-output-level">{volume}</div>
            <Grille pattern="louvres" color="carbon" span="2x1" screws />
          </div>
        </div>
      </Case>
    </SynthKit>
  </section>;
}
