import { useEffect, useRef, useState } from 'react';
import { t } from '@lingui/core/macro';
import { LuBotMessageSquare } from 'react-icons/lu';

type SignalState = 'standby' | 'ready' | 'asking' | 'answer';
const traces = Array.from({length:4}, (_, phase) => Array.from({length:15}, (_, index) => {
  const i = index * 4 + phase;
  const spread = Math.sin(i / 59 * Math.PI) ** 1.5;
  const height = 1.4 + spread * (3 + 11 * Math.abs(Math.sin(i * .49) * Math.cos(i * .12)));
  return ['M', i * 6 + 3, (18-height).toFixed(1), 'v', (2*height).toFixed(1)].join(' ');
}).join(' '));

export function WatchTasteWave({state, onOpen}: {state:SignalState; onOpen():void}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const status = state === 'asking' ? t`Processing` : state === 'answer' ? t`Answer ready` : state === 'ready' ? t`Ready` : t`Standby`;
  return <button ref={ref} type="button" className="tsugi-taste-wave" aria-label={t`Open TSUGI Command`}
    data-signal-state={state} data-signal-visible={visible||undefined} onClick={onOpen}>
    <span className="tsugi-taste-wave-id"><LuBotMessageSquare aria-hidden="true"/>{t`TSUGI AI`}</span>
    <svg viewBox="0 0 360 36" preserveAspectRatio="none" aria-hidden="true">
      {traces.map((d,i)=><path key={d} d={d} data-phase={i} vectorEffect="non-scaling-stroke"/>) }
    </svg>
    <span className="tsugi-taste-wave-status">{status}</span>
  </button>;
}
