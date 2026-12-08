import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

export async function verifyAnimeMusicBrowser({ browser, origin, installDesktopFixture, screenshotDir }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-GB' });
  page.setDefaultTimeout(20_000);
  const yt = 'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
  const theme = (id, type, title) => ({ id, type, sequence: 1, song: { title, artists: [{ name: 'Theme artist' }] } });
  const calls = [];
  try {
    await page.addInitScript({ content: `(${installDesktopFixture.toString()})();localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('music'));localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('aiostreams-desktop-music-remember-v1','true');localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:'${yt}',kind:'youtube-music',url:'https://music.youtube.com/'}]));` });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      if (url.origin !== 'https://api.animethemes.moe') return route.abort();
      calls.push(url.searchParams.get('q'));
      assert.equal(url.pathname, '/anime/');
      assert.equal(url.searchParams.get('include'), 'animethemes.song.artists');
      const headers = { 'access-control-allow-origin': '*' };
      if (url.searchParams.get('q') === 'Blocked test') return route.fulfill({ status:403, headers });
      return route.fulfill({ headers, json: { anime: [
        { id:10, name:'Twin Anime', year:2020, season:'Spring', animethemes:[theme(1,'OP','First opening'), theme(2,'ED','First ending')] },
        { id:11, name:'Twin Anime', year:2024, season:'Fall', animethemes:[theme(1,'OP','Second opening')] },
      ], meta: { last_page:1 } } });
    });
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const music = page.locator('[data-page="music"]');
    const rail = music.getByRole('navigation', { name:'Music sections' });
    const catalogue = music.getByRole('region', {name:'Anime theme catalogue'});
    await rail.getByRole('button', { name:'Anime Music', exact:true }).click();
    await catalogue.getByRole('heading', { name:'Opening and ending themes', exact:true }).waitFor();
    assert.deepEqual(calls, [], 'entry and Discover trigger no background catalogue request');
    await catalogue.getByLabel('Anime title',{exact:true}).fill('Twin Anime');
    await catalogue.getByRole('button', {name:'Search themes',exact:true}).click();
    const results = catalogue.getByRole('list', {name:'Anime results',exact:true});
    await results.getByRole('button', {name:/Twin Anime Fall 2024/}).click();
    await catalogue.getByText('Second opening',{exact:true}).waitFor();
    assert.equal(await catalogue.getByText('First opening',{exact:true}).count(),0);
    await results.getByRole('button', {name:/Twin Anime Spring 2020/}).click();
    await catalogue.getByRole('button', {name:'Endings',exact:true}).click();
    assert.equal(await catalogue.getByText('First opening',{exact:true}).count(),0);
    await catalogue.getByRole('button',{name:'Save theme: First ending',exact:true}).click();
    if (screenshotDir) {
      await mkdir(screenshotDir, { recursive:true });
      await page.screenshot({path:join(screenshotDir,'anime-music-catalogue.png'),animations:'disabled'});
    }
    await catalogue.getByRole('button',{name:/Saved themes/}).click();
    await catalogue.getByText('First ending',{exact:true}).waitFor();
    await page.setViewportSize({width:390,height:900});
    assert.ok(await catalogue.evaluate(el=>el.clientWidth+1>=el.scrollWidth),'theme columns fit at narrow width');
    if (screenshotDir) await page.screenshot({path:join(screenshotDir,'anime-music-saved-narrow.png'),animations:'disabled'});
    await page.reload({waitUntil:'domcontentloaded'});
    await rail.getByRole('button', { name:'Anime Music', exact:true }).click();
    await catalogue.getByRole('button',{name:/Saved themes/}).click();
    await catalogue.getByText('First ending',{exact:true}).waitFor();
    await catalogue.getByRole('button',{name:'Find in music source',exact:true}).click();
    await music.getByRole('heading',{name:'Search music',exact:true}).waitFor();
    assert.equal(await music.getByRole('textbox',{name:'Search music',exact:true}).inputValue(),'Theme artist First ending');
    assert.equal(await page.evaluate(()=>window.__readerFixture.nativeMessages.filter(m=>m.type==='music-audio-load').length),0);
    await music.getByRole('button',{name:'Previous music view',exact:true}).click();
    await catalogue.getByText('First ending',{exact:true}).waitFor();
    await catalogue.getByLabel('Anime title',{exact:true}).fill('Blocked test');
    await catalogue.getByRole('button',{name:'Search themes',exact:true}).click();
    await catalogue.getByText(/AnimeThemes is unavailable right now/).waitFor();
    await catalogue.getByRole('button',{name:/Saved themes/}).click();
    await catalogue.getByText('First ending',{exact:true}).waitFor();
    assert.deepEqual(calls,['Twin Anime','Blocked test']);
    console.log('PASS: Anime Music is opt-in; distinct editions, OP/ED filters, saved themes, search-only handoff, Back and blocked-catalogue fallback.');
  } finally { await page.close(); }
}
