import assert from 'node:assert/strict';
import { join } from 'node:path';

export async function verifyEclipseContinuousBrowser({ browser, origin, installDesktopFixture, screenshotDir }) {
  const sources = ['A', 'B'].map((letter, i) => ({
    id: '958ac1a0-f2ab-4e8d-a3a1-a51eefa1000' + (i + 1), kind: 'eclipse',
    url: 'https://continuous-' + letter.toLowerCase() + '.test/manifest.json',
    manifest: { id: 'fixture.' + letter, name: 'Continuous ' + letter, version: '1', resources: ['search', 'stream'] },
  }));
  const connected = [sources[0], { id:'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9',kind:'youtube-music',url:'https://music.youtube.com/' }, sources[1]];
  const seed = { id: 'seed-a', title: 'CORS audio fixture', artist: 'Tsugi', duration: 120 };
  const related = { id: 'related-a', title: 'New radio fixture', artist: 'Another artist', duration: 120, isrc: 'GBABC2100002' };
  const alt = { ...related, id: 'related-b' };
  const encore = { id: 'encore-b', title: 'Encore radio fixture', artist: 'Another artist', duration: 12 };
  const wav = Buffer.alloc(44 + 16000 * 12);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
  for (const width of [2048, 480]) {
    const page = await browser.newPage({ viewport: { width, height: width===2048?1124:820 }, locale: 'en-GB', reducedMotion:'reduce' });
    page.setDefaultTimeout(25_000);
    const errors = [], streams = [], searches = [];
    try {
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript({ content: `(${installDesktopFixture.toString()})();window.__readerFixture.eclipseRadioFixture=true;localStorage.setItem('tsugi-startup-area-v1','"music"');localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('tsugi.landscape.local-only','true');localStorage.setItem('aiostreams-desktop-music-remember-v1','true');localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify(${JSON.stringify(connected)}));` });
      await page.route('**/*', route => {
        const url = new URL(route.request().url()), headers = { 'access-control-allow-origin': '*', 'cache-control':'no-store' };
        if (url.origin === origin) return route.continue();
        const i = sources.findIndex(source => new URL(source.url).origin === url.origin);
        if (i < 0) return route.abort();
        if (url.pathname === '/manifest.json') return route.fulfill({ headers,json:sources[i].manifest });
        if (url.pathname === '/search') {
          const q=url.searchParams.get('q'); searches.push([i,q]);
          const tracks = i===0 ? q==='Another artist New radio fixture' ? [related] : [seed]
            : q==='Another artist New radio fixture' ? [alt] : q==='Another artist' ? [alt,encore] : [];
          return route.fulfill({headers,json:{tracks}});
        }
        if (url.pathname.startsWith('/stream/')) {
          const id=url.pathname.split('/').at(-1);
          streams.push(id);
          if (id===related.id) return route.fulfill({headers,status:404});
          return route.fulfill({headers,json:{url:url.origin+'/'+id+'.wav',format:'wav'}});
        }
        if (url.pathname.endsWith('.wav')) return route.fulfill({headers,contentType:'audio/wav',body:wav});
        return route.abort();
      });
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      const music=page.locator('[data-page="music"]');
      const rail=music.getByRole('navigation',{name:'Music sections'});
      const mini=music.locator('.tsugi-mini-player');
      const queue=music.locator('[data-ui="mini-queue"]');
      const audio=page.locator('[data-ui="tsugi-audio-engine"]');
      const playing=title=>page.waitForFunction(title=>{
        const el=document.querySelector('[data-ui="tsugi-audio-engine"]');
        return el&&!el.paused&&el.currentTime>.1&&!el.error&&document.querySelector('.tsugi-mini-title')?.textContent===title;
      },title);
      await rail.getByRole('button',{name:'Search',exact:true}).click();
      await music.getByRole('textbox',{name:'Search music',exact:true}).fill('seed');
      await music.getByRole('button',{name:'Search',exact:true}).last().click();
      await page.getByRole('listbox').getByRole('option',{name:'Continuous A',exact:true}).click();
      await music.locator('[data-ui="music-track-row"]').filter({hasText:seed.title}).first().click();
      await playing(seed.title);
      const shuffle=mini.getByRole('button',{name:'Shuffle',exact:true});
      await shuffle.click();
      assert.equal(await shuffle.getAttribute('aria-pressed'),'true');
      await queue.locator('summary').click();
      const autoMix=queue.getByRole('button',{name:'Automix',exact:true});
      assert.equal(await autoMix.getAttribute('aria-pressed'),'false');
      assert.deepEqual(await queue.locator('.tsugi-queue-track strong').allTextContents(),[seed.title]);
      const firstSession=await audio.getAttribute('data-audio-request');
      await autoMix.click();
      await queue.locator('[data-auto-mix="true"] .tsugi-queue-track').getByText(related.title,{exact:true}).waitFor();
      assert.equal(await audio.getAttribute('data-audio-request'),firstSession,'prefill must not reload the currently audible song');
      assert.equal(await autoMix.getAttribute('aria-pressed'),'true');
      await queue.getByText('Related tracks join Up next. YouTube Music suggests; Eclipse plays.',{exact:true}).waitFor();
      assert.equal(await queue.getByText(related.title,{exact:true}).count(),1,'queued tracks are not duplicated in the recommendations immediately below');

      assert.ok(!(await autoMix.innerText()).includes('Standby'),'shuffle does not suspend Eclipse AutoMix');
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1),true);
      if(screenshotDir) await page.screenshot({path:join(screenshotDir,`eclipse-automix-${width}.png`),animations:'disabled'});
      if (width === 2048) {
        const queued=queue.locator('[data-auto-mix="true"]');
        await queued.getByRole('button',{name:'Remove from queue',exact:true}).click();
        await queued.waitFor({state:'detached'});
        await page.evaluate(async()=>{await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);});
        assert.equal(await queued.count(),0,'a dismissed suggestion is not immediately reinserted');
        await queue.locator('summary').click();
        await music.locator('[data-ui="music-track-row"]').filter({hasText:seed.title}).first().click();
        await page.waitForFunction(old=>document.querySelector('[data-ui="tsugi-audio-engine"]')?.dataset.audioRequest!==old,firstSession);
        await playing(seed.title);
        await queue.locator('summary').click();
        await queued.getByText(related.title,{exact:true}).waitFor();
      }
      await queue.locator('summary').click();
      await mini.getByRole('button',{name:'Next track',exact:true}).click();
      await playing(alt.title);
      assert.deepEqual(streams.slice(-2),[related.id,alt.id],'the original addon is tried first and then an exact Eclipse match');
      await queue.locator('summary').click();
      await queue.locator('[data-auto-mix="true"] .tsugi-queue-track').getByText(encore.title,{exact:true}).waitFor();
      await queue.locator('summary').click();
      await audio.evaluate(media=>{media.currentTime=media.duration-.15;});
      await playing(encore.title);
      assert.equal(streams.at(-1),encore.id,'real browser ended event advances to the next Eclipse track');
      assert.ok(await page.evaluate(()=>window.__readerFixture.musicMetadataRequests.some(m=>m.operation==='radio'&&m.value==='eclSeed1234')),'test used cross-artist metadata suggestions');
      assert.equal(await page.evaluate(()=>window.__readerFixture.nativeMessages.filter(m=>m.type==='music-audio-load').length),0,'never load YouTube audio');
      assert.deepEqual(errors,[]);
    } catch (error) {
      console.error({width,streams,searches,errors,bridge:await page.evaluate(()=>window.__readerFixture?.musicMetadataRequests),queue:await page.locator('[data-ui="mini-queue"]').innerText().catch(()=>null)});
      if(screenshotDir) await page.screenshot({path:join(screenshotDir,`debug-eclipse-${width}.png`)}).catch(()=>{});
      throw error;
    } finally { await page.close(); }
  }
  console.log('PASS: Eclipse radio prefill, Shuffle + Next, exact alternate-addon fallback, natural end, and no YouTube audio at both widths.');
}
