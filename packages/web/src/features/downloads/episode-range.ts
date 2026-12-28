import type { BaseItemDto, BaseItemDtoQueryResult } from '@/lib/jellyfin/types';

const PAGE=250;
const LIMIT=5000;

/** Preserve server episode order; do not silently select from an incomplete or repeated page. */
export async function fullEpisodeList(
  seriesId:string,
  get:(start:number,limit:number)=>Promise<BaseItemDtoQueryResult>,
):Promise<BaseItemDto[]>{
  const result:BaseItemDto[]=[];
  const seen=new Set<string>();
  let total:number|undefined;
  for(let start=0;;){
    const reply=await get(start,PAGE);
    const items=reply.Items??[];
    if(reply.StartIndex!=null&&reply.StartIndex!==start)throw Error('episode-page');
    if(reply.TotalRecordCount!=null){
      const count=reply.TotalRecordCount;
      if(!Number.isSafeInteger(count)||count<0||count>LIMIT||total!=null&&count!==total)throw Error('episode-count');
      total=count;
    }
    for(const entry of items){
      if(entry.Type!=='Episode'||!entry.Id||seen.has(entry.Id)||entry.SeriesId&&entry.SeriesId!==seriesId)throw Error('episode-identity');
      seen.add(entry.Id);result.push(entry);
    }
    start+=items.length;
    if(start>LIMIT||total!=null&&start>total)throw Error('episode-count');
    if(total!=null?start===total:items.length<PAGE)return result;
    if(!items.length||start>=LIMIT)throw Error('episode-page');
  }
}

export function episodeRange(episodes:BaseItemDto[],from:string,to:string):BaseItemDto[]{
  const a=episodes.findIndex(e=>e.Id===from),b=episodes.findIndex(e=>e.Id===to);
  return a<0||b<0?[]:episodes.slice(Math.min(a,b),Math.max(a,b)+1);
}
