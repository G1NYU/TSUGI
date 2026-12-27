import React from 'react';

/** A conditionally mounted dialog otherwise loses the browser's return target
 * when React removes it after Save. Do not steal focus from a new route/modal. */
export function useNativeMusicDialog(dialog: React.RefObject<HTMLDialogElement | null>, trigger?: HTMLElement, fallback?: () => HTMLElement | null) {
  React.useLayoutEffect(() => {
    const node = dialog.current;
    if (!node || node.open) return;
    const active = document.activeElement;
    const opener = trigger ?? (active instanceof HTMLElement && !node.contains(active) ? active : null);
    node.showModal();
    return () => {
      if (node.open) node.close();
      requestAnimationFrame(() => {
        if (document.querySelector('dialog[open]')) return;
        const usable = (element:HTMLElement|null|undefined):element is HTMLElement => !!element?.isConnected &&
          !!element.getClientRects().length && !element.matches(':disabled') && !element.closest('[hidden], [inert]');
        const target = usable(opener) ? opener : fallback?.();
        const focus = document.activeElement;
        if (usable(target) && (focus === document.body || focus === document.documentElement || !focus?.isConnected))
          target.focus({ preventScroll: true });
      });
    };
  }, [dialog, trigger, fallback]);
}
