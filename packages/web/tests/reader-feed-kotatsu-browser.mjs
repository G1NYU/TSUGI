import assert from 'node:assert/strict';
import { join } from 'node:path';

// Authored bridge fixture: strict last-catalogue owner, no live provider calls.
export async function verifyKotatsuFeedBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAYCAIAAAB8wupbAAAAHUlEQVR4nGOsqF3FQApgIkn1qIZRDaMaRjWQrAEA4jkBz8UryC4AAAAASUVORK5CYII=','base64');
  const a=`ORIGINAL_HTML:${'a'.repeat(64)}`, b=`SECOND_HTML:${'b'.repeat(64)}`;
  for(const width of [2048,440]){
    const page=await browser.newPage({viewport:{width,height:width===2048?1124:844},locale:'en-GB',reducedMotion:'reduce'});
    page.setDefaultTimeout(20000);
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    try{
      await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
      await page.route('**/__tsugi_read/page/*',route=>route.fulfill({contentType:'image/png',body:png}));
      await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+function(){
        if(window.top!==window)return;
        localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('read'));
        localStorage.setItem('tsugi-reader-feed-v1',JSON.stringify({version:1,sources:[{sourceId:'1234',mode:'latest'}]}));
        const bridge=window.aiostreamsApp;
        const ids=['ORIGINAL_HTML','SECOND_HTML'],names=['Original HTML source','Second HTML source'];
        const revision='a'.repeat(40), repository='https://github.com/Kotatsu-Redo/kotatsu-parsers-redo';
        if(localStorage.getItem('tsugi-kotatsu-saved-sources-v1')===null)localStorage.setItem('tsugi-kotatsu-saved-sources-v1',JSON.stringify(ids.map((id,i)=>({engine:'kotatsu-redo',repository,revision,id,binding:(i?'b':'a').repeat(64),name:names[i],lang:'en'}))));
        localStorage.setItem('tsugi.redo.local-health.v1',JSON.stringify({receipts:ids.map((sourceId,i)=>({sourceId,revision,runtimeRevision:'d'.repeat(64),sourceBinding:(i?'b':'a').repeat(64),checkedAt:Date.now(),status:'readable'})),pending:[]}));
        window.__readerFixture.redoFixture={binding:'a'.repeat(64),revision,healthRuntime:'d'.repeat(64),saved:false,progress:null,active:null,sourceId:ids[0]};
        const state=window.__kotatsuFeedFixture={catalogues:[],covers:[],stale:[],legacy:[]};
        const listeners=new Set(), subscribe=bridge.subscribe.bind(bridge),send=bridge.send.bind(bridge);
        bridge.subscribe=listener=>{listeners.add(listener);const unsubscribe=subscribe(listener);return()=>{listeners.delete(listener);unsubscribe();}};
        bridge.send=message=>{
          if(message.type==='read-request'){
            const action=message.action;
            if(['catalogue','global-catalogue','source-inventory','sources'].includes(action.kind))state.legacy.push(action.kind);
            if(action.kind==='engine-read'){
              const q=action.request,f=window.__readerFixture.redoFixture;
              const emit=(data,error=null)=>queueMicrotask(()=>{for(const listener of listeners)listener({type:'read-result',request:message.request,data,error});});
              if(q.kind==='source-inventory'&&q.engine==='kotatsu-redo'){
                emit({engine:'kotatsu-redo',complete:true,totalCount:2,revision,healthRuntime:'d'.repeat(64),nodes:ids.map((id,i)=>({identity:{kind:'source',engine:'kotatsu-redo',id},name:names[i],lang:'en',displayName:null,supportsLatest:i===0,isConfigurable:null,contentWarning:null,contentType:'MANGA',sourceBinding:(i?'b':'a').repeat(64),upstreamBroken:false,desktopReadable:true,supportsSearch:true}))});return;
              }
              if(q.kind==='catalogue'&&q.source?.engine==='kotatsu-redo'&&ids.includes(q.source.id)){
                state.catalogues.push([q.source.id,q.mode,q.page]);f.sourceId=q.source.id;f.catalogueOwner=q.source.id;
              }
              if((q.kind==='cover'||q.kind==='manga')&&q.manga?.engine==='kotatsu-redo'){
                if(q.kind==='cover')state.covers.push(q.manga.id);
                if(!q.manga.id.startsWith((f.catalogueOwner??'NO_OWNER')+':')){state.stale.push([q.kind,q.manga.id]);emit(null,'Fixture refused previous native catalogue owner');return;}
              }
            }
          }
          return send(message);
        };
      }.toString()+')();'});
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      const rail=page.getByRole('navigation',{name:'Reading sections'});
      await rail.getByRole('button',{name:'Feed',exact:true}).click();
      const feed=page.locator('[data-ui="source-feed"]');await feed.waitFor();
      const choices=feed.getByRole('combobox',{name:'Add a Feed source',exact:true});
      await choices.selectOption(a);await feed.getByRole('button',{name:'Add to Feed',exact:true}).click();
      await choices.selectOption(b);await feed.getByRole('button',{name:'Add to Feed',exact:true}).click();
      await feed.getByRole('combobox',{name:'Feed mode for Original HTML source',exact:true}).selectOption('latest');
      assert.equal(await feed.getByRole('combobox',{name:'Feed mode for Second HTML source',exact:true}).locator('option[value="latest"]').evaluate(el=>el.disabled),true);
      assert.deepEqual(await page.evaluate(()=>window.__kotatsuFeedFixture.catalogues),[],'opening, selection and mode changes never fetch a provider');
      await feed.getByRole('button',{name:'Refresh feed',exact:true}).click();
      const first=feed.locator(`[data-feed-source="${a}"]`),second=feed.locator(`[data-feed-source="${b}"]`);
      await first.locator('.tsugi-manga-card').first().waitFor();await second.locator('.tsugi-manga-card').first().waitFor();
      await feed.getByText('Feed refresh finished.',{exact:false}).waitFor();
      assert.deepEqual(await page.evaluate(()=>window.__kotatsuFeedFixture.catalogues),[['ORIGINAL_HTML','latest',1],['SECOND_HTML','popular',1]]);
      assert.equal(await first.locator('img[data-cover-origin="source"]').count(),0,'inactive first source uses fallback, not native cover fetch');
      await second.locator('.tsugi-manga-card').first().scrollIntoViewIfNeeded();
      await second.locator('img[data-cover-origin="source"]').waitFor();
      await page.waitForFunction(()=>[...document.querySelectorAll('[data-feed-source] img[data-cover-origin="source"]')].some(i=>i.complete&&i.naturalWidth===16));
      assert.deepEqual(await page.evaluate(()=>window.__kotatsuFeedFixture.covers),['SECOND_HTML:-9223372036854775808']);
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,`kotatsu-feed-${width}.png`),animations:'disabled'});
      await first.locator('.tsugi-manga-card').first().click();
      await page.locator('[data-ui="redo-details"]').waitFor();
      assert.deepEqual(await page.evaluate(()=>window.__kotatsuFeedFixture.catalogues),[['ORIGINAL_HTML','latest',1],['SECOND_HTML','popular',1],['ORIGINAL_HTML','latest',1]],'must replay exact first result despite shared worker last on second source');
      assert.equal(await page.evaluate(()=>window.__readerFixture.redoFixture.catalogueOwner),'ORIGINAL_HTML');
      await page.locator('[data-ui="redo-details"]').getByRole('button',{name:'Back',exact:true}).click();
      await feed.waitFor();await first.locator('.tsugi-manga-card').first().waitFor();
      await second.locator('.tsugi-manga-card').first().scrollIntoViewIfNeeded();
      await second.locator('img[data-cover-origin="source"]').waitFor();
      assert.equal(await page.evaluate(()=>window.__kotatsuFeedFixture.covers.filter(id=>id.startsWith('SECOND_HTML:')).length),1,'cached exact-binding cover reused after native owner changed');
      assert.deepEqual(await page.evaluate(()=>window.__kotatsuFeedFixture.stale),[]);
      assert.deepEqual(await page.evaluate(()=>window.__kotatsuFeedFixture.legacy),[]);
      assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-reader-feed-v1'))),{version:1,sources:[{sourceId:'1234',mode:'latest'}]});
      assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-reader-feed-kotatsu-v1')).sources),[{sourceId:a,mode:'latest'},{sourceId:b,mode:'popular'}]);
      assert.ok(await feed.evaluate(el=>el.scrollWidth<=el.clientWidth+1));assert.deepEqual(errors,[]);
    }catch(error){if(screenshotDir)await page.screenshot({path:join(screenshotDir,`kotatsu-feed-failure-${width}.png`)}).catch(()=>{});throw error;}
    finally{await page.close();}
  }
  console.log('PASS: Kotatsu Feed selection, latest/popular, explicit sequential refresh, safe cover gate/cache, replay exact previous source, preserved legacy prefs, wide and compact.');
}
