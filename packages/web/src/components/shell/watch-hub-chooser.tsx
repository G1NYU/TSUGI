import React from 'react';
import { t } from '@lingui/core/macro';
import { Plural, Trans } from '@lingui/react/macro';
import { FiArrowLeft, FiArrowRight, FiCheck, FiChevronDown, FiChevronRight, FiInfo, FiServer } from 'react-icons/fi';
import { TsugiBrand } from '@/components/tsugi-brand';
import { TsugiWorkspaceSettingsIcon } from '@/components/tsugi-icons';
import { RailGlyph } from '@/components/movie-icons';
import { ownDirectionalKeys } from '@/lib/input/dispatch';
import { WatchProfileAvatar } from './watch-profile-avatar';
import { TsugiReleaseShortcut } from './tsugi-release-settings';
import './watch-hub-chooser.css';
import { deskOceanStyle } from './ocean-desk';

const destinations = ['standalone', 'anime', 'aio'] as const;
const directionKeys = ['ArrowDown','ArrowUp','ArrowLeft','ArrowRight'];
export type StreamingHubChoice = (typeof destinations)[number];

export function WatchHubChooser({titleId,profile,choice,canOpenServer,busy,onChoose,onConfirm,onBack,onSettings,onHome}:{
  titleId:string;
  profile?:{profileId:number;name:string};
  choice:StreamingHubChoice;
  canOpenServer:boolean;
  busy:boolean;
  onChoose(choice:StreamingHubChoice):void;
  onConfirm(choice:StreamingHubChoice):void;
  onBack():void;
  onSettings():void;
  onHome?:()=>void;
}){
  const cards={
    standalone:{
      label:t`Movies & TV`, subtitle:t`Browse films and series without addons.`,
      kicker:t`Browse first. Add sources when you want.`,
      description:t`Explore films and TV. Use Stremio, Nuvio or individual addons for playback.`,
      tags:[t`Movies & series`,t`Stremio and Nuvio`,t`Individual addons`],
      art:'/design/watch/desk-movies.webp', icon:<RailGlyph name="tv"/>,
    },
    anime:{
      label:t`Anime Hub`, subtitle:t`Anime series and films. No account needed to browse.`,
      kicker:t`Anime catalogue`,
      description:t`Explore anime series and films. You don’t need an account or addon to browse.`,
      tags:[t`Anime series`,t`Anime films`],
      art:'/design/watch/desk-anime.webp', icon:<RailGlyph name="anime"/>,
    },
    aio:{
      label:t`AIOStreams`, subtitle:canOpenServer?t`Use your configured AIOStreams or media server.`:t`Connect a server in Watch settings first.`,
      kicker:t`Use your configured server`,
      description:t`Open the streaming workspace linked to your AIOStreams or media server. A connection is required.`,
      tags:[t`Configured server`,t`Server-managed sources`],
      art:'/design/watch/desk-aio.webp', icon:<FiServer aria-hidden/>,
    },
  };
  const selection=choice==='aio'&&!canOpenServer?'standalone':choice;
  const selected=cards[selection];
  const destinationName=selected.label, profileName=profile?.name??'';
  const previewId=React.useId(), destinationsId=React.useId(), rowId=React.useId();
  const options=React.useRef<Partial<Record<StreamingHubChoice,HTMLButtonElement|null>>>({});
  const choiceGroup=React.useRef<HTMLDivElement>(null);
  // The host normally owns directional keys for spatial navigation. Within
  // these three choices only, an arrow changes the selection as well as focus.
  React.useEffect(()=>ownDirectionalKeys(event=>!busy&&!event.shiftKey&&!event.altKey&&!event.ctrlKey&&!event.metaKey&&
    directionKeys.includes(event.key)&&event.target instanceof Node&&!!choiceGroup.current?.contains(event.target)),[busy]);
  const available=(key:StreamingHubChoice)=>key!=='aio'||canOpenServer;
  function onKeyDown(event:React.KeyboardEvent<HTMLButtonElement>, currentKey:StreamingHubChoice){
    if(busy||event.shiftKey||event.altKey||event.ctrlKey||event.metaKey||!([...directionKeys,'Home','End'].includes(event.key)))return;
    const enabled=destinations.filter(available);
    const current=enabled.indexOf(currentKey);
    if(current<0)return;
    const rtl=getComputedStyle(event.currentTarget).direction==='rtl';
    const direction=event.key==='ArrowDown'||event.key===(rtl?'ArrowLeft':'ArrowRight')?1:-1;
    const next=event.key==='Home'?enabled[0]:event.key==='End'?enabled.at(-1):enabled[(current+direction+enabled.length)%enabled.length];
    if(!next)return;
    event.preventDefault();onChoose(next);options.current[next]?.focus();
  }
  return <section className="tsugi-watch-destinations tsugi-streaming-desk tsugi-ocean-desk" data-desk-wallpaper="ocean" style={deskOceanStyle} data-ui="watch-hub-picker" aria-labelledby={titleId}>
    <header className="tsugi-streaming-mast">
      <div className="tsugi-streaming-mast-inner">
        <div className="tsugi-streaming-identity">
          {onHome?<button className="tsugi-streaming-brand" type="button" aria-label={t`Tsugi Home`} disabled={busy} onClick={onHome}><TsugiBrand/></button>:<TsugiBrand/>}
          <div className="tsugi-streaming-crumbs"><span><Trans>Watch</Trans></span><FiChevronRight aria-hidden/><span aria-current="page"><Trans>Streaming hubs</Trans></span></div>
        </div>
        <nav className="tsugi-watch-chooser-settings" aria-label={t`Watch utilities`}>
          <TsugiReleaseShortcut disabled={busy}/>
          <button type="button" disabled={busy} onClick={onSettings}><TsugiWorkspaceSettingsIcon/><Trans>Watch settings</Trans></button>
        </nav>
      </div>
    </header>
    <div className="tsugi-streaming-shell">
      <div className="tsugi-streaming-titlebar">
        <div><div className="tsugi-streaming-kicker"><Trans>Movies, series &amp; anime</Trans></div>
          <h1 id={titleId}><Trans>Streaming hubs</Trans><span className="tsugi-streaming-period" aria-hidden>.</span></h1>
          <p><Trans>Choose where to browse and which sources you want to use.</Trans></p>
        </div>
        {profile&&<button className="tsugi-streaming-profile" type="button" aria-label={t`Watch profile: ${profileName}`} disabled={busy} onClick={onBack}>
          <WatchProfileAvatar profileId={profile.profileId} name={profile.name}/>
          <span className="tsugi-streaming-profile-copy"><small><Trans>Watch profile</Trans></small><strong>{profile.name}</strong></span>
          <FiChevronDown aria-hidden/>
        </button>}
      </div>
      <div className="tsugi-streaming-panel tsugi-desk-glass">
        <div className="tsugi-streaming-stage">
          <div className="tsugi-streaming-list">
            <div className="tsugi-streaming-choice-heading"><h2 id={destinationsId}><Trans>Destinations</Trans></h2>
              <span><Plural value={destinations.length} one="# hub" other="# hubs"/></span></div>
            <div ref={choiceGroup} className="tsugi-watch-destination-grid" role="group" aria-labelledby={destinationsId}>
              {destinations.map((key,index)=>{
                const card=cards[key],selectedNow=key===selection;
                return <button key={key} type="button" ref={node=>{options.current[key]=node;}} className="tsugi-watch-destination" data-watch-destination={key}
                  aria-pressed={selectedNow} aria-labelledby={rowId+'-title-'+index} aria-describedby={rowId+'-note-'+index}
                  tabIndex={selectedNow?0:-1} disabled={busy||!available(key)}
                  onKeyDown={event=>onKeyDown(event,key)} onClick={()=>onChoose(key)} onDoubleClick={()=>onConfirm(key)}>
                  <span className="tsugi-watch-destination-icon">{card.icon}</span>
                  <span><strong id={rowId+'-title-'+index}>{card.label}</strong><small id={rowId+'-note-'+index}>{card.subtitle}</small></span>
                  <span className="tsugi-watch-destination-check" aria-hidden><FiCheck/></span>
                </button>;
              })}
            </div>
            <div className="tsugi-streaming-note"><FiInfo aria-hidden/><span><Trans>Switch hubs at any time without changing your Watch profile.</Trans></span></div>
          </div>
          <article className="tsugi-streaming-feature" data-destination={selection} aria-labelledby={previewId}>
            <div className="tsugi-streaming-art" aria-hidden>
              {destinations.map(key=><img key={key} src={cards[key].art} data-preview-art={key} data-selected={key===selection} alt="" decoding="async" draggable={false}/>)}
            </div>
            <div className="tsugi-streaming-preview-top">
              <span className="tsugi-streaming-selected"><FiCheck aria-hidden/><Trans>Selected destination</Trans></span>
              <span className="tsugi-streaming-preview-index" aria-hidden>{String(destinations.indexOf(selection)+1).padStart(2,'0')} / {String(destinations.length).padStart(2,'0')}</span>
            </div>
            <div className="tsugi-streaming-feature-copy" aria-live="polite">
              {selected.kicker&&<div className="tsugi-streaming-kicker">{selected.kicker}</div>}
              <h2 id={previewId}>{destinationName}</h2>
              <p>{selected.description}</p>
              <ul className="tsugi-streaming-capabilities">{selected.tags.map(tag=><li key={tag}>{tag}</li>)}</ul>
            </div>
          </article>
        </div>
        <footer className="tsugi-watch-chooser-footer">
          <button className="tsugi-watch-chooser-back" type="button" disabled={busy} onClick={onBack}><FiArrowLeft aria-hidden/><Trans>Back</Trans></button>
          <p><Trans>Open <strong>{destinationName}</strong></Trans></p>
          <button className="tsugi-watch-chooser-continue" type="button" disabled={busy} onClick={()=>onConfirm(selection)}><Trans>Continue</Trans><FiArrowRight aria-hidden/></button>
        </footer>
      </div>
    </div>
  </section>;
}
