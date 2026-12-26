import assert from 'node:assert/strict';
import { join } from 'node:path';

function installMemoryFixture() {
  localStorage.setItem('tsugi-startup-area-v1', JSON.stringify('read'));
  localStorage.setItem('tsugi-onboarding-complete-v1', 'true');
  localStorage.setItem('tsugi.landscape.local-only', 'true');
  localStorage.setItem('tsugi.vault.intro', 'seen');
  localStorage.setItem('tsugi-book-shelf-layout-v1', 'grid');
  localStorage.setItem('aiostreams-desktop-music-remember-v1','true');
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
      console.log('PASS workspace browse memory',width,{scrollBook,scrollVault,scrollMusic});
    }finally{await page.close();}
  }
}
