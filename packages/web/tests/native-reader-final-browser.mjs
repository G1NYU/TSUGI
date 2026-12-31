// Compiled Reader UX against authored bridge DTO responses. The actual
// native origin prompt, broker and transaction are proved separately.
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { mihonFixture, mangaWire, bytes, message, integer } from './mihon-fixture.mjs';

function installDynamicMediaFixture(){
  if(window.top!==window)return;
  const host=window.aiostreamsApp,send=host.send.bind(host),subscribe=host.subscribe.bind(host),listeners=new Set();
  host.nativeReaderRegistry=true;
  const state=window.__dynamicMediaFixture={calls:[],approve:false};
  host.subscribe=listener=>{listeners.add(listener);const stop=subscribe(listener);return()=>{listeners.delete(listener);stop();};};
  const reject=(request,error)=>queueMicrotask(()=>{for(const listener of listeners)listener({type:'read-result',request,data:null,error});});
  host.send=message=>{
    const a=message.type==='read-request'?message.action:null;
    if(a?.kind!=='page')return send(message);
    state.calls.push({kind:a.kind,chapterId:a.chapterId,index:a.index,interactive:a.interactive});
    if(a.index===0)return send(message);
    if(a.index===1){
      if(a.interactive!==true&&!state.approve)return reject(message.request,'Network origin requires review on a selected page.');
      if(a.interactive===true&&!state.approve)return reject(message.request,'Media origin approval cancelled.');
      return send(message);
    }
    if(a.interactive!==true)return reject(message.request,'Network origin requires review on a selected page.');
    return reject(message.request,'Media origin approval cancelled.');
  };
}
export async function verifyNativeReaderDynamicMediaBrowser({browser,origin,installDesktopFixture,screenshotDir}){
  const page=await browser.newPage({viewport:{width:1440,height:960},locale:'en-GB',reducedMotion:'reduce'});page.setDefaultTimeout(20000);
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAYCAIAAAB8wupbAAAAHUlEQVR4nGOsqF3FQApgIkn1qIZRDaMaRjWQrAEA4jkBz8UryC4AAAAASUVORK5CYII=','base64');
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  try{
    await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installDynamicMediaFixture.toString()+')();localStorage.setItem("tsugi-startup-area-v1",JSON.stringify("read"));localStorage.setItem("tsugi-onboarding-complete-v1","true");localStorage.setItem("tsugi-reader-preferences",JSON.stringify({mode:"single",resume:true}));'});
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());if(url.origin!==origin)return route.abort();
      return url.pathname.startsWith('/__tsugi_read/page/')?route.fulfill({contentType:'image/png',body:png}):route.continue();
    });
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    const read=page.locator('[data-page="read"]'),reader=page.locator('.tsugi-chapter-reader');
    await read.getByRole('button',{name:/Tsugi Original Fixture/}).first().click();
    await read.locator('.tsugi-chapter-row').filter({hasText:'Chapter 1'}).click();
    await reader.waitFor();
    await page.waitForFunction(()=>document.querySelector('[data-reader-page="0"] img')?.naturalWidth>0);
    await page.waitForFunction(()=>window.__dynamicMediaFixture.calls.some(a=>a.index===1&&a.interactive===false));
    let calls=await page.evaluate(()=>window.__dynamicMediaFixture.calls);
    assert.ok(calls.some(a=>a.index===0&&a.interactive===true),'Visible selected first page requests interactive access');
    assert.ok(calls.filter(a=>a.index!==0).every(a=>a.interactive===false),'Unseen prefetch never requests consent');
    await page.setViewportSize({width:440,height:920});
    await reader.getByRole('button',{name:'Next page',exact:true}).click();
    const target=reader.locator('[data-reader-page="1"]');
    await target.getByText('Media origin approval cancelled.',{exact:true}).waitFor();
    await target.getByRole('button',{name:'Retry page',exact:true}).waitFor();
    const interactiveCount=async()=>page.evaluate(()=>window.__dynamicMediaFixture.calls.filter(a=>a.index===1&&a.interactive===true).length);
    assert.equal(await interactiveCount(),1,'Deferred page gets one selected native review');
    await page.waitForTimeout(650);
    assert.equal(await interactiveCount(),1,'Decline is not retried automatically by the image tick');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'native-reader-media-denied-compact.png')});
    await page.evaluate(()=>window.__dynamicMediaFixture.approve=true);
    await target.getByRole('button',{name:'Retry page',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('[data-reader-page="1"] img')?.naturalWidth>0);
    assert.equal(await interactiveCount(),2,'Explicit Retry requests only the selected page');
    calls=await page.evaluate(()=>window.__dynamicMediaFixture.calls);
    assert.ok(calls.filter(a=>a.index>1).every(a=>a.interactive===false),'Later unseen pages still cannot request consent');
    assert.deepEqual(errors,[]);
  }finally{await page.close();}
  console.log('PASS native page review: unseen prefetch noninteractive; selected deferred retry, denied state stable, explicit visible page Retry succeeds, compact geometry.');
}

