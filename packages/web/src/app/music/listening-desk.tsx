import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import type { EclipseTrack } from '@/lib/music/eclipse';
import type { QueueEntry } from '@/lib/music/queue';
import { nativeMotionLevel, pcmMotionLevel, type NativeMotionSample } from '@/lib/music/player-visuals';
import { visualInk } from '@/lib/music/visual-ink';
import { LISTEN_COLUMNS, listenSpectrum } from '@/lib/music/listen-signal';
import { BrushDisc } from '@/components/tsugi-icons';
import { TransportGlyph } from './transport-glyph';
import { MusicArtwork } from './music-artwork';
import { AutoMixControl, type AutoMixState } from './automix-control';
import { CatalogueByline, QueueTrackContext, catalogueNavigationActions, type CatalogueOpener } from './queue-track-menu';
import './listen.css';

type Signal = 'idle'|'paused'|'waiting'|'unavailable'|'reduced'|'spectrum'|'level';
type Reading = { signal: Signal; value: number|null };
type DeskProps = {
  track: EclipseTrack|null; sourceName:string; identity:string; sourceId?:string; catalogueOpener?:CatalogueOpener;
  active:boolean; motion:boolean; paused:boolean; loading:boolean; error:string;
  analyser?:AnalyserNode|null; meter?:React.RefObject<NativeMotionSample|null>;
  unavailable:boolean; visualColors?:readonly string[]; queue:QueueEntry<EclipseTrack>[]; index:number;
  automix?:AutoMixState; recommendations?:React.ReactNode;
  onToggle():void; onExpand():void; onBrowse():void; onLibrary():void; onQueue(index:number):void;
};

function ListeningSignal({track,active,motion,paused,loading,error,analyser,meter,unavailable,identity,visualColors}:DeskProps){
  const canvas=React.useRef<HTMLCanvasElement>(null);
  const hasTrack=!!track;
  const idle:Signal=!hasTrack?'idle':error?'unavailable':loading?'waiting':paused?'paused':!motion?'reduced':unavailable?'unavailable':'waiting';
  const [reading,setReading]=React.useState<Reading>({signal:idle,value:null});
  React.useEffect(()=>{
    const node=canvas.current,ctx=node?.getContext('2d');
    if(!node||!ctx)return;
    const history=Array<number>(LISTEN_COLUMNS).fill(0);
    const bins=analyser?new Uint8Array(analyser.frequencyBinCount):null;
    const pcm=analyser?new Uint8Array(analyser.fftSize):null;
    let lastAt=-1,frame=0,lastPaint=-Infinity,lastReading=-Infinity;
    const paletteInk=visualColors?.length ? visualInk(ctx,node.width,visualColors) : undefined;
    function draw(values:readonly number[],accentColumn=-1){
      if(!node||!ctx)return;
      const style=getComputedStyle(node),ink=style.color;
      const accent=style.getPropertyValue('--tsugi-accent').trim()||ink;
      const rows=12,cell=node.width/LISTEN_COLUMNS,step=node.height/rows;
      ctx.clearRect(0,0,node.width,node.height);
      for(let x=0;x<LISTEN_COLUMNS;x++){
        const count=Math.round(Math.sqrt(Math.max(0,Math.min(1,values[x]??0)))*rows);
        for(let y=0;y<rows;y++){
          ctx.fillStyle=y<count?(paletteInk??(x===accentColumn?accent:ink)):ink;
          ctx.globalAlpha=y<count?(x===accentColumn ? .98 : .78):.085;
          ctx.fillRect(x*cell+2,node.height-(y+1)*step+2,cell-4,step-4);
        }
      }
      ctx.globalAlpha=1;
    }
    const publish=(next:Reading)=>setReading(old=>old.signal===next.signal&&old.value===next.value?old:next);
    draw(history);publish({signal:idle,value:null});
    function tick(now:number){
      if(document.hidden)return;
      if(now-lastPaint>=100){
        let next:Reading={signal:idle,value:null};
        let values:readonly number[]=history,highlight=-1;
        if(analyser&&bins&&pcm&&analyser.context.state==='running'){
          analyser.getByteFrequencyData(bins);analyser.getByteTimeDomainData(pcm);
          const spectrum=listenSpectrum(bins,analyser.context.sampleRate,pcmMotionLevel(pcm));
          values=spectrum.bands;
          highlight=values.some(value=>value>0)?values.indexOf(Math.max(...values)):-1;
          next={signal:'spectrum',value:spectrum.peakHz};
        }else{
          const sample=meter?.current;
          // Meter events are stamped at delivery, which can be newer than
          // the browser's frame timestamp even before this callback runs.
          const sampleReadAt=performance.now();
          const valid=!!sample&&Number.isFinite(sample.level)&&Number.isFinite(sample.at)&&sampleReadAt>=sample.at&&sampleReadAt-sample.at<650;
          if(valid&&sample){
            const level=nativeMotionLevel(sample,sampleReadAt);
            if(sample.at!==lastAt){history.copyWithin(0,1);history[history.length-1]=level;lastAt=sample.at;}
            highlight=LISTEN_COLUMNS-1;
            next={signal:'level',value:Math.round(level*100)};
          }else history.fill(0);
        }
        draw(values,highlight);
        if(now-lastReading>=250){publish(next);lastReading=now;}
        lastPaint=now;
      }
      frame=requestAnimationFrame(tick);
    }
    if(active&&motion&&hasTrack&&!paused&&!loading&&!error&&!unavailable)frame=requestAnimationFrame(tick);
    return()=>cancelAnimationFrame(frame);
  },[identity,active,motion,paused,loading,error,analyser,meter,unavailable,idle,hasTrack,visualColors]);
  const label=reading.signal==='spectrum'?t`Dominant frequency`:reading.signal==='level'?t`Relative audio level`:t`Audio signal`;
  const status=reading.signal==='spectrum'?t`Measured spectrum`:reading.signal==='level'?t`Measured level history · no frequency data`:
    reading.signal==='paused'?t`Playback paused`:reading.signal==='reduced'?t`Reduced motion enabled`:reading.signal==='unavailable'?(error?t`Playback error`:t`Audio analysis unavailable · playback continues`):
      reading.signal==='idle'?t`Choose a track to begin`:t`Waiting for audio data`;
  return <section className="oto-listen-signal" aria-label={t`Listening signal`} data-signal={reading.signal}>
    <div className="oto-listen-signal-head"><div><p>{label}</p><div className="oto-listen-reading">
      <strong data-ui="listen-signal-value">{reading.value===null?'—':reading.value}</strong>
      {reading.signal==='spectrum'?<span><Trans>Hz</Trans></span>:reading.signal==='level'?<span>%</span>:null}
    </div></div><p className="oto-listen-status" role="status">{status}</p></div>
    <canvas ref={canvas} width={960} height={264} className="oto-listen-matrix" data-ui="listen-signal-matrix" aria-hidden="true"/>
    {(reading.signal==='spectrum'||reading.signal==='level')&&<div className="oto-listen-axis" aria-hidden="true">{reading.signal==='spectrum'?<><span><Trans>Bass</Trans></span><span><Trans>Midrange</Trans></span><span><Trans>Treble</Trans></span></>:
      <><span><Trans>Earlier</Trans></span><span><Trans>Now</Trans></span></>}</div>}
  </section>;
}

