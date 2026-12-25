import type { BaseItemDto } from './jellyfin/types';
import type { ResumeRow, ResumeTarget } from './up-next';

export type AioResumeTarget = Extract<ResumeTarget, {kind:'aio'}>;
export type AioResumeScope = {base:string;userId:string};

const validId = (value:unknown):value is string => typeof value==='string' && /^[a-zA-Z0-9_-]{1,256}$/.test(value);
const position = (value:unknown) => typeof value==='number' && Number.isSafeInteger(value) && value>0 ? Math.floor(value/10000) : 0;
const title = (value:unknown) => typeof value==='string' ? value.trim().slice(0,1000) : '';
const date = (value:unknown) => typeof value==='string' ? Date.parse(value)||0 : 0;

/** Only server-issued exact item/episode IDs, genuine saved position and genuine
 * next-up items. A partial title takes precedence over that series' next episode. */
export function aioResumeItems(scope:AioResumeScope, resume:BaseItemDto[] = [], next:BaseItemDto[] = []):{row:ResumeRow;item:BaseItemDto}[] {
  const seen=new Set<string>();
  const items:{row:ResumeRow;item:BaseItemDto}[]=[];
  for(const [list,resumable] of [[resume,true],[next,false]] as const) {
    for(const item of Array.isArray(list)?list.slice(0,24):[]) {
      if(!item||!validId(item.Id)||!['Movie','Episode'].includes(item.Type??'')||item.UserData?.Played===true)continue;
      const mediaType=item.Type as 'Movie'|'Episode';
      if(mediaType==='Episode'&&!validId(item.SeriesId))continue;
      if(mediaType==='Movie'&&!resumable)continue;
      const positionMs=position(item.UserData?.PlaybackPositionTicks);
      if(resumable&&!positionMs||!resumable&&positionMs)continue;
      const durationMs=position(item.RunTimeTicks);
      if(resumable&&durationMs>0&&positionMs>=durationMs)continue;
      const name=title(mediaType==='Episode'?item.SeriesName:item.Name)||title(item.Name);
      if(!name||seen.has(item.Id)||item.SeriesId&&seen.has(item.SeriesId))continue;
      seen.add(item.Id);
      if(item.SeriesId)seen.add(item.SeriesId);
      const episode=mediaType==='Episode'&&Number.isInteger(item.IndexNumber)?'E'+String(item.IndexNumber).padStart(2,'0'):'';
      const season=episode&&Number.isInteger(item.ParentIndexNumber)?'S'+String(item.ParentIndexNumber).padStart(2,'0'):'';
      const subtitle=mediaType==='Episode'?[season+episode,title(item.Name)].filter(Boolean).join(' · '):item.ProductionYear?String(item.ProductionYear):'';
      const extension=item as BaseItemDto&{aiostreams?:{showWatchedAt?:unknown}};
      const watched=date(extension.aiostreams?.showWatchedAt)||date(item.UserData?.LastPlayedDate);
      const aired=date(item.PremiereDate);
      const at=resumable?date(item.UserData?.LastPlayedDate)||watched:watched&&Math.max(watched,Math.min(aired,Date.now()));
      items.push({item,row:{target:{kind:'aio',...scope,itemId:item.Id,mediaType,
        seriesId:mediaType==='Episode'&&validId(item.SeriesId)?item.SeriesId:undefined,
        seasonId:mediaType==='Episode'&&validId(item.SeasonId)?item.SeasonId:undefined,resumable},
        title:name,subtitle,at,available:true,
        positionMs:resumable?positionMs:undefined,durationMs:durationMs||undefined,
        progress:resumable&&durationMs?positionMs/durationMs:undefined}});
    }
  }
  return items.sort((a,b)=>b.row.at-a.row.at);
}
