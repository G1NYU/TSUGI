import { describe, expect, it, vi } from 'vitest';
import type { EngineSource, EngineSourceInventory } from '../src/lib/hosts/shell/reader-engines';
import { FeedController } from '../src/app/read/source-feed-state';
import { parseRedoFeedCatalogue, parseRedoFeedPreferences, redoFeedSources, boundRedoFeedSource, currentRedoFeedRequest, replayRedoFeedResult, REDO_FEED_STORAGE, REDO_FEED_MAX_TITLES } from '../src/app/read/redo-feed-state';
import { readSourceFeedPreferences, saveSourceFeedPreferences, SOURCE_FEED_PREFERENCE_KEY } from '../src/app/read/source-feed-preferences';
import type { SavedRedoSource } from '../src/app/read/redo-source-preferences';
const repository = 'https://github.com/Kotatsu-Redo/kotatsu-parsers-redo';
const binding = 'a'.repeat(64), revision = 'b'.repeat(40);
function source(id: string, supportsLatest: boolean|null): EngineSource {
  return { identity: { engine:'kotatsu-redo', kind:'source', id }, name: id, lang:'en', displayName:null, supportsLatest, isConfigurable:null, contentWarning:null, sourceBinding:binding, desktopReadable:true };
}
const A=source('FIXTURE_A',true), B=source('FIXTURE_B',null), C=source('FIXTURE_C',true);
const saved = [A,B].map(s=>({engine:'kotatsu-redo', repository, revision, id:s.identity.id,binding,name:s.name,lang:s.lang}) as SavedRedoSource);
const inventory: EngineSourceInventory={engine:'kotatsu-redo',complete:true,totalCount:3,nodes:[A,B,C],revision,healthRuntime:'d'.repeat(64)};
const healthKey='tsugi.redo.local-health.v1';
const health=JSON.stringify({receipts:[A,B].map(row=>({sourceId:row.identity.id,revision,runtimeRevision:inventory.healthRuntime,sourceBinding:binding,status:'readable',checkedAt:Date.now()})),pending:[]});
vi.stubGlobal('localStorage',{getItem:(key:string)=>key===healthKey?health:null});
const sources=redoFeedSources(inventory,saved,[]);
const choices={version:1 as const,sources:sources.map(s=>({sourceId:s.id,mode:'popular' as const}))};
const first={source:sources[0].id,mode:'popular' as const,page:1};
function catalogue(id='FIXTURE_A',page=1,nextPage:number|null=page+1){return {engine:'kotatsu-redo',source:{engine:'kotatsu-redo',kind:'source',id},items:[{identity:{engine:'kotatsu-redo',kind:'manga',id:id+':-9223372036854775808'},title:'Original fixture '+page,ignored:'https://private.invalid/secret'}],nextPage};}
async function flush(){for(let i=0;i<8;i++)await Promise.resolve();}
describe('Kotatsu Feed identities and lifecycle',()=>{
  it('only exposes exact saved bindings, respects languages, never silently enables unsupported Latest',()=>{
    expect(sources.map(s=>s.id)).toEqual([`FIXTURE_A:${binding}`,`FIXTURE_B:${binding}`]);
    expect(sources[1].supportsLatest).toBe(false);
    expect(redoFeedSources(inventory,[{...saved[0],binding:'c'.repeat(64)}],[])).toEqual([]);
    expect(redoFeedSources(inventory,saved,['fr'])).toEqual([]);
    expect(redoFeedSources({...inventory,healthRuntime:'f'.repeat(64)},saved,[])).toEqual([]);
    expect(redoFeedSources({...inventory,nodes:[{...A,pageSupport:'viewer-required'},B,C]},saved,[]).map(r=>r.id)).toEqual([`FIXTURE_B:${binding}`]);
    expect(boundRedoFeedSource(inventory,saved,first,[])).toBe(A);
    expect(boundRedoFeedSource(inventory,saved,{source:sources[1].id,mode:'latest',page:1},[])).toBeUndefined();
  });
  it('rejects legacy numerical IDs, duplicate source under changed binding, unknown fields',()=>{
    expect(parseRedoFeedPreferences(choices)).toEqual(choices);
    for(const rows of [[{sourceId:'1234',mode:'latest'}], [choices.sources[0],{sourceId:`FIXTURE_A:${'c'.repeat(64)}`,mode:'popular'}], [{...choices.sources[0],ignored:'x'}]]) expect(()=>parseRedoFeedPreferences({version:1,sources:rows})).toThrow();
  });
  it('retains exact signed id, page and mode and projects only required fields; rejects mixed owner, wrong next page, excessive or malformed items',()=>{
    const good=catalogue();
    expect(parseRedoFeedCatalogue(good,first)).toEqual({mangas:[{identity:good.items[0].identity,title:'Original fixture 1',request:first}],hasNextPage:true});
    expect(parseRedoFeedCatalogue({...good,nextPage:null},first).hasNextPage).toBe(false);
    expect(parseRedoFeedCatalogue({...good,items: Array.from({length:REDO_FEED_MAX_TITLES},(_,i)=>({...good.items[0],identity:{...good.items[0].identity,id:`FIXTURE_A:${i}`}}))},first).mangas).toHaveLength(500);
    for(const wrong of [catalogue('FIXTURE_B'),{...good,nextPage:3},{...good,items:Array(501).fill(good.items[0])},{...good,items:[good.items[0],good.items[0]]},{...good,items:[{...good.items[0],title:'a'.repeat(501)}]},{...good,items:[{...good.items[0],identity:{...good.items[0].identity,id:'FIXTURE_A:9223372036854775808'}}]}]) expect(()=>parseRedoFeedCatalogue(wrong,first)).toThrow();
  });
  it('does not fetch until refresh, runs sequentially, honors stop and retains successful cards',async()=>{
    const calls:typeof first[]=[];const pending:((value:unknown)=>void)[]=[];
    const controller=new FeedController(action=>{calls.push(action as typeof first);return new Promise(resolve=>pending.push(resolve));},parseRedoFeedCatalogue,parseRedoFeedPreferences);
    controller.configure(choices,sources);controller.setActive(true);expect(calls).toEqual([]);
    expect(controller.refresh()).toBe(true);expect(calls).toEqual([first]);controller.stopAfterCurrent();pending[0](catalogue());await flush();
    expect(calls).toEqual([first]);expect(controller.getSnapshot()).toMatchObject({phase:'stopped',completed:1,total:2});
    expect(controller.next(first.source)).toBe(true);expect(calls[1].page).toBe(2);pending[1](catalogue('FIXTURE_A',2,null));await flush();
    expect(controller.getSnapshot().rows[0].result?.mangas[0].request.page).toBe(2);
    controller.refresh();controller.setActive(false);pending[2](catalogue());await flush();
    expect(calls).toHaveLength(3);expect(controller.getSnapshot().rows[0].result?.mangas[0].request.page).toBe(2);
  });
});

