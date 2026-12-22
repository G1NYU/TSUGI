// Real Music settings and queue, with a synthetic Windows IPC peer. No live server credentials.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

function installNetworkFixture() {
  if (window.top !== window) return;
  localStorage.setItem('tsugi-onboarding-complete-v1', 'true');
  localStorage.setItem('tsugi-startup-area-v1', JSON.stringify('music'));
  const host = window.aiostreamsApp;
  host.musicNetwork = true;
  const fixture = window.__musicNetworkFixture = { requests: [], connected: false, davConnected: false };
  const listeners = new Set();
  const send = host.send.bind(host), subscribe = host.subscribe.bind(host);
  host.subscribe = listener => {
    listeners.add(listener);
    const remove = subscribe(listener);
    return () => { listeners.delete(listener); remove(); };
  };
  host.send = message => {
    if (message.type !== 'music-network') return send(message);
    const action = message.action;
    fixture.requests.push({ kind: action.kind, id: action.id, query: action.query, folder: action.folder, profileId: message.profileId });
    let data = null, error = null;
    switch (action.kind) {
      case 'status': data = { connected: fixture.connected }; break;
      case 'connect':
        if (action.url !== 'https://music.invalid/navidrome' || action.apiKey !== 'fixture-api-key') error = 'The music server rejected the API key.';
        else fixture.connected = true;
        break;
      case 'search':
        data = { tracks: fixture.connected ? [
          { id: 'one', title: 'Lakeside', artist: 'Rina', album: 'Water', duration: 180 },
          { id: 'two', title: 'Stillwater', artist: 'Oren', album: 'Water', duration: 180 },
        ] : [] };
        break;
      case 'prepare':
        if (!fixture.connected) error = 'Network music was disconnected.';
        else data = { url: 'tsugi-network://' + (action.id === 'one' ? 'a1' : 'b2').repeat(16) };
        break;
      case 'disconnect': fixture.connected = false; break;
      case 'webdav-status': data = { connected: fixture.davConnected }; break;
      case 'webdav-connect':
        if (action.url !== 'https://nas.invalid/music/' || action.username !== 'fixture-user' || action.password !== 'fixture-webdav-password')
          error = 'The WebDAV server refused access.';
        else {
          fixture.davConnected = true;
          data = { entries:[{ id:'1', name:'Night Records', folder:true }], truncated:false };
        }
        break;
      case 'webdav-browse':
        if (!fixture.davConnected) error = 'WebDAV was disconnected.';
        else data = action.folder === '1' ? { entries:[
          { id:'2', name:'Night Walk.m4a', folder:false }, { id:'3', name:'The Rest of the Night.flac', folder:false },
        ], truncated:false } : { entries:[{ id:'1', name:'Night Records', folder:true }], truncated:false };
        break;
      case 'webdav-prepare':
        if (!fixture.davConnected) error = 'WebDAV was disconnected.';
        else data = { url: 'tsugi-network://' + (action.id === '2' ? '22' : '33').repeat(16) };
        break;
      case 'webdav-disconnect': fixture.davConnected = false; break;
    }
    queueMicrotask(() => {
      for (const listener of listeners) listener({ type: 'music-network-result', request: message.request, data, error });
    });
  };
}

export async function verifyMusicNetworkBrowser({ browser, origin, installDesktopFixture }) {
  const page = await browser.newPage({ viewport: { width: 2560, height: 1440 }, reducedMotion: 'reduce', locale: 'en-GB' });
  page.setDefaultTimeout(20_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.addInitScript({ content: '(' + installDesktopFixture.toString() + ')();(' + installNetworkFixture.toString() + ')();' });
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const music = page.locator('[data-page="music"]');
    const settings = music.locator('.tsugi-source-sheet');
    const open = async () => {
      await music.getByRole('button', { name: 'Music sources', exact: true }).click();
      await settings.getByRole('button', { name: 'Playback & desktop', exact: true }).click();
      await settings.getByRole('heading', { name: 'Subsonic server' }).waitFor();
    };
    await open();
    const network = settings.getByRole('region', { name: 'Subsonic server', exact: true });
    const address = network.getByLabel('Server address');
    const key = network.getByLabel('API key');
    await address.fill('https://music.invalid/navidrome');
    await key.fill('wrong-fixture-key');
    await network.getByRole('button', { name: 'Connect', exact: true }).click();
    await network.getByRole('alert').getByText('The music server rejected the API key.').waitFor();
    assert.equal(await key.inputValue(), '');
    await address.fill('https://music.invalid/navidrome');
    await key.fill('fixture-api-key');
    await network.getByRole('button', { name: 'Connect', exact: true }).click();
    const search = network.getByRole('searchbox', { name: 'Search your music server' });
    await search.fill('lakeside');
    await search.press('Enter');
    const track = network.getByRole('button', { name: 'Lakeside Rina', exact: true });
    await track.waitFor();
    const proof = process.env.TSUGI_MUSIC_NETWORK_EVIDENCE;
    if (proof) {
      await mkdir(proof, { recursive: true });
      await network.scrollIntoViewIfNeeded();
      await page.screenshot({path: proof + '/music-network-wide.png'});
    }
    for (const viewport of [{ width:2560, height:1440 }, { width:440, height:880 }]) {
      await page.setViewportSize(viewport);
      const rect = await network.evaluate(element => ({
        width: element.clientWidth, scroll: element.scrollWidth,
        buttonHeight: element.querySelector('button').getBoundingClientRect().height,
      }));
      assert.ok(rect.width >= rect.scroll - 1, 'source pane cannot overflow horizontally');
      assert.ok(rect.buttonHeight >= 43, 'controls keep their click area');
    }
    if (proof) {
      await network.scrollIntoViewIfNeeded();
      await page.screenshot({path: proof + '/music-network-compact.png'});
    }
    await page.setViewportSize({ width:1440, height:900 });
    await track.click();
    await page.waitForFunction(() => window.__readerFixture.nativeMessages.some(m => m.type === 'music-audio-load' && m.url === 'tsugi-network://' + 'a1'.repeat(16)));
    await music.getByRole('button', { name: 'Next track', exact: true }).first().click();
    await page.waitForFunction(() => window.__readerFixture.nativeMessages.some(m => m.type === 'music-audio-load' && m.url === 'tsugi-network://' + 'b2'.repeat(16)));
    await open();
    await network.getByRole('button', { name: 'Disconnect', exact: true }).click();
    await network.getByRole('button', { name: 'Connect', exact: true }).waitFor();
    const saved = await page.evaluate(() => JSON.stringify(localStorage));
    assert.ok(!saved.includes('fixture-api-key') && !saved.includes('tsugi-network://'));
    assert.deepEqual(errors, []);
    console.log('PASS: Subsonic setup, recovery, keyboard search, exact current and Next grants, local credential isolation, compact sizing.');
  } finally { await page.close(); }
}

