import { useLayoutEffect, useRef } from 'react';

// Search and the media switcher each have their own treatment. Prefer a real
// route over a nested location, then a toggle in hubs that use pressed filters.
const choices = [
  '.tsugi-rail-local button[aria-current="page"]:not([data-rail-primary])',
  '.tsugi-rail-local button[aria-current="location"]:not([data-rail-primary])',
  '.tsugi-rail-local button[aria-pressed="true"]:not([data-rail-primary])',
];

/** One persistent, decorative tile in the scrolling navigation coordinate
 * space. The native CSS transition retargets from its painted position. */
export function RailSelectionGlide() {
  const ref = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const marker = ref.current;
    const host = marker?.parentElement;
    if (!marker || !host) return;
    let active: HTMLButtonElement | undefined;

    function sync() {
      if (!host || !marker) return;
      const next = choices.flatMap(selector => Array.from(host.querySelectorAll<HTMLButtonElement>(selector)))
        .find(node => node.offsetWidth && (node.getAttribute('aria-current') !== 'location' || matchMedia('(max-width:760px)').matches));
      if (next !== active) {
        if (active) {
          resize.unobserve(active);
          active.removeAttribute('data-rail-glide-current');
        }
        active = next;
        if (next) resize.observe(next);
      }
      if (!next) {
        marker.hidden = true;
        delete marker.dataset.ready;
        return;
      }
      const bounds = next.getBoundingClientRect();
      const frame = host.getBoundingClientRect();
      const x = bounds.left - frame.left - host.clientLeft + host.scrollLeft;
      const y = bounds.top - frame.top - host.clientTop + host.scrollTop;
      marker.style.transform = `translate3d(${x}px,${y}px,0)`;
      marker.style.width = `${bounds.width}px`;
      marker.style.height = `${bounds.height}px`;
      marker.hidden = false;
      next.setAttribute('data-rail-glide-current', '');
      if (!marker.dataset.ready) {
        // Establish the initial paint without sliding from the top left.
        void marker.offsetWidth;
        marker.dataset.ready = 'true';
      }
    }

    const resize = new ResizeObserver(sync);
    resize.observe(host);
    const changes = new MutationObserver(records => {
      if (records.some(record => record.target !== marker)) sync();
    });
    changes.observe(host, {
      attributes: true, attributeFilter: ['aria-current', 'aria-pressed', 'hidden'],
      subtree: true, childList: true,
    });
    sync();
    return () => {
      changes.disconnect();
      resize.disconnect();
      active?.removeAttribute('data-rail-glide-current');
    };
  }, []);

  return <span ref={ref} className="tsugi-rail-selection-glide" aria-hidden="true" hidden />;
}
