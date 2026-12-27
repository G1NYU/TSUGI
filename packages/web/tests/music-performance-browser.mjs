// A real renderer/HTMLAudioElement benchmark, not a native decoder, provider,
// Windows speaker or human-audible timing claim. All audio bytes are silence.
import assert from 'node:assert/strict';
import { arch, cpus, platform, release, totalmem } from 'node:os';
import { performanceViewports } from './app-performance-browser.mjs';

const trackCount = 1000;
const samples = 4;
const source = {id:'958ac1a0-f2ab-4e8d-a3a1-a51eefa1001',kind:'eclipse',url:'https://performance-primary.test/manifest.json',
  manifest:{id:'fixture.performance.primary',name:'Performance primary',version:'1',resources:['search','stream']}};
const other = {id:'958ac1a0-f2ab-4e8d-a3a1-a51eefa1002',kind:'eclipse',url:'https://performance-other.test/manifest.json',
  manifest:{id:'fixture.performance.other',name:'Performance other',version:'1',resources:['search','stream']}};
const trackTitle = index => 'Performance track '+String(index+1).padStart(4,'0');
const tracks = Array.from({length:trackCount},(_,index)=>({id:'fixture-'+index,title:trackTitle(index),artist:'Fixture artist',duration:30,sourceId:source.id}));
const playlist = {id:'performance-library',name:'Performance library',tracks};
const engine = '[data-ui="tsugi-audio-engine"]';
const round = value=>Math.round(value*10)/10;
const stats = values=>{const sorted=[...values].sort((a,b)=>a-b);return {n:sorted.length,p50:round(sorted[Math.floor((sorted.length-1)/2)]),p95:round(sorted[Math.ceil(sorted.length*.95)-1]),max:round(sorted.at(-1))};};
// 30 seconds of original all-zero, mono PCM16 data. No model or copyrighted
// recording is used, and the fixture hosts cannot reach a real music provider.
export const silentFixtureWav = Buffer.alloc(44+30*8000*2);
const wav = silentFixtureWav;
wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);
wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);
wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);
wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);