/** Same playback session and queue as the compact player; no new graph. */
export function ListeningDesk(p:DeskProps){
  const upcoming=p.queue.slice(Math.max(0,p.index+1));
  return <section className="oto-listen-workspace" data-ui="music-listen" aria-label={t`Listen`}>
    <div className="oto-listen-main">
      <ListeningSignal key={p.identity} {...p}/>
      <section className="oto-listen-record" aria-label={t`Current recording`}>
        {p.track?<>
          <div className="oto-listen-cover">{p.track.artworkURL?<MusicArtwork source={p.track.artworkURL} target={320} responsive className="oto-listen-art"/>:<BrushDisc aria-hidden/>}</div>
          <div className="oto-listen-record-copy"><p className="oto-listen-caption"><Trans>Now listening</Trans></p>
            <h2>{p.track.title}</h2><p><CatalogueByline track={p.track} kind="artist" open={p.catalogueOpener?.(p.sourceId)}/>{p.track.artist&&p.track.album?' · ':''}<CatalogueByline track={p.track} kind="album" open={p.catalogueOpener?.(p.sourceId)}/></p>{p.sourceName&&<p className="oto-listen-source">{p.sourceName}</p>}</div>
          {p.error&&<p role="alert">{p.error}</p>}
          <div className="oto-listen-record-actions">
            <button type="button" className="oto-listen-play" disabled={p.loading} onClick={p.onToggle}
              aria-label={p.paused?t`Resume listening`:t`Pause listening`}><TransportGlyph action="toggle" paused={p.paused}/>{p.paused?<Trans>Play</Trans>:<Trans>Pause</Trans>}</button>
            <button type="button" onClick={p.onExpand}><Trans>Open player</Trans></button>
          </div>
        </>:<><h2><Trans>Start a listening session</Trans></h2><p><Trans>Choose a recording from Discover or your library.</Trans></p>
          <div className="oto-listen-record-actions"><button type="button" onClick={p.onBrowse}><Trans>Discover music</Trans></button>
          <button type="button" onClick={p.onLibrary}><Trans>Open library</Trans></button></div></>}
      </section>
    </div>
    <section className="oto-listen-upnext" aria-label={t`Listening queue`}>
      <header><h2><Trans>Up next</Trans></h2><span data-count-badge="heading">{upcoming.length}</span></header>
      {p.automix&&<div className="oto-listen-automix"><AutoMixControl state={p.automix}/></div>}
      {upcoming.length?<div className="oto-listen-queue">{upcoming.slice(0,5).map((track,i)=>
        <QueueTrackContext key={i} title={track.title} navigation={(()=>{const open=p.catalogueOpener?.(track.queueSourceId);return open?catalogueNavigationActions(track,open):[];})()}><button type="button" disabled={p.loading} className="oto-listen-queue-row" onClick={()=>p.onQueue(Math.max(0,p.index+1)+i)}>
          <div className="oto-listen-thumb">{track.artworkURL?<MusicArtwork source={track.artworkURL} target={128} className="oto-listen-art"/>:<BrushDisc aria-hidden/>}</div>
          <span><strong>{track.title}</strong><small>{track.artist}</small></span><TransportGlyph action="toggle" paused/>
        </button></QueueTrackContext>)}</div>:<p className="oto-listen-empty">{p.automix?<Trans>Your queue is empty. Add tracks or enable Automix to keep listening.</Trans>:<Trans>Your queue is empty. Add tracks to keep listening.</Trans>}</p>}
    </section>
    {p.recommendations}
  </section>;
}
