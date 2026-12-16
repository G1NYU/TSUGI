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
  const wheel = phase === 'wheel';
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
    await cdp.send('Profiler.start');
    await root.evaluate((el, { distance, duration, wheel }) => {
      const start = el.scrollTop;
      if (el.scrollHeight - el.clientHeight - start < distance) throw Error('Short Home range');
      const gaps = [];
      let last, frame;
      const began = performance.now();
      function tick(now) {
        if (last !== undefined) gaps.push(now - last);
        last = now;
        const progress = Math.max(0, Math.min(1, (now - began) / duration));
        if (!wheel) el.scrollTop = start + distance * progress;
        if (wheel || progress < 1) frame = requestAnimationFrame(tick);
        else window.__homePassDone = true;
      }
      window.__homePassDone = false;
      window.__finishHomePass = () => {
        cancelAnimationFrame(frame);
        return { moved: el.scrollTop - start, elapsed: last - began, frames: gaps.length,
          over32ms: gaps.filter(ms => ms > 32).length, maxGap: Math.max(0, ...gaps) };
      };
      frame = requestAnimationFrame(tick);
    }, { distance, duration, wheel });
    if (wheel) {
      const began = performance.now();
      for (let i = 0; i < 75; i++) {
        const delay = began + i * duration / 75 - performance.now();
        if (delay > 0) await page.waitForTimeout(delay);
        await page.mouse.wheel(0, distance / 75);
      }
      await page.waitForTimeout(250);
    } else {
      await page.waitForFunction(() => window.__homePassDone);
    }
    const result = await page.evaluate(() => window.__finishHomePass());
    const { profile } = await cdp.send('Profiler.stop');
    console.log('HOME_PROFILE', JSON.stringify({ order, phase, width: page.viewportSize().width,
      ...result, samples: profile.samples.length, hot: hotStacks(profile) }));
    assert.ok(result.frames > 0 && Math.abs(result.moved - distance) <= 4, 'Incomplete Home pass');
  } finally {
    await cdp.send('Profiler.disable');
    await root.dispose();
  }
}
