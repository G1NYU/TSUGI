import assert from 'node:assert/strict';
import { arch, cpus, platform, release, totalmem } from 'node:os';

const areas = {
  video: '[data-page="home"]:not([inert]) [data-ui="home-rows"]',
  music: '[data-page="music"]',
  read: '[data-page="read"]',
  vault: '[data-page="vault"]',
};
const readyContent = {
  video: '[data-page="home"]:not([inert]) [data-slide="0"][data-details] [data-ui="hero-title"]',
  music: '[data-page="music"] .tsugi-catalog-lane',
  read: '[data-page="read"] .tsugi-manga-card',
  vault: '[data-page="vault"] [data-vault-job-id^="vault-performance-download-"]',
};
const round = value => Math.round(value * 100) / 100;
const total = values => values.reduce((sum, value) => sum + value, 0);
function stats(values) {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  const at = p => round(ordered[Math.max(0, Math.ceil(ordered.length * p) - 1)]);
  return { n: ordered.length, p50: at(.5), p95: at(.95), max: at(1) };
}
const counters = [
  'Nodes', 'Documents', 'JSEventListeners', 'JSHeapUsedSize', 'LayoutCount',
  'RecalcStyleCount', 'LayoutDuration', 'RecalcStyleDuration', 'ScriptDuration', 'TaskDuration',
];

async function browserMetrics(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  return Object.fromEntries(metrics.filter(metric => counters.includes(metric.name))
    .map(({ name, value }) => [name, value]));
}
function delta(before, after) {
  return Object.fromEntries(Object.entries(after).filter(([key]) => key in before)
    .map(([key, value]) => key.endsWith('Duration')
      ? [key + 'Ms', round((value - before[key]) * 1000)]
      : [key, round(value - before[key])]));
}
const line = (kind, data) => console.log(kind, JSON.stringify(data));

// Keep the historical 2048/1100 CSS viewport pair available, with an explicit
// DPR/DPI proxy matrix for the Windows screenshot dimensions. DPR emulation is
// deliberately not represented as a native Windows DPI test.
export function performanceViewports() {
  const dpi = process.env.TSUGI_APP_PERF_DPI;
  if (dpi !== undefined) assert.ok(['96', '120', '144'].includes(dpi), 'TSUGI_APP_PERF_DPI must be 96, 120 or 144');
  const scale = dpi ? Number(dpi) / 96 : 1;
  const sizes = dpi ? [[Math.round(1861 / scale), Math.round(1096 / scale)], [1100, 620]] : [[2048, 1124], [1100, 620]];
  if (process.env.TSUGI_APP_PERF_ORDER === 'narrow-first') sizes.reverse();
  return (process.env.TSUGI_APP_PERF_QUICK === '1' ? sizes.slice(0,1) : sizes).map(([width, height]) => ({
    width, height,
    deviceScaleFactor: scale,
  }));
}

const twoFrames = page => page.evaluate(() => new Promise(resolve =>
  requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now())))));
async function artworkReady(page) {
  // Wait for the real first-slide, decoded image layer, not a title or a
  // generic placeholder. No artificial wait / layout changes in the app.
  const image = '[data-page="home"]:not([inert]) [data-slide="0"] [data-ui="hero-backdrop"]';
  await page.waitForFunction(selector => [...document.querySelectorAll(selector)].some(node =>
    node.complete && node.naturalWidth > 300 && node.getClientRects().length &&
    Number(getComputedStyle(node).opacity) > 0), image, { timeout: 15_000 });
  return twoFrames(page);
}

async function setupObserver(page) {
  return page.evaluate(() => {
    const tasks = [];
    const observer = PerformanceObserver.supportedEntryTypes.includes('longtask')
      ? new PerformanceObserver(entries => tasks.push(...entries.getEntries().map(({ startTime, duration }) => ({ startTime, duration }))))
      : null;
    observer?.observe({ type: 'longtask', buffered: true });
    window.__tsugiPerfAudit = { tasks, observer };
    return Boolean(observer);
  });
}

