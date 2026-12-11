import assert from 'node:assert/strict';
import { join } from 'node:path';

// Tiny three-second locally generated test media, not an actual show.
const mp4 = Buffer.from('AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAARSbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAC7gAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAA310cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAC7gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAACAAAAASAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAu4AAAQAAABAAAAAAL1bWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAwABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAACoG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAmBzdGJsAAAAwHN0c2QAAAAAAAAAAQAAALBhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAACAAEgBIAAAASAAAAAAAAAABFUxhdmM2MS4xOS4xMDEgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAANmF2Y0MBZAAK/+EAGWdkAAqs2Ul+IwEQAAADABAAAAMBAPEiWWABAAZo6+PLIsD9+PgAAAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAAACtUAAAAAAAAAGHN0dHMAAAAAAAAAAQAAABgAAAgAAAAAFHN0c3MAAAAAAAAAAQAAAAEAAADIY3R0cwAAAAAAAAAXAAAAAQAAEAAAAAABAAAoAAAAAAEAABAAAAAAAQAAAAAAAAABAAAIAAAAAAEAACgAAAAAAQAAEAAAAAABAAAAAAAAAAEAAAgAAAAAAQAAKAAAAAABAAAQAAAAAAEAAAAAAAAAAQAACAAAAAABAAAoAAAAAAEAABAAAAAAAQAAAAAAAAABAAAIAAAAAAEAACgAAAAAAQAAEAAAAAABAAAAAAAAAAEAAAgAAAAAAQAAIAAAAAACAAAIAAAAABxzdHNjAAAAAAAAAAEAAAABAAAAGAAAAAEAAAB0c3RzegAAAAAAAAAAAAAAGAAAAs4AAAANAAAADAAAAAwAAAAMAAAAEwAAAA4AAAAMAAAADAAAABMAAAAOAAAADAAAAAwAAAATAAAADgAAAAwAAAAMAAAAEwAAAA4AAAAMAAAADAAAABMAAAAOAAAADAAAABRzdGNvAAAAAAAAAAEAAASCAAAAYXVkdGEAAABZbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAAAAAsaWxzdAAAACSpdG9vAAAAHGRhdGEAAAABAAAAAExhdmY2MS43LjEwMwAAAAhmcmVlAAAEGG1kYXQAAAKtBgX//6ncRem95tlIt5Ys2CDZI+7veDI2NCAtIGNvcmUgMTY0IHIzMTA4IDMxZTE5ZjkgLSBILjI2NC9NUEVHLTQgQVZDIGNvZGVjIC0gQ29weWxlZnQgMjAwMy0yMDIzIC0gaHR0cDovL3d3dy52aWRlb2xhbi5vcmcveDI2NC5odG1sIC0gb3B0aW9uczogY2FiYWM9MSByZWY9MyBkZWJsb2NrPTE6MDowIGFuYWx5c2U9MHgzOjB4MTEzIG1lPWhleCBzdWJtZT03IHBzeT0xIHBzeV9yZD0xLjAwOjAuMDAgbWl4ZWRfcmVmPTEgbWVfcmFuZ2U9MTYgY2hyb21hX21lPTEgdHJlbGxpcz0xIDh4OGRjdD0xIGNxbT0wIGRlYWR6b25lPTIxLDExIGZhc3RfcHNraXA9MSBjaHJvbWFfcXBfb2Zmc2V0PS0yIHRocmVhZHM9MSBsb29rYWhlYWRfdGhyZWFkcz0xIHNsaWNlZF90aHJlYWRzPTAgbnI9MCBkZWNpbWF0ZT0xIGludGVybGFjZWQ9MCBibHVyYXlfY29tcGF0PTAgY29uc3RyYWluZWRfaW50cmE9MCBiZnJhbWVzPTMgYl9weXJhbWlkPTIgYl9hZGFwdD0xIGJfYmlhcz0wIGRpcmVjdD0xIHdlaWdodGI9MSBvcGVuX2dvcD0wIHdlaWdodHA9MiBrZXlpbnQ9MjUwIGtleWludF9taW49OCBzY2VuZWN1dD00MCBpbnRyYV9yZWZyZXNoPTAgcmNfbG9va2FoZWFkPTQwIHJjPWNyZiBtYnRyZWU9MSBjcmY9MjMuMCBxY29tcD0wLjYwIHFwbWluPTAgcXBtYXg9NjkgcXBzdGVwPTQgaXBfcmF0aW89MS40MCBhcT0xOjEuMDAAgAAAABlliIQAEv/+6Mn8yy1XSfPnlzQWnG7BwL+BAAAACUGaJGxBL/61wAAAAAhBnkJ4h/9EQQAAAAgBnmF0Q79GwAAAAAgBnmNqQ79GwQAAAA9BmmhJqEFomUwIJf/+tcEAAAAKQZ6GRREsP/9EQQAAAAgBnqV0Q79GwQAAAAgBnqdqQ79GwAAAAA9BmqxJqEFsmUwIJf/+tcAAAAAKQZ7KRRUsP/9EQQAAAAgBnul0Q79GwAAAAAgBnutqQ79GwAAAAA9BmvBJqEFsmUwII//+tcEAAAAKQZ8ORRUsP/9EQQAAAAgBny10Q79GwQAAAAgBny9qQ79GwAAAAA9BmzRJqEFsmUwIIf/+q4AAAAAKQZ9SRRUsP/9EQQAAAAgBn3F0Q79GwAAAAAgBn3NqQ79GwAAAAA9Bm3dJqEFsmUwId//+q4EAAAAKQZ+VRRUsO/9GwAAAAAgBn7ZqQ79GwQ==', 'base64');
const ogg = Buffer.from('T2dnUwACAAAAAAAAAACHoAJ6AAAAAF3X+6ABHgF2b3JiaXMAAAAAAUAfAAAAAAAAgFcAAAAAAACZAU9nZ1MAAAAAAAAAAAAAh6ACegEAAAAVfRJRCz////////////+1A3ZvcmJpcwwAAABMYXZmNjEuNy4xMDMBAAAAHwAAAGVuY29kZXI9TGF2YzYxLjE5LjEwMSBsaWJ2b3JiaXMBBXZvcmJpcxJCQ1YBAAABAAxSFCElGVNKYwiVUlIpBR1jUFtHHWPUOUYhZBBTiEkZpXtPKpVYSsgRUlgpRR1TTFNJlVKWKUUdYxRTSCFT1jFloXMUS4ZJCSVsTa50FkvomWOWMUYdY85aSp1j1jFFHWNSUkmhcxg6ZiVkFDpGxehifDA6laJCKL7H3lLpLYWKW4q91xpT6y2EGEtpwQhhc+211dxKasUYY4wxxsXiUyiC0JBVAAABAABABAFCQ1YBAAoAAMJQDEVRgNCQVQBABgCAABRFcRTHcRxHkiTLAkJDVgEAQAAAAgAAKI7hKJIjSZJkWZZlWZameZaouaov+64u667t6roOhIasBADIAAAYhiGH3knMkFOQSSYpVcw5CKH1DjnlFGTSUsaYYoxRzpBTDDEFMYbQKYUQ1E45pQwiCENInWTOIEs96OBi5zgQGrIiAIgCAACMQYwhxpBzDEoGIXKOScggRM45KZ2UTEoorbSWSQktldYi55yUTkompbQWUsuklNZCKwUAAAQ4AAAEWAiFhqwIAKIAABCDkFJIKcSUYk4xh5RSjinHkFLMOcWYcowx6CBUzDHIHIRIKcUYc0455iBkDCrmHIQMMgEAAAEOAAABFkKhISsCgDgBAIMkaZqlaaJoaZooeqaoqqIoqqrleabpmaaqeqKpqqaquq6pqq5seZ5peqaoqp4pqqqpqq5rqqrriqpqy6ar2rbpqrbsyrJuu7Ks256qyrapurJuqq5tu7Js664s27rkearqmabreqbpuqrr2rLqurLtmabriqor26bryrLryratyrKua6bpuqKr2q6purLtyq5tu7Ks+6br6rbqyrquyrLu27au+7KtC7vourauyq6uq7Ks67It67Zs20LJ81TVM03X9UzTdVXXtW3VdW1bM03XNV1XlkXVdWXVlXVddWVb90zTdU1XlWXTVWVZlWXddmVXl0XXtW1Vln1ddWVfl23d92VZ133TdXVblWXbV2VZ92Vd94VZt33dU1VbN11X103X1X1b131htm3fF11X11XZ1oVVlnXf1n1lmHWdMLqurqu27OuqLOu+ruvGMOu6MKy6bfyurQvDq+vGseu+rty+j2rbvvDqtjG8um4cu7Abv+37xrGpqm2brqvrpivrumzrvm/runGMrqvrqiz7uurKvm/ruvDrvi8Mo+vquirLurDasq/Lui4Mu64bw2rbwu7aunDMsi4Mt+8rx68LQ9W2heHVdaOr28ZvC8PSN3a+AACAAQcAgAATykChISsCgDgBAAYhCBVjECrGIIQQUgohpFQxBiFjDkrGHJQQSkkhlNIqxiBkjknIHJMQSmiplNBKKKWlUEpLoZTWUmotptRaDKG0FEpprZTSWmopttRSbBVjEDLnpGSOSSiltFZKaSlzTErGoKQOQiqlpNJKSa1lzknJoKPSOUippNJSSam1UEproZTWSkqxpdJKba3FGkppLaTSWkmptdRSba21WiPGIGSMQcmck1JKSamU0lrmnJQOOiqZg5JKKamVklKsmJPSQSglg4xKSaW1kkoroZTWSkqxhVJaa63VmFJLNZSSWkmpxVBKa621GlMrNYVQUgultBZKaa21VmtqLbZQQmuhpBZLKjG1FmNtrcUYSmmtpBJbKanFFluNrbVYU0s1lpJibK3V2EotOdZaa0ot1tJSjK21mFtMucVYaw0ltBZKaa2U0lpKrcXWWq2hlNZKKrGVklpsrdXYWow1lNJiKSm1kEpsrbVYW2w1ppZibLHVWFKLMcZYc0u11ZRai621WEsrNcYYa2415VIAAMCAAwBAgAlloNCQlQBAFAAAYAxjjEFoFHLMOSmNUs45JyVzDkIIKWXOQQghpc45CKW01DkHoZSUQikppRRbKCWl1losAACgwAEAIMAGTYnFAQoNWQkARAEAIMYoxRiExiClGIPQGKMUYxAqpRhzDkKlFGPOQcgYc85BKRljzkEnJYQQQimlhBBCKKWUAgAAChwAAAJs0JRYHKDQkBUBQBQAAGAMYgwxhiB0UjopEYRMSielkRJaCylllkqKJcbMWomtxNhICa2F1jJrJcbSYkatxFhiKgAA7MABAOzAQig0ZCUAkAcAQBijFGPOOWcQYsw5CCE0CDHmHIQQKsaccw5CCBVjzjkHIYTOOecghBBC55xzEEIIoYMQQgillNJBCCGEUkrpIIQQQimldBBCCKGUUgoAACpwAAAIsFFkc4KRoEJDVgIAeQAAgDFKOSclpUYpxiCkFFujFGMQUmqtYgxCSq3FWDEGIaXWYuwgpNRajLV2EFJqLcZaQ0qtxVhrziGl1mKsNdfUWoy15tx7ai3GWnPOuQAA3AUHALADG0U2JxgJKjRkJQCQBwBAIKQUY4w5h5RijDHnnENKMcaYc84pxhhzzjnnFGOMOeecc4wx55xzzjnGmHPOOeecc84556CDkDnnnHPQQeicc845CCF0zjnnHIQQCgAAKnAAAAiwUWRzgpGgQkNWAgDhAACAMZRSSimllFJKqKOUUkoppZRSAiGllFJKKaWUUkoppZRSSimllFJKKaWUUkoppZRSSimllFJKKaWUUkoppZRSSimllFJKKaWUUkoppZRSSimllFJKKaWUUkoppZRSSimllFJKKaWUUkoppZRSSimllFJKKaWUUkoppZRSSimVUkoppZRSSimllFJKKaUAIN8KBwD/BxtnWEk6KxwNLjRkJQAQDgAAGMMYhIw5JyWlhjEIpXROSkklNYxBKKVzElJKKYPQWmqlpNJSShmElGILIZWUWgqltFZrKam1lFIoKcUaS0qppdYy5ySkklpLrbaYOQelpNZaaq3FEEJKsbXWUmuxdVJSSa211lptLaSUWmstxtZibCWlllprqcXWWkyptRZbSy3G1mJLrcXYYosxxhoLAOBucACASLBxhpWks8LR4EJDVgIAIQEABDJKOeecgxBCCCFSijHnoIMQQgghREox5pyDEEIIIYSMMecghBBCCKGUkDHmHIQQQgghhFI65yCEUEoJpZRSSucchBBCCKWUUkoJIYQQQiillFJKKSGEEEoppZRSSiklhBBCKKWUUkoppYQQQiillFJKKaWUEEIopZRSSimllBJCCKGUUkoppZRSQgillFJKKaWUUkooIYRSSimllFJKCSWUUkoppZRSSikhlFJKKaWUUkoppQAAgAMHAIAAI+gko8oibDThwgMQAAAAAgACTACBAYKCUQgChBEIAAAAAAAIAPgAAEgKgIiIaOYMDhASFBYYGhweICIkAAAAAAAAAAAAAAAABE9nZ1MAAAAfAAAAAAAAh6ACegIAAAC08OLzIAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABPZ2dTAAAAPwAAAAAAAIegAnoDAAAAk67WHiABAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAT2dnUwAEwF0AAAAAAACHoAJ6BAAAAErVSiIfAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', 'base64');

