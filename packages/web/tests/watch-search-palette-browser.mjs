import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifyWatchSearchPalette({browser,origin,installDesktopFixture,screenshotDir,verify=true}) {
  const page=await browser.newPage({viewport:{width:1440,height:940},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(13_000);
  const art=await readFile(new URL('../public/design/shared/hero-train.webp',import.meta.url));
  try{
    await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${installStremioFixture.toString()})(false);
      localStorage.setItem('tsugi-onboarding-complete-v1','true');
      localStorage.setItem('tsugi-startup-area-v1','"auto"');
      localStorage.setItem('tsugi-remembered-watch-profile-v1','1');
      localStorage.setItem('tsugi-streaming-destination-v1','"home"');
      localStorage.setItem('tsugi.landscape.local-only','true');
      const f=window.__stremioFixture;
      f.boardFixture=true;
      f.profiles[0].sources=[{sourceId:102,enabled:true,manifest:{id:'fixture.102',name:'Fixture streaming source',version:'1.0.0',resources:['stream'],catalogs:[],configurable:false,configurationRequired:false,p2p:false,adult:false}}];`});
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin===origin)return route.continue();
      if(['image.tmdb.org','images.metahub.space'].includes(url.hostname))return route.fulfill({contentType:'image/webp',headers:{'access-control-allow-origin':'*'},body:art});
      return route.abort();
    });
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    const watch=page.locator('[data-page="direct-watch"]');
    const trigger=watch.locator('[data-ui="watch-rail-search"]').getByRole('button',{name:'Search movies & series',exact:true});
    const dialog=page.getByRole('dialog',{name:'Search titles',exact:true});
    const input=dialog.getByRole('searchbox',{name:'Search across addons',exact:true});
    const results=dialog.locator('[data-ui="watch-search-results"]');
    const family=results.getByRole('button',{name:'Family Guy',exact:true});
    const long=results.getByRole('button',{name:'Family Guy Presents: Something, Something, Something, Dark Side',exact:true});
    const short=results.getByRole('button',{name:'Family Guy Presents: Blue Harvest',exact:true});
    const focused=element=>element.evaluate(node=>document.activeElement===node);
    const capture=async (label)=>{if(screenshotDir){await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:join(screenshotDir,label+'.png'),animations:'disabled'});}};
    await trigger.waitFor();await trigger.focus();
    await page.keyboard.press('Control+k');await dialog.waitFor();
    assert.equal(await focused(input),true,'Ctrl+K focuses the real search field');
    await capture('search-idle-1440');
    if(verify){
      await input.fill('not-real-then-family');
      await input.fill('family guy');
    }else await input.fill('family guy');
    await short.waitFor();await long.waitFor();await family.waitFor();
    assert.deepEqual(await results.locator('[data-search-kind]').evaluateAll(nodes=>nodes.map(node=>node.dataset.searchKind)),['series','movie']);
    await capture('search-results-1440');
    if(verify){
      assert.equal(await page.evaluate(()=>window.__stremioFixture.calls.some(c=>c.action?.kind==='tmdb-search'&&c.action.query==='not-real-then-family')),false,'superseded text never starts a provider query');
      await input.focus();await page.keyboard.press('ArrowDown');
      assert.equal(await focused(family),true,'Arrow Down enters the grouped result list');
      await page.keyboard.press('End');assert.equal(await focused(long),true,'End jumps to last result');
      await page.keyboard.press('Home');assert.equal(await focused(family),true,'Home jumps to first result');
      await page.keyboard.press('ArrowDown');assert.equal(await focused(short),true,'arrows cross group boundaries');
      await page.keyboard.press('ArrowUp');assert.equal(await focused(family),true);
      await page.keyboard.press('ArrowUp');assert.equal(await focused(input),true,'Arrow Up from first result returns to input');
    }
    await page.setViewportSize({width:480,height:800});
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'compact dialog has no horizontal clipping');
    assert.ok(await long.locator('[data-ui="watch-search-result-title"]').evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.scrollHeight<=el.clientHeight+1),'long movie titles are not truncated');
    await capture('search-results-480');
    await page.setViewportSize({width:390,height:600});
    await dialog.locator('.tsugi-watch-search-bar').evaluate(el=>el.scrollIntoView({block:'start'}));
    await capture('search-results-390');
    await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
    if(verify){
      assert.equal(await focused(trigger),true,'Escape returns focus to the launcher');
      await page.keyboard.press('Meta+k');await dialog.waitFor();
      assert.equal(await input.inputValue(),'family guy','a closed/reopened palette keeps the current query');
      await short.waitFor();
      await family.click({button:'right'});
      const context=dialog.locator('[data-ui="watch-card-menu"]');await context.waitFor();
      await page.keyboard.press('Escape');await context.waitFor({state:'hidden'});
      assert.equal(await dialog.evaluate(node=>node.open),true,'Escape closes a nested context menu before the palette');
      await input.focus();await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
      await dialog.waitFor({state:'hidden'});
      await watch.locator('[data-ui="watch-item-details"]').getByRole('heading',{name:'Family Guy',exact:true}).waitFor();
    }
    console.log('PASS: Watch search fixture states'+(verify?', keyboard groups/activation, nested Escape, debounce, routing and focus return':''));
  }finally{await page.close();}
}
