import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pdfFixture } from './ebook-fixtures.mjs';
import { installStremioFixture } from './stremio-addons-browser.mjs';

// Seed the v1.0.8 storage schema *before* navigation into the migrated app.
// Same browser context and origin, no storage copy, reset or external server.
export async function verifyMainDistributionMigrationBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  if(process.env.TSUGI_DISTRIBUTION!=='tsugi'||process.env.TSUGI_EDITION!=='kai')return;
  if(screenshotDir)await mkdir(screenshotDir,{recursive:true});
  for(const connected of [true,false]){
    const page=await browser.newPage({viewport:{width:connected?1440:440,height:900},locale:'en-GB',reducedMotion:'reduce'});
    page.setDefaultTimeout(45000);
    const requests=[],errors=[];
    const seedUrl=origin+'/migration-seed.html',base=origin+'/fixture-api';
    const bookId='1'.repeat(32),pdf=[...pdfFixture()];
    const oldPrefs={seekMotion:false,seekTheme:'dots',transportTheme:'classic',seekColor:'#334455',mascot:'off'};
    const playlist=[{id:'legacy-playlist',name:'Legacy music collection',tracks:[{id:'legacy-track',title:'Archived track',artist:'Fixture artist',duration:180}]}];
    const credentials={Servers:[{Id:'fixture',ManualAddress:base,AccessToken:'synthetic-existing-token',UserId:'fixture-user',DateLastAccessed:1700000000000,LastConnectionMode:2}]};
    const keys={
      'tsugi-onboarding-complete-v1':'true',
      'tsugi-startup-area-v1':JSON.stringify('auto'),
      'tsugi-streaming-destination-v1':JSON.stringify('home'),
      'tsugi-remembered-watch-profile-v1':'1',
      'tsugi-sidebar-v1':'expanded',
      'tsugi.vault.intro':'seen',
      'tsugi-update-auto-check-v1':'off',
      'aiokai-desktop-player-theme-v1':JSON.stringify('moss'),
      'tsugi-player-visuals-v1':JSON.stringify(oldPrefs),
      'tsugi-independent-playlists-v1':JSON.stringify(playlist),
      'tsugi-watch-appearance-v1:1':JSON.stringify({addons:true}),
      ...(connected?{
        'aiostreams-web-servers':JSON.stringify([{base,name:'Existing AIO',logo:null,lastUsed:1700000000000}]),
        'aiostreams-web-server':JSON.stringify(base),
        'jellyfin_credentials':JSON.stringify(credentials),
        ['aiostreams-web-picked-user:'+base]:JSON.stringify('fixture-user'),
      }:{})
    };
    const photo=async name=>screenshotDir&&page.screenshot({path:join(screenshotDir,'main-distribution-migration-'+name+'.png'),animations:'disabled'});
    page.on('pageerror',error=>errors.push(String(error)));
    try {
      await page.addInitScript({content:'('+installDesktopFixture.toString()+')(false,"Fixture native track",false,false);('+installStremioFixture.toString()+')(false);('+function(){
        window.__readerFixture.vaultJobs=[{id:'vault-legacy-done',vault_title:'Legacy completed archive.zip',vault_direct:true,state:'done',bytes:4096,total:4096}];
        window.aiostreamsApp.tsugiInstalledVersion='1.1.0';
      }.toString()+')();'});
      await page.route('**/*',route=>{
        const url=new URL(route.request().url()),path=url.pathname;
        if(route.request().url()===seedUrl)return route.fulfill({contentType:'text/html',body:'<!doctype html><title>v1.0.8 fixture profile</title>'});
        if(url.origin!==origin)return route.abort();
        if(!path.startsWith('/fixture-api'))return route.continue();
        requests.push({path,method:route.request().method()});
        const data=path.endsWith('/Users/Me')?{Id:'fixture-user',Name:'Existing AIO account',Policy:{IsAdministrator:true},Configuration:{}}:
          path.endsWith('/System/Info/Public')?{Id:'fixture',ServerName:'Existing AIO',aiostreams:{features:{}}}:
          path.includes('/DisplayPreferences/')?{CustomPrefs:{saved:'1'}}:
          path.includes('/Items')||path.includes('/Views')||path.includes('/NextUp')?{Items:[],TotalRecordCount:0}:{};
        return route.fulfill({json:data});
      });
      await page.goto(seedUrl);
      await page.evaluate(async({keys,bookId,pdf,base})=>{
        for(const [key,value] of Object.entries(keys))localStorage.setItem(key,value);
        const open=(name,create)=>new Promise((resolve,reject)=>{
          const request=indexedDB.open(name,1);
          request.onupgradeneeded=()=>create(request.result);
          request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
        });
        const complete=tx=>new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=tx.onabort=()=>reject(tx.error);});
        const books=await open('tsugi-local-books-v1',db=>{db.createObjectStore('books',{keyPath:'id'});db.createObjectStore('files');});
        const file=new Blob([new Uint8Array(pdf)],{type:'application/pdf'});
        let tx=books.transaction(['books','files'],'readwrite'),done=complete(tx);
        tx.objectStore('books').add({id:bookId,name:'Legacy.pdf',title:'Legacy indexed book',format:'pdf',size:file.size,addedAt:1700000000000,lastReadAt:1700000000001,position:1,fraction:.4});tx.objectStore('files').add(file,bookId);
        await done;books.close();
        const downloads=await open('aiostreams-web-downloads',db=>db.createObjectStore('jobs',{keyPath:'id'}));
        tx=downloads.transaction('jobs','readwrite');done=complete(tx);
        tx.objectStore('jobs').add({id:'legacy-video-job',base,userId:'fixture-user',item:{Id:'fixture-movie',Name:'Legacy video download',Type:'Movie'},state:'done',bytes:4096,total:4096,addedAt:1700000000000});
        await done;downloads.close();
      },{keys,bookId,pdf,base});
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      await page.waitForFunction(()=>document.documentElement.dataset.edition==='kai');
      const rail=()=>page.locator('[data-ui="tsugi-desktop-rail"]:visible').first();
      if(connected){
        await page.locator('[data-page="home"]:visible').waitFor();
        await page.waitForFunction(()=>document.title==='Tsugi');
        assert.equal(await page.locator('[data-page="direct-watch"]').count(),0);
        const notice=page.locator('.tsugi-whats-new-toast[data-sonner-toast]');
        await notice.waitFor();
        await photo('existing-aio');
        await rail().locator('.tsugi-rail-media button[data-name="music"]').click();
        await notice.waitFor({state:'detached'});
      }else{
        const picker=page.locator('[data-page="sign-in"][data-name="servers"]');
        await picker.waitFor();
        const notice=picker.locator('[data-ui="tsugi-legacy-watch-notice"]');
        await notice.getByText('Movies & TV now use AIOStreams.',{exact:true}).waitFor();
        await notice.getByText(/Earlier direct-watch data is not automatically imported/).waitFor();
        await picker.getByRole('textbox',{name:'Server address'}).waitFor();
        assert.equal(await page.title(),'Tsugi');
        await photo('legacy-watch-notice');
        await picker.getByRole('navigation',{name:'Media sections'}).getByRole('button',{name:'Music',exact:true}).click();
      }
      const music=page.locator('[data-page="music"]:visible');
      await music.waitFor();
      await music.getByRole('navigation',{name:'Music sections'}).getByRole('button',{name:'Library',exact:true}).click();
      await music.getByText('Legacy music collection',{exact:true}).filter({visible:true}).first().waitFor();
      await photo('music-'+(connected?'desktop':'compact'));
      await rail().locator('.tsugi-rail-media button[data-name="read"]').click();
      await page.locator('[data-page="read"]').getByRole('button',{name:'Books',exact:true}).click();
      const bookPage=page.locator('[data-page="books"]:visible');
      await bookPage.waitFor();
      await bookPage.getByRole('heading',{name:'Legacy indexed book',exact:true}).filter({visible:true}).first().waitFor();
      await bookPage.getByText('40% read',{exact:true}).filter({visible:true}).first().waitFor();
      await photo('books-'+(connected?'desktop':'compact'));
      await rail().locator('.tsugi-rail-media button[data-name="vault"]').click();
      const vault=page.locator('[data-page="vault"]:visible');
      await vault.waitFor();
      const archived=vault.getByText('Legacy completed archive.zip',{exact:true}).filter({visible:true}).first();
      await archived.waitFor();await archived.scrollIntoViewIfNeeded();
      await photo('vault-'+(connected?'desktop':'compact'));
      const retained=await page.evaluate(async({keys,bookId})=>{
        const result=Object.fromEntries(Object.keys(keys).map(k=>[k,localStorage.getItem(k)]));
        const get=async(name,store,key)=>{
          const db=await new Promise((resolve,reject)=>{const qr=indexedDB.open(name,1);qr.onsuccess=()=>resolve(qr.result);qr.onerror=()=>reject(qr.error);});
          try{return await new Promise((resolve,reject)=>{const qr=db.transaction(store).objectStore(store).get(key);qr.onsuccess=()=>resolve(qr.result);qr.onerror=()=>reject(qr.error);});}finally{db.close();}
        };
        const book=await get('tsugi-local-books-v1','books',bookId),file=await get('tsugi-local-books-v1','files',bookId);
        const download=await get('aiostreams-web-downloads','jobs','legacy-video-job');
        return {result,book,pdf:[...new Uint8Array(await file.arrayBuffer())],download,legacyCalls:window.__stremioFixture.calls.map(call=>call.action?.kind),rollout:localStorage.getItem('tsugi-frosted-player-rollout-v1')};
      },{keys,bookId});
      // Navigation can intentionally change startup or routing preferences; it must
      // not rewrite pre-existing playlist, theme, player or Watch/account records.
      for(const key of Object.keys(keys).filter(k=>!['tsugi-startup-area-v1','tsugi-streaming-destination-v1'].includes(k)&&!k.startsWith('aiostreams-web-picked-user:')))assert.equal(retained.result[key],keys[key],key+' retained in place');
      // Both v1.0.8 and Kai consume the one-use picked-user navigation hint
      // during session verification; durable credentials above must not change.
      if(connected)assert.equal(retained.result['aiostreams-web-picked-user:'+base],null);
      assert.equal(retained.rollout,'true');
      assert.equal(retained.book.position,1);assert.equal(retained.book.fraction,.4);assert.deepEqual(retained.pdf,pdf);
      assert.equal(retained.download?.id,'legacy-video-job','old download record remains local');
      assert.ok(!retained.legacyCalls.some(kind=>/import|sync|remove|delete|prepare-playback/i.test(kind??'')),'no implicit legacy Watch mutations');
      assert.ok(!requests.some(r=>/Authenticate|Import|Sync/i.test(r.path)&&r.method!=='GET'),'no sign-in or import by migration');
      assert.deepEqual(errors,[]);
      console.log('PASS original TSUGI distribution uses Kai UI and preserves existing local profile',connected?'connected AIO':'legacy Watch without AIO');
    }catch(error){if(screenshotDir)await photo('failure-'+connected);throw error;}
    finally{await page.close();}
  }
}
