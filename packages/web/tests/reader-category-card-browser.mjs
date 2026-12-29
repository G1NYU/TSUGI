import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';

export async function verifyReaderCategoryCardBrowser({ browser, origin, installDesktopFixture, screenshotDir }) {
  const page = await browser.newPage({ viewport: { width: 2048, height: 1124 }, locale: 'en-GB', reducedMotion: 'reduce' });
  page.setDefaultTimeout(20_000);
  const title = 'Reincarnation';
  const compactTitle = 'JourneysAcrossFrontiersAndForgottenCitiesWithConstellationsAndUnfinishedLetters';
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.addInitScript({ content: '(' + installDesktopFixture.toString() + ')();(' + ((primary, long) => {
      if (window.top !== window) return;
      localStorage.setItem('tsugi-startup-area-v1', JSON.stringify('read'));
      localStorage.setItem('tsugi-onboarding-complete-v1', 'true');
      const fixture = window.__readerFixture;
      fixture.installed = true;
      fixture.categorySequence = 2;
      fixture.categories = [{ id: 1, name: primary, order: 1 }, { id: 2, name: long, order: 2 }];
    }).toString() + ')(' + JSON.stringify(title) + ',' + JSON.stringify(compactTitle) + ');' });
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const read = page.locator('[data-page="read"]');
    const rail = read.getByRole('navigation', { name: 'Reading sections' });
    const categoryRail = rail.getByRole('button', { name: 'Categories', exact: true });
    // Initial renderer load and both native fixture snapshots must be ready.
    // Keep ordinary interaction timeouts unchanged; only cold startup gets
    // the same bounded readiness window as the other desktop QA surfaces.
    await read.getByRole('button', { name: /^Tsugi Original Fixture/ }).first().waitFor({ timeout: 60_000 });
    try {
      await page.waitForFunction(() => window.__readerFixture.requests.some(action => action.kind === 'categories') &&
        document.querySelector('[data-page=read] [aria-label=Categories]:not([disabled])'), undefined, { timeout: 60_000 });
    } catch (error) {
      console.error('Category fixture startup state', await page.evaluate(() => ({
        requests: window.__readerFixture?.requests.map(action => action.kind),
        railDisabled: document.querySelector('[data-page=read] [aria-label=Categories]')?.disabled,
        alert: document.querySelector('[data-page=read] [role=alert]')?.textContent,
      })).catch(() => undefined));
      throw error;
    }
    await categoryRail.click();
    const categoryList = read.getByRole('navigation', { name: 'Custom categories' });
    const category = categoryList.getByRole('button', { name: /^Reincarnation/ });
    const long = categoryList.getByRole('button', { name: /^JourneysAcrossFrontiers/ });
    const hero = read.locator('.tsugi-reading-header h1');
    assert.equal(await read.locator('[data-ui="yomi-editorial-banner"]').count(),0,'category management has no redundant banner');
    await category.waitFor();
    assert.ok(await page.evaluate(async () => (await document.fonts.load('800 48px "Outfit"')).some(font => font.status === 'loaded')), 'the bundled Outfit cut loaded');
    const layout = node => node.evaluate(card => {
      const copy = card.querySelector('.yomi-category-copy');
      const heading = copy.querySelector('strong');
      const cardRect = card.getBoundingClientRect();
      const bounds = heading.getBoundingClientRect();
      const covers = card.querySelector('.yomi-cover-stack').getBoundingClientRect();
      const style = getComputedStyle(heading);
      return {
        family: style.fontFamily, size: parseFloat(style.fontSize), weight: Number(style.fontWeight),
        centerError: Math.abs((bounds.left + bounds.right - cardRect.left - cardRect.right) / 2),
        wrapped: bounds.height > parseFloat(style.lineHeight) * 1.5,
        insideCard: bounds.left >= cardRect.left && bounds.right <= cardRect.right &&
          bounds.top >= cardRect.top && bounds.bottom <= cardRect.bottom,
        coverClearance: covers.height === 0 || covers.top >= copy.getBoundingClientRect().bottom + 4,
      };
    });
    const wide = await layout(category);
    assert.match(wide.family, /Outfit/);
    assert.ok(wide.size >= 44 && wide.weight >= 700 && wide.centerError < 1.5 && wide.insideCard);
    assert.equal(await category.locator('img.yomi-category-art').getAttribute('src'), await page.locator('html').getAttribute('data-edition')==='kai'?'/design/gradients/browse.webp':'/design/shared/hero-neon.webp');
    // The existing shared design system sets Outfit for both Reader display
    // headings and category cards. Their weight, not an unrelated family,
    // distinguishes the category artwork from the surrounding workspace.
    const heroType = await hero.evaluate(node => ({family:getComputedStyle(node).fontFamily, weight:Number(getComputedStyle(node).fontWeight)}));
    assert.equal(heroType.family, wide.family, 'Reader display headings share the existing Outfit family');
    assert.ok(heroType.weight <= wide.weight, 'category cards retain their display weight');
    if (screenshotDir) await category.screenshot({ path: join(screenshotDir, 'reader-category-card-wide.png'), animations: 'disabled' });

    await page.setViewportSize({ width: 390, height: 870 });
    const compact = await layout(long);
    assert.ok(compact.size > 30 && compact.centerError < 1.5 && compact.insideCard && compact.wrapped, 'long category names wrap inside a narrow card');
    if (screenshotDir) await long.screenshot({ path: join(screenshotDir, 'reader-category-card-compact.png'), animations: 'disabled' });
    await category.focus();
    await page.keyboard.press('Tab');
    assert.ok(await long.evaluate(el => document.activeElement === el), 'Tab advances to the next category card');
    assert.equal(await long.evaluate(el => getComputedStyle(el).outlineStyle), 'solid', 'keyboard focus is visible');
    await page.keyboard.press('Enter');
    await read.getByRole('heading', { name: compactTitle, exact: true }).waitFor();
    assert.equal(await long.getAttribute('aria-current'), 'page');
    await read.getByRole('checkbox', { name: 'Tsugi Original Fixture', exact: true }).check();
    await long.locator('.yomi-cover-stack .tsugi-manga-cover').waitFor();
    assert.ok((await layout(long)).coverClearance, 'decorative cover art stays below the long title and count');
    // Bulk selection must touch the exact saved title, not a title string or
    // the already-assigned row. Undo reverses only the confirmed new member.
    await page.evaluate(() => window.__readerFixture.enableCategoryBulkFixture());
    await rail.getByRole('button', { name: 'Categories', exact: true }).click();
    await read.getByRole('checkbox', { name: 'Bulk Other Fixture', exact: true }).waitFor();
    await read.getByRole('button', { name: 'Select titles', exact: true }).click();
    await read.getByRole('button', { name: 'Select matching titles', exact: true }).click();
    await read.getByRole('status').filter({ hasText: '2 selected' }).waitFor();
    await read.getByRole('button', { name: 'Add selected to shelf', exact: true }).click();
    await read.getByRole('button', { name: 'Undo', exact: true }).waitFor();
    let changes = await page.evaluate(() => window.__readerFixture.requests.filter(a => a.kind === 'assign-category').map(a=>[a.mangaId,a.categoryId,a.assigned]));
    assert.deepEqual(changes, [[1,2,true],[3,2,true]]);
    await read.getByRole('button', { name: 'Undo', exact: true }).click();
    await page.waitForFunction(() => window.__readerFixture.requests.filter(a => a.kind === 'assign-category').length === 3);
    await read.getByRole('checkbox', { name: 'Bulk Other Fixture', exact: true }).waitFor();
    changes = await page.evaluate(() => window.__readerFixture.requests.filter(a => a.kind === 'assign-category').map(a=>[a.mangaId,a.categoryId,a.assigned]));
    assert.deepEqual(changes, [[1,2,true],[3,2,true],[3,2,false]]);
    assert.equal(await read.getByRole('checkbox', { name: 'Tsugi Original Fixture', exact: true }).isChecked(), true);
    await read.getByRole('button', { name: 'Open shelf', exact: true }).click();
    await read.getByRole('button', { name: /^Tsugi Original Fixture/ }).waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS: Category cards center their loaded Outfit titles, wrap long names at 390px, preserve artwork and keep the keyboard shelf flow.');
  } finally { await page.close(); }
}

