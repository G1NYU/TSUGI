import assert from 'node:assert/strict';
import test from 'node:test';
import { createDeferredCarouselResize } from '../../ui/src/carousel/defer-resize.ts';

function fixture() {
  const pendingFrames = new Map<number, () => void>();
  const pendingTasks = new Map<number, () => void>();
  let token = 0;
  const enqueue = (queue: typeof pendingTasks, fn: () => void) => {
    queue.set(++token, fn);
    return token;
  };
  const flush = (queue: typeof pendingTasks) => {
    const callbacks = [...queue.values()];
    queue.clear();
    callbacks.forEach(fn => fn());
  };
  const view = {
    requestAnimationFrame: (fn: () => void) => enqueue(pendingFrames, fn),
    cancelAnimationFrame: (id: number) => pendingFrames.delete(id),
    setTimeout: (fn: () => void) => enqueue(pendingTasks, fn),
    clearTimeout: (id: number) => pendingTasks.delete(id),
  };
  const root = { isConnected: true, ownerDocument: { defaultView: view } };
  const container = { offsetWidth: 800 };
  const slide = { offsetWidth: 200 };
  let geometry = { containerRect: { width: 800 }, slideRects: [{ width: 200 }] };
  const events: string[] = [];
  const book = createDeferredCarouselResize();
  const api = {
    rootNode: () => root,
    containerNode: () => container,
    slideNodes: () => [slide],
    internalEngine: () => geometry,
    reInit: () => {
      events.push('reInit');
      geometry = { containerRect: { width: container.offsetWidth }, slideRects: [{ width: slide.offsetWidth }] };
    },
    emit: (name: string) => events.push(name),
  };
  return {
    ...book, root, container, slide, api, events,
    frame: () => flush(pendingFrames),
    task: () => flush(pendingTasks),
    deliver: () => book.watchResize(api as unknown as Parameters<typeof book.watchResize>[0]),
  };
}

test('coalesces resize notices without rebuilding until the post-frame task', () => {
  const f = fixture();
  f.container.offsetWidth = 1200;
  assert.equal(f.deliver(), false);
  f.container.offsetWidth = 1500;
  assert.equal(f.deliver(), false);
  f.frame();
  assert.deepEqual(f.events, []);
  f.task();
  assert.deepEqual(f.events, ['reInit', 'resize']);
  assert.equal(f.api.internalEngine().containerRect.width, 1500);
});

test('skips unchanged width, but handles a resized card even if the row is unchanged', () => {
  const f = fixture();
  f.deliver();
  f.frame();
  f.task();
  assert.deepEqual(f.events, []);
  f.slide.offsetWidth = 215;
  f.deliver();
  f.frame();
  f.task();
  assert.deepEqual(f.events, ['reInit', 'resize']);
});

test('drops scheduled work after teardown or an intervening engine rebuild', () => {
  const early = fixture();
  early.container.offsetWidth = 1200;
  early.deliver();
  early.cancel();
  early.frame();
  early.task();
  assert.deepEqual(early.events, []);

  const detached = fixture();
  detached.container.offsetWidth = 1200;
  detached.deliver();
  detached.frame();
  detached.root.isConnected = false;
  detached.task();
  assert.deepEqual(detached.events, []);

  const rebuilt = fixture();
  rebuilt.container.offsetWidth = 1200;
  rebuilt.deliver();
  rebuilt.api.reInit();
  rebuilt.frame();
  rebuilt.task();
  assert.deepEqual(rebuilt.events, ['reInit']);
});
