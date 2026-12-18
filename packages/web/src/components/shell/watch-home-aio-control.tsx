import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { PosterCard } from '@/components/media/cards';
import { MediaRow } from '@/components/media/media-row';
import { FollowBackdrop, FollowHeroScrollFrame, useFollowTarget } from '@/components/media/hero';
import { useNear } from '@/hooks/use-in-view';
import { invalidateTmdbPopular, loadAddonCatalog, loadTmdbPopular, type CatalogPage } from '@/lib/hosts/shell/stremio';

type Item=CatalogPage['items'][number];
export type ControlCatalogue={
  key:string; source:{sourceId:number;manifest:{name:string}}; catalog:{id:string;name:string;mediaType:string}; extras:Record<string,string>;
};
type Load=()=>Promise<Item[]>;
type Follow=ReturnType<typeof useFollowTarget<Item>>;
const noTrailer={box:null,shown:false};
const ignoreScroller=()=>{};
const ignoreRest=()=>{};

function ControlRow({id,title,label,first,active,busy,load,retry,open,follow,seed}:{
  id:string;title:string;label?:string;first?:boolean;active:boolean;busy:boolean;load:Load;retry?:()=>void;open(item:Item):void;follow?:Follow;seed?(item:Item):void;
}){
  // These are the same admission hook, row/carousel and ordinary poster
  // used by AIO's ItemsRow. Only the data and title action are Watch-specific.
  const [ref,near]=useNear<HTMLElement>('400px',first);
  const [result,setResult]=React.useState<Item[]|null>(null);
  const [failed,setFailed]=React.useState(false);
  const [attempt,setAttempt]=React.useState(0);
  React.useEffect(()=>{
    if(!near||!active||result!==null||failed)return;
    let live=true;
    void load().then(items=>{if(live)setResult(items);},()=>{if(live)setFailed(true);});
    return ()=>{live=false;};
  },[active,attempt,failed,load,near,result]);
  React.useEffect(()=>{
    const item=result?.find(item=>item.background)??result?.[0];
    if(item)seed?.(item);
  },[result,seed]);
  const cards=React.useMemo(()=>result?.map(item=>{
    const key=item.mediaType+':'+item.id;
    const card=<PosterCard key={key} image={item.poster??item.background??null} shape="poster" title={item.name}
      subtitle={item.releaseInfo?.slice(0,4)} disabled={busy} onClick={()=>open(item)}/>;
    return follow?<div key={key} onPointerMove={event=>{if(event.pointerType==='mouse')follow.point(item);}}
      onPointerLeave={follow.leave} onFocus={()=>follow.focus(item)}>{card}</div>:card;
  }),[result,busy,open,follow]);
  return <section ref={ref} className="tsugi-watch-shelf" data-ui="watch-aio-control-row" data-control-row={id}>
    {failed?<><h3>{title}</h3><p role="status"><Trans>Discovery unavailable.</Trans></p>
      <button type="button" className="tsugi-read-action" disabled={busy} onClick={()=>{retry?.();setFailed(false);setAttempt(p=>p+1);}}><Trans>Retry</Trans></button></>:
      result?.length===0?<><h3>{title}</h3><p role="status"><Trans>No titles found</Trans></p></>:
      <MediaRow contained id={id} title={<>{title}{label&&<span className="ms-2 text-sm font-normal text-[--muted]">{label}</span>}</>} shape="poster" loading={!result} waiting={!near}>{cards}</MediaRow>}
  </section>;
}
function Popular({profileId,kind,active,busy,open,follow,seed}:{
  profileId:number;kind:'movie'|'series';active:boolean;busy:boolean;open(item:Item):void;follow?:Follow;seed?(item:Item):void;
}){
  const load=React.useCallback(()=>loadTmdbPopular(profileId,kind),[profileId,kind]);
  return <ControlRow id={'control:popular:'+profileId+':'+kind}
    title={kind==='movie'?t`Popular movies`:t`Popular series`} first={kind==='movie'} active={active} busy={busy} load={load}
    retry={()=>invalidateTmdbPopular(profileId,kind)} open={open} follow={follow} seed={seed}/>;
}
function AddonRow({profileId,target,active,busy,open,follow}:{
  profileId:number;target:ControlCatalogue;active:boolean;busy:boolean;open(item:Item,sourceId?:number):void;follow?:Follow;
}){
  const load=React.useCallback(async()=>(await loadAddonCatalog(profileId,{kind:'browse-catalog',sourceId:target.source.sourceId,
    mediaType:target.catalog.mediaType,catalogId:target.catalog.id,extras:target.extras})).items,[profileId,target]);
  return <ControlRow id={'control:addon:'+profileId+':'+target.key} title={target.catalog.name} label={target.source.manifest.name} active={active} busy={busy} load={load}
    open={item=>open(item,target.source.sourceId)} follow={follow}/>;
}

export function WatchHomeAioControl({profileId,targets,active,busy,open,tools,notice,withHero=false}:{
  profileId:number;targets:ControlCatalogue[];active:boolean;busy:boolean;open(item:Item,sourceId?:number):void;
  tools:React.ReactNode;notice:React.ReactNode;withHero?:boolean;
}){
  const [picked,setPicked]=React.useState<Item>();
  const [first,setFirst]=React.useState<Item>();
  const follow=useFollowTarget<Item>(setPicked,ignoreRest);
  const target=withHero?follow:undefined;
  const featured=picked??first;
  const rows=<div data-ui="watch-aio-home-control" data-control-mode={withHero?'aio-hero':'bare'} className="grid min-w-0 gap-6">
    {notice}
    <div className="flex justify-end">{tools}</div>
    <Popular profileId={profileId} kind="movie" active={active} busy={busy} open={open} follow={target} seed={withHero?setFirst:undefined}/>
    <Popular profileId={profileId} kind="series" active={active} busy={busy} open={open} follow={target}/>
    {targets.slice(0,6).map(targetRow=><AddonRow key={targetRow.key} profileId={profileId} target={targetRow} active={active} busy={busy} open={open} follow={target}/>)}
  </div>;
  if(!withHero)return rows;
  return <FollowHeroScrollFrame className="watch-aio-follow-control" scrollId="watch-aio-control-rows" setScroller={ignoreScroller}
    backdrop={<FollowBackdrop src={featured?.background??featured?.poster} corner={false} trailer={noTrailer}/>}
    content={featured?<><h2 className="text-3xl font-bold">{featured.name}</h2><p className="line-clamp-3 h-[3lh] text-[--muted]">{featured.description}</p></>:null}>
    {rows}
  </FollowHeroScrollFrame>;
}