async function sampleScroll(page, cdp, area) {
  const selector = areas[area];
  const target = await page.evaluateHandle(selector => {
    const main = document.querySelector(selector);
    if (!main) return null;
    const roots = new Set([document.scrollingElement, main, ...main.querySelectorAll('*')]);
    for (let parent = main.parentElement; parent; parent = parent.parentElement) roots.add(parent);
    const candidates = [...roots].filter(el => {
      if (!el || el.clientWidth < 220 || el.clientHeight < 150 || el.scrollHeight - el.clientHeight < 60) return false;
      const r = el.getBoundingClientRect();
      return r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight &&
        (el === document.scrollingElement || /^(auto|scroll)$/.test(getComputedStyle(el).overflowY));
    });
    candidates.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight);
    return candidates[0] ?? null;
  }, selector);
  try {
    const location = await target.evaluate(el => {
      if (!el) return null;
      el.scrollTo({ top: 0, behavior: 'instant' });
      const { left, top, right, bottom } = el.getBoundingClientRect();
      return {
        x: (Math.max(0, left) + Math.min(innerWidth, right)) / 2,
        y: (Math.max(0, top) + Math.min(innerHeight, bottom)) / 2,
        distance: Math.min(660, el.scrollHeight - el.clientHeight),
      };
    });
    if (!location) return { available: false, reason: 'fixture has no meaningful scroll range' };
    await page.mouse.move(location.x, location.y);
    const before = await browserMetrics(cdp);
    await target.evaluate(el => {
      const probe = window.__tsugiPerfAudit;
      const start = performance.now(), gaps = [], positions = [];
      probe.lastWheel = null;
      let frame, last;
      const firstOffset = el.scrollTop;
      function tick(now) {
        if (last !== undefined) gaps.push(now - last);
        last = now;
        positions.push(el.scrollTop);
        if (now - start < 1000 || (now - start < 2200 && (probe.lastWheel === null || now - probe.lastWheel < 200))) frame = requestAnimationFrame(tick);
        else probe.scroll = { from: start, to: now, gaps, moved: Math.max(...positions) - firstOffset };
      }
      probe.scroll = null;
      frame = requestAnimationFrame(tick);
      probe.stopScroll = () => cancelAnimationFrame(frame);
    });
    for (let i = 0; i < 10; i++) {
      await page.mouse.wheel(0, Math.max(6, Math.floor(location.distance / 10)));
      await page.waitForTimeout(35);
    }
    await page.evaluate(() => { window.__tsugiPerfAudit.lastWheel = performance.now(); });
    await page.waitForFunction(() => window.__tsugiPerfAudit.scroll !== null);
    const raw = await page.evaluate(() => {
      const audit = window.__tsugiPerfAudit;
      const { from, to } = audit.scroll;
      return { ...audit.scroll, tasks: audit.tasks.filter(task => task.startTime >= from && task.startTime <= to).map(task => task.duration) };
    });
    const after = await browserMetrics(cdp);
    return {
      available: true, wheelEvents: 10, sampledMs: round(raw.to - raw.from), movedCssPx: round(raw.moved), valid: raw.moved >= Math.min(40, location.distance - 5),
      framesMs: stats(raw.gaps), over32ms: raw.gaps.filter(gap => gap > 32).length,
      longTasksMs: { count: raw.tasks.length, sum: round(total(raw.tasks)), max: round(Math.max(0, ...raw.tasks)) },
      cdp: delta(before, after),
    };
  } finally { await target.dispose(); }
}