it('isolates legacy choices and verifies exact selection on replay, refusing removed or stale results',async()=>{
  const legacy=JSON.stringify({version:1,sources:[{sourceId:'1234',mode:'latest'}]});
  const values=new Map<string,string>([[SOURCE_FEED_PREFERENCE_KEY,legacy],['tsugi-kotatsu-saved-sources-v1',JSON.stringify(saved)],[healthKey,health]]);
  vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)});
  try {
    saveSourceFeedPreferences(choices,REDO_FEED_STORAGE);
    expect(values.get(SOURCE_FEED_PREFERENCE_KEY)).toBe(legacy);
    expect(readSourceFeedPreferences(REDO_FEED_STORAGE)).toEqual(choices);
    const request={...first,page:2}, result=parseRedoFeedCatalogue(catalogue('FIXTURE_A',2,null),request).mangas[0];
    const actions:unknown[]=[];const send=async <T,>(action:unknown):Promise<T>=>{actions.push(action);return (actions.length===1 ? inventory : catalogue('FIXTURE_A',2,null)) as T;};
    expect(await replayRedoFeedResult(result,[],send,()=>true)).toEqual(result.identity);
    expect(actions).toEqual([{kind:'engine-read',request:{kind:'source-inventory',engine:'kotatsu-redo'}},{kind:'engine-read',request:{kind:'catalogue',source:A.identity,mode:'popular',page:2}}]);
    actions.length=0;expect(await replayRedoFeedResult(result,[],send,()=>false)).toBeNull();expect(actions).toEqual([]);
    values.set('tsugi-kotatsu-saved-sources-v1','[]');expect(currentRedoFeedRequest(inventory,request,[])).toBeUndefined();
    await expect(replayRedoFeedResult(result,[],send,()=>true)).rejects.toThrow('feed-source-unavailable');expect(actions).toHaveLength(1);
    actions.length=0;values.set('tsugi-kotatsu-saved-sources-v1',JSON.stringify(saved));const missing=async <T,>(action:unknown):Promise<T>=>{actions.push(action);return (actions.length===1?inventory:{...catalogue('FIXTURE_A',2,null),items:[]}) as T;};
    await expect(replayRedoFeedResult(result,[],missing,()=>true)).rejects.toThrow('feed-result-unavailable');
  } finally {vi.unstubAllGlobals();}
});
