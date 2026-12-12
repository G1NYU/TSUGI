import assert from 'node:assert/strict';
import { join } from 'node:path';

function installSearchHistoryFixture() {
  const host = window.aiostreamsApp;
  const queries = new Map();
  const send = host.send.bind(host);
  const subscribe = host.subscribe.bind(host);
  host.send = message => {
    if (message.type === 'youtube-music-request' && message.operation === 'search') queries.set(message.request, message.value);
    return send(message);
  };
  host.subscribe = listener => subscribe(message => {
    if (message.type === 'music-audio-state' && message.status === 'playing' && message.position === 0)
      return listener({ ...message, position: 42 });
    const term = message.type === 'youtube-music-result' ? queries.get(message.request) : undefined;
    if (!term || !message.data) return listener(message);
    const data = JSON.parse(JSON.stringify(message.data).replaceAll('Native fixture track', term + ' fixture song'));
    return listener({ ...message, data });
  });
}

export async function verifyMusicSearchHistoryBrowser({ browser, origin, installDesktopFixture, screenshotDir }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-GB' });
  page.setDefaultTimeout(20_000);
  const source = 'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
  try {
    await page.addInitScript({ content: `(${installDesktopFixture.toString()})();(${installSearchHistoryFixture.toString()})();localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('music'));localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('aiostreams-desktop-music-remember-v1','true');localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:'${source}',kind:'youtube-music',url:'https://music.youtube.com/'}]));localStorage.setItem('tsugi-global-accent-v1',JSON.stringify('mint'));localStorage.setItem('tsugi-player-visuals-v1',JSON.stringify({seekTheme:'glass',seekMotion:false}));` });
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const music = page.locator('[data-page="music"]');
    const shortcut = music.getByRole('navigation', { name: 'Music sections' }).getByRole('button', { name: 'Search', exact: true });
    await shortcut.waitFor();
    await shortcut.click();
    const input = music.getByRole('textbox', { name: 'Search music', exact: true });
    const assertSingleSearch = async () => {
      assert.equal(await music.locator('.oto-topbar').getByRole('button', { name: /search/i }).count(), 0, 'Search results do not restore a second search action');
      assert.equal(await music.locator('.oto-topbar').getByText('Search music', { exact: true }).count(), 0);
      assert.equal(await input.count(), 1);
    };
    await input.waitFor();
    await page.waitForFunction(()=>document.activeElement?.matches('[data-music-nav-key="search-field"]'));
    await assertSingleSearch();
    const filters = music.getByRole('group', { name: 'YouTube Music search filters', exact: true });
    assert.deepEqual(await filters.getByRole('button').allTextContents(), ['All', 'Songs', 'Videos', 'Albums', 'Artists', 'Playlists']);
    const selection = () => filters.evaluate(group => {
      const current = group.querySelector('button[aria-pressed="true"]');
      const marker = group.querySelector('.tsugi-selection-glide');
      const button = current?.getBoundingClientRect(), underline = marker?.getBoundingClientRect();
      return { label: current?.textContent, background: getComputedStyle(current).backgroundColor,
        border: getComputedStyle(current).borderBottomColor, markerColour: getComputedStyle(marker).backgroundColor,
        textColour: getComputedStyle(current).color, height: underline.height,
        aligned: Math.abs(button.left - underline.left) <= 1 && Math.abs(button.bottom - underline.bottom) <= 1 && Math.abs(button.width - underline.width) <= 1,
        animated: marker.getAnimations().length > 0 };
    });
    const assertSelection = async label => {
      const state = await selection();
      assert.deepEqual([state.label, state.background, state.border, state.height, state.aligned],
        [label, 'rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)', 2, true], 'single shared underline, without a solid selection block');
      assert.equal(state.markerColour, state.textColour, 'selection uses the active accent');
    };
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await assertSelection('All');
    await filters.getByRole('button', { name: 'All', exact: true }).press('End');
    await assertSelection('Playlists');
    assert.equal((await selection()).animated, false);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await filters.getByRole('button', { name: 'Playlists', exact: true }).press('Home');
    await filters.locator('.tsugi-selection-glide').evaluate(node => Promise.all(node.getAnimations().map(anim => anim.finished.catch(() => {}))));
    await assertSelection('All');
    await input.focus();
    if (screenshotDir) await page.screenshot({path:join(screenshotDir,'music-search-filter-underline.png'),animations:'disabled'});
    const result = title => music.locator('.tsugi-search-track-line').filter({ hasText: title + ' fixture song' });
    const search = async term => { await input.fill(term); await input.press('Enter'); await result(term).first().waitFor(); };
    await page.keyboard.type('Alpha');
    assert.equal(await input.inputValue(),'Alpha','typing after the shortcut goes to the actual query');
    await page.keyboard.press('Enter');
    await result('Alpha').first().waitFor();
    await music.locator('[data-ui="music-track-row"]').filter({hasText:'Alpha fixture song'}).first().click();
    await page.waitForFunction(() => window.__readerFixture.nativeMessages.some(message => message.type === 'music-audio-load'));
    await assertSingleSearch();
    const mini = music.locator('.oto-mini-player');
    const glass = mini.locator('.tsugi-theme-seeker[data-seek-style="glass"]');
    const range = glass.getByRole('slider', { name: 'Seek position' }).and(glass.locator('input[aria-valuetext]:not(:disabled)'));
    await range.waitFor();
    const glassPaint = await glass.evaluate(node => ['rail','fill','head'].map(part=>{
      const style=getComputedStyle(node.querySelector('.tsugi-seek-material-'+part));
      const rgba=[...style.backgroundImage.matchAll(/rgba\(([^)]+)\)/g)]
        .map(row=>row[1].split(',').map(Number));
      return {part,rgba,blur:style.backdropFilter};
    }));
    assert.equal(await glass.getAttribute('data-seek-color'), null, 'the default material is being checked, not a custom tint');
    for (const {part,rgba} of glassPaint) {
      assert.ok(rgba.length >= 3 && rgba.every(([r,g,b,a]) => r === g && g === b && a > 0 && a < 1),
        part + ' has neutral translucent stops, including with a Mint workspace accent');
    }
    assert.equal(glassPaint.find(({part})=>part==='head').blur,'blur(2px)');
    if (screenshotDir) await page.screenshot({path:join(screenshotDir,'music-search-and-neutral-glass.png'),animations:'disabled'});
    const rangeBox = await range.boundingBox();
    assert.ok(rangeBox && rangeBox.width > 100, 'the Glass rail still has a useful hit area');
    await range.click({position:{x:rangeBox.width*.55,y:rangeBox.height/2}});
    await page.waitForFunction(()=>window.__readerFixture.nativeMessages.some(m=>m.type==='music-audio-control'&&m.action==='seek'&&m.value>60&&m.value<140));
    await range.press('End');
    await page.waitForFunction(()=>window.__readerFixture.nativeMessages.some(m=>m.type==='music-audio-control'&&m.action==='seek'&&m.value===180));
    await range.evaluate(node=>node.blur());
    await search('Beta');
    await assertSingleSearch();
    const before = await page.evaluate(() => ({
      loads: window.__readerFixture.nativeMessages.filter(message => message.type === 'music-audio-load').length,
      queries: window.__readerFixture.musicMetadataRequests.filter(message => message.operation === 'search').length,
    }));
    const navigation = music.getByRole('navigation', { name: 'Music location' });
    await navigation.getByRole('button', { name: 'Previous music view', exact: true }).click();
    await result('Alpha').first().waitFor();
    assert.equal(await input.inputValue(), 'Alpha');
    assert.equal(await result('Beta').count(), 0);
    await assertSingleSearch();
    await navigation.getByRole('button', { name: 'Next music view', exact: true }).click();
    await result('Beta').first().waitFor();
    assert.equal(await input.inputValue(), 'Beta');
    assert.equal(await result('Alpha').count(), 0);
    await assertSingleSearch();
    const after = await page.evaluate(() => ({
      loads: window.__readerFixture.nativeMessages.filter(message => message.type === 'music-audio-load').length,
      queries: window.__readerFixture.musicMetadataRequests.filter(message => message.operation === 'search').length,
    }));
    assert.deepEqual(after, before, 'restoring actual search results makes no provider request or audio restart');
    await page.setViewportSize({width:390,height:820});
    await music.getByRole('navigation', { name: 'Music sections' }).getByRole('button', { name: 'Discover', exact: true }).click();
    await shortcut.focus();
    await shortcut.press('Enter');
    await input.waitFor();
    await page.waitForFunction(()=>document.activeElement?.matches('[data-music-nav-key="search-field"]'));
    await assertSingleSearch();
    console.log('PASS: one real Music search input through results, history and compact navigation; neutral translucent dock Glass with pointer/keyboard seek and no restart.');
  } finally { await page.close(); }
}
