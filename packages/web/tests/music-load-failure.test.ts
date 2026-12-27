import { describe, expect, it } from 'vitest';
import { musicLoadFailure } from '../src/lib/music/load-failure';

describe('music catalogue recovery', () => {
  it('distinguishes confirmed offline, timeout, authorization, missing and throttling', () => {
    expect(musicLoadFailure(new Error('x'), true)).toBe('offline');
    expect(musicLoadFailure(new DOMException('', 'TimeoutError'))).toBe('timeout');
    expect(musicLoadFailure(new Error('YouTube Music did not answer.'))).toBe('timeout');
    expect(musicLoadFailure(new Error('SoundCloud search timed out.'))).toBe('timeout');
    for (const [status, kind] of [[401,'authorization'],[403,'authorization'],[404,'missing'],[410,'missing'],[429,'rate'],[503,'unavailable']] as const)
      expect(musicLoadFailure(new Error(`Request failed (HTTP ${status}).`))).toBe(kind);
  });
  it('does not make guesses from arbitrary provider text or expose URLs', () => {
    expect(musicLoadFailure(new Error('https://secret.invalid/token/403'))).toBe('unavailable');
    expect(musicLoadFailure(new Error('failed to fetch'))).toBe('unavailable');
    expect(musicLoadFailure(new Error('no data'))).toBe('unavailable');
  });
});
