import { BrushClose, BrushDisc } from '@/components/tsugi-icons';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import type React from 'react';
import type { MusicPlayerProps } from './player';
import { MusicArtwork } from './music-artwork';
import { QueueControls, ClearUpcoming } from './queue-controls';
import { AutoMixControl } from './automix-control';

export function PlaybackQueue({ p, onSelect, onClose, grouped = false }: {
  p: MusicPlayerProps;
  onSelect?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onClose?: () => void;
  grouped?: boolean;
}) {
  const renderTrack = (item: MusicPlayerProps['queue'][number], at: number) => {
    const current = at === p.index;
    const duration = item.duration;
    return <li key={item.queueSourceId + ':' + item.id + ':' + at} data-current={current}>
      <button type="button" className="tsugi-queue-track" aria-current={current ? 'true' : undefined} disabled={p.loading}
        onClick={event => { p.onQueue(at); onSelect?.(event); }}>
        <span className="tsugi-mini-queue-number">{at + 1}</span>
        {item.artworkURL ? <MusicArtwork source={item.artworkURL} target={160} loading="lazy" className="tsugi-queue-art" /> : <span className="tsugi-queue-art"><BrushDisc aria-hidden /></span>}
        <span className="min-w-0">
          <strong className="block truncate">{item.title}</strong>
          <small className="block truncate">{[item.artist,p.queueSourceName?.(item.queueSourceId)].filter(Boolean).join(' · ')}</small>
          <small className="block">{current ? <Trans>Now playing</Trans> : at < p.index ? <Trans>Played</Trans> : <Trans>Up next</Trans>}</small>
        </span>
        {typeof duration === 'number' && Number.isFinite(duration) && duration > 0 && <span className="tsugi-queue-duration tabular-nums">{Math.floor(duration / 60)}:{String(Math.floor(duration % 60)).padStart(2, '0')}</span>}
      </button>
      <QueueControls p={p} at={at} />
    </li>;
  };
  const groups = grouped ? [
    { label: t`History`, start: 0, end: Math.max(0, p.index) },
    { label: t`Now playing`, start: Math.max(0, p.index), end: p.index + 1 },
    { label: t`Up next`, start: Math.max(0, p.index + 1), end: p.queue.length },
  ] : [];
  return <>
    <div className="tsugi-queue-heading">
      <div><h2><Trans>Playback queue</Trans></h2><small className="text-[--tsugi-muted]">{p.queue.length} <Trans>tracks</Trans></small></div>
      <ClearUpcoming p={p} />
      {onClose && <button type="button" aria-label={t`Close queue`} className="tsugi-control flex size-9 items-center justify-center" onClick={onClose}><BrushClose aria-hidden /></button>}
    </div>
    {p.automix&&<div className="mb-3"><AutoMixControl state={p.automix}/></div>}
    {grouped ? groups.map(({ label, start, end }, group) => end > start && start < p.queue.length && <section key={group} className="tsugi-queue-group">
      <h3>{label}</h3>
      {group === 0 && <p><Trans>Earlier in this queue</Trans></p>}
      <ol className="tsugi-queue-list" start={start + 1}>{p.queue.slice(start, end).map((item, at) => renderTrack(item, start + at))}</ol>
    </section>) : <ol className="tsugi-queue-list">{p.queue.map(renderTrack)}</ol>}
  </>;
}
