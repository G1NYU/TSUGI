import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { FiArrowRight, FiBookmark, FiDisc, FiFilm, FiFolder, FiHeadphones, FiMusic, FiPlay, FiPlus, FiSearch } from 'react-icons/fi';
import { BrushPlug } from '@/components/tsugi-icons';
import { ownDirectionalKeys } from '@/lib/input/dispatch';
import { CardContextMenu, type CardContextAction } from '@/components/media/card-context-menu';
import { AnimeCollectionMenu } from '@/components/media/anime-collection-menu';
import { largerDiscoverCover } from '@/lib/music/discover-artwork';
import { type EclipseCatalogItem } from '@/lib/music/eclipse';
import { CinematicDiscoveryTiles } from './cinematic-discovery-tiles';
import { MusicArtwork } from './music-artwork';
import './discover-entry.css';

type Mode = 'discover' | 'library';
// eslint-disable-next-line lingui/no-unlocalized-strings -- DOM KeyboardEvent.key values.
const localDirections=['ArrowLeft','ArrowRight','Home','End'];
function useDiscoverDirections<T extends HTMLElement>() {
  const ref=React.useRef<T>(null);
  React.useEffect(()=>ownDirectionalKeys(event=>!event.altKey&&!event.metaKey&&!event.ctrlKey&&
    localDirections.includes(event.key)&&event.target instanceof Node&&!!ref.current?.contains(event.target)),[]);
  return ref;
}

/** The same two-position indicator as Anime Music, but navigation stays in the real Music workspace. */
export function MusicDiscoverPill({active,onChange}:{active:Mode;onChange:(target:Mode)=>void}) {
  const tabs=useDiscoverDirections<HTMLElement>();
  return <nav ref={tabs} className="oto-discover-pill" aria-label={t`Music views`} data-view={active} onKeyDown={event=>{
    if(event.altKey||event.metaKey||event.ctrlKey||!localDirections.includes(event.key))return;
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
    <button type="button" aria-label={t`Go to music search`} onClick={onSearch}><FiSearch aria-hidden/><span><Trans>Search</Trans></span></button>
    <button type="button" aria-label={t`Open saved tracks`} onClick={onSaved}><FiBookmark aria-hidden/><span><Trans>Saved</Trans></span></button>
  </div>;
}

export type LiveDiscoverPick={key:string;item:EclipseCatalogItem;open:()=>void;actions?:CardContextAction[]};

export function DiscoverEditorialHero({featured,byline,providerLabel,slides,current,onSelect,playingTitle,onPlaying,hasSource,loading,findAndPlay,onOpen,onLibrary,more}:{
  featured?:EclipseCatalogItem;byline?:string;providerLabel?:React.ReactNode;slides:readonly {key:string;title:string}[];
  current:number;onSelect:(index:number)=>void;playingTitle?:string;onPlaying:()=>void;
  hasSource:boolean;loading:boolean;findAndPlay:boolean;onOpen:()=>void;onLibrary:()=>void;more?:React.ReactNode;
}) {
  const dots=useDiscoverDirections<HTMLDivElement>();
  const [unavailable,setUnavailable]=React.useState<string>(),[preferOriginal,setPreferOriginal]=React.useState<string>();
  const art=featured?.artworkURL;
  const showArt=!!art&&art!==unavailable;
  const heroArt=art&&(preferOriginal===art?art:largerDiscoverCover(art));
  const isPlayingAction=featured?.type==='track';
  const action=isPlayingAction
    ? <><FiPlay aria-hidden/>{findAndPlay?<Trans>Find &amp; play</Trans>:<Trans>Play</Trans>}</>
    : featured
      ? <><FiHeadphones aria-hidden/>{featured.type==='album'?<Trans>Explore album</Trans>:<Trans>Explore</Trans>}</>
      : hasSource?<><FiSearch aria-hidden/><Trans>Search music</Trans></>:<><FiPlus aria-hidden/><Trans>Connect a music source</Trans></>;
  const kind=featured?.type==='album'?t`Album`:featured?.type==='track'?t`Track`:featured?.type==='playlist'?t`Playlist`:featured?.type==='artist'?t`Artist`:undefined;
  return <section className="oto-discover-editorial" aria-label={t`Featured music`} data-ui="discover-editorial-hero"
    data-spotlight="editorial" data-artwork={showArt}>
    {showArt&&heroArt&&<div className="oto-discover-hero-art" aria-hidden="true">
      <MusicArtwork source={heroArt} responsive target={1280} className="oto-discover-banner-img"
        onUnavailable={()=>{if(heroArt!==art)setPreferOriginal(art);else setUnavailable(art);}}/>
    </div>}
    <div className="oto-discover-hero-copy">
      <p className="oto-discover-kicker">{featured?.type==='album'?<Trans>Featured album</Trans>:featured?<Trans>Featured music</Trans>:<Trans>Music discovery</Trans>}</p>
      <h2>{featured?.title??(loading?t`Loading music…`:hasSource?t`Search your music source`:t`Start listening`)}</h2>
      <div className="oto-discover-byline">
        {kind&&<span className="oto-discover-kind">{kind}</span>}
        {byline&&<strong>{byline}</strong>}
        {featured?.year&&<><i aria-hidden>·</i><span>{featured.year}</span></>}
        {providerLabel&&<>{(byline||kind||featured?.year)&&<i aria-hidden>·</i>}<span className="oto-discover-provenance">{providerLabel}</span></>}
      </div>
      <div className="oto-discover-hero-actions">
        <button type="button" className="oto-discover-primary" onClick={onOpen}>{action}</button>
        {more}
        <button type="button" className="oto-discover-secondary" onClick={onLibrary}><FiFolder aria-hidden/><Trans>Open library</Trans></button>
      </div>
    </div>
    {(slides.length>1||playingTitle)&&<div ref={dots} className="oto-discover-feature-dots" role="group" aria-label={t`Featured music slides`} onKeyDown={event=>{
      if(event.altKey||event.metaKey||event.ctrlKey||!localDirections.includes(event.key))return;
      event.preventDefault();
      const buttons=[...event.currentTarget.querySelectorAll('button')],index=buttons.indexOf(event.target as HTMLButtonElement);
      const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+buttons.length+(event.key==='ArrowRight'?1:-1))%buttons.length;
      buttons[next]?.focus();buttons[next]?.click();
    }}>
      {playingTitle&&<button type="button" aria-label={t`Now playing slide`} onClick={onPlaying}><i aria-hidden/></button>}
      {slides.map(({key,title},index)=><button type="button" key={key} aria-label={t`Feature ${title}`}
        aria-pressed={index===current} onClick={()=>onSelect(index)}><i aria-hidden/></button>)}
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
        return <CardContextMenu key={key} title={title} actions={actions}>
          <div className="oto-discover-pick">
            <button type="button" className="oto-discover-pick-target" onClick={open}>
              {item.artworkURL&&<MusicArtwork source={item.artworkURL} loading="lazy" target={768} className="oto-discover-pick-art"/>}
              <strong>{title}</strong><FiArrowRight aria-hidden/>
            </button>
            {!!actions?.length&&<AnimeCollectionMenu title={title} actions={actions} className="oto-discover-pick-more"/>}
          </div>
        </CardContextMenu>;
      })}</div>
    </>}
  </section>;
}
