import {describe,expect,it,vi} from 'vitest';
import {episodeRange,fullEpisodeList} from '../src/features/downloads/episode-range';
import type {BaseItemDto} from '../src/lib/jellyfin/types';

const episodes:BaseItemDto[]=Array.from({length:505},(_,i)=>({Id:'ep-'+i,Type:'Episode',SeriesId:'show',ParentIndexNumber:i<300?1:2,IndexNumber:i<300?i+1:i-299}));
describe('episode download ranges',()=>{
  it('reads every server page and preserves actual IDs across seasons',async()=>{
    const get=vi.fn(async(start:number,limit:number)=>({Items:episodes.slice(start,start+limit),StartIndex:start,TotalRecordCount:episodes.length}));
    expect(await fullEpisodeList('show',get)).toEqual(episodes);
    expect(get.mock.calls).toEqual([[0,250],[250,250],[500,250]]);
    expect(episodeRange(episodes,'ep-301','ep-298').map(e=>e.Id)).toEqual(['ep-298','ep-299','ep-300','ep-301']);
    expect(episodeRange(episodes,'ep-301','ep-301')).toEqual([episodes[301]]);
    expect(episodeRange(episodes,'missing','ep-301')).toEqual([]);
  });
  it('rejects repeated, incomplete and foreign-identity pages rather than guessing',async()=>{
    const repeat=()=>Promise.resolve({Items:episodes.slice(0,250),TotalRecordCount:505});
    await expect(fullEpisodeList('show',repeat)).rejects.toThrow('episode-identity');
    await expect(fullEpisodeList('show',async()=>({Items:[],TotalRecordCount:1}))).rejects.toThrow('episode-page');
    await expect(fullEpisodeList('show',async()=>({Items:[{...episodes[0],SeriesId:'other'}],TotalRecordCount:1}))).rejects.toThrow('episode-identity');
    await expect(fullEpisodeList('show',async()=>({Items:[],TotalRecordCount:6000}))).rejects.toThrow('episode-count');
  });
});
