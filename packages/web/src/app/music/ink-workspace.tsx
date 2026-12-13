import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { BrushDisc, BrushRefresh, BrushSearch, TsugiIcon } from '@/components/tsugi-icons';
import { FiArrowUpRight, FiPlay } from 'react-icons/fi';
import { youtubeMusicConnection, type MusicConnection } from '@/lib/music/connections';
import type { EclipseTrack } from '@/lib/music/eclipse';
import { providerFor } from '@/lib/music/providers';
import { supportsYouTubeMusic } from '@/lib/hosts/shell/youtube-music';
import { nativeYouTubeTarget } from '@/lib/music/youtube-music';
import { INK_STATIONS, INK_PROGRAMMES, inkRecordedTracks, type InkProgrammeKind } from '@/lib/music/ink';
import { MusicArtwork } from './music-artwork';
import { TransportGlyph } from './transport-glyph';
import '@/components/shell/local-library-search.css';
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
        aria-label={kind === 'sessions' ? t`Refresh live sessions` : t`Refresh DJ sets`} title={kind === 'sessions' ? t`Refresh live sessions` : t`Refresh DJ sets`}><BrushRefresh aria-hidden /></button>
    </header>
    <div className="oto-ink-programmes" role="group" aria-label={kind === 'sessions' ? t`Session programmes` : t`DJ programmes`}>
      {programmes.map((item, index) => <button key={item.query} type="button" aria-pressed={programme === index}
        onClick={() => setProgramme(index)}>{item.name}</button>)}
    </div>
    {current.status === 'loading' ? <p role="status" className="oto-ink-notice"><Trans>Finding recordings…</Trans></p>
      : current.status === 'error' ? <p role="status" className="oto-ink-notice"><Trans>This source could not load recordings. Try refreshing or select another music source.</Trans></p>
      : current.tracks.length === 0 ? <p role="status" className="oto-ink-notice"><Trans>No matching recordings from this source. Try another programme.</Trans></p>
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
              <span className="oto-ink-station-name">{name}<TransportGlyph action="toggle" paused={!running} /></span>
              <span className="oto-ink-station-network">{station.network}</span>
            </button>
            <div className="oto-ink-station-meta">
              <span className="oto-ink-radio-status" role={selected ? 'status' : undefined}>
                {selected && error ? <Trans>Unavailable</Trans> : selected && loading ? <Trans>Tuning in…</Trans>
                  : running ? <><i aria-hidden="true" /><Trans>Playing broadcast</Trans></> : <Trans>Live radio</Trans>}
              </span>
              <a href={station.website} target="_blank" rel="noopener noreferrer" aria-label={t`${name} station website`}><Trans>Station website</Trans></a>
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

type InkVideoSearchResult =
  | { status: 'loading' | 'error' | 'external'; query: string }
  | { status: 'ready'; query: string; tracks: EclipseTrack[] };

const validVideoId = (id: string) => /^[A-Za-z0-9_-]{11}$/.test(id);

/** Dedicated video search. It neither changes the current music source nor
 * filters exact user queries through the curated shelf's title or duration rules. */
export function InkVideoSearch({ onPlay, onVideoSessionChange }: {
  onPlay(): void;
  onVideoSessionChange(claimed: boolean): void;
}) {
  const panelId = React.useId(), titleId = React.useId();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const dialog = React.useRef<HTMLDialogElement>(null);
  const input = React.useRef<HTMLInputElement>(null);
  const playbackHeading = React.useRef<HTMLHeadingElement>(null);
  const selectedControl = React.useRef<HTMLButtonElement>(null);
  const controller = React.useRef<AbortController | null>(null);
  const claimed = React.useRef(false);
  const restoreInput = React.useRef(false);
  const [open, setOpen] = React.useState(false);
  const [term, setTerm] = React.useState('');
  const [result, setResult] = React.useState<InkVideoSearchResult>();
  const [video, setVideo] = React.useState<EclipseTrack>();

  const stopVideo = React.useCallback(() => {
    if (!claimed.current) return;
    claimed.current = false;
    onVideoSessionChange(false);
  }, [onVideoSessionChange]);

  React.useEffect(() => () => { controller.current?.abort(); stopVideo(); }, [stopVideo]);
  React.useEffect(() => {
    if (!open) return;
    const modal = dialog.current;
    modal?.showModal();
    input.current?.focus();
    return () => modal?.close();
  }, [open]);
  React.useEffect(() => {
    if (video) playbackHeading.current?.focus({ preventScroll: true });
    else if (restoreInput.current) {
      restoreInput.current = false;
      if (selectedControl.current?.isConnected) selectedControl.current.focus({ preventScroll: true });
      else input.current?.focus({ preventScroll: true });
    }
  }, [video]);

  function close() {
    controller.current?.abort();
    controller.current = null;
    stopVideo();
    setVideo(undefined);
    setResult(current => current?.status === 'loading' ? undefined : current);
    dialog.current?.close();
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const query = term.trim();
    if (!query) return;
    controller.current?.abort();
    controller.current = null;
    if (!supportsYouTubeMusic()) { setResult({ status: 'external', query }); return; }
    const request = new AbortController();
    controller.current = request;
    setResult({ status: 'loading', query });
    try {
      const match = await providerFor(youtubeMusicConnection()).search(query, request.signal, undefined, false, 'videos');
      if (request.signal.aborted) return;
      const seen = new Set<string>();
      const tracks = match.tracks.filter(track => {
        if (track.recordingType !== 'video' || !validVideoId(track.id) || !track.title.trim() || seen.has(track.id)) return false;
        seen.add(track.id);
        return true;
      }).slice(0, 20);
      setResult({ status: 'ready', query, tracks });
    } catch {
      if (!request.signal.aborted) setResult({ status: 'error', query });
    } finally {
      if (controller.current === request) controller.current = null;
    }
  }

  function play(track: EclipseTrack, control: HTMLButtonElement) {
    selectedControl.current = control;
    if (!claimed.current) {
      claimed.current = true;
      onVideoSessionChange(true);
      onPlay();
    }
    setVideo(track);
  }
  const query = result?.query ?? '';
  const fallback = query && 'https://www.youtube.com/results?search_query=' + encodeURIComponent(query);
  const videoTitle = video?.title ?? '';
  return <>
    <div className="oto-discover-top-actions">
      <button ref={trigger} type="button" className="oto-ink-video-trigger" data-ui="ink-video-search"
        data-surface-finish="glass-pill" aria-label={t`Search videos`} title={t`Search videos`} aria-expanded={open}
        aria-controls={open ? panelId : undefined} onClick={() => setOpen(true)}>
        <BrushSearch aria-hidden/><span><Trans>Search videos</Trans></span>
      </button>
    </div>
    {open && <dialog ref={dialog} id={panelId} className="tsugi-global-settings tsugi-library-search oto-ink-video-dialog" data-command-palette aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); close(); }}
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        event.preventDefault(); event.stopPropagation(); close();
      }}>
      <header className="tsugi-library-search-heading">
        <div><h2 id={titleId}><Trans>Search videos</Trans></h2>
          <p><Trans>Find a performance, DJ set, or music video on YouTube Music.</Trans></p></div>
        <button type="button" className="tsugi-library-palette-close" aria-keyshortcuts="Escape" aria-label={t`Close video search`} onClick={close}><TsugiIcon name="close"/></button>
      </header>
      <form className="tsugi-library-search-controls oto-ink-video-form" onSubmit={submit}>
        <label className="tsugi-reading-global"><BrushSearch aria-hidden/>
          <input ref={input} type="search" value={term} maxLength={150} aria-label={t`Video title or artist`}
            placeholder={t`Video title or artist`} onChange={event => setTerm(event.currentTarget.value)}/>
        </label>
        <button type="submit" className="tsugi-read-action" disabled={!term.trim()}><Trans>Search</Trans></button>
      </form>
      {video && <section className="oto-ink-video-player" aria-label={t`Video player`}>
        <div className="oto-ink-video-heading"><h3 ref={playbackHeading} tabIndex={-1}>{video.title}</h3>
          <button type="button" className="tsugi-read-action" onClick={() => {
            stopVideo(); restoreInput.current = true; setVideo(undefined);
          }}><Trans>Close video</Trans></button>
        </div>
        <iframe key={video.id} src={'https://www.youtube.com/embed/' + video.id + '?autoplay=1&playsinline=1'}
          title={t`YouTube player: ${videoTitle}`} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-presentation"/>
        <a href={nativeYouTubeTarget(video.id)} target="_blank" rel="noopener noreferrer"><Trans>Watch on YouTube</Trans><FiArrowUpRight aria-hidden/></a>
      </section>}
      {result?.status === 'loading' && <p className="oto-ink-notice" role="status"><Trans>Searching for videos…</Trans></p>}
      {result?.status === 'error' && <p className="oto-ink-notice" role="alert"><Trans>Couldn’t load videos. Try again or search on YouTube.</Trans></p>}
      {result?.status === 'external' && <p className="oto-ink-notice" role="status"><Trans>In-app video search is unavailable on this build. You can continue on YouTube.</Trans></p>}
      {result?.status === 'ready' && !result.tracks.length && <p className="oto-ink-notice" role="status"><Trans>No matching videos. Try a different title or artist.</Trans></p>}
      {result?.status === 'ready' && !!result.tracks.length && <ul className="tsugi-library-search-results oto-ink-video-results" aria-label={t`Video search results`}>
        {result.tracks.map(track => <li key={track.id}><button type="button" className="tsugi-read-row tsugi-library-search-result"
          onClick={event => play(track, event.currentTarget)}>
          <div className="oto-ink-video-thumb">{track.artworkURL ? <MusicArtwork source={track.artworkURL} target={160}
            loading="lazy" className="oto-ink-image"/> : <FiPlay aria-hidden/>}</div>
          <span><strong>{track.title}</strong>{track.artist && <small>{track.artist}</small>}</span><FiPlay aria-hidden/>
        </button></li>)}
      </ul>}
      {result?.status !== 'loading' && fallback && <a className="oto-ink-video-fallback" href={fallback} target="_blank" rel="noopener noreferrer">
        <Trans>Search on YouTube</Trans><FiArrowUpRight aria-hidden/>
      </a>}
    </dialog>}
  </>;
}
