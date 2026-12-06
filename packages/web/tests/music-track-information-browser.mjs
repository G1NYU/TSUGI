import assert from 'node:assert/strict';

export async function verifyMusicTrackInformationBrowser({ browser, origin, installDesktopFixture }) {
  const page = await browser.newPage({ viewport: { width: 440, height: 900 }, locale: 'en-GB' });
  page.setDefaultTimeout(20_000);
  const yt = 'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
  try {
    await page.addInitScript({ content: `(${installDesktopFixture.toString()})();localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('music'));localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('aiostreams-desktop-music-remember-v1','true');localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:'${yt}',kind:'youtube-music',url:'https://music.youtube.com/'}]));` });
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const music = page.locator('[data-page="music"]');
    await music.getByRole('navigation', { name: 'Music sections' }).getByRole('button', { name: 'Search', exact: true }).click();
    await music.getByRole('textbox', { name: 'Search music', exact: true }).fill('Native fixture track');
    await music.getByRole('button', { name: 'Search', exact: true }).last().click();
    await music.locator('[data-ui="music-track-row"]').filter({hasText:'Native fixture track'}).first().click();
    await page.waitForFunction(() => window.__readerFixture.nativeMessages.some(message => message.type === 'music-audio-load'));
    const queueActions = music.locator('.tsugi-search-track-line').filter({ hasText: 'Native fixture track' }).getByRole('button', { name: 'Queue actions', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Track details', exact: true });
    const open = async () => {
      await queueActions.click();
      await page.getByRole('menuitem', { name: 'Track details', exact: true }).click();
      await dialog.waitFor();
    };
    await open();
    await dialog.getByText('Native fixture track', { exact: true }).waitFor();
    await dialog.getByText('Credited artists', { exact: true }).waitFor();
    await dialog.getByText('YouTube Music', { exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Navigation fixture album', exact: true }).waitFor();
    assert.equal(await dialog.getByText('Producer', { exact: true }).count(), 0, 'unprovided roles are not invented');
    const bounds = await dialog.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 440);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    await open();
    await dialog.getByRole('button', { name: 'Navigation fixture artist', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    await music.locator('[data-ui="music-collection-workspace"]').getByRole('heading', { name: 'Navigation fixture artist', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.__readerFixture.nativeMessages.filter(message => message.type === 'music-audio-load').length), 1);
    console.log('PASS: track details reports verified credits and source, fits compact Music, and opens the catalogue without changing audio.');
  } finally { await page.close(); }
}
