import { WatchPosterCard } from './watch-rating-badges';
import { SelectionGlide } from '@/components/shell/selection-glide';
import React from 'react';
import { useLingui } from '@lingui/react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { MediaRow } from '@/components/media/media-row';
import { DiscoverEditorial,DiscoverTile } from './discover-editorial';
import { Artwork } from '@/components/media/cards';
import { MovieGlyph } from '@/components/movie-icons';
import { CardContextMenu,type CardContextAction } from '@/components/media/card-context-menu';
import { watchPosterSources } from '@/lib/watch-poster-pattern';
import { loadTvmazeFeed,tvmazeScheduleKey,loadTvmazeCategories,diversifyTvmazeCategories,tvmazeHighlights,seriesCategories,type SeriesFeed,type SeriesCategory,type TvmazeGenreInfo,type TvmazeStatus,type TvmazeScheduleItem,type TvmazeEpisode } from '@/lib/hosts/shell/tvmaze';
import type { CatalogPage } from '@/lib/hosts/shell/stremio';

type Item=CatalogPage['items'][number];
const feeds:SeriesFeed[]=['streaming-today','streaming-tomorrow','broadcast-us','broadcast-gb','broadcast-ca','broadcast-au'];
const calendarFeeds:SeriesFeed[]=['broadcast-us','broadcast-gb','broadcast-ca','broadcast-au','streaming-today','streaming-tomorrow'];
const regions:Partial<Record<SeriesFeed,string>>={'broadcast-us':'US','broadcast-gb':'GB','broadcast-ca':'CA','broadcast-au':'AU'};
const scheduleClock=(episode:TvmazeEpisode|undefined,locale:string)=>{
  if(episode?.airstamp){
    const instant=new Date(episode.airstamp);
    const options:Intl.DateTimeFormatOptions={hour:'numeric',minute:'2-digit',timeZoneName:'short'};
    try{return new Intl.DateTimeFormat(locale,{...options,timeZone:episode.timezone}).format(instant);}
    catch{return new Intl.DateTimeFormat(locale,options).format(instant);}
  }
  return episode?.airtime;
};
function CalendarCard({item,busy,posterPattern,cardActions,openTitle,locale}:{item:TvmazeScheduleItem;busy:boolean;posterPattern?:string;cardActions?(item:Item):CardContextAction[];openTitle(item:Item):void;locale:string}){
  const actions=cardActions?.(item),queue=actions?.find(action=>action.id==='queue');
  const episode=item.episode;
  const time=scheduleClock(episode,locale);
  const title=item.name,runtime=episode?.runtime;
  const season=episode?.season?.toString().padStart(2,'0'),episodeNumber=episode?.number?.toString().padStart(2,'0');
  const number=season!==undefined&&episodeNumber!==undefined?t`S${season}E${episodeNumber}`:undefined;
  const details=[number,episode?.name].filter(Boolean).join(' · ')||item.releaseInfo?.slice(0,4);
  return <article className="tsugi-release-card" data-ui="release-calendar-card">
    <CardContextMenu title={item.name} actions={actions} disabled={busy}>
      <button type="button" className="tsugi-release-card-open" aria-label={t`View series: ${title}`} disabled={busy} onClick={()=>openTitle(item)}>
        <span className="tsugi-watch-calendar-art"><Artwork src={watchPosterSources(item,posterPattern)} alt=""/></span>
        <span className="tsugi-release-card-copy">
          <span className="tsugi-release-card-title"><strong title={item.name}>{item.name}</strong>{episode?.network&&<span className="tsugi-release-network" title={episode.network}>{episode.network}</span>}</span>
          {details&&<small className="tsugi-release-episode" title={details}>{details}</small>}
          {time&&<span className="tsugi-release-clock"><time dateTime={episode?.airstamp||episode?.airtime}>{time}</time></span>}
          <span className="tsugi-release-card-bottom">
            {runtime&&<small><MovieGlyph name="history"/><Trans>{runtime} min</Trans></small>}
            <span className="tsugi-release-view"><Trans>View series</Trans><MovieGlyph name="forward"/></span>
          </span>
        </span>
      </button>
    </CardContextMenu>
    {queue&&<button type="button" className="tsugi-release-queue" aria-label={queue.selected?t`Remove ${title} from queue`:t`Add ${title} to queue`} title={queue.label} aria-pressed={!!queue.selected} disabled={busy||queue.disabled} onClick={queue.run}><MovieGlyph name={queue.selected?'list':'add'}/></button>}
  </article>;
}

