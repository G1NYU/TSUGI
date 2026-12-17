import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifyWatchHomeLauncherOrderBrowser({browser,origin,installDesktopFixture}) {
  const page=await browser.newPage({viewport:{width:1440,height:950},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(12000);
  const art=await readFile(new URL('../public/design/shared/hero-neon.webp',import.meta.url));
  const launchers=['discover-collections','streaming-services','genre-collections'];
  const defaults=[...launchers,'resume','next','movie','series'];
  try {
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin===origin)return route.continue();
      return url.hostname==='image.tmdb.org'?route.fulfill({contentType:'image/webp',body:art}):route.abort();
    });
    await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')();('+function(){
      localStorage.setItem('tsugi.landscape.local-only','true');
      localStorage.setItem('tsugi-watch-appearance-v1:1',JSON.stringify({addons:false}));
      const f=window.__stremioFixture;
      f.boardFixture=true;
      f.profiles[0].watchSetup={tmdbConnected:true,accountProvider:'nuvio'};
      f.profiles[0].history=[{updatedAt:Date.now(),progress:{mediaType:'movie',itemId:'tt90008',videoId:'tt90008',
        title:'Fixture franchise sequel',episodeTitle:null,positionMs:45000,durationMs:120000,completed:false}}];
    }.toString()+')();'});
    await page.goto(origin);
    const enterWatch=page.locator('.tsugi-world-card[data-world="video"]');
    await enterWatch.click();
    const watch=page.locator('[data-page="direct-watch"]');
    await watch.locator('[data-ui="watch-profile-picker"]').getByRole('button',{name:/Default/}).click();
    const picker=watch.locator('[data-ui="watch-hub-picker"]');
    await picker.locator('[data-watch-destination="standalone"]').click();
    await picker.getByRole('button',{name:'Continue',exact:true}).click();
    const board=watch.locator('[data-ui="watch-catalogue-board"]');
    const custom=board.locator('[data-ui="watch-home-customization"]');
    const control=id=>custom.locator('[data-home-section-control="'+id+'"]');
    const group=id=>board.locator('[data-collection-group="'+id+'"]');
    const rowSequence=()=>board.locator('[data-collection-group],[data-home-resume],[data-home-spotlight]').evaluateAll(nodes=>
      nodes.map(node=>node.dataset.collectionGroup??node.dataset.homeSpotlight??'resume'));
    const controlSequence=()=>custom.locator('[data-home-section-control]').evaluateAll(nodes=>nodes.map(node=>node.dataset.homeSectionControl));
    const visibleOrder=order=>order.filter(id=>id!=='next');
    const openCustomize=async()=>{
      await board.getByRole('button',{name:'Customize',exact:true}).click();
      await custom.waitFor();
    };
    await board.locator('[data-home-resume] [data-ui="wide-card"]').first().waitFor();
    await board.locator('[data-home-spotlight="series"] [data-ui="poster-card"]').first().waitFor();
    assert.deepEqual(await rowSequence(),visibleOrder(defaults));
    await openCustomize();
    assert.deepEqual(await controlSequence(),defaults);

    // Every shortcut can cross the personal sections and both popular shelves
    // without first unpinning; keyboard focus follows it through all moves.
    for(const id of launchers){
      const before=await controlSequence();
      const direction=control(id).getByRole('button',{name:/Move .+ down/});
      const pin=group(id).getByText('Pinned',{exact:true});
      await pin.waitFor();
      for(let index=before.indexOf(id);index<before.length-1;index++){
        assert.ok(await direction.isEnabled(),'pinned '+id+' can move below '+before[index+1]);
        await direction.press('Enter');
      }
      const order=[...before.filter(section=>section!==id),id];
      assert.deepEqual(await controlSequence(),order);
      assert.deepEqual(await rowSequence(),visibleOrder(order));
      assert.ok(await pin.isVisible());
      await page.waitForFunction(id=>document.activeElement?.closest('[data-home-section-control]')?.getAttribute('data-home-section-control')===id&&
        document.activeElement?.getAttribute('data-home-section-move')==='-1',id);
      await control(id).getByRole('button',{name:/^Unpin /}).click();
      assert.equal(await pin.count(),0);
      assert.deepEqual(await rowSequence(),visibleOrder(order),'unpin does not jump the row');
      await control(id).getByRole('button',{name:/^Pin /}).click();
      await pin.waitFor();
      assert.deepEqual(await rowSequence(),visibleOrder(order),'repin does not jump the row');
    }

    // Move one back from the bottom across both feed rows, then verify Home
    // and Customize rehydrate the same order after a full app reload.
    const expected=['resume','next','movie','series',...launchers];
    assert.deepEqual(await controlSequence(),expected);
    const discoverUp=control(launchers[0]).getByRole('button',{name:/Move .+ up/});
    await discoverUp.press('Enter');
    await discoverUp.press('Enter');
    const persisted=['resume','next',launchers[0],'movie','series',...launchers.slice(1)];
    assert.deepEqual(await controlSequence(),persisted);
    assert.deepEqual(await rowSequence(),visibleOrder(persisted));
    await page.reload();
    await enterWatch.or(board).first().waitFor();
    if(await enterWatch.isVisible())await enterWatch.click();
    await board.locator('[data-home-resume] [data-ui="wide-card"]').first().waitFor();
    await board.locator('[data-home-spotlight="series"] [data-ui="poster-card"]').first().waitFor();
    assert.deepEqual(await rowSequence(),visibleOrder(persisted));
    await openCustomize();
    assert.deepEqual(await controlSequence(),persisted);
    await page.setViewportSize({width:390,height:900});
    await custom.getByRole('button',{name:'Restore default layout'}).click();
    assert.deepEqual(await controlSequence(),defaults);
    assert.deepEqual(await rowSequence(),visibleOrder(defaults));
    assert.ok(await custom.evaluate(node=>node.scrollWidth<=node.clientWidth+1),'compact Customization controls fit');
    console.log('PASS: all pinned Movies Home launcher rows cross personal and popular rows, keep keyboard focus, retain chosen order after restart, and reset at 390px.');
  }finally{await page.close();}
}
