import {describe,it,expect,vi} from 'vitest';
import {checkedRedoInventory,checkedRedoResults,redoSearchCandidates,REDO_GLOBAL_LIMIT} from '../src/app/read/redo-global-search';
import type {EngineSource,EngineSourceInventory,EngineCatalogue} from '../src/lib/hosts/shell/reader-engines';
import type {SavedRedoSource} from '../src/app/read/redo-source-preferences';
const revision='a'.repeat(40), binding='b'.repeat(64),repository='https://github.com/Kotatsu-Redo/kotatsu-parsers-redo';
function source(id:string,search?:boolean,lang='en'):EngineSource{return {identity:{engine:'kotatsu-redo',kind:'source',id},name:id,lang,displayName:null,supportsLatest:null,isConfigurable:null,contentWarning:null,sourceBinding:binding,desktopReadable:true,supportsSearch:search};}
function choice(s:EngineSource):SavedRedoSource{return {engine:'kotatsu-redo',repository,revision,id:s.identity.id,binding,name:s.name,lang:s.lang};}
const A=source('FIXTURE_A',true),B=source('FIXTURE_B',true),C=source('FIXTURE_C',false),D=source('FIXTURE_D'),E=source('FIXTURE_E',true,'fr');
function inventory(nodes:EngineSource[]):EngineSourceInventory{const healthRuntime='d'.repeat(64);const health=JSON.stringify({receipts:nodes.map(row=>({sourceId:row.identity.id,revision,runtimeRevision:healthRuntime,sourceBinding:binding,status:'readable',checkedAt:Date.now()})),pending:[]});vi.stubGlobal('localStorage',{getItem:(key:string)=>key==='tsugi.redo.local-health.v1'?health:null});return {engine:'kotatsu-redo',complete:true,totalCount:nodes.length,nodes,revision,healthRuntime};}
function result(id=A.identity.id,tail='-9223372036854775808'):EngineCatalogue{return {engine:'kotatsu-redo',source:{engine:'kotatsu-redo',kind:'source',id},items:[{identity:{engine:'kotatsu-redo',kind:'manga',id:id+':'+tail},title:'Original fixture',authors:[],contentRating:null,state:null}],nextPage:2};}
describe('saved Kotatsu global search source and response contract',()=>{
  it('only searches explicitly supported saved bindings and selected languages',()=>{
    const i=checkedRedoInventory(inventory([A,B,C,D,E]));
    expect(redoSearchCandidates(i,[choice(A),choice(C),choice(D),choice(E)],['en']).rows.map(r=>r.source.identity.id)).toEqual(['FIXTURE_A']);
    expect(redoSearchCandidates(i,[{...choice(A),binding:'c'.repeat(64)},choice(E)],[]).rows.map(r=>r.source.identity.id)).toEqual(['FIXTURE_E']);
    expect(redoSearchCandidates(i,[],[])).toEqual({rows:[],skipped:0});
    expect(redoSearchCandidates({...i,healthRuntime:'e'.repeat(64)},[choice(A)],[]).rows).toEqual([]);
    expect(redoSearchCandidates({...i,nodes:[{...A,pageSupport:'viewer-required'},B,C,D,E]},[choice(A),choice(B)],[]).rows.map(r=>r.source.identity.id)).toEqual(['FIXTURE_B']);
    expect(()=>checkedRedoInventory(inventory([A,A]))).toThrow();
  });
  it('caps sequential candidates and exposes exact unsearched count',()=>{
    const nodes=Array.from({length:REDO_GLOBAL_LIMIT+5},(_,i)=>source('FIXTURE_'+i,true));
    const selected=redoSearchCandidates(inventory(nodes),nodes.map(choice),[]);
    expect(selected.rows).toHaveLength(20);expect(selected.skipped).toBe(5);
    expect(selected.rows.map(row=>row.source.identity.id)).toEqual(nodes.slice(0,20).map(row=>row.identity.id));
  });
  it('preserves signed 64-bit exact title IDs and refuses wrong source, duplicate, malformed and ambiguous responses',()=>{
    expect(checkedRedoResults(result(),A)[0].identity.id).toBe('FIXTURE_A:-9223372036854775808');
    expect(checkedRedoResults(result(A.identity.id,'9223372036854775807'),A)).toHaveLength(1);
    const good=result();
    for(const bad of [result(B.identity.id),result(A.identity.id,'9223372036854775808'),{...good,nextPage:3},{...good,items:[good.items[0],good.items[0]]},{...good,items:[{...good.items[0],identity:{...good.items[0].identity,engine:'suwayomi' as const}}]}])expect(()=>checkedRedoResults(bad,A)).toThrow();
  });
});
