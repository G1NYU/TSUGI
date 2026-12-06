import assert from 'node:assert/strict';

export async function verifyEclipseCatalogueBrowser({ browser, origin, installDesktopFixture }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-GB' });
  page.setDefaultTimeout(20_000);
  const yt = 'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
  const a = 'c41b1bb5-fb2c-4c28-9c2d-7fb87029d8f6';
  const b = 'f9cf487e-67c9-4e29-a626-6db1cd1e1ec2';
  const album = 'Known Eclipse release';
  const albumId = 'public-album:25';
  const manifest = { id: 'fixture.eclipse', name: 'Owner A', version: '1', resources: ['search', 'stream', 'album'] };
  const endpoints = [
    { id: yt, kind: 'youtube-music', url: 'https://music.youtube.com/' },
    { id: a, kind: 'eclipse', url: 'https://owner-a.test/manifest.json', manifest },
    { id: b, kind: 'eclipse', url: 'https://owner-b.test/manifest.json', manifest: { ...manifest, name: 'Owner B' } },
  ];
  const link = { provider: 'eclipse', kind: 'album', id: albumId, sourceId: a, title: album };
  const row = { id: 'eclipse-public-track', title: 'Linked recording', artist: 'Fixture artist', album };
  const saved = [{ id: 'owner-scope', name: 'Ownership test', tracks: [
    { ...row, sourceId: a, albumLink: link },
    { ...row, title: 'Foreign hint', sourceId: b, albumLink: link },
  ] }];
  const visited = [];
  try {
    await page.addInitScript({ content: `(${installDesktopFixture.toString()})();localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('music'));localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('aiostreams-desktop-music-remember-v1','true');localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify(${JSON.stringify(endpoints)}));localStorage.setItem('tsugi-independent-playlists-v1',JSON.stringify(${JSON.stringify(saved)}));` });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      if (/^owner-[ab]\.test$/.test(url.hostname) && url.pathname.startsWith('/album/')) {
        visited.push(url.hostname);
        return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { id: albumId, title: album, artist: 'Fixture artist', tracks: [row] } });
      }
      return route.abort();
    });
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const music = page.locator('[data-page="music"]');
    await music.getByRole('navigation', { name: 'Music sections' }).getByRole('button', { name: 'Search', exact: true }).click();
    await music.getByRole('textbox', { name: 'Search music', exact: true }).fill('Native fixture track');
    await music.getByRole('button', { name: 'Search', exact: true }).last().click();
    await music.locator('[data-ui="music-track-row"]').filter({ hasText: 'Native fixture track' }).first().click();
    await page.waitForFunction(() => window.__readerFixture.nativeMessages.some(message => message.type === 'music-audio-load'));
    await music.getByRole('button', { name: 'Open saved collection: Ownership test', exact: true }).click();
    const library = music.locator('[data-ui="tsugi-library"]');
    await library.getByRole('button', { name: 'Foreign hint', exact: true }).waitFor();
    assert.equal(await library.getByRole('button', { name: 'Go to album: ' + album, exact: true }).count(), 1);
    await library.getByRole('button', { name: 'Go to album: ' + album, exact: true }).click();
    const collection = music.locator('[data-ui="music-collection-workspace"]');
    await collection.getByRole('heading', { name: album, exact: true }).waitFor();
    await collection.getByRole('button', { name: 'Save collection to library', exact: true }).click();
    await collection.getByRole('button', { name: 'Saved to library', exact: true }).waitFor();
    assert.deepEqual([...new Set(visited)], ['owner-a.test']);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('tsugi-independent-playlists-v1')));
    const exact = stored.find(list => list.collection?.id === albumId);
    assert.deepEqual(exact?.tracks[0].albumLink, link, 'the exact provider detail attaches its own verified link');
    assert.equal(await page.evaluate(() => window.__readerFixture.nativeMessages.filter(message => message.type === 'music-audio-load').length), 1);
    console.log('PASS: an Eclipse album link follows only the matching addon, no same-ID addon is consulted, and existing native audio remains loaded.');
  } finally { await page.close(); }
}
