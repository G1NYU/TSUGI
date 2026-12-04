import { t } from '@lingui/core/macro';
import type { PlayerPalette } from '@/lib/music/player-theme';

type Props = {
  position: number;
  duration: number;
  paused: boolean;
  palette: PlayerPalette;
  reactive?: boolean;
  onSeek(seconds: number): void;
};

// A continuous native range with a segmented pixel ruler. Measured audio
// modulates the played pixels only. Native focus, keyboard and hit area stay intact.
export function DotSeeker({ position, duration, paused, palette, onSeek, reactive = false }: Props) {
  const available = Number.isFinite(duration) && duration > 0;
  const max = available ? duration : 1;
  const value = available && Number.isFinite(position) ? Math.min(max, Math.max(0, position)) : 0;
  const progress = (value / max) * 100;
  return (
    <div className="tsugi-dot-seeker relative flex h-6 min-w-0 flex-1 items-center" data-seek-motion={reactive ? 'on' : 'off'} data-seek-style="pixel">
      <span aria-hidden className="tsugi-dot-track" style={{color:palette.muted}} />
      <span aria-hidden className="tsugi-dot-track tsugi-dot-played"
        style={{color:palette.accent, width: `${progress}%`}}
        data-playing={!paused && available ? 'true' : 'false'}>
      </span>
      <input type="range" min={0} max={max} step={0.1} value={value}
        disabled={!available} onChange={(event) => onSeek(Number(event.target.value))}
        aria-label={t`Seek position`}
        className="tsugi-dot-input absolute inset-0 h-full w-full cursor-pointer" />
    </div>
  );
}
