import assert from 'node:assert/strict';
import { join } from 'node:path';
import { verifyCinematicPillMotion, verifyCinematicTileAndMenuMotion } from './cinematic-motion-browser.mjs';

export async function verifyMusicDiscoverEntryBrowser({browser,origin,installDesktopFixture,screenshotDir}){
  const page=await browser.newPage({viewport:{width:1440,height:940},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(13_000);
  const yt='eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
  const artRequests=[];
  try {
    await page.addInitScript({content:`(${installDesktopFixture.toString()})();localStorage.setItem('tsugi-startup-area-v1','"music"');localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('tsugi.landscape.local-only','true');localStorage.setItem('aiostreams-desktop-music-remember-v1','true');localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:'${yt}',kind:'youtube-music',url:'https://music.youtube.com/'}]));`});
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin===origin)return route.continue();
      if(url.hostname.endsWith('.ytimg.com')||url.hostname.endsWith('.googleusercontent.com')){artRequests.push(url.href);return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640"><defs><linearGradient id="a"><stop stop-color="#24174f"/><stop offset="1" stop-color="#a66750"/></linearGradient></defs><rect width="640" height="640" fill="url(#a)"/><circle cx="406" cy="275" r="155" fill="#cca17b"/><path d="M0 640V510L640 262V640Z" fill="#231c42"/></svg>'});}
      return route.abort();
    });
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    const music=page.locator('[data-page="music"]');
    const feature=music.getByRole('region',{name:'Featured music',exact:true});
    const nav=music.getByRole('navigation',{name:'Music sections'});
    await feature.getByRole('heading',{name:'Native fixture track',exact:true}).waitFor();
    assert.equal(await feature.getAttribute('data-spotlight'),'editorial');
    const initialRequest=await page.evaluate(()=>window.__readerFixture.nativeMessages.filter(msg=>msg.type==='music-audio-load').length);
    const entry=music.getByRole('region',{name:'Discover',exact:true});
    const banner=feature.locator('img.oto-discover-banner-img');
    await banner.evaluate(img=>img.decode());
    assert.match(await banner.getAttribute('src'),/lh3\.googleusercontent\.com\/tsugi-fixture=/,'the hero uses the actual catalogue response art, not a local sample');
    assert.ok(artRequests.some(url=>url.includes('tsugi-fixture')),'the catalogue artwork reached the image loader');
    assert.ok(await page.evaluate(()=>window.__readerFixture.musicMetadataRequests.some(message=>message.operation==='home')),'the connected provider was called for Home');
    const pill=music.getByRole('navigation',{name:'Music views',exact:true});
    await verifyCinematicPillMotion(page,pill,pill.getByRole('button',{name:'Open Library',exact:true}),
      pill.getByRole('button',{name:'Open Discover',exact:true}),'aria-current',screenshotDir&&join(screenshotDir,'discover-10pct-glide.png'));
    await verifyCinematicTileAndMenuMotion(page,{tile:entry.locator('.discover-tile').first(),
      more:entry.getByRole('button',{name:'More actions for Fixture playlist'}),menu:page.getByRole('menu',{name:'Actions for Fixture playlist'}),
      screenshotDir,tag:'discover'});

    await pill.getByRole('button',{name:'Open Library',exact:true}).click();
    assert.equal(await music.getAttribute('data-music-view'),'library');
    assert.equal(await pill.getByRole('button',{name:'Open Library',exact:true}).getAttribute('aria-current'),'page');
    await pill.getByRole('button',{name:'Open Library',exact:true}).press('ArrowLeft');
    await page.waitForFunction(()=>document.querySelector('[data-page="music"]')?.dataset.musicView==='discover').catch(async error=>{
      console.error('Pill key navigation',await music.getAttribute('data-music-view'),await pill.innerText());throw error;
    });
    await feature.getByRole('heading',{name:'Native fixture track',exact:true}).waitFor().catch(async error=>{
      console.error('Discover reload',await feature.innerText().catch(()=>''));throw error;
    });
    assert.equal(await pill.getByRole('button',{name:'Open Discover',exact:true}).getAttribute('aria-current'),'page');
    const catalogue=entry.getByRole('button',{name:/Browse catalogue/});
    await catalogue.click();
    assert.ok(await music.locator('.tsugi-catalog-lane').first().evaluate(node=>node===document.activeElement));
    const firstLane=music.locator('.tsugi-catalog-lane').first();
    await firstLane.getByRole('button',{name:/Native fixture track/}).click({button:'right'});
    const trackMenu=page.getByRole('menu',{name:'Actions for Native fixture track'});
    await trackMenu.getByRole('menuitem',{name:'Add to queue',exact:true}).waitFor();
    await trackMenu.getByRole('menuitem',{name:'Play next',exact:true}).waitFor();
    await page.keyboard.press('Escape');
    await feature.getByRole('button',{name:'Feature Fixture playlist',exact:true}).click();
    await feature.getByRole('heading',{name:'Fixture playlist',exact:true}).waitFor();
    await feature.getByRole('button',{name:'Feature Native fixture track',exact:true}).click();
    assert.equal(await page.evaluate(()=>window.__readerFixture.nativeMessages.filter(msg=>msg.type==='music-audio-load').length),initialRequest);
    if(screenshotDir) {
      await feature.evaluate(node=>window.scrollTo(0,0));await page.screenshot({path:join(screenshotDir,'TSUGI Music Discover in app.png'),animations:'disabled'});
    }
    await page.setViewportSize({width:390,height:900});
    assert.ok(await entry.evaluate(node=>node.scrollWidth<=node.clientWidth+1),'the entry tiles fit at 390px with the real rail');
    assert.ok(await pill.evaluate(node=>{const box=node.getBoundingClientRect();return box.left>=0&&box.right<=innerWidth;}));
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'TSUGI Music Discover compact.png'),animations:'disabled'});
    await page.setViewportSize({width:1440,height:940});
    await entry.getByRole('button',{name:/Anime Music Explore openings/}).click();
    await music.getByRole('region',{name:'Anime Music',exact:true}).waitFor();
    await nav.getByRole('button',{name:'Discover',exact:true}).click();
    await feature.getByRole('button',{name:'Play',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('.oto-feature')?.dataset.spotlight==='playing');
    const original=await feature.locator('.oto-feature-backdrop').evaluate(node=>getComputedStyle(node).filter);
    const projected=music.locator('.oto-workspace-backdrop .oto-workspace-art');
    await projected.waitFor();
    assert.match(original,/blur\(40px\)/,'the existing playing hero blur is unchanged');
    assert.match(await projected.evaluate(node=>getComputedStyle(node).filter),/blur\(44px\)/,'the expanded album-art projection is unchanged');
    await feature.getByRole('button',{name:'Next featured music',exact:true}).click();
    assert.equal(await feature.getAttribute('data-spotlight'),'editorial');
    await feature.getByRole('button',{name:'Now playing slide',exact:true}).click();
    assert.equal(await feature.getAttribute('data-spotlight'),'playing');
    assert.equal(await feature.locator('.oto-feature-backdrop').evaluate(node=>getComputedStyle(node).filter),original);
    assert.ok(await feature.locator('.oto-feature-cover img').count(),'the playing hero retains its separate sharp album sleeve');
    await firstLane.getByRole('button',{name:/Native fixture track/}).click({button:'right'});
    await trackMenu.getByRole('menuitem',{name:'Add to queue',exact:true}).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(()=>window.__readerFixture.nativeMessages.filter(msg=>msg.type==='music-audio-load').length),initialRequest+1);
    console.log('PASS: shared Discover entry tiles, real source actions, responsive editorial feature, and unchanged now-playing album projection and audio ownership.');
  }catch(error){if(screenshotDir)await page.screenshot({path:join(screenshotDir,'music-discover-entry-failure.png')}).catch(()=>{});throw error;}finally{await page.close();}
}
