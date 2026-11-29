import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { MediaRow } from '@/components/media/media-row';
import { Artwork,PosterCard } from '@/components/media/cards';
import { MovieGlyph } from '@/components/movie-icons';
import type { CardContextAction } from '@/components/media/card-context-menu';
import { watchPosterSources } from '@/lib/watch-poster-pattern';
import { loadTvmazeFeed,loadTvmazeCategories,diversifyTvmazeCategories,seriesCategories,type SeriesFeed,type SeriesCategory,type TvmazeGenreInfo,type TvmazeStatus } from '@/lib/hosts/shell/tvmaze';
import type { CatalogPage } from '@/lib/hosts/shell/stremio';

type Item=CatalogPage['items'][number];
const feeds:SeriesFeed[]=['streaming-today','streaming-tomorrow','broadcast-us','broadcast-gb','broadcast-ca','broadcast-au'];
export function SeriesDiscovery({active,busy,posterPattern,cardActions,openTitle,calendarOnly=false}:{active:boolean;busy:boolean;posterPattern?:string;cardActions?(item:Item):CardContextAction[];openTitle(item:Item):void;calendarOnly?:boolean}){
  const [rows,setRows]=React.useState<Partial<Record<SeriesFeed,Item[]>>>({});
  const [errors,setErrors]=React.useState<SeriesFeed[]>([]);
  const [retry,setRetry]=React.useState(0);
  const [categories,setCategories]=React.useState<Awaited<ReturnType<typeof loadTvmazeCategories>>['rows']>();
  const [categoryError,setCategoryError]=React.useState(false);
  const [genre,setGenre]=React.useState<SeriesCategory|'all'>('all');
  const [status,setStatus]=React.useState<TvmazeStatus|'all'>('all');
  const [sort,setSort]=React.useState<'provider'|'rating'|'newest'|'name'>('provider');
  const [genreInfo,setGenreInfo]=React.useState<Record<string,TvmazeGenreInfo>>({});
  React.useEffect(()=>{
    if(!active)return;
    const controller=new AbortController();
    void (async()=>{
      for(const feed of feeds){
        if(controller.signal.aborted)return;
        try{
          const items=await loadTvmazeFeed(feed,controller.signal);
          if(!controller.signal.aborted){setRows(old=>({...old,[feed]:items}));setErrors(old=>old.filter(key=>key!==feed));}
        }catch{if(!controller.signal.aborted)setErrors(old=>old.includes(feed)?old:[...old,feed]);}
      }
    })();
    return()=>controller.abort();
  },[active,retry]);
  React.useEffect(()=>{
    if(!active||calendarOnly)return;
    const controller=new AbortController();
    void loadTvmazeCategories(controller.signal).then(result=>{
      if(!controller.signal.aborted){setCategories(diversifyTvmazeCategories(result.rows));setGenreInfo(result.info);setCategoryError(result.partial);}
    }).catch(()=>{if(!controller.signal.aborted)setCategoryError(true);});
    return()=>controller.abort();
  },[active,retry,calendarOnly]);
  const labels:Record<SeriesFeed,string>={
    'streaming-today':t`Streaming today`,'streaming-tomorrow':t`Streaming tomorrow`,'broadcast-us':t`US television today`,'broadcast-gb':t`UK television today`,'broadcast-ca':t`Canadian television today`,'broadcast-au':t`Australian television today`
  };
  const categoryLabels:Record<SeriesCategory,string>={
    'korean-dramas':t`Korean dramas`,drama:t`Drama`,crime:t`Crime`,thriller:t`Thriller`,comedy:t`Comedy`,
    'science-fiction':t`Science fiction`,fantasy:t`Fantasy`,romance:t`Romance`,action:t`Action`,mystery:t`Mystery`,documentaries:t`Documentaries`
  };
  const filtered=genre!=='all'||status!=='all'||sort!=='provider';
  const unique=categories?genre==='all'?[...new Map(seriesCategories.flatMap(key=>categories[key]).map(item=>[item.id,item])).values()]:categories[genre]:[];
  const results=unique.filter(item=>status==='all'||genreInfo[item.id]?.status===status);
  if(sort==='rating')results.sort((a,b)=>(genreInfo[b.id]?.rating??0)-(genreInfo[a.id]?.rating??0));
  else if(sort==='newest')results.sort((a,b)=>(b.releaseInfo??'').localeCompare(a.releaseInfo??''));
  else if(sort==='name')results.sort((a,b)=>a.name.localeCompare(b.name));
  const resultCount=results.length;
  return <section className="min-w-0 max-w-full space-y-6" data-ui="series-discovery" data-provider="tvmaze" data-calendar={calendarOnly||undefined}>
    {!calendarOnly&&<div className="tsugi-watch-discover-tools">
      <nav className="tsugi-watch-text-tabs" aria-label={t`Series genres`} data-ui="watch-genre-tabs">
        <button type="button" aria-pressed={genre==='all'} onClick={()=>setGenre('all')}><Trans>All genres</Trans></button>
        {seriesCategories.map(key=><button key={key} type="button" aria-pressed={genre===key} onClick={()=>setGenre(key)}>{categoryLabels[key]}</button>)}
      </nav>
      <div className="tsugi-watch-filter-row">
        <span className="tsugi-watch-muted">{filtered&&categories?<Trans>{resultCount} series</Trans>:<Trans>Explore series by genre</Trans>}</span>
        <div className="tsugi-watch-filter-controls">
          <select aria-label={t`Series status`} className="tsugi-menu-select" value={status} onChange={event=>setStatus(event.target.value as typeof status)}>
            <option value="all"><Trans>All statuses</Trans></option><option value="Running"><Trans>Running</Trans></option><option value="Ended"><Trans>Ended</Trans></option><option value="To Be Determined"><Trans>To be determined</Trans></option><option value="In Development"><Trans>In development</Trans></option>
          </select>
          <select aria-label={t`Sort series`} className="tsugi-menu-select" value={sort} onChange={event=>setSort(event.target.value as typeof sort)}>
            <option value="provider"><Trans>Catalogue order</Trans></option><option value="rating"><Trans>Rating</Trans></option><option value="newest"><Trans>Newest</Trans></option><option value="name"><Trans>A–Z</Trans></option>
          </select>
        </div>
      </div>
    </div>}
    {!calendarOnly&&filtered&&categories&&<div className="tsugi-watch-discover-grid" data-ui="watch-filtered-series">
      {results.map(item=><PosterCard key={item.id} title={item.name} image={watchPosterSources(item,posterPattern)} subtitle={item.releaseInfo?.slice(0,4)} badge={(genreInfo[item.id]?.rating??0)>0?<><Trans>TVmaze</Trans> {genreInfo[item.id]?.rating.toFixed(1)}</>:undefined} disabled={busy} contextActions={cardActions?.(item)} onClick={()=>openTitle(item)}/>)}
      {!results.length&&<p role="status" className="tsugi-watch-muted"><Trans>No series in this selection.</Trans></p>}
    </div>}
    {!calendarOnly&&!filtered&&categories&&seriesCategories.filter(category=>categories[category].length>0).map(category=><section key={category} className="tsugi-watch-shelf" data-ui="series-discovery-category" data-category={category}>
      <MediaRow contained shape="poster" title={categoryLabels[category]}>
        {categories[category].map(item=><PosterCard key={item.id} title={item.name} image={watchPosterSources(item,posterPattern)} itemType={t`Series`} disabled={busy} contextActions={cardActions?.(item)} onClick={()=>openTitle(item)}/>)}
      </MediaRow>
    </section>)}
    {!calendarOnly&&!categories&&!categoryError&&<p role="status" className="tsugi-watch-muted"><Trans>Loading genre catalogues…</Trans></p>}
    {!calendarOnly&&categoryError&&<p role="status" className="tsugi-watch-muted"><Trans>Some TVmaze genre catalogues are unavailable.</Trans> <button className="tsugi-read-action" type="button" disabled={busy} onClick={()=>{setCategoryError(false);setRetry(n=>n+1);}}><Trans>Retry</Trans></button></p>}
    {(calendarOnly||!filtered)&&feeds.map(feed=><section key={feed} className="tsugi-watch-shelf" data-ui="series-discovery-feed" data-feed={feed}>
      {calendarOnly?<><h3 className="tsugi-watch-calendar-heading">{labels[feed]}</h3>
        {!rows[feed]&&!errors.includes(feed)&&<p role="status" className="tsugi-watch-muted"><Trans>Loading schedule…</Trans></p>}
        <div className="tsugi-watch-calendar-list">{rows[feed]?.map(item=><button key={item.id} type="button" className="tsugi-watch-calendar-row" disabled={busy} onClick={()=>openTitle(item)}>
          <span className="tsugi-watch-calendar-art"><Artwork src={watchPosterSources(item,posterPattern)} alt=""/></span>
          <span><strong>{item.name}</strong>{item.releaseInfo&&<small>{item.releaseInfo.slice(0,4)}</small>}</span>
          <span className="tsugi-watch-text-action"><Trans>View series</Trans><MovieGlyph name="forward"/></span>
        </button>)}</div></>:<MediaRow contained shape="poster" title={labels[feed]} loading={!rows[feed]&&!errors.includes(feed)}>
        {rows[feed]?.map(item=><PosterCard key={item.id} title={item.name} image={watchPosterSources(item,posterPattern)} itemType={t`Series`} disabled={busy} contextActions={cardActions?.(item)} onClick={()=>openTitle(item)}/>)}
      </MediaRow>}
      {errors.includes(feed)?<p className="tsugi-watch-muted"><Trans>TVmaze schedule unavailable.</Trans> <button className="tsugi-read-action" type="button" disabled={busy} onClick={()=>{setErrors([]);setRetry(n=>n+1);}}><Trans>Retry</Trans></button></p>:rows[feed]?.length===0?<p className="tsugi-watch-muted"><Trans>No mapped series in this schedule.</Trans></p>:null}
    </section>)}
    <p className="tsugi-watch-muted"><Trans>Series catalogues, schedules and search by <a href="https://www.tvmaze.com/" target="_blank" rel="noreferrer">TVmaze</a>. Only titles with a known IMDb identity are shown. Schedule listings do not guarantee a playable stream; playback uses your connected addons.</Trans></p>
  </section>;
}