function installNativeMihonFixture(){
  if(window.top!==window)return;
  const host=window.aiostreamsApp,send=host.send.bind(host),subscribe=host.subscribe.bind(host),listeners=new Set();
  host.nativeReaderRegistry=true;
  const state=window.__nativeMihonFixture={calls:[],review:null,serial:0,admitted:false,imports:0};
  host.subscribe=listener=>{listeners.add(listener);const stop=subscribe(listener);return()=>{listeners.delete(listener);stop();};};
  const respond=(request,data,error=null)=>queueMicrotask(()=>{for(const listener of listeners)listener({type:'read-result',request,data,error});});
  host.send=message=>{
    const a=message.type==='read-request'?message.action:null;
    if(!a||!['review-mihon-import','apply-mihon-import','cancel-mihon-import'].includes(a.kind))return send(message);
    state.calls.push(structuredClone(a));
    if(a.kind==='review-mihon-import'){
      const rows=a.input.manga.map(row=>({title:row.title,sourceId:row.sourceId,state:state.admitted?'new':'unresolved-source',chapters:state.admitted?row.chapters.length:0,history:state.admitted?row.chapters.length:0,trackers:0,trackerConflicts:0,trackerSkipped:row.trackers.length,chapterSkipped:state.admitted?0:row.chapters.length,partialSkipped:1}));
      state.review={reviewId:String(++state.serial).padStart(32,'0'),rows,categories:state.admitted?a.input.categories:[],includesTrackers:false,includesPartialPages:false,requestedTrackers:a.input.includeTrackers,requestedPartialPages:a.input.includePartialPages,importableTitles:state.admitted?rows.length:0,skippedTitles:state.admitted?0:rows.length,skippedChapters:rows.reduce((n,r)=>n+r.chapterSkipped,0),trackerSkipped:rows.reduce((n,r)=>n+r.trackerSkipped,0),atomic:true,nativeMetadataOnly:true};
      return respond(message.request,structuredClone(state.review));
    }
    if(a.kind==='cancel-mihon-import'){state.review=null;return respond(message.request,{cancelled:true});}
    if(!state.review||!state.admitted||state.review.reviewId!==a.reviewId)return respond(message.request,null,'Invalid authored review');
    const result={...state.review,status:'imported'};state.review=null;state.imports++;return respond(message.request,result);
  };
}
export async function verifyNativeMihonImportBrowser({browser,origin,installDesktopFixture,screenshotDir}){
  const page=await browser.newPage({viewport:{width:1440,height:1000},locale:'en-GB',reducedMotion:'reduce'});page.setDefaultTimeout(20000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  try{
    await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installNativeMihonFixture.toString()+')();localStorage.setItem("tsugi-startup-area-v1",JSON.stringify("read"));localStorage.setItem("tsugi-onboarding-complete-v1","true");'});
    await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    await page.locator('[data-page="read"]').getByRole('button',{name:/Tsugi Original Fixture/}).first().waitFor();
    await page.getByRole('button',{name:'App settings',exact:true}).click();
    const mihon=page.getByRole('region',{name:'Mihon backup import',exact:true}),complete=mihon.getByRole('region',{name:'Complete Mihon library import',exact:true});
    const extra=message(18,bytes(integer(1,1),integer(100,44)));
    const file=gzipSync(mihonFixture({manga:[mangaWire({extra})]}));
    await mihon.getByLabel('Choose a Mihon backup',{exact:true}).setInputFiles({name:'authored.tachibk',mimeType:'application/gzip',buffer:file});
    await complete.waitFor();
    await mihon.getByText('Partial page positions are excluded because this backup does not identify the original chapter page manifest. Existing Reader positions remain unchanged.',{exact:true}).waitFor();
    assert.equal(await complete.getByRole('checkbox',{name:/Import MyAnimeList/}).count(),0);
    assert.equal(await mihon.getByRole('button',{name:'Prepare Mihon import checkpoint',exact:true}).count(),0);
    const review=async()=>{await complete.getByRole('button',{name:'Review complete library import',exact:true}).click();await complete.getByRole('button',{name:'Apply complete library import',exact:true}).waitFor();};
    await review();
    await complete.getByText('Skipped: matching source not admitted',{exact:false}).waitFor();
    assert.equal(await complete.getByRole('button',{name:'Apply complete library import',exact:true}).isDisabled(),true);
    assert.equal(await page.evaluate(()=>window.__nativeMihonFixture.imports),0);
    await complete.getByRole('button',{name:'Cancel import review',exact:true}).click();
    await page.evaluate(()=>window.__nativeMihonFixture.admitted=true);
    await review();
    const req=await page.evaluate(()=>window.__nativeMihonFixture.calls.filter(a=>a.kind==='review-mihon-import'));
    assert.ok(req.every(a=>a.input.includeTrackers===false&&a.input.includePartialPages===false));
    await complete.getByRole('button',{name:'Apply complete library import',exact:true}).click();
    await complete.getByRole('status').filter({hasText:'The reviewed library metadata was imported in one transaction.'}).waitFor();
    assert.equal(await page.evaluate(()=>window.__nativeMihonFixture.imports),1);
    assert.equal(await complete.getByText(/verified after restart|private recovery copy/).count(),0);
    assert.deepEqual(errors,[]);
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'native-mihon-atomic-import.png')});
  }finally{await page.close();}
  console.log('PASS native Mihon renderer: original fixture protobuf decoded; unresolved source blocked, partial/trackers excluded, exact review capability imported once in transaction, no checkpoint or restart claim.');
}

