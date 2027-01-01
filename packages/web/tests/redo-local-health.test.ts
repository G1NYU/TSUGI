import assert from 'node:assert/strict';
import { test } from 'node:test';
import { beginRedoHealthAttempt,forgetRedoHealth,markRedoReadUnavailable,noteRedoReadFailure,localRedoHealthReceipts,noteRedoCatalogue } from '../src/app/read/redo-local-health.ts';
import { redoDirectoryHealth } from '../src/app/read/redo-directory-health.ts';
import type { EngineSource, EngineSourceInventory, ReaderIdentity } from '../src/lib/hosts/shell/reader-engines.ts';
const now=1_000_000_000,revision='a'.repeat(40),runtime='b'.repeat(64),binding='c'.repeat(64),chapter='d'.repeat(64),session='e'.repeat(64),other='f'.repeat(64);
const source:EngineSource={identity:{engine:'kotatsu-redo',kind:'source',id:'EXACT_SOURCE'},name:'Exact source',lang:'en',displayName:null,supportsLatest:true,isConfigurable:null,contentWarning:null,desktopReadable:true,sourceBinding:binding};
const inventory:EngineSourceInventory={engine:'kotatsu-redo',complete:true,totalCount:1,nodes:[source],revision,healthRuntime:runtime};
const manga:ReaderIdentity<'manga'>={engine:'kotatsu-redo',kind:'manga',id:'EXACT_SOURCE:42'};
const values=new Map<string,string>();Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>values.set(k,v)}});Object.defineProperty(globalThis,'window',{configurable:true,value:new EventTarget()});
const key='tsugi.redo.local-health.v1';
function start(count=5,resume=0,s=session,time=now){return beginRedoHealthAttempt(inventory,manga,chapter,s,count,resume,()=>time)!}
function show(a:ReturnType<typeof start>,index:number,url='blob:fixture'){a.fetched(index,url);a.visible(index,url)}
function first(){values.clear();noteRedoCatalogue(inventory,source.identity.id,[{identity:manga}],now);const a=start();show(a,0);show(a,2);a.saved(2);a.closed(true);assert.equal(localRedoHealthReceipts(inventory,now).length,0);}
test('requires exact visible first and middle, confirmed save/close then distinct reopen',()=>{first();const a=start(5,2,other,now+1);a.visible(2,'blob:unfetched');assert.equal(localRedoHealthReceipts(inventory,now+1).length,0);show(a,2);const receipts=localRedoHealthReceipts(inventory,now+1);assert.equal(receipts.length,1);assert.deepEqual(redoDirectoryHealth(inventory,[source],receipts,now+1).readable,[source]);assert(!values.get(key)?.includes('EXACT_SOURCE:42'));assert(!values.get(key)?.includes('blob:'));});
test('no health on same session, wrong page count, wrong resume, wrong runtime or uncatalogued title',()=>{first();show(start(5,2,session,now+1),2);show(start(6,2,other,now+1),2);show(start(5,1,other,now+1),1);assert.equal(localRedoHealthReceipts(inventory,now+1).length,0);assert.equal(localRedoHealthReceipts({...inventory,healthRuntime:'9'.repeat(64)},now+1).length,0);const a=beginRedoHealthAttempt(inventory,{...manga,id:'EXACT_SOURCE:99'},chapter,other,5,0,()=>now+1)!;show(a,0);show(a,2);a.saved(2);a.closed(true);assert.equal(localRedoHealthReceipts(inventory,now+1).length,0);});
test('no metadata/incomplete short chapter/unconfirmed close or missing save success',()=>{values.clear();noteRedoCatalogue(inventory,source.identity.id,[{identity:manga}],now);const short=start(2);show(short,0);short.saved(0);short.closed(true);assert.equal(values.get(key),undefined);let a=start();show(a,0);a.saved(0);a.closed(true);assert.equal(values.get(key),undefined);a=start();show(a,0);show(a,2);a.closed(true);assert.equal(values.get(key),undefined);a=start();show(a,0);show(a,2);a.saved(2);a.closed(false);assert.equal(values.get(key),undefined);});
test('failure invalidates exact local receipt, expired and malformed receipts never promote',()=>{first();show(start(5,2,other,now+1),2);assert.equal(localRedoHealthReceipts(inventory,now+1).length,1);assert.equal(localRedoHealthReceipts(inventory,now+1+7*24*60*60*1000).length,0);forgetRedoHealth(inventory,source.identity.id,now+1);assert.equal(localRedoHealthReceipts(inventory,now+1).length,0);values.set(key,JSON.stringify({receipts:[{revision,runtimeRevision:runtime,sourceId:source.identity.id,sourceBinding:binding,status:'readable',checkedAt:now,rawUrl:'forbidden'}],pending:[]}));assert.equal(localRedoHealthReceipts(inventory,now).length,0);});

