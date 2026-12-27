import {describe,expect,it} from 'vitest';
import {aioResumeItems} from '../src/lib/aio-resume';
import {homeResumeRows,upNextRows,type ResumeRow} from '../src/lib/up-next';
import type {BaseItemDto} from '../src/lib/jellyfin/types';

const scope={base:'https://fixture.invalid/aio',userId:'profile-one'};
const partial:BaseItemDto={Id:'ep-2',Type:'Episode',SeriesId:'series-1',SeasonId:'season-3',SeriesName:'Series title',Name:'Episode two',ParentIndexNumber:3,IndexNumber:2,RunTimeTicks:1200000000,UserData:{PlaybackPositionTicks:420000000,LastPlayedDate:'2026-12-25T18:00:00Z',Played:false}};
const next:BaseItemDto={...partial,Id:'ep-3',Name:'Episode three',IndexNumber:3,UserData:{PlaybackPositionTicks:0,Played:false}};
const other:BaseItemDto={...next,Id:'ep-other',SeriesId:'series-2',SeriesName:'Other show'};
describe('AIO Main Home resume projection',()=>{
  it('uses the exact partially watched episode and excludes its duplicate next-up row',()=>{
    const items=aioResumeItems(scope,[partial],[next,other]);
    expect(items.map(x=>x.row.title)).toEqual(['Series title','Other show']);
    expect(items[0].row).toMatchObject({title:'Series title',subtitle:'S03E02 · Episode two',progress:.35,positionMs:42000,durationMs:120000,
      target:{kind:'aio',base:scope.base,userId:scope.userId,itemId:'ep-2',seriesId:'series-1',seasonId:'season-3',resumable:true}});
    expect(items[1].row.target).toMatchObject({itemId:'ep-other',resumable:false});
    expect(items[1].row.progress).toBeUndefined();
  });
  it('does not revive completed, malformed, live or unsupported entries',()=>{
    expect(aioResumeItems(scope,[{...partial,Id:'bad/path'}, {...partial,SeriesId:undefined}, {...partial,UserData:{Played:true,PlaybackPositionTicks:42}}, {...partial,Type:'TvChannel'}, {...partial,UserData:{PlaybackPositionTicks:0}}, {...partial,UserData:{PlaybackPositionTicks:1200000000}}],[])).toEqual([]);
  });
  it('retains the current Music player, paused AIO title and Reader in three Home slots',()=>{
    const [aio]=aioResumeItems(scope,[partial],[]);
    const row=(id:string,at:number,current=false):ResumeRow=>({target:{kind:'music',sourceId:'music',trackId:id},title:id,subtitle:'',available:true,at,current,playing:current});
    const read:ResumeRow={target:{kind:'manga',mangaId:1,chapterId:2,title:'Manga',chapter:'Two'},title:'Manga',subtitle:'',at:10,available:true};
    const music=[row('current',0,true),row('recent',Date.now()),row('other',Date.now()-1)];
    const all=upNextRows([...music,aio.row,read]);
    expect(all).toContain(aio.row);
    expect(homeResumeRows(all)).toEqual([music[0],aio.row,read]);
    expect(homeResumeRows(all,'vault')).toEqual([music[0],aio.row,read]);
    expect(homeResumeRows(all,'read')).toEqual([read,music[0],aio.row]);
    expect(homeResumeRows(all,'video')).toEqual([aio.row,music[0],read]);
    const paused={...music[0],playing:false,at:Date.now()+1};
    const inactive=upNextRows([paused,...music.slice(1),aio.row,read]);
    expect(homeResumeRows(inactive)).toEqual([aio.row,read,paused]);
  });
});
