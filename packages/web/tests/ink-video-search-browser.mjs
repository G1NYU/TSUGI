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

    const readSearchTreatment = form => form.evaluate(node => {
      const field = node.querySelector('input');
      const outline = getComputedStyle(field.parentElement);
      const shell = getComputedStyle(node);
      const controls = [...node.querySelectorAll('input,button')];
      const rect = node.getBoundingClientRect();
      const bounds = controls.map(control => control.getBoundingClientRect());
      const submit = node.querySelector('[type=submit]');
      return {
        theme: [shell.backgroundColor, shell.borderColor, shell.borderRadius, shell.padding,
          outline.borderRadius, outline.outlineWidth, outline.outlineOffset, getComputedStyle(field).fontSize,
          getComputedStyle(field).fontFamily, getComputedStyle(submit).borderRadius, getComputedStyle(submit).backgroundColor],
        outline: getComputedStyle(field).outlineStyle,
        height: rect.height, width: rect.width,
        submitWidth: submit.getBoundingClientRect().width, submitHeight: submit.getBoundingClientRect().height,
        inBounds: bounds.every(box => box.left>=rect.left-.75 && box.right<=rect.right+.75 &&
          box.top>=rect.top-.75 && box.bottom<=rect.bottom+.75),
        fitsViewport: rect.left>=0 && rect.right<=innerWidth+.75,
      };
    });
    const themeSearchAt = async (width, height) => {
      await page.setViewportSize({width,height});
      await rail.getByRole('button',{name:'Anime Music',exact:true}).click();
      const anime = music.getByRole('region',{name:'Anime Music',exact:true});
      await anime.getByRole('tab',{name:'Videos',exact:true}).click();
      await anime.getByRole('button',{name:'Find anime themes',exact:true}).click();
      const field = anime.getByRole('searchbox',{name:'Search Videos',exact:true});
      await field.waitFor();
      await field.focus();
      const treatment = await readSearchTreatment(anime.locator('.screening-search:visible'));
      await page.keyboard.press('Escape');
      return treatment;
    };
    const themeWide = await themeSearchAt(2048,1124);
    const themeCompact = await themeSearchAt(440,900);
    await page.setViewportSize({width:2048,height:1124});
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
    const search = music.getByRole('region',{name:'INK',exact:true});
    const searchTrigger = search.getByRole('button', { name: 'Search videos', exact: true });
    await searchTrigger.click();
    const bar = search.getByRole('search', { name: 'Search videos', exact: true });
    const field = bar.getByRole('searchbox', { name: 'Video title or artist' });
    assert.ok(await field.evaluate(node => document.activeElement === node), 'opening puts focus in the search field');
    assert.equal(await page.getByRole('dialog',{name:'Search videos'}).count(),0,'INK search is inline, not a command dialog');
    assert.ok(await ink.getByRole('heading', { name: 'On the air' }).isVisible(), 'the guide is not obscured');
    const inkWide = await readSearchTreatment(bar);
    assert.deepEqual(inkWide.theme,themeWide.theme,'INK renders the actual Theme Videos field, tokens and circular arrow');
    assert.ok(Math.abs(inkWide.height-themeWide.height) <= .75 && inkWide.submitWidth === 44 && inkWide.submitHeight === 44,JSON.stringify({inkWide,themeWide}));
    assert.equal(inkWide.outline,'none','only the enclosing field draws a focus ring');
    assert.ok(inkWide.inBounds && inkWide.fitsViewport && inkWide.width <= 545,JSON.stringify(inkWide));
    const query = 'Specific artist • late DJ set';
    await field.fill(query); await field.press('Enter');
    const videoRow = search.getByRole('button', { name: 'Native fixture video', exact: true });
    await videoRow.waitFor();
    const [barBounds,resultBounds] = await Promise.all([bar.boundingBox(),videoRow.boundingBox()]);
    assert.ok(barBounds && resultBounds &&
      Math.abs(barBounds.x - resultBounds.x) < 1 && Math.abs(barBounds.width - resultBounds.width) < 1,
      'results align with the inline field rather than stretching across the entire workspace');
    assert.equal(await search.locator('iframe').count(), 0, 'search does not launch a player');
    assert.deepEqual(await nativeChanges(), before, 'search does not interrupt or replace current music');
    const sent = await page.evaluate(term => window.__readerFixture.musicMetadataRequests
      .filter(r => r.value === 'videos\n' + term).map(r => r.operation), query);
    assert.deepEqual(sent, ['search-by'], 'the exact query uses the video-only provider operation');
    const fallback = new URL(await search.getByRole('link',{name:'Search on YouTube'}).getAttribute('href'));
    assert.equal(fallback.origin,'https://www.youtube.com');
    assert.equal(fallback.searchParams.get('search_query'),query);
    await page.setViewportSize({ width: 2048, height: 1124 });
    await videoRow.hover();
    const resultArrow = videoRow.locator(':scope > svg');
    await resultArrow.evaluate(node => Promise.all(node.getAnimations().map(anim => anim.finished.catch(() => {}))));
    assert.equal(await resultArrow.evaluate(node => getComputedStyle(node).translate), '2px', 'only the result arrow gives restrained hover feedback');
    if (screenshotDir) await page.screenshot({path:join(screenshotDir,'ink-video-search-wide-hover.png'),animations:'disabled'});
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.equal(await resultArrow.evaluate(node => getComputedStyle(node).translate), 'none', 'reduced motion drops result movement while keeping the hover state');
    assert.notEqual(await videoRow.evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)');
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.setViewportSize({ width: 440, height: 900 });
    await field.focus();
    const inkCompact = await readSearchTreatment(bar);
    assert.deepEqual(inkCompact.theme,themeCompact.theme,'compact INK still matches Theme Videos styling');
    assert.ok(inkCompact.inBounds && inkCompact.fitsViewport && Math.abs(inkCompact.height-themeCompact.height) <= .75,JSON.stringify(inkCompact));
    assert.ok(await search.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'search and results fit at compact width');
    if (screenshotDir) await page.screenshot({path:join(screenshotDir,'ink-video-search-compact.png'),animations:'disabled'});
    await videoRow.click();
    const frame = search.locator('iframe');
    assert.equal(await frame.getAttribute('src'), 'https://www.youtube.com/embed/abcdefghijl?autoplay=1&playsinline=1');
    assert.equal(await search.getByRole('link',{name:'Watch on YouTube'}).getAttribute('href'), 'https://www.youtube.com/watch?v=abcdefghijl');
    await search.frameLocator('iframe').getByText('Fixture video player').waitFor();
    const during = await nativeChanges();
    assert.deepEqual(during.slice(0, before.length), before);
    assert.deepEqual(during.slice(before.length).map(row => row.slice(0, 3)), [['music-audio-control', 'pause', 1]],
      'selecting an exact video pauses, but does not replace, the existing audio queue');
    await search.getByRole('button', { name: 'Close video', exact: true }).click();
    await frame.waitFor({ state: 'detached' });
    assert.ok(await videoRow.evaluate(node => document.activeElement === node), 'closing the video returns focus to its result');
    await field.focus();
    await page.keyboard.press('Escape');
    await bar.waitFor({ state: 'detached' });
    assert.ok(await searchTrigger.evaluate(node => document.activeElement === node), 'closing returns focus to the header action');
    await page.keyboard.press('Enter');
    assert.equal(await field.inputValue(),query);
    await bar.getByRole('button',{name:'Close video search',exact:true}).click();
    await bar.waitFor({state:'detached'});
    assert.ok(await searchTrigger.evaluate(node => document.activeElement === node), 'closing with the X also returns focus');
    await ink.getByRole('heading', { name: 'On the air' }).waitFor();
    await ink.getByRole('heading', { name: 'Live sessions' }).waitFor();
    await ink.getByRole('heading', { name: 'Live DJ sets' }).waitFor();
    await page.setViewportSize({width:2048,height:1124});
    const programmes = ink.getByRole('group',{name:'Session programmes',exact:true});
    const programmeChoices = programmes.getByRole('button');
    const first = programmeChoices.first(), second = programmeChoices.nth(1);
    const indicator = programmes.locator('.tsugi-selection-glide[data-ready]');
    await indicator.waitFor();
    const indicatorX = () => indicator.evaluate(node => new DOMMatrix(getComputedStyle(node).transform).m41);
    const start = await indicatorX();
    const end = await second.evaluate(node => node.offsetLeft);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Animation.enable');
    await cdp.send('Animation.setPlaybackRate',{playbackRate:.1});
    try {
      await second.click();
      assert.equal(await second.getAttribute('aria-pressed'),'true','programme selection takes effect immediately');
      await page.waitForFunction(([from,to]) => {
        const node = document.querySelector('[data-ink-shelf="sessions"] .tsugi-selection-glide');
        if (!node) return false;
        const x = new DOMMatrix(getComputedStyle(node).transform).m41;
        return x > from+2 && x < to-2;
      },[start,end]);
      await second.press('ArrowLeft');
      assert.equal(await first.getAttribute('aria-pressed'),'true','keyboard reverses to the previous programme');
      assert.ok(await indicatorX() < end,'reversing mid-glide does not jump to the rejected endpoint');
      assert.ok(await first.evaluate(el=>document.activeElement===el),'programme arrow navigation carries focus');
      await page.emulateMedia({reducedMotion:'reduce'});
      await second.press('Enter');
      assert.ok(Math.abs((await indicatorX())-end)<1,'the selected underline updates without a glide in Reduced Motion');
    } finally {
      await cdp.send('Animation.setPlaybackRate',{playbackRate:1});
      await cdp.send('Animation.disable');
      await page.emulateMedia({reducedMotion:'no-preference'});
    }
    assert.deepEqual(errors, []);
    console.log('PASS: INK matches the inline Theme Videos search at 2048 and 440 px, with exact in-app embed and watch fallback, current audio preserved until selection, curated shelves unchanged.');
  } finally { await page.close(); }
}
