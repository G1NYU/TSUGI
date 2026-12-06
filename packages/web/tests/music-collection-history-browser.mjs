import assert from 'node:assert/strict';

export async function verifyMusicCollectionHistoryBrowser({ browser, origin, installDesktopFixture }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-GB' });
  page.setDefaultTimeout(20_000);
  const yt = 'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
  const artist = 'Navigation fixture artist';
  const album = 'Navigation fixture album';
  try {
    await page.addInitScript({ content: `(${installDesktopFixture.toString()})();localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('music'));localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('aiostreams-desktop-music-remember-v1','true');localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:'${yt}',kind:'youtube-music',url:'https://music.youtube.com/'}]));` });
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const music = page.locator('[data-page="music"]');
    const sections = music.getByRole('navigation', { name: 'Music sections' });
    await sections.getByRole('button', { name: 'Search', exact: true }).click();
    await music.getByRole('textbox', { name: 'Search music', exact: true }).fill('Native fixture track');
    await music.getByRole('button', { name: 'Search', exact: true }).last().click();
    const searchTrack = music.locator('.tsugi-search-track-line').filter({ hasText: 'Native fixture track' });
    await music.locator('[data-ui="music-track-row"]').filter({hasText:'Native fixture track'}).first().click();
    await page.waitForFunction(() => window.__readerFixture.nativeMessages.some(message => message.type === 'music-audio-load'));
    await searchTrack.getByRole('button', { name: 'Queue actions', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Go to artist: ' + artist, exact: true }).click();
    const detail = music.locator('[data-ui="music-collection-workspace"]');
    const filter = detail.getByRole('combobox', { name: 'Filter releases', exact: true });
    const discography = detail.getByRole('region', { name: 'Albums', exact: true });
    await filter.selectOption('album');
    await discography.getByRole('button', { name: 'Load more releases', exact: true }).click();
    await discography.getByRole('button', { name: /Additional fixture album/ }).waitFor();
    await discography.getByRole('button', { name: new RegExp(album) }).click();
    const trackFilter = detail.getByRole('textbox', { name: 'Find collection tracks', exact: true });
    await trackFilter.fill('Navigation track 1');
    await sections.getByRole('button', { name: 'Library', exact: true }).click();
    await detail.waitFor({ state: 'detached' });
    await music.getByRole('navigation', { name: 'Music location' }).getByRole('button', { name: 'Previous music view', exact: true }).click();
    await detail.getByRole('heading', { name: album, exact: true }).waitFor();
    assert.equal(await trackFilter.inputValue(), 'Navigation track 1');
    await detail.getByRole('button', { name: 'Back to artist', exact: true }).click();
    await discography.getByRole('button', { name: /Additional fixture album/ }).waitFor();
    assert.equal(await filter.inputValue(), 'album');
    await detail.getByRole('button', { name: 'Forward', exact: true }).click();
    await detail.getByRole('heading', { name: album, exact: true }).waitFor();
    await trackFilter.waitFor();
    assert.equal(await trackFilter.inputValue(), 'Navigation track 1');
    assert.equal(await page.evaluate(() => window.__readerFixture.nativeMessages.filter(message => message.type === 'music-audio-load').length), 1);
    console.log('PASS: outer navigation restores the nested artist and album stack, loaded releases and filters without restarting audio.');
  } finally { await page.close(); }
}
