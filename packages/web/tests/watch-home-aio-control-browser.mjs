import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifyWatchHomeAioControlBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  const page=await browser.newPage({viewport:{width:1600,height:900},locale:'en-GB'});
  page.setDefaultTimeout(12_000);
  const art=await readFile(new URL('../public/design/shared/hero-neon.webp',import.meta.url));
  const errors=[];page.on('pageerror',error=>errors.push(String(error)));
  try {
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      return url.origin===origin?route.continue():url.hostname==='image.tmdb.org'?route.fulfill({contentType:'image/webp',body:art}):route.abort();
    });
    await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')();('+function(){
      const f=window.__stremioFixture;
      f.boardFixture=true;
      localStorage.setItem('tsugi-onboarding-complete-v1','true');
      if(!localStorage.getItem('tsugi-startup-area-v1'))localStorage.setItem('tsugi-startup-area-v1','"welcome"');
      f.profiles[0].watchSetup={tmdbConnected:true,accountProvider:'nuvio'};
      localStorage.setItem('tsugi.landscape.local-only','true');
    }.toString()+')();'});
    async function enter(url) {
      await page.goto(url);
      const watch=page.locator('[data-page="direct-watch"]');
      const entry=page.getByRole('button',{name:'Movies & TV',exact:true});
      await watch.or(entry).filter({visible:true}).first().waitFor();
      if(!await watch.isVisible())await entry.filter({visible:true}).first().click();
      const picker=watch.locator('[data-ui="watch-profile-picker"] button[data-profile-id="1"]');
      const hub=watch.locator('[data-ui="watch-hub-picker"]');
      const home=watch.locator('[data-ui="watch-catalogue-board"]');
      await picker.or(hub).or(home).first().waitFor();
      if(await picker.isVisible())await picker.click();
      if(await hub.isVisible()){
        await hub.locator('[data-watch-destination="standalone"]').click();
        await hub.getByRole('button',{name:'Continue',exact:true}).click();
      }
      await home.waitFor();
      return {watch,home};
    }
    const {watch,home}=await enter(origin+'/?watchHomeControl=bare');
    const bare=home.locator('[data-ui="watch-aio-home-control"]');
    await bare.waitFor();
    assert.equal(await home.locator('[data-ui="hero"],[data-collection-group],[data-ui="watch-rating-badges"],canvas,[data-home-resume]').count(),0);
    const movie=bare.getByRole('button',{name:'Fixture franchise sequel',exact:true});
    await movie.waitFor();
    const settings=watch.locator('.tsugi-watch-nav').getByRole('button',{name:'Settings',exact:true});
    await settings.click();
    await watch.getByRole('button',{name:'Stremio import',exact:true}).click();
    const account=watch.locator('[data-ui="stremio-account-import"]');
    await account.getByLabel('Account email',{exact:true}).fill('fixture@example.org');
    await account.getByLabel('Account password',{exact:true}).fill('synthetic-password');
    await account.getByRole('button',{name:'Log in',exact:true}).click();
    const candidates=account.locator('[data-import-phase="candidates"]');
    await candidates.getByRole('button',{name:'Select available addons',exact:true}).click();
    await candidates.getByRole('button',{name:'Import selected addons',exact:true}).click();
    await bare.waitFor();
    const state=await page.evaluate(()=>({profile:window.__stremioFixture.active,
      count:window.__stremioFixture.profiles[0].sources.length,provider:window.__stremioFixture.profiles[0].watchSetup?.accountProvider}));
    assert.equal(state.profile,1);
    assert.equal(state.provider,'stremio');
    assert.ok(state.count>0);
    assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('synthetic-password')),false);
    await movie.click();
    await watch.locator('[data-ui="watch-item-details"]').getByRole('heading',{name:'Fixture franchise sequel',exact:true}).waitFor();
    await watch.getByRole('button',{name:'Close title',exact:true}).click();
    for(const width of [1600,390]){
      await page.setViewportSize({width,height:900});
      const series=bare.locator('[data-control-row^="control:popular:"][data-control-row$=":series"]');
      await series.scrollIntoViewIfNeeded();
      await page.waitForFunction(()=>[...document.querySelectorAll('[data-control-row^="control:popular:"][data-control-row$=":series"] img')]
        .some(img=>img.complete&&img.naturalWidth>0),'',{timeout:8000});
      await assertControlGutters(bare);
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-aio-control-'+width+'.png')});
    }
    await page.setViewportSize({width:1600,height:900});
    const aio=(await enter(origin+'/?watchHomeControl=aio-hero')).home;
    const pinned=aio.locator('[data-ui="hero"][data-follow]');
    const rows=aio.locator('[data-ui="hero-rows"]');
    const first=aio.getByRole('button',{name:'Fixture franchise sequel',exact:true});
    await first.waitFor();
    await pinned.getByRole('heading').waitFor();
    await first.focus();
    await pinned.getByRole('heading',{name:'Fixture franchise sequel',exact:true}).waitFor();
    await first.blur();
    await rows.evaluate(el=>el.scrollTo({top:0,behavior:'instant'}));
    await rows.hover({position:{x:50,y:40}});
    const measure=()=>rows.evaluate(el=>({offset:el.scrollTop,outer:el.closest('[data-page="direct-watch"]').scrollTop,
      heroTop:el.parentElement.querySelector('[data-ui="hero"]').getBoundingClientRect().top}));
    const before=await measure();
    await page.mouse.wheel(0,200);
    await page.waitForFunction(top=>document.querySelector('[data-ui="hero-rows"]')?.scrollTop>top+60,before.offset);
    const after=await measure();
    assert.ok(Math.abs(before.heroTop-after.heroTop)<1&&Math.abs(before.outer-after.outer)<1,
      'AIO hero stays pinned while the real nested row viewport scrolls: '+JSON.stringify({before,after}));
    assert.equal(await aio.getByRole('button',{name:'Pause featured rotation'}).count(),0,'AIO hero follows focus instead of auto-rotating');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-aio-following-hero-1600.png')});
    const current=(await enter(origin+'/?watchHomeControl=current')).home;
    await current.locator('[data-ui="hero"]').waitFor();
    assert.equal(await current.locator('[data-ui="watch-aio-home-control"]').count(),0);
    assert.equal(await current.locator('[data-collection-group]').count(),3);
    for(const width of [2048,440]){
      await page.setViewportSize({width,height:width===2048?1124:800});
      const full=(await enter(origin)).home;
      const frame=full.locator('.watch-aio-full-home');
      const frameRows=frame.locator('[data-ui="hero-rows"]');
      const frameHero=frame.locator('[data-ui="hero"]');
      await frameHero.getByRole('button',{name:'Next featured title'}).waitFor();
      assert.equal(await full.locator('[data-collection-group]').count(),3);
      assert.equal(await full.locator('[data-home-spotlight]').count(),2);
      assert.equal(await full.locator('[data-ui="watch-aio-home-control"]').count(),0);
      assert.equal(await frameRows.locator('[data-ui="watch-home-controls"]').count(),1);
      const geometry=await frame.evaluate(element=>{
        const control=element.querySelector('[data-ui="watch-home-controls"]').getBoundingClientRect();
        const hero=element.querySelector('[data-ui="hero"]');
        const copy=hero.querySelector('.tsugi-watch-featured-copy').getBoundingClientRect();
        const nav=hero.querySelector('[data-ui="watch-featured-nav"]').getBoundingClientRect();
        const rows=element.querySelector('[data-ui="hero-rows"]');
        return {overflow:element.scrollWidth-element.clientWidth,copyAxis:Math.abs(copy.left-control.left),
          navClear:nav.top>=copy.bottom||nav.left>=copy.right+24,rowsHeight:rows.clientHeight,rowsScroll:getComputedStyle(rows).overflowY};
      });
      assert.ok(geometry.overflow<=1&&geometry.copyAxis<=2&&geometry.navClear,JSON.stringify(geometry));
      if(width===2048){
        assert.ok(geometry.rowsHeight>=190&&geometry.rowsScroll==='auto',JSON.stringify(geometry));
        await frameRows.hover({position:{x:50,y:70}});
        const before=await frameHero.boundingBox();
        await page.mouse.wheel(0,320);
        await page.waitForFunction(()=>document.querySelector('.watch-aio-full-home [data-ui="hero-rows"]').scrollTop>60);
        const after=await frameHero.boundingBox();
        assert.ok(Math.abs(before.y-after.y)<1,'AIO frame pins the full-featured hero on desktop');
        const watchScroll=await full.evaluate(node=>node.closest('[data-page="direct-watch"]').scrollTop);
        assert.equal(Math.round(watchScroll),0,'only the AIO row viewport scrolls');
        await frameRows.evaluate(node=>node.scrollTo({top:0,behavior:'instant'}));
      }else assert.equal(geometry.rowsScroll,'visible','compact reverts to a single page scroller');
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-aio-parity-'+width+'.png')});
    }

    console.log('PASS isolated AIO Home control: same-account fixture import, title details, wide/compact gutters and current Home control.');
  }catch(error){
    console.log('Control fixture state',JSON.stringify({errors,url:page.url(),body:(await page.locator('body').innerText()).slice(0,600)}));
    throw error;
  }finally{await page.close();}
}
async function assertControlGutters(bare){
  const valid=await bare.evaluate(root=>{
    const host=root.getBoundingClientRect();
    return host.left>=0&&host.right<=innerWidth+1&&[...root.querySelectorAll('[data-ui="media-row"]')].every(row=>{
      const bounds=row.getBoundingClientRect();
      return bounds.left>=host.left-1&&bounds.right<=host.right+1;
    });
  });
  assert.equal(valid,true,'contained AIO poster rows share the content gutters');
}
