import assert from 'node:assert/strict';

function hotStacks({ nodes, samples }) {
  const parents = new Map();
  const frames = new Map();
  for (const { id, callFrame, children } of nodes) {
    for (const child of children ?? []) parents.set(child, id);
    const { functionName, url, lineNumber, columnNumber } = callFrame;
    // Only print local module paths, never query strings or inline script URLs.
    const path = url.startsWith('http://127.0.0.1:4179/') ? new URL(url).pathname : '';
    frames.set(id, [functionName, path, lineNumber + 1, columnNumber + 1]);
  }
  const counts = new Map();
  for (const id of samples) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts].filter(([id]) => frames.get(id)[0] !== '(idle)')
    .sort((a, b) => b[1] - a[1]).slice(0, 8).map(([id, hits]) => {
      const stack = [];
      while (id && stack.length < 10) {
        stack.push(frames.get(id));
        id = parents.get(id);
      }
      return { hits, stack };
    });
}

export async function profileScroll(page, cdp, shelf, order, phase) {
  const distance = 6000;
  const duration = 2500;
  const wheel = phase.startsWith('wheel');
  const paced = phase.endsWith('-paced');
  const dispatch = [], sent = [], trace = {};
  const collect = ({ value }) => {
    for (const { name, ph, dur } of value) {
      if (ph !== 'X' || !['Paint', 'RasterTask', 'Layout', 'UpdateLayoutTree',
        'CompositeLayers', 'DrawFrame', 'Commit', 'EventDispatch',
        'LayerTreeHostImpl::PrepareToDraw', 'Display::DrawAndSwap', 'TileManager::PrepareTiles',
        'LayerTreeHostImpl::DrawLayers', 'RasterBufferProvider::PlaybackToMemory',
        'ProxyMain::BeginMainFrame', 'SubmitCompositorFrame', 'GPUTask'].includes(name)) continue;
      const bucket = trace[name] ??= { count: 0, totalUs: 0, maxUs: 0 };
      bucket.count++;
      bucket.totalUs += dur;
      bucket.maxUs = Math.max(bucket.maxUs, dur);
    }
  };
  const root = await shelf.evaluateHandle(node => {
    node.scrollIntoView({ block: 'start', behavior: 'instant' });
    let parent = node.parentElement;
    while (parent && !(parent.scrollHeight > parent.clientHeight + 1 &&
      /^(auto|scroll)$/.test(getComputedStyle(parent).overflowY))) parent = parent.parentElement;
    return parent ?? document.scrollingElement;
  });
  const box = await root.boundingBox();
  assert.ok(box);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(600);
  await cdp.send('Profiler.enable');
  try {
    if (wheel) {
      cdp.on('Tracing.dataCollected', collect);
      await cdp.send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.frame,cc,viz,benchmark,gpu',
        transferMode: 'ReportEvents' });
    }
    await cdp.send('Profiler.start');
    await root.evaluate((el, { distance, duration, wheel }) => {
      const start = el.scrollTop;
      if (el.scrollHeight - el.clientHeight - start < distance) throw Error('Short Home range');
      const gaps = [], events = [], movement = [];
      let position = start, delta = 0;
      const record = event => {
        events.push(performance.now());
        delta += event.deltaY;
      };
      if (wheel) window.addEventListener('wheel', record, { capture: true, passive: true });
      let last, frame;
      const began = performance.now();
      function tick(now) {
        if (last !== undefined) gaps.push(now - last);
        last = now;
        if (wheel && el.scrollTop !== position) {
          position = el.scrollTop;
          movement.push(now);
        }
        const progress = Math.max(0, Math.min(1, (now - began) / duration));
        if (!wheel) el.scrollTop = start + distance * progress;
        if (wheel || progress < 1) frame = requestAnimationFrame(tick);
        else window.__homePassDone = true;
      }
      window.__homePassDone = false;
      window.__homeWheelDone = () => Math.abs(delta - distance) <= 4 &&
        Math.abs(position - start - distance) <= 4;
      window.__finishHomePass = () => {
        cancelAnimationFrame(frame);
        window.removeEventListener('wheel', record, true);
        return { events, movement, delta, moved: el.scrollTop - start, elapsed: last - began, frames: gaps.length,
          over32ms: gaps.filter(ms => ms > 32).length, maxGap: Math.max(0, ...gaps) };
      };
      frame = requestAnimationFrame(tick);
    }, { distance, duration, wheel });
    if (wheel) {
      const began = performance.now();
      const pending = [];
      for (let i = 0; i < 75; i++) {
        const delay = began + i * duration / 75 - performance.now();
        if (delay > 0) await page.waitForTimeout(delay);
        const at = performance.now();
        sent.push(at);
        const command = page.mouse.wheel(0, distance / 75).then(() => dispatch.push(performance.now() - at));
        if (paced) pending.push(command);
        else await command;
      }
      await Promise.all(pending);
      // Driver acknowledgments can precede both wheel delivery and presentation.
      // Keep late movement in the measured interval and reject incomplete passes.
      await page.waitForTimeout(250);
      await page.waitForFunction(() => window.__homeWheelDone(), null, { timeout: 6000 });
    } else {
      await page.waitForFunction(() => window.__homePassDone);
    }
    const { events, movement, delta, ...result } = await page.evaluate(() => window.__finishHomePass());
    const { profile } = await cdp.send('Profiler.stop');
    if (wheel) {
      const completed = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve));
      await cdp.send('Tracing.end');
      await completed;
      const stats = values => {
        const sorted = [...values].sort((a, b) => a - b);
        return { p50: sorted[Math.floor(sorted.length / 2)], p95: sorted[Math.floor(sorted.length * .95)],
          max: sorted.at(-1) };
      };
      const spacing = times => ({ count: times.length, span: times.at(-1) - times[0],
        ...stats(times.slice(1).map((time, i) => time - times[i])) });
      console.log('HOME_WHEEL', JSON.stringify({ order, phase, width: page.viewportSize().width,
        sent: spacing(sent), dispatchMs: stats(dispatch), received: spacing(events), delta,
        movement: spacing(movement), trace }));
      assert.ok(events.length && movement.length, 'No browser wheel or movement samples');
    }
    console.log('HOME_PROFILE', JSON.stringify({ order, phase, width: page.viewportSize().width,
      ...result, samples: profile.samples.length, hot: hotStacks(profile) }));
    assert.ok(result.frames > 0 && Math.abs(result.moved - distance) <= 4, 'Incomplete Home pass');
  } finally {
    if (wheel) cdp.off('Tracing.dataCollected', collect);
    await cdp.send('Profiler.disable');
    await root.dispose();
  }
  if (phase === 'wheel') {
    await profileScroll(page, cdp, shelf, order, 'wheel-paced');
    if (page.viewportSize().width === 2048) {
      // Remove only artwork paint in this page. Keep decoded images and card layout.
      const selector = '[data-ui="watch-catalogue-shelf"] [data-ui="poster-card"] [data-ui="artwork"]';
      const measurement = () => page.evaluate(selector => {
        const images = [...document.querySelectorAll(selector)];
        const card = document.querySelector('[data-ui="watch-catalogue-shelf"] [data-ui="poster-card"]');
        return { count: images.length, visible: images.filter(img => getComputedStyle(img).visibility !== 'hidden').length,
          size: [card.offsetWidth, card.offsetHeight] };
      }, selector);
      const before = await measurement();
      assert.ok(before.visible > 0);
      const style = await page.addStyleTag({ content: selector + ' { visibility: hidden !important; }' });
      try {
        const hidden = await measurement();
        assert.equal(hidden.visible, 0);
        assert.ok(hidden.count > 0);
        assert.deepEqual(hidden.size, before.size);
        console.log('HOME_ART_CONTROL', JSON.stringify({ order, before, hidden }));
        await profileScroll(page, cdp, shelf, order, 'wheel-hidden-art-paced');
      } finally {
        await style.evaluate(node => node.remove());
      }
      assert.ok((await measurement()).visible > 0);
      await profileScroll(page, cdp, shelf, order, 'wheel-restored-art-paced');
    }
    const control = await page.context().browser().newPage({ viewport: page.viewportSize(), reducedMotion: "reduce" });
    try {
      await control.setContent('<style>body{margin:0}main{overflow:auto;height:100vh}section{height:10000px;background:repeating-linear-gradient(#eee,#fff 80px)}</style><main><section></section></main>');
      const session = await control.context().newCDPSession(control);
      for (const mode of ['wheel-control', 'wheel-control-paced']) {
        await profileScroll(control, session, control.locator('section'), order, mode);
      }
    } finally {
      await control.close();
      await page.bringToFront();
    }
  }
}
