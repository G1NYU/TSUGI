import assert from 'node:assert/strict';

export async function verifyReaderResumeBrowser({ browser, origin, installDesktopFixture }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-GB' });
  page.setDefaultTimeout(20_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.addInitScript({ content: `(${installDesktopFixture.toString()})();window.__readerFixture?.enableExactResumeFixture();localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('read'));localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('tsugi-reader-preferences',JSON.stringify({mode:'single',resume:true}));` });
    await page.route('**/*', route => {
      const url = route.request().url();
      if (url.startsWith(origin + '/__tsugi_read/page/')) return route.fulfill({
        contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAYCAIAAAB8wupbAAAAHUlEQVR4nGOsqF3FQApgIkn1qIZRDaMaRjWQrAEA4jkBz8UryC4AAAAASUVORK5CYII=', 'base64'),
      });
      return url.startsWith(origin + '/') ? route.continue() : route.abort();
    });
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const read = page.locator('[data-page="read"]');
    await read.locator('.tsugi-manga-card').filter({ hasText: 'Tsugi Original Fixture' }).click();
    await read.getByRole('button', { name: 'Start or resume reading', exact: true }).click();
    const reader = page.locator('.tsugi-chapter-reader');
    await reader.getByText('Chapter 1 · Alternate', { exact: true }).waitFor();
    await reader.locator('[data-reader-page="2"] img').waitFor();
    assert.equal(await page.evaluate(() => window.__readerFixture.activeChapter.id), 13, 'resume exact saved scanlation, at its own page');
    await page.evaluate(() => { window.__readerFixture.invalidChapterPages = true; });
    await reader.getByRole('button', { name: 'Next chapter', exact: true }).click();
    await read.getByRole('alert').filter({ hasText: 'This chapter has no supported pages.' }).waitFor();
    await page.waitForFunction(() => document.activeElement?.dataset.readerChapterId === '13');
    assert.equal(await page.evaluate(() => window.__readerFixture.activeChapter), null, 'neither native session survives the failed switch');
    await page.evaluate(() => { window.__readerFixture.invalidChapterPages = false; });
    await page.keyboard.press('Enter');
    await reader.getByText('Chapter 1 · Alternate', { exact: true }).waitFor();
    await reader.locator('[data-reader-page="2"] img').waitFor();
    assert.equal(await page.evaluate(() => window.__readerFixture.activeChapter.id), 13);
    assert.deepEqual(errors, []);
    console.log('PASS: series resume uses the exact scanlation and page; a failed next chapter releases both sessions and returns to a keyboard-operable retry row.');
  } catch (error) {
    const active = await page.evaluate(() => ({
      chapter: window.__readerFixture?.activeChapter?.id,
      title: document.querySelector('.tsugi-chapter-toolbar')?.textContent,
      error: document.querySelector('[data-page="read"] [role="alert"]')?.textContent,
    })).catch(() => undefined);
    throw new Error('Exact resume fixture state: ' + JSON.stringify(active), { cause: error });
  } finally { await page.close(); }
}

export async function verifyReaderReturnScrollBrowser({ browser, origin, installDesktopFixture }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-GB' });
  page.setDefaultTimeout(20_000);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAYCAIAAAB8wupbAAAAHUlEQVR4nGOsqF3FQApgIkn1qIZRDaMaRjWQrAEA4jkBz8UryC4AAAAASUVORK5CYII=', 'base64');
  try {
    await page.addInitScript({ content: `(${installDesktopFixture.toString()})();window.__readerFixture?.enableScrollReturnFixture();localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('read'));localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('tsugi-reader-preferences',JSON.stringify({mode:'single'}));` });
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await page.route('**/__tsugi_read/page/*', route => route.fulfill({ contentType: 'image/png', body: png }));
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const read = page.locator('[data-page="read"]');
    await read.getByRole('button', { name: /Tsugi Original Fixture/ }).first().click();
    const target = read.locator('button[data-reader-chapter-id="145"]');
    await target.scrollIntoViewIfNeeded();
    await target.focus();
    const anchor = async () => target.evaluate(row => {
      const root = row.closest('.tsugi-reading-content');
      return { top: root.scrollTop, offset: row.getBoundingClientRect().top - root.getBoundingClientRect().top };
    });
    const saved = await anchor();
    assert.ok(saved.top > 600, 'the test starts well inside a long chapter list');
    await page.keyboard.press('Enter');
    const reader = page.locator('.tsugi-chapter-reader');
    await reader.getByText('Chapter 45 · Original', { exact: true }).waitFor();
    await reader.getByRole('button', { name: 'Chapters', exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.dataset.readerChapterId === '145');
    const restored = await anchor();
    assert.ok(Math.abs(saved.offset - restored.offset) <= 2,
      'Back restores the previous viewport anchor even if the height above the list changed: ' + JSON.stringify({ saved, restored }));
    assert.equal(await page.evaluate(() => window.__readerFixture.activeChapter), null);
    console.log('PASS: leaving a long chapter list preserves the viewport anchor and keyboard focus on return.');
  } finally { await page.close(); }
}
