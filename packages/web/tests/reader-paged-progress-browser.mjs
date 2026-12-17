import assert from 'node:assert/strict';

export async function verifyReaderPagedProgressBrowser({browser, origin, installDesktopFixture}) {
  const page=await browser.newPage({viewport:{width:1440,height:960},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(15000);
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAYCAIAAAB8wupbAAAAHUlEQVR4nGOsqF3FQApgIkn1qIZRDaMaRjWQrAEA4jkBz8UryC4AAAAASUVORK5CYII=','base64');
  // Original 16×24 generated image, served by the fixed Reader fixture endpoint.
  const avif=Buffer.from('AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAADrbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAAB5pbG9jAAAAAEQAAAEAAQAAAAEAAAETAAAAKQAAAChpaW5mAAAAAAABAAAAGmluZmUCAAAAAAEAAGF2MDFDb2xvcgAAAABqaXBycAAAAEtpcGNvAAAAFGlzcGUAAAAAAAAAEAAAABgAAAAQcGl4aQAAAAADCAgIAAAADGF2MUOBAAwAAAAAE2NvbHJuY2x4AAEADQAGgAAAABdpcG1hAAAAAAAAAAEAAQQBAoMEAAAAMW1kYXQSAAoJGA0+7RAQ0GhAMhoUx4eGZQIIIJ5QAAAAVYGS+JZsUuU7lHuysA==','base64');
  let fail=true;
  try {
    await page.addInitScript({content:`(${installDesktopFixture.toString()})();window.__readerFixture.spreadProgressFixture=true;localStorage.setItem('tsugi-startup-area-v1','"read"');localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('tsugi-reader-preferences',JSON.stringify({mode:'spread',spreadLayout:'adaptive',rtl:true,resume:true}));`});
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(!url.pathname.startsWith('/__tsugi_read/page/'))return route.continue();
      const pageIndex=await page.evaluate(path=>window.__readerFixture.pagePaths?.[path],url.pathname);
      if(pageIndex===1)return route.fulfill(fail?{status:404,body:'Fixture page unavailable'}:{contentType:'image/avif',body:avif});
      return route.fulfill({contentType:'image/png',body:png});
    });
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    const read=page.locator('[data-page="read"]');
    await read.getByRole('button',{name:/Tsugi Original Fixture/}).first().click();
    const reader=page.locator('.tsugi-chapter-reader');
    const chapterRow=read.locator('.tsugi-chapter-row').filter({hasText:'Chapter 2'});
    const enter=async()=>{await chapterRow.click();await reader.waitFor();};
    const leave=async()=>{await reader.getByRole('button',{name:'Chapters',exact:true}).click();await reader.waitFor({state:'hidden'});};
    const saved=async()=>page.evaluate(()=>window.__readerFixture.progress.map(({index,finished})=>({index,finished})));
    const shown=async index=>page.waitForFunction(index=>{
      const image=document.querySelector('[data-reader-page="'+index+'"] img');
      return image?.complete&&image.naturalWidth>0;
    },index);
    const unavailable=reader.locator('[data-reader-page="1"]').getByRole('button',{name:'Retry page',exact:true});
    await enter();
    await unavailable.waitFor();
    await shown(2);
    await reader.getByRole('button',{name:'Next page',exact:true}).click();
    await shown(3);
    await leave();
    const first=await saved();
    assert.deepEqual(first.at(-1),{index:0,finished:false},'must not save beyond the first failed page despite going to the last group');
    await enter();
    await unavailable.waitFor();
    await shown(2);
    assert.equal(await reader.getByRole('button',{name:'Finish chapter',exact:true}).count(),0);
    fail=false;
    await unavailable.click();
    await shown(1);
    assert.deepEqual(await reader.locator('[data-reader-page="1"] img').evaluate(image=>[image.naturalWidth,image.naturalHeight]),[16,24]);
    await shown(2);
    await page.waitForFunction(()=>window.__readerFixture.progress.some(event=>
      event.session===window.__readerFixture.activeChapter?.session && event.index===0));
    const anchorBeforeResize=await saved();
    await page.setViewportSize({width:390,height:900});
    await shown(0);
    await leave();
    assert.deepEqual(await saved(),anchorBeforeResize,'shrinking a full three-page group writes no new resume anchor');
    await page.setViewportSize({width:1440,height:960});
    await enter();
    await shown(0);
    await shown(1);
    await shown(2);
    await reader.getByRole('button',{name:'Next page',exact:true}).click();
    await shown(3);
    await reader.getByRole('button',{name:'Finish chapter',exact:true}).waitFor();
    await page.waitForFunction(()=>window.__readerFixture.progress.at(-1)?.index===3);
    const beforeResize=await saved();
    await page.setViewportSize({width:390,height:900});
    await shown(3);
    await leave();
    assert.deepEqual(await saved(),beforeResize,'resizing to a single page and closing adds no progress write');
    assert.ok((await saved()).every(event=>!event.finished),'viewing, resizing and closing do not mark complete');
  } finally {await page.close();}
  console.log('PASS: Failed middle spread page never advances the resume anchor or completion; recovery and resize preserve confirmed progress.');
}
