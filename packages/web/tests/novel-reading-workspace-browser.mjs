import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

/** Drive the real chapter reader with offline copies. Same-title editions use
 * different checked source paths; no third-party text or extensions load. */
export async function verifyNovelReadingWorkspaceBrowser({browser,origin,installDesktopFixture,screenshotDir,verifyTools=true}) {
  const page=await browser.newPage({viewport:{width:1440,height:950},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(18_000);
  const shelf=page.locator('[data-page="books"] [data-ui="tsugi-light-novels"]');
  const nav=shelf.getByRole('navigation',{name:'Light Novels views'});
  const reading=shelf.locator('.tsugi-lnreader-reading');
  const modal=reading.getByRole('dialog',{name:'Light Novel settings'});
  const copy=reading.locator('.tsugi-lnreader-copy');
  const panel=shelf.locator('[data-ui="novel-reader-settings"]');
  const screenshot=async name=>{
    if(!screenshotDir)return;
    await mkdir(screenshotDir,{recursive:true});
    await page.screenshot({path:join(screenshotDir,name),animations:'disabled'});
  };
  const visit=async()=>{
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    await page.locator('[data-page="read"]').getByRole('button',{name:'Light Novels',exact:true}).click();
    await shelf.waitFor();
  };
  const open=async title=>{
    await nav.getByRole('button',{name:'Downloads',exact:true}).click();
    await shelf.getByRole('listitem').filter({hasText:title}).getByRole('button',{name:'Read offline',exact:true}).click();
    await reading.getByRole('heading',{name:title,exact:true}).waitFor();
  };
  const openSettings=async()=>{
    await reading.getByRole('button',{name:'Reading settings for this chapter',exact:true}).click();
    await modal.waitFor();
  };
  const look=()=>copy.evaluate(node=>[node.dataset.novelPaper,getComputedStyle(node).fontSize,getComputedStyle(node).lineHeight]);
  try {
    await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${function() {
      if(window.top!==window)return;
      localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('read'));
      localStorage.setItem('tsugi-onboarding-complete-v1','true');
      window.aiostreamsApp={...window.aiostreamsApp,novelSources:true};
    }.toString()})();`});
    await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
    await visit();
    await page.evaluate(async()=>{
      const source={sourceKey:'proof',sourceOrigin:'https://fiction.example.org',digest:'b'.repeat(64),name:'Fixture Fiction'};
      const blocks=Array.from({length:42},(_,i)=>'Reading paragraph '+i+'. Rain made thick beads on the sill and followed the wood grain down. Behind the glass a small light shone.');
      const db=await new Promise((resolve,reject)=>{
        const request=indexedDB.open('tsugi-lnreader-offline-v1');
        request.onupgradeneeded=()=>{request.result.createObjectStore('chapters',{keyPath:'id'});request.result.createObjectStore('text');};
        request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
      });
      for(const [suffix,chapterName] of [['first','The window'],['second','The lantern']]){
        const novel={name:'The last light',path:'/novel/proof-'+suffix};
        const chapter={name:chapterName,path:'/chapter/'+suffix};
        const id=JSON.stringify([source.sourceKey,source.digest,source.sourceOrigin+novel.path,source.sourceOrigin+chapter.path]);
        const row={id,source,novel,chapter,bytes:new TextEncoder().encode(JSON.stringify(blocks)).length,savedAt:suffix==='first'?2:1,paragraph:0};
        await new Promise((resolve,reject)=>{
          const transaction=db.transaction(['chapters','text'],'readwrite');
          transaction.objectStore('chapters').put(row);
          transaction.objectStore('text').put(blocks,id);
          transaction.oncomplete=resolve;transaction.onabort=reject;
        });
      }
      db.close();
    });
    await nav.getByRole('button',{name:'Reading settings',exact:true}).click();
    const palette=panel.getByRole('group',{name:'Paper',exact:true});
    assert.equal(await palette.getByRole('radio').count(),5);
    await palette.getByRole('radio',{name:'Sepia',exact:true}).focus();
    await page.keyboard.press('Space');
    assert.ok(await palette.getByRole('radio',{name:'Sepia',exact:true}).isChecked());
    const preview=shelf.locator('.tsugi-novel-setting-preview .tsugi-lnreader-copy');
    assert.equal(await preview.evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(245, 239, 220)');
    for (const width of [2048,1440,1024,768,390]) {
      await page.setViewportSize({width,height:950});
      assert.ok(await panel.evaluate(node=>node.clientWidth+1>=node.scrollWidth),'settings fit at '+width);
      if(width===1440||width===390)await screenshot('light-novel-reading-settings-'+width+'.png');
    }

    await open('The window');
    assert.deepEqual((await look()).slice(0,2),['paper','19px']);
    await openSettings();
    await modal.getByRole('button',{name:'This novel',exact:true}).click();
    await modal.getByRole('radio',{name:'Dark',exact:true}).check();
    await modal.getByRole('slider',{name:'Text size',exact:true}).press('ArrowRight');
    await page.keyboard.press('Escape');
    await modal.waitFor({state:'hidden'});
    assert.deepEqual((await look()).slice(0,2),['dark','20px']);
    await reading.getByRole('button',{name:'Back to downloads',exact:true}).click();
    await nav.getByRole('button',{name:'Reading settings',exact:true}).click();
    assert.equal(await panel.getByRole('slider',{name:'Text size',exact:true}).inputValue(),'19');
    assert.ok(await panel.getByRole('radio',{name:'Sepia',exact:true}).isChecked());
    await panel.getByRole('slider',{name:'Line spacing',exact:true}).press('ArrowRight');
    await open('The lantern');
    assert.deepEqual((await look()).slice(0,2),['paper','19px'],'same-name edition still uses the defaults');
    const inherited=await copy.evaluate(node=>parseFloat(getComputedStyle(node).lineHeight)/parseFloat(getComputedStyle(node).fontSize));
    assert.ok(Math.abs(inherited-1.8)<.01,'global line height changed');
    await visit();
    await open('The window');
    assert.deepEqual((await look()).slice(0,2),['dark','20px'],'edition preferences survive a real reload');
    const sameInherited=await copy.evaluate(node=>parseFloat(getComputedStyle(node).lineHeight)/parseFloat(getComputedStyle(node).fontSize));
    assert.ok(Math.abs(sameInherited-1.8)<.01,'edition inherits fields it never edited');
    await openSettings();
    assert.equal(await reading.locator('.tsugi-reading-note-button').count(),1,'each toolbar renders exactly one Notes action');
    assert.equal(await modal.getByRole('button',{name:'This novel',exact:true}).getAttribute('aria-pressed'),'true');
    assert.ok(await modal.evaluate(node=>node.clientWidth+1>=node.scrollWidth));
    await screenshot('light-novel-settings-this-novel-390.png');
    await modal.getByRole('button',{name:'Reset this novel to defaults',exact:true}).click();
    await page.keyboard.press('Escape');
    await modal.waitFor({state:'hidden'});
    assert.deepEqual((await look()).slice(0,2),['paper','19px']);
    if (verifyTools) await verifyChapterTools(page,reading,screenshot);
    console.log('PASS: Light Novel paper swatches, responsive preview, exact per-edition overrides, inherited defaults and reset.');
  } finally { await page.close(); }
}

async function verifyChapterTools(page,reading,screenshot) {
  const tool=reading.getByRole('button',{name:'Chapter reading tools',exact:true});
  const dialog=page.getByRole('dialog',{name:'Reading tools',exact:true});
  const ruler=page.locator('[data-ui="novel-ruler-focus-band"]');
  const pause=page.getByRole('button',{name:'Pause auto-scroll',exact:true});
  const position=()=>{
    let node=document.querySelector('.tsugi-lnreader-reading')?.parentElement;
    while(node&&!/(auto|scroll)/.test(getComputedStyle(node).overflowY))node=node.parentElement;
    return node?.scrollTop??window.scrollY;
  };
  await tool.click();
  await dialog.getByRole('checkbox',{name:'Show reading ruler',exact:true}).check();
  await dialog.getByRole('combobox',{name:'Lines to highlight',exact:true}).selectOption('3');
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  await ruler.waitFor();
  assert.ok(await ruler.evaluate(node=>{
    const r=node.getBoundingClientRect();
    return r.height>9&&r.height<innerHeight/2&&r.left>=0&&r.right<=innerWidth+1&&getComputedStyle(node).pointerEvents==='none';
  }),'focus band follows text within the chapter without intercepting input');
  await screenshot('light-novel-reading-ruler-390.png');
  const before=await page.evaluate(position);
  assert.equal(await pause.count(),0,'reading ruler never starts auto-scroll');
  await tool.click();
  await dialog.getByRole('slider',{name:'Auto-scroll speed',exact:true}).press('End');
  await screenshot('light-novel-reading-tools-390.png');
  await dialog.getByRole('button',{name:'Start auto-scroll',exact:true}).click();
  await pause.waitFor();
  await page.waitForFunction(({before,selector})=>{
    let node=document.querySelector(selector)?.parentElement;
    while(node&&!/(auto|scroll)/.test(getComputedStyle(node).overflowY))node=node.parentElement;
    return (node?.scrollTop??window.scrollY)>before+24;
  },{before,selector:'.tsugi-lnreader-reading'});
  await pause.click();
  const resume=page.getByRole('button',{name:'Resume auto-scroll',exact:true});
  await resume.waitFor();
  const stopped=await page.evaluate(position);
  await page.waitForTimeout(120);
  assert.ok(Math.abs((await page.evaluate(position))-stopped)<=1,'pause holds the reading position');
  await resume.click();
  await pause.waitFor();
  await reading.locator('[data-paragraph="1"]').dispatchEvent('wheel',{deltaY:14,bubbles:true});
  await pause.waitFor({state:'hidden'});
  assert.equal(await resume.count(),0,'manual input stops rather than silently resuming');
  console.log('PASS: new chapter tools highlight rendered lines and auto-scroll only on request, with pause and manual interruption.');
}
