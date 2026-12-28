import assert from 'node:assert/strict';

export async function verifyMusicPlaybackFallbackBrowser({ browser, origin, installDesktopFixture }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-GB' });
  page.setDefaultTimeout(14_000);
  const domain = key => `relay-${key}.test`;
  const sources = ['a', 'b', 'c'].map((key, index) => ({
    id: '958ac1a0-f2ab-4e8d-a3a1-a51eefa1000' + (index + 1), kind: 'eclipse',
    url: 'https://' + domain(key) + '/manifest.json',
    manifest: { id: 'fixture.' + key, name: 'Relay ' + key.toUpperCase(), version: '1', resources: ['search', 'stream'] },
  }));
  const [a, b, c] = sources;
  const seed = { id: 'from-a', title: 'Relay Song', artist: 'Fixture Artist', album: 'Relay album', isrc: 'GBABC2100001' };
  const exact = { ...seed, id: 'from-c' };
  const protectedTrack = { id: 'restricted-track', title: 'Protected Song', artist: seed.artist };
  const metadata = { id: 'theme-from-c', title: 'Theme Relay', artist: 'Anime Fixture' };
  const rows = [seed, protectedTrack];
  const calls = [];
  let primaryHasTheme = false;
  let protectedStatus = 403;
  let primaryPlayable = false, middleExact = false, stallPrimary = false;
  const heldAudio=[];
  const wav = Buffer.alloc(44 + 8000 * 24);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
  try {
    await page.addInitScript({ content: `(${installDesktopFixture.toString()})();localStorage.setItem('tsugi-startup-area-v1','"music"');localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('tsugi.landscape.local-only','true');localStorage.setItem('aiostreams-desktop-music-remember-v1','true');localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify(${JSON.stringify(sources)}));` });
    await page.route('**/*', route => {
      const url = new URL(route.request().url()), headers = { 'access-control-allow-origin': '*' };
      if (url.origin === origin) return route.continue();
      if (url.hostname === 'api.animethemes.moe') return route.fulfill({ headers, json: { anime: [
        { id: 8, name: 'Fixture series', year: 2026, animethemes: [{ id: 1, type: 'OP', sequence: 1,
          song: { title: metadata.title, artists: [{ name: metadata.artist }] } }] },
      ], meta: { last_page: 1 } } });
      if (!sources.some(source => new URL(source.url).hostname === url.hostname)) return route.abort();
      const key = url.hostname[6];
      if (url.pathname === '/manifest.json') return route.fulfill({ headers, json: sources[['a', 'b', 'c'].indexOf(key)].manifest });
      if (url.pathname === '/search') {
        const query = url.searchParams.get('q');
        // Post-play recommendations independently search the active source by
        // artist alone. Exclude only the recovered source's known enrichment;
        // record every other source/query, including any cross-source lookup.
        if (!(key === 'a' && protectedStatus === 200 && query === seed.artist))
          calls.push([key, 'search', query]);
        const wantsTheme = query === `${metadata.artist} ${metadata.title}`;
        const tracks = key === 'a' ? query === 'show tracks' ? rows : wantsTheme && primaryHasTheme ? [{ ...metadata, id: 'theme-from-a' }] : []
          : key === 'b' ? middleExact ? [{ ...seed, id: 'b-exact' }] : [{ ...seed, id: 'b-remix', isrc: undefined, title: 'Relay Song (Live)' }]
            : wantsTheme ? [metadata] : [exact];
        return route.fulfill({ headers, json: { tracks } });
      }
      if (url.pathname.startsWith('/stream/')) {
        const id = url.pathname.slice('/stream/'.length);
        calls.push([key, 'stream', id]);
        if (key === 'a' && id === protectedTrack.id && protectedStatus === 200) return route.fulfill({
          headers, json: { url: `https://${domain('a')}/${id}.wav`, format: 'wav' },
        });
        if (key === 'a' && id === seed.id && primaryPlayable || key === 'b' && id === 'b-exact' && middleExact) return route.fulfill({ headers, json: { url: `https://${domain(key)}/${id}.wav`, format: 'wav' } });
        if (key === 'a') return route.fulfill({ status: id === protectedTrack.id ? protectedStatus : 404, headers });
        if (key === 'c' && [exact.id, metadata.id].includes(id)) return route.fulfill({
          headers, json: { url: `https://${domain('c')}/${id}.wav`, format: 'wav' },
        });
        return route.fulfill({ status: 404, headers });
      }
      if (url.pathname.endsWith('.wav')) {
        if (stallPrimary && key === 'a' && url.pathname === '/'+seed.id+'.wav') {
          return new Promise(resolve=>heldAudio.push(()=>{void route.fulfill({headers,contentType:'audio/wav',body:wav}).catch(()=>{}).finally(resolve);}));
        }
        return route.fulfill({ headers, contentType: 'audio/wav', body: wav });
      }
      return route.abort();
    });
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const music = page.locator('[data-page="music"]');
    const sections = music.getByRole('navigation', { name: 'Music sections' });
    await sections.getByRole('button', { name: 'Search', exact: true }).click();
    let pickedInitialCatalogue = false;
    const search = async text => {
      await music.getByRole('textbox', { name: 'Search music', exact: true }).fill(text);
      await music.getByRole('button', { name: 'Search', exact: true }).last().click();
      if (!pickedInitialCatalogue) {
        await page.getByRole('listbox').getByRole('option', { name: 'Relay A', exact: true }).click();
        pickedInitialCatalogue = true;
      }
      await music.getByRole('button', { name: 'Search', exact: true }).last().waitFor();
    };
    await search('free text with no matches');
    assert.deepEqual(calls, [['a', 'search', 'free text with no matches']], 'a generic search stays on the selected source');
    await search('show tracks');
    const choose = title => music.locator('[data-ui="music-track-row"]').filter({ hasText: title }).first().click();
    const playing = id => page.waitForFunction(([expectedSource, expectedId]) =>
      JSON.parse(localStorage.getItem('tsugi-recent-music-v1') ?? '[]').some(row => row.sourceId === expectedSource && row.track.id === expectedId),
    [c.id, id]);
    await choose(seed.title);
    await playing(exact.id);
    assert.deepEqual(calls.slice(2, 6), [
      ['a', 'stream', seed.id], ['b', 'search', 'Fixture Artist Relay Song'], ['c', 'search', 'Fixture Artist Relay Song'], ['c', 'stream', exact.id],
    ], 'try each provider in order, never resolving the original ID or live cover elsewhere');
    const queued = await page.evaluate(() => JSON.parse(localStorage.getItem('tsugi-music-queue-v1')));
    assert.equal(queued.queue[0].queueSourceId, a.id, 'fallback playback does not rewrite the queue entry owner');
    await music.getByRole('button', { name: 'Music sources', exact: true }).click();
    const sourceDialog = music.getByRole('dialog', { name: 'Music sources', exact: true });
    const relayASelector = sourceDialog.getByRole('button', { name: /^Relay A(?: Active source)?$/ });
    assert.equal(await relayASelector.getAttribute('aria-pressed'), 'true',
      'fallback playback leaves Relay A selected; the separate Remove button is not a source selector');
    await page.keyboard.press('Escape');
    await sourceDialog.waitFor({ state: 'hidden' });
    const priorCalls = calls.length;
    await choose(protectedTrack.title);
    await music.getByText('Request failed (HTTP 403).', { exact: true }).first().waitFor();
    assert.deepEqual(calls.slice(priorCalls), [['a', 'stream', protectedTrack.id]], 'a 403 is not a catalogue miss');
    const player = music.getByRole('region', { name: 'Music player', exact: true });
    assert.equal(await player.getByRole('button', { name: 'Try another source', exact: true }).count(), 0, 'authorization failures have no alternate-source action');
    const retry = player.getByRole('button', { name: 'Retry', exact: true });
    const failedQueue = await page.evaluate(() => JSON.parse(localStorage.getItem('tsugi-music-queue-v1')));
    protectedStatus = 404;
    await retry.click();
    await player.getByText('Request failed (HTTP 404).', { exact: true }).waitFor();
    assert.deepEqual(calls.slice(priorCalls), [
      ['a', 'stream', protectedTrack.id], ['a', 'stream', protectedTrack.id],
    ], 'explicit retry resolves the same owner even when automatic fallback is enabled');
    protectedStatus = 200;
    await retry.click();
    await page.waitForFunction(([expectedSource, expectedId]) =>
      JSON.parse(localStorage.getItem('tsugi-recent-music-v1') ?? '[]').some(row => row.sourceId === expectedSource && row.track.id === expectedId),
      [a.id, protectedTrack.id]);
    assert.deepEqual(calls.slice(priorCalls), [
      ['a', 'stream', protectedTrack.id], ['a', 'stream', protectedTrack.id], ['a', 'stream', protectedTrack.id],
    ], 'a recovered source plays after retry without an alternate recording lookup');
    const recoveredQueue = await page.evaluate(() => JSON.parse(localStorage.getItem('tsugi-music-queue-v1')));
    assert.deepEqual(recoveredQueue.queue, failedQueue.queue, 'retry leaves queue ownership and order untouched');
    assert.equal(recoveredQueue.index, failedQueue.index);
    const selectTheme = async () => {
      await sections.getByRole('button', { name: 'Anime Music', exact: true }).click();
      const ledger = music.getByRole('list', { name: 'Theme songs', exact: true });
      const row = ledger.getByRole('listitem').filter({ has: page.getByText(metadata.title, { exact: true }) });
      // Initial catalogue resolution has its own bounded provider deadlines.
      // Wait for that actual row, not just the immediately drawn starter picks;
      // keep the normal action timeout for interacting with the result.
      await row.waitFor({ state: 'visible', timeout: 45_000 });
      await row.getByRole('button', { name: /Theme Relay Fixture series/ }).click();
      const desk = music.getByRole('complementary', { name: 'Listening desk', exact: true });
      await desk.getByRole('heading', { name: metadata.title, exact: true }).waitFor();
      return desk;
    };
    const searchRelayA = async start => {
      const drawer = music.getByRole('region', { name: 'Full recording search', exact: true });
      await drawer.getByText(`${metadata.title} ${metadata.artist}`, { exact: true }).waitFor();
      assert.equal(calls.length, start, 'opening the source drawer does not search for or play a recording');
      const selected = drawer.locator('dl > div').filter({ has: page.getByText('Relay A', { exact: true }) });
      await selected.getByRole('button', { name: 'Search', exact: true }).click();
    };
    const findFullRecording = async () => {
      const desk = await selectTheme();
      const start = calls.length;
      await desk.getByRole('button', { name: 'Find full recording', exact: true }).click();
      await searchRelayA(start);
      return start;
    };
    const priorTheme = await findFullRecording();
    await playing(metadata.id);
    assert.deepEqual(calls.slice(priorTheme, priorTheme + 4), [
      ['a', 'search', 'Anime Fixture Theme Relay'], ['b', 'search', 'Anime Fixture Theme Relay'],
      ['c', 'search', 'Anime Fixture Theme Relay'], ['c', 'stream', metadata.id],
    ], 'an explicit known song with no result on the selected Eclipse source plays the exact connected match');
    primaryHasTheme = true;
    const beforeFound = await findFullRecording();
    await music.locator('[data-ui="music-track-row"]').filter({ hasText: metadata.title }).first().waitFor();
    assert.deepEqual(calls.slice(beforeFound), [['a', 'search', 'Anime Fixture Theme Relay']], 'a matching recording on the selected source keeps the existing result-list behavior');
    primaryHasTheme = false;
    const desk = await selectTheme();
    await desk.getByRole('button', { name: 'Find video', exact: true }).click();
    const screen = music.getByRole('figure', { name: 'Theme video player', exact: true });
    const beforeVideoLookup = calls.length;
    await screen.getByRole('button', { name: 'Find full song in Music', exact: true }).click();
    await searchRelayA(beforeVideoLookup);
    await music.getByRole('status').filter({ hasText: 'Found 0 tracks and 0 collections' }).waitFor();
    assert.deepEqual(calls.slice(beforeVideoLookup), [['a', 'search', 'Anime Fixture Theme Relay']], 'a video fallback opens the chosen source results without starting another recording');

    await music.getByRole('button', { name: 'Music sources', exact: true }).click();
    const relayToggle = sourceDialog.getByRole('checkbox', { name: 'Try other connected sources when a recording is missing or playback takes too long to start.' });
    await relayToggle.uncheck();
    await page.keyboard.press('Escape');
    await sourceDialog.waitFor({ state: 'hidden' });
    await search('show tracks');
    const beforeOptOut = calls.length;
    await choose(seed.title);
    await music.getByText('Request failed (HTTP 404).', { exact: true }).first().waitFor();
    assert.deepEqual(calls.slice(beforeOptOut), [['a', 'stream', seed.id]], 'the disabled preference leaves a miss with the chosen addon');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('tsugi-eclipse-playback-fallback-v1'))), false);
    const optOutQueue = await page.evaluate(() => JSON.parse(localStorage.getItem('tsugi-music-queue-v1')));
    await player.getByRole('button', { name: 'Try another source', exact: true }).click();
    await player.getByText('Relay C', { exact: false }).first().waitFor();
    assert.deepEqual(calls.slice(beforeOptOut, beforeOptOut+4), [
      ['a', 'stream', seed.id], ['b', 'search', 'Fixture Artist Relay Song'], ['c', 'search', 'Fixture Artist Relay Song'], ['c', 'stream', exact.id],
    ], 'explicit alternate resolves only an exact recording even when automatic fallback is disabled');
    const alternateQueue = await page.evaluate(() => JSON.parse(localStorage.getItem('tsugi-music-queue-v1')));
    assert.deepEqual(alternateQueue.queue, optOutQueue.queue);
    assert.equal(alternateQueue.index, optOutQueue.index);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('tsugi-eclipse-playback-fallback-v1'))), false);
    await choose(seed.title);
    await player.getByText('Request failed (HTTP 404).', { exact: true }).waitFor();
    await player.getByRole('button', {name:'Skip track',exact:true}).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('tsugi-music-queue-v1')??'{}').index === 1);
    // Synthetic terminal MediaError with a locally generated silent WAV; no external recording.
    const terminalDecode = async () => {
      for (const mode of ['cors', 'direct']) {
        const audio = page.locator(`audio[data-ui="tsugi-audio-engine"][data-audio-mode="${mode}"]`);
        await audio.waitFor({state:'attached'});
        await audio.evaluate(element => {
          Object.defineProperty(element,'error',{configurable:true,value:{code:3,message:'PIPELINE_ERROR_DECODE'}});
          element.dispatchEvent(new Event('error'));
        });
      }
    };
    primaryPlayable = true;
    middleExact = true;
    await choose(seed.title);
    const manualDecodeStart = calls.length;
    await terminalDecode();
    await player.getByText('This source has no playable audio for this recording.', {exact:true}).waitFor();
    assert.equal(calls.slice(manualDecodeStart).filter(call=>call[1]==='stream' && call[0]!=='a').length,0,'opt-out prevents automatic switching on decoder failure');
    await music.getByRole('button', { name: 'Music sources', exact: true }).click();
    await relayToggle.check();
    await page.keyboard.press('Escape');
    await sourceDialog.waitFor({state:'hidden'});
    const decodeStart=calls.length;
    await choose(seed.title);
    const originalQueue=await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-music-queue-v1')));
    await terminalDecode();
    await player.getByText('Relay B', {exact:false}).first().waitFor();
    await terminalDecode();
    await player.getByText('Relay C', {exact:false}).first().waitFor();
    const recoveredDecodeQueue=await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-music-queue-v1')));
    assert.deepEqual(recoveredDecodeQueue.queue,originalQueue.queue,'decoder recovery preserves the original queue');
    assert.equal(recoveredDecodeQueue.index,originalQueue.index);
    await terminalDecode();
    await player.getByText('No connected source could play this recording. Retry or skip this track.',{exact:true}).waitFor();
    assert.deepEqual(calls.slice(decodeStart).filter(call=>call[1]==='stream'),[
      ['a','stream',seed.id],['b','stream','b-exact'],['c','stream',exact.id],
    ], 'decoder recovery visits each exact connected source once, then stops');
    await player.getByRole('button',{name:'Retry',exact:true}).waitFor();
    // A real HTMLAudioElement never gets any bytes from the first source.
    // The timer must search the alternatives while that request is pending.
    middleExact=false; stallPrimary=true;
    const stallStart=calls.length;
    await choose(seed.title);
    const stallQueue=await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-music-queue-v1')));
    await page.waitForFunction(()=>document.querySelector('audio[data-ui="tsugi-audio-engine"]')?.src.includes('relay-a.test'));
    await player.getByText('Relay C',{exact:false}).first().waitFor({timeout:25_000});
    await page.waitForFunction(()=>{const a=document.querySelector('audio[data-ui="tsugi-audio-engine"]');return a?.src.includes('relay-c.test')&&!a.paused&&a.currentTime>0;});
    for(const release of heldAudio.splice(0)) release();
    assert.deepEqual(calls.slice(stallStart).filter(call=>call[1]==='stream'),[['a','stream',seed.id],['c','stream',exact.id]],'silent source stall switches only to the exact recording');
    const afterStall=await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-music-queue-v1')));
    assert.deepEqual(afterStall.queue,stallQueue.queue); assert.equal(afterStall.index,stallQueue.index);
    console.log('PASS: Eclipse stream and known-song misses, decoder failure and silent startup stall switch in order, preserving the queue and rejecting HTTP 403.');
  } finally { for(const release of heldAudio.splice(0)) release(); await page.close(); }
  await verifyNativeStartupFallbackBrowser({browser,origin,installDesktopFixture});
}

