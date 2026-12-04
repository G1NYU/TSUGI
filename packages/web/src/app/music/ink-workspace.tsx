import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { BrushDisc, BrushRefresh } from '@/components/tsugi-icons';
import type { MusicConnection } from '@/lib/music/connections';
import type { EclipseTrack } from '@/lib/music/eclipse';
import { providerFor } from '@/lib/music/providers';
import { INK_STATIONS, INK_PROGRAMMES, inkRecordedTracks, type InkProgrammeKind } from '@/lib/music/ink';
import { MusicArtwork } from './music-artwork';
import { TransportGlyph } from './transport-glyph';
import './ink.css';

type ShelfResult = { key: string; status: 'loading' | 'ready' | 'error'; tracks: EclipseTrack[] };
function RecordedShelf({ kind, source, active, onPlay }: {
  kind: InkProgrammeKind; source: MusicConnection; active: boolean;
  onPlay(source: MusicConnection, track: EclipseTrack): void;
}) {
  const programmes = INK_PROGRAMMES[kind];
  const [programme, setProgramme] = React.useState(0);
  const [revision, refresh] = React.useReducer(n => n + 1, 0);
  const selected = programmes[programme] ?? programmes[0];
  const key = JSON.stringify([source.id, selected.query, revision]);
  const [result, setResult] = React.useState<ShelfResult>({ key: '', status: 'loading', tracks: [] });
  React.useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setResult({ key, status: 'loading', tracks: [] });
    const timer = setTimeout(() => {
      controller.abort();
      setResult({ key, status: 'error', tracks: [] });
    }, 15_000);
    Promise.resolve().then(() => providerFor(source).search(selected.query, controller.signal, undefined, revision > 0,
      source.kind === 'youtube-music' ? 'videos' : 'all')).then(data => {
      if (!controller.signal.aborted) setResult({ key, status: 'ready', tracks: inkRecordedTracks(kind, data.tracks) });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ key, status: 'error', tracks: [] });
    }).finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); controller.abort(); };
  }, [source, selected.query, key, kind, active, revision]);
  const current: ShelfResult = result.key === key ? result : { key, status: 'loading', tracks: [] };
  const title = kind === 'sessions' ? t`Live sessions` : t`Live DJ sets`;
  const sourceName = source.manifest.name;
  return <section className="oto-ink-section" aria-label={title} data-ink-shelf={kind}>
    <header className="oto-ink-heading">
      <div><h2>{title}</h2><p><Trans>Recorded performances · {sourceName}</Trans></p></div>
      <button type="button" className="oto-ink-refresh" disabled={current.status === 'loading'} onClick={refresh}
        aria-label={kind === 'sessions' ? t`Refresh live sessions` : t`Refresh DJ sets`}><BrushRefresh aria-hidden /></button>
    </header>
    <div className="oto-ink-programmes" role="group" aria-label={kind === 'sessions' ? t`Session programmes` : t`DJ programmes`}>
      {programmes.map((item, index) => <button key={item.query} type="button" aria-pressed={programme === index}
        onClick={() => setProgramme(index)}>{item.name}</button>)}
    </div>
    {current.status === 'loading' ? <p role="status" className="oto-ink-notice"><Trans>Finding recordings…</Trans></p>
      : current.status === 'error' ? <p role="status" className="oto-ink-notice"><Trans>This source could not load recordings. Try refreshing or select another music source.</Trans></p>
      : current.tracks.length === 0 ? <p className="oto-ink-notice"><Trans>No matching recordings from this source. Try another programme.</Trans></p>
      : <div className="oto-ink-shelf">
        {current.tracks.map(track => <button key={track.id} className="oto-ink-recording" type="button"
          title={track.title} onClick={() => onPlay(source, track)}>
          <div className="oto-ink-recording-art">
            {track.artworkURL ? <MusicArtwork source={track.artworkURL} target={480} loading="lazy" className="oto-ink-image" />
              : <span className="oto-ink-no-art"><BrushDisc aria-hidden /></span>}
            {typeof track.duration === 'number' && Number.isFinite(track.duration) && track.duration > 0 &&
              <span className="oto-ink-duration">{Math.floor(track.duration / 60)}:{String(Math.floor(track.duration % 60)).padStart(2, '0')}</span>}
          </div>
          <div className="oto-ink-recording-copy"><strong>{track.title}</strong><small>{track.artist || source.manifest.name}</small></div>
        </button>)}
      </div>}
  </section>;
}

export function InkWorkspace({ source, active, stationId, paused, loading, error, onRadio, onPlay, onConfigure }: {
  source?: MusicConnection; active: boolean; stationId?: string; paused: boolean; loading: boolean; error: string;
  onRadio(id: string): void; onPlay(source: MusicConnection, track: EclipseTrack): void; onConfigure(): void;
}) {
  return <div className="oto-ink-workspace" data-ui="music-ink">
    <section className="oto-ink-section" aria-label={t`On the air`}>
      <header className="oto-ink-heading"><div><h2><Trans>On the air</Trans></h2>
        <p><Trans>Independent radio · Listen to the live broadcast</Trans></p></div></header>
      <div className="oto-ink-stations">
        {INK_STATIONS.map(station => {
          const selected = station.id === stationId;
          const running = selected && (loading || !paused) && !error;
          const name = station.name;
          return <article className="oto-ink-station" key={station.id} data-selected={selected}>
            <button type="button" className="oto-ink-station-button" onClick={() => onRadio(station.id)}
              aria-label={running ? t`Stop ${name}` : t`Listen to ${name}`}>
              <span className="oto-ink-station-face" aria-hidden="true"><span>{station.mark}</span><span className="oto-ink-station-rule" /></span>
              <span className="oto-ink-station-name">{name}<TransportGlyph action="toggle" paused={!running} /></span>
              <span className="oto-ink-station-network">{station.network}</span>
            </button>
            <div className="oto-ink-station-meta">
              <span className="oto-ink-radio-status" role={selected ? 'status' : undefined}>
                {selected && error ? <Trans>Unavailable</Trans> : selected && loading ? <Trans>Tuning in…</Trans>
                  : running ? <><i aria-hidden="true" /><Trans>Playing broadcast</Trans></> : <Trans>Live radio</Trans>}
              </span>
              <a href={station.website} target="_blank" rel="noopener noreferrer"><Trans>Station website</Trans></a>
            </div>
          </article>;
        })}
      </div>
      {stationId && error && <p role="alert" className="oto-ink-notice">{error}</p>}
    </section>
    {source ? <>
      <RecordedShelf kind="sessions" source={source} active={active} onPlay={onPlay} />
      <RecordedShelf kind="sets" source={source} active={active} onPlay={onPlay} />
    </> : <section className="oto-ink-section oto-ink-connect" aria-label={t`Recorded performances`}>
      <h2><Trans>Live sessions and DJ sets</Trans></h2>
      <p><Trans>Connect a music source to discover and play recorded performances. Radio is available without an addon.</Trans></p>
      <button className="tsugi-read-action" type="button" onClick={onConfigure}><Trans>Connect a music source</Trans></button>
    </section>}
  </div>;
}
