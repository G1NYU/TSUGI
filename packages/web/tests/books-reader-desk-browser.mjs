import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { epubFixture,pdfFixture } from './ebook-fixtures.mjs';

export async function verifyBooksReaderDeskBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  const page=await browser.newPage({viewport:{width:1440,height:950},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(18000);
  const frameOrigin=origin.replace('127.0.0.1','localhost');
  const errors=[];
  // Optional release acceptance: serve the ten pinned Kokoro files at this
  // same-origin fixture path, with no external network allowed in this test.
  const testKokoro = process.env.TSUGI_TEST_KOKORO === '1';
  page.on('pageerror',error=>errors.push(error.message));
  try {
    await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${(function(){
      if(window.top!==window)return;
      localStorage.setItem('tsugi-onboarding-complete-v1','true');
      localStorage.setItem('tsugi-startup-area-v1','"read"');
      window.__readerFixture.installed=true;
      window.__systemSpeechCalls=0;
      Object.defineProperty(speechSynthesis,'speak',{value:()=>{window.__systemSpeechCalls++;}});
    }).toString()})();`});
    if (testKokoro) await page.addInitScript(() => {
      if (window.top !== window) return;
      const canonicalFetch = window.fetch.bind(window);
      const root = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/73d73390d733dc015140aae0ccd665e54088a30d/';
      window.__kokoroDownloads = [];
      window.fetch = (input, options) => {
        if (typeof input === 'string' && input.startsWith(root)) {
          const path = input.slice(root.length);
          window.__kokoroDownloads.push(path);
          return canonicalFetch('/__kokoro_fixture/' + path, options);
        }
        return canonicalFetch(input, options);
      };
      window.__kokoroWorkers = { opened: 0, closed: 0 };
      const ActualWorker = window.Worker;
      window.Worker = function(url, options) {
        const worker = new ActualWorker(url, options);
        if(new URL(url, location.href).pathname==='/tsugi-kokoro/worker.mjs'){
          window.__kokoroWorkers.opened++;
          const terminate=worker.terminate.bind(worker);
          worker.terminate=()=>{window.__kokoroWorkers.closed++;terminate();};
        }
        return worker;
      };
      window.__kokoroBuffers = [];
      const makeBuffer = AudioContext.prototype.createBuffer;
      AudioContext.prototype.createBuffer = function (...args) {
        window.__kokoroBuffers.push(args);
        return makeBuffer.apply(this, args);
      };
      window.__kokoroStarts = [];
      const makeSource = AudioContext.prototype.createBufferSource;
      AudioContext.prototype.createBufferSource = function () {
        const node = makeSource.call(this);
        const start = node.start.bind(node);
        node.start = (...args) => {
          if (node.buffer?.sampleRate === 24000) window.__kokoroStarts.push(node.buffer.duration);
          return start(...args);
        };
        return node;
      };
    });
    await page.route('**/*',route=>{
      const target=new URL(route.request().url());
      return target.origin===origin||target.origin===frameOrigin&&target.pathname.startsWith('/tsugi-books/')?route.continue():route.abort();
    });
    const land=async()=>{
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      await page.locator('[data-page="read"]').getByRole('button',{name:'Books',exact:true}).click();
    };
    await land();
    const books=page.locator('[data-page="books"]'), reader=books.locator('[data-ui="tsugi-book-reader"]');
    const desk=reader.locator('[data-ui="reader-desk"]'), nav=desk.getByRole('complementary',{name:'Book navigation'}), prefs=desk.getByRole('complementary',{name:'Reader settings'});
    const openBook=async title=>{
      await books.locator('.tsugi-manga-card').filter({hasText:title}).click();
      await books.getByRole('button',{name:/^(Read book|Resume reading)$/}).click();
    };
    await books.getByLabel('Choose ebook files').setInputFiles([
      {name:'Reader desk EPUB.epub',mimeType:'application/epub+zip',buffer:epubFixture({long:true})},
      {name:'Reader desk PDF.pdf',mimeType:'application/pdf',buffer:pdfFixture()},
      ...(testKokoro?[{name:'Reader speech proof.epub',mimeType:'application/epub+zip',buffer:epubFixture({title:'Reader speech proof'})}]:[]),
    ]);
    await openBook('Reader desk EPUB');
    const engine=()=>page.frames().find(frame=>frame.url().startsWith(frameOrigin+'/tsugi-books/index.html'));
    const chapterTwo=()=>reader.locator('[data-ui=book-chapter]').getByText('Chapter two',{exact:true}).waitFor();
    await nav.getByRole('button',{name:'Chapter one',exact:true}).waitFor();
    assert.equal(await desk.getAttribute('data-nav'),'true');
    assert.equal(await desk.getAttribute('data-settings'),'true');
    assert.ok(await desk.evaluate(node=>{const box=node.getBoundingClientRect();return box.left<3&&box.right>innerWidth-3&&box.bottom>innerHeight-3;}),'the desk fills the app window');
    await desk.locator('.rd-brand [data-ui="tsugi-brand"] .tsugi-brand-wordmark').waitFor();
    assert.equal(await desk.locator('.rd-mark').count(),0,'the prototype square is replaced by the shared wordmark');
    assert.ok(await reader.locator('iframe').evaluate(element=>element.contentDocument===null),'the ebook engine remains on a separate origin');
    const setAppTheme=(theme,accent='mint')=>page.evaluate(({theme,accent})=>{
      localStorage.setItem('aiokai-desktop-player-theme-v1',JSON.stringify(theme));
      localStorage.setItem('tsugi-global-accent-v1',JSON.stringify(accent));
      window.dispatchEvent(new CustomEvent('tsugi-theme-change',{detail:theme}));
    },{theme,accent});
    const ebookColors=(background,foreground)=>engine().waitForFunction(({background,foreground})=>{
      const view=document.querySelector('foliate-view');
      const doc=view?.renderer.getContents().find(entry=>entry.index===view.lastLocation?.section?.current)?.doc;
      const html=doc?.documentElement;
      return html&&getComputedStyle(document.querySelector('#stage')).backgroundColor===background&&
        doc.defaultView.getComputedStyle(html).backgroundColor===background&&doc.defaultView.getComputedStyle(html).color===foreground;
    },{background,foreground});
    await setAppTheme('mocha');
    await ebookColors('rgb(17, 17, 27)','rgb(205, 214, 244)');
    assert.equal(await prefs.evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(24, 24, 37)');
    assert.equal(await prefs.getByRole('button',{name:'Follow app',exact:true}).evaluate(node=>getComputedStyle(node).borderTopColor),'rgb(124, 222, 181)');
    const beforeTheme=await engine().evaluate(()=>document.querySelector('foliate-view').lastLocation.cfi);
    await prefs.getByRole('button',{name:'Warm dark',exact:true}).click();
    await ebookColors('rgb(38, 27, 23)','rgb(242, 231, 219)');
    await setAppTheme('deep-tide');
    await ebookColors('rgb(38, 27, 23)','rgb(242, 231, 219)');
    assert.equal(await prefs.evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(24, 43, 44)');
    await prefs.getByRole('button',{name:'Follow app',exact:true}).click();
    await ebookColors('rgb(16, 32, 33)','rgb(231, 241, 236)');
    assert.equal(await engine().evaluate(()=>document.querySelector('foliate-view').lastLocation.cfi),beforeTheme,'a palette change retains exact position');
    await reader.locator('iframe').evaluate((element,url)=>{
      element.contentWindow.postMessage({channel:'tsugi-ebook',type:'app-colors',appBackground:'red;} body{background:url(https://injected.invalid)',appForeground:'#000000'},url);
      element.contentWindow.postMessage({channel:'tsugi-ebook',type:'app-colors',appBackground:'rgb(999, 0, 0)',appForeground:'#000000'},url);
    },frameOrigin);
    await engine().evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await ebookColors('rgb(16, 32, 33)','rgb(231, 241, 236)');
    const sendChapterKey=(key)=>engine().evaluate(key=>{
      const view=document.querySelector('foliate-view');
      const doc=view.renderer.getContents().find(({index})=>index===view.lastLocation.section.current).doc;
      doc.body.dispatchEvent(new doc.defaultView.KeyboardEvent('keydown',{key,shiftKey:true,bubbles:true,cancelable:true}));
    },key);
    await sendChapterKey('J');
    await chapterTwo();
    await sendChapterKey('K');
    await engine().waitForFunction(()=>document.querySelector('foliate-view').lastLocation.section.current===0);
    const checkType=async()=>await engine().waitForFunction(()=>{
      const view=document.querySelector('foliate-view');
      const doc=view?.renderer.getContents().find(({index})=>index===view.lastLocation.section.current)?.doc;
      const paragraphs=doc?.querySelectorAll('p');
      if(!paragraphs||paragraphs.length<3)return false;
      const css=doc.defaultView.getComputedStyle(paragraphs[1]);
      const first=doc.defaultView.getComputedStyle(paragraphs[0],'::first-letter');
      return css.fontWeight==='500'&&css.letterSpacing==='1.1px'&&parseFloat(css.textIndent)>18&&parseFloat(first.fontSize)>42;
    });
    await prefs.getByRole('combobox',{name:'Font weight',exact:true}).selectOption('500');
    await prefs.getByRole('slider',{name:'Letter spacing',exact:true}).fill('1.1');
    await prefs.getByRole('checkbox',{name:'Indent paragraphs',exact:true}).check();
    await prefs.getByRole('checkbox',{name:'Chapter drop cap',exact:true}).check();
    await checkType();
    await prefs.getByRole('button',{name:'Reset reader settings',exact:true}).click();
    if(screenshotDir){await mkdir(screenshotDir,{recursive:true});await page.screenshot({path:join(screenshotDir,'reader-desk-books-1440.png'),animations:'disabled'});}
    await desk.getByRole('button',{name:'Search this book',exact:true}).click();
    await nav.getByRole('searchbox',{name:'Search book text'}).fill('Paragraph 18');
    await nav.getByRole('button',{name:'Search passages'}).click();
    await nav.locator('.rd-chapter-row').filter({hasText:/Chapter two/}).filter({has:page.locator('mark').getByText('Paragraph 18',{exact:true})}).first().click();
    await chapterTwo();
    const locate=()=>engine().evaluate(()=>document.querySelector('foliate-view').lastLocation.cfi);
    const anchor=await locate();
    await desk.getByRole('button',{name:'Bookmark current position'}).click();
    await nav.getByRole('button',{name:'Marks',exact:true}).click();
    await nav.getByRole('button',{name:/Chapter two/}).waitFor();
    const scrub=reader.getByRole('slider',{name:'Jump to book progress'});
    await scrub.fill('0');
    await engine().waitForFunction(()=>document.querySelector('foliate-view').lastLocation.section.current===0);
    await nav.getByRole('button',{name:/Chapter two/}).click();
    await chapterTwo();
    assert.equal(await locate(),anchor,'bookmark jumps back to the exact saved CFI');

    await prefs.getByRole('button',{name:'Presets',exact:true}).click();
    await prefs.getByRole('button',{name:'Apply Paper study'}).click();
    await prefs.getByRole('button',{name:'Save current preset'}).click();
    await prefs.getByRole('textbox',{name:'Profile name'}).fill('Custom study');
    await prefs.getByRole('button',{name:'Save profile'}).click();
    await prefs.getByRole('button',{name:'Apply Custom study'}).waitFor();
    await prefs.getByRole('button',{name:'Audio',exact:true}).click();
    const downloadVoices = prefs.getByRole('button', { name: 'Download natural voices' });
    await downloadVoices.waitFor();
    assert.equal(await prefs.getByRole('combobox', {name:'Voice',exact:true}).count(),0,'no system voice picker before installing Kokoro');
    if (testKokoro) {
      assert.deepEqual(await page.evaluate(()=>window.__kokoroDownloads),[],'opening Audio never downloads voices');
      await downloadVoices.click();
      await prefs.getByText('8 voices installed. Choose one in the Voice menu.').waitFor({timeout:60_000});
      assert.equal((await page.evaluate(()=>window.__kokoroDownloads)).length,10,'download exactly one model, tokenizer and eight voices');
      const picker=prefs.getByRole('combobox',{name:'Voice',exact:true});
      assert.equal(await picker.locator('optgroup[label="US English"] option').count(),6);
      assert.equal(await picker.locator('optgroup[label="UK English"] option').count(),2);
      assert.equal(await picker.inputValue(),'kokoro:af_heart','Heart is the default when the pack is installed');
      await prefs.getByRole('button',{name:'This book',exact:true}).click();
      await picker.selectOption('kokoro:am_michael');
      assert.equal(await prefs.getByRole('slider',{name:'Voice pitch'}).count(),0,'pitch is not offered for Kokoro');
      const beforeNatural=await locate();
      await prefs.getByRole('button',{name:'Preview voice',exact:true}).click();
      await page.waitForFunction(()=>window.__kokoroBuffers.length>0,undefined,{timeout:60_000});
      const [channels, samples, rate]=await page.evaluate(()=>window.__kokoroBuffers[0]);
      assert.equal(channels,1);
      assert.ok(samples>24_000);
      assert.equal(rate,24_000);
      assert.equal(await locate(),beforeNatural,'Kokoro preview never changes reading position');
      const stopPreview=prefs.getByRole('button',{name:'Stop preview',exact:true});
      if(await stopPreview.isVisible())await stopPreview.click();
      await prefs.getByRole('button',{name:'Read aloud',exact:true}).click();
      await page.waitForFunction(()=>window.__kokoroWorkers.opened===2);
      await prefs.getByRole('button',{name:'Stop reading',exact:true}).waitFor();
      await nav.getByRole('button',{name:'Chapters',exact:true}).click();
      await nav.getByRole('button',{name:'Chapter one',exact:true}).click();
      await reader.locator('[data-ui=book-chapter]').getByText('Chapter one',{exact:true}).waitFor();
      await page.waitForFunction(()=>window.__kokoroWorkers.closed===2);
      assert.equal(await prefs.getByRole('button',{name:'Stop reading',exact:true}).count(),0,'switching the EPUB chapter cancels narration');

      // The shared layout fixture has 80 paragraphs per chapter. Use an
      // independent, small real book for full PCM preparation, not a cut-off.
      await reader.getByRole('button',{name:'Back to books',exact:true}).click();
      await openBook('Reader speech proof');
      const readerSettings=reader.getByRole('button',{name:'Reading settings',exact:true});
      if(await readerSettings.getAttribute('aria-expanded')!=='true')await readerSettings.click();
      await prefs.getByRole('button',{name:'Audio',exact:true}).click();
      const playback=prefs.getByRole('combobox',{name:'Playback',exact:true});
      await playback.selectOption('prepared');
      await page.evaluate(()=>{window.__kokoroStarts=[];window.__kokoroBuffers=[];});
      await prefs.getByRole('button',{name:'Read aloud',exact:true}).click();
      await prefs.getByRole('progressbar',{name:'Narration preparation',exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>window.__kokoroStarts.length),0,'EPUB preparation starts no early audio');
      await page.waitForFunction(()=>window.__kokoroStarts.length===1,undefined,{timeout:120_000});
      const prepared=await page.evaluate(()=>({buffers:window.__kokoroBuffers,starts:window.__kokoroStarts}));
      assert.equal(prepared.buffers.length,1,'real pinned Kokoro produced one complete chapter buffer');
      assert.ok(prepared.starts[0]>1 && prepared.starts[0]<30,'the prepared audio is the current small EPUB section');
      const stopReady=prefs.getByRole('button',{name:'Stop reading',exact:true});
      if(await stopReady.isVisible())await stopReady.click();
      await playback.selectOption('quick');
      await reader.getByRole('button',{name:'Back to books',exact:true}).click();
      await openBook('Tsugi Original EPUB');
      if(await readerSettings.getAttribute('aria-expanded')!=='true')await readerSettings.click();
      await prefs.getByRole('button',{name:'Audio',exact:true}).click();
      // Restore the exact annotated position the unrelated layout checks use.
      await nav.getByRole('button',{name:'Marks',exact:true}).click();
      await nav.getByRole('button',{name:/Chapter two/}).click();
      await chapterTwo();
      await prefs.getByRole('button',{name:'Remove voice pack'}).click();
      await downloadVoices.waitFor();
      assert.equal(await prefs.getByRole('button',{name:'Read aloud',exact:true}).count(),0);
      assert.equal(await page.evaluate(()=>window.__systemSpeechCalls),0,'never falls back to system speech');
      console.log('PASS: pinned Kokoro EPUB preview, chapter-switch cancellation, uninterrupted prepared playback, and offline pack removal.');
    }
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'reader-desk-books-audio-1440.png'),animations:'disabled'});

    await prefs.getByRole('button',{name:'Layout',exact:true}).click();
    const layout=prefs.getByRole('combobox',{name:'Page layout',exact:true});
    await layout.selectOption('spread');
    await engine().waitForFunction(()=>document.querySelector('foliate-view').renderer.getAttribute('max-column-count')==='2');
    await page.setViewportSize({width:820,height:930});
    await engine().waitForFunction(()=>document.querySelector('foliate-view').renderer.getAttribute('max-column-count')==='2');
    await page.setViewportSize({width:390,height:570});
    await engine().waitForFunction(()=>document.querySelector('foliate-view').renderer.getAttribute('max-column-count')==='1');
    assert.equal(await layout.inputValue(),'spread','a narrow canvas suspends rather than clears the saved spread');
    await page.setViewportSize({width:1440,height:950});
    await engine().waitForFunction(()=>document.querySelector('foliate-view').renderer.getAttribute('max-column-count')==='2');
    await layout.selectOption('scrolled');
    await engine().waitForFunction(()=>{const v=document.querySelector('foliate-view');return v?.renderer.scrolled&&v.renderer.viewSize-v.renderer.end>50;});
    await prefs.getByRole('button',{name:'Controls',exact:true}).click();
    await prefs.getByRole('slider',{name:'Auto-scroll speed',exact:true}).fill('100');
    const beforeScroll=await engine().evaluate(()=>document.querySelector('foliate-view').renderer.containerPosition);
    const startAuto=prefs.getByRole('button',{name:'Start auto-scroll',exact:true});
    const pauseAuto=prefs.getByRole('button',{name:'Pause auto-scroll',exact:true});
    await startAuto.click();
    await pauseAuto.waitFor();
    await engine().waitForFunction(before=>document.querySelector('foliate-view').renderer.containerPosition>before+16,beforeScroll);
    await engine().evaluate(()=>document.dispatchEvent(new WheelEvent('wheel',{deltaY:5,bubbles:true})));
    await startAuto.waitFor();
    await scrub.fill('0');
    await engine().waitForFunction(()=>document.querySelector('foliate-view').lastLocation.section.current===0);
    await engine().evaluate(()=>{
      const view=document.querySelector('foliate-view'),renderer=view.renderer;
      renderer.containerPosition+=renderer.viewSize-renderer.end-70;
    });
    await startAuto.click();
    await pauseAuto.waitFor();
    await startAuto.waitFor();
    assert.equal(await engine().evaluate(()=>document.querySelector('foliate-view').lastLocation.section.current),0,'hands-free scrolling never crosses a chapter boundary');
    const contents=desk.getByRole('button',{name:'Contents',exact:true});
    if(await contents.getAttribute('aria-expanded')!=='true')await contents.click();
    await nav.getByRole('button',{name:'Marks',exact:true}).click();
    await nav.getByRole('button',{name:/Chapter two/}).click();
    await chapterTwo();

    await reader.locator('.rd-topbar').getByRole('button',{name:'Focus mode',exact:true}).click();
    assert.equal(await desk.getAttribute('data-focus'),'true');
    assert.equal(await nav.count(),0,'focus keeps reader panes out of the accessibility tree');
    await reader.locator('.rd-topbar').getByRole('button',{name:'Exit focus mode',exact:true}).click();
    assert.equal(await desk.getAttribute('data-focus'),'false');
    await reader.getByRole('button',{name:'Back to books',exact:true}).click();
    await land();
    await openBook('Tsugi Original EPUB');
    await chapterTwo();
    await nav.getByRole('button',{name:'Marks',exact:true}).click();
    await nav.getByRole('button',{name:/Chapter two/}).waitFor();
    await page.setViewportSize({width:390,height:570});
    await prefs.getByRole('button',{name:'Presets',exact:true}).click();
    await prefs.getByRole('button',{name:'Apply Custom study'}).waitFor();
    assert.ok(await desk.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.scrollHeight<=el.clientHeight+1),'compact desk fits');
    const settingsToggle=reader.getByRole('button',{name:'Reading settings',exact:true});
    assert.ok(await settingsToggle.evaluate(el=>{const r=el.getBoundingClientRect();return r.width>=44&&r.height>=44;}),'compact toolbar action has a full touch target');
    const motion=await settingsToggle.evaluate(el=>getComputedStyle(el).transitionDuration);
    assert.ok(motion.split(',').every(value=>parseFloat(value)===0),'reduced motion disables transitions');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'reader-desk-books-390.png'),animations:'disabled'});
    await reader.getByRole('button',{name:'Back to books',exact:true}).click();
    await openBook('Reader desk PDF');
    await reader.frameLocator('iframe').locator('canvas').waitFor();
    await reader.getByLabel('Reading canvas',{exact:true}).getByText('Page 1 of 2',{exact:true}).waitFor();
    const pdfPixels=()=>engine().evaluate(async()=>{
      const stage=document.querySelector('#stage'),canvas=stage.querySelector('canvas');
      const {width,height}=canvas;
      const bytes=canvas.getContext('2d').getImageData(0,0,width,height).data;
      const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))];
      return {page:stage.dataset.page,width,height,digest,paper:getComputedStyle(canvas).backgroundColor};
    });
    const beforePdfTheme=await pdfPixels();
    await setAppTheme('aio-dark');
    await engine().waitForFunction(()=>getComputedStyle(document.querySelector('#stage')).backgroundColor==='rgb(9, 13, 16)');
    assert.deepEqual(await pdfPixels(),beforePdfTheme,'theme changes only the PDF surround, not the page, its dimensions, or rendered pixels');
    assert.equal(await reader.getByRole('button',{name:'Search this book',exact:true}).count(),0);
    assert.equal(await reader.getByRole('button',{name:'Notes',exact:true}).count(),0);
    assert.equal(await reader.getByRole('button',{name:'Read aloud',exact:true}).count(),0);
    await reader.getByRole('button',{name:'Reading settings',exact:true}).click();
    await prefs.getByRole('button',{name:'Layout',exact:true}).waitFor();
    await page.waitForFunction(()=>document.querySelector('.rd-inspector')?.contains(document.activeElement));
    assert.equal(await desk.locator('.rd-reading-area').evaluate(el=>el.inert),true);
    await prefs.getByRole('combobox',{name:'Page fit',exact:true}).selectOption('page');
    await page.keyboard.press('Escape');
    assert.ok(await settingsToggle.evaluate(el=>el===document.activeElement),'closing a compact drawer restores toolbar focus');
    await scrub.fill('1000');
    await reader.locator('[data-ui=book-progress]').getByText('100%',{exact:true}).waitFor();
    assert.deepEqual(errors,[]);
    console.log('PASS: Reader Desk EPUB/PDF layout, real search, CFI bookmarks, seek, profiles, optional natural narration, spread and bounded auto-scroll.');
  }finally{await page.close();}
}
