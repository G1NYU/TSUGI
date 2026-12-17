import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifyWatchHeroHandoffBrowser({browser,origin,installDesktopFixture,screenshotDir}){
  const page=await browser.newPage({viewport:{width:2048,height:1124},locale:'en-GB',reducedMotion:'no-preference'});
  page.setDefaultTimeout(11000);
  const art=await Promise.all(['hero-train','hero-neon'].map(name=>readFile(new URL('../public/design/shared/'+name+'.webp',import.meta.url))));
  let release,request,releaseLogo,requestLogo;
  const logoRequested=new Promise(resolve=>{requestLogo=resolve;});
  const logoGate=new Promise(resolve=>{releaseLogo=resolve;});
  const waiting=new Promise(resolve=>{request=resolve;});
  const gate=new Promise(resolve=>{release=resolve;});
  try {
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin===origin)return route.continue();
      if(url.hostname!=='image.tmdb.org')return route.abort();
      if(url.pathname.endsWith('/fixture-series-logo.png')){
        requestLogo();
        await logoGate;
        return route.fulfill({contentType:'image/png',body:await readFile(new URL('./fixtures/watch-hero-title-logo.png',import.meta.url))});
      }
      if(url.pathname.includes('spotlight-90025')){
        request();
        await gate;
        return route.fulfill({contentType:'image/webp',body:art[1]});
      }
      return route.fulfill({contentType:'image/webp',body:art[0]});
    });
    await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')();('+function(){
      const fixture=window.__stremioFixture;
      fixture.boardFixture=true;
      fixture.holdTitleIds=['tmdb:tv:90025','tmdb:movie:90060'];
      fixture.heldTitleResults=[];
      fixture.heroTitleLogos={
        'tmdb:tv:90025':'https://image.tmdb.org/t/p/w500/fixture-series-logo.png',
        'tmdb:movie:90060':'https://image.tmdb.org/t/p/w500/too-late-logo.png',
      };
      fixture.profiles[0].watchSetup={tmdbConnected:true,accountProvider:'nuvio'};
      localStorage.setItem('tsugi.landscape.local-only','true');
    }.toString()+')();'});
    await page.goto(origin);
    await page.locator('.tsugi-world-card[data-world="video"]').click();
    const watch=page.locator('[data-page="direct-watch"]');
    await watch.locator('[data-ui="watch-profile-picker"]').getByRole('button',{name:/Default/}).click();
    const picker=watch.locator('[data-ui="watch-hub-picker"]');
    await picker.locator('[data-watch-destination="standalone"]').click();
    await picker.getByRole('button',{name:'Continue',exact:true}).click();
    const hero=watch.locator('[data-ui="hero"]');
    await hero.getByRole('button',{name:'Show Fixture franchise sequel',exact:true}).click();
    const selector=stage=>hero.locator('[data-hero-frame="'+stage+'"]');
    await page.waitForFunction(()=>{const img=document.querySelector('[data-hero-frame=front]');return !!img?.naturalWidth&&getComputedStyle(img).opacity==='1';});
    const firstSource=await selector('front').evaluate(image=>image.currentSrc);
    await hero.getByRole('button',{name:'Show Related fixture series',exact:true}).click();
    const heroTitle=hero.getByRole('heading',{name:'Related fixture series',exact:true});
    await page.waitForFunction(()=>window.__stremioFixture.heldTitleResults.length>0);
    assert.equal(await heroTitle.getAttribute('data-hero-title-state'),'pending');
    assert.equal(await heroTitle.innerText(),'','the fallback type is not painted while metadata is pending');
    await page.evaluate(()=>window.__stremioFixture.heldTitleResults.splice(0).forEach(send=>send()));
    await Promise.race([logoRequested,new Promise((_,reject)=>setTimeout(()=>reject(new Error('Hero logo was not requested')),8000).unref())]);
    assert.equal(await heroTitle.getAttribute('data-hero-title-state'),'pending');
    assert.equal(await heroTitle.innerText(),'');
    assert.equal(await heroTitle.locator('img').evaluate(img=>getComputedStyle(img).visibility),'hidden');
    releaseLogo();
    await page.waitForFunction(()=>document.querySelector('[data-hero-title-state=logo] img')?.naturalWidth>0);
    assert.equal(await heroTitle.innerText(),'','decoded logo is the only visible title treatment');
    await Promise.race([waiting,new Promise((_,reject)=>setTimeout(()=>reject(new Error('New hero artwork was not requested')),8000).unref())]);
    assert.equal(await selector('front').evaluate(image=>image.currentSrc),firstSource);
    assert.equal(await selector('front').evaluate(image=>getComputedStyle(image).opacity),'1');
    assert.equal(await selector('pending').evaluate(image=>getComputedStyle(image).opacity),'0');
    release();
    await page.waitForFunction(previous=>[...document.querySelectorAll('[data-hero-frame]')].some(image=>
      image.dataset.heroFrame==='front'&&image.currentSrc!==previous&&
      image.getAnimations().some(animation=>animation.transitionProperty==='opacity')),firstSource);
    assert.equal(await selector('back').evaluate(image=>getComputedStyle(image).opacity),'1','old pixels underlie the fade');
    await selector('back').waitFor({state:'detached'});
    assert.notEqual(await selector('front').evaluate(image=>image.currentSrc),firstSource);
    assert.equal(await watch.getByRole('button',{name:'Motion',exact:true}).count(),0);
    assert.equal(await watch.locator('[data-ui="watch-home-controls"]').evaluate(el=>getComputedStyle(el).borderBottomWidth),'0px');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'movies-home-2048.png'),animations:'disabled'});
    await watch.getByRole('button',{name:'Appearance',exact:true}).click();
    const settings=watch.getByRole('dialog',{name:'Theme & appearance',exact:true});
    assert.equal(await settings.getByRole('button',{name:'Motion',exact:true}).count(),0);
    const cardStyle=settings.getByRole('group',{name:'Row card style'});
    await cardStyle.getByRole('button',{name:'TV',exact:true}).click();
    assert.equal(await cardStyle.getByRole('button',{name:'TV',exact:true}).getAttribute('aria-pressed'),'true');
    assert.ok(await cardStyle.locator('.glide').evaluate(node=>getComputedStyle(node).transitionProperty.includes('left')));
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'movies-appearance-2048.png'),animations:'disabled'});
    await cardStyle.getByRole('button',{name:'Poster',exact:true}).click();
    await page.keyboard.press('Escape');
    await settings.waitFor({state:'hidden'});
    const anime=watch.getByRole('button',{name:'Anime Hub',exact:true}).locator('[data-rail-glyph=anime]');
    assert.equal(await anime.getAttribute('stroke-width'),'1.75');
    assert.equal(await anime.getAttribute('data-tsugi-icon'),'ToriiGate');
    const home=watch.getByRole('button',{name:'Home',exact:true}).locator('[data-rail-glyph=home]');
    assert.equal(await home.getAttribute('data-tsugi-icon'),'WelcomeMat');
    assert.equal(await home.getAttribute('stroke-width'),'1.75');
    const rail=watch.locator('[data-ui="tsugi-desktop-rail"][data-area="video"]');
    await rail.getByRole('button',{name:'Expand sidebar',exact:true}).press('Enter');
    await page.waitForFunction(()=>Math.abs(document.querySelector('[data-ui="tsugi-desktop-rail"][data-area="video"]').getBoundingClientRect().width-221)<1);
    assert.equal(await anime.getAttribute('data-tsugi-icon'),'ToriiGate','expanded rail retains the Japanese outline');
    assert.equal(await home.getAttribute('data-tsugi-icon'),'WelcomeMat','expanded rail retains the welcome mat');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-icons-expanded.png'),animations:'disabled'});
    await rail.getByRole('button',{name:'Collapse sidebar',exact:true}).press('Enter');
    await page.waitForFunction(()=>Math.abs(document.querySelector('[data-ui="tsugi-desktop-rail"][data-area="video"]').getBoundingClientRect().width-72)<1);

    await hero.getByRole('button',{name:'Show Spotlight movie three',exact:true}).click();
    const slowTitle=hero.getByRole('heading',{name:'Spotlight movie three',exact:true});
    await page.waitForFunction(()=>document.querySelector('[data-hero-title-state=text]')?.getAttribute('aria-label')==='Spotlight movie three');
    await page.evaluate(()=>window.__stremioFixture.heldTitleResults.splice(0).forEach(send=>send()));
    await hero.getByText('Late details received.',{exact:true}).waitFor();
    assert.equal(await slowTitle.getAttribute('data-hero-title-state'),'text');
    assert.equal(await slowTitle.locator('img').count(),0,'an extremely late logo cannot replace a settled fallback');
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.setViewportSize({width:440,height:800});
    await hero.getByRole('button',{name:'Show Fixture franchise sequel',exact:true}).click();
    await page.waitForFunction(src=>{const img=document.querySelector('[data-hero-frame=front]');return !!img?.naturalWidth&&img.currentSrc===src;},firstSource);
    assert.equal(await selector('front').evaluate(image=>getComputedStyle(image).transitionDuration),'0s');
    assert.equal(await selector('back').count(),0);
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'movies-home-440.png'),animations:'disabled'});
    console.log('PASS: Movies retains the previous frame during a delayed backdrop load, fades decoded artwork, honors reduced motion, and shows either the settled logo or text without a fallback flash.');
  }catch(error){console.error((await page.locator('body').innerText()).slice(0,1800));throw error;}finally{release();releaseLogo();await page.close();}
}
