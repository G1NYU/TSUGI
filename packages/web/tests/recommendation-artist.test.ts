import { describe, expect, it, vi } from 'vitest';
import { recommendationArtistName, resolveRecommendationArtist } from '../src/lib/music/recommendation-artist';
import type { EclipseSearchResults, EclipseTrack } from '../src/lib/music/eclipse';

const track: EclipseTrack = {id:'recording',title:'Playing God',artist:'Polyphia',album:'Remember That You Will Die'};
const artist = (id: string, title = 'Polyphia') => ({ id, title, type: 'artist' as const });
const results = (partial: Partial<EclipseSearchResults> = {}): EclipseSearchResults =>
  ({tracks:[],artists:[],albums:[],playlists:[],...partial});
const signal = () => new AbortController().signal;

describe('artist navigation from music recommendations',()=>{
  it('uses the owner’s unique exact artist without looking elsewhere',async()=>{
    const owner={search:vi.fn(async()=>results({artists:[artist('artist:42'),artist('other','Polyphia Tribute')]}))};
    const fallback={search:vi.fn(async()=>results())};
    expect(await resolveRecommendationArtist(track,owner,fallback,signal())).toEqual({item:artist('artist:42'),metadata:false});
    expect(fallback.search).not.toHaveBeenCalled();
  });
  it('verifies fallback through a recording and the provider’s artist ID',async()=>{
    const owner={search:vi.fn(async()=>results({artists:[artist('first'),artist('second')]}))};
    const match={...track,id:'verified',artistLinks:[{provider:'youtube-music' as const,kind:'artist' as const,id:'UCfixture',title:'Polyphia'}]};
    const fallback={search:vi.fn(async()=>results({tracks:[match],artists:[artist('UCwrong')]}))};
    expect(await resolveRecommendationArtist(track,owner,fallback,signal())).toEqual({item:artist('UCfixture'),metadata:true});
    expect(await resolveRecommendationArtist({...track,album:'Different release'},owner,fallback,signal())).toBeUndefined();
  });
  it('does not open a same-name or uncorroborated fallback page',async()=>{
    const owner={search:vi.fn(async()=>results())};
    const fallback={search:vi.fn(async()=>results({artists:[artist('UCwrong')]}))};
    expect(await resolveRecommendationArtist(track,owner,fallback,signal())).toBeUndefined();
    expect(recommendationArtistName({...track,artist:'https://private.example'})).toBeUndefined();
  });
  it('ignores a response after cancellation without a second provider call',async()=>{
    const controller=new AbortController();
    const owner={search:vi.fn(async()=>{controller.abort();return results({artists:[artist('artist:42')]});})};
    const fallback={search:vi.fn(async()=>results())};
    expect(await resolveRecommendationArtist(track,owner,fallback,controller.signal)).toBeUndefined();
    expect(fallback.search).not.toHaveBeenCalled();
  });
});
