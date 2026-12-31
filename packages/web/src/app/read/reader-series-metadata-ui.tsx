import { useState } from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { ProviderMark, providerMarkId } from '@/components/provider-mark';
import { TsugiIcon } from '@/components/tsugi-icons';
import mangaBakaSeriesMark from '@/assets/design/reader-providers/mangabaka.webp';
import type { ReaderSeriesMetadata, ReaderMetadataProvider } from './series-metadata';

export function seriesProviderName(provider:ReaderMetadataProvider){return provider==='mal'?'MAL':provider==='anilist'?'AniList':'MangaBaka';}
export function SeriesProviderLabel({label}:{label:string}){
  return <span className="reader-series-provider-label">{label==='MangaBaka'?<img src={mangaBakaSeriesMark} alt="" aria-hidden/>:providerMarkId(label)?<ProviderMark provider={label}/>:<TsugiIcon name="file" aria-hidden/>}<span>{label}</span></span>;
}
export function seriesStatus(value?:string){
  switch(value){
    case 'Publishing':case 'RELEASING':return {text:t({id:'Series releasing',message:'Releasing'}),tone:'releasing'};
    case 'Finished':case 'FINISHED':return {text:t({id:'Series finished',message:'Finished'}),tone:'finished'};
    case 'Not yet published':case 'NOT_YET_RELEASED':return {text:t({id:'Series upcoming',message:'Upcoming'}),tone:'upcoming'};
    case 'On Hiatus':case 'HIATUS':return {text:t({id:'Series hiatus',message:'Hiatus'}),tone:'hiatus'};
    case 'Discontinued':return {text:t({id:'Series discontinued',message:'Discontinued'}),tone:'cancelled'};
    case 'CANCELLED':return {text:t({id:'Series cancelled',message:'Cancelled'}),tone:'cancelled'};
  }
}
export function seriesRating(record:ReaderSeriesMetadata){return record.rating?`${record.rating.value}/${record.rating.scale}`:undefined;}
export function seriesCountry(code:string){
  try{return new Intl.DisplayNames(undefined,{type:'region'}).of(code)||code;}catch{return code;}
}
export function seriesFormat(value?:string){
  if(!value)return undefined;
  switch(value.toLowerCase().replace('_','-')){
    case 'manga':return t({id:'Manga',message:'Manga'});
    case 'manhwa':return t({id:'Manhwa',message:'Manhwa'});
    case 'manhua':return t({id:'Manhua',message:'Manhua'});
    case 'one-shot':case 'one shot':return t({id:'One-shot',message:'One-shot'});
    case 'doujinshi':return t({id:'Doujinshi',message:'Doujinshi'});
    case 'oel':return 'OEL';
  }
}
export function SeriesRatings({records}:{records:ReaderSeriesMetadata[]}){
  const ratings=records.filter(row=>row.rating);
  if(!ratings.length)return null;
  return <div className="reader-series-ratings" aria-label={t({id:'Publication ratings',message:'Publication ratings'})}>
    {ratings.slice(0,2).map(row=><a href={row.page} key={row.provider} target="_blank" rel="noopener noreferrer"><SeriesProviderLabel label={seriesProviderName(row.provider)}/><strong><span aria-hidden>★ </span>{seriesRating(row)}</strong></a>)}
  </div>;
}
export function SeriesMetadataExtras({records,status,title}:{records:ReaderSeriesMetadata[];status:'idle'|'loading'|'ready';title:string}){
  if(status==='idle')return null;
  if(status==='loading')return <p role="status" className="reader-series-metadata-status"><Trans>Finding catalogue details…</Trans></p>;
  if(!records.length)return <p role="status" className="reader-series-metadata-status"><Trans>No verified catalogue details</Trans></p>;
  const ratings=records.filter(row=>row.rating);
  const aliases=records.find(row=>row.aliases.some(alias=>alias.normalize('NFKC').toLowerCase()!==title.normalize('NFKC').toLowerCase()));
  const themeRecord=records.find(row=>row.provider==='anilist'&&row.themes.length)||records.find(row=>row.themes.length);
  const serializationRecord=records.find(row=>row.serializations.length);
  const related=records.find(row=>row.related.length);
  return <div data-ui="series-catalogue-details">
    {!!ratings.length&&<section className="reader-series-details"><h3><TsugiIcon name="heart" aria-hidden/><Trans>Community ratings</Trans></h3><div className="reader-series-score-grid">{ratings.map(row=><div key={row.provider}><SeriesProviderLabel label={seriesProviderName(row.provider)}/><strong>{seriesRating(row)}</strong></div>)}</div></section>}
    {aliases&&<section className="reader-series-details"><h3><Trans>Alternate titles</Trans><span className="reader-series-data-provider">{seriesProviderName(aliases.provider)}</span></h3><ul className="reader-series-aliases">{aliases.aliases.filter(alias=>alias.normalize('NFKC').toLowerCase()!==title.normalize('NFKC').toLowerCase()).slice(0,5).map(alias=><li key={alias}><bdi>{alias}</bdi></li>)}</ul></section>}
    {themeRecord&&<section className="reader-series-details"><h3><Trans>Themes</Trans><span className="reader-series-data-provider">{seriesProviderName(themeRecord.provider)}</span></h3><div className="reader-series-themes">{themeRecord.themes.map(theme=><span key={theme}>{theme}</span>)}</div></section>}
    {serializationRecord&&<section className="reader-series-details"><h3><Trans>Serialization</Trans><span className="reader-series-data-provider">{seriesProviderName(serializationRecord.provider)}</span></h3><p className="reader-series-publishers">{serializationRecord.serializations.join(' · ')}</p></section>}
    {related&&<section className="reader-series-details"><h3><TsugiIcon name="migrate" aria-hidden/><Trans>Related series</Trans><span className="reader-series-data-provider">{seriesProviderName(related.provider)}</span></h3>{[...new Map(related.related.map(row=>[JSON.stringify([row.page,row.relation]),row])).values()].map(row=><a href={row.page} target="_blank" rel="noopener noreferrer" className="reader-series-related" key={row.page+row.relation}><span>{row.title}</span><small>{row.relation.replaceAll('_',' ').toLowerCase()}</small></a>)}</section>}
    <div className="reader-series-provider">{records.map(row=><a key={row.provider} href={row.page} target="_blank" rel="noopener noreferrer"><SeriesProviderLabel label={seriesProviderName(row.provider)}/><TsugiIcon name="right" aria-hidden/></a>)}</div>
  </div>;
}

