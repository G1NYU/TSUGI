import { describe, expect, it, vi } from 'vitest';
import { eclipseAutoMixTracks, fetchEclipseRecommendations, fetchVerifiedRadioFallback, radioContinuation } from '../src/lib/music/suggestions';
import type { EclipseTrack } from '../src/lib/music/eclipse';

const seed:EclipseTrack={id:'seed',title:'架空の歌 - Fixture song',artist:'架空 Eve',duration:180};
const suggestion:EclipseTrack={id:'metadata',title:'星の歌 - Fixture stars',artist:'架空 Duo',duration:180,isrc:'JPABC2600001'};
const alternate:EclipseTrack={...suggestion,id:'alternate',title:'Fixture stars',artist:'Fixture Duo'};
const wrong:EclipseTrack={...alternate,id:'wrong',isrc:'JPABC2600002'};
const rows=(tracks:EclipseTrack[])=>({tracks,albums:[],artists:[],playlists:[]});
function source(tracks:EclipseTrack[]){return {search:vi.fn(async()=>rows(tracks))};}
describe('bounded AutoMix continuation',()=>{
  it('matches exact metadata on a second authorized addon only after the selected source misses',async()=>{
    const first=source([]),second=source([wrong]),third=source([alternate]);
    const result=await fetchEclipseRecommendations(first,seed,undefined,undefined,'A',undefined,'related',{
      deezer:async()=>[seed,suggestion],alternatives:[{id:'B',provider:second},{id:'C',provider:third}],
    });
    expect(first.search).toHaveBeenCalled();expect(second.search).toHaveBeenCalled();expect(third.search).toHaveBeenCalled();
    expect(result.tracks).toEqual([{...alternate,suggestionSourceId:'C'}]);
    expect(eclipseAutoMixTracks([{...seed,queueSourceId:'A'}],0,'A',seed.id,result.tracks)).toEqual([{...alternate,queueSourceId:'C',autoMix:true}]);
  });
  it('preserves selected-source hits and rejects unavailable or different recordings',async()=>{
    const first=source([{...suggestion,id:'owned'}]),other=source([alternate]);
    expect((await fetchEclipseRecommendations(first,seed,undefined,undefined,'A',undefined,'related',{deezer:async()=>[suggestion],alternatives:[{id:'B',provider:other}]})).tracks.map(row=>row.id)).toEqual(['owned']);
    expect(other.search).not.toHaveBeenCalled();
    expect((await fetchEclipseRecommendations(source([]),seed,undefined,undefined,'A',undefined,'related',{deezer:async()=>[suggestion],alternatives:[{id:'B',provider:source([wrong])}]})).tracks).toEqual([]);
  });
  it('only accepts YouTube artist search if the chosen seed is verified',async()=>{
    const same={...seed,id:'other',title:'Different verified song'};
    const unrelated={...same,id:'other-artist',artist:'Unrelated'};
    expect((await fetchVerifiedRadioFallback(source([same,unrelated]),seed)).tracks).toEqual([]);
    expect((await fetchVerifiedRadioFallback(source([seed,same,unrelated]),seed)).tracks).toEqual([same]);
  });
  it('follows an exact YouTube album link and rejects unrelated tracks',async()=>{
    const linked={...seed,album:'Fixture album',albumLink:{provider:'youtube-music' as const,kind:'album' as const,id:'MPREfixture123',title:'Fixture album'}};
    const next={...seed,id:'next',album:'Fixture album',title:'Next fixture'};
    const unrelated={...next,id:'unrelated',album:'Different release',title:'Different release track'};
    const provider={...source([]),detail:vi.fn(async()=>({id:'MPREfixture123',title:'Fixture album',tracks:[linked,next,unrelated],albums:[]}))};
    expect((await fetchVerifiedRadioFallback(provider,linked)).tracks).toEqual([next]);
    expect(provider.detail).toHaveBeenCalledWith({id:'MPREfixture123',title:'Fixture album',type:'album'},expect.any(AbortSignal));
  });
  it('keeps manual entries ahead, ignores duplicate IDs within the exact owner and does not cross alias IDs',()=>{
    const manual={...seed,id:'manual',title:'Queued manually',queueSourceId:'A'};
    const queue=[{...seed,queueSourceId:'A'},manual];
    const otherOwner={...alternate,id:'manual',suggestionSourceId:'B'};
    expect(eclipseAutoMixTracks(queue,0,'A',seed.id,[otherOwner,otherOwner],true)).toEqual([{...alternate,id:'manual',queueSourceId:'B',autoMix:true}]);
    expect(radioContinuation(queue,0,'A',seed.id,[manual,suggestion,suggestion],{automatic:true,enabled:true,shuffle:false,repeat:'off',prefill:true})).toEqual([{...suggestion,queueSourceId:'A'}]);
    expect(radioContinuation(queue,0,'A',seed.id,[suggestion],{automatic:true,enabled:false,shuffle:false,repeat:'off',prefill:true})).toEqual([]);
  });
  it('discards abandoned current-track requests',async()=>{
    const controller=new AbortController();controller.abort();
    await expect(fetchVerifiedRadioFallback(source([seed,suggestion]),seed,controller.signal)).rejects.toMatchObject({name:'AbortError'});
  });
});
