import assert from 'node:assert/strict';
import { join } from 'node:path';

// Authored bridge fixture: validates renderer behavior, not live provider health.
export async function verifyReaderProviderTransitionBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  for(const width of [2048,440]){
    const page=await browser.newPage({viewport:{width,height:width===2048?1124:844},locale:'en-GB',reducedMotion:'reduce'});
    page.setDefaultTimeout(20000);
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    try{
      await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
      await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+function(){
        if(window.top!==window)return;
        localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('read'));
        const bridge=window.aiostreamsApp;
        bridge.nativeAidokuDirectory=true;
        window.__readerFixture.redoFixture={binding:'a'.repeat(64),revision:'a'.repeat(40),saved:false,progress:null,active:null,sourceId:'ORIGINAL_HTML',searchProof:{calls:[],held:null}};
        const repos=[{repository:'community',name:'Aidoku Community Sources',indexSha256:'c'.repeat(64),sourceCount:2,origin:'bundled'},{repository:'amqx',name:"Amqx's Sources",indexSha256:'d'.repeat(64),sourceCount:1,origin:'bundled'},{repository:'popmango',name:'PoppingMango Sources',indexSha256:'e'.repeat(64),sourceCount:1,origin:'bundled'}];
        const sample=[{repository:'community',id:'en.fixture-a',name:'Original fixture A',version:2,languages:['en'],contentRating:0,minAppVersion:null,sourceHost:'a.example.invalid',capability:'fixture-verified',saved:false,reviewRequired:false,sourceBinding:'1'.repeat(64),repositoryIndexSha256:repos[0].indexSha256},{repository:'community',id:'fr.fixture-b',name:'Original fixture B',version:1,languages:['fr'],contentRating:0,minAppVersion:null,sourceHost:'b.example.invalid',capability:'manifest-verified',saved:false,reviewRequired:false,sourceBinding:'2'.repeat(64),repositoryIndexSha256:repos[0].indexSha256},{repository:'amqx',id:'en.fixture-a',name:'Alternate fixture A',version:3,languages:['en'],contentRating:0,minAppVersion:'0.9',sourceHost:'amqx.example.invalid',capability:'directory-only',saved:false,reviewRequired:false,sourceBinding:'3'.repeat(64),repositoryIndexSha256:repos[1].indexSha256},{repository:'popmango',id:'en.fixture-c',name:'Original fixture C',version:1,languages:['en'],contentRating:0,minAppVersion:null,sourceHost:'c.example.invalid',capability:'directory-only',saved:false,reviewRequired:false,sourceBinding:'4'.repeat(64),repositoryIndexSha256:repos[2].indexSha256}];
        const state=window.__aidokuDirectoryFixture={requests:[],sample,repos,held:[]};
        const listeners=new Set(), subscribe=bridge.subscribe.bind(bridge),send=bridge.send.bind(bridge);
        bridge.subscribe=listener=>{listeners.add(listener);const unsubscribe=subscribe(listener);return()=>{listeners.delete(listener);unsubscribe();}};
        bridge.send=message=>{if(message.type==='read-request'&&message.action.kind==='redo-community-scores'){const action=message.action;window.__readerFixture.requests.push(action);const now=Math.floor(Date.now()/1000);queueMicrotask(()=>{for(const listener of listeners)listener({type:'read-result',request:message.request,data:{region:action.region,generatedAt:now-120,fetchedAt:now,stale:false,sources:[{sourceId:'ORIGINAL_HTML',stability:.40,samples:20},{sourceId:'SECOND_HTML',stability:.90,samples:30}]},error:null});});return;}if(message.type==='read-request'&&message.action.kind==='engine-read'){const q=message.action.request;const f=window.__readerFixture.redoFixture;const ids=['ORIGINAL_HTML','SECOND_HTML'];const names=['Original HTML source','Second HTML source'];const emit=(data,error=null)=>queueMicrotask(()=>{for(const listener of listeners)listener({type:'read-result',request:message.request,data,error});});if(q.kind==='source-inventory'&&q.engine==='kotatsu-redo'){window.__readerFixture.requests.push(message.action);const inventory={engine:'kotatsu-redo',complete:true,totalCount:2,revision:'a'.repeat(40),healthRuntime:'d'.repeat(64),nodes:ids.map((id,i)=>({identity:{kind:'source',engine:'kotatsu-redo',id},name:names[i],lang:'en',displayName:null,supportsLatest:null,isConfigurable:null,contentWarning:null,contentType:'MANGA',sourceBinding:(i?'b':'a').repeat(64),upstreamBroken:false,desktopReadable:true,supportsSearch:true}))};if(f.searchProof.holdReplayInventory){f.searchProof.holdReplayInventory=false;f.searchProof.held=()=>{f.searchProof.held=null;emit(inventory);};return;}emit(inventory);return;}if(q.kind==='catalogue'&&q.source?.engine==='kotatsu-redo'&&ids.includes(q.source.id)){f.sourceId=q.source.id;f.catalogueOwner=q.source.id;if(q.mode==='search'){window.__readerFixture.requests.push(message.action);f.searchProof.calls.push([q.query,q.source.id]);const result={engine:'kotatsu-redo',source:q.source,items:[{identity:{kind:'manga',engine:'kotatsu-redo',id:q.source.id+':-9223372036854775808'},title:q.query==='Stale'?'Stale result must be ignored':'Original Redo title',authors:[],contentRating:null,state:null}],nextPage:null};if(q.query==='Partial'&&q.source.id==='SECOND_HTML'||q.query==='Stale'&&q.source.id==='ORIGINAL_HTML'){f.searchProof.held=()=>{f.searchProof.held=null;if(q.query==='Partial')emit(null,'Fixture second source unavailable');else emit(result);};return;}emit(result);return;}}if(q.kind==='manga'&&q.manga?.engine==='kotatsu-redo'&&!q.manga.id.startsWith((f.catalogueOwner??'NO_OWNER')+':')){window.__readerFixture.requests.push(message.action);emit(null,'Fixture details refused: former source worker no longer active');return;}}if(message.type!=='read-request'||message.action.kind!=='aidoku')return send(message);const action=message.action.request;state.requests.push(action);if(action.kind==='save-source'||action.kind==='remove-source'){const row=sample.find(s=>s.id===action.source?.id&&s.repository===action.source?.repository);if(row&&row.sourceBinding===action.expectedBinding){row.saved=action.kind==='save-source';row.reviewRequired=false;}}const items=action.kind==='directory'||action.kind==='refresh-repository'?sample:sample.filter(s=>s.saved);queueMicrotask(()=>{for(const listener of listeners)listener({type:'read-result',request:message.request,data:{engine:'aidoku',items:structuredClone(items),revision:'a'.repeat(64),heldSources:structuredClone(state.held),repositories:structuredClone(repos),legacyRecoveryAvailable:false,refresh:'explicit',...(action.kind==='refresh-repository'?{refreshOutcome:'unchanged'}:{}),runtime:'not-admitted',liveVerified:0},error:null});});};
      }.toString()+')();'});
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      await page.getByText('Tsugi Original Fixture',{exact:true}).last().waitFor();
      await page.getByRole('navigation',{name:'Reading sections'}).getByRole('button',{name:'Extensions',exact:true}).click();
      const browserPanel=page.locator('[data-ui="extension-browser"]');
      const header=browserPanel.locator('[data-ui="extension-header"]');
      await header.waitFor();
      const providers=header.getByRole('group',{name:'Extension engine'});
      const kotatsu=providers.locator('[data-provider="kotatsu"]'),aidoku=providers.locator('[data-provider="aidoku"]');
      assert.equal(await kotatsu.getAttribute('aria-pressed'),'true');
      assert.equal(await providers.getByRole('button').count(),2);
      assert.equal(await providers.getByText('Mihon recovery',{exact:true}).count(),0);
      assert.equal(await header.getByRole('button',{name:'Mihon recovery'}).count(),1);
      assert.equal(await page.locator('.tsugi-reading-header .tsugi-manga-global-search').count(),1);
      await page.waitForFunction(()=>[...document.querySelectorAll('.yomi-extension-provider img')].every(i=>i.complete&&i.naturalWidth===72));
      assert.ok(await header.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      const kotatsuDirectory=browserPanel.locator('[data-ui="redo-source-directory"]');
      assert.equal(await page.evaluate(()=>window.__readerFixture.requests.filter(a=>a.kind==='redo-community-scores').length),0,'never fetch community ranking on opening directory');
      await kotatsuDirectory.getByText('Community search ranking',{exact:true}).click();
      await kotatsuDirectory.getByRole('button',{name:'Show community-ranked candidates'}).click();
      await kotatsuDirectory.getByRole('button',{name:'Hide community search signals'}).waitFor();
      assert.deepEqual(await kotatsuDirectory.locator('[data-redo-discover]').evaluateAll(rows=>rows.map(r=>r.getAttribute('data-redo-discover'))),['SECOND_HTML','ORIGINAL_HTML']);
      assert.equal(await kotatsuDirectory.getByText('No recent reading checks on this device.',{exact:true}).count(),1,'community signals never promote reading health');
      assert.equal(await page.evaluate(()=>window.__readerFixture.requests.filter(a=>a.kind==='redo-community-scores').length),1);
      await kotatsuDirectory.getByRole('button',{name:'Hide community search signals'}).click();
      await kotatsuDirectory.getByText('Community search ranking',{exact:true}).click();
      await kotatsuDirectory.getByRole('checkbox',{name:'Show unverified candidates'}).check();
      await page.evaluate(()=>{localStorage.setItem('tsugi.redo.local-health.v1',JSON.stringify({receipts:['ORIGINAL_HTML','SECOND_HTML'].map((sourceId,i)=>({sourceId,revision:'a'.repeat(40),runtimeRevision:'d'.repeat(64),sourceBinding:(i?'b':'a').repeat(64),checkedAt:Date.now(),status:'readable'})),pending:[]}));window.dispatchEvent(new Event('tsugi-redo-local-health-changed'));});
      const originalSource=kotatsuDirectory.locator('[data-redo-discover="ORIGINAL_HTML"]');
      await originalSource.getByRole('button',{name:'Add source',exact:true}).click();
      await originalSource.getByRole('button',{name:'Remove source',exact:true}).waitFor();
      const secondSource=kotatsuDirectory.locator('[data-redo-discover="SECOND_HTML"]');
      await secondSource.getByRole('button',{name:'Add source',exact:true}).click();
      await secondSource.getByRole('button',{name:'Remove source',exact:true}).waitFor();
      await secondSource.getByRole('button',{name:'Remove source',exact:true}).isEnabled();await page.mouse.move(8,8);
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,`reader-provider-kotatsu-${width}.png`),animations:'disabled'});
      const before=await page.evaluate(()=>window.__readerFixture.requests.length);
      await page.getByRole('navigation',{name:'Reading sections'}).getByRole('button',{name:'Browse',exact:true}).click();
      await page.locator('[data-redo-source="ORIGINAL_HTML"]').waitFor();
      await page.locator('[data-redo-source="SECOND_HTML"]').waitFor();
      assert.equal(await page.locator('[data-ui="installed-source-row"]').count(),0);
      const proof=()=>page.evaluate(()=>window.__readerFixture.redoFixture.searchProof.calls);
      const release=()=>page.evaluate(()=>window.__readerFixture.redoFixture.searchProof.held());
      assert.deepEqual(await proof(),[],'no source search merely by visiting Browse with saved sources');
      const topSearch=page.locator('.tsugi-reading-header').getByRole('textbox',{name:'Global manga search',exact:true});
      await topSearch.fill('Partial');await topSearch.press('Enter');
      const searchWorkspace=page.locator('.tsugi-global-search-workspace');
      const field=searchWorkspace.getByRole('textbox',{name:'Global manga search',exact:true});
      await field.waitFor();
      const firstGroup=page.getByRole('region',{name:'Original HTML source',exact:true}),secondGroup=page.getByRole('region',{name:'Second HTML source',exact:true});
      const firstResult=firstGroup.getByRole('button',{name:'Original Redo title',exact:true}),secondResult=secondGroup.getByRole('button',{name:'Original Redo title',exact:true});
      await firstResult.waitFor();
      await page.waitForFunction(()=>!!window.__readerFixture.redoFixture.searchProof.held);
      assert.deepEqual(await proof(),[['Partial','ORIGINAL_HTML'],['Partial','SECOND_HTML']]);
      assert.equal(await firstResult.isVisible(),true,'healthy partial results visible while second source is pending');
      await release();await secondGroup.getByRole('alert').filter({hasText:'Fixture second source unavailable'}).waitFor();
      await firstResult.waitFor();assert.ok(await firstResult.isEnabled(),'healthy results remain usable after a failed source');

      // Submit a second explicit query while its first native catalogue is
      // held, then replace it. No competing native worker or stale cards.
      await field.fill('Stale');await field.press('Enter');
      await page.waitForFunction(()=>!!window.__readerFixture.redoFixture.searchProof.held);
      await field.fill('Replacement');
      assert.ok(await searchWorkspace.getByRole('button',{name:'Search',exact:true}).isEnabled(),'replacement query is available during an in-flight lookup');
      await searchWorkspace.getByRole('button',{name:'Search',exact:true}).click();
      assert.deepEqual(await proof(),[['Partial','ORIGINAL_HTML'],['Partial','SECOND_HTML'],['Stale','ORIGINAL_HTML']],'single native worker remains serialized');
      await release();
      await firstResult.waitFor();await secondResult.waitFor();
      assert.equal(await page.getByText('Stale result must be ignored',{exact:true}).count(),0);
      assert.deepEqual(await proof(),[['Partial','ORIGINAL_HTML'],['Partial','SECOND_HTML'],['Stale','ORIGINAL_HTML'],['Replacement','ORIGINAL_HTML'],['Replacement','SECOND_HTML']]);
      await page.waitForFunction(()=>window.__readerFixture.redoFixture.catalogueOwner==='SECOND_HTML');
      // Opening a result is its own replay, even after globalSearching is
      // false. The global Actions palette can leave Reader during the held
      // inventory; its late reply must not start a hidden catalogue or detail.
      await page.evaluate(()=>{window.__readerFixture.redoFixture.searchProof.holdReplayInventory=true;});
      const beforeReplay=await page.evaluate(()=>window.__readerFixture.requests.length);
      await firstResult.click();
      await page.waitForFunction(()=>!!window.__readerFixture.redoFixture.searchProof.held);
      await page.keyboard.press('Control+Shift+k');
      const actions=page.getByRole('dialog',{name:'Actions',exact:true});await actions.waitFor();
      await actions.getByRole('list',{name:'Available actions'}).getByRole('button',{name:'Open Music',exact:true}).click();
      const music=page.locator('[data-page="music"]:visible');await music.waitFor();
      await page.locator('[data-page="read"]').waitFor({state:'hidden'});
      await release();
      await page.waitForFunction(()=>{const card=document.querySelector('[data-page="read"] .tsugi-global-search-workspace section[aria-label="Original HTML source"] button');return card instanceof HTMLButtonElement&&!card.disabled;});
      assert.deepEqual(await page.evaluate(before=>window.__readerFixture.requests.slice(before).filter(a=>a.kind==='engine-read'&&['catalogue','manga'].includes(a.request.kind)),beforeReplay),[],'late hidden replay issues no follow-up catalogue or details');
      assert.equal(await page.locator('[data-ui="redo-details"]').count(),0);
      const musicSources=music.getByRole('dialog',{name:'Music sources',exact:true});
      if(await musicSources.isVisible())await musicSources.getByRole('button',{name:'Close',exact:true}).click();
      await music.getByRole('navigation',{name:'Media sections'}).getByRole('button',{name:'Read',exact:true}).click();
      await searchWorkspace.waitFor();await firstResult.waitFor();
      assert.ok(await firstResult.isEnabled(),'returning preserves the prior result without hidden replay');
      await firstResult.click();await page.locator('[data-ui="redo-details"]').waitFor();
      assert.deepEqual(await proof(),[['Partial','ORIGINAL_HTML'],['Partial','SECOND_HTML'],['Stale','ORIGINAL_HTML'],['Replacement','ORIGINAL_HTML'],['Replacement','SECOND_HTML'],['Replacement','ORIGINAL_HTML']]);
      assert.equal(await page.evaluate(()=>window.__readerFixture.redoFixture.catalogueOwner),'ORIGINAL_HTML');
      assert.ok(await page.evaluate(()=>window.__readerFixture.requests.some(a=>a.kind==='engine-read'&&a.request.kind==='manga'&&a.request.manga.id==='ORIGINAL_HTML:-9223372036854775808')));
      assert.equal(await page.evaluate(before=>window.__readerFixture.requests.slice(before).filter(a=>['global-catalogue','sources','catalogue'].includes(a.kind)).length,before),0,'normal search never calls a legacy provider catalogue; installed metadata may refresh on ordinary Sources entry');
      console.log('PASS saved Kotatsu top search, partial failure, latest explicit query, hidden replay cancellation, single-worker exact replay',width);
      await page.getByRole('navigation',{name:'Reading sections'}).getByRole('button',{name:'Extensions',exact:true}).click();
      await aidoku.focus();await page.keyboard.press('Enter');
      const directory=browserPanel.locator('[data-ui="aidoku-source-directory"]');
      await directory.getByText('No verified readable sources yet.',{exact:true}).waitFor();
      assert.equal(await browserPanel.locator('[data-aidoku-source]').count(),0);
      assert.equal(await aidoku.getAttribute('aria-pressed'),'true');
      await directory.getByRole('checkbox',{name:'Inspect unverified candidates'}).check();
      const first=directory.locator('[data-aidoku-source="community:en.fixture-a"]');await first.waitFor();
      assert.ok((await first.innerText()).includes('Controlled image decode passed'));
      await directory.getByText('Chapter manifest tested · Image decoding unverified',{exact:true}).waitFor();
      assert.equal(await directory.locator('[data-aidoku-source="amqx:en.fixture-a"]').count(),0,'Preferred hides unselected alternate package, not the distinct source');
      await first.getByRole('button',{name:'Save candidate'}).click();await first.getByRole('button',{name:'Remove from shortlist'}).waitFor();
      assert.equal(await first.getByRole('button').count(),1,'no reading button for unverified entries');
      await directory.getByRole('combobox',{name:'Aidoku repository'}).selectOption('all');
      const alternate=directory.locator('[data-aidoku-source="amqx:en.fixture-a"]');await alternate.waitFor();assert.ok(!(await alternate.innerText()).includes('Controlled image decode passed'),'same-ID fork cannot inherit fixture verification');
      await alternate.getByRole('button',{name:'Save candidate'}).click();await alternate.getByRole('button',{name:'Remove from shortlist'}).waitFor();
      await directory.getByRole('combobox',{name:'Aidoku repository'}).selectOption('preferred');await alternate.waitFor();
      assert.ok(await first.getByRole('button',{name:'Remove from shortlist'}).isVisible(),'both exact repository saves survive independently');
      await page.locator('.tsugi-reading-header .tsugi-manga-global-search input').fill('');await page.mouse.move(8,8);
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,`reader-provider-aidoku-${width}.png`),animations:'disabled'});
      assert.deepEqual(await page.evaluate(()=>window.__aidokuDirectoryFixture.requests.map(x=>x.kind)),['directory','save-source','directory','save-source','directory']);
      const saved=await page.evaluate(()=>window.__aidokuDirectoryFixture.requests.filter(a=>a.kind==='save-source'));assert.deepEqual(saved.map(a=>[a.source.repository,a.source.id,a.expectedBinding]),[['community','en.fixture-a','1'.repeat(64)],['amqx','en.fixture-a','3'.repeat(64)]]);
      assert.equal(await page.evaluate(()=>window.__aidokuDirectoryFixture.requests.filter(a=>a.kind==='refresh-repository').length),0,'never auto-fetch index on tab entry');
      await directory.getByRole('button',{name:'Refresh repositories',exact:true}).click();await directory.getByText('Repository check complete.',{exact:true}).waitFor();
      assert.deepEqual(await page.evaluate(()=>window.__aidokuDirectoryFixture.requests.filter(a=>a.kind==='refresh-repository').map(a=>[a.repository,a.expectedIndexSha256])),[['community','c'.repeat(64)],['amqx','d'.repeat(64)],['popmango','e'.repeat(64)]]);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      assert.deepEqual(errors,[]);
    }catch(error){if(screenshotDir)await page.screenshot({path:join(screenshotDir,`reader-provider-failure-${width}.png`)}).catch(()=>{});throw error;}
    finally{await page.close();}
  }
  console.log('PASS: Kotatsu/Aidoku branded default directory, explicit legacy recovery, authored shortlist, no false reading controls, wide and compact.');
}
