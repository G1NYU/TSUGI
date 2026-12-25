import React from 'react';
import { t } from '@lingui/core/macro';
import { toast } from 'sonner';
import { isOfficialMigrationBuild } from '@/lib/migration-notice';
import { storage } from '@/lib/storage';
import { webRouter } from '@/router';
import './tsugi-whats-new.css';

const noticeKey = 'tsugi-whats-new-1.1.0-v1';
const noticeId = 'tsugi-whats-new-1.1.0';

const readRoute = () => webRouter.history.location.pathname;
const subscribeRoute = (notify: () => void) => webRouter.history.subscribe(notify);

/** One quiet notification for returning users. A clean install has its own
 * welcome flow; don't add migration messaging to it. Never retain the notice
 * while leaving the safe landing surfaces. */
export function TsugiWhatsNew({ returning, landing, aioLanding, onReadNotes }: {
  returning: boolean;
  landing: boolean;
  aioLanding: boolean;
  onReadNotes: () => void;
}) {
  const route = React.useSyncExternalStore(subscribeRoute, readRoute);
  const supported = isOfficialMigrationBuild();
  const safe = landing || (aioLanding && route === '/');
  const announced = React.useRef(false);

  React.useEffect(() => {
    if (!supported || announced.current || storage.get(noticeKey) === true) return;
    if (!returning) {
      // Mark this installation as already introduced before onboarding can
      // complete, so its next launch isn't mistaken for a migration.
      announced.current = true;
      storage.set(noticeKey, true);
      return;
    }
    if (!safe) return;
    const pending = window.setTimeout(() => {
      if (document.fullscreenElement || document.querySelector('dialog[open]')) return;
      announced.current = true;
      storage.set(noticeKey, true);
      toast(t`What’s new in TSUGI 1.1.0`, {
        id: noticeId,
        description: t`Meet AIOStreams, the new Tape Deck music defaults, and improved Refract tracking.`,
        duration: 15000,
        closeButton: true,
        className: 'tsugi-whats-new-toast',
        action: { label: t`Release notes`, onClick: onReadNotes },
      });
    }, 850);
    return () => {
      window.clearTimeout(pending);
      toast.dismiss(noticeId);
    };
  }, [supported, safe, returning, onReadNotes]);
  return null;
}
