import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

function installMemoryFixture() {
  if(!localStorage.getItem('tsugi-startup-area-v1'))localStorage.setItem('tsugi-startup-area-v1', JSON.stringify('read'));
  localStorage.setItem('tsugi-onboarding-complete-v1', 'true');
  localStorage.setItem('tsugi.landscape.local-only', 'true');
  localStorage.setItem('tsugi.vault.intro', 'seen');
  localStorage.setItem('tsugi-book-shelf-layout-v1', 'grid');
  localStorage.setItem('aiostreams-desktop-music-remember-v1','true');
  if(!localStorage.getItem('tsugi-independent-playlists-v1'))localStorage.setItem('tsugi-independent-playlists-v1',JSON.stringify([{id:'11111111-2222-4333-8444-555555555555',name:'Fixture songs',tracks:Array.from({length:48},(_,i)=>({id:'memory'+String(i).padStart(5,'0'),title:'Fixture saved song '+String(i).padStart(2,'0'),artist:'Fixture artist',sourceId:'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9'}))}]));
  localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9',kind:'youtube-music',url:'https://music.youtube.com/'}]));
  const fixture = window.__readerFixture;
  fixture.installed = true;
  fixture.vaultJobs = Array.from({length:48}, (_, i) => ({
    id: 'vault-memory-' + i, vault_title: 'Fixture transfer ' + i + '.m4a',
    state: 'done', bytes:4096, total:4096, vault_direct:true,
  }));
  const app = window.aiostreamsApp, send = app.send.bind(app), subscribe = app.subscribe.bind(app);
  const search = new Set();
  app.send = message => {
    if (message.type === 'youtube-music-request' && message.operation === 'search') search.add(message.request);
    return send(message);
  };
  app.subscribe = listener => subscribe(message => {
    if (message.type !== 'youtube-music-result' || !search.has(message.request) || !Array.isArray(message.data)) return listener(message);
    const track = message.data.find(row => row.musicResponsiveListItemRenderer)?.musicResponsiveListItemRenderer;
    if (!track) return listener(message);
    return listener({...message,data:Array.from({length:48},(_,i)=>({musicResponsiveListItemRenderer:{
      ...track, playlistItemData:{videoId:'memory'+String(i).padStart(5,'0')},
      flexColumns:[
        {musicResponsiveListItemFlexColumnRenderer:{text:{runs:[{text:'Fixture song '+i}]}}},
        {musicResponsiveListItemFlexColumnRenderer:{text:{runs:[{text:'Fixture artist'}]}}},
      ],
    }}))});
  });
}

