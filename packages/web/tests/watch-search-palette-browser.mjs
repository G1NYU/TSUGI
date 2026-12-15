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
      if(url.hostname==='api.tvmaze.com'){
        const show={id:21,name:'Family Guy',type:'Animation',status:'Running',rating:{average:8.2},genres:['Comedy'],externals:{imdb:'tt90021'},image:{medium:'https://static.tvmaze.com/uploads/images/medium_portrait/1/90021.jpg'},premiered:'1999-01-31'};
        return route.fulfill({json:url.pathname==='/shows'?[show]:[{show}],headers:{'access-control-allow-origin':'*'}});
      }
      if(url.hostname==='api.tenrai.org'){
        const series={mal_id:90004,title:'Anime catalogue fixture',type:'TV',year:2026,rating:'PG-13 - Teens 13 or older',images:{jpg:{image_url:'https://cdn.myanimelist.net/images/anime/7/90004.jpg'}},synopsis:'A visible result from the public anime metadata provider.'};
        return route.fulfill({json:{data:[series],pagination:{has_next_page:false}},headers:{'access-control-allow-origin':'*'}});
      }
      if(['image.tmdb.org','images.metahub.space','static.tvmaze.com','cdn.myanimelist.net'].includes(url.hostname))return route.fulfill({contentType:'image/webp',headers:{'access-control-allow-origin':'*'},body:art});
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
    const assertTopMatchSpacing=async (minInline,minBlock,minGroup,minFooter)=>{
      const measured=await dialog.evaluate(modal=>{
        const bounds=selector=>modal.querySelector(selector).getBoundingClientRect();
        const card=bounds('.tsugi-search-best-match');
        const metadata=bounds('.tsugi-search-best-copy small'),title=bounds('.tsugi-search-best-copy h4');
        const synopsis=bounds('.tsugi-search-best-copy p'),action=bounds('.tsugi-search-best-copy button');
        return {inline:metadata.left-card.left,top:metadata.top-card.top,bottom:card.bottom-action.bottom,
          titleGap:title.top-metadata.bottom,descriptionGap:synopsis.top-title.bottom,actionGap:action.top-synopsis.bottom,
          groupGap:bounds('.tsugi-watch-search-section').top-card.bottom,
          footerGap:bounds('.tsugi-search-palette-keys').top-modal.querySelector('[data-ui="watch-search-result"]:last-of-type').getBoundingClientRect().bottom};
      });
      assert.ok(measured.inline>=minInline&&measured.top>=minBlock&&measured.bottom>=minBlock,`Top match has breathing room on all open sides: ${JSON.stringify(measured)}`);
      assert.ok(measured.titleGap>=5&&measured.descriptionGap>=5&&measured.actionGap>=9,`Top match separates metadata, title, synopsis and action: ${JSON.stringify(measured)}`);
      assert.ok(measured.groupGap>=minGroup&&measured.footerGap>=minFooter,`Grouped results leave space at both ends: ${JSON.stringify(measured)}`);
      console.log('Anime search spacing',JSON.stringify(measured));
    };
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
    await page.setViewportSize({width:2048,height:1124});
    await capture('home-search-2048');
    await page.setViewportSize({width:440,height:800});
    await capture('home-search-440');
    await page.setViewportSize({width:1440,height:940});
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
    await page.setViewportSize({width:2048,height:1124});
    if(verify)await watch.getByRole('button',{name:'Close title',exact:true}).click();
    for(const entry of [{hub:'Discover',preset:'Series',initial:'Family Guy'},{hub:'Anime Hub',preset:'Anime',initial:'Anime catalogue fixture'}]){
      await watch.locator('.tsugi-watch-nav').getByRole('button',{name:entry.hub,exact:true}).click();
      const entryTrigger=watch.locator('[data-ui="watch-rail-search"] [data-ui="watch-search-trigger"]');
      await entryTrigger.waitFor();
      await entryTrigger.focus();
      await page.keyboard.press('Control+k');
      const filters=dialog.getByRole('group',{name:'Media type',exact:true});
      const getFilter=name=>filters.getByRole('button',{name,exact:true});
      await filters.waitFor();
      assert.equal(await dialog.count(),1,entry.hub+' mounts one visible search dialog');
      assert.deepEqual(await filters.getByRole('button').allTextContents(),['All titles','Series','Movies','Anime']);
      assert.equal(await getFilter(entry.preset).getAttribute('aria-pressed'),'true');
      await dialog.getByRole('searchbox').fill(entry.initial);
      const initialResult=results.getByRole('button',{name:entry.initial,exact:true});
      await initialResult.waitFor();
      await initialResult.locator('img').evaluate(async image=>await image.decode());
      if(entry.preset==='Anime')await assertTopMatchSpacing(20,16,20,22);
      await capture(entry.preset.toLowerCase()+'-search-2048');
      await page.setViewportSize({width:440,height:800});
      assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1),entry.hub+' does not clip at compact width');
      if(entry.preset==='Anime')await assertTopMatchSpacing(16,14,16,18);
      await capture(entry.preset.toLowerCase()+'-search-440');
      await getFilter('Movies').click();
      await dialog.getByRole('searchbox').fill('family guy');
      await short.waitFor();
      assert.deepEqual(await results.locator('[data-search-kind]').evaluateAll(nodes=>nodes.map(node=>node.dataset.searchKind)),['movie']);
      assert.equal(await focused(getFilter('Movies')),false,'typing returns keyboard focus to the search field');
      await getFilter('All titles').click();
      await family.waitFor();
      assert.deepEqual(await results.locator('[data-search-kind]').evaluateAll(nodes=>nodes.map(node=>node.dataset.searchKind)),['series','movie']);
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'hidden'});
      assert.equal(await focused(entryTrigger),true);
      await page.setViewportSize({width:2048,height:1124});
    }
    console.log('PASS: Watch search fixture states'+(verify?', keyboard groups/activation, nested Escape, debounce, routing and focus return':''));
  }finally{await page.close();}
}
