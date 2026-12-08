import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

export async function verifyAnimeMusicBrowser({ browser, origin, installDesktopFixture, screenshotDir }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-GB', reducedMotion: 'reduce' });
  page.setDefaultTimeout(45_000);
  const yt = 'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
  const theme = (id, type, title, sequence = 1) => ({ id, type, sequence, song: { title, artists: [{ name: 'Theme artist' }] } });
  const calls = [];
  let charts = 0, browse = 0, shouldFail = false;
  let releaseFirstBrowse;
  const firstBrowse = new Promise(resolve => { releaseFirstBrowse = resolve; });
  try {
    await page.addInitScript({ content: `(${installDesktopFixture.toString()})();localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('music'));localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('aiostreams-desktop-music-remember-v1','true');localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:'${yt}',kind:'youtube-music',url:'https://music.youtube.com/'}]));` });
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      const headers = { 'access-control-allow-origin': '*' };
      if (url.origin === 'https://itunes.apple.com') {
        charts++;
        assert.equal(url.pathname, '/jp/rss/topsongs/limit=10/genre=29/json');
        if (shouldFail) return route.fulfill({ status:503, headers });
        const rows = ['After the rain','Blue overture','Motion picture','Quiet ending','A fifth song'].map((title,i) => {
          const id = String(116 + i);
          return { id:{label:`https://music.apple.com/jp/album/song/987?i=${id}`,attributes:{'im:id':id}},
            'im:name':{label:title}, 'im:artist':{label:'Chart artist'}, category:{attributes:{'im:id':'29'}} };
        });
        return route.fulfill({ headers, json:{feed:{entry:rows}} });
      }
      if (url.origin !== 'https://api.animethemes.moe') return route.abort();
      assert.equal(url.pathname, '/anime/');
      assert.equal(url.searchParams.get('include'), 'animethemes.song.artists');
      const q = url.searchParams.get('q');
      if (!q) {
        browse++;
        if (shouldFail) return route.fulfill({ status:403, headers });
        if (browse === 1) await firstBrowse;
        assert.equal(url.searchParams.get('sort'), '-year,-id');
        const nextPage = url.searchParams.get('page[number]') === '2';
        return route.fulfill({ headers, json:{ anime: [
          { id: nextPage ? 7 : 6, name: nextPage ? 'Following series' : 'New season anime', year:2026, season:'Fall',
            animethemes: nextPage
              ? [theme(19,'OP','Another opening'),theme(20,'ED','Another ending')]
              : [theme(3,'OP','The start of something'),theme(4,'OP','Signals at dawn',2),theme(5,'OP','An outer orbit',3),theme(6,'ED','Closing credits'),theme(7,'ED','Leave the lights on',2),theme(8,'ED','Fin',3)] },
        ], meta:{last_page:2} } });
      }
      calls.push(q);
      if (q === 'Blocked test') return route.fulfill({ status:403, headers });
      return route.fulfill({ headers, json: { anime: [
        { id:10, name:'Twin Anime', year:2020, season:'Spring', animethemes:[theme(1,'OP','First opening'), theme(2,'ED','First ending')] },
        { id:11, name:'Twin Anime', year:2024, season:'Fall', animethemes:[theme(1,'OP','Second opening')] },
      ], meta: { last_page:1 } } });
    });
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const music = page.locator('[data-page="music"]');
    const rail = music.getByRole('navigation', { name:'Music sections' });
    const catalogue = music.getByRole('region', {name:'Anime theme catalogue'});
    const jump = catalogue.getByRole('navigation',{name:'Anime Music on this page'});
    const chart = catalogue.getByRole('region',{name:'Popular anime songs'});
    const openings = catalogue.getByRole('region',{name:'Openings',exact:true});
    const endings = catalogue.getByRole('region',{name:'Endings',exact:true});
    const saved = catalogue.getByRole('region',{name:'Saved themes',exact:true});
    await rail.getByRole('button', { name:'Anime Music', exact:true }).waitFor();
    assert.deepEqual([browse,charts,calls.length], [0,0,0], 'Discover never triggers anime catalogue or chart requests');
    await rail.getByRole('button', { name:'Anime Music', exact:true }).click();
    await openings.getByText('Tank!',{exact:true}).waitFor();
    await endings.getByText('Shiki no Uta',{exact:true}).waitFor();
    assert.equal(await openings.getByRole('button',{name:'Save theme: Tank!',exact:true}).count(),0,'editorial choices do not manufacture save IDs');
    releaseFirstBrowse();
    await chart.getByRole('link',{name:'After the rain',exact:true}).waitFor();
    await openings.getByText('The start of something',{exact:true}).waitFor();
    await endings.getByText('Closing credits',{exact:true}).waitFor();
    assert.equal(await chart.getByRole('link',{name:'After the rain',exact:true}).getAttribute('href'),'https://music.apple.com/jp/album/song/987?i=116');
    assert.deepEqual(await chart.getByRole('listitem').locator('.oto-anime-rank').allTextContents(),['01','02','03','04']);
    if (screenshotDir) await mkdir(screenshotDir,{recursive:true});
    for (const width of [1440,1024,768,390]) {
      await page.setViewportSize({width,height:900});
      if (screenshotDir) await page.screenshot({path:join(screenshotDir,`anime-music-catalogue-${width}.png`),animations:'disabled'});
      const layout = await catalogue.evaluate(el => {
        const rect = el.getBoundingClientRect();
        return { width: el.clientWidth, scroll: el.scrollWidth, overflowing: [...el.querySelectorAll('*')].filter(n => n.getBoundingClientRect().right > rect.right + 1).map(n => n.className).slice(0,12) };
      });
      assert.ok(layout.width + 1 >= layout.scroll,`category and chart columns fit at ${width}px: ${JSON.stringify(layout)}`);
      const viewport = await catalogue.evaluate(el => {
        const spot = el.querySelector('.oto-anime-spotlight').getBoundingClientRect();
        const chart = el.querySelector('.oto-anime-chart').getBoundingClientRect();
        return { sideBySide: spot.right <= chart.left + 1, stacked: spot.bottom <= chart.top + 1 };
      });
      assert.ok(width === 1440 ? viewport.sideBySide : (viewport.sideBySide || viewport.stacked), 'feature never overlaps the chart');
    }
    await page.setViewportSize({width:1440,height:900});
    await chart.getByRole('button',{name:'Show chart'}).click();
    await chart.getByRole('link',{name:'A fifth song',exact:true}).waitFor();
    await chart.getByRole('button',{name:'Show fewer'}).click();
    await catalogue.getByRole('button',{name:'Next series',exact:true}).click();
    await openings.getByText('Another opening',{exact:true}).waitFor();
    await catalogue.getByRole('button',{name:'Previous series',exact:true}).click();
    await openings.getByText('The start of something',{exact:true}).waitFor();
    await jump.getByRole('button',{name:'Search by series',exact:true}).focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(()=>document.activeElement?.id),'anime-theme-query','series shortcut focuses the real field');
    await catalogue.getByLabel('Anime title',{exact:true}).fill('Twin Anime');
    await catalogue.getByRole('button', {name:'Search themes',exact:true}).click();
    const results = catalogue.getByRole('list', {name:'Anime results',exact:true});
    const songs = catalogue.getByRole('list',{name:'Theme songs',exact:true});
    await results.getByRole('button', {name:/Twin Anime Fall 2024/}).click();
    await songs.getByText('Second opening',{exact:true}).waitFor();
    assert.equal(await songs.getByText('First opening',{exact:true}).count(),0);
    await results.getByRole('button', {name:/Twin Anime Spring 2020/}).click();
    await catalogue.getByRole('group',{name:'Theme types'}).getByRole('button', {name:'Endings',exact:true}).click();
    assert.equal(await songs.getByText('First opening',{exact:true}).count(),0);
    await songs.getByRole('button',{name:'Save theme: First ending',exact:true}).click();
    await jump.getByRole('button',{name:/Saved themes/}).click();
    await saved.getByText('First ending',{exact:true}).waitFor();
    if (screenshotDir) {
      await page.setViewportSize({width:390,height:900});
      await saved.getByText('First ending',{exact:true}).scrollIntoViewIfNeeded();
      await page.screenshot({path:join(screenshotDir,'anime-music-saved-narrow.png'),animations:'disabled'});
    }
    await page.setViewportSize({width:1440,height:900});
    await page.reload({waitUntil:'domcontentloaded'});
    await rail.getByRole('button', { name:'Anime Music', exact:true }).click();
    await openings.getByText('The start of something',{exact:true}).waitFor();
    await chart.getByRole('link',{name:'After the rain',exact:true}).waitFor();
    await jump.getByRole('button',{name:/Saved themes/}).click();
    await saved.getByText('First ending',{exact:true}).waitFor();
    await saved.getByRole('button',{name:'Find in music source: First ending',exact:true}).click();
    await music.getByRole('heading',{name:'Search music',exact:true}).waitFor();
    assert.equal(await music.getByRole('textbox',{name:'Search music',exact:true}).inputValue(),'Theme artist First ending');
    assert.equal(await page.evaluate(()=>window.__readerFixture.nativeMessages.filter(m=>m.type==='music-audio-load').length),0);
    await music.getByRole('button',{name:'Previous music view',exact:true}).click();
    await saved.getByText('First ending',{exact:true}).waitFor();
    await catalogue.getByLabel('Anime title',{exact:true}).fill('Blocked test');
    await catalogue.getByRole('button',{name:'Search themes',exact:true}).click();
    await catalogue.getByText(/AnimeThemes is unavailable right now/).waitFor();
    await saved.getByText('First ending',{exact:true}).waitFor();
    assert.deepEqual(calls,['Twin Anime','Blocked test']);
    shouldFail = true;
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    await rail.getByRole('button', { name:'Anime Music', exact:true }).click();
    await chart.getByText('The iTunes chart is unavailable right now.',{exact:true}).waitFor();
    await catalogue.getByText(/The AnimeThemes catalogue is unavailable/).waitFor();
    await catalogue.getByRole('heading',{name:'Tank!',exact:true}).waitFor();
    await openings.getByText('Peace Sign',{exact:true}).waitFor();
    await endings.getByText('The Real Folk Blues',{exact:true}).waitFor();
    assert.match(await endings.getByRole('link',{name:'Theme credit',exact:true}).first().getAttribute('href'), /^https:\/\/www\.milanrecords\.com\//);
    await saved.getByText('First ending',{exact:true}).waitFor();
    await page.setViewportSize({width:390,height:900});
    assert.equal(await catalogue.locator('.oto-anime-record').isVisible(),false,'the chart failure does not reserve a hero for its missing art');
    assert.ok(await catalogue.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'provider failure fits the compact view');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-music-unavailable-390.png'),animations:'disabled'});
    await page.setViewportSize({width:1440,height:900});
    shouldFail = false;
    await chart.getByRole('button',{name:'Retry chart',exact:true}).click();
    await chart.getByRole('link',{name:'After the rain',exact:true}).waitFor();
    await catalogue.getByRole('button',{name:'Retry themes',exact:true}).click();
    await openings.getByText('The start of something',{exact:true}).waitFor();
    assert.deepEqual([browse,charts],[6,4],'only entering Anime Music, paging, and explicit retries request providers');
    console.log('PASS: Anime Music category-first layout, attributed chart, browse pages, exact series selection, keyboard jump, saves, search-only handoff, Back and independent provider fallbacks.');
  } catch (error) {
    if (screenshotDir) await page.screenshot({path:join(screenshotDir,'anime-music-failure.png')}).catch(()=>undefined);
    throw error;
  } finally { releaseFirstBrowse?.(); await page.close(); }
}
