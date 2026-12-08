import React from 'react';
import { t } from '@lingui/core/macro';
import type { PlayerPalette } from '@/lib/music/player-theme';
import { musicTime, parseSeekColor, seekColorInk, type SeekTheme } from '@/lib/music/player-visuals';
import './seek-themes.css';

type Props = {
  position: number;
  duration: number;
  paused: boolean;
  palette: PlayerPalette;
  theme: SeekTheme;
  color?: string;
  reactive?: boolean;
} & ({ preview?: false; onSeek(seconds: number): void } | { preview: true; onSeek?: never });
const trace = (segments: number, fn: (x: number) => number, start = 0, end = 1) =>
  Array.from({length:segments+1},(_,i)=>{
    const x=start+i/segments*(end-start);
    return (i?'L':'M')+(x*1000).toFixed(2)+','+fn(x).toFixed(2);
  }).join(' ');
const ribbon = (amp: (x: number) => number) =>
  trace(150,x=>23-amp(x))+' '+trace(150,x=>23+amp(x),1,0).replace('M','L')+' Z';
const envelope=(x:number)=>5+7*Math.pow(Math.sin(x*5.2*Math.PI+.4),2)+5*Math.pow(Math.sin(x*12*Math.PI+.7),2);
const wave=ribbon(x=>envelope(x)*(.56+.44*Math.pow(Math.sin(x*24*Math.PI),2)));
const phantom=ribbon(x=>4+10*Math.pow(Math.sin(x*2.6*Math.PI+.3),2));
const phantomLine=trace(160,x=>23+Math.sin(x*8*Math.PI+.1)*envelope(x)*.24);

function SeekShape({theme,width,active,veil}:{theme:SeekTheme;width:number;active:boolean;veil:string}){
  if(theme==='pixel'){
    const count=Math.max(14,Math.floor(width/11)), span=1000/count;
    return Array.from({length:count},(_,i)=>Array.from({length:1+Math.round(3*Math.abs(Math.sin(i*.27)*Math.cos(i*.12+.5)))},(_,j)=>
      <rect key={i+':'+j} x={i*span} y={35-j*7} width={span*.69} height={5} rx={.8} fill="currentColor"/>));
  }
  if(theme==='dots'){
    const count=Math.max(15,Math.floor(width/9)),r=active?2.45:2.05;
    return Array.from({length:count},(_,i)=><ellipse key={i} cx={(i+.5)*1000/count} cy={23} rx={r*1000/width} ry={r} fill="currentColor" />);
  }
  if(theme==='wave')return <path d={wave} fill="currentColor" opacity={active ? .92 : .6}/>;
  if(theme==='phantom')return <>
    <path d={phantom} fill={'url(#'+veil+')'} opacity={active?1:.27}/>
    <path d={phantomLine} stroke="currentColor" strokeWidth={1.45} vectorEffect="non-scaling-stroke" fill="none"/>
  </>;
  return <path d="M0 23 H1000" stroke="currentColor" strokeWidth={2} vectorEffect="non-scaling-stroke"/>;
}
const MemoShape=React.memo(SeekShape);

/** One continuous native range on every built-in layout. Themes are paint
 * only; the playhead, focus, keyboard, and seek request never use the sampler. */
export function DotSeeker({position,duration,paused,palette,onSeek,theme,color,reactive=false,preview=false}:Props){
  const available=Number.isFinite(duration)&&duration>0;
  const max=available?duration:1;
  const value=available&&Number.isFinite(position)?Math.min(max,Math.max(0,position)):0;
  const progress=value/max;
  const custom = parseSeekColor(color);
  const accent = custom ?? palette.accent;
  const surfaceTheme = theme === 'ferric' || theme === 'glass' || theme === 'splice';
  const elapsed = musicTime(value);
  const total = musicTime(duration);
  const handleWidth = `max(39px, calc(${elapsed.length}ch + 9px))`;
  const id=React.useId(), svg=React.useRef<SVGSVGElement>(null);
  const [width,setWidth]=React.useState(700);
  React.useLayoutEffect(()=>{
    if(theme!=='pixel'&&theme!=='dots')return;
    const node=svg.current;
    if(!node)return;
    const sync=(next:number)=>{if(next>0)setWidth(Math.max(60,Math.min(4096,Math.round(next))));};
    sync(node.getBoundingClientRect().width);
    const observer=new ResizeObserver(([entry])=>sync(entry.contentRect.width));
    observer.observe(node);
    return ()=>observer.disconnect();
  },[theme]);
  return <div className="tsugi-theme-seeker" data-seek-motion={reactive?'on':'off'} data-seek-style={theme}
      data-seek-preview={preview || undefined} aria-hidden={preview || undefined}
      data-seek-color={custom ? 'custom' : undefined} data-playing={!paused&&available?'true':'false'} style={{'--seek-progress':progress*100+'%','--seek-accent':accent,'--seek-focus':palette.accent,'--seek-label-ink':custom ? seekColorInk(custom) : undefined,'--seek-handle-width':handleWidth,'--seek-muted':palette.muted,'--seek-ink':palette.foreground,'--seek-base':palette.surface} as React.CSSProperties}>
    <div className="tsugi-theme-seek-ink" aria-hidden="true">
      {surfaceTheme ? <>
        <div className="tsugi-seek-material-rail" />
        <div className="tsugi-seek-material-fill" />
        {available && <span className="tsugi-seek-material-head">
          {theme === 'splice' && elapsed}
        </span>}
      </> : <>
        <svg ref={svg} viewBox="0 0 1000 46" preserveAspectRatio="none" focusable="false">
          <defs>
            <clipPath id={id+'-played'}><rect width={progress*1000} height="46"/></clipPath>
            {theme==='phantom' && <>
              <linearGradient id={id+'-veil'} className="tsugi-seek-phantom-played" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop stopColor={accent} stopOpacity=".04"/><stop offset=".48" stopColor={accent} stopOpacity=".61"/><stop offset="1" stopColor={accent} stopOpacity=".05"/>
              </linearGradient>
              <linearGradient id={id+'-veil-base'} className="tsugi-seek-phantom-base" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop stopColor={palette.accent} stopOpacity=".04"/><stop offset=".48" stopColor={palette.accent} stopOpacity=".61"/><stop offset="1" stopColor={palette.accent} stopOpacity=".05"/>
              </linearGradient>
            </>}
          </defs>
          <g className="tsugi-theme-seek-base"><MemoShape theme={theme} width={width} active={false} veil={id+'-veil-base'}/></g>
          <g clipPath={'url(#'+id+'-played)'}><g className="tsugi-theme-seek-played"><MemoShape theme={theme} width={width} active veil={id+'-veil'}/></g></g>
        </svg>
        {available&&<i className="tsugi-theme-seek-thumb"/>}
      </>}
    </div>
    {!preview && <input type="range" min={0} max={max} step={0.1} value={value}
      disabled={!available} onChange={event=>onSeek?.(Number(event.target.value))}
      aria-label={t`Seek position`}
      aria-valuetext={available ? t`${elapsed} of ${total}` : undefined} />}
  </div>;
}