// Authored direct-sync DTO fixture. No live endpoint or credential is used.
function installNativeSyncFixture(){
  if(window.top!==window)return;
  const host=window.aiostreamsApp,send=host.send.bind(host),subscribe=host.subscribe.bind(host),listeners=new Set();
  host.nativeReaderRegistry=true;host.readingSync=true;
  const state=window.__nativeSyncFixture={calls:[],connected:false,approve:false,done:false};
  const disconnected=()=>({connected:false,server:null,lastSync:null,unverifiedPageOffsets:0,nativeChapterSync:true});
  const pending={mangaId:1,title:'Tsugi Original Fixture',chapterId:11,chapter:'Chapter 1',remotePageIndex:2,verified:false};
  const status=()=>state.connected?{connected:true,server:'https://sync.example.invalid',lastSync:state.done?1760000000000:null,unverifiedPageOffsets:state.done?1:0,nativeChapterSync:true,pendingOffsets:state.done?[pending]:[],scope:'library additions, read/bookmark/history only; no deletion or numeric page overwrite'}:disconnected();
  host.subscribe=listener=>{listeners.add(listener);const stop=subscribe(listener);return()=>{listeners.delete(listener);stop();};};
  const respond=(request,data,error=null)=>queueMicrotask(()=>{for(const listener of listeners)listener({type:'read-result',request,data,error});});
  host.send=message=>{
    const a=message.type==='read-request'?message.action:null;
    if(!a||!a.kind.startsWith('device-sync-'))return send(message);
    state.calls.push(a.kind);
    if(a.kind==='device-sync-status')return respond(message.request,status());
    if(a.kind==='device-sync-pair'){
      if(!state.approve)return respond(message.request,{status:'cancelled'});
      state.connected=true;state.done=false;return respond(message.request,status());
    }
    if(a.kind==='device-sync-disconnect'){state.connected=false;state.done=false;return respond(message.request,status());}
    if(a.kind==='device-sync-now'){
      if(!state.connected)return respond(message.request,null,'Not connected');
      state.done=true;
      return respond(message.request,{...status(),status:'synced-with-conflicts',serverChanged:true,summary:{importedTitles:1,importedChapters:1,unresolvedTitles:1,membershipConflicts:0,newerLocalReadPreserved:1,remoteDeletionsRetained:1,unverifiedPageOffsets:1,outgoingProgressConflicts:1}});
    }
  };
}
export async function verifyNativeReaderDeviceSyncBrowser({browser,origin,installDesktopFixture,screenshotDir}){
  const page=await browser.newPage({viewport:{width:1440,height:960},locale:'en-GB',reducedMotion:'reduce'});page.setDefaultTimeout(20000);
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAYCAIAAAB8wupbAAAAHUlEQVR4nGOsqF3FQApgIkn1qIZRDaMaRjWQrAEA4jkBz8UryC4AAAAASUVORK5CYII=','base64');
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  try{
    await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installNativeSyncFixture.toString()+')();localStorage.setItem("tsugi-startup-area-v1",JSON.stringify("read"));localStorage.setItem("tsugi-onboarding-complete-v1","true");localStorage.setItem("tsugi-reader-preferences",JSON.stringify({mode:"single",resume:true}));'});
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());if(url.origin!==origin)return route.abort();
      return url.pathname.startsWith('/__tsugi_read/page/')?route.fulfill({contentType:'image/png',body:png}):route.continue();
    });
    await page.goto(origin+'/?deviceSync',{waitUntil:'domcontentloaded'});
    await page.locator('[data-page="read"]').waitFor();
    await page.getByRole('button',{name:'Reading settings',exact:true}).click();
    const nav=page.getByRole('navigation',{name:'Reader settings sections'});
    await nav.getByRole('button',{name:'Device sync',exact:true}).click();
    const pane=page.locator('[data-ui="reader-device-sync"]');
    await pane.getByText('Sync supported manga chapter metadata using a reachable SyncYomi server. Numeric page offsets are not uploaded or applied automatically. Remote page offsets are review suggestions only.',{exact:true}).waitFor();
    const endpoint=pane.getByRole('textbox',{name:'SyncYomi server'}),key=pane.getByLabel('Device API key');
    async function pair(){await endpoint.fill('https://sync.example.invalid');await key.fill('synthetic-device-token');await pane.getByRole('button',{name:'Connect device sync'}).click();}
    await pair();await pane.getByText('Connection cancelled.',{exact:true}).waitFor();
    assert.equal(await key.inputValue(),'');
    assert.equal(await page.evaluate(()=>window.__nativeSyncFixture.calls.filter(x=>x==='device-sync-now').length),0);
    await page.evaluate(()=>window.__nativeSyncFixture.approve=true);
    await pair();await pane.getByText('Paired, not synced yet',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__nativeSyncFixture.calls.filter(x=>x==='device-sync-now').length),0);
    const sync=async()=>{await pane.getByRole('button',{name:'Sync now',exact:true}).click();await pane.getByText('Sync finished with items to review',{exact:true}).waitFor();await pane.getByText('Chapter 1 · Unverified page 3',{exact:true}).waitFor();};
    await sync();
    const suggestions=pane.getByRole('region',{name:'Remote page suggestions',exact:true});
    await page.setViewportSize({width:440,height:920});
    assert.ok(await suggestions.evaluate(el=>el.clientWidth>=el.scrollWidth-1),'Remote review fits compact width');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'native-reader-sync-review-compact.png')});
    await pane.getByRole('button',{name:'Disconnect',exact:true}).click();
    await pane.getByRole('button',{name:'Connect device sync'}).waitFor();
    assert.equal(await suggestions.count(),0,'Old pending rows are inert after disconnect');
    await pair();await pane.getByText('Paired, not synced yet',{exact:true}).waitFor();
    await sync();
    await suggestions.getByRole('button',{name:'Review chapter',exact:true}).click();
    const reader=page.locator('.tsugi-chapter-reader');
    await reader.waitFor();
    await page.waitForFunction(()=>document.querySelector('[data-reader-page="0"] img')?.naturalWidth>0);
    assert.ok(await reader.locator('[data-reader-page="0"]').isVisible(),'Review opens saved local first page, not unverified remote page 3');
    assert.equal(await reader.locator('[data-reader-page="2"]').count(),0);
    assert.ok(await page.evaluate(()=>window.__readerFixture.progress.every(p=>p.index!==2)),'No automatic remote offset write');
    assert.deepEqual(errors,[]);
  }finally{await page.close();}
  console.log('PASS native SyncYomi renderer: pair cancellation, explicit sync and conflicts, pending remote page review, disconnect makes rows inert, exact chapter opens native saved local position, no remote page-only write.');
}

