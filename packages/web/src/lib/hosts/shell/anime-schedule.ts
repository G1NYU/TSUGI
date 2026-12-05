/** Tenrai's schedule is grouped by broadcast day in Japan, not stream release time. */
export const animeScheduleDays=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'] as const;
export type AnimeScheduleDay=typeof animeScheduleDays[number];
export function japanBroadcastDay(at=new Date()):AnimeScheduleDay {
  // eslint-disable-next-line lingui/no-unlocalized-strings -- Fixed locale and timezone for provider weekday keys.
  const day=new Intl.DateTimeFormat('en-US',{weekday:'long',timeZone:'Asia/Tokyo'}).format(at).toLowerCase();
  return animeScheduleDays.find(value=>value===day)??'sunday';
}
export function animeScheduleEndpoint(day:AnimeScheduleDay,page=1):string {
  return 'schedules?filter='+day+'&sfw=true&limit=25&page='+page;
}
type ScheduledAnime={id:string;name:string;airing?:boolean;broadcast?:{day:string;time:string;timezone:string}};
export function dailyBroadcasts<T extends ScheduledAnime>(items:T[],day:AnimeScheduleDay):T[] {
  const result=new Map<string,T>();
  for(const item of items){
    const broadcast=item.broadcast,sourceDay=broadcast?.day.toLowerCase();
    if(item.airing!==true||!broadcast||!/^([01]\d|2[0-3]):[0-5]\d$/.test(broadcast.time)||(sourceDay!==day&&sourceDay!==day+'s'))continue;
    if(!result.has(item.id))result.set(item.id,item);
  }
  return [...result.values()].sort((a,b)=>a.broadcast!.time.localeCompare(b.broadcast!.time)||a.name.localeCompare(b.name));
}
