import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { FiArrowRight, FiBookmark, FiDisc, FiFilm, FiFolder, FiHeadphones, FiMusic, FiPlay, FiPlus, FiSearch } from 'react-icons/fi';
import { BrushPlug } from '@/components/tsugi-icons';
import { CardContextMenu, type CardContextAction } from '@/components/media/card-context-menu';
import { AnimeCollectionMenu } from '@/components/media/anime-collection-menu';
import { largerDiscoverCover } from '@/lib/music/discover-artwork';
import { type EclipseCatalogItem } from '@/lib/music/eclipse';
import { CinematicDiscoveryTiles } from './cinematic-discovery-tiles';
import { isCinematicDirection, moveCinematicCarousel, useCinematicDirections } from './cinematic-interaction';
import { MusicArtwork } from './music-artwork';
import './discover-entry.css';

type Mode = 'discover' | 'library';
/** The same two-position indicator as Anime Music, but navigation stays in the real Music workspace. */
export function MusicDiscoverPill({active,onChange}:{active:Mode;onChange:(target:Mode)=>void}) {
  const tabs=useCinematicDirections<HTMLElement>();
  return <nav ref={tabs} className="oto-discover-pill" aria-label={t`Music views`} data-view={active} onKeyDown={event=>{
    if(!isCinematicDirection(event))return;
    event.preventDefault();
    const next=event.key==='Home'?'discover':event.key==='End'?'library':active==='discover'?'library':'discover';
    if(next===active)return;
    tabs.current?.querySelector<HTMLButtonElement>('[data-music-pill-target="'+next+'"]')?.focus({preventScroll:true});
    onChange(next);
  }}>
    <button type="button" data-music-pill-target="discover" aria-label={t`Open Discover`} aria-current={active==='discover'?'page':undefined} onClick={()=>onChange('discover')}><FiDisc aria-hidden/><Trans>Discover</Trans></button>
    <button type="button" data-music-pill-target="library" aria-label={t`Open Library`} aria-current={active==='library'?'page':undefined} onClick={()=>onChange('library')}><FiFolder aria-hidden/><Trans>Library</Trans></button>
  </nav>;
}

export function DiscoverTopActions({onSearch,onSaved}:{onSearch:()=>void;onSaved:()=>void}) {
  return <div className="oto-discover-top-actions">
    <button type="button" data-surface-finish="glass-pill" aria-label={t`Go to music search`} onClick={onSearch}><FiSearch aria-hidden/><span><Trans>Search</Trans></span></button>
    <button type="button" data-surface-finish="glass-pill" aria-label={t`Open saved tracks`} onClick={onSaved}><FiBookmark aria-hidden/><span><Trans>Saved</Trans></span></button>
  </div>;
}

export type LiveDiscoverPick={key:string;item:EclipseCatalogItem;open:()=>void;actions?:CardContextAction[]};
type DiscoverPlaybackFeature={title:string;byline?:string;providerLabel?:string;artwork?:string;paused:boolean;
  action:'album'|'artist'|'player';actionLabel?:string;open:()=>void};

