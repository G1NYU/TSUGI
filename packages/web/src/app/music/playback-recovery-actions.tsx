import { Trans } from '@lingui/react/macro';
import type { MusicPlayerProps } from './player';

// Inline rather than a second popup: the failed queue occurrence remains selected.
export function PlaybackRecoveryActions({p}: {p: MusicPlayerProps}) {
  if (p.live || !p.error) return null;
  return <span className="inline-flex flex-wrap items-center justify-center gap-2 ms-2">
    <button type="button" className="tsugi-read-action" disabled={p.loading} onClick={p.onToggle}><Trans>Retry</Trans></button>
    {p.recoveryAction && <button type="button" className="tsugi-read-action" disabled={p.loading} onClick={p.recoveryAction.run}>{p.recoveryAction.label}</button>}
    {p.index >= 0 && p.index < p.queue.length-1 && <button type="button" className="tsugi-read-action" disabled={p.loading} onClick={()=>p.onNext()}><Trans>Skip track</Trans></button>}
  </span>;
}