// Synthetic bridge messages and generated silence exercise the renderer's
// source race without opening any real provider or copyrighted media.
async function verifyNativeStartupFallbackBrowser({browser,origin,installDesktopFixture}) {
  const page=await browser.newPage({viewport:{width:1440,height:900},locale:'en-GB'});
  page.setDefaultTimeout(25_000);
  const yt={id:'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9',kind:'youtube-music',url:'https://music.youtube.com/'};
  const relay={id:'958ac1a0-f2ab-4e8d-a3a1-a51eefa10009',kind:'eclipse',url:'https://startup-relay.test/manifest.json',
    manifest:{id:'fixture.startup',name:'Startup Relay',version:'1',resources:['search','stream']}};
  const exact={id:'relay-owned-fixture',title:'Startup fixture recording',artist:'Navigation fixture artist',album:'Navigation fixture album'};
  const wav=Buffer.alloc(44+8000*2*20);
  wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);
  wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
  let holdSearch=true, lookups=0, streams=0;
  const held=[];
  try {
    await page.addInitScript({content:`(${installDesktopFixture.toString()})(false,${JSON.stringify(exact.title)});
      localStorage.setItem('tsugi-startup-area-v1','"music"');localStorage.setItem('tsugi-onboarding-complete-v1','true');
      localStorage.setItem('aiostreams-desktop-music-remember-v1','true');localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify(${JSON.stringify([yt,relay])}));
      const bridge=window.aiostreamsApp, subscribe=bridge.subscribe.bind(bridge), held=[];
      bridge.subscribe=listener=>subscribe(message=>{
        if(message.type==='music-audio-state' && message.status==='playing'){held.push(()=>listener(message));return;}
        listener(message);
      });window.__releaseStartupNative=()=>{for(const release of held.splice(0))release();};`});
    await page.route('**/*',route=>{
      const url=new URL(route.request().url()),headers={'access-control-allow-origin':'*'};
      if(url.origin===origin)return route.continue();
      if(url.hostname!=='startup-relay.test')return route.abort();
      if(url.pathname==='/manifest.json')return route.fulfill({headers,json:relay.manifest});
      if(url.pathname==='/search'){
        if(url.searchParams.get('q')!==exact.artist+' '+exact.title)return route.fulfill({headers,json:{tracks:[]}});
        lookups++;
        const send=()=>route.fulfill({headers,json:{tracks:[exact]}}).catch(()=>{});
        return holdSearch?new Promise(resolve=>held.push(()=>{void send().finally(resolve);})) :send();
      }
      if(url.pathname==='/stream/'+exact.id){streams++;return route.fulfill({headers,json:{url:'https://startup-relay.test/audio.wav',format:'wav'}});}
      if(url.pathname==='/audio.wav')return route.fulfill({headers,contentType:'audio/wav',body:wav});
      return route.abort();
    });
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    const music=page.locator('[data-page="music"]'),player=music.getByRole('region',{name:'Music player',exact:true});
    await music.getByRole('navigation',{name:'Music sections'}).getByRole('button',{name:'Search',exact:true}).click();
    await music.getByRole('textbox',{name:'Search music',exact:true}).fill('startup fixture');
    await music.getByRole('button',{name:'Search',exact:true}).last().click();
    await page.getByRole('listbox').getByRole('option',{name:'YouTube Music',exact:true}).click();
    const row=music.locator('[data-ui="music-track-row"]').filter({hasText:exact.title}).first();
    await row.click();
    for(let i=0;i<180&&lookups===0;i++)await page.waitForTimeout(100);
    assert.equal(lookups,1,'native startup continues while an alternate is consulted');
    const original=await page.evaluate(()=>window.__readerFixture.nativeRequest);
    await page.evaluate(()=>window.__releaseStartupNative());
    await player.getByRole('button',{name:'Pause',exact:true}).waitFor();
    for(const release of held.splice(0))release();
    await page.waitForTimeout(300);
    assert.equal(streams,0,'a late search result cannot displace the foreground once it starts');
    assert.equal(await page.evaluate(()=>window.__readerFixture.nativeRequest),original);
    holdSearch=false;
    await row.click();
    const next=await page.evaluate(()=>window.__readerFixture.nativeRequest);
    assert.notEqual(next,original);
    await player.getByText('Startup Relay',{exact:false}).first().waitFor({timeout:25_000});
    await page.waitForFunction(()=>{const a=document.querySelector('audio[data-ui="tsugi-audio-engine"]');return a?.src.includes('startup-relay.test')&&!a.paused&&a.currentTime>0;});
    const queue=await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-music-queue-v1')));
    assert.equal(queue.queue[queue.index].queueSourceId,yt.id);
    await page.evaluate(()=>window.__releaseStartupNative());
    assert.equal(await page.evaluate(()=>!!document.querySelector('audio[data-ui="tsugi-audio-engine"]')?.src.includes('startup-relay.test')),true);
    assert.equal(streams,1);
    console.log('PASS: delayed native startup searches concurrently, keeps the foreground if it starts first, otherwise switches to exact alternate and rejects stale bridge events.');
  }finally{for(const release of held.splice(0))release();await page.close();}
}

