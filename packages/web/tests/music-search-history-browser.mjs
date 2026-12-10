import assert from 'node:assert/strict';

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
    const term = message.type === 'youtube-music-result' ? queries.get(message.request) : undefined;
    if (!term || !message.data) return listener(message);
    const data = JSON.parse(JSON.stringify(message.data).replaceAll('Native fixture track', term + ' fixture song'));
    return listener({ ...message, data });
  });
}

export async function verifyMusicSearchHistoryBrowser({ browser, origin, installDesktopFixture }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-GB' });
  page.setDefaultTimeout(20_000);
  const source = 'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
  try {
    await page.addInitScript({ content: `(${installDesktopFixture.toString()})();(${installSearchHistoryFixture.toString()})();localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('music'));localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('aiostreams-desktop-music-remember-v1','true');localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:'${source}',kind:'youtube-music',url:'https://music.youtube.com/'}]));` });
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const music = page.locator('[data-page="music"]');
    const shortcut = music.getByRole('button', { name: 'Go to music search', exact: true });
    await shortcut.waitFor({timeout:4000});
    await shortcut.click();
    const input = music.getByRole('textbox', { name: 'Search music', exact: true });
    await input.waitFor();
    await page.waitForFunction(()=>document.activeElement?.matches('[data-music-nav-key="search-field"]'));
    assert.equal(await shortcut.count(),0,'search does not show a second, button-shaped query field');
    assert.equal(await input.count(),1);
    const result = title => music.locator('.tsugi-search-track-line').filter({ hasText: title + ' fixture song' });
    const search = async term => { await input.fill(term); await input.press('Enter'); await result(term).first().waitFor(); };
    await page.keyboard.type('Alpha');
    assert.equal(await input.inputValue(),'Alpha','typing after the shortcut goes to the actual query');
    await page.keyboard.press('Enter');
    await result('Alpha').first().waitFor();
    await music.locator('[data-ui="music-track-row"]').filter({hasText:'Alpha fixture song'}).first().click();
    await page.waitForFunction(() => window.__readerFixture.nativeMessages.some(message => message.type === 'music-audio-load'));
    await search('Beta');
    const before = await page.evaluate(() => ({
      loads: window.__readerFixture.nativeMessages.filter(message => message.type === 'music-audio-load').length,
      queries: window.__readerFixture.musicMetadataRequests.filter(message => message.operation === 'search').length,
    }));
    const navigation = music.getByRole('navigation', { name: 'Music location' });
    await navigation.getByRole('button', { name: 'Previous music view', exact: true }).click();
    await result('Alpha').first().waitFor();
    assert.equal(await input.inputValue(), 'Alpha');
    assert.equal(await result('Beta').count(), 0);
    await navigation.getByRole('button', { name: 'Next music view', exact: true }).click();
    await result('Beta').first().waitFor();
    assert.equal(await input.inputValue(), 'Beta');
    assert.equal(await result('Alpha').count(), 0);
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
    assert.equal(await shortcut.count(),0,'the compact shortcut also hands off to the real field');
    console.log('PASS: Back and Forward restore each submitted search and its actual results without restarting playback or querying the provider.');
  } finally { await page.close(); }
}