export async function verifyAnimeTvVersionBrowser({ browser, origin, installDesktopFixture, screenshotDir }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-GB', reducedMotion: 'reduce' });
  page.setDefaultTimeout(13_000);
  const title = 'Exact Fixture Opening', artist = 'Fixture Performer', series = 'Fixture Season';
  const uid = 'Opening1-FixtureSeason', stem = 'FixtureSeason-OP01';
  const videoUrl = 'https://openings.moe/video/' + stem + '.mp4', audioUrl = 'https://a.animethemes.moe/Fixture-OP1.ogg';
  const clip = { uid, source: series, song: { title, artist }, type: 'OP', file: stem, mime: ['video/mp4'], path: 'video' };
  const ending = { ...clip, uid: 'Ending1-FixtureSeason', type: 'ED', song: { ...clip.song, title: 'Fixture Ending' } };
  const catalogue = { anime: [{ id: 8, slug: 'fixture_season', name: series, year: 2026,
    animethemes: [{ id: 1, slug: 'OP1', type: 'OP', sequence: 1, song: { title, artists: [{ name: artist }] },
      animethemeentries: [{ version: 1, videos: [{ audio: { link: audioUrl } }] }] }] }],
    meta: { last_page: 1 } };
  const graphql = { data: { search: { anime: { data: [{ id: 8, slug: 'fixture_season', title: { romaji: series },
    themes: [{ id: 1, slug: 'OP1', type: 'OP', sequence: 1, group: null,
      song: { title: { romaji: title }, staff: [{ role: 'Performance', artist: { name: { main: artist } } }] },
      entries: [{ version: 1, spoiler: false, nsfw: false, videos: { nodes: [{ audio: { link: audioUrl } }] } }],
    }] }] } } } };
  let apiFails = true, mediaFails = false;
  const calls = [];
  try {
    await page.addInitScript({ content: `(${installDesktopFixture.toString()})();localStorage.setItem('tsugi-startup-area-v1','"music"');localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('tsugi.landscape.local-only','true');` });
    await page.route('**/*', route => {
      const url = new URL(route.request().url()), headers = { 'access-control-allow-origin': '*' };
      if (url.origin === origin) return route.continue();
      if (url.hostname === 'api.animethemes.moe') return route.fulfill({ headers, json: catalogue });
      if (url.hostname === 'rs.animethemes.moe' && url.pathname === '/graphql') {
        calls.push('animethemes');
        assert.equal(route.request().method(), 'POST');
        assert.deepEqual(route.request().postDataJSON().variables, { title: series });
        return apiFails ? route.fulfill({ status: 503, headers }) : route.fulfill({ headers, json: graphql });
      }
      if (url.pathname === '/api/list.php' && url.hostname === 'openings.moe') {
        calls.push('openings-list');
        return route.fulfill({ headers, json: [clip, ending] });
      }
      if (url.pathname === '/api/details.php' && url.hostname === 'openings.moe') {
        calls.push('openings-detail');
        assert.equal(url.searchParams.get('uid'), uid);
        assert.equal(url.searchParams.get('strict'), '1');
        return route.fulfill({ headers, json: { data: clip } });
      }
      if (url.href === videoUrl) {
        calls.push('video');
        return route.fulfill({ contentType: 'video/mp4', body: mp4 });
      }
      if (url.href === audioUrl) {
        calls.push('audio');
        return mediaFails ? route.fulfill({ status: 503, headers }) : route.fulfill({ contentType: 'audio/ogg', body: ogg });
      }
      return route.abort();
    });
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const music = page.locator('[data-page="music"]');
    await music.getByRole('navigation', { name: 'Music sections' }).getByRole('button', { name: 'Anime Music', exact: true }).click();
    const card = music.locator('.oto-anime-cover-card').filter({ hasText: title }).first();
    const opener = card.getByRole('button', { name: 'Play TV version', exact: true });
    const player = page.getByRole('dialog', { name: 'Play TV version', exact: true });
    await opener.waitFor().catch(async error => {
      console.error(await music.locator('[data-ui="anime-music"]').innerText());
      console.error(await page.getByRole('button', { name: 'Play TV version', exact: true }).count());
      throw error;
    });
    assert.ok(calls.every(call => call === 'openings-list'), 'browsing may load the list but never resolves any media');
    await opener.click();
    await player.getByRole('link', { name: 'Open on Openings.moe', exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelector('.oto-anime-tv-dialog video')?.currentTime > .15);
    assert.deepEqual(calls.filter(call => call !== 'openings-list').slice(0,3), ['animethemes', 'openings-detail', 'video']);
    assert.equal(await player.getByRole('link', { name: 'Open on Openings.moe' }).getAttribute('href'), 'https://openings.moe/?uid=' + uid + '&strict=1');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('tsugi-recent-music-v1') ?? '[]').length), 0);
    apiFails = false;
    await player.getByLabel('TV source').selectOption('animethemes');
    await player.getByRole('link', { name: 'Open on AnimeThemes', exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelector('.oto-anime-tv-dialog audio')?.currentTime > .15);
    assert.equal(await player.locator('video').count(), 0, 'switching provider unloads the previous video element');
    await page.keyboard.press('Escape');
    await player.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Play TV version');
    mediaFails = true;
    await page.setViewportSize({ width: 390, height: 780 });
    await opener.click();
    await player.getByRole('link', { name: 'Open on Openings.moe', exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelector('.oto-anime-tv-dialog video')?.currentTime > .15);
    assert.ok(calls.slice(-4).includes('audio'), 'Auto advanced after the official AnimeThemes media URL failed to load');
    const box = await player.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 780);
    await player.getByRole('button', { name: 'Close', exact: true }).click();
    await player.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('.oto-anime-tv-dialog :is(video,audio)').count(), 0, 'closing unmounts and stops the clip');
    apiFails = true;
    const nav = music.getByRole('navigation', { name: 'Anime Music on this page' });
    const openVideos = nav.getByRole('button', { name: 'Videos', exact: true });
    await openVideos.click();
    const videos = music.getByRole('region', { name: 'Opening & ending videos', exact: true });
    assert.deepEqual((await nav.getByRole('button').allTextContents()).slice(0, 3), ['Openings', 'Endings', 'Videos'],
      'Videos stays with Openings and Endings in the upper navigation');
    assert.ok(await videos.evaluate(node => Boolean(node.previousElementSibling?.classList.contains('oto-anime-feature') &&
      node.nextElementSibling?.classList.contains('oto-anime-browse'))), 'Videos appears below the spotlight and above both theme shelves');
    assert.equal(await opener.isVisible(), true, 'the tab jumps within Anime Music rather than replacing the original catalogue');
    await videos.getByRole('listitem').first().waitFor();
    assert.equal(await videos.getByRole('listitem').count(), 2);
    assert.ok(await videos.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'video browse stays within 390px');
    if (screenshotDir) {
      await page.screenshot({path:join(screenshotDir,'anime-videos-compact.png'),animations:'disabled'});
      await page.setViewportSize({width:1440,height:900});
      await videos.scrollIntoViewIfNeeded();
      await page.screenshot({path:join(screenshotDir,'anime-videos-desktop.png'),animations:'disabled'});
    }
    await videos.getByRole('button', { name: 'Endings', exact: true }).click();
    assert.equal(await videos.getByRole('listitem').count(), 1);
    await videos.getByText('Fixture Ending', { exact: true }).waitFor();
    await videos.getByRole('button', { name: 'All videos', exact: true }).click();
    const find = videos.getByRole('searchbox', { name: 'Filter theme videos', exact: true });
    await find.fill('nonmatching title');
    await videos.getByText('No videos match this filter.').waitFor();
    await find.fill(title);
    assert.equal(await videos.getByRole('listitem').count(), 1);
    const beforeVideo = calls.length;
    await videos.getByRole('button', { name: 'Watch theme video: ' + title, exact: true }).click();
    const videoPlayer = page.getByRole('dialog', { name: 'Watch theme video', exact: true });
    await videoPlayer.getByRole('link', { name: 'Open on Openings.moe', exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelector('.oto-anime-tv-dialog video')?.currentTime > .15);
    assert.ok(!calls.slice(beforeVideo).includes('animethemes'), 'Videos plays the exact Openings clip before consulting AnimeThemes');
    assert.equal(await videoPlayer.locator('audio').count(), 0, 'Videos is video-only');
    await page.keyboard.press('Escape');
    await videoPlayer.waitFor({ state: 'hidden' });
    await nav.getByRole('button', { name: 'Openings', exact: true }).click();
    await opener.waitFor();
    console.log('PASS: TV playback, Auto and manual sources, Videos filter, video-first playback, compact geometry, focus and separate music history.');
  } finally { await page.close(); }
}