async function measureSwitch(page, cdp, from, to) {
  const next = page.locator(`[data-ui="tsugi-desktop-rail"][data-area="${from}"]:visible`).last()
    .locator(`.tsugi-rail-media > button[data-name="${to}"]`);
  await next.scrollIntoViewIfNeeded();
  const before = await browserMetrics(cdp);
  const trafficOffset = await page.evaluate(() => window.__tsugiPerfBridgeCalls.length);
  await next.evaluate((button, selector) => {
    const probe = window.__tsugiPerfAudit;
    probe.nav = null;
    button.addEventListener('click', event => {
      const start = performance.now();
      const entered = () => {
        const node = document.querySelector(selector);
        return node && node.getClientRects().length && getComputedStyle(node).visibility === 'visible';
      };
      // The second rAF is a rendering opportunity estimate, not pixel or native HWND latency.
      const inspect = () => {
        if (entered()) requestAnimationFrame(() => { probe.nav = { start, ready: performance.now(), trusted: event.isTrusted }; });
        else if (performance.now() - start < 12_000) requestAnimationFrame(inspect);
      };
      requestAnimationFrame(inspect);
    }, { capture: true, once: true });
  }, areas[to]);
  await next.click();
  await page.waitForFunction(() => window.__tsugiPerfAudit.nav !== null, null, { timeout: 12_000 });
  await page.locator(areas[to]).first().waitFor({ state: 'visible' });
  await page.locator(readyContent[to]).first().waitFor({ state:'visible', timeout:15_000 });
  const usableAt = await twoFrames(page);
  const artworkAt = to === 'video' ? await artworkReady(page) : null;
  const result = await page.evaluate(() => {
    const audit = window.__tsugiPerfAudit;
    const { start, ready, trusted } = audit.nav;
    const tasks = audit.tasks.filter(task => task.startTime >= start && task.startTime <= ready).map(task => task.duration);
    return { start, ms: ready - start, trusted, tasks };
  });
  assert.equal(result.trusted, true, 'uses actual browser pointer input');
  const traffic = await page.evaluate(start => window.__tsugiPerfBridgeCalls.slice(start), trafficOffset);
  // Explicit search/stream resolution is never part of switching hubs. Keep
  // initialization and retained status polling visible rather than pretending
  // that every background request is an unrelated provider lookup.
  assert.ok(!traffic.some(call => /^(?:youtube:(?:search|audio)|read-request:(?:tracker-search|global-catalogue))$/.test(call)), 'navigation does not perform explicit unrelated searches or load tracks');
  return { ms: round(result.ms), usableMs: round(usableAt - result.start),
    ...(artworkAt === null ? {} : { artworkMs: round(artworkAt - result.start) }),
    bridgeCalls: Object.fromEntries([...new Set(traffic)].map(kind=>[kind, traffic.filter(call=>call===kind).length])),
    longTasksMs: { count: result.tasks.length, sum: round(total(result.tasks)) }, cdp: delta(before, await browserMetrics(cdp)) };
}

async function retainedMetrics(cdp) {
  await cdp.send('HeapProfiler.collectGarbage');
  const [dom, heap] = await Promise.all([cdp.send('Memory.getDOMCounters'), cdp.send('Runtime.getHeapUsage')]);
  return { ...dom, usedHeapBytes: heap.usedSize };
}

export async function collectAppPerformance({ page, width, height, browserVersion }) {
  assert.equal(new URL(page.url()).hostname, '127.0.0.1', 'audit uses synthetic local renderer only');
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Performance.enable');
    const longTaskSupported = await setupObserver(page);
    const startupMs = await twoFrames(page);
    const startupArtworkMs = await artworkReady(page);
    line('APP_PERF_ENV', { width, height, browserVersion, narrowFirst: process.env.TSUGI_APP_PERF_ORDER === 'narrow-first', mode: process.env.TSUGI_APP_PERF_RENDERER || 'unspecified',
      platform: platform(), arch: arch(), osRelease: release(), cpus: cpus().length, memoryMiB: Math.round(totalmem() / 1024 ** 2),
      longTaskSupported, ...await page.evaluate(() => ({ deviceScaleFactor: devicePixelRatio,
        reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
        reducedTransparency: matchMedia('(prefers-reduced-transparency: reduce)').matches })),
      loadToVerifiedAioReadyMs: round(startupMs), loadToVerifiedAioArtworkMs: round(startupArtworkMs), revision: process.env.TSUGI_APP_PERF_REVISION ?? null });

    // Isolate two idle bandwidth refresh intervals from navigation/scroll,
    // with the exact same populated native transfer fixture.
    if (process.env.TSUGI_APP_PERF_VAULT_IDLE === '1') {
      await measureSwitch(page, cdp, 'video', 'music');
      await page.locator(readyContent.music).first().waitFor({state:'visible', timeout:15000});
      await page.waitForTimeout(600);
      await measureSwitch(page,cdp,'music','read');
      await page.locator(readyContent.read).first().waitFor({state:'visible', timeout:15000});
      const vaultSwitch = await measureSwitch(page,cdp,'read','vault');
      await page.locator(readyContent.vault).first().waitFor({state:'visible',timeout:15000});
      await page.waitForTimeout(850);
      const idleBefore=await browserMetrics(cdp);
      const idleStart=await page.evaluate(()=>performance.now());
      const initialRows=await page.locator('[data-vault-job-id^="vault-performance-download-"]').count();
      const mountedMenus=await page.locator('[data-page="vault"] [data-ui="watch-catalogue-menu-host"]').count();
      await page.waitForTimeout(4400);
      const idleEnd=await page.evaluate(()=>performance.now());
      const idleTasks=await page.evaluate(({start,end})=>window.__tsugiPerfAudit.tasks.filter(t=>t.startTime>=start&&t.startTime<=end).map(t=>t.duration),{start:idleStart,end:idleEnd});
      const chart=await page.locator('.tsugi-dashboard-sparkline path').getAttribute('d');
      line('APP_PERF_VAULT_IDLE',{width,vaultSwitch,initialRows,mountedMenus,chart,sampledMs:round(idleEnd-idleStart),cdp:delta(idleBefore,await browserMetrics(cdp)),longTasksMs:idleTasks});
      return;
    }
    const loops = [1, 2, 3, 4], transitions = [], memory = [];
    const routes = ['video', 'music', 'read', 'vault', 'video'];
    for (const loop of loops) {
      for (let i = 1; i < routes.length; i++) {
        const from = routes[i - 1], to = routes[i];
        const move = await measureSwitch(page, cdp, from, to);
        const row = { width, loop, firstRoundTrip: loop === 1, from, to, ...move };
        transitions.push(row);
        line('APP_PERF_NAV', row);
        // Scroll starts only after the destination content is usable.
        await page.waitForTimeout(180);
        if (loop <= 3) line('APP_PERF_SCROLL', { width, loop, area: to, ...await sampleScroll(page, cdp, to) });
      }
      await page.waitForTimeout(220);
      const retained = await retainedMetrics(cdp);
      memory.push({ loop, ...retained });
      line('APP_PERF_RETAINED', { width, loop, ...retained });
    }
    for (let i = 1; i < routes.length; i++) {
      const from = routes[i - 1], to = routes[i];
      line('APP_PERF_NAV_SUMMARY', { width, from, to,
        firstMs: transitions.find(row => row.from === from && row.to === to).ms,
        warmMs: stats(transitions.filter(row => row.from === from && row.to === to && !row.firstRoundTrip).map(row => row.ms)),
        firstUsableMs: transitions.find(row => row.from === from && row.to === to).usableMs,
        warmUsableMs: stats(transitions.filter(row => row.from === from && row.to === to && !row.firstRoundTrip).map(row => row.usableMs)),
        ...(to === 'video' ? { artworkMs: stats(transitions.filter(row=>row.from===from&&row.to===to).map(row=>row.artworkMs)) } : {}),
      });
    }
    line('APP_PERF_RETAINED_SUMMARY', { width, afterFirstRoundTrip: memory[0], afterLastRoundTrip: memory.at(-1), note: 'post-GC diagnostic, not a proof of leak or absence of one' });
  } finally {
    await page.evaluate(() => {
      const audit = window.__tsugiPerfAudit;
      audit?.stopScroll?.();
      audit?.observer?.disconnect();
      delete window.__tsugiPerfAudit;
    }).catch(() => {});
    await cdp.detach();
  }
}

