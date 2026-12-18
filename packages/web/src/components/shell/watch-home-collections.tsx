import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { Carousel, CarouselContent, CarouselItem, CarouselPrevious, CarouselNext, useCarousel } from '@aiostreams/ui/carousel';
import { SelectionGlide } from './selection-glide';
import { TsugiIcon } from '@/components/tsugi-icons';
import { AddonError, loadTmdbDiscoveryCatalog, loadTmdbProviderCatalog, type CatalogPage } from '@/lib/hosts/shell/stremio';
import { homeProviderIds, homeProviders, homeGenres, type HomeProvider, type HomeGenre, type HomeDiscovery, type HomeWatchFilter, type HomeCollectionGroup } from '@/lib/hosts/shell/watch-home-layout';
import './watch-home-collections.css';

type Item=CatalogPage['items'][number];
// These genre scenes are deliberately text-free; the other genre covers already carry lettering.
const liveGenreArt=new Set<HomeGenre>(['comedy','crime','documentary','drama']);
// Every mark is vector except MGM+, which is supplied as a transparent 512px
// wordmark, not a crop from its previous full-card backdrop.
const serviceMarkFormat:Partial<Record<HomeProvider,'png'>>={'mgm-plus':'png'};
export type HomeCollectionTile={id:string;label:string}&(
  {kind:'provider';value:HomeProvider}|
  {kind:'discovery';value:HomeDiscovery;type?:Exclude<HomeWatchFilter,'all'>}
);
export type HomeCollectionSelection={group:HomeCollectionGroup;tile:HomeCollectionTile;opener:HTMLButtonElement};
export function homeCollectionGroupLabel(group:HomeCollectionGroup){
  return group==='discover-collections'?t`Discover`:group==='streaming-services'?t`Streaming Services`:t`Genres`;
}
function collectionTiles(group:HomeCollectionGroup):HomeCollectionTile[]{
  if(group==='discover-collections')return [
    {id:'new-movies',label:t`New Movies`,kind:'discovery',value:'new',type:'movie'},
    {id:'new-series',label:t`New Series`,kind:'discovery',value:'new',type:'series'},
    {id:'trending-movies',label:t`Trending Movies`,kind:'discovery',value:'trending',type:'movie'},
    {id:'trending-tv',label:t`Trending TV`,kind:'discovery',value:'trending',type:'series'},
    {id:'top-movies',label:t`Top Movies`,kind:'discovery',value:'top',type:'movie'},
    {id:'top-series',label:t`Top Series`,kind:'discovery',value:'top',type:'series'},
  ];
  if(group==='streaming-services')return homeProviderIds.map(value=>({id:value,label:homeProviders[value],kind:'provider',value}));
  const labels:Record<HomeGenre,string>={action:t`Action`,adventure:t`Adventure`,animation:t`Animation`,anime:t`Anime`,comedy:t`Comedy`,
    crime:t`Crime`,documentary:t`Documentary`,drama:t`Drama`,family:t`Family`,fantasy:t`Fantasy`};
  return homeGenres.map(value=>({id:value,label:labels[value],kind:'discovery',value}));
}
function CollectionTileArt({tile}:{tile:HomeCollectionTile}){
  const [unavailable,setUnavailable]=React.useState(false);
  if(tile.kind==='discovery'&&tile.type!==undefined){
    return <span className="tsugi-collection-cover-label" aria-hidden="true"><strong>{tile.label}</strong></span>;
  }
  if(tile.kind==='provider'){
    const asset='/design/watch/collections/services/'+tile.id+'.'+(serviceMarkFormat[tile.value]??'svg');
    return unavailable
      ?<span className="tsugi-collection-cover-label" aria-hidden="true"><strong>{tile.label}</strong></span>
      :<img className="tsugi-collection-service-mark" src={asset} alt="" loading="lazy" decoding="async" draggable={false} onError={()=>setUnavailable(true)}/>;
  }
  const liveTitle=liveGenreArt.has(tile.value as HomeGenre);
  const asset='/design/watch/collections/art/'+tile.id;
  return <>
    {!unavailable&&<img className="tsugi-collection-cover" src={asset+'.webp'}
      srcSet={asset+'-384.webp 384w, '+asset+'.webp '+(liveTitle?768:1280)+'w'}
      sizes="(max-width:560px) 57vw, (max-width:820px) 29vw, (max-width:1180px) 24vw, 16vw"
      alt="" loading="lazy" decoding="async" draggable={false} onError={()=>setUnavailable(true)}/>}
    {(liveTitle||unavailable)&&<span className="tsugi-collection-cover-label" data-genre-title aria-hidden="true"><strong>{tile.label}</strong></span>}
  </>;
}

