/* eslint-disable lingui/no-unlocalized-strings -- Native diagnostic categories must remain stable and are not user-facing UI copy. */
import React from 'react';
import { useSession } from '@/lib/jellyfin/session';
import { useItem } from '@/lib/jellyfin/queries';
import { useFeature } from '@/lib/jellyfin/server-info';
import { appBridge, appLog } from '@/lib/hosts/shell/bridge';
import { AddonError, listAddonProfiles, refractServerStatus, refractServerReceipt, recordRefractServer, subscribeAddonProfileScope, type RefractReceiptState, type WatchProgress } from '@/lib/hosts/shell/stremio';
import type { BaseItemDto } from '@/lib/jellyfin/types';
import type { PlayerController } from './controller';
import { serverRefractScope, serverWatchIdentity, serverWatchProgress, type ServerMedia } from './server-refract-identity';

import { retryServerRefract } from './server-refract-retry';

const isTransient = (error: unknown) => error instanceof AddonError && ['network', 'busy'].includes(error.code);

type Binding = { profileId: number; scope: string; bindingId: string; threshold: number | null };
type Viewing = {
  base: string; userId: string; media: string; listeners: Set<() => void>; attempted: boolean; binding: Promise<Binding | null>;
  recorded: boolean; busy: boolean; revoked?: boolean; pending?: WatchProgress; reportedIssue?: string; localFailure?: string;
};
const viewings = new Map<string, Viewing>();

async function captureBinding(base: string, userId: string): Promise<Binding | null> {
  const scope = await serverRefractScope(base, userId);
  if (!scope) { appLog('warn', 'Refract: server account scope unavailable'); return null; }
  // Retry only before a profile is captured; subsequent status and record
  // retries stay on that exact profile/account/binding, never a new linkage.
  const { activeProfileId: profileId } = await retryServerRefract(listAddonProfiles, isTransient);
  const status = await retryServerRefract(() => refractServerStatus(profileId, scope), isTransient);
  if (!status.enabled || !status.bindingId) {
    appLog('info', !status.connected ? 'Refract: not connected' : !status.bindingId ? 'Refract: server account not linked' : 'Refract: tracking disabled');
    return null;
  }
  return { profileId, scope, bindingId: status.bindingId, threshold: status.threshold };
}

function viewingFor(id: string, base: string, userId: string, media: string): Viewing | null {
  const existing = viewings.get(id);
  if (existing) return existing.base === base && existing.userId === userId && existing.media === media ? existing : null;
  const next: Viewing = {
    base, userId, media, listeners:new Set(), attempted:false, binding: captureBinding(base, userId).catch(() => { appLog('warn', 'Refract: could not read local tracking binding'); return null; }), recorded: false, busy: false,
  };
  viewings.set(id, next);
  if (viewings.size > 64) {
    const oldest = viewings.keys().next().value;
    if (oldest !== undefined) viewings.delete(oldest);
  }
  return next;
}

/** Serialize samples, retain a pending completion during an in-flight call,
 * and let the native queue's durable viewing receipt settle retries. */
function submit(viewing: Viewing, id: string, progress: WatchProgress) {
  if (viewing.recorded || viewing.revoked) return;
  if (!viewing.pending?.completed || progress.completed) viewing.pending = progress;
  if (viewing.busy) return;
  viewing.busy = true;
  void (async () => {
    const binding = await viewing.binding;
    if (!binding || viewing.revoked) { viewing.pending = undefined; return; }
    while (viewing.pending && !viewing.recorded && !viewing.revoked) {
      const current = viewing.pending;
      viewing.pending = undefined;
      if (!current.completed && (binding.threshold === null || current.positionMs * 100 < current.durationMs * binding.threshold)) continue;
      viewing.attempted=true;
      try {
        viewing.recorded = await retryServerRefract(() => {
          if (viewing.revoked) throw new AddonError('profile-changed');
          return recordRefractServer(binding.profileId, binding.scope, binding.bindingId, current, id);
        }, isTransient);
        viewing.localFailure = viewing.recorded ? undefined : 'not-queued';
        if (viewing.recorded) appLog('info', 'Refract: local receipt confirmed; remote delivery not assumed');
        else if (viewing.reportedIssue !== 'not-queued') {
          viewing.reportedIssue = 'not-queued';
          appLog('warn', 'Refract: native queue declined watch');
        }
      } catch (error) {
        const reason = error instanceof AddonError && ['network', 'busy', 'profile-changed', 'refract-conflict', 'refract-queue-full', 'invalid-watch-progress', 'refract-unmatched', 'refract-disconnected'].includes(error.code) ? error.code : 'request';
        viewing.localFailure = reason;
        if (viewing.reportedIssue !== reason) {
          viewing.reportedIssue = reason;
          appLog('warn', `Refract: native queue error (${reason})`);
        }
        // The native actor rejects stale profiles, revoked bindings and full queues.
        // Never switch accounts or claim success on a failed write.
      } finally {
        viewing.listeners.forEach(notify => notify());
      }
    }
  })().finally(() => { viewing.busy = false; });
}

/** Server history continues through PlaybackReporter. This opt-in observer
 * only feeds native Refract for exact, linked movies and episodes. */
