import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readSavedRedoSources,storeSavedRedoSources,sourceSelection,currentRedoSource,boundRedoSource } from '../src/app/read/redo-source-preferences.ts';
import type { EngineSource, EngineSourceInventory } from '../src/lib/hosts/shell/reader-engines.ts';
const storage=new Map<string,string>();
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)}});
function fixture(binding='a'.repeat(64), revision='1'.repeat(40)):EngineSourceInventory {
  const node:EngineSource={identity:{engine:'kotatsu-redo',kind:'source',id:'EXACT_SOURCE'},name:'Exact source',lang:'en',displayName:null,supportsLatest:true,isConfigurable:null,contentWarning:null,desktopReadable:true,sourceBinding:binding};
  return {engine:'kotatsu-redo',complete:true,totalCount:1,nodes:[node],revision};
}
test('add/remove survives reload and compatible parser refresh; changed origin needs explicit replacement',()=>{
 storage.clear();const inv=fixture(), saved=sourceSelection(inv,inv.nodes[0])!;
 assert.equal(saved.id,'EXACT_SOURCE');assert.equal(sourceSelection(inv,{...inv.nodes[0]}),null);
 const added=storeSavedRedoSources(readSavedRedoSources(),saved,true)!;
 assert.deepEqual(readSavedRedoSources(),added);
 const refresh=fixture('a'.repeat(64),'2'.repeat(40));assert.equal(currentRedoSource(refresh,saved),refresh.nodes[0]);
 const changed=fixture('b'.repeat(64),'2'.repeat(40));assert.equal(currentRedoSource(changed,saved),undefined);
 const updated=storeSavedRedoSources(added,sourceSelection(changed,changed.nodes[0])!,true)!;
 assert.equal(updated.length,1);assert.equal(currentRedoSource(changed,updated[0]),changed.nodes[0]);
 assert.deepEqual(storeSavedRedoSources(updated,saved,false),updated,'obsolete identity cannot remove new selection');
 assert.deepEqual(storeSavedRedoSources(updated,updated[0],false),[]);
 assert.deepEqual(readSavedRedoSources(),[]);
});
test('reject malformed or unavailable provenance and preserve corrupted storage',()=>{
 storage.clear();const inval=fixture('wrong');assert.equal(sourceSelection(inval,inval.nodes[0]),null);
 const unsupported=fixture();unsupported.nodes[0].desktopReadable=false;assert.equal(sourceSelection(unsupported,unsupported.nodes[0]),null);
 storage.set('tsugi-kotatsu-saved-sources-v1','corrupt');assert.equal(readSavedRedoSources(),null);
 const inv=fixture();assert.equal(storeSavedRedoSources(null,sourceSelection(inv,inv.nodes[0])!,true),null);assert.equal(storage.get('tsugi-kotatsu-saved-sources-v1'),'corrupt');
});

test('native eligibility, exact receipts and retained bindings are separate',()=>{
 storage.clear();const inv=fixture(), row=inv.nodes[0];inv.healthRuntime='d'.repeat(64);const saved=sourceSelection(inv,row)!;
 const value=storeSavedRedoSources(readSavedRedoSources(),saved,true)!;
 const readable=new Map([[saved.id,'readable' as const]]), unavailable=new Map([[saved.id,'unavailable' as const]]);
 assert.equal(currentRedoSource(inv,saved,readable),row);
 row.pageSupport='viewer-required';assert.equal(sourceSelection(inv,row),null);assert.equal(currentRedoSource(inv,saved,readable),undefined);assert.equal(boundRedoSource(inv,saved),row);assert.deepEqual(readSavedRedoSources(),value);
 row.pageSupport='conditional-images';assert.equal(currentRedoSource(inv,saved,unavailable),undefined);assert.equal(boundRedoSource(inv,saved),row);assert.deepEqual(readSavedRedoSources(),value);
});
