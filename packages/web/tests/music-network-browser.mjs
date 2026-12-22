// Real Music settings and queue, with a synthetic Windows IPC peer. No live server credentials.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

function installNetworkFixture() {
  if (window.top !== window) return;
  localStorage.setItem('tsugi-onboarding-complete-v1', 'true');
  localStorage.setItem('tsugi-startup-area-v1', JSON.stringify('music'));
  const host = window.aiostreamsApp;
  host.musicNetwork = true;
  const fixture = window.__musicNetworkFixture = { requests: [], connected: false };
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
    fixture.requests.push({ kind: action.kind, id: action.id, query: action.query, profileId: message.profileId });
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
