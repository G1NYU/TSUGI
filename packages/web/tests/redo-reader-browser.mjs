import assert from 'node:assert/strict';
import { join } from 'node:path';

export async function verifyRedoReaderBrowser({ browser, origin, installDesktopFixture, screenshotDir }) {
  for (const width of [1440, 440]) {
  const page = await browser.newPage({viewport:{width,height:960},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(30_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAYCAIAAAB8wupbAAAAHUlEQVR4nGOsqF3FQApgIkn1qIZRDaMaRjWQrAEA4jkBz8UryC4AAAAASUVORK5CYII=', 'base64');
  const sourceId = 'ORIGINAL_HTML', sourceName = 'Original HTML source';
  const mangaId = sourceId + ':-9223372036854775808', chapterId = mangaId + ':71';
  try {
    await page.route('**/__tsugi_read/page/*', async route => {
      const current = await page.evaluate(() => window.__readerFixture.lastPath);
      await route.fulfill(new URL(route.request().url()).pathname===current
        ? {status:200,contentType:'image/png',body:image,headers:{'cache-control':'no-store'}}
        : {status:404,body:'expired image capability'});
    });
    await page.route('**/*', route => route.request().url().startsWith(origin+'/') ? route.fallback() : route.abort());
    await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+function(){
      if(window.top!==window)return;
      localStorage.setItem('tsugi-onboarding-complete-v1','true');
      localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('read'));
      localStorage.setItem('tsugi-reader-preferences',JSON.stringify({mode:'single',rtl:false,resume:true}));
      window.__readerFixture.redoFixture={saved:false,progress:null,active:null,sourceId:'ORIGINAL_HTML'};
    }.toString()+')();'});
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    await page.getByText('Tsugi Original Fixture',{exact:true}).last().waitFor();
    const rail=page.getByRole('navigation',{name:'Reading sections'});
    await rail.getByRole('button',{name:'Browse',exact:true}).click();
    await page.getByRole('navigation',{name:'Browse sections'}).getByRole('button',{name:'Kotatsu Redo',exact:true}).click();
    const workspace=page.locator('[data-ui="redo-workspace"]');
    const mangaDex=workspace.locator('[data-engine-source="'+sourceId+'"]');
    await mangaDex.waitFor();
    assert.ok(await mangaDex.isEnabled());
    assert.equal(await workspace.locator('[data-engine-source="PORTUGUESE"] [data-source-language]').getAttribute('data-source-language'),'pt-BR');
    const language=workspace.getByRole('combobox',{name:'Source language'});
    await language.selectOption('fr');
    assert.equal(await mangaDex.count(),0);
    assert.ok(await workspace.locator('[data-engine-source="FRENCH"]').isDisabled());
    await language.selectOption('');
    assert.ok(await workspace.locator('[data-engine-source="UNKNOWN"]').isDisabled());
    await language.selectOption('*');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,`redo-source-directory-${width}.png`),animations:'disabled'});
    await workspace.getByRole('button',{name:'Repositories',exact:true}).click();
    const repos=workspace.locator('[data-ui="redo-repositories"]');
    await repos.getByText('No Kotatsu repositories added.',{exact:true}).waitFor();
    await repos.getByRole('textbox',{name:'Kotatsu repository URL'}).fill('https://directory.example.org/kotatsu.json');
    await repos.getByRole('button',{name:'Add repository',exact:true}).click();
    const repoSources=repos.locator('[data-ui="redo-repository-sources"]');
    const repoMangaDex=repoSources.locator('[data-repository-source="'+sourceName+'"]');
    await repoMangaDex.waitFor();
    assert.ok(await repoMangaDex.isEnabled());
    assert.equal(await repoMangaDex.locator('[data-source-language]').getAttribute('data-source-language'),'all');
    assert.ok(await repoSources.locator('[data-repository-source="Original French"]').isDisabled());
    await repoSources.getByRole('combobox',{name:'Repository source language'}).selectOption('pt-BR');
    assert.equal(await repoMangaDex.count(),0);
    assert.ok(await repoSources.locator('[data-repository-source="Original Portuguese"]').isDisabled());
    await repoSources.getByRole('combobox',{name:'Repository source language'}).selectOption('*');
    await page.evaluate(()=>{window.__readerFixture.redoFixture.failRepoRefresh=true;});
    await repos.getByRole('button',{name:'Refresh',exact:true}).click();
    await workspace.getByRole('alert').filter({hasText:'Original repository refresh failure'}).waitFor();
    assert.ok(await repoMangaDex.isEnabled());
    await page.evaluate(()=>{window.__readerFixture.redoFixture.failRepoRefresh=false;});
    await repos.getByRole('button',{name:'Refresh',exact:true}).click();
    await workspace.getByRole('alert').waitFor({state:'detached'});
    await workspace.getByRole('button',{name:'Sources',exact:true}).click();
    await mangaDex.waitFor();
    await workspace.getByRole('button',{name:'Repositories',exact:true}).click();
    await repos.getByRole('button',{name:/https:\/\/directory\.example\.org\/kotatsu\.json/}).click();
    await repoMangaDex.waitFor();
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,`redo-repositories-${width}.png`),animations:'disabled'});
    await repoMangaDex.click();
    const catalogue=workspace.locator('[data-ui="redo-catalogue"]');
    const card=catalogue.locator('.tsugi-manga-card').filter({hasText:'Original Redo title'});
    await card.waitFor();
    await catalogue.getByRole('button',{name:'More results',exact:true}).click();
    await catalogue.getByRole('button',{name:'More results',exact:true}).waitFor({state:'detached'});
    await catalogue.getByRole('textbox',{name:'Search manga',exact:true}).fill('Original');
    await catalogue.getByRole('button',{name:'Search',exact:true}).click();
    await catalogue.getByRole('button',{name:'More results',exact:true}).waitFor();
    await card.locator('img').waitFor();
    assert.ok(await card.locator('img').evaluate(img=>img.complete&&img.naturalWidth>0));
    await card.click();
    const details=workspace.locator('[data-ui="redo-details"]');
    await details.getByRole('button',{name:'Add to library',exact:true}).click();
    await details.getByRole('button',{name:'Remove from library',exact:true}).waitFor();
    await details.getByText('Kotatsu Redo · ' + sourceName).waitFor();
    assert.equal(await details.locator('[data-count-badge="heading"]').innerText(),'2');
    const chapter=details.locator('[data-engine-chapter="'+chapterId+'"]');
    const [base, alternate] = await details.locator('.tsugi-chapter-list-item').evaluateAll(rows =>
      rows.map(row => ({color:getComputedStyle(row).backgroundColor,width:row.getBoundingClientRect().width})));
    assert.notEqual(base.color, alternate.color);
    assert.ok(Math.abs(base.width-alternate.width)<1);
    await chapter.focus();
    await page.keyboard.press('Tab');
    assert.equal(await page.locator(':focus-visible').count(),1);
    await page.mouse.move(1,1);
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,`redo-details-${width}.png`),animations:'disabled'});
    await chapter.click();
    const reader=page.locator('.tsugi-chapter-reader');
    await reader.waitFor();
    assert.equal(await reader.getAttribute('data-mode'),'single');
    await page.waitForFunction(()=>{const img=document.querySelector('[data-reader-page="0"] img');return img?.complete&&img.naturalWidth>0;});
    const firstSession=await page.evaluate(()=>window.__readerFixture.redoFixture.active);
    const legacyAt=await page.evaluate(()=>window.__readerFixture.requests.filter(a=>['chapter','page','progress','close-chapter'].includes(a.kind)).length);
    await reader.getByRole('button',{name:'Next page',exact:true}).click();
    await page.waitForFunction(()=>{const img=document.querySelector('[data-reader-page="1"] img');return img?.complete&&img.naturalWidth>0;});
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,`redo-shared-reader-${width}.png`),animations:'disabled'});
    await reader.getByRole('button',{name:'Chapters',exact:true}).first().click();
    await details.waitFor();
    await page.waitForFunction(()=>window.__readerFixture.redoFixture.active===null&&window.__readerFixture.redoFixture.progress?.index===1);
    await workspace.getByRole('button',{name:'History',exact:true}).click();
    const saved=workspace.locator('[data-ui="redo-saved"] .tsugi-manga-card').filter({hasText:'Original Redo title'});
    await saved.click();
    await chapter.click();
    await reader.waitFor();
    await page.waitForFunction(()=>{const img=document.querySelector('[data-reader-page="1"] img');return img?.complete&&img.naturalWidth>0;});
    assert.notEqual(await page.evaluate(()=>window.__readerFixture.redoFixture.active),firstSession);
    await reader.getByRole('button',{name:'Chapters',exact:true}).first().click();
    await details.waitFor();
    await workspace.getByRole('button',{name:'Repositories',exact:true}).click();
    await repos.getByRole('button',{name:'Remove',exact:true}).click();
    await repos.getByText('No Kotatsu repositories added.',{exact:true}).waitFor();
    await workspace.getByRole('button',{name:'History',exact:true}).click();
    await workspace.locator('[data-ui="redo-saved"] .tsugi-manga-card').filter({hasText:'Original Redo title'}).waitFor();
    await rail.getByRole('button',{name:'Library',exact:true}).click();
    await page.getByText('Tsugi Original Fixture',{exact:true}).last().waitFor();
    const requests=await page.evaluate(()=>window.__readerFixture.requests);
    const engineRequests=requests.filter(a=>a.kind==='engine-read').map(a=>a.request);
    for(const kind of ['add-repository','refresh-repository','repository-sources','remove-repository']) {
      assert.ok(engineRequests.some(q=>q.kind===kind&&q.engine==='kotatsu-redo'&&q.url==='https://directory.example.org/kotatsu.json'));
    }
    assert.ok(engineRequests.some(q=>q.kind==='catalogue'&&q.page===2));
    assert.ok(engineRequests.some(q=>q.kind==='catalogue'&&q.mode==='search'&&q.query==='Original'));
    assert.ok(engineRequests.some(q=>q.kind==='cover'&&q.manga.id===mangaId));
    assert.ok(engineRequests.some(q=>q.kind==='progress'&&q.index===1&&q.session===firstSession));
    assert.ok(engineRequests.some(q=>q.kind==='close-chapter'&&q.session===firstSession));
    for(const q of engineRequests.filter(q=>['chapter','session-page','progress','close-chapter'].includes(q.kind))) {
      assert.deepEqual(q.chapter,{kind:'chapter',engine:'kotatsu-redo',id:chapterId});
    }
    assert.equal(requests.filter(a=>['chapter','page','progress','close-chapter'].includes(a.kind)).length,legacyAt);
    assert.deepEqual(errors,[]);
  } finally {await page.close();}
  }
  console.log('PASS: Redo pasted repository, language/compatibility filtering, failed refresh recovery, catalogue, cover, shared Reader, save/close/resume, repository removal preserves history and Suwayomi library.');
}