/** OPFS supplies real structured-cloneable directory handles and File stat
 * witnesses. Only the native chooser is substituted; no personal files. */
export async function verifyMusicFolderRecoveryBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  const page = await browser.newPage({viewport:{width:1440,height:900},locale:'en-GB'});
  page.setDefaultTimeout(20_000);
  const bundledOrigin = 'http://aiostreams.localhost';
  try {
    await page.route('**/*',async route => {
      const url = new URL(route.request().url());
      if (url.origin !== bundledOrigin) return route.abort();
      const target = new URL(url.pathname + url.search,origin);
      const headers = {...route.request().headers(),host:target.host};
      const response = await route.fetch({url:target.href,headers});
      await route.fulfill({response});
    });
    await page.addInitScript({content:`(${installDesktopFixture.toString()})();
      localStorage.setItem('tsugi-startup-area-v1','"music"');
      localStorage.setItem('tsugi-onboarding-complete-v1','true');
      localStorage.setItem('tsugi.landscape.local-only','true');
      window.__folderFixtureTarget='old';
      window.showDirectoryPicker=async ()=>(await navigator.storage.getDirectory()).getDirectoryHandle(window.__folderFixtureTarget);
      window.__folderFixtureInventory=async()=>{const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('tsugi-local-music-v1',1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});try {return await new Promise((resolve,reject)=>{const request=db.transaction('directories','readonly').objectStore('directories').get('music');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});} finally {db.close();}};`});
    await page.goto(bundledOrigin,{waitUntil:'domcontentloaded'});
    // Valid silent mono PCM with no copyrighted audio or metadata.
    await page.evaluate(async () => {
      const root=await navigator.storage.getDirectory();
      const old=await root.getDirectoryHandle('old',{create:true});
      await root.getDirectoryHandle('new',{create:true});
      const wav=(seconds)=>{const array=new Uint8Array(44+8000*2*seconds),view=new DataView(array.buffer);array.set(new TextEncoder().encode('RIFF'),0);view.setUint32(4,array.length-8,true);array.set(new TextEncoder().encode('WAVEfmt '),8);view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,8000,true);view.setUint32(28,16000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);array.set(new TextEncoder().encode('data'),36);view.setUint32(40,array.length-44,true);return array;};
      const write=async(dir,name,seconds)=>{const file=await dir.getFileHandle(name,{create:true}),writer=await file.createWritable();await writer.write(wav(seconds));await writer.close();};
      window.__folderFixtureWrite=write;
      for(const path of ['match.wav','changed.wav','missing.wav'])await write(old,path,120);
    });
    const music=page.locator('[data-page="music"]');
    const library=music.locator('[data-ui="tsugi-library"]');
    const enterLibrary=()=>music.getByRole('navigation',{name:'Music sections'}).getByRole('button',{name:'Library',exact:true}).click();
    await enterLibrary();
    await library.getByRole('button',{name:'Choose folder',exact:true}).first().click();
    await page.waitForFunction(async()=>!!(await window.__folderFixtureInventory())?.inventory?.active?.length);
    const original=await page.evaluate(async()=>{
      const stored=await window.__folderFixtureInventory();
      const tracks=stored.inventory.files.map(row=>({id:row.id,title:row.path.replace('.wav',''),artist:'Fixture'}));
      localStorage.setItem('tsugi-independent-playlists-v1',JSON.stringify([{id:'folder-fixture',name:'Moved folder playlist',tracks}]));
      return stored.inventory;
    });
    // Restart proves that the real persisted directory handle and inventory
    // survive reload, and the fixture playlist references stored IDs only.
    await page.reload({waitUntil:'domcontentloaded'});
    await enterLibrary();
    await library.getByRole('button',{name:'Browse local music',exact:true}).click();
    await library.getByRole('heading',{name:'Local music',exact:true}).waitFor();
    const player=music.getByRole('region',{name:'Music player',exact:true});
    await library.getByRole('button',{name:'match',exact:true}).click();
    await player.locator('[data-player-expand-origin="mini-track"]').filter({hasText:'match'}).waitFor();
    await page.evaluate(async()=>{
      const root=await navigator.storage.getDirectory(),old=await root.getDirectoryHandle('old'),next=await root.getDirectoryHandle('new');
      await (await old.getFileHandle('match.wav')).move(next,'match.wav');
      const writer=await (await next.getFileHandle('changed.wav',{create:true})).createWritable();await writer.write(new Uint8Array([0,1,2]));await writer.close();
      window.__folderFixtureTarget='new';
    });
    const locate=library.getByRole('button',{name:'Locate folder',exact:true}).first();
    await locate.click();
    const modal=page.getByRole('dialog',{name:'Locate music folder',exact:true});
    await modal.waitFor();
    await modal.getByText('Matched paths',{exact:true}).click();
    await modal.getByText('match.wav',{exact:true}).waitFor();
    assert.equal(await modal.getByText('changed.wav',{exact:true}).count(),0);
    if(screenshotDir) await page.screenshot({path:screenshotDir+'/music-folder-relocation-preview.png',animations:'disabled'});
    await modal.getByRole('button',{name:'Cancel',exact:true}).click();
    await modal.waitFor({state:'hidden'});
    assert.equal(await page.evaluate(async()=>(await window.__folderFixtureInventory()).handle.name),'old');
    await player.locator('[data-player-expand-origin="mini-track"]').filter({hasText:'match'}).waitFor();
    await locate.click();
    await modal.getByRole('button',{name:'Relink matched tracks',exact:true}).click();
    await modal.waitFor({state:'hidden'});
    const newInventory=await page.evaluate(async()=>{const stored=await window.__folderFixtureInventory();return {handle:stored.handle.name,inventory:stored.inventory,lists:JSON.parse(localStorage.getItem('tsugi-independent-playlists-v1'))};});
    assert.equal(newInventory.handle,'new');
    const matchId=original.files.find(row=>row.path==='match.wav').id;
    assert.ok(newInventory.inventory.active.includes(matchId));
    assert.ok(!newInventory.inventory.active.includes(original.files.find(row=>row.path==='changed.wav').id));
    assert.deepEqual(newInventory.lists[0].tracks.map(row=>row.id),original.files.map(row=>row.id),'relink never rewrites playlist occurrences');
    await music.getByRole('button',{name:'Open saved collection: Moved folder playlist',exact:true}).click();
    await library.getByRole('button',{name:'match',exact:true}).click();
    await page.locator('audio[data-ui="tsugi-audio-engine"]').waitFor({state:'attached'});
    await player.locator('[data-player-expand-origin="mini-track"]').filter({hasText:'match'}).waitFor();
    console.log('PASS: moved OPFS directory relinks only witnessed file stats, picker cancellation retains queue and prior directory, saved playlist IDs survive.');
  } finally {await page.close();}
}
