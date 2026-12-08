import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { PosterCard } from '@/components/media/cards';
import type { CardContextAction } from '@/components/media/card-context-menu';
import { MovieGlyph } from '@/components/movie-icons';
import { AddonError, ASIAN_DRAMA_REGIONS, loadAsianDrama, type AsianDramaItem, type AsianDramaPage, type AsianDramaRegion } from '@/lib/hosts/shell/stremio';
import { watchPosterSources } from '@/lib/watch-poster-pattern';
import './watch-asian-drama.css';

type Props={
  profileId:number;
  busy:boolean;
  detailOpen:boolean;
  posterPattern?:string;
  openTitle:(item:AsianDramaItem)=>void;
  cardActions:(item:AsianDramaItem)=>CardContextAction[];
  openTmdb:()=>void;
};

function languageName(code:string){
  try{return new Intl.DisplayNames(navigator.languages,{type:'language'}).of(code)??code;}
  catch{return code;}
}

function CountryCatalogue({region,profileId,busy,posterPattern,openTitle,cardActions,openTmdb}:Omit<Props,'detailOpen'>&{region:AsianDramaRegion}){
  const [results,setResults]=React.useState<AsianDramaPage|null>(null);
  const [request,setRequest]=React.useState({page:1});
  const [error,setError]=React.useState('');
  const [pending,setPending]=React.useState(true);
  const [query,setQuery]=React.useState('');
  const filterId=React.useId();

  React.useEffect(()=>{
    let live=true;
    void loadAsianDrama(profileId,region,request.page).then(page=>{
      if(!live)return;
      setResults(previous=>{
        const items=previous?.items??[],seen=new Set(items.map(item=>item.id));
        return {items:[...items,...page.items.filter(item=>!seen.has(item.id))],nextPage:page.nextPage};
      });
    },reason=>{
      if(live)setError(reason instanceof AddonError?reason.code:'request');
    }).finally(()=>{if(live)setPending(false);});
    return ()=>{live=false;};
  },[profileId,region,request]);

  function fetchPage(page:number){
    setError('');setPending(true);setRequest({page});
  }
  const normalized=(value:string)=>value.normalize('NFKC').toLowerCase();
  const filter=normalized(query.trim());
  const shown=results?.items.filter(item=>[item.name,item.originalName].some(name=>name&&normalized(name).includes(filter)));
  return <>
    {!!results?.items.length&&<div className="tsugi-asian-drama-filter">
      <label htmlFor={filterId}><Trans>Filter loaded titles</Trans></label>
      <input id={filterId} type="search" maxLength={120} value={query} onChange={event=>setQuery(event.currentTarget.value)}/>
    </div>}
    {!!shown?.length&&<div className="tsugi-watch-discover-grid" data-ui="watch-asian-drama-grid">
      {shown.map(item=>{
        const language=languageName(item.originalLanguage);
        const original=item.originalName&&item.originalName!==item.name?item.originalName:undefined;
        return <article className="tsugi-asian-drama-card" key={item.id} data-tmdb-id={item.id}>
          <PosterCard title={item.name} image={watchPosterSources(item,posterPattern)} itemType={t`Series`}
            subtitle={item.releaseInfo?.slice(0,4)} contextActions={cardActions(item)} disabled={busy} onClick={()=>openTitle(item)}/>
          {original&&<p className="tsugi-asian-drama-original" title={original}>{original}</p>}
          <span className="tsugi-asian-drama-language"><Trans>Original language: {language}</Trans></span>
        </article>;
      })}
    </div>}
    {!!results&&!shown?.length&&<p role="status" className="tsugi-watch-muted">{filter?<Trans>No loaded titles match this search.</Trans>:<Trans>No dramas on this page.</Trans>}</p>}
    {pending&&<p role="status" className="tsugi-watch-muted"><Trans>Loading dramas…</Trans></p>}
    {error==='tmdb-auth'?<div className="tsugi-watch-discover-tools">
      <p role="status" className="tsugi-watch-muted"><Trans>Connect TMDB in Watch settings to browse Asian Drama.</Trans></p>
      <div><button type="button" className="tsugi-read-action" onClick={openTmdb} disabled={busy}><Trans>Open TMDB settings</Trans></button></div>
    </div>:error&&<div className="tsugi-watch-discover-tools">
      <p role="status" className="tsugi-watch-muted">{error==='tmdb-rate'?<Trans>TMDB has reached its request limit. Try again shortly.</Trans>:<Trans>TMDB couldn’t load this page.</Trans>}</p>
      <div><button type="button" className="tsugi-read-action" onClick={()=>fetchPage(request.page)} disabled={busy}><Trans>Retry</Trans></button></div>
    </div>}
    {results?.nextPage&&!error&&<button type="button" className="tsugi-discover-button tsugi-discover-more"
      disabled={busy||pending} onClick={()=>fetchPage(results.nextPage!)}><Trans>Load more dramas</Trans><MovieGlyph name="forward"/></button>}
  </>;
}

export function WatchAsianDrama({detailOpen,...props}:Props){
  const [region,setRegion]=React.useState<AsianDramaRegion>('KR');
  const labelId=React.useId();
  const labels:Record<AsianDramaRegion,string>={KR:t`South Korea`,JP:t`Japan`,CN:t`China`,TW:t`Taiwan`,HK:t`Hong Kong`,TH:t`Thailand`};
  return <section className="tsugi-watch-board tsugi-asian-drama tsugi-discover-catalogue" data-ui="watch-asian-drama" data-origin-country={region} aria-labelledby={labelId}
    hidden={detailOpen} inert={detailOpen}>
    <header className="tsugi-watch-discover-tools">
      <div className="tsugi-discover-catalogue-title"><h2 id={labelId}><Trans>Asian Drama</Trans></h2></div>
      <p className="tsugi-watch-muted"><Trans>Browse drama series by production region.</Trans></p>
      <div className="tsugi-watch-text-tabs" role="group" aria-label={t`Production region`}>
        {ASIAN_DRAMA_REGIONS.map(country=><button type="button" key={country} aria-pressed={region===country} onClick={()=>setRegion(country)}>{labels[country]}</button>)}
      </div>
    </header>
    <CountryCatalogue key={region} region={region} {...props}/>
    <p className="tsugi-watch-muted tsugi-asian-drama-source"><Trans>Catalogue by <a href="https://www.themoviedb.org/" target="_blank" rel="noreferrer">TMDB</a>. Stream availability depends on your connected addons.</Trans></p>
  </section>;
}