export function useServerRefract(player: PlayerController, item: BaseItemDto, viewingId: string | undefined, eligible: boolean) {
  const { client, user } = useSession();
  const available = useFeatureGate();
  const enabled = eligible && available;
  const directIdentity = React.useMemo(() => serverWatchIdentity(item), [item]);
  // Use the ordinary authenticated, server/user-scoped item cache; this query
  // is already shared with Now Playing. Do not query arbitrary episode IDs.
  const needsParent = enabled && !directIdentity && item.Type === 'Episode' &&
    !!(item as ServerMedia).aiostreams?.sharedId && /^b2[0-9a-f]{30}$/i.test(item.SeriesId?.replace(/-/g, '') ?? '');
  const parentQuery = useItem(needsParent ? item.SeriesId! : '');
  const parent = parentQuery.data;
  const identity = React.useMemo(() => directIdentity ?? (needsParent && parent ? serverWatchIdentity(item, parent) : null),
    [directIdentity, needsParent, item, parent]);
  const media=identity?JSON.stringify([identity.mediaType,identity.itemId,identity.videoId]):null;
  const receiptKey=enabled&&viewingId&&media?JSON.stringify([viewingId,client.base,user.Id,media]):null;
  const [delivery,setDelivery]=React.useState<{key:string;receipt:RefractReceiptState}|null>(null);
  const active = React.useRef<{ viewing: Viewing; id: string; sample: () => void; complete: () => void } | null>(null);
  const latest = React.useRef({ player, viewingId, base: client.base, userId: user.Id, media });
  latest.current = { player, viewingId, base: client.base, userId: user.Id, media };
  const started = player.state.started && player.state.loaded;
  const diagnosed = React.useRef<string>(undefined);
  React.useEffect(() => {
    if (!enabled || !started || !viewingId || identity || diagnosed.current === viewingId ||
        (item.Type !== 'Movie' && item.Type !== 'Episode') || (needsParent && parentQuery.isPending)) return;
    diagnosed.current = viewingId;
    appLog('warn', 'Refract: unsupported exact playback identity');
  }, [enabled, started, viewingId, identity, item.Type, needsParent, parentQuery.isPending]);
  React.useEffect(() => {
    if (!enabled || !identity || !viewingId || !user.Id || !started || !media || !receiptKey) return;
    const viewing = viewingFor(viewingId, client.base, user.Id, media);
    if (!viewing) return;
    let live=true, revision=0;
    const refresh=async()=>{
      if(!viewing.attempted||viewing.revoked)return;
      const request=++revision;
      try{
        const binding=await viewing.binding;
        if(!binding||!live||request!==revision)return;
        const receipt=await refractServerReceipt(binding.profileId,binding.scope,binding.bindingId,viewingId);
        if(live&&!viewing.revoked&&request===revision)setDelivery({key:receiptKey,receipt:receipt.state==='unknown'&&viewing.localFailure?{state:'needs-attention',reason:viewing.localFailure}:receipt});
      }catch{
        if(live&&!viewing.revoked&&request===revision)setDelivery(viewing.localFailure?{key:receiptKey,receipt:{state:'needs-attention',reason:viewing.localFailure}}:null);
      }
    };
    const notify=()=>{void refresh();};
    viewing.listeners.add(notify);
    const stop=appBridge()?.subscribe(message=>{
      if(message.type==='refract-status-changed')void viewing.binding.then(binding=>{
        if(live&&binding?.profileId===message.profileId)notify();
      });
    });
    const stopProfile=subscribeAddonProfileScope(()=>{
      // A viewing is bound to the profile that started it, even if a switch
      // fails or the user later returns to that profile. Do not retry under a
      // different or newly reconnected identity.
      viewing.revoked=true;
      viewing.pending=undefined;
      ++revision;
      setDelivery(null);
    });
    let last: WatchProgress | null = null;
    const update = (complete: boolean) => {
      if(viewing.revoked)return;
      const snapshot = latest.current;
      if (snapshot.viewingId !== viewingId || snapshot.base !== client.base || snapshot.userId !== user.Id || snapshot.media!==media) return;
      const current = snapshot.player;
      if (current.state.started && current.state.loaded && !current.state.error) {
        const sample = serverWatchProgress(identity, current.playhead.positionMs, current.state.durationMs, complete);
        if (sample) last = sample;
      }
      if (complete && last && !last.completed) {
        last = serverWatchProgress(identity, last.positionMs, last.durationMs, true);
      }
      if (last) submit(viewing, viewingId, last);
    };
    const observer = { viewing, id: viewingId, sample: () => update(false), complete: () => update(true) };
    active.current = observer;
    observer.sample();
    notify();
    const timer = setInterval(()=>{observer.sample();notify();}, 10_000);
    window.addEventListener('pagehide', observer.sample);
    return () => {
      live=false;viewing.listeners.delete(notify);stop?.();stopProfile();
      clearInterval(timer);
      window.removeEventListener('pagehide', observer.sample);
      // The final sample is only safe if the controller still represents this
      // viewing; otherwise the last known observation remains authoritative.
      if (active.current === observer) {
        observer.sample();
        if (last) submit(viewing, viewingId, last);
        active.current = null;
      }
    };
  }, [enabled, identity, viewingId, user.Id, client.base, started, media, receiptKey]);
  const complete=React.useCallback(() => active.current?.complete(), []);
  return {complete,receipt:started&&delivery?.key===receiptKey?delivery?.receipt:null};
}

function useFeatureGate() {
  const aio = useFeature('history');
  const bridge = appBridge();
  return aio && bridge?.platform === 'windows' && !!bridge.stremioAddons;
}
