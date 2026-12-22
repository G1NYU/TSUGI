import { WatchPosterCard } from './watch-rating-badges';
import { SelectionGlide } from '@/components/shell/selection-glide';
import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { MediaRow } from '@/components/media/media-row';
import { DiscoverEditorial,DiscoverTile } from './discover-editorial';
import { Artwork } from '@/components/media/cards';
import { MovieGlyph } from '@/components/movie-icons';
import type { CardContextAction } from '@/components/media/card-context-menu';
import { watchPosterSources } from '@/lib/watch-poster-pattern';
import { loadTvmazeFeed,loadTvmazeCategories,diversifyTvmazeCategories,tvmazeHighlights,seriesCategories,type SeriesFeed,type SeriesCategory,type TvmazeGenreInfo,type TvmazeStatus } from '@/lib/hosts/shell/tvmaze';
import type { CatalogPage } from '@/lib/hosts/shell/stremio';

type Item=CatalogPage['items'][number];
const feeds:SeriesFeed[]=['streaming-today','streaming-tomorrow','broadcast-us','broadcast-gb','broadcast-ca','broadcast-au'];
export function SeriesDiscovery({active,busy,posterPattern,cardActions,openTitle,profileId,refresh,notice,calendarOnly=false}:{refresh?:React.ReactNode;notice?:React.ReactNode;profileId:number;active:boolean;busy:boolean;posterPattern?:string;cardActions?(item:Item):CardContextAction[];openTitle(item:Item):void;calendarOnly?:boolean}){
  const [rows,setRows]=React.useState<Partial<Record<SeriesFeed,Item[]>>>({});
  const [errors,setErrors]=React.useState<SeriesFeed[]>([]);
  const [retry,setRetry]=React.useState(0);
  const [categories,setCategories]=React.useState<Awaited<ReturnType<typeof loadTvmazeCategories>>['rows']>();
  const [categoryError,setCategoryError]=React.useState(false);
  const [genre,setGenre]=React.useState<SeriesCategory|'all'>('all');
  const [status,setStatus]=React.useState<TvmazeStatus|'all'>('all');
  const [sort,setSort]=React.useState<'provider'|'rating'|'newest'|'name'>('provider');
  const [genreInfo,setGenreInfo]=React.useState<Record<string,TvmazeGenreInfo>>({});
  const [layout,setLayout]=React.useState<'wide'|'poster'|'shelves'>('wide');
  const [visibleCount,setVisibleCount]=React.useState(24);
  const catalogue=React.useRef<HTMLElement>(null);
  const focusCatalogue=React.useRef(false);
  const features=React.useMemo(()=>categories?tvmazeHighlights(categories,genreInfo):[],[categories,genreInfo]);
  React.useEffect(()=>{setVisibleCount(24);if(focusCatalogue.current){focusCatalogue.current=false;catalogue.current?.focus({preventScroll:true});catalogue.current?.scrollIntoView({block:'start'});}},[genre,status,sort,layout]);
  React.useEffect(()=>{
    if(!active||!calendarOnly&&layout!=='shelves')return;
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
  },[active,retry,calendarOnly,layout]);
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
  const showShelves=layout==='shelves'&&!filtered;
  const editorial=genre==='all'&&status==='all'&&layout!=='shelves';
  const moodGenres=['action','mystery','drama','fantasy'] as const;
  const moods=moodGenres.map(key=>({genre:key,item:categories?.[key].find(item=>!!item.poster)??categories?.[key][0]}));
  const reset=()=>{setGenre('all');setStatus('all');setSort('provider');};
  const chooseMood=(key:SeriesCategory)=>{focusCatalogue.current=true;setGenre(key);setStatus('all');};
  const hasHero=editorial&&features.length>0;
  const resultTitle=genre==='all'?t`Discover series`:categoryLabels[genre];
  const shared={busy,posterPattern,cardActions,openTitle};
  return <section className="min-w-0 max-w-full space-y-6" data-ui="series-discovery" data-provider="tvmaze" data-discover-hero={!calendarOnly&&hasHero||undefined} data-calendar={calendarOnly||undefined}>
    {!calendarOnly&&<>
      <DiscoverEditorial features={features} info={genreInfo} profileId={profileId} active={active&&editorial} showEditorial={editorial&&!!categories} moods={moods} onMood={chooseMood} notice={notice} intro={
        <header className="tsugi-discover-intro" data-ui="watch-discover-intro">
          <h1 className={hasHero?'sr-only':undefined}>{resultTitle}</h1>
          <div className="tsugi-discover-actions">
            {refresh}
            <button type="button" className="tsugi-discover-button" disabled={busy||!resultCount} onClick={()=>{const item=results[Math.floor(Math.random()*results.length)];if(item)openTitle(item);}}><MovieGlyph name="discover"/><Trans>Surprise me</Trans></button>
          </div>
        </header>
      } controls={
        <div className="tsugi-discover-catalogue-actions" data-ui="watch-discover-controls">
              <div className="tsugi-watch-filter-controls" role="group" aria-label={t`Filter and sort series`}>
                <select aria-label={t`Series status`} className="tsugi-menu-select" value={status} onChange={event=>setStatus(event.target.value as typeof status)}>
                  <option value="all"><Trans>All statuses</Trans></option><option value="Running"><Trans>Running</Trans></option><option value="Ended"><Trans>Ended</Trans></option><option value="To Be Determined"><Trans>To be determined</Trans></option><option value="In Development"><Trans>In development</Trans></option>
                </select>
                <select aria-label={t`Sort series`} className="tsugi-menu-select" value={sort} onChange={event=>setSort(event.target.value as typeof sort)}>
                  <option value="provider"><Trans>Catalogue order</Trans></option><option value="rating"><Trans>Rating</Trans></option><option value="newest"><Trans>Newest</Trans></option><option value="name"><Trans>A–Z</Trans></option>
                </select>
              </div>
              <div className="tsugi-watch-text-tabs tsugi-discover-layout" role="group" data-selection-glide="border" data-glide-finish="cinematic" aria-label={t`Catalogue layout`}>
                <button type="button" aria-pressed={layout==='wide'} onClick={()=>setLayout('wide')}><Trans>Landscape</Trans></button>
                <button type="button" aria-pressed={layout==='poster'} onClick={()=>setLayout('poster')}><Trans>Posters</Trans></button>
                <button type="button" aria-pressed={layout==='shelves'} onClick={()=>setLayout('shelves')}><Trans>Genre shelves</Trans></button>
              <SelectionGlide kind="border" selection={layout} keyboard/></div>
            </div>
      } {...shared}>
      <section ref={catalogue} tabIndex={-1} className="tsugi-discover-catalogue" data-ui="watch-discover-catalogue" aria-label={t`Series catalogue`}>
        <div className="tsugi-watch-discover-tools">
          <header className="tsugi-discover-section-head" data-ui="watch-catalogue-heading">
            <div className="tsugi-discover-catalogue-title">
              <h2><Trans>Series catalogue</Trans></h2>
              <div className="tsugi-discover-count">
                <span className="tsugi-watch-muted" aria-live="polite">{categories?<Trans>{resultCount} series</Trans>:<Trans>Loading series…</Trans>}</span>
                {filtered&&<button type="button" className="tsugi-watch-text-action" onClick={reset}><Trans>Clear filters</Trans></button>}
              </div>
            </div>

          </header>
          <nav className="tsugi-watch-text-tabs" data-selection-glide="border" data-glide-finish="cinematic" aria-label={t`Series genres`} data-ui="watch-genre-tabs">
            <button type="button" aria-pressed={genre==='all'} onClick={()=>setGenre('all')}><Trans>All genres</Trans></button>
            {seriesCategories.map(key=><button key={key} type="button" aria-pressed={genre===key} onClick={()=>setGenre(key)}>{categoryLabels[key]}</button>)}
          <SelectionGlide kind="border" selection={genre} keyboard/></nav>
        </div>
    {!showShelves&&categories&&<>
      <div className={layout==='wide'?'tsugi-discover-landscape-grid':'tsugi-watch-discover-grid'} data-ui="watch-filtered-series" data-layout={layout}>
        {results.slice(0,visibleCount).map((item,index)=>layout==='wide'?<DiscoverTile key={item.id} item={item} info={genreInfo[item.id]} rank={sort==='provider'?index+1:undefined} {...shared}/>:<WatchPosterCard ratingItem={{...item,tvmazeRating:genreInfo[item.id]?.rating}} key={item.id} title={item.name} image={watchPosterSources(item,posterPattern)} subtitle={item.releaseInfo?.slice(0,4)} disabled={busy} contextActions={cardActions?.(item)} onClick={()=>openTitle(item)}/>)}
        {!results.length&&<p role="status" className="tsugi-watch-muted"><Trans>No series in this selection.</Trans></p>}
      </div>
      {visibleCount<results.length&&<button type="button" className="tsugi-discover-button tsugi-discover-more" onClick={()=>setVisibleCount(count=>count+24)}><Trans>Load more series</Trans><MovieGlyph name="forward"/></button>}
    </>}
    </section></DiscoverEditorial></>}
    {!calendarOnly&&showShelves&&categories&&seriesCategories.filter(category=>categories[category].length>0).map(category=><section key={category} className="tsugi-watch-shelf" data-ui="series-discovery-category" data-category={category}>
      <MediaRow contained shape="poster" title={categoryLabels[category]}>
        {categories[category].map(item=><WatchPosterCard ratingItem={item} key={item.id} title={item.name} image={watchPosterSources(item,posterPattern)} itemType={t`Series`} disabled={busy} contextActions={cardActions?.(item)} onClick={()=>openTitle(item)}/>)}
      </MediaRow>
    </section>)}
    {!calendarOnly&&!categories&&!categoryError&&<p role="status" className="tsugi-watch-muted"><Trans>Loading genre catalogues…</Trans></p>}
    {!calendarOnly&&categoryError&&<p role="status" className="tsugi-watch-muted"><Trans>Some TVmaze genre catalogues are unavailable.</Trans> <button className="tsugi-read-action" type="button" disabled={busy} onClick={()=>{setCategoryError(false);setRetry(n=>n+1);}}><Trans>Retry</Trans></button></p>}
    {(calendarOnly||showShelves)&&feeds.map(feed=><section key={feed} className="tsugi-watch-shelf" data-ui="series-discovery-feed" data-feed={feed}>
      {calendarOnly?<><h3 className="tsugi-watch-calendar-heading">{labels[feed]}</h3>
        {!rows[feed]&&!errors.includes(feed)&&<p role="status" className="tsugi-watch-muted"><Trans>Loading schedule…</Trans></p>}
        <div className="tsugi-watch-calendar-list">{rows[feed]?.map(item=><button key={item.id} type="button" className="tsugi-watch-calendar-row" disabled={busy} onClick={()=>openTitle(item)}>
          <span className="tsugi-watch-calendar-art"><Artwork src={watchPosterSources(item,posterPattern)} alt=""/></span>
          <span><strong>{item.name}</strong>{item.releaseInfo&&<small>{item.releaseInfo.slice(0,4)}</small>}</span>
          <span className="tsugi-watch-text-action"><Trans>View series</Trans><MovieGlyph name="forward"/></span>
        </button>)}</div></>:<MediaRow contained shape="poster" title={labels[feed]} loading={!rows[feed]&&!errors.includes(feed)}>
        {rows[feed]?.map(item=><WatchPosterCard ratingItem={item} key={item.id} title={item.name} image={watchPosterSources(item,posterPattern)} itemType={t`Series`} disabled={busy} contextActions={cardActions?.(item)} onClick={()=>openTitle(item)}/>)}
      </MediaRow>}
      {errors.includes(feed)?<p className="tsugi-watch-muted"><Trans>TVmaze schedule unavailable.</Trans> <button className="tsugi-read-action" type="button" disabled={busy} onClick={()=>{setErrors([]);setRetry(n=>n+1);}}><Trans>Retry</Trans></button></p>:rows[feed]?.length===0?<p className="tsugi-watch-muted"><Trans>No mapped series in this schedule.</Trans></p>:null}
    </section>)}
    <p className="tsugi-watch-muted"><Trans>Series catalogues, schedules and search by <a href="https://www.tvmaze.com/" target="_blank" rel="noreferrer">TVmaze</a>. Discover shows a bounded sample of the provider catalogue. Only titles with a known IMDb identity are shown. Schedule listings do not guarantee a playable stream; playback uses your connected addons.</Trans></p>
  </section>;
}
