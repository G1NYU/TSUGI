import { useLayoutEffect, useRef } from 'react';

/** A persistent marker can reverse in flight. Selection takes effect in the
 * same render; only the marker's painted position and width ease afterward. */
export function SelectionGlide({ kind, selection }: { kind: 'underline' | 'pill' | 'rail'; selection: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const marker = ref.current;
    const host = marker?.parentElement;
    if (!marker || !host) return;
    function align() {
      if (!host || !marker) return;
      const button = host.querySelector<HTMLButtonElement>(':scope > button:is([aria-pressed="true"],[aria-current="page"])');
      if (!button || !button.offsetWidth) {
        marker.hidden = true;
        return;
      }
      marker.hidden = false;
      const underline = kind === 'underline';
      const rail = kind === 'rail';
      const inset = underline ? 0 : rail ? 6 : 1;
      const left = button.offsetLeft + (rail ? (getComputedStyle(host).direction === 'rtl' ? button.offsetWidth - 5 : 3) : inset);
      const top = button.offsetTop + (underline ? button.offsetHeight - 2 : inset);
      marker.style.transform = `translate3d(${left}px, ${top}px, 0)`;
      marker.style.inlineSize = `${rail ? 2 : button.offsetWidth - inset * 2}px`;
      marker.style.blockSize = `${underline ? 2 : button.offsetHeight - inset * 2}px`;
      if (!marker.dataset.ready) {
        // Commit the initial position before allowing later transitions.
        void marker.offsetWidth;
        marker.dataset.ready = 'true';
      }
    }
    align();
    const observer = new ResizeObserver(align);
    observer.observe(host);
    for (const button of host.querySelectorAll(':scope > button')) observer.observe(button);
    return () => observer.disconnect();
  }, [kind, selection]);
  return <span ref={ref} className="tsugi-selection-glide" aria-hidden="true" />;
}
