import React from 'react';
import { t } from '@lingui/core/macro';
import { settings } from '@/lib/settings';
import { useLatest } from '@/hooks/use-latest';
import type { SourceInfo } from '@/lib/jellyfin/types';
import type { PlayerState } from './controller';

// AIOStreams d6fb74c70 and 3cac11bae, adapted to TSUGI's exact resume and viewing scope.
export const shortOfTitle = (lengthMs: number, runtimeMs: number) =>
  lengthMs > 0 && runtimeMs > 0 && lengthMs < runtimeMs / 4;

export function nextVersion(versions: SourceInfo[], current: string, tried: ReadonlySet<string>) {
  // Retain provider ordering. Never wrap to an earlier candidate or retry a failed one.
  return versions.slice(versions.findIndex(v => v.Id === current) + 1)
    .find(v => !!v.Id && v.Id !== current && v.Type !== 'Placeholder' && !v.IsInfiniteStream && !tried.has(v.Id));
}

export type Retry = { label: string; run(): void };
interface Actions {
  state(): PlayerState;
  positionMs(): number;
  load(at: number): void;
  show(error: string, retry?: Retry): void;
  next(at: number, active: () => boolean): Promise<boolean>;
  preflight?(at:number,active:()=>boolean):Promise<boolean>;
}

/** Only normal AIO title playback opts in. Local/native grant, exact resume,
 * parties and external players retain their existing recovery behavior. */
export function useFailover(enabled: boolean, startMs: number, state: PlayerState, actions: Actions) {
  const latest = useLatest({enabled, actions});
  const alive = React.useRef(true);
  React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const [recovery] = React.useState(() => {
    let reopened = false, moving = false, resumeAt = startMs;
    function failed(error: string, retry?: Retry, short = false) {
      if (!alive.current || moving) return;
      const { enabled, actions } = latest.current;
      const now = actions.state();
      if (now.error) return;
      const at = short ? resumeAt : now.started ? actions.positionMs() : resumeAt;
      const load = () => { resumeAt = at; actions.load(at); };
      const show = () => actions.show(error, retry ?? { label: t`Try again`, run: load });
      if (!enabled || !settings.failover.enabled.read()) return show();
      if (!short && now.started && !reopened) {
        reopened = true;
        return load();
      }
      moving = true;
      // A late list cannot take over a closed player, or interrupt recovered playback.
      const stillFailed = () => alive.current && moving && (short || actions.positionMs() <= at + 1000);
      const active = () => stillFailed() && latest.current.enabled && settings.failover.enabled.read();
      void actions.next(at, active).catch(() => false).then(moved => {
        if (!moved && stillFailed()) show();
        if (!moved) moving = false;
      });
    }
    function preflight(){
      const {actions,enabled}=latest.current;
      if(!enabled||!actions.preflight||moving)return;
      const active=()=>alive.current&&!moving&&latest.current.enabled&&settings.failover.enabled.read()&&!latest.current.actions.state().started&&!latest.current.actions.state().paused&&!latest.current.actions.state().error;
      if(!active())return;
      void actions.preflight(resumeAt,active).catch(()=>false);
    }
    return { failed,preflight };
  });
  const probeDue=enabled&&!!actions.preflight&&!state.started&&!state.paused&&!state.error;
  React.useEffect(()=>{
    if(!probeDue||!settings.failover.enabled.read())return;
    const timer=setTimeout(()=>recovery.preflight(),8000);
    return ()=>clearTimeout(timer);
  },[probeDue,recovery]);
  const stuck = enabled && !state.paused && !state.error && (!state.started || state.waiting);
  React.useEffect(() => {
    if (!stuck || !settings.failover.enabled.read()) return;
    const timer = setTimeout(() => recovery.failed(t`The stream stalled`), state.started ? 15_000 : 25_000);
    return () => clearTimeout(timer);
  }, [stuck, recovery, state.started]);
  return recovery;
}
