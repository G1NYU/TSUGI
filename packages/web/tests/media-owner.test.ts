import { describe, expect, it } from 'vitest';
import { claimDesktopVideo, releaseDesktopVideo, desktopVideoActive } from '../src/lib/playback/media-owner';

describe('desktop video ownership', () => {
  it('claims synchronously before load, and a delayed close cannot release a replacement', () => {
    const first = {}, second = {}, external = {};
    const events: boolean[] = [];
    const stop = desktopVideoActive.subscribe(() => events.push(desktopVideoActive.get()));
    claimDesktopVideo(first, false);
    expect(events).toEqual([true]);
    claimDesktopVideo(second, false);
    releaseDesktopVideo(first, false);
    expect(desktopVideoActive.get()).toBe(true);
    claimDesktopVideo(external, true);
    releaseDesktopVideo(second, false);
    expect(desktopVideoActive.get()).toBe(true);
    releaseDesktopVideo(external, true);
    expect(events).toEqual([true, false]);
    stop();
  });
});