export function installAppPerformanceFixture() {
  if (window.top !== window) return;
  const yt = 'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
  localStorage.setItem('aiostreams-desktop-music-remember-v1', 'true');
  localStorage.setItem('aiostreams-desktop-music-sources-v1', JSON.stringify([{ id: yt, kind: 'youtube-music', url: 'https://music.youtube.com/' }]));
  localStorage.setItem('tsugi.vault.intro', 'seen');
  const native = window.__readerFixture;
  const bridge = window.aiostreamsApp, send = bridge.send.bind(bridge);
  window.__tsugiPerfBridgeCalls = [];
  bridge.send = message => {
    if (message.type === 'youtube-music-request') window.__tsugiPerfBridgeCalls.push('youtube:' + message.operation);
    else if (['read-request','profile-request'].includes(message.type))
      window.__tsugiPerfBridgeCalls.push(message.type + ':' + message.action?.kind);
    else if (/^(?:vault-|download-)/.test(message.type)) window.__tsugiPerfBridgeCalls.push(message.type);
    return send(message);
  };
  native.performanceRows = Array.from({ length: 60 }, (_, i) => ({
    id: String(100 + i), sourceId: '12345', title: 'Performance manga ' + String(i + 1).padStart(2, '0'),
    author: 'Fixture artist', thumbnailUrl: '/api/v1/manga/' + (100 + i) + '/thumbnail', inLibrary: true,
    unreadCount: 2, categories: { nodes: [] },
  }));
  native.vaultFolder = 'Fixture downloads';
  native.vaultJobs = Array.from({ length: 32 }, (_, i) => ({
    id: 'vault-performance-download-' + i, vault_title: 'Performance download ' + (i + 1) + '.m4a',
    vault_direct: true, state: i < 7 ? 'queued' : i < 10 ? 'downloading' : 'done',
    bytes: i < 7 ? 0 : i < 10 ? 2048 : 16384, total: 16384, error: null,
  }));
}
