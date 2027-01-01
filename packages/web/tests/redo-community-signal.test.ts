import {describe,expect,it} from 'vitest';
import type {EngineSource} from '../src/lib/hosts/shell/reader-engines';
import {communitySignalIndex,parseCommunitySearchSnapshot,rankCommunitySources} from '../src/app/read/redo-community-signal';
const now=1798808400;
const fixture={region:'EU',generatedAt:now-600,fetchedAt:now-10,stale:false,sources:[{sourceId:'FIXTURE_A',stability:.95,samples:2},{sourceId:'FIXTURE_B',stability:.81,samples:50},{sourceId:'FIXTURE_C',stability:.95,samples:12},{sourceId:'FIXTURE_D',stability:.95,samples:21}]};
function source(id:string,name:string,desktopReadable=true):EngineSource{return {identity:{engine:'kotatsu-redo',kind:'source',id},name,lang:'en',displayName:null,supportsLatest:null,isConfigurable:null,contentWarning:null,desktopReadable};}
describe('optional community search signal',()=>{
  it('only accepts exact projected search fields, validates freshness and region, rejects duplicate IDs',()=>{
    const good=parseCommunitySearchSnapshot(fixture,'EU',now);
    expect(good.sources).toEqual(fixture.sources);
    for(const bad of [{...fixture,region:'NA'},{...fixture,generatedAt:now-86400},{...fixture,fetchedAt:now+1},{...fixture,extra:'https://private.invalid'},{...fixture,sources:[fixture.sources[0],fixture.sources[0]]},...[-.1,1.1,NaN,Infinity].map(stability=>({...fixture,sources:[{...fixture.sources[0],stability}]})),...[-1,0,1.5,2147483648].map(samples=>({...fixture,sources:[{...fixture.sources[0],samples}]})),{...fixture,sources:[{...fixture.sources[0],sourceId:'fixture_a'}]},{...fixture,sources:[{...fixture.sources[0],pages:true}]}])expect(()=>parseCommunitySearchSnapshot(bad,'EU',now)).toThrow();
  });
  it('ranks >=10 search probes by stability and tie sample count, not local reading health; unknowns stay after ranked',()=>{
    const rows=[source('FIXTURE_Z','Alpha'),source('FIXTURE_A','Beta'),source('FIXTURE_B','Gamma'),source('FIXTURE_C','Delta'),source('FIXTURE_D','Omega'),source('NO_SIGNAL','Aardvark'),source('FIXTURE_D','Unsupported',false)];
    const known=communitySignalIndex(parseCommunitySearchSnapshot(fixture,'EU',now),now);
    const ordered=rankCommunitySources(rows,known);
    expect(ordered.map(r=>r.name)).toEqual(['Omega','Delta','Gamma','Aardvark','Alpha','Beta','Unsupported']);
    expect(ordered[0]).toBe(rows[4]);expect(rows[0].name).toBe('Alpha');
    expect(ordered[0]).not.toHaveProperty('readable');
  });
  it('drops community score after hard 24h cutoff',()=>{
    const snapshot=parseCommunitySearchSnapshot(fixture,'EU',now);
    expect(communitySignalIndex(snapshot,fixture.generatedAt+86400).size).toBe(0);
    expect(communitySignalIndex(null,now).size).toBe(0);
  });
});
