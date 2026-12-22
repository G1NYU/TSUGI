import React from 'react';
import { t } from '@lingui/core/macro';
import { FiVolume2, FiVolumeX } from 'react-icons/fi';
import './volume-control.css';

export function MusicVolumeSlider({ value, onChange, label, step = 0.01, className = '', accent, quiet = false }: {
  value: number; onChange(value: number): void; label: string; step?: number; className?: string; accent?: string; quiet?: boolean;
}) {
  return <input type="range" min={0} max={1} step={step} value={value}
    onChange={event => onChange(Number(event.currentTarget.value))}
    aria-label={label} aria-valuetext={`${Math.round(value * 100)}%`}
    data-ui={quiet ? "music-volume-quiet" : "music-volume-fader"}
    style={{ '--tsugi-level': `${value * 100}%`, '--music-fader-accent': accent } as React.CSSProperties}
    className={`tsugi-volume-range ${quiet ? "" : "tsugi-music-fader"} ${className}`} />;
}


/** One consistent mute/level control for the compact dock and immersive player. */
export function VolumeControl({
  value, onChange, compact = false, showValue = false, quiet = false,
}: {
  value: number;
  onChange(next: number): void;
  compact?: boolean;
  showValue?: boolean;
  quiet?: boolean;
}) {
  const prior = React.useRef(0.7);
  const mute = value <= 0.001;
  function toggle() {
    if (!mute) {
      prior.current = value;
      onChange(0);
    } else {
      onChange(prior.current > 0 ? prior.current : 0.7);
    }
  }
  return (
    <div data-ui="tsugi-volume" className={`tsugi-volume flex items-center gap-3 ${compact ? 'tsugi-volume-compact' : ''}`}>
      <button type="button" className="tsugi-control flex size-9 shrink-0 items-center justify-center"
        data-focus={quiet ? "own" : undefined} onClick={toggle} aria-label={mute ? t`Unmute` : t`Mute`}>
        {mute ? <FiVolumeX aria-hidden className="text-lg" />
          : <FiVolume2 aria-hidden className="text-lg" />}
      </button>
      <MusicVolumeSlider value={value} onChange={onChange} label={t`Volume`} className="w-28 sm:w-36" quiet={quiet} />
      {showValue && <span className="tsugi-volume-value" aria-hidden="true">{Math.round(value * 100)}%</span>}
    </div>
  );
}