function CollectionArrows(){
  const {canScrollPrev,canScrollNext}=useCarousel();
  if(!canScrollPrev&&!canScrollNext)return null;
  return <div className="tsugi-home-collection-arrows">
    <CarouselPrevious data-dir="previous" aria-label={t`Previous collections`}/>
    <CarouselNext data-dir="next" aria-label={t`Next collections`}/>
  </div>;
}
const collectionParallaxMedia='(any-hover: hover) and (any-pointer: fine) and (prefers-reduced-motion: no-preference)';
const parallaxTransform='--collection-parallax-transform';
type HoverSample={tile:HTMLButtonElement;x:number;y:number};

function useCollectionParallax(){
  const hover=React.useRef<{tile:HTMLButtonElement|null;sample:HoverSample|null;frame:number}>({tile:null,sample:null,frame:0});
  const clear=React.useCallback((immediately=false)=>{
    const current=hover.current;
    if(current.frame)cancelAnimationFrame(current.frame);
    current.frame=0;current.sample=null;
    if(!current.tile)return;
    if(immediately)current.tile.dataset.collectionParallax='paused';
    else delete current.tile.dataset.collectionParallax;
    current.tile.style.removeProperty(parallaxTransform);
    current.tile=null;
  },[]);
  React.useEffect(()=>{
    const motion=window.matchMedia(collectionParallaxMedia),colors=window.matchMedia('(forced-colors: active)');
    const reset=()=>clear(true);
    motion.addEventListener('change',reset);
    colors.addEventListener('change',reset);
    window.addEventListener('blur',reset);
    return ()=>{
      motion.removeEventListener('change',reset);
      colors.removeEventListener('change',reset);
      window.removeEventListener('blur',reset);
      reset();
    };
  },[clear]);

  function track(event:React.PointerEvent<HTMLElement>){
    if(event.pointerType!=='mouse'||!event.isPrimary||event.buttons!==0){clear(true);return;}
    const target=event.target;
    const tile=target instanceof Element?target.closest<HTMLButtonElement>('.tsugi-home-collection-tile'):null;
    if(!tile){clear();return;}
    if(tile.matches(':focus-visible')||tile.hasPointerCapture(event.pointerId)){clear(true);return;}
    const current=hover.current;
    if(current.tile!==tile){clear();current.tile=tile;}
    current.sample={tile,x:event.clientX,y:event.clientY};
    if(current.frame)return;
    // At most one geometry read / artwork write per pointer frame, with no
    // React state or drag/click changes. No polling and no idle animation loop.
    current.frame=requestAnimationFrame(()=>{
      current.frame=0;
      const sample=current.sample;current.sample=null;
      if(!sample?.tile.isConnected||!matchMedia(collectionParallaxMedia).matches||
          matchMedia('(forced-colors: active)').matches){clear(true);return;}
      const rect=sample.tile.getBoundingClientRect();
      if(!rect.width||!rect.height)return;
      const x=(sample.x-rect.left)/rect.width*2-1;
      const y=(sample.y-rect.top)/rect.height*2-1;
      const crop=.058;
      const clamp=(n:number)=>Math.max(-1,Math.min(1,n));
      // Scale leaves .06 of each axis on either edge: translation is strictly
      // smaller than that even at a narrow tile width.
      const offsetX=(clamp(x)*Math.min(12,rect.width*crop)).toFixed(1);
      const offsetY=(clamp(y)*Math.min(8,rect.height*crop)).toFixed(1);
      const transform=`translate3d(${offsetX}px,${offsetY}px,0) scale(1.12)`;
      if(sample.tile.style.getPropertyValue(parallaxTransform)!==transform)sample.tile.style.setProperty(parallaxTransform,transform);
      if(sample.tile.dataset.collectionParallax!=='tracking')sample.tile.dataset.collectionParallax='tracking';
    });
  }
  return {
    onPointerMove:track,
    onPointerLeave:()=>clear(),
    onPointerDownCapture:()=>clear(true),
    onPointerCancel:()=>clear(true),
    onGotPointerCapture:()=>clear(true),
    onLostPointerCapture:()=>clear(true),
    onKeyDownCapture:()=>clear(true),
  };
}
export function HomeCollectionRow({group,pinned,busy,onTogglePin,selection,select,children}:{
  group:HomeCollectionGroup;pinned:boolean;busy:boolean;onTogglePin():void;selection:HomeCollectionSelection|null;select(selection:HomeCollectionSelection):void;children?:React.ReactNode;
}){
  const heading=React.useId(),panel=React.useId();
  const label=homeCollectionGroupLabel(group),parallax=useCollectionParallax();
  return <section {...parallax} className="tsugi-home-collections" aria-labelledby={heading} data-ui="watch-home-collections" data-collection-group={group}>
    <header className="tsugi-home-collection-heading">
      <h3 id={heading}>{label}</h3>
      <button type="button" className="tsugi-home-collection-pin" aria-label={t`Pin ${label}`} aria-pressed={pinned}
        title={pinned?t`Unpin ${label}`:t`Pin ${label}`} disabled={busy} onClick={onTogglePin}>
        {pinned?<Trans>Pinned</Trans>:<Trans>Pin</Trans>}
      </button>
    </header>
    <Carousel className="tsugi-home-collection-carousel" opts={{align:'start',dragFree:false}}>
      <CarouselContent contentClass="tsugi-home-collection-viewport" className="tsugi-home-collection-track">
        {collectionTiles(group).map(tile=>{
          const open=selection?.tile.id===tile.id;
          return <CarouselItem key={tile.id} className="tsugi-home-collection-slide">
            <button type="button" className="tsugi-home-collection-tile" data-collection-tile={tile.id} data-collection-art={tile.kind==='provider'?'service':tile.type===undefined?'genre':'discover'} aria-label={tile.label}
              data-genre-printed-label={tile.kind==='discovery'&&tile.type===undefined&&!liveGenreArt.has(tile.value as HomeGenre)||undefined}
              aria-expanded={open} aria-controls={open?panel:undefined} onClick={event=>select({group,tile,opener:event.currentTarget})}>
              <CollectionTileArt tile={tile}/>
            </button>
          </CarouselItem>;
        })}
      </CarouselContent>
      <CollectionArrows/>
    </Carousel>
    {selection&&<div id={panel}>{children}</div>}
  </section>;
}
type CatalogResult={items:Item[];failed:boolean;auth:boolean};
export function HomeCollectionPanel({profileId,region,tile,initialFilter,active,close,renderItems}:{
  profileId:number;region:string;tile:HomeCollectionTile;initialFilter:HomeWatchFilter;active:boolean;close():void;renderItems(result:Item[]):React.ReactNode;
}){
  const heading=React.useId(),panel=React.useRef<HTMLElement>(null),title=React.useRef<HTMLHeadingElement>(null);
  const [filter,setFilter]=React.useState<HomeWatchFilter>(initialFilter);
  const [attempt,setAttempt]=React.useState(0);
  const [result,setResult]=React.useState<{key:string;value:CatalogResult}>();
  const fixed=tile.kind==='discovery'?tile.type:undefined;
  const mode=fixed??filter;
  const key=JSON.stringify([profileId,tile.id,mode,region,attempt]);
  React.useEffect(()=>{
    const section=panel.current;
    title.current?.focus({preventScroll:true});
    const scroller=section?.closest<HTMLElement>('.watch-aio-full-home [data-ui="hero-rows"]');
    if(section&&scroller&&getComputedStyle(scroller).overflowY==='auto'){
      const inset=parseFloat(getComputedStyle(scroller).scrollPaddingTop)||0;
      const offset=section.getBoundingClientRect().top-scroller.getBoundingClientRect().top-inset;
      scroller.scrollTo({top:scroller.scrollTop+offset,behavior:'instant'});
    }else section?.scrollIntoView({block:'nearest',behavior:'instant'});
  },[tile.id]);
  React.useEffect(()=>{
    if(!active)return;
    let live=true;
    const types=mode==='all'?(['movie','series'] as const):[mode];
    void Promise.allSettled(types.map(type=>tile.kind==='provider'
      ?loadTmdbProviderCatalog(profileId,type,tile.value,region)
      :loadTmdbDiscoveryCatalog(profileId,type,tile.value))).then(results=>{
      if(!live)return;
      const lists=results.map(result=>result.status==='fulfilled'?result.value:[]);
      const items=Array.from({length:Math.max(...lists.map(list=>list.length))},(_,index)=>
        lists.flatMap(list=>list[index]?[list[index]]:[])).flat().slice(0,20);
      const failures=results.filter(entry=>entry.status==='rejected');
      const auth=failures.length>0&&failures.every(entry=>entry.reason instanceof AddonError&&entry.reason.code==='tmdb-auth');
      setResult({key,value:{items,failed:failures.length>0,auth}});
    });
    return ()=>{live=false;};
  },[active,key,mode,profileId,region,tile]);
  const feed=result?.key===key?result.value:undefined;
  return <section ref={panel} className="tsugi-home-collection-panel" data-ui="watch-home-collection-panel" data-open-collection={tile.id}
    aria-labelledby={heading} onKeyDown={event=>{if(event.key==='Escape'&&!event.defaultPrevented){event.stopPropagation();close();}}}>
    <div className="tsugi-home-collection-panel-header">
      <div>
        <h3 ref={title} data-focus="own" tabIndex={-1} id={heading}>{tile.label}</h3>
        {tile.kind==='provider'&&<small><Trans>Availability by JustWatch via TMDB</Trans></small>}
      </div>
      <div className="tsugi-home-collection-panel-tools">
        {!fixed&&<div className="tsugi-home-collection-types" aria-label={t`Catalogue media type`} role="group" data-selection-glide="border">
          {([['all',t`All titles`],['movie',t`Movies`],['series',t`Series`]] as const).map(([value,label])=>
            <button key={value} type="button" aria-pressed={mode===value} onClick={()=>setFilter(value)}>{label}</button>)}
          <SelectionGlide kind="border" selection={mode} keyboard/>
        </div>}
        <button type="button" className="tsugi-read-action tsugi-home-collection-close" aria-label={t`Close catalogue`} onClick={close}><TsugiIcon name="close"/></button>
      </div>
    </div>
    {feed&&feed.items.length>0?renderItems(feed.items):null}
    {!feed?<p className="tsugi-home-collection-state" role="status"><Trans>Loading catalogue…</Trans></p>
      :feed.auth?<p className="tsugi-home-collection-state" role="status"><Trans>Connect TMDB in Movies &amp; TV settings to browse this catalogue.</Trans></p>
      :feed.failed?<div className="tsugi-home-collection-state"><p role="status">{feed.items.length?<Trans>Some titles could not load.</Trans>:<Trans>Catalogue unavailable.</Trans>}</p>
        <button type="button" className="tsugi-read-action" onClick={()=>setAttempt(value=>value+1)}><Trans>Retry</Trans></button></div>
      :!feed.items.length?<p className="tsugi-home-collection-state" role="status"><Trans>No matching titles in this catalogue.</Trans></p>:null}
  </section>;
}
