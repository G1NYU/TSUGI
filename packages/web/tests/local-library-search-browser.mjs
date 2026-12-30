import assert from 'node:assert/strict';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifyLocalLibrarySearchBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  const page=await browser.newPage({viewport:{width:1440,height:900},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(20_000);
  const external=[];
  const novelId='1'.repeat(32);
  try {
    await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${installStremioFixture.toString()})();(${(function(id){
      localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('video'));
      localStorage.setItem('tsugi-remembered-watch-profile-v1','1');
      localStorage.setItem('tsugi-streaming-destination-v1',JSON.stringify('home'));
      localStorage.setItem('tsugi-light-novels-v1',JSON.stringify({version:1,entries:[{id,title:'Shared fixture',edition:'Original novel',status:'reading',volume:1,chapter:2,bookId:null,updatedAt:100}]}));
      localStorage.setItem('tsugi-independent-playlists-v1',JSON.stringify([{id:'fixture-playlist',name:'Shared fixture',tracks:[]}]));
      window.__readerFixture.vaultJobs=[{id:'vault-fixture-doc',state:'done',bytes:100,total:100,error:null,vault_title:'Shared fixture.epub'}];
      const f=window.__stremioFixture;
      f.profiles[0].collections={favorites:[{id:'tt1234',mediaType:'series',name:'Shared fixture'}],queue:[]};
      f.profiles.push({...structuredClone(f.profiles[0]),profileId:2,name:'Hidden profile',collections:{favorites:[{id:'tt999',mediaType:'movie',name:'Shared fixture private'}],queue:[]}});
    }).toString()})('${novelId}');`});
    await page.route('**/*',route=>{
      if(new URL(route.request().url()).origin===origin)return route.continue();
      external.push(route.request().url());
      return route.abort();
    });
    async function enter() {
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      const watch=page.locator('[data-page="direct-watch"]');
      await watch.locator('[data-ui="watch-rail-search"]').getByRole('button',{name:'Search movies & series',exact:true}).click();
      await watch.getByRole('dialog',{name:'Search titles',exact:true}).getByRole('button',{name:'My Library',exact:true}).click();
      return page.getByRole('dialog',{name:'My Library',exact:true});
    }
    const dialog=await enter();
    const before=external.length;
    const search=dialog.getByRole('searchbox',{name:'Search My Library',exact:true});
    await search.fill('Shared fixture');
    const results=dialog.getByRole('list',{name:'Saved search results'});
    await results.getByRole('button',{name:'Shared fixture Watch',exact:true}).waitFor();
    await search.focus();await page.keyboard.press('ArrowDown');
    assert.equal(await results.getByRole('button').first().evaluate(node=>document.activeElement===node),true,'direct My Library now shares the same arrow navigation');
    await page.keyboard.press('End');
    assert.equal(await results.getByRole('button').last().evaluate(node=>document.activeElement===node),true);
    await page.keyboard.press('Home');
    assert.equal(await results.getByRole('button').first().evaluate(node=>document.activeElement===node),true);
    assert.equal(await results.getByText('Shared fixture private',{exact:true}).count(),0);
    await page.evaluate(()=>window.__stremioFixture.active=2);
    await results.getByRole('button',{name:'Shared fixture Watch',exact:true}).click();
    await dialog.getByRole('alert').getByText(/no longer available/).waitFor();
    await page.evaluate(()=>window.__stremioFixture.active=1);
    await dialog.getByRole('combobox',{name:'Library section'}).selectOption('manga');
    await search.fill('Tsugi Original Fixture');
    await results.getByRole('button',{name:/Tsugi Original Fixture/}).waitFor();
    assert.ok(!external.slice(before).some(url=>url.includes('Shared+fixture')||url.includes('Tsugi%20Original')),'local search text never leaves the device');
    await results.getByRole('button',{name:/Tsugi Original Fixture/}).click();
    await page.locator('[data-page="read"]').getByRole('heading',{name:'Tsugi Original Fixture',exact:true}).waitFor();
    assert.ok(await page.evaluate(()=>window.__readerFixture.requests.some(action=>action.kind==='cached-manga'&&action.id===1)));
    assert.ok(await page.evaluate(()=>!window.__readerFixture.requests.some(action=>action.kind==='catalogue')));
    const after=await enter();
    await after.getByRole('combobox',{name:'Library section'}).selectOption('novel');
    await after.getByRole('searchbox',{name:'Search My Library',exact:true}).fill('Shared fixture');
    await after.getByRole('button',{name:/Shared fixture.*Original novel.*Light Novels/}).click();
    await page.locator(`[data-novel-id="${novelId}"]`).waitFor();
    const playlist=await enter();
    await playlist.getByRole('combobox',{name:'Library section'}).selectOption('playlist');
    await playlist.getByRole('searchbox',{name:'Search My Library',exact:true}).fill('Shared fixture');
    await playlist.getByRole('button',{name:/Shared fixture.*Music playlists/}).click();
    await page.locator('[data-page="music"]').getByRole('heading',{name:'Shared fixture',exact:true}).waitFor();
    assert.ok(await page.evaluate(()=>!window.__readerFixture.nativeMessages.some(msg=>msg.type==='music-audio-load')));
    const vault=await enter();
    await vault.getByRole('combobox',{name:'Library section'}).selectOption('vault');
    await vault.getByRole('searchbox',{name:'Search My Library',exact:true}).fill('Shared fixture');
    await vault.getByRole('button',{name:/Shared fixture.epub.*Vault downloads/}).click();
    await page.locator('[data-page="vault"] [data-vault-job-id="vault-fixture-doc"]').waitFor();
    assert.ok(await page.evaluate(()=>window.__readerFixture.vaultRequests.length===0));
    console.log('PASS: My Library stays local, rejects a switched Watch profile, and opens exact manga, novel, playlist and Vault records.');
  } finally {await page.close();}
  if(process.env.TSUGI_LOCAL_LIBRARY_PERF==='1') {
    await verifyScale({browser,origin,installDesktopFixture,screenshotDir});
  }
}

async function verifyScale({browser,origin,installDesktopFixture,screenshotDir}) {
  assert.equal(new URL(origin).hostname,'127.0.0.1');
  for(const size of [1000,6000,24000]) for(const width of [1440,440]) {
    const page=await browser.newPage({viewport:{width:1440,height:900},locale:'en-GB',reducedMotion:'reduce'});
    page.setDefaultTimeout(30_000);
    const errors=[], external=[];
    page.on('pageerror',error=>errors.push(String(error)));
    try {
      await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${installStremioFixture.toString()})();(${(function(n){
        localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('video'));
        localStorage.setItem('tsugi-remembered-watch-profile-v1','1');
        localStorage.setItem('tsugi-streaming-destination-v1',JSON.stringify('home'));
        window.__readerFixture.performanceRows=Array.from({length:n-2},(_,i)=>({
          id:String(1000+i),sourceId:'12345',inLibrary:true,unreadCount:0,
          title:i>=n-20&&i<n-14?'Épreuve needle '+(i-(n-20))+' 東京':'Fixture item '+i+' 日本語',
          author:'Créateur '+i,
        }));
        window.__stremioFixture.profiles[0].collections={favorites:[],queue:[]};
      }).toString()})(${size});`});
      await page.route('**/*',route=>{
        if(new URL(route.request().url()).origin===origin)return route.continue();
        external.push(route.request().url());return route.abort();
      });
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      const watch=page.locator('[data-page="direct-watch"]');
      await watch.locator('[data-ui="watch-rail-search"]').getByRole('button',{name:'Search movies & series',exact:true}).click();
      const entry=watch.getByRole('dialog',{name:'Search titles',exact:true}).getByRole('button',{name:'My Library',exact:true});
      const coldStart=Date.now();
      await entry.click();
      const dialog=page.getByRole('dialog',{name:'My Library',exact:true});
      await dialog.waitFor();
      await dialog.getByText('Loading your saved items…',{exact:true}).waitFor({state:'hidden'});
      const coldDialogAndSnapshotMs=Date.now()-coldStart;
      await page.setViewportSize({width,height:900});
      const search=dialog.getByRole('searchbox',{name:'Search My Library',exact:true});
      const results=dialog.getByRole('list',{name:'Saved search results'});
      await dialog.getByRole('combobox',{name:'Library section'}).selectOption('manga');
      const samples=[];
      for(let trial=0;trial<6;trial++){
        const query='epreuve needle '+trial+' 東京';
        const expected='Épreuve needle '+trial+' 東京';
        await search.evaluate((field,expected)=>{
          const dialog=field.closest('dialog');
          const probe=window.__librarySearchScaleProbe={started:0,commit:0,paint:0,trusted:false};
          const check=()=>{
            if(!probe.started||probe.commit)return;
            const rows=dialog.querySelectorAll('.tsugi-library-search-result strong');
            if(rows.length!==1||rows[0].textContent!==expected)return;
            probe.commit=performance.now();
            observer.disconnect();
            requestAnimationFrame(()=>requestAnimationFrame(()=>{probe.paint=performance.now()}));
          };
          const observer=new MutationObserver(check);
          observer.observe(dialog,{childList:true,subtree:true,characterData:true});
          field.addEventListener('input',event=>{probe.started=performance.now();probe.trusted=event.isTrusted;check()},{capture:true,once:true});
        },expected);
        await search.fill(query);
        await results.getByText(expected,{exact:true}).waitFor();
        await page.waitForFunction(()=>window.__librarySearchScaleProbe?.paint>0);
        const timing=await page.evaluate(()=>window.__librarySearchScaleProbe);
        assert.equal(timing.trusted,true,'measure real browser input');
        assert.equal(await results.getByRole('button').count(),1,'only exact ranked match returned');
        assert.ok(timing.commit>=timing.started&&timing.paint>=timing.commit);
        samples.push({trial,commitMs:timing.commit-timing.started,paintBoundMs:timing.paint-timing.started});
      }
      // A deliberately missing title and a scoped search never cause provider access.
      await search.fill('definitely absent needle');
      await dialog.getByText('No saved items matched.',{exact:true}).waitFor();
      await search.fill('epreuve needle 5 東京');
      await results.getByText('Épreuve needle 5 東京',{exact:true}).waitFor();
      assert.equal(await results.getByRole('button').count(),1);
      assert.ok(await page.evaluate(()=>window.__readerFixture.requests.some(action=>action.kind==='library')));
      assert.ok(!external.some(url=>/epreuve|needle|%E6%9D%B1%E4%BA%AC/i.test(url)),'synthetic search never leaves device');
      assert.deepEqual(errors,[]);
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,`local-library-scale-${size}-${width}.png`),animations:'disabled'});
      const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
      console.log('LOCAL_LIBRARY_PERF '+JSON.stringify({size,width,arm:process.env.TSUGI_LOCAL_LIBRARY_ARM,coldDialogAndSnapshotMs,samples,warmCommitMedian:median(samples.slice(1).map(row=>row.commitMs)),warmPaintBoundMedian:median(samples.slice(1).map(row=>row.paintBoundMs))}));
    } finally {await page.close();}
  }
}
