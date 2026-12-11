import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { epubFixture } from './ebook-fixtures.mjs';

const PARAGRAPH = 'The floor creaked softly as Mira stepped into the room. Beyond the door, someone was already waiting.';

export async function verifyPocketReaderBrowser({browser,origin,installDesktopFixture,screenshotDir,format='epub',rate=1,extra=true}) {
  const page=await browser.newPage({viewport:{width:1440,height:950},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(25_000);
  const localBookOrigin=origin.replace('127.0.0.1','localhost');
  const pack=process.env.TSUGI_TEST_POCKET_CLI;
  const liveChildren=new Map();
  const msgs=[];
  let installed=false, extended=false, renders=0;
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  try {
    await page.exposeBinding('__testPocketCall', async (_, msg)=>{
      msgs.push({id:msg.request,kind:msg.action.kind,voice:msg.action.voice});
      const {action,request}=msg;
      if(action.kind==='status')return {supported:true,installed,extra:extended};
      if(action.kind==='install'){installed=true;return {installed};}
      if(action.kind==='install-extra'){assert.ok(installed);extended=true;return {extra:true};}
      if(action.kind==='remove'){installed=false;extended=false;return {installed};}
      if(action.kind==='cancel'){
        liveChildren.get(action.target)?.kill();
        return {accepted:true};
      }
      assert.equal(action.kind,'render');
      assert.ok(installed && (['eve','michael'].includes(action.voice) || extended && ['jane','mary','george','anna','charles','paul'].includes(action.voice)));
      assert.ok(action.text.length<=320);
      renders++;
      if(!pack){
        // Vary by paragraph so the analysis can verify real buffer boundaries.
        await new Promise(resolve=>setTimeout(resolve,renders===2?1100:45));
        const count=24000*4;
        const pcm=Buffer.alloc(count*2);
        for(let i=0;i<count;i++)pcm.writeInt16LE(Math.round(1800*Math.sin(i/15)),i*2);
        return {pcm:pcm.toString('base64')};
      }
      return await new Promise((resolve,reject)=>{
        const child=spawn(join(pack,process.platform==='win32'?'pocket-tts.exe':'pocket-tts'),
          ['generate','--quiet','--text','-','--output-path','-','--config','config.yaml','--voice',action.voice+'.safetensors'],
          {cwd:pack,env:{...process.env,RAYON_NUM_THREADS:'2',HF_HUB_OFFLINE:'1',HTTPS_PROXY:'http://127.0.0.1:1'},stdio:['pipe','pipe','ignore']});
        liveChildren.set(request,child);
        const chunks=[];
        const timer=setTimeout(()=>child.kill(),16000);
        child.stdin.on('error',()=>{});
        child.on('error',reject);
        child.stdout.on('data',data=>chunks.push(data));
        child.on('close',status=>{
          clearTimeout(timer);
          liveChildren.delete(request);
          if(status!==0)return reject(Error('cancelled'));
          const wav=Buffer.concat(chunks);
          if(wav.length<=44||wav.toString('ascii',36,40)!=='data')return reject(Error('bad-audio'));
          resolve({pcm:wav.subarray(44).toString('base64')});
        });
        child.stdin.end(action.text);
      });
    });
    await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${function(){
      if(window.top!==window)return;
      localStorage.setItem('tsugi-startup-area-v1','"read"');
      localStorage.setItem('tsugi-onboarding-complete-v1','true');
      window.__readerFixture.installed=true;
      const native=window.aiostreamsApp;
      const observers=new Set();
      window.aiostreamsApp={...native,readerPocket:true,novelSources:true,
        subscribe(fn){
          const stop=native.subscribe(fn);observers.add(fn);
          return ()=>{observers.delete(fn);stop();};
        },
        send(msg){
          if(msg.type!=='reader-pocket-request')return native.send(msg);
          const reply=(data,error)=>{for(const observer of observers)observer({type:'reader-pocket-result',request:msg.request,data,error});};
          window.__testPocketCall(msg).then(data=>reply(data,null),()=>reply(null,'cancelled'));
        }
      };
      window.__pocketAudio={starts:[],system:0,closes:0};
      const close=AudioContext.prototype.close;
      AudioContext.prototype.close=function(){window.__pocketAudio.closes++;return close.call(this);};
      Object.defineProperty(speechSynthesis,'speak',{value:()=>{window.__pocketAudio.system++;}});
      const actual=AudioContext.prototype.createBufferSource;
      AudioContext.prototype.createBufferSource=function(){
        const source=actual.call(this),start=source.start.bind(source);
        source.start=(when,...rest)=>{
          if(source.buffer?.sampleRate===24000)window.__pocketAudio.starts.push({when,now:this.currentTime,duration:source.buffer.duration});
          return start(when,...rest);
        };
        return source;
      };
    }.toString()})();`});
    await page.route('**/*',route=>{
      const target=new URL(route.request().url());
      return target.origin===origin||target.origin===localBookOrigin&&target.pathname.startsWith('/tsugi-books/')?route.continue():route.abort();
    });
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    const read=page.locator('[data-page="read"]');
    const books=page.locator('[data-page="books"]');
    let reader, back;
    if(format==='epub'){
      await read.getByRole('button',{name:'Books',exact:true}).click();
      await books.getByLabel('Choose ebook files').setInputFiles({
        name:'Pocket narration.epub',mimeType:'application/epub+zip',buffer:epubFixture({title:'Pocket narration',speechBlocks:6}),
      });
      await books.locator('.tsugi-manga-card').filter({hasText:'Pocket narration'}).click();
      await books.getByRole('button',{name:/^(Read book|Resume reading)$/}).click();
      reader=books.locator('[data-ui="tsugi-book-reader"]');
      back=reader.getByRole('complementary',{name:'Book navigation'}).getByRole('button',{name:'Chapter two',exact:true});
    } else {
      await page.evaluate(async paragraph=>{
        const blocks=Array.from({length:6},(_,i)=>'Paragraph '+(i+1)+'. '+paragraph);
        const source={sourceKey:'pocket-proof',sourceOrigin:'https://fiction.example.org',digest:'b'.repeat(64),name:'Fixture Fiction'};
        const db=await new Promise((resolve,reject)=>{
          const request=indexedDB.open('tsugi-lnreader-offline-v1');
          request.onupgradeneeded=()=>{request.result.createObjectStore('chapters',{keyPath:'id'});request.result.createObjectStore('text');};
          request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
        });
        const novel={name:'Pocket narration',path:'/novel/proof'};
        const chapter={name:'The window',path:'/chapter/first'};
        const id=JSON.stringify([source.sourceKey,source.digest,source.sourceOrigin+novel.path,source.sourceOrigin+chapter.path]);
        const row={id,source,novel,chapter,bytes:new TextEncoder().encode(JSON.stringify(blocks)).length,savedAt:2,paragraph:0};
        await new Promise((resolve,reject)=>{
          const tr=db.transaction(['chapters','text'],'readwrite');
          tr.objectStore('chapters').put(row);
          tr.objectStore('text').put(blocks,id);
          tr.oncomplete=resolve;tr.onabort=reject;
        });
        db.close();
      },PARAGRAPH);
      await read.getByRole('button',{name:'Light Novels',exact:true}).click();
      const shelf=books.locator('[data-ui="tsugi-light-novels"]');
      await shelf.getByRole('navigation',{name:'Light Novels views'}).getByRole('button',{name:'Downloads',exact:true}).click();
      await shelf.getByRole('button',{name:'Read offline',exact:true}).click();
      reader=shelf.locator('[data-ui="reader-desk"]');
      back=reader.getByRole('button',{name:'Back to downloads',exact:true});
    }
    const prefs=reader.getByRole('complementary',{name:'Reader settings'});
    await prefs.getByRole('button',{name:'Audio',exact:true}).click();
    assert.equal(msgs.filter(row=>row.kind==='install').length,0,'opening Audio never downloads');
    await prefs.getByRole('button',{name:'Download Pocket voices',exact:true}).click();
    const voices=prefs.getByRole('combobox',{name:'Voice',exact:true});
    assert.deepEqual(await voices.locator('option').allTextContents(),['Eve','Michael']);
    if(extra){
      await prefs.getByRole('button',{name:'Download 6 more voices',exact:true}).click();
      await voices.locator('option[value="pocket:paul"]').waitFor({state:'attached'});
      assert.equal(msgs.filter(row=>row.kind==='install').length,1,'extra voices do not re-install Pocket');
      assert.deepEqual(await voices.locator('option').allTextContents(),['Eve','Jane','Mary','Michael','George','Anna','Charles','Paul']);
    }
    const selected=extra?(rate===2?'pocket:paul':'pocket:jane'):(rate===2?'pocket:michael':'pocket:eve');
    await voices.selectOption(selected);
    await prefs.getByRole('slider',{name:'Reading speed',exact:true}).fill(String(rate));
    if(screenshotDir){
      await mkdir(screenshotDir,{recursive:true});
      await page.screenshot({path:join(screenshotDir,`pocket-${format}-${rate}x-1440.png`)});
      await page.setViewportSize({width:390,height:900});
      const settings=reader.getByRole('button',{name:format==='epub'?'Reading settings':'Reading settings for this chapter',exact:true});
      if(await settings.getAttribute('aria-expanded')!=='true')await settings.click();
      await prefs.getByRole('button',{name:'Audio',exact:true}).click();
      await page.screenshot({path:join(screenshotDir,`pocket-${format}-${rate}x-390.png`)});
      assert.ok(await prefs.evaluate(node=>node.scrollWidth<=node.clientWidth+1),'Audio settings fit without horizontal overflow');
      await page.setViewportSize({width:1440,height:950});
      if(await settings.getAttribute('aria-expanded')!=='true')await settings.click();
      await prefs.getByRole('button',{name:'Audio',exact:true}).click();
    }
    const play=prefs.getByRole('button',{name:'Read aloud',exact:true});
    await play.click();
    await page.waitForFunction(()=>window.__pocketAudio.starts.length>=6,undefined,{timeout:85000});
    const stop=prefs.getByRole('button',{name:'Stop reading',exact:true});
    await stop.waitFor({state:'hidden',timeout:85000});
    const observed=await page.evaluate(()=>window.__pocketAudio);
    for(let i=1;i<observed.starts.length;i++){
      const before=observed.starts[i-1],on=observed.starts[i];
      assert.ok(on.when-(before.when+before.duration)<=.145,'no unscheduled dead air at paragraph joins');
      assert.ok(on.when>=on.now-.005,'no late or retroactive schedule');
    }
    assert.equal(observed.system,0,'no system speech fallback');
    assert.equal(observed.starts.length,renders,'every rendered part played');
    assert.ok(msgs.filter(row=>row.kind==='render').every(row=>row.voice===selected.slice(7)),'native calls retain the exact voice');
    assert.ok(renders>=6,'full chapter fetched, not a short preview');
    assert.equal(await prefs.getByText(/^Pocket could not keep up/).count(),0,'no underflow error');
    if(format==='epub'&&!await back.isVisible())await reader.getByRole('button',{name:'Contents',exact:true}).click();
    const closed=await page.evaluate(()=>window.__pocketAudio.closes);
    await play.click();
    await page.waitForFunction(n=>window.__pocketAudio.starts.length>n,observed.starts.length,{timeout:30000});
    // A real navigation must stop. No stale render/audio should survive the
    // old chapter, even when the tone engine already returned queued output.
    await back.click();
    await page.waitForFunction(count=>window.__pocketAudio.closes>count,closed);
    if(format==='epub')await reader.locator('[data-ui=book-chapter]').getByText('Chapter two',{exact:true}).waitFor();
    const after=await page.evaluate(()=>window.__pocketAudio.starts.length);
    await page.waitForTimeout(600);
    assert.equal(await page.evaluate(()=>window.__pocketAudio.starts.length),after);
    assert.deepEqual(errors,[]);
    console.log(`PASS: ${format} Pocket full chapter at ${rate}×; retained voice, no schedule gaps, navigation cancelled.`);
  } catch (error) {
    console.error('Pocket fixture state', await page.evaluate(()=>({
      text:document.body.innerText.slice(-6500),pocket:window.aiostreamsApp?.readerPocket,
      active:document.activeElement?.outerHTML?.slice(0,200),
    })).catch(()=>null), {msgs,errors});
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,`failed-pocket-${format}-${rate}x.png`)}).catch(()=>{});
    throw error;
  } finally {for(const child of liveChildren.values())child.kill();await page.close();}
}
