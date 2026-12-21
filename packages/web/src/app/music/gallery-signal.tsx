import { Trans } from '@lingui/react/macro';
import './gallery-signal.css';

// SynthKit-inspired relative-level instrument, not calibrated dB/VU.
// The existing player sampler drives the needle; it receives no mock signal.
export function GallerySignal({ paused, unavailable }: { paused: boolean; unavailable: boolean }) {
  return <figure className="oto-gallery-meter" data-ui="expanded-audio-level" data-idle={unavailable || paused || undefined}>
    <svg viewBox="0 0 74 40" aria-hidden="true">
      <path className="oto-meter-track" d="M9 29a32 32 0 0 1 56 0M14 25l4 4m6-11 2 5m11-8v6m11-3-2 5m12 2-4 4"/>
      <path className="oto-meter-band" d="M52 15a32 32 0 0 1 13 14"/>
      <path className="oto-meter-needle" d="M37 38V12"/>
      <circle cx="37" cy="38" r="2" className="oto-meter-bearing"/>
    </svg>
    <figcaption>
      <strong><Trans>Audio level</Trans></strong>
      {unavailable ? <span><Trans>Unavailable</Trans></span> : paused ? <span><Trans>Paused</Trans></span> : <>
        <span className="oto-meter-wait"><Trans>No signal</Trans></span>
        <span className="oto-meter-active"><Trans>Relative</Trans></span>
        <span className="oto-meter-reduced"><Trans>Static</Trans></span>
      </>}
    </figcaption>
  </figure>;
}