function installNativePortableRestoreFixture(){
  if(window.top!==window)return;
  const host=window.aiostreamsApp,base=window.__readerFixture,send=host.send.bind(host),subscribe=host.subscribe.bind(host),listeners=new Set();
  host.nativeReaderRegistry=true;base.backupPage=1;
  const state=window.__nativePortableFixture={calls:[],approve:false};
  host.subscribe=listener=>{listeners.add(listener);const stop=subscribe(listener);return()=>{listeners.delete(listener);stop();};};
  const respond=(request,data,error=null)=>queueMicrotask(()=>{for(const listener of listeners)listener({type:'read-result',request,data,error});});
  host.send=message=>{
    const a=message.type==='read-request'?message.action:null;
    if(a?.kind!=='restore-manga-progress')return send(message);
    state.calls.push(structuredClone(a));
    if(a.id!==1||a.identity!=='1'.padStart(64,'0')||a.changes.length!==1||a.changes.some(c=>'page' in c||!c.bookmark||c.expectedLastPage!==1))return respond(message.request,null,'Unexpected native portable patch');
    if(!state.approve)return respond(message.request,{status:'cancelled'});
    base.backupBookmarked=true;
    return respond(message.request,{confirmed:1,total:1,complete:true,skippedPartialPages:0,nativeMetadataOnly:true});
  };
}
export async function verifyNativePortableRestoreBrowser({browser,origin,installDesktopFixture,screenshotDir}){
  const page=await browser.newPage({viewport:{width:1440,height:960},locale:'en-GB',reducedMotion:'reduce'});page.setDefaultTimeout(20000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  try{
    await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installNativePortableRestoreFixture.toString()+')();localStorage.setItem("tsugi-startup-area-v1",JSON.stringify("read"));localStorage.setItem("tsugi-onboarding-complete-v1","true");'});
    await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    await page.locator('[data-page="read"]').waitFor();
    await page.getByRole('button',{name:'App settings',exact:true}).click();
    const pane=page.getByRole('region',{name:'Manga progress backup',exact:true});
    const backup={format:'tsugi-manga-progress',version:1,manga:[{identity:'1'.padStart(64,'0'),sourceId:'12345',title:'Tsugi Original Fixture',categories:[],chapters:[{identity:'b'.padStart(64,'0'),name:'Chapter one',isRead:false,isBookmarked:true,lastPageRead:3,pageCount:4,lastReadAt:'100'}]}]};
    const load=()=>pane.getByLabel('Preview manga progress restore',{exact:true}).setInputFiles({name:'authored.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
    await pane.getByText('Native restore does not apply incoming partial page offsets because the backup has no verified matching page manifest. Existing Reader page positions remain unchanged.',{exact:true}).waitFor();
    await load();await pane.getByText('Additional partial positions withheld',{exact:true}).waitFor();
    await pane.getByRole('button',{name:'Restore matched manga progress',exact:true}).click();
    await pane.getByText(/Restore cancelled after 0 of 1 chapter changes were confirmed/).waitFor();
    assert.equal(await page.evaluate(()=>window.__readerFixture.backupPage),1);
    assert.equal(await page.evaluate(()=>!!window.__readerFixture.backupBookmarked),false);
    await page.evaluate(()=>window.__nativePortableFixture.approve=true);
    await load();await pane.getByRole('button',{name:'Restore matched manga progress',exact:true}).click();
    await pane.getByText(/One partial page position was not restored/).waitFor();
    assert.equal(await page.evaluate(()=>window.__readerFixture.backupPage),1);
    assert.equal(await page.evaluate(()=>window.__readerFixture.backupBookmarked),true);
    assert.ok(await page.evaluate(()=>window.__nativePortableFixture.calls.length===2&&window.__nativePortableFixture.calls.every(a=>a.changes.every(c=>!('page' in c)))));
    assert.deepEqual(errors,[]);
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'native-portable-restore-bookmark.png')});
  }finally{await page.close();}
  console.log('PASS native portable restore excludes incoming partial offsets in preview and mutation, preserves local page, exact native cancel and metadata confirmation.');
}