export function DiscoverEditorialHero({featured,byline,providerLabel,slides,current,onSelect,hasPlayback,playback,onPlaying,hasSource,loading,findAndPlay,onOpen,onLibrary,more}:{
  featured?:EclipseCatalogItem;byline?:string;providerLabel?:React.ReactNode;slides:readonly {key:string;title:string}[];
  current:number;onSelect:(index:number)=>void;hasPlayback:boolean;playback?:DiscoverPlaybackFeature;onPlaying:()=>void;
  hasSource:boolean;loading:boolean;findAndPlay:boolean;onOpen:()=>void;onLibrary:()=>void;more?:React.ReactNode;
}) {
  const dots=useCinematicDirections<HTMLDivElement>();
  const [unavailable,setUnavailable]=React.useState<string>(),[preferOriginal,setPreferOriginal]=React.useState<string>();
  const art=featured?.artworkURL;
  const showArt=!!art&&art!==unavailable;
  const heroArt=art&&(preferOriginal===art?art:largerDiscoverCover(art));
  const [unavailablePlaybackArt,setUnavailablePlaybackArt]=React.useState<string>();
  const playbackArt=playback?.artwork===unavailablePlaybackArt?undefined:playback?.artwork;
  const isPlayingAction=featured?.type==='track';
  const action=isPlayingAction
    ? <><FiPlay aria-hidden/>{findAndPlay?<Trans>Find &amp; play</Trans>:<Trans>Play</Trans>}</>
    : featured
      ? <><FiHeadphones aria-hidden/>{featured.type==='album'?<Trans>Explore album</Trans>:<Trans>Explore</Trans>}</>
      : hasSource?<><FiSearch aria-hidden/><Trans>Search music</Trans></>:<><FiPlus aria-hidden/><Trans>Connect a music source</Trans></>;
  const kind=featured?.type==='album'?t`Album`:featured?.type==='track'?t`Track`:featured?.type==='playlist'?t`Playlist`:featured?.type==='artist'?t`Artist`:undefined;
  const displayedByline=playback?playback.byline:byline;
  const displayedSource=playback?playback.providerLabel:providerLabel;
  const displayedKind=playback?undefined:kind;
  const displayedYear=playback?undefined:featured?.year;
  return <section className="oto-discover-editorial" aria-label={t`Featured music`} data-ui="discover-editorial-hero"
    data-spotlight={playback?'playing':'editorial'} data-playback-paused={playback?.paused} data-artwork={playback?!!playbackArt:showArt}>
    {playbackArt&&<div className="oto-discover-hero-art oto-discover-hero-atmosphere" aria-hidden="true">
      <MusicArtwork source={playbackArt} responsive target={1024} className="oto-discover-playing-art"
        onUnavailable={()=>setUnavailablePlaybackArt(playbackArt)}/>
    </div>}
    {!playback&&showArt&&heroArt&&<div className="oto-discover-hero-art" aria-hidden="true">
      <MusicArtwork source={heroArt} responsive target={1280} className="oto-discover-banner-img"
        onUnavailable={()=>{if(heroArt!==art)setPreferOriginal(art);else setUnavailable(art);}}/>
    </div>}
    <div className="oto-discover-hero-copy">
      <p className="oto-discover-kicker">{playback?<Trans>Now playing</Trans>:featured?.type==='album'?<Trans>Featured album</Trans>:featured?<Trans>Featured music</Trans>:<Trans>Music discovery</Trans>}</p>
      <h2>{playback?.title??featured?.title??(loading?t`Loading music…`:hasSource?t`Search your music source`:t`Start listening`)}</h2>
      <div className="oto-discover-byline">
        {displayedKind&&<span className="oto-discover-kind">{displayedKind}</span>}
        {displayedByline&&<strong>{displayedByline}</strong>}
        {displayedYear&&<><i aria-hidden>·</i><span>{displayedYear}</span></>}
        {displayedSource&&<>{(displayedByline||displayedKind||displayedYear)&&<i aria-hidden>·</i>}<span className="oto-discover-provenance">{displayedSource}</span></>}
      </div>
      <div className="oto-discover-hero-actions">
        {playback?<button type="button" className="oto-discover-primary" onClick={playback.open} aria-label={playback.actionLabel}>
          <FiMusic aria-hidden/>{playback.action==='album'?<Trans>Open album</Trans>:playback.action==='artist'?<Trans>Open artist</Trans>:<Trans>Open player</Trans>}
        </button>:<button type="button" className="oto-discover-primary" onClick={onOpen}>{action}</button>}
        {!playback&&more}
        <button type="button" className="oto-discover-secondary" data-surface-finish="glass-pill" onClick={onLibrary}><FiFolder aria-hidden/><Trans>Open library</Trans></button>
      </div>
    </div>
    {playbackArt&&<div className="oto-discover-playing-cover" aria-hidden="true">
      <MusicArtwork source={playbackArt} target={768} className="size-full object-cover"/>
    </div>}
    {(slides.length>1||(hasPlayback&&slides.length>0))&&<div ref={dots} className="oto-discover-feature-dots" role="group" aria-label={t`Featured music slides`} onKeyDown={moveCinematicCarousel}>
      {hasPlayback&&<button type="button" aria-label={t`Now playing slide`} aria-pressed={!!playback} onClick={onPlaying}><i aria-hidden/></button>}
      {slides.map(({key,title},index)=><button type="button" key={key} aria-label={t`Feature ${title}`}
        aria-pressed={!playback&&index===current} onClick={()=>onSelect(index)}><i aria-hidden/></button>)}
    </div>}
  </section>;
}

export function DiscoverEditorialEntry({hasSource,picks,onSearch,onCatalogue,onAnime,onLibrary,onConfigure}:{
  hasSource:boolean;picks:readonly LiveDiscoverPick[];onSearch:()=>void;onCatalogue:()=>void;onAnime:()=>void;onLibrary:()=>void;onConfigure:()=>void;
}) {
  const albums=picks.every(pick=>pick.item.type==='album'),tracks=picks.every(pick=>pick.item.type==='track');
  return <section className="oto-discover-entry" aria-labelledby="oto-discover-entry-title">
    <div className="oto-discover-row-head"><h3 id="oto-discover-entry-title"><Trans>Discover</Trans></h3>
      <button type="button" className="oto-discover-row-link" onClick={onCatalogue}><Trans>All music</Trans><FiArrowRight aria-hidden/></button>
    </div>
    <CinematicDiscoveryTiles items={[
      [t`Search music`,t`Find songs, albums and artists`,FiSearch,onSearch],
      hasSource?[t`Browse catalogue`,t`Explore your connected source`,FiMusic,onCatalogue]:
        [t`Music sources`,t`Connect a source to get started`,BrushPlug,onConfigure],
      [t`Anime Music`,t`Explore openings and endings`,FiFilm,onAnime],
      [t`Your library`,t`Open saved and local music`,FiFolder,onLibrary],
    ]}/>
    {picks.length>0&&<>
      <div className="oto-discover-row-head oto-discover-collection-title"><h3>{albums?<Trans>Featured albums</Trans>:tracks?<Trans>Featured tracks</Trans>:<Trans>Featured collections</Trans>}</h3></div>
      <div className="oto-discover-pick-grid" style={{'--discover-pick-count':picks.length} as React.CSSProperties}>{picks.map(({key,item,open,actions})=>{
        const title=item.title;
        return <CardContextMenu key={key} title={title} actions={actions} cinematic>
          <div className="oto-discover-pick">
            <button type="button" className="oto-discover-pick-target" onClick={open}>
              {item.artworkURL&&<MusicArtwork source={item.artworkURL} loading="lazy" target={768} className="oto-discover-pick-art"/>}
              <strong>{title}</strong><FiArrowRight aria-hidden/>
            </button>
            {!!actions?.length&&<AnimeCollectionMenu title={title} actions={actions} className="oto-discover-pick-more" cinematic/>}
          </div>
        </CardContextMenu>;
      })}</div>
    </>}
  </section>;
}
