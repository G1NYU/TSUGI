import assert from 'node:assert/strict';
import { join } from 'node:path';

function installMusicBrainzFixture() {
  if (window.top !== window) return;
  const put = (key, value) => localStorage.setItem(key, JSON.stringify(value));
  put('tsugi-startup-area-v1', 'music');
  put('tsugi-onboarding-complete-v1', true);
  put('aiostreams-desktop-music-remember-v1', true);
  put('aiostreams-desktop-music-sources-v1', [{
    id: 'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9', kind: 'youtube-music', url: 'https://music.youtube.com/',
  }]);
  const bridge = window.aiostreamsApp;
  const replies = new Set();
  const events = [];
  window.__musicBrainzFixture = {
    events,
    reply(message) { for (const listener of replies) listener(message); },
  };
  window.aiostreamsApp = {
    ...bridge,
    musicBrainzAlbum: true,
    subscribe(listener) {
      replies.add(listener);
      const dispose = bridge.subscribe(listener);
      return () => { replies.delete(listener); dispose(); };
    },
    send(message) {
      if (message.type.startsWith('music-brainz-')) events.push(message);
      else bridge.send(message);
    },
  };
}

export async function verifyMusicBrainzBrowser({ browser, origin, installDesktopFixture, screenshotDir }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-GB' });
  page.setDefaultTimeout(20_000);
  const album = 'Navigation fixture album';
  const artist = 'Navigation fixture artist';
  const catalogueId = 'aa997ea0-2936-40bd-884d-3af8a0e064dc';
  const errors = [];
  const externalRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (/musicbrainz\.org|coverartarchive\.org/.test(request.url())) externalRequests.push(request.url()); });
  try {
    await page.addInitScript({ content: `(${installDesktopFixture.toString()})();(${installMusicBrainzFixture.toString()})();` });
    await page.route('**/*', route => {
      const url = route.request().url();
      if (url.startsWith(origin + '/')) return route.continue();
      if (url.startsWith('https://lh3.googleusercontent.com/tsugi-fixture=')) return route.fulfill({
        contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" fill="#37495b"/></svg>',
      });
      return route.abort();
    });
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const music = page.locator('[data-page="music"]');
    const activateSearch = music.getByRole('navigation', { name: 'Music sections' }).getByRole('button', { name: 'Search', exact: true });
    await activateSearch.click();
    await music.getByRole('textbox', { name: 'Search music', exact: true }).fill('Native fixture track');
    await music.getByRole('button', { name: 'Search', exact: true }).last().click();
    const detail = music.locator('[data-ui="music-collection-workspace"]');
    const openAlbum = async () => {
      await music.locator('.tsugi-search-track-line').filter({ hasText: 'Native fixture track' }).getByRole('button', { name: 'Queue actions', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Go to album: ' + album, exact: true }).click();
      await detail.getByRole('heading', { name: album, exact: true }).waitFor();
      const info = detail.locator('details.oto-reference-collection-info');
      if (await info.getAttribute('open') === null) await info.locator('summary').click();
    };
    const events = () => page.evaluate(() => window.__musicBrainzFixture.events);
    const lookup = detail.getByRole('button', { name: 'Look up album on MusicBrainz', exact: true });
    const openResult = detail.getByRole('link', { name: 'Open album group on MusicBrainz', exact: true });
    await openAlbum();
    await lookup.waitFor();
    assert.deepEqual(await events(), [], 'opening an album never sends a lookup');
    await lookup.click();
    const [first] = await events();
    assert.deepEqual(first, { type: 'music-brainz-album-lookup', request: first.request, title: album, artist });
    assert.match(first.request, /^musicbrainz-[0-9a-f]{32}$/);
    await detail.getByRole('button', { name: 'Back to music', exact: true }).click();
    assert.deepEqual((await events())[1], { type: 'music-brainz-cancel', request: first.request });
    await openAlbum();
    await lookup.click();
    const [, , second] = await events();
    assert.notEqual(first.request, second.request);
    const single = [{ id: catalogueId, title: album, 'artist-credit': [{
      artist: { id: '056e4f3e-d505-4dad-8ec1-d04f521cbb56', name: artist },
    }] }];
    const reply = (request, rows) => page.evaluate(({ request, rows }) => window.__musicBrainzFixture.reply({
      type: 'music-brainz-album-result', request, error: null, data: { count: rows.length, offset: 0, 'release-groups': rows },
    }), { request, rows });
    await reply(first.request, single);
    assert.equal(await openResult.count(), 0, 'a stale page cannot attach its result');
    await reply(second.request, [...single, { ...single[0], id: '056e4f3e-d505-4dad-8ec1-d04f521cbb56' }]);
    await detail.getByText('No unambiguous album match found.', { exact: true }).waitFor();
    assert.equal(await openResult.count(), 0);
    await lookup.click();
    const third = (await events()).at(-1);
    await reply(third.request, single);
    await openResult.waitFor();
    assert.equal(await openResult.getAttribute('href'), 'https://musicbrainz.org/release-group/' + catalogueId);
    assert.deepEqual(externalRequests, [], 'no renderer-side MusicBrainz or Cover Art Archive requests');
    assert.deepEqual(errors, []);
    if (screenshotDir) await page.screenshot({path: join(screenshotDir, 'musicbrainz-album-metadata.png'), animations: 'disabled'});
    await page.setViewportSize({ width: 440, height: 900 });
    await openResult.scrollIntoViewIfNeeded();
    assert.ok(await openResult.evaluate(link => {
      const bounds = link.getBoundingClientRect();
      return bounds.left >= 0 && bounds.right <= innerWidth && bounds.width > 0;
    }), 'MusicBrainz link fits the compact library without clipping');
    console.log('PASS: MusicBrainz lookup is explicit, metadata-only, cancellable on navigation, stale-safe and refuses ambiguous matches.');
  } finally { await page.close(); }
}
