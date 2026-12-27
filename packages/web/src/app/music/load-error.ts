import { t } from '@lingui/core/macro';
import { musicLoadFailure } from '@/lib/music/load-failure';

export function musicLoadError(reason: unknown, timedOut = false): string {
  const kind = musicLoadFailure(timedOut ? new DOMException('', 'TimeoutError') : reason, navigator.onLine === false);
  switch (kind) {
    case 'offline': return t`You’re offline. Reconnect and try again.`;
    case 'timeout': return t`This music source took too long to respond. Try again.`;
    case 'authorization': return t`This music source denied access. Check your connection or sign in with the provider before retrying.`;
    case 'missing': return t`This music source could not find the requested item. Try a different query or source.`;
    case 'rate': return t`This music source is receiving too many requests. Wait a moment and retry.`;
    default: return t`Could not load music from this source. Retry or check Music sources.`;
  }
}