test('known unsupported and exact failed chapter/page never show as readable',()=>{
  first();show(start(5,2,other,now+1),2);
  const known={...source,pageSupport:'viewer-required' as const};
  const knownInventory={...inventory,nodes:[known]};
  assert.equal(redoDirectoryHealth(knownInventory,[known],localRedoHealthReceipts(inventory,now+1),now+1).statuses.get(source.identity.id),'unavailable');
  assert.equal(beginRedoHealthAttempt(knownInventory,manga,chapter,session,5,0,()=>now+1),undefined);
  markRedoReadUnavailable(inventory,source.identity.id,now+2);
  assert.equal(redoDirectoryHealth(inventory,[source],localRedoHealthReceipts(inventory,now+2),now+2).statuses.get(source.identity.id),'unavailable');
  forgetRedoHealth(inventory,source.identity.id,now+3);
  assert.equal(localRedoHealthReceipts(inventory,now+3)[0].status,'unavailable');
  assert.equal(redoDirectoryHealth(inventory,[source],localRedoHealthReceipts(inventory,now+3+7*24*60*60*1000),now+3+7*24*60*60*1000).statuses.get(source.identity.id),'unverified');
  assert.equal(redoDirectoryHealth({...inventory,healthRuntime:'9'.repeat(64)},[source],localRedoHealthReceipts(inventory,now+3),now+3).statuses.get(source.identity.id),'unverified');
});
test('retry requires full end-to-end witness to replace negative; short chapter failure still records',()=>{
  values.clear();noteRedoCatalogue(inventory,source.identity.id,[{identity:manga}],now);
  const short=start(2);short.fetched(1,'blob:short');short.decodeFailed(1,'blob:short');
  assert.equal(localRedoHealthReceipts(inventory,now)[0].status,'unavailable');
  const a=start(5,0,session,now+1);show(a,0);show(a,2);a.saved(2);a.closed(true);
  assert.equal(localRedoHealthReceipts(inventory,now+1)[0].status,'unavailable');
  show(start(5,2,other,now+2),2);
  assert.equal(localRedoHealthReceipts(inventory,now+2)[0].status,'readable');
});

test('transient and cancelled errors never mark unavailable, exact slot decode failures do',()=>{
  first();show(start(5,2,other,now+1),2);
  noteRedoReadFailure(inventory,source.identity.id,new Error('The Kotatsu source timed out.'),now+2);
  assert.equal(redoDirectoryHealth(inventory,[source],localRedoHealthReceipts(inventory,now+2),now+2).statuses.get(source.identity.id),'unverified');
  noteRedoReadFailure(inventory,source.identity.id,new DOMException('cancelled','AbortError'),now+2);
  const a=start(5,0,session,now+2);a.fetched(4,'blob:exact');a.decodeFailed(4,'blob:other');assert.equal(localRedoHealthReceipts(inventory,now+2).length,0);
  a.decodeFailed(4,'blob:exact');assert.equal(localRedoHealthReceipts(inventory,now+2)[0].status,'unavailable');
});

test('short chapter requires every page decoded and a distinct exact resumed session',()=>{
  values.clear();noteRedoCatalogue(inventory,source.identity.id,[{identity:manga}],now);
  const a=start(2);show(a,0);show(a,1);a.saved(1);a.closed(true);
  assert.equal(localRedoHealthReceipts(inventory,now).length,0);
  show(start(2,1,other,now+1),1);
  assert.equal(localRedoHealthReceipts(inventory,now+1)[0].status,'readable');
});

test('exact native deterministic failures negative; generic or temporary failures unknown',()=>{
  for(const message of [
    'This source requires a feature Kotatsu Reader does not support.',
    'This source requires browser verification.',
    'The Kotatsu source returned no chapter images. The source may have changed.',
    'The Kotatsu source returned an invalid chapter page list.',
    'The Kotatsu source returned an unsupported page image address.',
    'The Kotatsu source returned an unsupported image format instead of a readable image.',
    'The Kotatsu source returned invalid or oversized image data.',
    'The Kotatsu source denied access to the request.',
    'The requested Kotatsu source content is unavailable.',
  ]){
    values.clear();noteRedoReadFailure(inventory,source.identity.id,new Error(message),now);
    assert.equal(localRedoHealthReceipts(inventory,now)[0].status,'unavailable');
  }
  for(const message of [
    'Could not open this Kotatsu chapter.','Could not load this Kotatsu page.',
    'The Kotatsu source timed out.','The Kotatsu source is rate limiting requests. Retry later.',
    'The Kotatsu source is temporarily unavailable.','Reading is busy. Try again.',
  ]){
    first();show(start(5,2,other,now+1),2);
    noteRedoReadFailure(inventory,source.identity.id,new Error(message),now+2);
    assert.equal(localRedoHealthReceipts(inventory,now+2).length,0);
  }
});