export async function verifyMusicWebDavBrowser({ browser, origin, installDesktopFixture }) {
  const page = await browser.newPage({ viewport: { width: 2560, height: 1440 }, reducedMotion: 'reduce', locale: 'en-GB' });
  page.setDefaultTimeout(20_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.addInitScript({ content: '(' + installDesktopFixture.toString() + ')();(' + installNetworkFixture.toString() + ')();' });
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const music = page.locator('[data-page="music"]');
    const settings = music.locator('.tsugi-source-sheet');
    const dossier = settings.getByRole('region', { name: 'WebDAV music folder', exact:true });
    const open = async () => {
      await music.getByRole('button', { name: 'Music sources', exact:true }).click();
      await settings.getByRole('button', { name: 'Playback & desktop', exact:true }).click();
      await dossier.waitFor();
    };
    await open();
    await dossier.getByLabel('WebDAV folder URL', { exact:true }).fill('https://nas.invalid/music/');
    await dossier.getByLabel('WebDAV username', { exact:true }).fill('fixture-user');
    await dossier.getByLabel('WebDAV password', { exact:true }).fill('wrong');
    await dossier.getByRole('button', { name:'Connect WebDAV', exact:true }).click();
    await dossier.getByRole('alert').getByText('The WebDAV server refused access.').waitFor();
    assert.equal(await dossier.getByLabel('WebDAV password', { exact:true }).inputValue(), '');
    assert.equal(await dossier.getByLabel('WebDAV folder URL', { exact:true }).inputValue(), 'https://nas.invalid/music/');
    await dossier.getByLabel('WebDAV password', { exact:true }).fill('fixture-webdav-password');
    await dossier.getByRole('button', { name:'Connect WebDAV', exact:true }).click();
    const folder = dossier.getByRole('button', { name:'Open folder Night Records', exact:true });
    await folder.focus();
    await folder.press('Enter');
    const track = dossier.getByRole('button', { name:'Play Night Walk.m4a', exact:true });
    await track.waitFor();
    await page.waitForFunction(() => document.activeElement?.textContent === 'Night Records');
    const proof = process.env.TSUGI_MUSIC_NETWORK_EVIDENCE;
    if (proof) await mkdir(proof, { recursive:true });
    for (const viewport of [{ width:2560, height:1440 }, { width:440, height:880 }]) {
      await page.setViewportSize(viewport);
      await dossier.scrollIntoViewIfNeeded();
      const bounds = await dossier.evaluate(el => ({
        width:el.clientWidth, scroll:el.scrollWidth,
        trackHeight:el.querySelector('li button').getBoundingClientRect().height,
        align:getComputedStyle(el.querySelector('li button')).justifyContent,
        focus:getComputedStyle(el.querySelector('[data-ui="webdav-folder-title"]')).outlineColor,
      }));
      assert.ok(bounds.width >= bounds.scroll - 1, 'folder browser cannot overflow horizontally');
      assert.ok(bounds.trackHeight >= 43, 'files have a comfortably sized click target');
      assert.equal(bounds.align,'flex-start','file icons and names share a left edge');
      assert.notEqual(bounds.focus,'rgb(255, 255, 255)','folder focus uses the shared accent rather than a white frame');
      if (proof) await page.screenshot({path: proof + '/music-webdav-' + viewport.width + '.png'});
    }
    await dossier.getByRole('button', { name:'Parent folder', exact:true }).click();
    await folder.waitFor();
    await folder.click();
    await track.click();
    await page.waitForFunction(() => window.__readerFixture.nativeMessages.some(m => m.type === 'music-audio-load' && m.url === 'tsugi-network://' + '22'.repeat(16)));
    await page.setViewportSize({ width:1440, height:900 });
    await music.getByRole('button', { name: 'Next track', exact:true }).first().click();
    await page.waitForFunction(() => window.__readerFixture.nativeMessages.some(m => m.type === 'music-audio-load' && m.url === 'tsugi-network://' + '33'.repeat(16)));
    await open();
    await dossier.getByRole('button', { name:'Disconnect WebDAV', exact:true }).click();
    await dossier.getByRole('button', { name:'Connect WebDAV', exact:true }).waitFor();
    const saved = await page.evaluate(() => JSON.stringify(localStorage));
    assert.ok(!saved.includes('fixture-webdav-password') && !saved.includes('Night Walk.m4a') && !saved.includes('tsugi-network://'));
    assert.deepEqual(errors, []);
    console.log('PASS: WebDAV invalid credential recovery, folder/parent with keyboard focus, 2560/440 layout, Play/Next, disconnect and session-only state.');
  } finally { await page.close(); }
}
