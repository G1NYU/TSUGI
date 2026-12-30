import assert from 'node:assert/strict';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifyLocalLibrarySearchBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  const page=await browser.newPage({viewport:{width:1440,height:900},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(20_000);
  const external=[];
  const novelId='1'.repeat(32);
  try {
    await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${installStremioFixture.toString()})(false);(${(function(id){
      localStorage.setItem('tsugi-onboarding-complete-v1','true');
      localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('music'));
      localStorage.setItem('aiostreams-desktop-music-remember-v1','true');
      localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9',kind:'youtube-music',url:'https://music.youtube.com/'}]));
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
      const rail=page.locator('[data-page="music"] [data-rail-primary="search"]');
      await rail.waitFor({timeout:60_000});await rail.focus();
      await page.keyboard.press('Control+k');
      return page.getByRole('dialog',{name:'My Library',exact:true});
    }
    const dialog=await enter();
    const before=external.length;
    const search=dialog.getByRole('searchbox',{name:'Search My Library',exact:true});
    await search.fill('Shared fixture');
    const results=dialog.getByRole('list',{name:'Saved search results'});
    await results.getByRole('button',{name:'Shared fixture Watch',exact:true}).waitFor();
    await search.focus();await page.keyboard.press('ArrowDown');
    assert.equal(await results.getByRole('button').first().evaluate(node=>document.activeElement===node),true,'My Library shares the current global palette arrow navigation');
    await page.keyboard.press('End');
    assert.equal(await dialog.locator('[data-library-navigation]:not(:disabled)').last().evaluate(node=>document.activeElement===node),true,'End reaches the final eligible palette action');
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
  } catch(error) {
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'local-library-functional-failed.png'),animations:'disabled'}).catch(()=>{});
    throw error;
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
      await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${installStremioFixture.toString()})(false);(${(function(n){
        localStorage.setItem('tsugi-onboarding-complete-v1','true');
      localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('music'));
      localStorage.setItem('aiostreams-desktop-music-remember-v1','true');
      localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9',kind:'youtube-music',url:'https://music.youtube.com/'}]));
        localStorage.setItem('tsugi-remembered-watch-profile-v1','1');
        localStorage.setItem('tsugi-streaming-destination-v1',JSON.stringify('home'));
        window.__readerFixture.performanceRows=Array.from({length:n-2},(_,i)=>({
          id:String(1000+i),sourceId:'12345',inLibrary:true,unreadCount:0,
          title:i>=n-20&&i<n-14?'Épreuve needle '+['amber','birch','cedar','dahlia','elm','fir'][i-(n-20)]+' 東京':'Fixture item '+i+' 日本語',
          author:'Créateur '+i,
        }));
        window.__stremioFixture.profiles[0].collections={favorites:[],queue:[]};
      }).toString()})(${size});`});
      await page.route('**/*',route=>{
        if(new URL(route.request().url()).origin===origin)return route.continue();
        external.push(route.request().url());return route.abort();
      });
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      const rail=page.locator('[data-page="music"] [data-rail-primary="search"]');
      await rail.waitFor({timeout:60_000});await rail.focus();
      const coldStart=Date.now();
      await page.keyboard.press('Control+k');
      const dialog=page.getByRole('dialog',{name:'My Library',exact:true});
      await dialog.waitFor();
      await dialog.getByText('Loading your saved items…',{exact:true}).waitFor({state:'hidden'});
      const coldDialogAndSnapshotMs=Date.now()-coldStart;
      await page.setViewportSize({width,height:900});await page.bringToFront();
      const search=dialog.getByRole('searchbox',{name:'Search My Library',exact:true});
      const results=dialog.getByRole('list',{name:'Saved search results'});
      await dialog.getByRole('combobox',{name:'Library section'}).selectOption('manga');
      const samples=[];
      for(let trial=0;trial<6;trial++){
        const token=['amber','birch','cedar','dahlia','elm','fir'][trial];
        const query='epreuve needle '+token+' 東京';
        const expected='Épreuve needle '+token+' 東京';
        await search.evaluate((field,{expected,query})=>{
          const probe=window.__librarySearchScaleProbe={started:0,commit:0,paint:0,trusted:false,source:''};
          const dialog=field.closest('dialog');
          const check=source=>{
            if(!probe.started||probe.commit)return;
            const list=dialog.querySelector('[aria-label="Saved search results"]');
            if(![...list?.querySelectorAll('button strong')??[]].some(node=>node.textContent===expected))return;
            probe.commit=performance.now();probe.source=source;
            observer.disconnect();document.removeEventListener('input',capture,true);
            requestAnimationFrame(()=>requestAnimationFrame(()=>{probe.paint=performance.now()}));
          };
          const observer=new MutationObserver(()=>check('mutation'));
          observer.observe(dialog,{childList:true,subtree:true,characterData:true});
          const capture=event=>{
            if(!(event.target instanceof HTMLInputElement)||event.target.value!==query||!dialog.contains(event.target)||probe.started)return;
            probe.started=performance.now();probe.trusted=event.isTrusted;
            const poll=()=>{
              check('frame');
              if(!probe.commit&&performance.now()-probe.started<5000)requestAnimationFrame(poll);
            };
            requestAnimationFrame(poll);check('input');
          };
          document.addEventListener('input',capture,true);
        },{expected,query});
        await search.fill(query);
        await results.getByText(expected,{exact:true}).waitFor();
        try {
          await page.waitForFunction(()=>window.__librarySearchScaleProbe?.paint>0,null,{timeout:7_000,polling:20});
        } catch(error) {
          const debug=await page.evaluate(()=>({probe:window.__librarySearchScaleProbe,visibility:document.visibilityState,focus:document.hasFocus(),result:[...document.querySelectorAll('[aria-label="Saved search results"] button strong')].map(node=>node.textContent)}));
          throw new Error('Search timing witness missing: '+JSON.stringify({size,width,trial,expected,...debug}),{cause:error});
        }
        const timing=await page.evaluate(()=>window.__librarySearchScaleProbe);
        assert.equal(timing.trusted,true,'measure real browser input');
        assert.equal(await results.getByRole('button').count(),1,'only exact ranked match returned');
        assert.ok(timing.commit>=timing.started&&timing.paint>=timing.commit);
        samples.push({trial,observation:timing.source,commitMs:timing.commit-timing.started,paintBoundMs:timing.paint-timing.started});
      }
      // A deliberately missing title and a scoped search never cause provider access.
      await search.fill('definitely absent needle');
      await dialog.getByText('No saved items matched.',{exact:true}).waitFor();
      await search.fill('epreuve needle fir 東京');
      await results.getByText('Épreuve needle fir 東京',{exact:true}).waitFor();
      assert.equal(await results.getByRole('button').count(),1);
      assert.ok(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth+1),'search dialog fits compact width');
      assert.ok(await page.evaluate(()=>window.__readerFixture.requests.some(action=>action.kind==='library')));
      assert.ok(!external.some(url=>/epreuve|needle|%E6%9D%B1%E4%BA%AC/i.test(url)),'synthetic search never leaves device');
      assert.deepEqual(errors,[]);
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,`local-library-scale-${size}-${width}.png`),animations:'disabled'});
      const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
      console.log('LOCAL_LIBRARY_PERF '+JSON.stringify({size,width,arm:process.env.TSUGI_LOCAL_LIBRARY_ARM,coldDialogAndSnapshotMs,samples,warmCommitMedian:median(samples.slice(1).map(row=>row.commitMs)),warmPaintBoundMedian:median(samples.slice(1).map(row=>row.paintBoundMs))}));
    } catch(error) {
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,`local-library-scale-failed-${size}-${width}.png`),animations:'disabled'}).catch(()=>{});
      throw error;
    } finally {await page.close();}
  }
}
