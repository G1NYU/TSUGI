import assert from 'node:assert/strict';

export async function verifyMusicPlaybackFallbackBrowser({ browser, origin, installDesktopFixture }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-GB' });
  page.setDefaultTimeout(14_000);
  const domain = key => `relay-${key}.test`;
  const sources = ['a', 'b', 'c'].map((key, index) => ({
    id: '958ac1a0-f2ab-4e8d-a3a1-a51eefa1000' + (index + 1), kind: 'eclipse',
    url: 'https://' + domain(key) + '/manifest.json',
    manifest: { id: 'fixture.' + key, name: 'Relay ' + key.toUpperCase(), version: '1', resources: ['search', 'stream'] },
  }));
  const [a, b, c] = sources;
  const seed = { id: 'from-a', title: 'Relay Song', artist: 'Fixture Artist', album: 'Relay album', isrc: 'GBABC2100001' };
  const exact = { ...seed, id: 'from-c' };
  const protectedTrack = { id: 'restricted-track', title: 'Protected Song', artist: seed.artist };
  const metadata = { id: 'theme-from-c', title: 'Theme Relay', artist: 'Anime Fixture' };
  const rows = [seed, protectedTrack];
  const calls = [];
  let primaryHasTheme = false;
  const wav = Buffer.alloc(44 + 8000 * 24);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
  try {
    await page.addInitScript({ content: `(${installDesktopFixture.toString()})();localStorage.setItem('tsugi-startup-area-v1','"music"');localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('tsugi.landscape.local-only','true');localStorage.setItem('aiostreams-desktop-music-remember-v1','true');localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify(${JSON.stringify(sources)}));` });
    await page.route('**/*', route => {
      const url = new URL(route.request().url()), headers = { 'access-control-allow-origin': '*' };
      if (url.origin === origin) return route.continue();
      if (url.hostname === 'api.animethemes.moe') return route.fulfill({ headers, json: { anime: [
        { id: 8, name: 'Fixture series', year: 2026, animethemes: [{ id: 1, type: 'OP', sequence: 1,
          song: { title: metadata.title, artists: [{ name: metadata.artist }] } }] },
      ], meta: { last_page: 1 } } });
      if (!sources.some(source => new URL(source.url).hostname === url.hostname)) return route.abort();
      const key = url.hostname[6];
      if (url.pathname === '/manifest.json') return route.fulfill({ headers, json: sources[['a', 'b', 'c'].indexOf(key)].manifest });
      if (url.pathname === '/search') {
        const query = url.searchParams.get('q');
        calls.push([key, 'search', query]);
        const wantsTheme = query === `${metadata.artist} ${metadata.title}`;
        const tracks = key === 'a' ? query === 'show tracks' ? rows : wantsTheme && primaryHasTheme ? [{ ...metadata, id: 'theme-from-a' }] : []
          : key === 'b' ? [{ ...seed, id: 'b-remix', isrc: undefined, title: 'Relay Song (Live)' }]
            : wantsTheme ? [metadata] : [exact];
        return route.fulfill({ headers, json: { tracks } });
      }
      if (url.pathname.startsWith('/stream/')) {
        const id = url.pathname.slice('/stream/'.length);
        calls.push([key, 'stream', id]);
        if (key === 'a') return route.fulfill({ status: id === protectedTrack.id ? 403 : 404, headers });
        if (key === 'c' && [exact.id, metadata.id].includes(id)) return route.fulfill({
          headers, json: { url: `https://${domain('c')}/${id}.wav`, format: 'wav' },
        });
        return route.fulfill({ status: 404, headers });
      }
      if (key === 'c' && url.pathname.endsWith('.wav')) return route.fulfill({ headers, contentType: 'audio/wav', body: wav });
      return route.abort();
    });
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const music = page.locator('[data-page="music"]');
    const sections = music.getByRole('navigation', { name: 'Music sections' });
    await sections.getByRole('button', { name: 'Search', exact: true }).click();
    const search = async text => {
      await music.getByRole('textbox', { name: 'Search music', exact: true }).fill(text);
      await music.getByRole('button', { name: 'Search', exact: true }).last().click();
      await music.getByRole('button', { name: 'Search', exact: true }).last().waitFor();
    };
    await search('free text with no matches');
    assert.deepEqual(calls, [['a', 'search', 'free text with no matches']], 'a generic search stays on the selected source');
    await search('show tracks');
    const choose = title => music.locator('[data-ui="music-track-row"]').filter({ hasText: title }).first().click();
    const playing = id => page.waitForFunction(([expectedSource, expectedId]) =>
      JSON.parse(localStorage.getItem('tsugi-recent-music-v1') ?? '[]').some(row => row.sourceId === expectedSource && row.track.id === expectedId),
    [c.id, id]);
    await choose(seed.title);
    await playing(exact.id);
    assert.deepEqual(calls.slice(2, 6), [
      ['a', 'stream', seed.id], ['b', 'search', 'Fixture Artist Relay Song'], ['c', 'search', 'Fixture Artist Relay Song'], ['c', 'stream', exact.id],
    ], 'try each provider in order, never resolving the original ID or live cover elsewhere');
    const queued = await page.evaluate(() => JSON.parse(localStorage.getItem('tsugi-music-queue-v1')));
    assert.equal(queued.queue[0].queueSourceId, a.id, 'fallback playback does not rewrite the queue entry owner');
    await music.getByRole('button', { name: 'Music sources', exact: true }).click();
    const sourceDialog = music.getByRole('dialog', { name: 'Music sources', exact: true });
    assert.equal(await sourceDialog.getByRole('button', { name: /Relay A/ }).getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('Escape');
    await sourceDialog.waitFor({ state: 'hidden' });
    const priorCalls = calls.length;
    await choose(protectedTrack.title);
    await music.getByText('Request failed (HTTP 403).', { exact: true }).first().waitFor();
    assert.deepEqual(calls.slice(priorCalls), [['a', 'stream', protectedTrack.id]], 'a 403 is not a catalogue miss');
    await sections.getByRole('button', { name: 'Anime Music', exact: true }).click();
    await music.getByText(metadata.title, { exact: true }).first().waitFor();
    const priorTheme = calls.length;
    await music.getByRole('button', { name: 'Find this song', exact: true }).click();
    await playing(metadata.id);
    assert.deepEqual(calls.slice(priorTheme, priorTheme + 4), [
      ['a', 'search', 'Anime Fixture Theme Relay'], ['b', 'search', 'Anime Fixture Theme Relay'],
      ['c', 'search', 'Anime Fixture Theme Relay'], ['c', 'stream', metadata.id],
    ], 'an explicit known song with no result on the selected Eclipse source plays the exact connected match');
    primaryHasTheme = true;
    await sections.getByRole('button', { name: 'Anime Music', exact: true }).click();
    await music.getByText(metadata.title, { exact: true }).first().waitFor();
    const beforeFound = calls.length;
    await music.getByRole('button', { name: 'Find this song', exact: true }).click();
    await music.locator('[data-ui="music-track-row"]').filter({ hasText: metadata.title }).first().waitFor();
    assert.deepEqual(calls.slice(beforeFound), [['a', 'search', 'Anime Fixture Theme Relay']], 'a successful Find this song keeps the existing result-list behavior');
    await music.getByRole('button', { name: 'Music sources', exact: true }).click();
    const relayToggle = sourceDialog.getByRole('checkbox', { name: 'Try other connected sources when Eclipse can’t find a song.' });
    await relayToggle.uncheck();
    await page.keyboard.press('Escape');
    await sourceDialog.waitFor({ state: 'hidden' });
    await search('show tracks');
    const beforeOptOut = calls.length;
    await choose(seed.title);
    await music.getByText('Request failed (HTTP 404).', { exact: true }).first().waitFor();
    assert.deepEqual(calls.slice(beforeOptOut), [['a', 'stream', seed.id]], 'the disabled preference leaves a miss with the chosen addon');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('tsugi-eclipse-playback-fallback-v1'))), false);
    console.log('PASS: confirmed Eclipse stream and known-song misses fall back in order; no provider ID reuse, queue edits, or fallback on HTTP 403.');
  } finally { await page.close(); }
}
