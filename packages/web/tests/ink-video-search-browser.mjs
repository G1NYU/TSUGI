import assert from 'node:assert/strict';
import { join } from 'node:path';

export async function verifyInkVideoSearchBrowser({ browser, origin, installDesktopFixture, screenshotDir }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-GB' });
  page.setDefaultTimeout(20_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.addInitScript({ content: `(${installDesktopFixture.toString()})();localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('music'));localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('aiostreams-desktop-music-remember-v1','true');localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9',kind:'youtube-music',url:'https://music.youtube.com/'}]));` });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      if (url.origin === 'https://www.youtube.com' && url.pathname === '/embed/abcdefghijl')
        return route.fulfill({ contentType: 'text/html', body: '<html><body>Fixture video player</body></html>' });
      return route.abort();
    });
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const music = page.locator('[data-page="music"]');
    const rail = music.locator('[data-ui="tsugi-desktop-rail"]');
    await rail.getByRole('button', { name: 'Search', exact: true }).click();
    const musicSearch = music.getByRole('textbox', { name: 'Search music', exact: true });
    await musicSearch.fill('Fixture'); await musicSearch.press('Enter');
    await music.locator('[data-ui="music-track-row"]').filter({ hasText: 'Native fixture track' }).first().click();
    const nativeChanges = () => page.evaluate(() => window.__readerFixture.nativeMessages
      .filter(message => message.type === 'music-audio-load' ||
        message.type === 'music-audio-control' && (message.action === 'pause' || message.action === 'stop'))
      .map(message => [message.type, message.action, message.value, message.url]));
    await page.waitForFunction(() => window.__readerFixture.nativeMessages.some(message => message.type === 'music-audio-load'));
    const before = await nativeChanges();
    await rail.getByRole('button', { name: 'INK', exact: true }).click();
    const ink = music.locator('[data-ui="music-ink"]');
    const searchTrigger = music.locator('.oto-topbar').getByRole('button', { name: 'Search videos', exact: true });
    await searchTrigger.click();
    const dialog = page.getByRole('dialog', { name: 'Search videos', exact: true });
    const field = dialog.getByRole('searchbox', { name: 'Video title or artist' });
    assert.ok(await field.evaluate(node => document.activeElement === node), 'opening puts focus in the search field');
    assert.deepEqual(await field.evaluate(node=>[getComputedStyle(node).outlineStyle,getComputedStyle(node.parentElement).outlineWidth]),['none','2px'],
      'the keyboard focus is drawn once around the entire field');
    const paletteStyle = await dialog.evaluate(node => ({ top: node.getBoundingClientRect().top, pad: getComputedStyle(node).paddingLeft, on: node.hasAttribute('data-command-palette') }));
    assert.equal(paletteStyle.on,true,'INK uses the shared TSUGI search surface');
    assert.ok(paletteStyle.top >= 8 && paletteStyle.top <= 100 && paletteStyle.pad === '20px',JSON.stringify(paletteStyle));
    const fieldGeometry = await field.evaluate(input => {
      const row = input.closest('form').getBoundingClientRect();
      const visual = input.parentElement.getBoundingClientRect();
      const submit = input.closest('form').querySelector('[type=submit]').getBoundingClientRect();
      return { proportion: visual.width / row.width, gap:submit.left - visual.right, background:getComputedStyle(input).backgroundColor };
    });
    assert.ok(fieldGeometry.proportion > .75 && fieldGeometry.gap >= 6 && fieldGeometry.gap <= 12, JSON.stringify(fieldGeometry));
    assert.equal(fieldGeometry.background, 'rgba(0, 0, 0, 0)', 'the text input does not draw a second surface');
    const query = 'Specific artist • late DJ set';
    await field.fill(query); await field.press('Enter');
    const videoRow = dialog.getByRole('button', { name: 'Native fixture video', exact: true });
    await videoRow.waitFor();
    assert.equal(await dialog.locator('iframe').count(), 0, 'search does not launch a player');
    assert.deepEqual(await nativeChanges(), before, 'search does not interrupt or replace current music');
    const sent = await page.evaluate(term => window.__readerFixture.musicMetadataRequests
      .filter(r => r.value === 'videos\n' + term).map(r => r.operation), query);
    assert.deepEqual(sent, ['search-by'], 'the exact query uses the video-only provider operation');
    await page.setViewportSize({ width: 2048, height: 1124 });
    await videoRow.hover();
    if (screenshotDir) await page.screenshot({path:join(screenshotDir,'ink-video-search-wide-hover.png'),animations:'disabled'});
    await page.setViewportSize({ width: 440, height: 900 });
    assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'video search fits at compact width');
    if (screenshotDir) await page.screenshot({path:join(screenshotDir,'ink-video-search-compact.png'),animations:'disabled'});
    await videoRow.click();
    const frame = dialog.locator('iframe');
    assert.equal(await frame.getAttribute('src'), 'https://www.youtube.com/embed/abcdefghijl?autoplay=1&playsinline=1');
    assert.equal(await dialog.getByRole('link',{name:'Watch on YouTube'}).getAttribute('href'), 'https://www.youtube.com/watch?v=abcdefghijl');
    await dialog.frameLocator('iframe').getByText('Fixture video player').waitFor();
    const during = await nativeChanges();
    assert.deepEqual(during.slice(0, before.length), before);
    assert.deepEqual(during.slice(before.length).map(row => row.slice(0, 3)), [['music-audio-control', 'pause', 1]],
      'selecting an exact video pauses, but does not replace, the existing audio queue');
    await dialog.getByRole('button', { name: 'Close video', exact: true }).click();
    await frame.waitFor({ state: 'detached' });
    await field.focus();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.ok(await searchTrigger.evaluate(node => document.activeElement === node), 'closing returns focus to the header action');
    await ink.getByRole('heading', { name: 'On the air' }).waitFor();
    await ink.getByRole('heading', { name: 'Live sessions' }).waitFor();
    await ink.getByRole('heading', { name: 'Live DJ sets' }).waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS: INK video search, compact dialog, exact in-app embed and watch fallback, current audio preserved until selection, curated shelves unchanged.');
  } finally { await page.close(); }
}