// Functional pages must start at their controls rather than a second editorial title.
export async function verifyReaderFunctionalCopyBrowser({ browser, origin, installDesktopFixture, screenshotDir }) {
  const page = await browser.newPage({ viewport: { width: 2048, height: 1124 }, locale: 'en-GB', reducedMotion: 'reduce' });
  page.setDefaultTimeout(20_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.addInitScript({ content: '(' + installDesktopFixture.toString() + ')();(' + (() => {
      if (window.top !== window) return;
      localStorage.setItem('tsugi-startup-area-v1', JSON.stringify('read'));
      localStorage.setItem('tsugi-onboarding-complete-v1', 'true');
      window.__readerFixture.installed = true;
    }).toString() + ')();' });
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const read = page.locator('[data-page="read"]');
    const rail = read.getByRole('navigation', { name: 'Reading sections' });
    await read.getByRole('button', { name: /^Tsugi Original Fixture/ }).first().waitFor({ timeout: 60_000 });
    for (const width of [2048, 440]) {
      await page.setViewportSize({width,height:900});
      for (const [tab,heading,action] of [['Chapter updates','New chapters','Check for chapters'],['History','Recently read chapters','Refresh feed']]) {
        await rail.getByRole('button', { name: tab, exact: true }).click();
        await read.getByRole('heading', { name: tab, exact: true }).waitFor();
        await read.getByRole('heading', { name: heading, exact: true }).waitFor();
        await read.getByRole('button', { name: action, exact: true }).waitFor();
        assert.equal(await read.locator('[data-ui="yomi-editorial-banner"]').count(),0,tab+' has no decorative text or artwork banner');
        assert.equal(await read.getByText('Your reading space',{exact:true}).count(),0);
        const title=await read.getByRole('heading',{name:tab,exact:true}).boundingBox();
        const section=await read.getByRole('heading',{name:heading,exact:true}).boundingBox();
        assert.ok(section.y-title.y-title.height<160,tab+' content starts near the page title');
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),tab+' fits the viewport');
        if(screenshotDir) {
          await mkdir(screenshotDir,{recursive:true});
          await page.screenshot({path:join(screenshotDir,'reader-'+(tab==='History'?'history':'updates')+'-functional-'+width+'.png'),animations:'disabled'});
        }
      }
    }
    assert.deepEqual(errors,[]);
    console.log('PASS: chapter updates and history begin with functional controls, no decorative banners or redundant tagline, across desktop and compact sizes.');
  } finally { await page.close(); }
}
