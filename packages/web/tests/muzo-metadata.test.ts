import { afterEach, describe, expect, it, vi } from 'vitest';
import { muzoMetadataRadio, parseMuzoAutoqueue, supportsMuzoMetadata, MUZO_METADATA_CREDIT } from '../src/lib/music/muzo-metadata';
import { providerFor } from '../src/lib/music/providers';
import { readMusicSources, saveMusicSources, type MusicConnection } from '../src/lib/music/connections';
import { fetchEclipseRecommendations, eclipseAutoMixTracks } from '../src/lib/music/suggestions';
import type { EclipseTrack } from '../src/lib/music/eclipse';

afterEach(()=>vi.unstubAllGlobals());
// Authored placeholders, not actual recordings, accounts or credentials.
const placeholder='muzo_live_'+'a'.repeat(48);
const manifest={id:'in.kouzu.muzo.addon',name:'Muzo Data fixture',version:'2.0.0',resources:['search','stream','lyrics']};
let sequence=0;
const connection=(enabled=false):MusicConnection=>({
  id:'fixture-owner-'+(++sequence),kind:'eclipse',url:'https://data.kouzu.in/addon/'+placeholder+'/manifest.json',
  manifest,...(enabled?{muzoMetadata:true as const}:{})
});
const seed:EclipseTrack={id:'AudioSeed01',title:'Original authored song',artist:'Original artist',duration:180,recordingType:'song',isrc:'JPABC2600001'};
const next:EclipseTrack={id:'AudioNext01',title:'Different authored track',artist:'Original artist',duration:185,recordingType:'song',isrc:'JPABC2600002'};
const rows=(tracks:EclipseTrack[])=>({tracks,albums:[],artists:[],playlists:[]});
const radio=()=>({count:6,tracks:[
  {...seed,type:'song'},
  {id:'VideoSeed01',title:seed.title,artist:seed.artist,recordingType:'video',type:'video',duration:195},
  {...next,type:'song',streamURL:'https://fixture.invalid/must-never-be-used'},
  {...next,type:'song'},
  {id:'OtherNext01',videoId:'Different01',title:'Conflicting ID',artist:'Original artist',type:'song'},
  {id:'Unknown0001',title:'Ambiguous item',artist:'Original artist'}
]});
describe('Explicit Muzo metadata preference (authored fixtures only)',()=>{
  it('does not infer Muzo from a display name, other host, stale URL, generic radio resource, or opt-out',async()=>{
    const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
    const ordinary={...connection(),manifest:{...manifest,id:'generic',name:'Muzo Data',resources:['search','stream','radio']},url:'https://provider.invalid/manifest.json'};
    expect(supportsMuzoMetadata(ordinary)).toBe(false);expect(providerFor(ordinary).radio).toBeUndefined();expect(providerFor(ordinary).metadataRadio).toBeUndefined();
    expect(providerFor(connection()).metadataRadio).toBeUndefined();
    expect((await muzoMetadataRadio(connection(),seed,undefined,fetch)).status).toBe('unavailable');
    expect(supportsMuzoMetadata({...connection(true),url:'https://data.kouzu.in.example/addon/'+placeholder+'/manifest.json'})).toBe(false);
    expect(supportsMuzoMetadata({...connection(true),url:connection().url+'?token=fixture'})).toBe(false);
    expect(supportsMuzoMetadata({...connection(true),url:'https://data.kouzu.in/addon/opaque-config/manifest.json'})).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('persists only explicit per-addon preference with the existing remembered source, no second key',()=>{
    const values=new Map<string,string>();
    vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)});
    saveMusicSources(true,[connection(true)]);
    expect(readMusicSources()[0].muzoMetadata).toBe(true);
    const saved=[...values.values()].join('');
    expect(saved.split(placeholder).length-1).toBe(1);
    saveMusicSources(true,[connection(false)]);expect(readMusicSources()[0].muzoMetadata).toBeUndefined();
    saveMusicSources(false,[connection(true)]);expect(readMusicSources()).toEqual([]);
  });
  it('uses one bounded metered request after a free fresh manifest, exact owner IDs, never a stream or duplicate lookup',async()=>{
    const source=connection(true);
    const fetch=vi.fn().mockResolvedValueOnce(Response.json(manifest)).mockResolvedValueOnce(Response.json(radio(),{headers:{'X-RateLimit-Cost':'0.25','X-RateLimit-Remaining':'99.75'}}));
    vi.stubGlobal('fetch',fetch);
    const provider=providerFor(source);
    const suggestions=await fetchEclipseRecommendations(provider,seed,undefined,undefined,source.id,undefined,'related',{});
    expect(suggestions.tracks).toEqual([next]);
    expect(suggestions.muzoMetadata).toEqual({status:'used',remaining:99.75});
    const queue=eclipseAutoMixTracks([{...seed,queueSourceId:source.id}],0,source.id,seed.id,suggestions.tracks);
    expect(queue).toEqual([{...next,queueSourceId:source.id,autoMix:true}]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][0]).toBe(source.url);
    const url=new URL(fetch.mock.calls[1][0]);
    expect(url.origin).toBe('https://data.kouzu.in');expect(url.pathname).toBe('/api/v1/ytm/autoqueue');
    expect([...url.searchParams]).toEqual([['id',seed.id],['limit','8'],['includeSeed','false']]);
    expect(fetch.mock.calls[1][1]).toMatchObject({method:'GET',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',headers:{'X-API-Key':placeholder}});
    expect(JSON.stringify(suggestions)).not.toContain(placeholder);
    expect(JSON.stringify(suggestions)).not.toContain('must-never-be-used');
    expect(MUZO_METADATA_CREDIT).toBe(0.25);
    // Warm repeat across provider factory instances reuses the bounded session result.
    expect((await fetchEclipseRecommendations(providerFor(source),seed,undefined,undefined,source.id,undefined,'related',{})).tracks).toEqual([next]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('stops at a missing manifest before metering and will not expose raw private errors',async()=>{
    const source=connection(true),fetch=vi.fn().mockResolvedValue(new Response(null,{status:404}));
    expect((await muzoMetadataRadio(source,seed,undefined,fetch)).status).toBe('unavailable');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((await muzoMetadataRadio(source,seed,undefined,fetch)).status).toBe('unavailable');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([[403,'access-denied'],[429,'rate-limited'],[401,'access-denied']] as const)('reports HTTP %s, no paid retry or primary search',async(status,label)=>{
    const source=connection(true),fetch=vi.fn().mockResolvedValueOnce(Response.json(manifest)).mockResolvedValueOnce(new Response(null,{status}));
    vi.stubGlobal('fetch',fetch);
    const suggestion=await fetchEclipseRecommendations(providerFor(source),seed,undefined,undefined,source.id,undefined,'related',{});
    expect(suggestion.tracks).toEqual([]);expect(suggestion.muzoMetadata?.status).toBe(label);
    expect((await muzoMetadataRadio(source,next,undefined,fetch)).status).toBe(label);expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('reserves an ambiguously billed request before dispatch, even if caller aborts and reconstructs its connection',async()=>{
    const source=connection(true),controller=new AbortController();
    const fetch=vi.fn().mockResolvedValueOnce(Response.json(manifest)).mockImplementationOnce(async(_url:string,init:RequestInit)=>
      new Promise<Response>((_resolve,reject)=>init.signal?.addEventListener('abort',()=>reject(new DOMException('','AbortError')),{once:true})));
    const task=muzoMetadataRadio(source,seed,controller.signal,fetch).catch(e=>e);
    await vi.waitFor(()=>expect(fetch).toHaveBeenCalledTimes(2));
    controller.abort();expect(await task).toMatchObject({name:'AbortError'});
    const restored={...source};
    expect((await muzoMetadataRadio(restored,seed,undefined,fetch)).status).toBe('unavailable');
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('keeps rate/auth blocks through ordinary reconstructed or toggled connection objects',async()=>{
    const source=connection(true),fetch=vi.fn().mockResolvedValueOnce(Response.json(manifest)).mockResolvedValueOnce(new Response(null,{status:429}));
    expect((await muzoMetadataRadio(source,seed,undefined,fetch)).status).toBe('rate-limited');
    const {muzoMetadata:_,...off}=source;
    expect((await muzoMetadataRadio(off,next,undefined,fetch)).status).toBe('unavailable');
    expect((await muzoMetadataRadio({...source},next,undefined,fetch)).status).toBe('rate-limited');
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('refuses changed quota cost and rejects a malformed or video-only response',async()=>{
    const source=connection(true),fetch=vi.fn().mockResolvedValueOnce(Response.json(manifest)).mockResolvedValueOnce(Response.json(radio(),{headers:{'X-RateLimit-Cost':'1'}}));
    expect((await muzoMetadataRadio(source,seed,undefined,fetch)).status).toBe('cost-changed');
    expect((await muzoMetadataRadio(source,next,undefined,fetch)).status).toBe('cost-changed');expect(fetch).toHaveBeenCalledTimes(2);
    expect(parseMuzoAutoqueue({tracks:[
      {id:'VideoSeed01',title:'Authored video',artist:'Original artist',type:'video'},
      {id:'AlbumWrong1',title:'Contradictory album',artist:'Original artist',type:'album',recordingType:'song'},
      {id:'InvalidFlag',title:'Contradictory item',artist:'Original artist',type:'track',isSongItem:false}
    ]},seed.id)).toEqual([]);
    expect(()=>parseMuzoAutoqueue({tracks:[],count:1},seed.id)).toThrow('Invalid Muzo radio count');
  });
  it('uses another authorized owner after a Muzo quota stop, without any further Muzo or stream request',async()=>{
    const source=connection(true),fetch=vi.fn().mockResolvedValueOnce(Response.json(manifest)).mockResolvedValueOnce(new Response(null,{status:429}));
    vi.stubGlobal('fetch',fetch);
    const alternate={...next,id:'other-owner'};
    const other={search:vi.fn(async()=>rows([alternate]))};
    const suggestions=await fetchEclipseRecommendations(providerFor(source),seed,undefined,undefined,source.id,undefined,'related',{
      deezer:async()=>[next],alternatives:[{id:'authorized-peer',provider:other}],
    });
    expect(suggestions.muzoMetadata?.status).toBe('rate-limited');
    expect(suggestions.tracks).toEqual([{...alternate,suggestionSourceId:'authorized-peer'}]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('Declared generic Eclipse metadata priority',()=>{
  it('does not invent an automatic detail, catalog or radio request when not declared',async()=>{
    const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
    const source:MusicConnection={id:'11111111-2222-4333-8444-555555555555',url:'https://provider.invalid/manifest.json',manifest:{id:'generic',name:'Generic',version:'1',resources:['search','stream','radio','metadata']}};
    const provider=providerFor(source);
    expect(provider.catalogueDetails).toBe(false);
    expect(provider.radio).toBeUndefined();expect(provider.metadataRadio).toBeUndefined();
    const detail=vi.fn(provider.detail), search=vi.fn(async()=>rows([seed,next]));
    const known={...seed,artistLinks:[{provider:'eclipse' as const,sourceId:source.id,kind:'artist' as const,id:'artist-1',title:seed.artist}]};
    await fetchEclipseRecommendations({...provider,detail,search},known,undefined,undefined,source.id,undefined,'related');
    expect(detail).not.toHaveBeenCalled();
    await expect(provider.catalog({id:'invented',type:'track',name:'Invented'})).rejects.toThrow('not declared');
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([[['search','stream','album']],[['search','stream']]])('keeps explicit legacy owned detail navigation with %j',async(resources)=>{
    const source:MusicConnection={id:'11111111-2222-4333-8444-555555555555',url:'https://provider.invalid/manifest.json',manifest:{id:'generic',name:'Generic',version:'1',resources}};
    const fetch=vi.fn(async(_input:RequestInfo|URL)=>Response.json({id:'album-1',title:'Original album',artist:seed.artist,tracks:[seed]}));
    vi.stubGlobal('fetch',fetch);
    const provider=providerFor(source);
    expect(provider.catalogueDetails).toBe(false);
    const result=await provider.detail({id:'album-1',type:'album',title:'Original album'});
    expect(result.id).toBe('album-1');
    expect(result.tracks[0].albumLink).toMatchObject({provider:'eclipse',sourceId:source.id,id:'album-1'});
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(String(fetch.mock.calls[0]?.[0])).toBe('https://provider.invalid/album/album-1');
  });
  it('uses explicitly declared source-owned artist detail before external radio',async()=>{
    const known={...seed,artistLinks:[{provider:'eclipse' as const,sourceId:'owner',kind:'artist' as const,id:'artist-1',title:seed.artist}]};
    const own={catalogueDetails:true,search:vi.fn(async()=>rows([])),detail:vi.fn(async()=>({id:'artist-1',title:seed.artist,tracks:[next],albums:[]}))};
    const deezer=vi.fn(async()=>[next]);
    const metadata={search:vi.fn(async()=>rows([seed])),radio:vi.fn(async()=>[next])};
    const found=await fetchEclipseRecommendations(own,known,metadata,undefined,'owner',undefined,'related',{deezer});
    expect(found).toEqual({kind:'artist',tracks:[next]});expect(own.detail).toHaveBeenCalledTimes(1);
    expect(deezer).not.toHaveBeenCalled();expect(metadata.search).not.toHaveBeenCalled();expect(metadata.radio).not.toHaveBeenCalled();
  });
});

it('reserves the final global billing slot atomically after simultaneous free manifests',async()=>{
  // Separate authored module session; no live service, clock or user data.
  vi.resetModules();
  const {muzoMetadataRadio:lookup}=await import('../src/lib/music/muzo-metadata');
  let paid=0,freeAtBarrier=0,barrier=false;
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const request=vi.fn(async(input:RequestInfo|URL)=>{
    const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
    if(new URL(url).pathname.endsWith('/manifest.json')){
      if(barrier){freeAtBarrier++;await gate;}
      return Response.json(manifest);
    }
    paid++;return Response.json({tracks:[],count:0},{headers:{'X-RateLimit-Cost':'0.25'}});
  });
  const owners=Array.from({length:4},()=>connection(true));
  for(let i=0;i<255;i++){
    const exact={...seed,id:'Seed'+String(i).padStart(7,'0')};
    expect((await lookup(owners[Math.floor(i/64)]!,exact,undefined,request)).status).toBe('empty');
  }
  expect(paid).toBe(255);barrier=true;
  const a=lookup(connection(true),{...seed,id:'RaceSeed001'},undefined,request);
  const b=lookup(connection(true),{...seed,id:'RaceSeed002'},undefined,request);
  await vi.waitFor(()=>expect(freeAtBarrier).toBe(2));
  release();
  const outcomes=await Promise.all([a,b]);
  expect(outcomes.map(x=>x.status).sort()).toEqual(['empty','unavailable']);
  expect(paid).toBe(256);
});