export function SeriesSynopsis({text}:{text:string}) {
  const [expanded,setExpanded] = useState(false);
  return <>
    <h3><Trans id="About this story">About this story</Trans></h3>
    {text ? <div className="yomi-series-synopsis">
      <p className="whitespace-pre-wrap">{expanded || text.length<=650 ? text : text.slice(0,650)+'…'}</p>
      {text.length > 650 && <button className="tsugi-library-action mt-2" onClick={() => setExpanded(!expanded)}>{expanded ? t({ id: "Show less", message: "Show less" }) : t({ id: "Read more", message: "Read more" })}</button>}
    </div> : <p className="text-sm text-[--tsugi-muted]"><Trans id="No synopsis is available from this source.">No synopsis is available from this source.</Trans></p>}
  </>;
}

export function SeriesReadingProgress({read,total,knownOnly=false}:{read:number;total:number;knownOnly?:boolean}) {
  const percent=total?(knownOnly?Math.floor(read/total*100):Math.round(read/total*100)):0;
  return <section className="reader-series-progress"><h3><TsugiIcon name="history" aria-hidden/>{knownOnly?<Trans id="Known reading progress">Known reading progress</Trans>:<Trans id="Reading progress">Reading progress</Trans>}</h3><div><strong>{read}<small> / {total}</small></strong><span>{knownOnly?'≥ ':''}{percent}%</span></div><progress value={read} max={Math.max(1,total)} aria-label={t({id:'Chapter reading progress',message:'Chapter reading progress'})}/>{knownOnly?<p><Trans id="Only opened and saved chapter progress is available.">Only opened and saved chapter progress is available.</Trans></p>:<p>{total-read} <Trans id="unread chapters">unread chapters</Trans></p>}</section>;
}
