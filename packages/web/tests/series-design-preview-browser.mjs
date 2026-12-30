import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// A visual prototype of the existing actual bundled app. The hosted runner
// uses checked-in original TSUGI art. A private local replay may use the
// screenshot-supplied jacket crop, which is intentionally not committed.
export async function verifySeriesDesignPreview({browser,origin,installDesktopFixture,screenshotDir}) {
 const page=await browser.newPage({viewport:{width:2048,height:1124},locale:'en-GB',reducedMotion:'reduce'});
 const errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 const custom=process.env.TSUGI_SERIES_PREVIEW_JACKET;
 const jacket=await readFile(custom||fileURLToPath(new URL('../public/design/yomi/hero-torii.webp',import.meta.url)));
 const mime=custom?'image/jpeg':'image/webp';
 try{
  await page.addInitScript({content:`(${installDesktopFixture.toString()})();window.__readerFixture.enableSeriesVisualFixture();window.__seriesMetadataPreview=true;localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('read'));localStorage.setItem('tsugi-onboarding-complete-v1','true');`});
  await page.route('**/*',route=>{
   const url=route.request().url();
   if(url.startsWith(origin+'/__tsugi_read/page/'))return route.fulfill({contentType:mime,body:jacket});
   return url.startsWith(origin+'/')?route.continue():route.abort();
  });
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  const read=page.locator('[data-page="read"]');
  const port=read.locator('.tsugi-reading-content');
  await read.locator('[data-ui="unified-manga-library"] .tsugi-manga-card').filter({hasText:'Absolute Regression'}).click();
  const hero=read.locator('[data-ui="manga-detail-panel"]');
  await hero.getByRole('heading',{name:'Absolute Regression',exact:true}).waitFor();
  await hero.locator('[data-ui="series-backdrop"][data-artwork-provider="source"] img').waitFor();
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('[data-ui="manga-detail-panel"] img')).filter(x=>x.src).every(x=>x.complete&&x.naturalWidth>0));
  // Existing decoded lead art must supply color, without additional provider requests.
  await page.waitForFunction(()=>document.querySelector('[data-page="read"]')?.getAttribute('data-workspace-light')==='artwork');
  const table=read.locator('.tsugi-series-chapters');
  const jump=read.locator('.reader-chapter-jump-disclosure');
  const saved=table.locator('[data-read-state="resume"]').first();
  assert.equal(await table.locator('.reader-chapter-count').textContent(),'134');
  assert.equal(await jump.getAttribute('open'),null,'jump grid collapsed by default');
  assert.ok(await saved.getByText('Official',{exact:true}).isVisible());
  const separators=await table.locator('.tsugi-chapter-list-item, .tsugi-chapter-selection, .tsugi-reading-list-header, .reader-chapter-jump-disclosure').evaluateAll(nodes=>nodes.map(el=>getComputedStyle(el).borderBottomWidth));
  assert.ok(separators.every(width=>width==='0px'),'chapter rows and controls have no dividing lines');
  assert.notEqual(await saved.evaluate(el=>getComputedStyle(el).boxShadow),'none','resume tint/outline remains');
  const colors=await table.locator('.reader-chapter-number').first().evaluate(el=>({ordinal:getComputedStyle(el).color,title:getComputedStyle(el.parentElement.querySelector('.reader-chapter-title')).color,accent:getComputedStyle(el.closest('.reader-manga-edition')).getPropertyValue('--reader-series-accent').trim()}));
  assert.ok(colors.accent&&colors.ordinal!==colors.title,'chapter ordinal visibly uses art-derived accent, not uniform text');
  const railLines=await read.locator('.reader-series-inspector :is(.reader-series-progress,.reader-series-details,.reader-series-provider,.yomi-facts,.reader-series-score-grid > div,.reader-series-related,.yomi-series-synopsis)').evaluateAll(nodes=>nodes.map(el=>[getComputedStyle(el).borderTopWidth,getComputedStyle(el).borderBottomWidth]));
  assert.ok(railLines.every(([top,bottom])=>top==='0px'&&bottom==='0px'),'inspector has no horizontal section or row dividers');
  const progress=await read.locator('.reader-series-progress progress').boundingBox();
  assert.ok(progress.width>0&&progress.height>0,'functional reading progress bar remains visible');
  assert.ok(await hero.getByText('Yeong-Hun Jang',{exact:true}).isVisible());assert.ok(await hero.getByText('Jin-Hwan Park',{exact:true}).isVisible());assert.ok(await hero.getByText('Releasing',{exact:true}).isVisible());assert.ok(await hero.getByText('★ 83%',{exact:true}).isVisible());
  assert.equal(await hero.locator('.reader-series-ratings [data-provider-mark="anilist"]').count(),1);
  assert.ok(await hero.locator('.reader-series-ratings .reader-series-provider-label img').evaluate(img=>img.complete&&img.naturalWidth>0),'existing MangaBaka artwork decoded');
  assert.equal(await read.locator('.reader-series-score-grid [data-provider-mark="mal"]').count(),1);
  assert.ok(await hero.getByText('Manhwa',{exact:true}).isVisible());
  assert.equal(await hero.getByText(/published chapters/).count(),0,'not inferred from source chapter count');
  for(const [width,height] of [[2048,1124],[440,920]]){
   await page.setViewportSize({width,height});
   await port.evaluate(el=>el.scrollTo({top:0,behavior:'instant'}));
   await page.waitForTimeout(100);
   const rect=await hero.boundingBox();
   assert.ok(rect.height>=580,'signature cinematic hero remains tall: '+JSON.stringify(rect));
   const geometry=await port.evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth}));
   assert.ok(geometry.scroll<=geometry.width+2,'no horizontal overflow '+JSON.stringify(geometry));
   const coverage=await hero.locator('[data-ui="series-backdrop"]').evaluate(el=>({left:el.getBoundingClientRect().left,right:el.getBoundingClientRect().right,width:el.getBoundingClientRect().width}));
   assert.ok(coverage.width>=width-8,'cinematic art fills the app including header');
   if(screenshotDir)await page.screenshot({path:join(screenshotDir,'series-hero-'+width+'.png'),animations:'disabled'});
   await table.locator('.tsugi-reading-list-header').evaluate(el=>el.scrollIntoView({block:'start'}));
   await port.evaluate(el=>el.scrollBy({top:-86,behavior:'instant'}));await page.mouse.move(2,2);
   if(screenshotDir)await page.screenshot({path:join(screenshotDir,'series-chapters-'+width+'.png'),animations:'disabled'});
   if(width===2048){await read.locator('.reader-series-score-grid').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.mouse.move(2,2);
     if(screenshotDir)await page.screenshot({path:join(screenshotDir,'series-inspector-2048.png'),animations:'disabled'});}
  }
  await page.setViewportSize({width:2048,height:1124});
  await jump.locator('summary').click();
  assert.equal(await jump.locator('[data-chapter-jump-id]').count(),48);
  assert.ok(await jump.getByRole('button',{name:'Jump to Episode 1',exact:true}).isVisible());
  if(screenshotDir)await page.screenshot({path:join(screenshotDir,'series-jump-expanded.png'),animations:'disabled'});
  await jump.locator('summary').click();
  const search=table.getByRole('textbox',{name:'Find a chapter',exact:true});
  await search.fill('Episode 12');
  await table.getByText('Episode 120',{exact:true}).waitFor();
  assert.equal(await table.locator('[data-reader-chapter-id]').count(),11);
  await search.fill('');
  await table.getByRole('combobox',{name:'Chapter status'}).selectOption('bookmarked');
  await table.getByText('No chapters match your filters.',{exact:true}).waitFor();
  await table.getByRole('combobox',{name:'Chapter status'}).selectOption('all');
  assert.equal(await table.locator('[data-reader-chapter-id]').count(),134);
  assert.deepEqual(errors,[]);
  console.log('PASS: actual bundled TSUGI Series design fixture at 2048 and compact; source facts, collapse/jump, filter/search, no overflow/error. Illustrative chapter fixture, no real provider requests.');
 }finally{await page.close();}
}