function installNativeTrackerFixture(){
  if(window.top!==window)return;
  const host=window.aiostreamsApp,send=host.send.bind(host),subscribe=host.subscribe.bind(host),listeners=new Set();
  host.nativeReaderRegistry=true;host.nativeReaderTracking=true;
  const state=window.__nativeTrackerFixture={calls:[],connected:false,record:null,bindCount:0,links:[]};
  const status=()=>({accounts:state.connected?[{id:1,accountId:37,enabled:false,pending:0,blocked:0}]:[],links:state.links,pending:0,busy:false,storageError:false});
  host.subscribe=listener=>{listeners.add(listener);const stop=subscribe(listener);return()=>{listeners.delete(listener);stop();};};
  host.send=message=>{
    const a=message.type==='read-request'?message.action:null;
    if(!a||!['trackers','track-records','tracker-search','tracker-bind','tracker-sync','tracker-login','auto-tracker-status','auto-tracker-connect','auto-tracker-bind','tracker-unbind','auto-tracker-unbind'].includes(a.kind))return send(message);
    const {token,...safe}=a;state.calls.push(safe);let data,error;
    switch(a.kind){
      case 'trackers':data={nodes:[{id:1,name:'MyAnimeList',isLoggedIn:state.connected,nativeAccessTokenRequired:true,supportsReadingDates:false,supportsPrivateTracking:false},{id:2,name:'AniList',isLoggedIn:false,nativeAccessTokenRequired:true,supportsReadingDates:false,supportsPrivateTracking:false}]};break;
      case 'track-records':data={nodes:state.record?[state.record]:[]};break;
      case 'tracker-search':data={trackSearches:[{remoteId:'42',title:'Existing exact list entry',totalChapters:10,publishingType:'Manga',publishingStatus:'Releasing',startDate:'2024'}]};break;
      case 'tracker-bind':if(++state.bindCount===1)data={status:'cancelled'};else {state.record={id:91,trackerId:1,remoteId:'42',title:'Existing exact list entry',lastChapterRead:3,totalChapters:10};data={trackRecord:state.record};}break;
      case 'auto-tracker-status':data=status();break;
      case 'auto-tracker-connect':if(token!=='synthetic-only-native-contract')error='Wrong test token';else{state.connected=true;data=status();}break;
      case 'auto-tracker-bind':state.links=[{id:1,accountId:37,recordId:91,remoteId:42,blocked:false}];data=status();break;
      case 'auto-tracker-unbind':state.links=[];data=status();break;
      case 'tracker-unbind':state.record=null;state.links=[];data={status:'unlinked',recordId:a.recordId};break;
      default:error='Unsupported native action';
    }
    queueMicrotask(()=>{for(const listener of listeners)listener({type:'read-result',request:message.request,data,error});});
  };
}
export async function verifyNativeReaderTrackingBrowser({browser,origin,installDesktopFixture,screenshotDir}){
  const page=await browser.newPage({viewport:{width:1440,height:960},locale:'en-GB',reducedMotion:'reduce'});page.setDefaultTimeout(20000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  try{
    await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installNativeTrackerFixture.toString()+')();localStorage.setItem("tsugi-startup-area-v1",JSON.stringify("read"));localStorage.setItem("tsugi-onboarding-complete-v1","true");'});
    await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    const read=page.locator('[data-page="read"]'),rail=page.locator('.tsugi-reading-rail');
    await read.getByRole('button',{name:/Tsugi Original Fixture/}).first().waitFor();
    await rail.getByRole('button',{name:'Settings',exact:true}).click();
    await page.getByRole('button',{name:/Trackers Connect a tracker token/}).click();
    await page.getByText('MyAnimeList',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Connect',exact:true}).count(),0);
    const accounts=page.locator('[data-ui="automatic-tracker-accounts"]');
    await accounts.getByRole('button',{name:'Manage tracker accounts',exact:true}).click();
    await accounts.getByLabel('Tracker OAuth access token').fill('synthetic-only-native-contract');
    await accounts.getByRole('button',{name:'Verify tracker token',exact:true}).click();
    await page.getByText('Token connected',{exact:true}).waitFor();
    await accounts.getByText(/Automatic updates off/).waitFor();
    assert.equal(await accounts.getByLabel('Tracker OAuth access token').inputValue(),'');
    await rail.getByRole('button',{name:'Library',exact:true}).click();
    await read.getByRole('button',{name:/Tsugi Original Fixture/}).first().click();
    await read.getByRole('button',{name:'Tracking',exact:true}).click();
    await read.getByRole('button',{name:'Load tracking',exact:true}).click();
    await read.getByRole('button',{name:'Search tracker',exact:true}).click();
    await read.getByRole('button',{name:/Existing exact list entry/}).click();
    await read.getByRole('button',{name:'Link selected series',exact:true}).click();
    await read.getByText('Tracker link cancelled.',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__nativeTrackerFixture.record),null);
    await read.getByRole('button',{name:'Link selected series',exact:true}).click();
    await read.getByText(/Progress at linking/).waitFor();
    assert.equal(await read.getByRole('button',{name:'Sync completed chapters',exact:true}).count(),0);
    const automatic=page.locator('[data-ui="automatic-manga-tracking"]');
    await automatic.getByRole('button',{name:'Load automatic tracking',exact:true}).click();
    assert.equal(await page.evaluate(()=>window.__nativeTrackerFixture.calls.some(a=>a.kind==='auto-tracker-bind')),false);
    await automatic.getByRole('button',{name:'Link for automatic updates',exact:true}).click();
    await automatic.getByText(/Remote manga ID 42/).waitFor();
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'native-reader-tracking.png'),animations:'disabled'});
    await automatic.getByRole('button',{name:'Remove automatic link',exact:true}).click();
    await automatic.getByRole('button',{name:'Link for automatic updates',exact:true}).waitFor();
    const calls=await page.evaluate(()=>window.__nativeTrackerFixture.calls);
    assert.deepEqual(calls.filter(a=>a.kind==='tracker-bind'),Array.from({length:2},()=>({kind:'tracker-bind',mangaId:1,id:1,remoteId:'42'})));
    assert.ok(calls.some(a=>a.kind==='auto-tracker-bind'&&a.mangaId===1&&a.recordId===91&&a.id===1));
    assert.ok(!calls.some(a=>['tracker-login','tracker-sync'].includes(a.kind)));
    assert.deepEqual(errors,[]);
  }finally{await page.close();}
}

