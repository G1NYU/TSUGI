import { BrushHeart, BrushList, BrushLyrics, BrushDisc, BrushClose } from '@/components/tsugi-icons';
import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { VolumeControl } from './volume-control';
import { MusicArtwork, PlayingArtwork } from './music-artwork';
import { PixelMatrix, type MatrixMode } from './pixel-matrix';
import { isReactiveMatrix } from '@/lib/music/pixel-patterns';
import { PlaybackQueue } from './playback-queue';
import type { MusicPlayerProps } from './player';
import { Timeline, Transport } from './player';
import type { PlayerPalette } from '@/lib/music/player-theme';
import { useTrackLyrics, type TrackLyricsSession } from './use-track-lyrics';
import { LyricsPanel } from './lyrics-panel';
import { usePanelViewport } from './panel-motion';
import { ListeningSpirit } from './player-visuals';
import { GalleryCoverFlow } from './gallery-cover-flow';
import './native-listening.css';
import './gallery.css';
import './junction-glass.css';
import './nocturne.css';

/** Approved Gallery, Junction and Nocturne compositions; one existing playback session. */
export function JunctionPlayer({ p, palette, layout, matrixMode, readArtworkAccent, lyricSession }: {
  p: MusicPlayerProps;
  palette: PlayerPalette;
  layout: 'default' | 'junction' | 'nocturne';
  matrixMode: MatrixMode;
  readArtworkAccent: boolean;
  lyricSession?: TrackLyricsSession;
}) {
  const song = p.track;
  const [pane, setPane] = React.useState<'lyrics' | 'queue' | null>(layout === 'junction' ? 'lyrics' : null);
  const lyrics = useTrackLyrics(song, p.sourceId ?? p.sourceName, p.mediaDuration, pane === 'lyrics', lyricSession);
  const viewport = usePanelViewport<HTMLElement>(pane);
  const deskViewport = usePanelViewport<HTMLDivElement>(layout === 'junction' ? pane : null);
  const queueViewport = usePanelViewport<HTMLElement>(pane === 'queue' ? 'queue' : null, false);
  const lyricTrigger = React.useRef<HTMLButtonElement>(null);
  const queueTrigger = React.useRef<HTMLButtonElement>(null);
  const deskLyricsTrigger = React.useRef<HTMLButtonElement>(null);
  if (!song) return null;
  const measuredMatrix = matrixMode === 'wave' || isReactiveMatrix(matrixMode);
  const next = p.queue[p.index + 1];
  const closePane = () => {
    setPane(layout === 'junction' ? 'lyrics' : null);
    (layout === 'junction' ? deskLyricsTrigger.current : pane === 'queue' ? queueTrigger.current : lyricTrigger.current)?.focus({ preventScroll: true });
  };
  const selectPane = (value: 'lyrics' | 'queue') => setPane(current => layout !== 'junction' && current === value ? null : value);
  const buttonClass = 'tsugi-control oto-reference-icon';
  const favorite = <button type="button" className={buttonClass} aria-label={t`Favorite`} aria-pressed={p.isFavorite}
    disabled={!p.canFavorite} onClick={p.onFavorite}><BrushHeart aria-hidden fill={p.isFavorite ? palette.accent : 'none'} /></button>;
  const tools = <div className="oto-reference-tools">
    {layout !== 'default' && favorite}
    <button ref={lyricTrigger} type="button" className={buttonClass} aria-label={t`Lyrics`} aria-pressed={pane === 'lyrics'} onClick={() => selectPane('lyrics')}><BrushLyrics aria-hidden /></button>
    <button ref={queueTrigger} type="button" className={buttonClass} aria-label={t`Queue`} aria-expanded={pane === 'queue'} onClick={() => selectPane('queue')}><BrushList aria-hidden /></button>
  </div>;
  const art = <div className="oto-reference-art">
    {song.artworkURL ? <PlayingArtwork source={song.artworkURL} responsive className="tsugi-junction-art oto-reference-cover" /> :
      <span className="tsugi-junction-art oto-reference-cover oto-reference-placeholder"><BrushDisc aria-hidden /></span>}
    <ListeningSpirit />
  </div>;
  const metadata = <div className="oto-reference-meta" data-long-title={song.title.length > 36}>
    <h1 className="tsugi-track-title">{song.title}</h1>
    <p className="oto-reference-artist">{song.artist}</p>
    {song.album && <p className="oto-reference-album">{song.album}</p>}
  </div>;
  const quality = <div className="oto-reference-quality"><span aria-hidden="true" /><b>{p.sourceName}</b>{p.quality && <span>{p.quality}</span>}</div>;
  const status = (p.loading || p.error) && <p role={p.error ? 'alert' : 'status'} className="oto-reference-status">{p.error || <Trans>Resolving audio…</Trans>}</p>;
  const lyricPanel = <LyricsPanel state={lyrics} position={p.position} duration={p.duration} onSeek={p.onSeek} />;
  const queuePanel = <section className="oto-reference-queue" {...queueViewport} aria-label={t`Playback queue`}><PlaybackQueue p={p} onClose={closePane} grouped automixInHeader /></section>;
  return <div data-ui="tsugi-junction" data-layout={layout} data-lyrics-open={pane === 'lyrics'} className="oto-reference-stage">
    {song.artworkURL && <div className="tsugi-album-backdrop" data-ui="tsugi-album-backdrop" aria-hidden="true">
      <PlayingArtwork source={song.artworkURL} target={544} projection readable={readArtworkAccent} className="size-full object-cover" />
    </div>}
    {matrixMode !== 'off' && <PixelMatrix key={JSON.stringify([p.sourceId, song.id])} mode={matrixMode} accent={palette.accent} paused={p.paused || p.loading || p.visible === false || !!p.error || (measuredMatrix && !!p.visualizerUnavailable)} analyser={p.analyser} nativeMeter={p.nativeMeter} />}
    <div className="oto-reference-body">
      <div className="oto-reference-composition" data-composition={layout}>
        {layout === 'default' ? <>
          <GalleryCoverFlow p={p}>{art}</GalleryCoverFlow>
          <div className="oto-reference-meta-row oto-gallery-meta">{metadata}{favorite}</div>
          <div className="oto-gallery-glass" data-ui="gallery-glass-transport">
            <Timeline p={p} palette={palette} showDuration />
            <div className="oto-gallery-controls">
              {tools}
              <Transport p={p} palette={palette} large />
              <VolumeControl compact value={p.volume} onChange={p.onVolume} />
            </div>
            <div className="oto-gallery-source">{quality}</div>
            {status}
          </div>
        </> : layout === 'junction' ? <>
          <div className="oto-reference-left">{art}<div className="oto-reference-meta-row">{metadata}</div>{quality}</div>
          <section aria-label={t`Listening desk`} className="oto-reference-desk" data-ui="junction-glass-desk">
            <header className="oto-reference-desk-head"><div className="oto-reference-desk-tabs">
              <button ref={deskLyricsTrigger} type="button" aria-label={t`Lyrics desk`} aria-pressed={pane === 'lyrics'} onClick={() => setPane('lyrics')}><Trans>Lyrics</Trans></button>
              <button type="button" aria-label={t`Queue desk`} aria-pressed={pane === 'queue'} onClick={() => setPane('queue')}><Trans>Queue</Trans></button>
            </div></header>
            <div className="oto-reference-desk-body" {...deskViewport}>{pane === 'queue' ? queuePanel : lyricPanel}</div>
          </section>
        </> : <>
          <div className="oto-reference-copy">{metadata}{quality}
            {next && <button type="button" className="oto-reference-next" disabled={p.loading} onClick={() => p.onQueue(p.index + 1)}>
              {next.artworkURL ? <MusicArtwork source={next.artworkURL} target={160} className="oto-row-art" /> : <span className="oto-row-art oto-row-placeholder"><BrushDisc aria-hidden /></span>}
              <span><small><Trans>Up next</Trans></small><strong>{next.title}</strong><small>{next.artist}</small></span>
            </button>}
          </div>{art}
        </>}
      </div>
    </div>
    {layout !== 'default' && <footer data-ui="native-listening-dock" className="oto-reference-dock">
      <div className="oto-reference-now">
        {song.artworkURL ? <MusicArtwork source={song.artworkURL} target={160} className="oto-reference-thumb" /> : <span className="oto-reference-thumb oto-reference-placeholder"><BrushDisc aria-hidden /></span>}
        <div><strong>{song.title}</strong><small>{song.artist}</small></div>
      </div>
      <div className="oto-reference-dock-middle"><Transport p={p} palette={palette} /><Timeline p={p} palette={palette} showDuration /></div>
      <div className="oto-reference-dock-right">{tools}<VolumeControl compact value={p.volume} onChange={p.onVolume} /></div>
      {status}
    </footer>}
    {matrixMode !== 'off' && <p className="oto-reference-matrix-label">{measuredMatrix && p.visualizerUnavailable ? <Trans>Audio visualization unavailable for this stream</Trans> : measuredMatrix && p.browserMeterUnavailable ? <Trans>Audio levels unavailable · playback continues</Trans> : p.analyser || p.nativeMeterAvailable ? (matrixMode === 'frequency' ? (p.analyser?.context.state === 'running' ? <Trans>Frequency spectrum</Trans> : p.nativeMeterAvailable ? <Trans>Level-history bars · no frequency data</Trans> : <Trans>Waiting for audio data</Trans>) : matrixMode === 'waveform' ? (p.analyser?.context.state === 'running' ? <Trans>Audio waveform</Trans> : p.nativeMeterAvailable ? <Trans>Audio level envelope</Trans> : <Trans>Waiting for audio data</Trans>) : matrixMode === 'wave' ? <Trans>Audio-reactive dot wave</Trans> : <Trans>Audio-reactive matrix</Trans>) : measuredMatrix ? <Trans>Waiting for audio data</Trans> : <Trans>Ambient matrix</Trans>}</p>}
    {layout !== 'junction' && pane && <section className="oto-reference-drawer" {...viewport} aria-label={pane === 'lyrics' ? t`Track lyrics` : t`Queue controls`}
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault(); event.stopPropagation(); closePane();
      }}>
      {pane === 'lyrics' ? <>
        <header className="oto-reference-drawer-head"><h2><Trans>Lyrics</Trans></h2><button type="button" className={buttonClass} aria-label={t`Close lyrics`} onClick={closePane}><BrushClose aria-hidden /></button></header>
        <div className="oto-lyrics-track"><h2>{song.title}</h2><p>{song.artist}</p>{song.album && <p>{song.album}</p>}</div>
        <div className="oto-reference-desk-body">{lyricPanel}</div>
      </> : queuePanel}
    </section>}
  </div>;
}
