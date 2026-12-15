import assert from 'node:assert/strict';

function shortAudio() {
  const hz = 8000, frames = hz * 30, wav = Buffer.alloc(44 + frames * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(hz, 24);
  wav.writeUInt32LE(hz * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(frames * 2, 40);
  return wav;
}


export async function verifyEclipseCatalogueBrowser({ browser, origin, installDesktopFixture }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-GB' });
  page.setDefaultTimeout(20_000);
  const yt = 'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
  const a = 'c41b1bb5-fb2c-4c28-9c2d-7fb87029d8f6';
  const b = 'f9cf487e-67c9-4e29-a626-6db1cd1e1ec2';
  const album = 'Known Eclipse release';
  const albumId = 'public-album:25';
  const artistId = 'artist:42', artist = 'Fixture artist';
  const manifest = { id: 'fixture.eclipse', name: 'Owner A', version: '1', resources: ['search', 'stream', 'album'] };
  const endpoints = [
    { id: yt, kind: 'youtube-music', url: 'https://music.youtube.com/' },
    { id: a, kind: 'eclipse', url: 'https://owner-a.test/manifest.json', manifest },
    { id: b, kind: 'eclipse', url: 'https://owner-b.test/manifest.json', manifest: { ...manifest, name: 'Owner B' } },
  ];
  const link = { provider: 'eclipse', kind: 'album', id: albumId, sourceId: a, title: album };
  const row = { id: 'eclipse-public-track', title: 'Linked recording', artist: 'Fixture artist', album };
  const suggestedRow = { ...row, id: 'recommended-recording', title: 'Suggested recording' };
  const saved = [{ id: 'owner-scope', name: 'Ownership test', tracks: [
    { ...row, sourceId: a, albumLink: link, artistLinks: [{ ...link, kind: 'artist', id: artistId, title: artist }] },
    { ...row, title: 'Foreign hint', sourceId: b, albumLink: link },
  ] }];
  const visited = [];
  const chartRequests = [];
  const wav = shortAudio();
  try {
    await page.addInitScript({ content: `(${installDesktopFixture.toString()})(true);localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('music'));localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('aiostreams-desktop-music-remember-v1','true');localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify(${JSON.stringify(endpoints)}));localStorage.setItem('tsugi-independent-playlists-v1',JSON.stringify(${JSON.stringify(saved)}));` });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.hostname === 'api.listenbrainz.org') chartRequests.push(url.pathname);
      if (url.origin === origin) return route.continue();
      if (/^owner-[ab]\.test$/.test(url.hostname) && url.pathname.startsWith('/album/')) {
        visited.push(url.hostname);
        return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { id: albumId, title: album, artist: 'Fixture artist', tracks: [row] } });
      }
      if (/^owner-[ab]\.test$/.test(url.hostname) && url.pathname.startsWith('/artist/')) {
        visited.push(url.hostname);
        return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: {
          id: artistId, title: artist, albums: [{ id: albumId, type: 'album', title: album, year: 2024 }], topTracks: [row, suggestedRow],
        } });
      }
      if (url.hostname === 'owner-a.test' && url.pathname === '/search') {
        return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: {
          tracks: [row, suggestedRow],
          artists: [{id:artistId,title:artist,type:'artist'}],
        } });
      }
      if (url.hostname === 'owner-a.test' && url.pathname.startsWith('/stream/')) {
        return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { url: 'https://owner-a.test/fixture.wav', format: 'wav' } });
      }
      if (url.hostname === 'owner-a.test' && url.pathname === '/fixture.wav') {
        return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, contentType: 'audio/wav', body: wav });
      }
      return route.abort();
    });
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const music = page.locator('[data-page="music"]');
    await music.getByRole('navigation', { name: 'Music sections' }).getByRole('button', { name: 'Search', exact: true }).click();
    await music.getByRole('textbox', { name: 'Search music', exact: true }).fill('Native fixture track');
    await music.getByRole('button', { name: 'Search', exact: true }).last().click();
    await page.getByRole('listbox').getByRole('option', { name: 'YouTube Music', exact: true }).click();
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
    await collection.getByRole('button', { name: 'Back to music', exact: true }).click();
    await library.getByRole('button', { name: 'Go to artist: ' + artist, exact: true }).click();
    await collection.getByRole('heading', { name: artist, exact: true }).waitFor();
    await collection.getByRole('button', { name: 'Follow artist', exact: true }).click();
    await collection.getByRole('button', { name: 'Unfollow artist', exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('tsugi-followed-music-artists-v1'))),
      [{ sourceId: a, artistId, title: artist }]);
    await collection.getByRole('button', { name: 'Back to music', exact: true }).click();
    await music.getByRole('navigation', { name: 'Music sections' }).getByRole('button', { name: 'Artists', exact: true }).click();
    const following = music.getByRole('region', { name: 'Followed artists', exact: true });
    await following.getByRole('button', { name: artist + ' Owner A', exact: true }).waitFor();
    const releases = music.getByRole('region', { name: 'Releases from followed artists', exact: true });
    await releases.getByRole('button', { name: 'Check releases', exact: true }).click();
    await releases.getByRole('button', { name: /Known Eclipse release.*2024/ }).waitFor();
    assert.deepEqual([...new Set(visited)], ['owner-a.test'], 'following and dated releases never touch the similarly configured addon');
    assert.equal(await page.evaluate(() => window.__readerFixture.nativeMessages.filter(message => message.type === 'music-audio-load').length), 1);
    await music.getByRole('button', { name: 'Open saved collection: Ownership test', exact: true }).click();
    await library.getByRole('button', { name: 'Linked recording', exact: true }).press('Enter');
    const audio = page.locator('[data-ui="tsugi-audio-engine"]');
    await audio.waitFor({ state: 'attached' });
    await page.waitForFunction(() => {
      const current = document.querySelector('[data-ui="tsugi-audio-engine"]');
      return current?.readyState >= 2 && !current.paused;
    });
    const request = await audio.getAttribute('data-audio-request');
    await music.getByRole('button', { name: 'Floating player', exact: true }).click();
    await page.waitForFunction(title => window.__readerFixture.detachedState?.catalogueAlbum === title, album);
    const snapshot = await page.evaluate(() => window.__readerFixture.detachedState);
    assert.equal(snapshot.seekTheme,'kinetic-soundwave','the floating snapshot mirrors the built-in default theme');
    assert.ok(!JSON.stringify(snapshot).includes(albumId) && !JSON.stringify(snapshot).includes(a), 'floating IPC receives labels, not provider IDs');
    await page.evaluate(epoch => window.__readerFixture.emitMusicControl(epoch + 1, 'open-album'), snapshot.epoch);
    assert.equal(await collection.count(), 0, 'stale floating command cannot navigate');
    await page.evaluate(epoch => window.__readerFixture.emitMusicControl(epoch, 'open-album'), snapshot.epoch);
    await collection.getByRole('heading', { name: album, exact: true }).waitFor();
    await page.waitForFunction(() => window.__readerFixture.detachedOpen === false);
    assert.equal(await audio.getAttribute('data-audio-request'), request);
    assert.deepEqual([...new Set(visited)], ['owner-a.test']);
    await collection.getByRole('button', {name:'Back to music',exact:true}).click();
    await music.getByRole('navigation',{name:'Music sections'}).getByRole('button',{name:'Discover',exact:true}).click();
    const suggested=music.locator('[data-ui="music-suggestions"]').getByText('Suggested recording',{exact:true});
    await suggested.click({button:'right'});
    await page.getByRole('menuitem',{name:'Open artist',exact:true}).click();
    await collection.getByRole('heading',{name:artist,exact:true}).waitFor();
    assert.equal(await audio.getAttribute('data-audio-request'),request);
    await collection.getByRole('button',{name:'Back to music',exact:true}).click();
    await suggested.click({button:'right'});
    await page.getByRole('menuitem',{name:'Open discography',exact:true}).click();
    const discography=collection.getByRole('heading',{name:'Discography',exact:true});
    await discography.waitFor();
    assert.ok(await discography.evaluate(heading=>document.activeElement===heading),'the discography action focuses the release section');
    assert.equal(await audio.getAttribute('data-audio-request'),request,'artist and discography navigation do not restart audio');
    assert.deepEqual([...new Set(visited)],['owner-a.test']);
    assert.deepEqual(chartRequests, [], 'Discover does not request the removed ListenBrainz chart');
    assert.equal(await music.getByText('ListenBrainz charts', { exact: true }).count(),0);
    console.log('PASS: Eclipse links, follows, dated releases, floating navigation, and recommendation artist/discography actions preserve the owning addon and audio session.');
  } finally { await page.close(); }
}
