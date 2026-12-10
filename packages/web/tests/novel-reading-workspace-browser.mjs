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
  const reading=shelf.locator('[data-ui="reader-desk"]');
  const modal=reading.getByRole('complementary',{name:'Reader settings',exact:true});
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
    const trigger=reading.getByRole('button',{name:'Reading settings for this chapter',exact:true});
    if(await trigger.getAttribute('aria-expanded')!=='true')await trigger.click();
    await modal.waitFor();
  };
  const look=()=>copy.evaluate(node=>[node.dataset.novelPaper,getComputedStyle(node).fontSize,getComputedStyle(node).lineHeight]);
  try {
    await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${function() {
      if(window.top!==window)return;
      localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('read'));
      localStorage.setItem('tsugi-onboarding-complete-v1','true');
      window.aiostreamsApp={...window.aiostreamsApp,novelSources:true};
      const speechTrace={calls:[],starts:[],stops:0,system:0};
      window.__readerSpeech=speechTrace;
      Object.defineProperty(speechSynthesis,'speak',{value:()=>{speechTrace.system++;}});
      const actualSource=AudioContext.prototype.createBufferSource;
      AudioContext.prototype.createBufferSource=function(){
        const source=actualSource.call(this);
        const start=source.start.bind(source);
        source.start=(when,...rest)=>{
          if(source.buffer?.sampleRate===24000)speechTrace.starts.push({when,now:this.currentTime,duration:source.buffer.duration});
          return start(when,...rest);
        };
        return source;
      };
      const ActualWorker=window.Worker;
      window.Worker=function(url, options) {
        if (new URL(url, location.href).pathname !== '/tsugi-kokoro/worker.mjs') return new ActualWorker(url, options);
        const fixture = new EventTarget();
        let requests=0;
        const timers=new Set();
        fixture.postMessage=data=>{
          speechTrace.calls.push(data);
          const preview=/sample/i.test(data.text), request=++requests;
          // The second paragraph needs longer to generate than the short first
          // one would play; a single just-in-time prefetch would audibly stall.
          const duration=preview?240000:24000;
          const timer=setTimeout(()=>{
            timers.delete(timer);
            const samples=new Float32Array(duration);
            samples.fill(.03, 1200, duration-1200);
            fixture.dispatchEvent(new MessageEvent('message',{data:{id:data.id,samples}}));
          },!preview&&request===2?1250:10);
          timers.add(timer);
        };
        fixture.terminate=()=>{
          speechTrace.stops++;
          for(const timer of timers)clearTimeout(timer);
        };
        return fixture;
      };
    }.toString()})();`});
    await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
    await visit();
    await page.evaluate(async()=>{
      const pack=await caches.open('tsugi-reader-kokoro-en-v1');
      const files=['verified','tokenizer.json','onnx/model_quantized.onnx',
        ...['af_heart','af_bella','af_nicole','am_michael','am_fenrir','am_puck','bf_emma','bm_george'].map(id=>'voices/'+id+'.bin')];
      for (const path of files) await pack.put('/tsugi-kokoro/pack/'+path,new Response('fixture'));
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
    assert.equal(await palette.getByRole('radio').count(),6);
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

    await page.setViewportSize({width:1440,height:950});
    await open('The window');
    await reading.getByRole('complementary',{name:'Book navigation'}).waitFor();
    await modal.waitFor();
    const geometry=await reading.evaluate(node=>{
      const rect=selector=>node.querySelector(selector).getBoundingClientRect();
      const [a,b,c]=['.rd-sidebar','.rd-reading-area','.rd-inspector'].map(rect);
      return [a.width,c.width,Math.round(a.right-b.left),Math.round(b.right-c.left)];
    });
    assert.deepEqual(geometry,[258,320,0,0],'Desk matches the prototype desktop rail widths');
    await reading.locator('.rd-brand [data-ui="tsugi-brand"] .tsugi-brand-wordmark').waitFor();
    assert.equal(await reading.locator('.rd-mark').count(),0);
    const canvas=reading.locator('.novel-desk-canvas');
    const paperColor=()=>canvas.evaluate(node=>getComputedStyle(node).backgroundColor);
    const chromeColor=()=>modal.evaluate(node=>getComputedStyle(node).backgroundColor);
    const chooseTheme=theme=>page.evaluate(theme=>{
      localStorage.setItem('aiokai-desktop-player-theme-v1',JSON.stringify(theme));
      window.dispatchEvent(new CustomEvent('tsugi-theme-change',{detail:theme}));
    },theme);
    await chooseTheme('mocha');
    assert.equal(await chromeColor(),'rgb(24, 24, 37)');
    assert.equal(await paperColor(),'rgb(245, 239, 220)','explicit Sepia remains independent of the app');
    await modal.getByRole('radio',{name:'Follow app',exact:true}).check();
    assert.equal(await paperColor(),'rgb(17, 17, 27)');
    assert.equal(await copy.evaluate(node=>getComputedStyle(node).color),'rgb(205, 214, 244)');
    await chooseTheme('deep-tide');
    assert.equal(await chromeColor(),'rgb(24, 43, 44)');
    assert.equal(await paperColor(),'rgb(16, 32, 33)');
    assert.equal(await modal.locator('.rd-preview-type').evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(16, 32, 33)');
    await screenshot('light-novel-desk-deep-tide-1440.png');
    await modal.getByRole('radio',{name:'Warm dark',exact:true}).check();
    assert.equal(await paperColor(),'rgb(38, 27, 23)');
    await chooseTheme('aio-dark');
    assert.equal(await chromeColor(),'rgb(16, 20, 24)');
    assert.equal(await paperColor(),'rgb(38, 27, 23)');
    await modal.getByLabel('Custom page background').fill('#233021');
    await modal.getByLabel('Custom text color').fill('#e9e9d8');
    assert.equal(await paperColor(),'rgb(35, 48, 33)');
    assert.equal(await copy.evaluate(node=>getComputedStyle(node).color),'rgb(233, 233, 216)');
    assert.equal(await modal.locator('.rd-preview-type').evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(35, 48, 33)');
    await chooseTheme('deep-tide');
    assert.equal(await paperColor(),'rgb(35, 48, 33)','custom paper remains independent of the app');
    await modal.getByRole('radio',{name:'Sepia',exact:true}).check();
    await screenshot('light-novel-desk-1440.png');
    await page.setViewportSize({width:390,height:950});
    assert.deepEqual((await look()).slice(0,2),['paper','19px']);
    await openSettings();
    assert.ok(await reading.getByRole('button',{name:'Reading settings for this chapter',exact:true}).evaluate(el=>{
      const {width,height}=el.getBoundingClientRect();return width>=44&&height>=44;
    }),'compact toolbar action has a full touch target');
    assert.equal(await reading.locator('.rd-reading-area').evaluate(el=>el.inert),true,'the compact drawer keeps reading controls out of the tab order');
    await modal.getByRole('button',{name:'This novel',exact:true}).click();
    await modal.getByRole('radio',{name:'Dark',exact:true}).check();
    await modal.getByRole('slider',{name:'Text size',exact:true}).press('ArrowRight');
    await modal.getByRole('button',{name:'Close settings',exact:true}).click();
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
    await modal.getByRole('button',{name:'Reset reader settings',exact:true}).click();
    await modal.getByRole('button',{name:'Close settings',exact:true}).click();
    await modal.waitFor({state:'hidden'});
    assert.deepEqual((await look()).slice(0,2),['paper','19px']);
    const jump=reading.getByRole('slider',{name:'Jump to chapter progress',exact:true});
    await jump.press('End');
    await page.waitForFunction(()=>Number(document.querySelector('.rd-footer-position input[type=range]')?.value)>=98);
    await jump.press('Home');
    await page.waitForFunction(()=>Number(document.querySelector('.rd-footer-position input[type=range]')?.value)<=2);
    await reading.getByRole('region',{name:'Chapter text',exact:true}).focus();
    await page.keyboard.press('j');
    await page.waitForFunction(()=>document.querySelector('.novel-desk-scroll')?.scrollTop>80);
    await page.keyboard.press('k');
    await page.waitForFunction(()=>document.querySelector('.novel-desk-scroll')?.scrollTop<5);
    await reading.getByRole('button',{name:'Bookmark current position',exact:true}).click();
    await reading.locator('.rd-topbar').getByRole('button',{name:'Contents',exact:true}).click();
    const sidebar=reading.getByRole('complementary',{name:'Book navigation'});
    await page.waitForFunction(()=>document.querySelector('.rd-sidebar')?.contains(document.activeElement));
    await sidebar.getByRole('button',{name:'Marks',exact:true}).click();
    await sidebar.getByText('Paragraph 1',{exact:true}).waitFor();
    await sidebar.getByRole('button',{name:'Close navigation',exact:true}).click();
    if (verifyTools) await verifyChapterTools(page,reading,screenshot);
    await openSettings();
    await modal.getByRole('button',{name:'Audio',exact:true}).click();
    const voices=modal.getByRole('combobox',{name:'Voice',exact:true});
    assert.deepEqual(await voices.locator('option').allTextContents(),['Heart','Bella','Nicole','Michael','Fenrir','Puck','Emma','George']);
    await voices.selectOption('kokoro:af_bella');
    await modal.getByRole('slider',{name:'Reading speed',exact:true}).fill('1.1');
    const beforePreview=await jump.inputValue();
    await modal.getByRole('button',{name:'Preview voice',exact:true}).click();
    await page.waitForFunction(()=>window.__readerSpeech.calls.length===1);
    const sample=await page.evaluate(()=>window.__readerSpeech.calls[0]);
    assert.match(sample.text,/sample/i);
    assert.deepEqual([sample.voice,sample.rate],['af_bella',1.1]);
    assert.equal(await jump.inputValue(),beforePreview,'audition must not advance the reading position');
    await modal.getByRole('button',{name:'Stop preview',exact:true}).click();
    await page.evaluate(()=>window.__readerSpeech.starts.splice(0));
    await modal.getByRole('button',{name:'Read aloud',exact:true}).click();
    await page.waitForFunction(()=>window.__readerSpeech.calls.length>=3);
    const spoken=await page.evaluate(()=>window.__readerSpeech.calls[1]);
    assert.ok(spoken?.text.startsWith('Reading paragraph '),'speech starts on the actual local chapter');
    assert.deepEqual([spoken.voice,spoken.rate],['af_bella',1.1]);
    assert.equal(await page.evaluate(()=>window.__readerSpeech.starts.length),0,'short opening waits for a one-clip reserve on a slow CPU');
    const firstParagraph=Number(spoken.text.match(/Reading paragraph (\d+)/)?.[1]);
    await page.waitForFunction(()=>window.__readerSpeech.starts.length===3);
    await reading.locator(`[data-paragraph="${firstParagraph}"][data-novel-speaking]`).waitFor();
    const starts=await page.evaluate(()=>window.__readerSpeech.starts);
    assert.ok(starts.slice(1).every((part,index)=>Math.abs(part.when-(starts[index].when+starts[index].duration))<.001),'the browser schedules successive clips end-to-end before the previous audio finishes');
    assert.ok(starts[1].now<starts[0].when+starts[0].duration,'the next playable clip is queued before the opening paragraph ends');
    await reading.locator(`[data-paragraph="${firstParagraph+1}"][data-novel-speaking]`).waitFor();
    await modal.getByRole('button',{name:'Stop reading',exact:true}).click();
    assert.ok(await page.evaluate(()=>window.__readerSpeech.stops>1),'stop terminates the offline speech worker');
    assert.equal(await reading.locator('[data-novel-speaking]').count(),0,'stopping removes the audible paragraph highlight');
    await modal.getByRole('button',{name:'This novel',exact:true}).click();
    await voices.selectOption('kokoro:bm_george');
    await modal.getByRole('button',{name:'Preview voice',exact:true}).click();
    await page.waitForFunction(()=>window.__readerSpeech.calls.some(call=>call.voice==='bm_george'));
    await modal.getByRole('button',{name:'Stop preview',exact:true}).click();
    await modal.getByRole('button',{name:'Use default voice settings',exact:true}).click();
    assert.equal(await voices.inputValue(),'kokoro:af_bella','reset inherits the global natural voice');
    assert.equal(await page.evaluate(()=>window.__readerSpeech.system),0,'never invokes operating-system speech');
    await screenshot('light-novel-audio-390.png');

    const playback=modal.getByRole('combobox',{name:'Playback',exact:true});
    await playback.selectOption('prepared');
    await page.evaluate(()=>window.__readerSpeech.starts.splice(0));
    const preparedStart=await page.evaluate(()=>window.__readerSpeech.calls.length);
    await modal.getByRole('button',{name:'Read aloud',exact:true}).click();
    await modal.getByRole('progressbar',{name:'Narration preparation',exact:true}).waitFor();
    await page.waitForFunction(count=>window.__readerSpeech.calls.length>=count+2,preparedStart);
    assert.equal(await page.evaluate(()=>window.__readerSpeech.starts.length),0,'prepared narration does not start with the slow second line still rendering');
    await screenshot('light-novel-preparing-audio-390.png');
    await modal.getByRole('button',{name:'Cancel preparation',exact:true}).click();
    await modal.getByRole('progressbar',{name:'Narration preparation',exact:true}).waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>window.__readerSpeech.starts.length),0,'cancel never plays partially prepared speech');
    const beforePreparedPlayback=await page.evaluate(()=>window.__readerSpeech.calls.length);
    await modal.getByRole('button',{name:'Read aloud',exact:true}).click();
    await page.waitForFunction(()=>window.__readerSpeech.starts.length===1);
    const preparedTrace=await page.evaluate(count=>({calls:window.__readerSpeech.calls.slice(count),starts:window.__readerSpeech.starts}),beforePreparedPlayback);
    assert.ok(preparedTrace.calls.length>2 && /Reading paragraph 41/.test(preparedTrace.calls.at(-1).text),'the exact remainder of the chapter is ready before the first sound');
    assert.ok(preparedTrace.calls.every(call=>call.voice==='af_bella'&&call.rate===1.1),'prepared playback keeps the selected voice and cadence');
    assert.equal(preparedTrace.starts.length,1,'prepared chapter is a single uninterrupted audio source');
    await modal.getByRole('button',{name:'Stop reading',exact:true}).click();
    await playback.selectOption('quick');

    await modal.getByRole('button',{name:'Presets',exact:true}).click();
    await modal.getByRole('button',{name:'Save current preset',exact:true}).click();
    await modal.getByRole('textbox',{name:'Profile name',exact:true}).fill('Desk proof');
    await modal.getByRole('button',{name:'Save profile',exact:true}).click();
    await modal.getByRole('button',{name:'Apply Late-night reading',exact:true}).click();
    assert.deepEqual((await look()).slice(0,2),['dark','22px'],'built-in profile changes the rendered text');
    await modal.getByRole('button',{name:'Apply Desk proof',exact:true}).click();
    assert.deepEqual((await look()).slice(0,2),['paper','19px'],'saved profile restores its stored appearance');
    await modal.getByRole('button',{name:'Close settings',exact:true}).click();
    const wordmark=reading.getByRole('button',{name:'All media',exact:true});
    assert.ok(await wordmark.evaluate(node=>node.getBoundingClientRect().height>=44),'compact wordmark keeps a full click target');
    assert.equal(await reading.getByRole('button',{name:'Back to downloads',exact:true}).count(),1);
    // Leave before the queued scroll event can save, then open the exact same
    // offline edition again. The wordmark must synchronously capture the view.
    await wordmark.evaluate(node=>{
      node.closest('.tsugi-reader-desk').querySelector('[data-paragraph="12"]').scrollIntoView({block:'start',behavior:'instant'});
      node.click();
    });
    const home=page.locator('[data-page="desktop-landing"]');
    await home.waitFor();
    let saved=await page.evaluate(async()=>{
      const db=await new Promise((resolve,reject)=>{
        const request=indexedDB.open('tsugi-lnreader-offline-v1');
        request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
      });
      try {
        return await new Promise((resolve,reject)=>{
          const rows=db.transaction('chapters').objectStore('chapters').getAll();
          rows.onsuccess=()=>resolve(rows.result.find(row=>row.chapter.name==='The window')?.paragraph);
          rows.onerror=()=>reject(rows.error);
        });
      } finally {db.close();}
    });
    assert.ok(Math.abs(saved-12)<=1,'Home saves the last visible paragraph, not a stale queued position: '+saved);
    await visit();
    await open('The window');
    await page.waitForFunction(()=>document.querySelector('.novel-desk-scroll')?.scrollTop>80);
    console.log('PASS: Light Novel Desk geometry, chapter seek, position marks, scoped typography, local-only voice controls, saved profiles, and wordmark exit with offline resume.');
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