export async function verifyMusicPerformanceBrowser({browser,origin,installDesktopFixture}) {
  assert.equal(new URL(origin).hostname,'127.0.0.1');
  const sizes=performanceViewports();
  if(process.env.TSUGI_APP_PERF_DPI&&process.env.TSUGI_APP_PERF_QUICK!=='1') sizes.push({width:440,height:900,deviceScaleFactor:sizes[0].deviceScaleFactor});
  for(const {width,height,deviceScaleFactor} of sizes) {
    const page=await browser.newPage({viewport:{width,height},deviceScaleFactor,locale:'en-GB',reducedMotion:'no-preference'});
    page.setDefaultTimeout(20_000);
    const calls=[],errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    try {
      if(process.env.TSUGI_APP_PERF_MEDIA==='reduce') {
        const emulation=await page.context().newCDPSession(page);
        await emulation.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'},{name:'prefers-reduced-transparency',value:'reduce'}]});
        assert.ok(await page.evaluate(()=>matchMedia('(prefers-reduced-motion: reduce)').matches&&matchMedia('(prefers-reduced-transparency: reduce)').matches));
      }
      await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${function(sources,list){if(window.top!==window)return;
        const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value));
        put('tsugi-startup-area-v1','music');put('tsugi-onboarding-complete-v1',true);put('tsugi.landscape.local-only',true);
        put('aiostreams-desktop-music-remember-v1',true);put('aiostreams-desktop-music-sources-v1',sources);
        put('tsugi-independent-playlists-v1',[list]);
        window.__musicPerf={start:0,trusted:false,playing:null};
        document.addEventListener('playing',event=>{
          if(event.target instanceof HTMLAudioElement&&event.target.dataset.ui==='tsugi-audio-engine'&&window.__musicPerf.start&&!window.__musicPerf.playing&&event.target.dataset.audioRequest!==window.__musicPerf.previousRequest)
            window.__musicPerf.playing={at:performance.now(),request:event.target.dataset.audioRequest};
        },true);
      }.toString()})(${JSON.stringify([source,other])},${JSON.stringify(playlist)});`});
      await page.route('**/*',route=>{
        const url=new URL(route.request().url()),headers={'access-control-allow-origin':'*','cache-control':'no-store'};
        if(url.origin===origin) return route.continue();
        const owner=[source,other].find(candidate=>new URL(candidate.url).origin===url.origin);
        if(!owner)return route.abort();
        if(url.pathname==='/manifest.json')return route.fulfill({headers,json:owner.manifest});
        calls.push({owner:owner.id,path:url.pathname});
        if(url.pathname==='/search')return route.fulfill({headers,json:{tracks:[]}});
        if(url.pathname.startsWith('/stream/')&&tracks.some(track=>url.pathname==='/stream/'+track.id))
          return route.fulfill({headers,json:{url:url.origin+'/silence.wav',format:'wav'}});
        if(url.pathname==='/silence.wav')return route.fulfill({headers,contentType:'audio/wav',body:wav});
        return route.fulfill({status:404,headers});
      });
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      const music=page.locator('[data-page="music"]');
      const sections=music.getByRole('navigation',{name:'Music sections'});
      const library=music.locator('[data-ui="tsugi-library"]');
      const openLibrary=sections.getByRole('button',{name:'Library',exact:true});
      const openPlaylist=library.locator('[data-music-nav-key="playlist:performance-library"]');
      const current=library.locator('[data-library-view="performance-library"]');
      const exactTrack=index=>current.locator('button.tsugi-track-play-target[aria-label="'+trackTitle(index)+'"]');
      const first=()=>exactTrack(0);
      const begin=(locator,keyboard=false)=>locator.evaluate((button,keyboard)=>{
        window.__musicPerf={start:0,trusted:false,playing:null};
        const record=event=>{
          if(keyboard&&(event.key!=='Enter'||!button.contains(event.target)))return;
          window.__musicPerf.start=performance.now();window.__musicPerf.trusted=event.isTrusted;
          window.__musicPerf.previousRequest=document.querySelector('[data-ui="tsugi-audio-engine"]')?.dataset.audioRequest;
          if(keyboard)window.removeEventListener('keydown',record,true);
        };
        // The app may translate a genuine keyboard press to a synthetic
        // click. Measure the actual trusted input, not that derived event.
        if(keyboard)window.addEventListener('keydown',record,true);
        else button.addEventListener('click',record,{capture:true,once:true});
      },keyboard);
      const elapsed=async()=>{
        const evidence=await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve({
          ...window.__musicPerf,ready:performance.now(),
        })))));
        assert.ok(evidence.trusted&&evidence.start>0,'actual input went through the renderer');
        return round(evidence.ready-evidence.start);
      };
      const timings=[];
      for(let trial=0;trial<samples;trial++) {
        // Start on Discover for the cold library visit, then return to the
        // Library Overview for each warmed collection entrance.
        const libraryStart=calls.length;
        if(trial===0) {
          await begin(openLibrary);await openLibrary.click();await openPlaylist.waitFor();
        } else {
          const overview=library.getByRole('button',{name:'Overview',exact:true});
          await begin(overview);await overview.click();await openPlaylist.waitFor();
        }
        const overviewMs=await elapsed();
        assert.match((await openPlaylist.innerText()).replace(/\s+/g,' '),/(?:1,000|1000) tracks/,'the renderer loaded the complete 1,000-track saved list');
        await begin(openPlaylist);await openPlaylist.click();await first().waitFor();
        const collectionMs=await elapsed();
        const rows=await current.locator('.tsugi-collection-row').count();
        assert.ok(rows>0&&rows<=trackCount,'the actual populated collection is rendered');
        assert.ok(!calls.slice(libraryStart).some(call=>/^\/stream\//.test(call.path)),'browsing a local saved list does not start playback');
        const play=exactTrack(trial);
        const before=await page.evaluate(selector=>document.querySelector(selector)?.dataset.audioRequest??null,engine);
        await play.focus();await begin(play,true);await play.press('Enter');
        await page.waitForFunction(({engine,before})=>{
          const audio=document.querySelector(engine),probe=window.__musicPerf;
          return probe.playing&&audio&&probe.playing.request===audio.dataset.audioRequest&&audio.dataset.audioRequest!==before&&audio.currentTime>.1&&!audio.paused&&!audio.error;
        },{engine,before});
        const evidence=await page.evaluate(()=>({...window.__musicPerf,verified:performance.now()}));
        assert.ok(evidence.trusted&&evidence.start>0&&evidence.playing.at>=evidence.start);
        assert.ok(calls.some(call=>call.owner===source.id&&call.path==='/stream/'+tracks[trial].id),'the exact chosen recording was resolved');
        const result={trial,actions:3,overviewMs,collectionMs,renderedRows:rows,playToPlayingMs:round(evidence.playing.at-evidence.start),
          playToAdvancingClockMs:round(evidence.verified-evidence.start)};
        timings.push(result);console.log('MUSIC_PERF_SAMPLE',JSON.stringify({width,height,deviceScaleFactor,...result}));
        // Explicit stop; warming the renderer is not just resuming the old
        // media session, and no next track should start during local browsing.
        const queue=music.locator('[data-ui="mini-queue"]:visible').first();
        await queue.locator('summary').click();
        await queue.getByRole('button',{name:'Stop playback',exact:true}).click();
        await page.waitForFunction(selector=>!document.querySelector(selector)||document.querySelector(selector).paused,engine);
        if(await queue.count()&&await queue.getAttribute('open')!==null)await queue.locator('summary').click();
      }
      assert.deepEqual(errors,[]);
      assert.ok(!calls.some(call=>call.owner===other.id&&(/\/stream\//.test(call.path)||call.path==='/search')),'unrelated source is neither searched nor resolved');
      const media=await page.evaluate(()=>({reducedMotion:matchMedia('(prefers-reduced-motion: reduce)').matches,reducedTransparency:matchMedia('(prefers-reduced-transparency: reduce)').matches}));
      const metrics=['overviewMs','collectionMs','playToPlayingMs','playToAdvancingClockMs'];
      console.log('MUSIC_PERF_SUMMARY',JSON.stringify({width,height,deviceScaleFactor,trackCount,browserVersion:browser.version(),platform:platform(),arch:arch(),osRelease:release(),cpus:cpus().length,memoryMiB:Math.round(totalmem()/1024**2),...media,
        revision:process.env.TSUGI_APP_PERF_REVISION??null,cold:timings[0],warm:Object.fromEntries(metrics.map(metric=>[metric,stats(timings.slice(1).map(row=>row[metric]))])),
        note:'HTMLAudioElement playing event and advancing clock for synthetic silence; no native output or provider/network claim'}));
    } finally {await page.close();}
  }
}