// Drive the real media rail, not a component-only mock. Native requests and
// local data are synthetic, with no external provider or private profile.
export async function verifyWorkspaceMemoryBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  for (const width of [2048, 440]) {
    const page=await browser.newPage({viewport:{width,height:width===2048?1124:900},locale:'en-GB',reducedMotion:'reduce'});
    try {
      await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installMemoryFixture.toString()+')();'});
      await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      const rail=()=>page.locator('[data-ui="tsugi-desktop-rail"]:visible').first();
      const hub=async id=>rail().locator('.tsugi-rail-media button[data-name="'+id+'"]').click();
      const books=page.locator('[data-page="books"]:visible');
      const bookPort=books.locator('.tsugi-books-content');
      await page.locator('[data-page="read"]:visible').getByRole('button',{name:'Books',exact:true}).click();
      await books.getByText('Your library is empty',{exact:true}).waitFor();
      await page.evaluate(async()=>{
        const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('tsugi-local-books-v1',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
        const tx=db.transaction('books','readwrite');
        for(let i=0;i<48;i++){
          const title='Fixture volume '+String(i).padStart(2,'0');
          tx.objectStore('books').put({id:String(i).padStart(32,'0'),title,name:title+'.pdf',format:'pdf',size:1024,addedAt:Date.now()-i,position:1,fraction:.3});
        }
        await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=reject;});db.close();
      });
      await books.getByRole('button',{name:'Refresh library',exact:true}).click();
      await books.locator('.tsugi-manga-card').first().waitFor();
      await books.getByRole('textbox',{name:'Search books',exact:true}).fill('Fixture');
      await books.getByRole('combobox',{name:'Book format'}).selectOption('pdf');
      await books.getByRole('combobox',{name:'Book sort'}).selectOption('title');
      await books.getByRole('button',{name:'Reading',exact:true}).click();
      const scrollBook=await bookPort.evaluate(async node=>{
        node.scrollTop=660;
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        return node.scrollTop;
      });
      assert.ok(scrollBook>200,'test requires a scrolled Books grid');
      await hub('vault');
      const vault=page.locator('[data-page="vault"]:visible');
      await vault.locator('[data-vault-job-id]').first().waitFor({state:'attached'});
      await vault.getByRole('button',{name:'Completed',exact:true}).click();
      await vault.getByRole('group',{name:'Download type'}).getByRole('button',{name:'Music',exact:true}).click();
      await vault.getByRole('searchbox',{name:'Search downloads'}).fill('Fixture transfer');
      const scrollVault=await page.evaluate(async()=>{
        window.scrollTo(0,660);
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        return scrollY;
      });
      assert.ok(scrollVault>200,'test requires scrolled transfer list');
      await hub('read');
      await books.locator('.tsugi-manga-card').first().waitFor({state:'attached'});
      assert.equal(await books.getByRole('textbox',{name:'Search books',exact:true}).inputValue(),'Fixture');
      assert.equal(await books.getByRole('combobox',{name:'Book format'}).inputValue(),'pdf');
      assert.equal(await books.getByRole('combobox',{name:'Book sort'}).inputValue(),'title');
      assert.equal(await books.getByRole('button',{name:'Reading',exact:true}).getAttribute('aria-current'),'page');
      assert.ok(Math.abs((await bookPort.evaluate(node=>node.scrollTop))-scrollBook)<=1,'Books scroll restored');
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'session-books-'+width+'.png')});
      await rail().getByRole('button',{name:'Light Novels',exact:true}).click();
      await books.getByRole('button',{name:'Catalogue',exact:true}).click();
      await hub('vault');
      assert.equal(await vault.getByRole('button',{name:'Completed',exact:true}).getAttribute('aria-pressed'),'true');
      assert.equal(await vault.getByRole('group',{name:'Download type'}).getByRole('button',{name:'Music',exact:true}).getAttribute('aria-pressed'),'true');
      assert.equal(await vault.getByRole('searchbox',{name:'Search downloads'}).inputValue(),'Fixture transfer');
      await vault.locator('[data-vault-job-id]').first().waitFor({state:'attached'});
      assert.ok(Math.abs((await page.evaluate(()=>scrollY))-scrollVault)<=1,'Vault scroll restored');
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'session-vault-'+width+'.png')});
      await hub('read');
      assert.equal(await books.getByRole('button',{name:'Catalogue',exact:true}).getAttribute('aria-current'),'page');
      await hub('music');
      const music=page.locator('[data-page="music"]:visible');
      await music.getByRole('navigation',{name:'Music sections'}).getByRole('button',{name:'Search',exact:true}).click();
      const input=music.getByRole('textbox',{name:'Search music',exact:true});
      await input.fill('Fixture');await input.press('Enter');
      await music.locator('[data-ui="music-track-row"]').nth(20).waitFor({state:'attached'});
      const scrollMusic=await page.evaluate(async()=>{
        window.scrollTo(0,660);
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        return scrollY;
      });
      assert.ok(scrollMusic>200,'test requires scrolled Music results');
      await hub('read');
      await hub('music');
      assert.equal(await input.inputValue(),'Fixture');
      assert.ok(Math.abs((await page.evaluate(()=>scrollY))-scrollMusic)<=1,'Music scroll restored');
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'session-music-'+width+'.png')});
      // Opt in using the actual settings select; search history is never replayed.
      await page.keyboard.press('Control+Shift+k');
      const actions=page.getByRole('dialog',{name:'Actions',exact:true});
      await actions.getByRole('button',{name:'Open app settings',exact:true}).click();
      const settings=page.getByRole('dialog',{name:'App settings',exact:true});
      await settings.getByRole('combobox',{name:'Open on startup'}).selectOption('last');
      await page.keyboard.press('Escape');
      await hub('vault');
      await vault.getByRole('searchbox',{name:'Search downloads'}).fill('Fixture transfer');
      await page.waitForFunction(()=>JSON.parse(localStorage.getItem('tsugi-workspace-navigation-v1')??'{}').local?.workspace?.area==='vault');
      await page.reload({waitUntil:'domcontentloaded'});
      await vault.getByRole('searchbox',{name:'Search downloads'}).waitFor();
      assert.equal(await vault.getByRole('searchbox',{name:'Search downloads'}).inputValue(),'Fixture transfer');
      assert.equal(await vault.getByRole('button',{name:'Completed',exact:true}).getAttribute('aria-pressed'),'true');
      assert.equal(await vault.getByRole('group',{name:'Download type'}).getByRole('button',{name:'Music',exact:true}).getAttribute('aria-pressed'),'true');
      const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-workspace-navigation-v1')).local);
      assert.equal(saved.workspace.area,'vault');
      assert.equal(saved.choices?.['music-view'],'overview','provider search falls back to safe local music library');
      assert.ok(!JSON.stringify(saved).includes('youtube.com'),'no provider URL in durable workspace');
      await hub('music');
      await music.getByRole('navigation',{name:'Music sections'}).getByRole('button',{name:'Library',exact:true}).click();
      await music.getByRole('group',{name:'Music collection'}).getByRole('button',{name:'Songs',exact:true}).click();
      const libraryFilter=music.getByRole('textbox',{name:'Find tracks'});
      await libraryFilter.fill('Fixture saved song');
      await music.getByRole('combobox',{name:'Sort tracks'}).selectOption('title');
      await music.getByRole('button',{name:'Fixture saved song 30',exact:true}).waitFor();
      // A fast runner can enter Songs during the Vault restart's fading splash:
      // #root is still fixed/clipped even after the controls accept input.
      // Measure the actual populated scrollport only after that handoff.
      await page.waitForFunction(()=>{
        const port=document.scrollingElement;
        return !document.getElementById('splash')&&!document.querySelector('#root[data-arriving]')&&
          document.querySelectorAll('[data-page="music"] [data-library-view="songs"] .tsugi-collection-row').length===48&&
          !!port&&port.scrollHeight-port.clientHeight>=660;
      });
      const durableMusicScroll=await page.evaluate(async()=>{
        // Allow the library navigation's frame-based focus/scroll restoration
        // to complete before the one deliberate fixture scroll.
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        window.scrollTo({top:660,behavior:'instant'});
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        return scrollY;
      });
      assert.equal(durableMusicScroll,660,'test requires scrolled saved Songs list');
      await page.waitForFunction(y=>JSON.parse(localStorage.getItem('tsugi-workspace-navigation-v1')??'{}').local?.scroll?.music===y,durableMusicScroll);
      await page.reload({waitUntil:'domcontentloaded'});
      await libraryFilter.waitFor();
      assert.equal(await libraryFilter.inputValue(),'Fixture saved song');
      assert.equal(await music.getByRole('combobox',{name:'Sort tracks'}).inputValue(),'title');
      await page.waitForFunction(y=>!document.getElementById('splash')&&Math.abs(window.scrollY-y)<=1,durableMusicScroll);
      assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-workspace-navigation-v1')??'{}').local?.scroll?.music),durableMusicScroll,'startup animation must not replace the saved scroll with zero');
      assert.equal(await music.locator('[data-library-view="songs"]').count(),1);
      await hub('read');
      const reader=page.locator('.tsugi-read-root[data-page="read"]:visible');
      const mangaSwitch=page.locator('[data-page="books"]:visible').getByRole('button',{name:'Manga',exact:true});
      if(await mangaSwitch.count())await mangaSwitch.click();
      const mangaFilter=reader.getByRole('textbox',{name:'Find in library'});
      await mangaFilter.fill('Tsugi');
      await reader.getByRole('combobox',{name:'Library sort'}).selectOption('recent');
      await reader.getByRole('navigation',{name:'Library view'}).getByRole('button',{name:'In progress',exact:true}).click();
      await page.waitForFunction(()=>JSON.parse(localStorage.getItem('tsugi-workspace-navigation-v1')??'{}').local?.workspace?.pane==='manga');
      await page.reload({waitUntil:'domcontentloaded'});
      await mangaFilter.waitFor();
      assert.equal(await mangaFilter.inputValue(),'Tsugi');
      assert.equal(await reader.getByRole('combobox',{name:'Library sort'}).inputValue(),'recent');
      assert.equal(await reader.getByRole('navigation',{name:'Library view'}).getByRole('button',{name:'In progress',exact:true}).getAttribute('aria-current'),'page');
      console.log('PASS workspace browse memory',width,{scrollBook,scrollVault,scrollMusic,durableMusicScroll});
    }finally{await page.close();}
  }
  // The actual startup gate must verify the saved AIO account before showing
  // a private workspace snapshot. Locked or mismatched profiles see Home.
  const base=origin+'/__workspace_identity_fixture';
  const userId='11111111111111111111111111111111';
  const profile='profile-'+createHash('sha256').update(JSON.stringify([base,userId])).digest('hex');
  for(const mode of ['verified','expired','locked','different']){
    const page=await browser.newPage({viewport:{width:1440,height:940},locale:'en-GB',reducedMotion:'reduce'});
    try{
      await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installMemoryFixture.toString()+')();'});
      await page.addInitScript(({base,userId,profile,mode})=>{
        const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value));
        const activeId=mode==='different'?'22222222222222222222222222222222':userId;
        put('tsugi-startup-area-v1','last');
        put('aiostreams-web-servers',[{base,name:'Workspace identity fixture',logo:null,lastUsed:1}]);
        put('aiostreams-web-server',base);
        put('jellyfin_credentials',{Servers:[{Id:'fixture',ManualAddress:base,AccessToken:'fixture-token',UserId:activeId,DateLastAccessed:1,LastConnectionMode:2}]});
        if(mode==='locked')put('aiostreams-web-left-user:'+base,activeId);
        else put('aiostreams-web-picked-user:'+base,activeId);
        put('tsugi-workspace-navigation-v1',{[profile]:{workspace:{area:'vault'},choices:{'vault-query':'Fixture transfer'},pinned:['vault']}});
      },{base,userId,profile,mode});
      let identityChecks=0;
      await page.route('**/*',route=>{
        const url=new URL(route.request().url());
        if(url.href.startsWith(base+'/')){
          if(url.pathname.endsWith('/Users/Me')){
            identityChecks++;
            return mode==='expired'?route.fulfill({status:401,body:'expired'}):route.fulfill({json:{Id:userId,Name:'Fixture viewer'}});
          }
          return route.fulfill({json:{Items:[],TotalRecordCount:0}});
        }
        return url.origin===origin?route.continue():route.abort();
      });
      await page.goto(origin+'/#/play/do-not-replay?source=private',{waitUntil:'domcontentloaded'});
      if(mode==='verified'){
        const vault=page.locator('[data-page="vault"]:visible');
        const search=vault.getByRole('searchbox',{name:'Search downloads'});
        await search.waitFor();
        assert.equal(await search.inputValue(),'Fixture transfer');
        assert.ok(identityChecks>0);
      }else{
        await page.locator('[data-page="desktop-landing"]:visible').waitFor();
        assert.equal(await page.locator('[data-page="vault"]:visible').count(),0);
      }
      assert.equal(await page.evaluate(()=>location.hash),'#/');
      assert.equal(await page.locator('[data-page="player"]:visible').count(),0);
      await page.keyboard.press('Control+Shift+k');
      const actions=page.getByRole('dialog',{name:'Actions',exact:true});
      await actions.waitFor();
      assert.equal(await actions.getByRole('button',{name:'Unpin Open Vault',exact:true}).count(),mode==='verified'?1:0);
      if(mode==='expired')assert.equal(await page.evaluate(profile=>JSON.parse(localStorage.getItem('tsugi-workspace-navigation-v1'))[profile].workspace.area,profile),'vault','temporarily unavailable identity must not erase the saved workspace');
      console.log('PASS scoped workspace startup',mode);
    }finally{await page.close();}
  }
}
