import { createLive } from '../live-value';

/** Native video owns each player slot until it is stopped or handed over.
 * A late close from the old player cannot release its replacement. */
const owners: [object | null, object | null] = [null, null];
export const desktopVideoActive = createLive(false);
export const desktopMusicBusy = createLive(false);

export function claimDesktopVideo(owner: object, external: boolean) {
  owners[Number(external)] = owner;
  desktopVideoActive.set(true);
}

export function releaseDesktopVideo(owner: object, external: boolean) {
  const slot = Number(external);
  if (owners[slot] !== owner) return;
  owners[slot] = null;
  desktopVideoActive.set(owners.some(Boolean));
}