export function SeriesDiscovery({active,busy,posterPattern,cardActions,openTitle,profileId,refresh,notice,calendarOnly=false}:{refresh?:React.ReactNode;notice?:React.ReactNode;profileId:number;active:boolean;busy:boolean;posterPattern?:string;cardActions?(item:Item):CardContextAction[];openTitle(item:Item):void;calendarOnly?:boolean}){
  const {i18n}=useLingui();
  const [rows,setRows]=React.useState<Partial<Record<SeriesFeed,TvmazeScheduleItem[]>>>({});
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
      for(const feed of calendarOnly?calendarFeeds:feeds){
        if(controller.signal.aborted)return;
        try{
          const items=await loadTvmazeFeed(feed,controller.signal,calendarOnly);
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
  const regionLabels:Partial<Record<SeriesFeed,string>>={'broadcast-us':t`United States`,'broadcast-gb':t`United Kingdom`,'broadcast-ca':t`Canada`,'broadcast-au':t`Australia`};
  const dayLabel=new Intl.DateTimeFormat(i18n.locale,{weekday:'long',month:'short',day:'numeric'}).format(new Date());
  const tomorrow=new Date();tomorrow.setDate(tomorrow.getDate()+1);
  const nextDayLabel=new Intl.DateTimeFormat(i18n.locale,{weekday:'long',month:'short',day:'numeric'}).format(tomorrow);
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
    {calendarOnly&&<header className="tsugi-release-day"><h2><Trans>Today’s releases</Trans></h2><span><time>{dayLabel}</time></span></header>}
    {(calendarOnly||showShelves)&&(calendarOnly?calendarFeeds:feeds).map(feed=>{
      const items=rows[feed],failed=errors.includes(feed);
      const heading=calendarOnly?<div className="tsugi-release-region">{regions[feed]?<img src={`/reader-marks/languages/${regions[feed]}.svg`} alt="" width={28} height={21}/>:<span className="tsugi-release-global"><MovieGlyph name="tv"/></span>}<div><h3>{regionLabels[feed]||labels[feed]}</h3><small>{regions[feed]?t`Television schedule`:feed==='streaming-tomorrow'?nextDayLabel:t`Worldwide streaming releases`}</small></div></div>:undefined;
      return <section key={feed} className={calendarOnly?'tsugi-release-shelf':'tsugi-watch-shelf'} data-ui="series-discovery-feed" data-feed={feed}>
        {calendarOnly?<>{items?.length?<MediaRow contained animateCards={false} shape="wide" itemClass="tsugi-release-slide" header={heading} id={`release-${feed}`}>{items.map(item=><CalendarCard key={tvmazeScheduleKey(item)} item={item} locale={i18n.locale} {...shared}/>)}</MediaRow>:<>{heading}{!items&&!failed&&<p role="status" className="tsugi-watch-muted"><Trans>Loading schedule…</Trans></p>}</>}</>:<MediaRow contained shape="poster" title={labels[feed]} loading={!items&&!failed}>
          {items?.map(item=><WatchPosterCard ratingItem={item} key={item.id} title={item.name} image={watchPosterSources(item,posterPattern)} itemType={t`Series`} disabled={busy} contextActions={cardActions?.(item)} onClick={()=>openTitle(item)}/>)}
        </MediaRow>}
        {failed?<p className="tsugi-watch-muted"><Trans>TVmaze schedule unavailable.</Trans> <button className="tsugi-read-action" type="button" disabled={busy} onClick={()=>{setErrors([]);setRetry(n=>n+1);}}><Trans>Retry</Trans></button></p>:items?.length===0?<p className="tsugi-watch-muted"><Trans>No mapped series in this schedule.</Trans></p>:null}
      </section>;
    })}
    <p className="tsugi-watch-muted"><Trans>Series catalogues, schedules and search by <a href="https://www.tvmaze.com/" target="_blank" rel="noreferrer">TVmaze</a>. Discover shows a bounded sample of the provider catalogue. Only titles with a known IMDb identity are shown. Schedule listings do not guarantee a playable stream; playback uses your connected addons.</Trans></p>
  </section>;
}
