import React from 'react';
import { t } from '@lingui/core/macro';
import { DropdownMenu, DropdownMenuItem, DropdownMenuLabel } from '@aiostreams/ui/dropdown-menu';
import { useLatest } from '@/hooks/use-latest';

export type SleepTimer = {
  minutesLeft: number | null;
  start(minutes: number): void;
  cancel(): void;
};

/** A session-only wall-clock timer, independent of media time or playback speed. */
export function useSleepTimer(onExpire: () => void, enabled = true, scope?: string): SleepTimer {
  const expire = useLatest(onExpire);
  const [deadline, setDeadline] = React.useState<number | null>(null);
  const [minutesLeft, setMinutesLeft] = React.useState<number | null>(null);
  const cancel = React.useCallback(() => {
    setDeadline(null);
    setMinutesLeft(null);
  }, []);
  React.useEffect(() => { cancel(); }, [enabled, scope, cancel]);
  React.useEffect(() => {
    if (!enabled || deadline === null) return;
    let fired = false;
    const tick = () => {
      if (fired) return;
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        fired = true;
        cancel();
        expire.current();
      } else setMinutesLeft(Math.ceil(remaining / 60000));
    };
    const interval = window.setInterval(tick, 1000);
    const timeout = window.setTimeout(tick, Math.max(0, deadline - Date.now()));
    document.addEventListener('visibilitychange', tick);
    tick();
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(timeout);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [deadline, enabled, expire, cancel]);
  return {
    minutesLeft,
    start(minutes) {
      if (!enabled) return;
      setMinutesLeft(minutes);
      setDeadline(Date.now() + minutes * 60000);
    },
    cancel,
  };
}

export function SleepTimerMenu({ timer, trigger, onOpenChange, video = false, episodeEnd }: {
  timer: SleepTimer;
  trigger: React.ReactNode;
  onOpenChange?(open: boolean): void;
  video?: boolean;
  episodeEnd?: { active: boolean; set(active: boolean): void };
}) {
  const minutesLeft = timer.minutesLeft;
  return <DropdownMenu trigger={trigger} side="top" align="end" sideOffset={8}
    onOpenChange={onOpenChange} data-name="sleep-timer"
    className={video ? 'bg-gray-950/95 min-w-[12rem]' : 'min-w-[12rem]'}>
    <DropdownMenuLabel>{episodeEnd?.active ? t`Stop at end of episode` : minutesLeft === null ? (video ? t`Pause this video after` : t`Pause playback after`) : t`Pause in ${minutesLeft} min`}</DropdownMenuLabel>
    {[15, 30, 45, 60, 90].map(minutes =>
      <DropdownMenuItem key={minutes} onSelect={() => { episodeEnd?.set(false); timer.start(minutes); }}>{t`${minutes} minutes`}</DropdownMenuItem>
    )}
    {episodeEnd && !episodeEnd.active && <DropdownMenuItem onSelect={() => { timer.cancel(); episodeEnd.set(true); }}>{t`Stop after this episode`}</DropdownMenuItem>}
    {(timer.minutesLeft !== null || episodeEnd?.active) && <DropdownMenuItem onSelect={() => { timer.cancel(); episodeEnd?.set(false); }}>{t`Cancel sleep timer`}</DropdownMenuItem>}
  </DropdownMenu>;
}
