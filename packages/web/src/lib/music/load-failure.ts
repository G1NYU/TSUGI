/** Only classify known conditions; arbitrary provider text may contain secrets. */
export function musicLoadFailure(reason: unknown, offline = false): 'offline' | 'timeout' | 'authorization' | 'missing' | 'rate' | 'unavailable' {
  if (offline) return 'offline';
  const message = reason instanceof Error ? reason.message : '';
  if (reason instanceof Error && (reason.name === 'TimeoutError' || /^(?:YouTube Music did not answer|SoundCloud search timed out)\.$/.test(message))) return 'timeout';
  const status = /^Request failed \(HTTP (\d{3})\)\.$/.exec(message)?.[1];
  if (status === '401' || status === '403') return 'authorization';
  if (status === '404' || status === '410') return 'missing';
  if (status === '429') return 'rate';
  return 'unavailable';
}