export async function verifyAnimeThemeDiscoveryBrowser({ browser, origin, installDesktopFixture, screenshotDir }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-GB', reducedMotion: 'reduce' });
  page.setDefaultTimeout(13_000);
  const uid = 'Opening1-ShingekiNoKyojin(AttackOnTitan)';
  const untagged = { uid, source: 'Shingeki no Kyojin (Attack on Titan)' };
  const aot = { mal_id: 16498, title: 'Shingeki no Kyojin', title_english: 'Attack on Titan',
    theme: { openings: ['1: "Guren no Yumiya (紅蓮の弓矢)" by Linked Horizon', '2: "Jiyuu no Tsubasa" by Linked Horizon'], endings: [] } };
  const onePiece = { mal_id: 21, title: 'One Piece',
    theme: { openings: ['1: "We Are! (ウィーアー!)" by Hiroshi Kitadani (きただにひろし) (eps 1-47,1000)', '2: "Believe" by Folder5'], endings: [] } };
  const requests = [];
  try {
    await page.addInitScript({ content: `(${installDesktopFixture.toString()})();localStorage.setItem('tsugi-startup-area-v1','"music"');localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('tsugi.landscape.local-only','true');` });
    await page.route('**/*', route => {
      const url = new URL(route.request().url()), headers = { 'access-control-allow-origin': '*' };
      if (url.origin === origin) return route.continue();
      if (url.hostname === 'api.animethemes.moe' || url.hostname === 'rs.animethemes.moe') return route.fulfill({ status: 503, headers });
      if (url.hostname === 'api.tenrai.org') {
        if (url.pathname === '/v1/anime') {
          requests.push(url);
          const value = url.searchParams.get('theme_title') ?? url.searchParams.get('theme_artist') ?? url.searchParams.get('q');
          return route.fulfill({ headers, json: { data: [value === 'Attack on Titan' ? aot : onePiece] } });
        }
        if (url.pathname === '/v1/top/anime') return route.fulfill({ headers, json: { data: [] } });
        if (url.pathname === '/v1/anime/21/full') return route.fulfill({ headers, json: { data: onePiece } });
        if (url.pathname === '/v1/anime/16498/full') return route.fulfill({ headers, json: { data: aot } });
      }
      if (url.hostname === 'openings.moe') {
        if (url.pathname === '/api/list.php') return route.fulfill({ headers, json: [untagged] });
        if (url.pathname === '/api/details.php') {
          assert.equal(url.searchParams.get('uid'), uid);
          assert.equal(url.searchParams.get('strict'), '1');
          return route.fulfill({ headers, json: { data: { ...untagged, type: 'OP', file: 'ShingekiNoKyojin-OP01-NCOLD', mime: ['video/mp4'], path: 'video' } } });
        }
        if (url.pathname === '/video/ShingekiNoKyojin-OP01-NCOLD.mp4')
          return route.fulfill({ contentType: 'video/mp4', body: mp4 });
      }
      return route.abort();
    });
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const music = page.locator('[data-page="music"]');
    await music.getByRole('navigation', { name: 'Music sections' }).getByRole('button', { name: 'Anime Music', exact: true }).click();
    const nav = music.getByRole('navigation', { name: 'Anime Music on this page' });
    await nav.getByRole('button', { name: 'Find themes', exact: true }).click();
    const by = music.getByRole('group', { name: 'Search by', exact: true });
    const submit = music.getByRole('button', { name: 'Search themes', exact: true });
    const results = music.getByRole('list', { name: 'Matching theme credits', exact: true });
    await by.getByRole('button', { name: 'Song', exact: true }).click();
    await music.getByRole('searchbox', { name: 'Song title', exact: true }).fill('we are');
    assert.equal(requests.length, 0, 'typing does not send catalogue queries');
    await submit.click();
    await results.getByText('We Are! (ウィーアー!)', { exact: true }).waitFor();
    assert.equal(await results.getByRole('listitem').count(), 1);
    assert.equal(requests[0].searchParams.get('theme_title'), 'we are');
    assert.equal(await results.getByRole('link', { name: 'Official video on YouTube' }).getAttribute('href'), 'https://www.youtube.com/watch?v=YoeP9w5UIlg');
    await results.getByRole('button', { name: 'Play TV version', exact: true }).click();
    const unavailableTv = page.getByRole('dialog', { name: 'Play TV version', exact: true });
    await unavailableTv.getByLabel('TV source').selectOption('openings-moe');
    assert.equal(await unavailableTv.getByRole('link', { name: 'Open the official video on YouTube' }).getAttribute('href'), 'https://www.youtube.com/watch?v=YoeP9w5UIlg');
    assert.equal(await unavailableTv.locator('video, audio, iframe').count(), 0, 'a publisher link never overrides a forced TV source');
    await page.keyboard.press('Escape');
    await unavailableTv.waitFor({ state: 'hidden' });
    await by.getByRole('button', { name: 'Artist', exact: true }).click();
    await music.getByRole('searchbox', { name: 'Artist name', exact: true }).fill('Hiroshi Kitadani');
    await submit.click();
    await results.getByText('We Are! (ウィーアー!)', { exact: true }).waitFor();
    assert.equal(requests[1].searchParams.get('theme_artist'), 'Hiroshi Kitadani');
    await page.setViewportSize({ width: 390, height: 850 });
    assert.ok(await by.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    if (screenshotDir) {
      await by.evaluate(node => node.scrollIntoView({block:'center',behavior:'instant'}));
      await page.screenshot({path:join(screenshotDir,'anime-theme-discovery-compact.png'),animations:'disabled'});
    }

    await nav.getByRole('button', { name: 'Videos', exact: true }).click();
    const videoArea = music.getByRole('region', { name: 'Opening & ending videos', exact: true });
    const filter = videoArea.getByRole('searchbox', { name: 'Filter theme videos', exact: true });
    await filter.fill('we are by hiroshi kitadani');
    assert.equal(await videoArea.getByRole('link', { name: 'Watch on YouTube' }).getAttribute('href'), 'https://www.youtube.com/watch?v=YoeP9w5UIlg');
    await filter.fill('guren no yumiya');
    await videoArea.getByRole('button', { name: 'Watch theme video: Guren no Yumiya', exact: true }).click();
    const videoDialog = page.getByRole('dialog', { name: 'Watch theme video', exact: true });
    await videoDialog.getByText('Matched by series and theme number. Openings.moe does not list the song credit.', { exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelector('.oto-anime-tv-dialog video')?.currentTime > .15);
    await page.keyboard.press('Escape');
    await videoDialog.waitFor({ state: 'hidden' });

    await by.getByRole('button', { name: 'Series', exact: true }).click();
    await music.getByRole('searchbox', { name: 'Anime title', exact: true }).fill('Attack on Titan');
    await submit.click();
    const guren = music.getByRole('list', { name: 'Theme songs', exact: true }).getByRole('listitem').filter({ hasText: 'Guren no Yumiya' });
    await guren.getByRole('button', { name: 'Play TV version', exact: true }).click();
    const tvDialog = page.getByRole('dialog', { name: 'Play TV version', exact: true });
    await tvDialog.getByLabel('TV source').selectOption('openings-moe');
    await tvDialog.getByRole('link', { name: 'Open on Openings.moe' }).waitFor();
    await page.waitForFunction(() => document.querySelector('.oto-anime-tv-dialog video')?.currentTime > .15);
    console.log('PASS: One Piece song and artist discovery, official video link, and untagged AoT Openings.moe playback through Videos and the exact series credit.');
  } finally { await page.close(); }
}
