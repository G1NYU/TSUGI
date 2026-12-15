import { BrushBookmark, BrushClose, BrushDisc } from '@/components/tsugi-icons';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import React from 'react';
import type { MusicPlayerProps } from './player';
import { MusicArtwork } from './music-artwork';
import { QueueControls, ClearUpcoming } from './queue-controls';
import { AutoMixControl } from './automix-control';
import { CatalogueActionMenu, QueueTrackContext, catalogueNavigationActions } from './queue-track-menu';

export function PlaybackQueue({ p, onSelect, onClose, grouped = false, compact = false, automixInHeader = false }: {
  p: MusicPlayerProps;
  onSelect?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onClose?: () => void;
  grouped?: boolean;
  /** Reference listening dock: group labels replace repeated row chrome. */
  compact?: boolean;
  automixInHeader?: boolean;
}) {
  const [saveOpen, setSaveOpen] = React.useState(false);
  const [playlistName, setPlaylistName] = React.useState('');
  const saveButton = React.useRef<HTMLButtonElement>(null);
  const playlistInput = React.useRef<HTMLInputElement>(null);
  const saveFormId = React.useId();
  React.useLayoutEffect(() => {
    if (saveOpen) playlistInput.current?.focus();
  }, [saveOpen]);
  const closeSave = () => { setSaveOpen(false); setPlaylistName(''); saveButton.current?.focus(); };
  const renderTrack = (item: MusicPlayerProps['queue'][number], at: number) => {
    const current = at === p.index;
    const duration = item.duration;
    const source = p.queueSourceName?.(item.queueSourceId);
    const fullMetadata = [item.artist, source].filter(Boolean).join(' · ');
    const sameSource = compact && !!item.artist && item.queueSourceId === p.sourceId;
    const open=p.catalogueOpener?.(item.queueSourceId);
    const navigation=open?catalogueNavigationActions(item,open):[];
    return <li key={item.queueSourceId + ':' + item.id + ':' + at} data-current={current} data-auto-mix={item.autoMix || undefined}>
      <QueueTrackContext title={item.title} navigation={navigation}><button type="button" className="tsugi-queue-track" aria-current={current ? 'true' : undefined} disabled={p.loading}
        onClick={event => { p.onQueue(at); onSelect?.(event); }}>
        <span className={compact ? "tsugi-mini-queue-number sr-only" : "tsugi-mini-queue-number"}>{at + 1}</span>
        {item.artworkURL ? <MusicArtwork source={item.artworkURL} target={160} loading="lazy" className="tsugi-queue-art" /> : <span className="tsugi-queue-art"><BrushDisc aria-hidden /></span>}
        <span className="min-w-0">
          <strong className="block truncate">{item.title}</strong>
          <small className="block truncate" title={fullMetadata}>{sameSource ? <>{item.artist}{source && <span className="sr-only"> · {source}</span>}</> : fullMetadata}</small>
          <small className={compact && !item.autoMix ? "sr-only" : "block"}>{current ? <Trans>Now playing</Trans> : at < p.index ? <Trans>Played</Trans> : item.autoMix ? <Trans>Automix</Trans> : <Trans>Up next</Trans>}</small>
        </span>
        {typeof duration === 'number' && Number.isFinite(duration) && duration > 0 && <span className={compact ? "tsugi-queue-duration tabular-nums sr-only" : "tsugi-queue-duration tabular-nums"}>{Math.floor(duration / 60)}:{String(Math.floor(duration % 60)).padStart(2, '0')}</span>}
      </button></QueueTrackContext>
      <CatalogueActionMenu track={item} open={open}/>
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
      <div><h2 className={compact ? "sr-only" : undefined}><Trans>Playback queue</Trans></h2><small className="text-[--tsugi-muted]">{p.queue.length} <Trans>tracks</Trans></small></div>
      <div className="flex items-center gap-2">
        <ClearUpcoming p={p} />
        {!!p.queue.length && p.onSaveQueue && !p.live && <button type="button" ref={saveButton}
          className="tsugi-icon-action size-8" aria-expanded={saveOpen} aria-controls={saveOpen ? saveFormId : undefined}
          title={t`Save queue as playlist`} aria-label={t`Save queue as playlist`} disabled={p.loading}
          onClick={() => saveOpen ? closeSave() : setSaveOpen(true)}><BrushBookmark aria-hidden /></button>}
      </div>
      {onClose && <button type="button" aria-label={t`Close queue`} className="tsugi-control flex size-9 items-center justify-center" onClick={onClose}><BrushClose aria-hidden /></button>}
    </div>
    {saveOpen && p.onSaveQueue && <form id={saveFormId} className="mb-3 flex flex-wrap items-center gap-2"
      aria-label={t`Save queue as playlist`} onKeyDown={event => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); closeSave(); }
      }} onSubmit={event => {
        event.preventDefault();
        if (playlistName.trim() && p.onSaveQueue?.(playlistName)) closeSave();
      }}>
      <input ref={playlistInput} className="tsugi-library-input min-w-0 flex-1" maxLength={80}
        value={playlistName} placeholder={t`Playlist name`} aria-label={t`Playlist name`}
        onChange={event => setPlaylistName(event.target.value)} />
      <button type="submit" className="tsugi-queue-clear" disabled={p.loading || !playlistName.trim()}><Trans>Save playlist</Trans></button>
      <button type="button" className="tsugi-queue-clear" onClick={closeSave}><Trans>Cancel</Trans></button>
    </form>}
    {p.automix&&<div className="mb-3"><AutoMixControl state={p.automix} variant={automixInHeader?'description':'standard'}/></div>}
    {grouped ? groups.map(({ label, start, end }, group) => {
      const hasTracks = end > start && start < p.queue.length;
      if (!hasTracks && (!compact || group === 1)) return null;
      return <section key={group} className="tsugi-queue-group">
        <h3>{label}</h3>
        {group === 0 && !compact && <p><Trans>Earlier in this queue</Trans></p>}
        {hasTracks ? <ol className="tsugi-queue-list" start={start + 1}>{p.queue.slice(start, end).map((item, at) => renderTrack(item, start + at))}</ol>
          : <p>{group === 0 ? <Trans>No earlier tracks</Trans> : <Trans>Queue is empty</Trans>}</p>}
      </section>;
    }) : <ol className="tsugi-queue-list">{p.queue.map(renderTrack)}</ol>}
    {p.recommendations}
  </>;
}
