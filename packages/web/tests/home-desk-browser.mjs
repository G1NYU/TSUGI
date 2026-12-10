import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifyHomeDeskBrowser({ browser,origin,installDesktopFixture,screenshotDir,fixtureArt }) {
  const page=await browser.newPage({viewport:{width:1440,height:996}, locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(18000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const imagery=fixtureArt??await readFile(new URL('../public/design/launch/welcome-city.webp',import.meta.url));
  try{
    await page.route('**/*',route=>{
      const url=route.request().url();
      if(url.startsWith(origin+'/__tsugi_read/page/'))return route.fulfill({contentType:'image/webp',body:imagery});
      if(url.startsWith(origin+'/'))return route.continue();
      if(url==='https://images.metahub.space/background/medium/tt10001/img')return route.fulfill({contentType:'image/webp',body:imagery});
      return route.abort();
    });
    await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')();('+function(){
      if(window.top!==window)return;
      localStorage.setItem('tsugi-onboarding-complete-v1','true');
      localStorage.setItem('tsugi-startup-area-v1','"welcome"');
      localStorage.setItem('tsugi-remembered-watch-profile-v1','1');
      localStorage.setItem('tsugi-streaming-destination-v1','"home"');
      localStorage.setItem('tsugi-vault-intro','seen');
      const sourceId='eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
      localStorage.setItem('aiostreams-desktop-music-remember-v1','true');
      localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:sourceId,kind:'youtube-music',url:'https://music.youtube.com/'}]));
      localStorage.setItem('tsugi-recent-music-v1',JSON.stringify([{sourceId,playedAt:1760000000000,track:{id:'abcdefghijk',title:'Recorded song',artist:'Original artist'}}]));
      const f=window.__stremioFixture;f.profiles[0].sources=[{sourceId:102,enabled:true,manifest:{id:'fixture.102',name:'Fixture stream',version:'1.0.0',resources:['stream'],configurable:false,configurationRequired:false,p2p:false,adult:false,catalogs:[]}}];
      f.profiles[0].history=[{updatedAt:1760000001500,progress:{mediaType:'series',itemId:'tt10001',videoId:'tt10001:2:7',title:'Neon After Rain',episodeTitle:'Seventh episode',positionMs:2340000,durationMs:6720000,completed:false}}];
      localStorage.setItem('tsugi-watch-artwork-v2:1',JSON.stringify({[JSON.stringify(['series','tt10001','tt10001:2:7'])]:['https://images.metahub.space/background/medium/tt10001/img']}));
    }.toString()+')();'});
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    const home=page.locator('[data-page="desktop-landing"]'),hero=home.locator('.feature'),queue=home.locator('.queue'),dock=home.locator('.dock');
    const exact=hero.getByRole('heading',{name:'Neon After Rain',exact:true});
    await exact.waitFor();await page.locator('#splash').waitFor({state:'detached'});
    await page.waitForFunction(()=>!!document.querySelector('.art-layer img')?.naturalWidth);
    const bookOrSong=queue.getByRole('button',{name:/Recorded song/});
    await bookOrSong.press('Enter');
    await hero.getByRole('heading',{name:'Recorded song',exact:true}).waitFor();
    assert.equal(await bookOrSong.getAttribute('aria-pressed'),'true');
    assert.ok(await bookOrSong.evaluate(button=>document.activeElement===button),'selection does not steal focus');
    assert.equal(await hero.getByRole('progressbar').count(),0,'play history is not fabricated into playback progress');
    const manga=queue.getByRole('button',{name:/Tsugi Original Fixture/});
    await manga.click();
    await page.waitForFunction(()=>{const art=document.querySelector('.art-layer[data-kind="manga"] img');return art?.src.startsWith('blob:')&&art.naturalWidth>0;});
    const privateArtKeys=await page.evaluate(async()=>{
      if(!(await indexedDB.databases()).some(db=>db.name==='aiostreams-web-cache'))return [];
      return new Promise((resolve,reject)=>{
        const request=indexedDB.open('aiostreams-web-cache');
        request.onerror=()=>reject(request.error);
        request.onsuccess=()=>{
          const db=request.result;
          if(!db.objectStoreNames.contains('entries')){db.close();resolve([]);return;}
          const rows=db.transaction('entries').objectStore('entries').getAllKeys();
          rows.onsuccess=()=>{db.close();resolve(rows.result.filter(id=>typeof id==='string'&&id.startsWith('blob:')));};
          rows.onerror=()=>{db.close();reject(rows.error);};
        };
      });
    });
    assert.deepEqual(privateArtKeys,[],'native reading artwork is displayed without entering the Movies & TV cache');
    const film=queue.getByRole('button',{name:/Neon After Rain/});
    await film.click();await exact.waitFor();
    assert.equal(await hero.getByRole('progressbar').getAttribute('value'),String(2340000/6720000*100));
    const details=hero.getByRole('button',{name:'Details',exact:true});
    await details.click();await home.getByRole('dialog',{name:'Neon After Rain',exact:true}).waitFor();
    await page.keyboard.press('Escape');
    assert.ok(await details.evaluate(el=>document.activeElement===el),'Details restores focus on Escape');
    await page.waitForFunction(()=>!document.querySelector('.home-detail').open);

    // Reproduce the reported Windows screenshot through the real Introduction,
    // with the returning Home visible behind the modal while colors change.
    await home.getByRole('button',{name:'Introduction',exact:true}).click();
    const introduction=home.getByRole('dialog',{name:'Make Tsugi yours',exact:true});
    await introduction.waitFor();
    const homePaint=()=>home.evaluate(node=>{
      const paint=(selector,pseudo)=>getComputedStyle(selector?node.querySelector(selector):node,pseudo);
      return {
        canvas:paint().backgroundColor, atmospheric:paint(null,'::before').backgroundImage,
        mast:paint('.mast').backgroundColor, dock:paint('.dock').backgroundImage,
        ink:paint('.titlebar h1').color, accent:paint('.titlebar .dot').color,
        feature:paint('.feature').backgroundColor, selected:paint('.queue-item[aria-pressed=true]').backgroundImage,
        primary:paint('.feature .primary').backgroundImage, onAccent:paint('.feature .primary').color,
      };
    });
    let previous;
    for(const [label,id,canvas,ink,primarySurface] of [
      ['Matte black','matte','rgb(8, 9, 11)','rgb(232, 232, 235)','rgb(16, 17, 20)'],
      ['Mocha','mocha','rgb(17, 17, 27)','rgb(205, 214, 244)','rgb(24, 24, 37)'],
      ['Ink','aio-dark','rgb(9, 13, 16)','rgb(232, 237, 240)','rgb(16, 20, 24)'],
      ['Deep Tide','deep-tide','rgb(16, 32, 33)','rgb(231, 241, 236)','rgb(24, 43, 44)'],
    ]){
      await introduction.getByRole('button',{name:label,exact:true}).click();
      await page.waitForFunction(selected=>document.documentElement.dataset.tsugiTheme===selected,id);
      const actual=await homePaint();
      assert.equal(actual.canvas,canvas,`${label}: Home canvas changes while the modal stays open`);
      assert.equal(actual.ink,ink,`${label}: Home title follows theme ink`);
      assert.equal(actual.feature,primarySurface,`${label}: Home feature fallback follows the palette surface`);
      assert.notEqual(actual.atmospheric,'none','the prototype keeps its atmospheric canvas wash');
      assert.notEqual(actual.dock,'none','the prototype keeps its glass-like dock');
      if(previous)for(const key of ['atmospheric','mast','dock','selected']){
        assert.notEqual(actual[key],previous[key],`${label}: Home ${key} also follows the palette live`);
      }
      previous=actual;
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'home-introduction-theme-'+id+'.png'),animations:'disabled'});
    }
    await introduction.getByRole('button',{name:'Mint',exact:true}).click();
    await page.waitForFunction(()=>document.documentElement.dataset.tsugiAccent==='mint');
    const mint=await homePaint();
    assert.equal(mint.canvas,previous.canvas,'accent choice does not replace the base palette');
    assert.equal(mint.accent,'rgb(124, 222, 181)','Home eyebrow/period follows the chosen Mint accent');
    assert.match(mint.primary,/rgb\(124, 222, 181\)/,'the real playback action uses the chosen accent, not fixed orange');
    assert.notEqual(mint.selected,previous.selected,'the selected resume entry uses the chosen accent');
    assert.equal(mint.onAccent,'rgb(16, 18, 20)','the shared on-accent ink stays readable');
    await introduction.getByRole('button',{name:'Back',exact:true}).click();
    await introduction.waitFor({state:'hidden'});
    assert.deepEqual(await homePaint(),mint,'the same palette remains applied after Introduction closes');
    await home.locator('.titlebar h1').click();
    for(const width of [1440,1040,768,390]){
      await page.setViewportSize({width,height:996});
      await page.evaluate(()=>document.fonts.ready);
      assert.ok(await home.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'home fits horizontally');
      assert.ok(await home.evaluate(el=>el.querySelector('.mast').getBoundingClientRect().bottom<=el.querySelector('h1').getBoundingClientRect().top),'the native titlebar and toolbar never cover the Home heading');
      assert.equal(await hero.locator('.primary').evaluate(el=>getComputedStyle(el).color),'rgb(16, 18, 20)','the accent action keeps its readable on-accent color');
      const alignment=await home.locator('.mast').evaluate(el=>{
        const mid=node=>{const box=node.getBoundingClientRect();return (box.top+box.bottom)/2;};
        return {wordmark:mid(el.querySelector('.tsugi-brand-wordmark')),crumb:mid(el.querySelector('.crumb')),controls:mid(el.querySelector('.tool'))};
      });
      assert.ok(Math.abs(alignment.wordmark-alignment.crumb)<=1,'the wordmark sits on the Home label centerline');
      if(width>485)assert.ok(Math.abs(alignment.wordmark-alignment.controls)<=1,'the brand and utility controls share the header centerline');
      assert.ok(await dock.locator('button').evaluateAll(nodes=>nodes.length===4&&nodes.every(button=>button.scrollWidth<=button.clientWidth+1&&getComputedStyle(button.querySelector('strong')).fontFamily.includes('Inter Display'))),'all four sans-serif hubs fit');
      const quietIcons=await home.locator('.hub-icon').evaluateAll(nodes=>nodes.map(node=>{
        const {backgroundColor,boxShadow}=getComputedStyle(node);
        return {backgroundColor,boxShadow};
      }));
      assert.deepEqual(quietIcons,Array.from({length:5},()=>({backgroundColor:'rgba(0, 0, 0, 0)',boxShadow:'none'})),'hub and Vault glyphs have no separate box or shadow');
      assert.ok(await dock.locator('button').evaluateAll(nodes=>nodes.every(button=>button.getBoundingClientRect().height>=44)),'whole dock entries retain their hit area');
      const positions=await home.locator('.scene').evaluate(el=>{
        const art=el.querySelector('.feature').getBoundingClientRect(),queue=el.querySelector('.queue').getBoundingClientRect();
        return {sameRow:Math.abs(art.y-queue.y)<2,below:queue.y>=art.bottom};
      });
      assert.equal(width>780?positions.sameRow:positions.below,true);
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'home-media-desk-'+width+'.png'),animations:'disabled',fullPage:true});
    }
    await page.setViewportSize({width:1440,height:996});
    await queue.getByRole('button',{name:'Open Up next',exact:true}).click();
    await home.getByRole('dialog',{name:'Up next',exact:true}).getByRole('heading',{name:'Neon After Rain',exact:true}).waitFor();
    await page.keyboard.press('Escape');
    await hero.getByRole('button',{name:'Resume episode',exact:true}).click();
    await page.waitForFunction(()=>window.__stremioFixture.streamQuery?.videoId==='tt10001:2:7');
    await page.getByRole('dialog',{name:'Choose your stream',exact:true}).waitFor();
    assert.deepEqual(errors,[]);
  }finally{await page.close();}
}