export async function verifyNativeReaderLazyKotatsuBrowser({browser,origin,installDesktopFixture,screenshotDir}){
  for(const width of [1440,440]){
    const page=await browser.newPage({viewport:{width,height:960},locale:'en-GB',reducedMotion:'reduce'});page.setDefaultTimeout(25000);
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    try{
      await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+function(){
        if(window.top!==window)return;
        window.aiostreamsApp.nativeReaderRegistry=true;
        window.__readerFixture.redoFixture={saved:false,progress:null,active:null,sourceId:'ORIGINAL_HTML'};
        localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('read'));
        localStorage.setItem('tsugi-onboarding-complete-v1','true');
      }.toString()+')();'});
      await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      const read=page.locator('[data-page="read"]'),rail=page.locator('.tsugi-reading-rail');
      await read.getByRole('button',{name:/Tsugi Original Fixture/}).first().waitFor();
      const requestCount=()=>page.evaluate(()=>window.__readerFixture.requests.filter(a=>a.kind==='engine-read'&&a.request?.engine==='kotatsu-redo'&&['repositories','source-inventory'].includes(a.request.kind)).length);
      assert.equal(await requestCount(),0,'Reader entry does not wake Kotatsu');
      const openGeneric=async()=>{
        await rail.getByRole('button',{name:'Settings',exact:true}).click();
        await page.getByRole('button',{name:/Extension repositories Add or remove/}).click();
      };
      await openGeneric();
      const panel=read.locator('[data-ui="reader-repositories"]'),disclosure=panel.getByRole('button',{name:'Manage Kotatsu repositories',exact:true});
      await disclosure.waitFor();
      assert.equal(await disclosure.getAttribute('aria-expanded'),'false');
      assert.equal(await panel.locator('[data-ui="redo-repositories"]').count(),0);
      await page.waitForTimeout(300);
      assert.equal(await requestCount(),0,'Generic native repository management remains passive');
      await disclosure.click();
      const manage=panel.locator('[data-ui="redo-repositories"]');
      await manage.getByText('No Kotatsu repositories added.',{exact:true}).waitFor();
      assert.equal(await disclosure.getAttribute('aria-expanded'),'true');
      assert.ok(await requestCount()>0,'Explicit disclosure loads Kotatsu repository inventory');
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'native-reader-kotatsu-explicit-'+width+'.png'),animations:'disabled'});
      await disclosure.click();
      await manage.waitFor({state:'detached'});
      await disclosure.focus(); await disclosure.press('Enter');
      await manage.getByText('No Kotatsu repositories added.',{exact:true}).waitFor();
      await disclosure.press('Space'); await manage.waitFor({state:'detached'});
      const afterDisclosure=await requestCount();
      await rail.getByRole('button',{name:'Library',exact:true}).click();
      await openGeneric();
      await disclosure.waitFor();
      assert.equal(await disclosure.getAttribute('aria-expanded'),'false');
      await page.waitForTimeout(300);
      assert.equal(await requestCount(),afterDisclosure,'Revisiting generic repositories does not reactivate Kotatsu');
      await rail.getByRole('button',{name:'Browse',exact:true}).click();
      await rail.getByRole('button',{name:'Extensions',exact:true}).click();
      await read.getByRole('group',{name:'Extension engine'}).getByRole('button',{name:'Kotatsu',exact:true}).click();
      await read.locator('[data-ui="kotatsu-directory-disclosure"]').getByRole('button',{name:'Source directories'}).click();
      const workspace=read.locator('[data-ui="redo-repositories"]');
      await workspace.getByText('No Kotatsu repositories added.',{exact:true}).waitFor();
      assert.ok(await requestCount()>afterDisclosure,'Explicit Kotatsu source tab still loads actual engine request');
      await workspace.getByRole('button',{name:'Manage repositories',exact:true}).click();
      await panel.locator('[data-ui="redo-repositories"]').getByText('No Kotatsu repositories added.',{exact:true}).waitFor();
      assert.equal(await disclosure.getAttribute('aria-expanded'),'true','Explicit Kotatsu Manage opens matching section directly');
      assert.deepEqual(errors,[]);
    }finally{await page.close();}
  }
}
