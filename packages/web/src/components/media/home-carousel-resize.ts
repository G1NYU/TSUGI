import type { CarouselApi } from '@aiostreams/ui/carousel';

type Row = NonNullable<CarouselApi>;
type Batch = {
  rows: Set<Row>;
  timer: number | null;
  frame: number | null;
};

const QUIET_MS = 140;
const batches = new WeakMap<Window, Batch>();
const viewports = new WeakMap<Row, string>();

function visibleHome(root: HTMLElement): boolean {
  if (!root.isConnected || root.closest('[hidden], [inert]')) return false;
  const page = root.closest('[data-page]');
  switch (page?.getAttribute('data-page')) {
    case 'home':
      return !!root.closest('[data-ui="home-rows"]');
    case 'direct-watch':
      return !!root.closest('[data-ui="watch-catalogue-board"][data-watch-home="true"]');
    default:
      return false;
  }
}

function cancelScheduled(view: Window, batch: Batch) {
  if (batch.timer !== null) view.clearTimeout(batch.timer);
  if (batch.frame !== null) view.cancelAnimationFrame(batch.frame);
  batch.timer = null;
  batch.frame = null;
}

function scheduleFrame(view: Window, batch: Batch) {
  if (!batch.rows.size) return;
  // The host can report actual pointer-held window sizing, including pauses.
  // Never do the synchronous per-row layout read until that drag has ended.
  if (view.document.documentElement.dataset.tsugiNativeResizeHeld === 'true') {
    batch.timer = view.setTimeout(() => {
      batch.timer = null;
      scheduleFrame(view, batch);
    }, QUIET_MS);
    return;
  }
  batch.frame = view.requestAnimationFrame(() => {
    batch.frame = null;
    const row = batch.rows.values().next().value;
    if (!row) return;
    batch.rows.delete(row);
    if (visibleHome(row.rootNode())) {
      row.reInit();
      row.emit('resize');
    }
    scheduleFrame(view, batch);
  });
}

// During live window sizing, every Embla instance normally rereads the
// geometry of all its cards. Those synchronous reads compete with the frame
// painting the new outer edge and the window controls. Leave the live layout
// alone and update Home carousel positions once the viewport has settled.
export function deferHomeCarouselResize(row: Row): boolean {
  const root = row.rootNode();
  const view = root.ownerDocument.defaultView;
  if (!view || !visibleHome(root)) {
    removeHomeCarouselResize(row);
    return false;
  }

  const size = [view.innerWidth, view.innerHeight].join(':');
  const previous = viewports.get(row);
  viewports.set(row, size);
  let batch = batches.get(view);
  const held = view.document.documentElement.dataset.tsugiNativeResizeHeld === 'true';
  if (!held && (previous === undefined || previous === size) && !batch?.rows.has(row)) return false;
  if (!batch) {
    batch = { rows: new Set(), timer: null, frame: null };
    batches.set(view, batch);
  }

  batch.rows.add(row);
  cancelScheduled(view, batch);
  const pending = batch;
  pending.timer = view.setTimeout(() => {
    pending.timer = null;
    scheduleFrame(view, pending);
  }, QUIET_MS);
  return true;
}

export function removeHomeCarouselResize(row: Row) {
  viewports.delete(row);
  const view = row.rootNode().ownerDocument.defaultView;
  const batch = view && batches.get(view);
  if (!view || !batch) return;
  batch.rows.delete(row);
  if (!batch.rows.size) cancelScheduled(view, batch);
}
