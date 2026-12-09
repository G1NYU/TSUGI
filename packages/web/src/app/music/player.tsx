import { BrushDisc as BiDisc, BrushPlay as BiPlay, BrushDown as FiChevronDown, BrushHeart as FiHeart, BrushList as FiList, BrushExpand as FiMaximize2 } from '@/components/tsugi-icons';
import { TransportGlyph } from './transport-glyph';
import { usePresentationMotion } from './presentation-motion';
import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';

import { BrushClose, BrushDownload, TsugiWorkspaceSettingsIcon, BrushLeft, BrushLyrics, BrushSearch, TsugiIcon } from '@/components/tsugi-icons';
import { TrackDownload } from './track-download';
import { LyricsPanel } from './lyrics-panel';
import { createTrackLyricsSession, useTrackLyrics } from './use-track-lyrics';
import { usePanelViewport } from './panel-motion';
import type { EclipseTrack, EclipseCatalogItem } from '@/lib/music/eclipse';
import { CatalogueByline, type CatalogueOpener } from './queue-track-menu';
import type { QueueEntry } from '@/lib/music/queue';
import { parsePlayerTemplate } from '@/lib/music/player-template';
import type { ArtVisualPalette } from '@/lib/music/art-visual-palette';
import { readPlayerStage, savePlayerStage, readMatrixMode, saveMatrixMode, type PlayerStageId } from '@/lib/music/player-layout';
import { EclipseStudioStage } from './studio-player';
import { JunctionPlayer } from './junction-player';
import { MusicArtwork, PlayingArtwork } from './music-artwork';
import { PlaybackQueue } from './playback-queue';
import { AutoMixControl, type AutoMixState } from './automix-control';
import { PlayerSettings } from './player-settings';
import type { NativeCrossfadeSeconds } from '@/lib/music/youtube-music';
import { PixelMatrix, type MatrixMode } from './pixel-matrix';
import './offcut-type.css';
import './offcut.css';
import './player-title-polish.css';
import { musicTime } from '@/lib/music/player-visuals';
import { DotSeeker } from './wave-seeker';
import { ListeningSpirit, PlayerVisualsProvider, useMotionAllowed, usePlayerMotion, usePlayerVisualSettings, useVisuals } from './player-visuals';
import { VolumeControl } from './volume-control';
import { useFloatingMusic } from './use-floating-music';
import { storage } from '@/lib/storage';
import type { AudioProfile } from '@/lib/music/audio-profiles';
import type { AudioBadge } from '@/lib/music/audio-format';
import { activeAudioBadgePack, isLightAudioBadgeSurface, readAudioBadgePreferences, saveAudioBadgePreferences, type AudioBadgePreferences } from '@/lib/music/audio-badge-pack';
import { notifyEclipseAppearance } from '@/lib/music/eclipse-appearance';
import type { PlayerPalette } from '@/lib/music/player-theme';
import { artworkAccentVariables, type ArtworkAccent } from '@/lib/music/artwork-accent';
import { resolveGlobalPalette } from '@/components/shell/global-settings';
import { playerShortcut } from '@/lib/music/player-shortcuts';

export type RepeatMode = 'off' | 'all' | 'one';

export type MusicPlayerProps = {
  track: EclipseTrack | null;
  /** Live radio has no recording duration, seek or track-repeat controls. */
  live?: boolean;
  sourceId?: string;
  catalogueOpener?:CatalogueOpener;
  openFloatingCatalogue?: (item: EclipseCatalogItem) => boolean;
  sourceName: string;
  queue: QueueEntry<EclipseTrack>[];
  queueSourceName?(id:string):string;
  index: number;
  paused: boolean;
  loading: boolean;
  error: string;
  position: number;
  duration: number;
  /** Decoder duration; zero while only the catalog display estimate is known. */
  mediaDuration: number;
  volume: number;
  quality: string;
  audioBadges?: AudioBadge[];
  expanded: boolean;
  /** Music remains mounted while other workspaces play its audio. */
  visible?: boolean;
  playbackAllowed?: boolean;
  playbackEpoch?: number;
  shuffle: boolean;
  repeat: RepeatMode;
  automix?: AutoMixState;
  recommendations?: React.ReactNode;
  audioProfile: AudioProfile;
  eqEnabled: boolean;
  eqAvailable: boolean;
  eqError: string;
  crossfadeSeconds: NativeCrossfadeSeconds;
  crossfadeAvailable: boolean;
  onCrossfadeSeconds(value: NativeCrossfadeSeconds): void;
  analyser?: AnalyserNode | null;
  visualizerUnavailable?: boolean;
  browserMeterUnavailable?: boolean;
  nativeMeter?: React.RefObject<{level:number;at:number} | null>;
  nativeMeterAvailable?: boolean;
  onMatrixActive?(active: boolean): void;
  isFavorite: boolean;
  canFavorite: boolean;
  canDownload?: boolean;
  onFavorite(): void;
  onAudioProfile(profile: AudioProfile): void;
  onEqEnabled(value: boolean): void;
  onExpanded(value: boolean): void;
  onToggle(): void;
  onNext(auto?: boolean): void;
  onPrevious(): void;
  onSeek(seconds: number): void;
  onVolume(value: number): void;
  onShuffle(value: boolean): void;
  onRepeat(mode: RepeatMode): void;
  onQueue(index: number): void;
  onMoveQueue(index: number, direction: -1 | 1): void;
  onRemoveQueue(index: number): void;
  onClearUpcoming(): void;
  onSaveQueue?(name: string): boolean;
};

const buttonClass = 'tsugi-control inline-flex size-10 items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';

export { musicTime };

function Artwork({ track, large = false, fade = false }: { track: EclipseTrack; large?: boolean; fade?: boolean }) {
  const Image = fade ? PlayingArtwork : MusicArtwork;
  const size = large ? 'aspect-square w-full max-w-[440px] rounded-2xl' : 'size-12 shrink-0 rounded-xl';
  return track.artworkURL
    ? <Image source={track.artworkURL} target={large ? 1024 : 160} responsive={large}
        className={`${size} border border-[--tsugi-line] bg-[--tsugi-surface] object-cover`} />
    : <span className={`${size} flex items-center justify-center border border-[--tsugi-line] bg-[--tsugi-surface] text-[--tsugi-muted]`}>
        <BiDisc aria-hidden className={large ? 'text-8xl' : 'text-3xl'} />
      </span>;
}

export function Transport({ p, palette, large = false, spectrum = false, visualColors, primaryOnly = false }: { p: Pick<MusicPlayerProps, 'live' | 'shuffle' | 'onShuffle' | 'onPrevious' | 'onToggle' | 'paused' | 'loading' | 'onNext' | 'repeat' | 'onRepeat'> & Partial<Pick<MusicPlayerProps, 'track' | 'sourceId' | 'visible' | 'error' | 'analyser' | 'nativeMeter' | 'visualizerUnavailable'>>; palette: PlayerPalette; large?: boolean; spectrum?: boolean; visualColors?:readonly string[]; primaryOnly?: boolean }) {
  const transportButton = `${buttonClass} tsugi-transport-button`;
  return (
    <div className={`oto-transport flex items-center justify-center ${large ? 'gap-3' : 'gap-1'}`} data-transport-spectrum={spectrum && !p.live ? 'on' : undefined}
      style={{'--transport-ink':palette.foreground,'--transport-muted':palette.muted,'--transport-accent':palette.accent} as React.CSSProperties}>
      {spectrum && !p.live && <PixelMatrix key={JSON.stringify([p.sourceId,p.track?.id])} mode="frequency" placement="transport" accent={palette.accent} visualColors={visualColors} paused={p.paused || p.loading || p.visible === false || !!p.error || !!p.visualizerUnavailable} analyser={p.analyser} nativeMeter={p.nativeMeter} />}
      {!primaryOnly && <button type="button" disabled={p.live} onClick={() => p.onShuffle(!p.shuffle)} aria-label={t`Shuffle`}
        aria-pressed={p.shuffle} data-transport-action="shuffle" className={transportButton}>
        <TransportGlyph action="shuffle" className={large ? 'text-2xl' : 'text-xl'} />
      </button>}
      <button type="button" disabled={p.live} onClick={p.onPrevious} aria-label={t`Previous track`}
        data-transport-action="previous" className={transportButton}><TransportGlyph action="previous" className={large ? 'text-2xl' : 'text-xl'} /></button>
      <button type="button" disabled={p.loading && !p.live} onClick={p.onToggle}
        aria-label={p.live ? (p.paused && !p.loading ? t`Tune in` : t`Stop broadcast`) : p.paused ? t`Play` : t`Pause`} data-transport-action="toggle"
        className={`tsugi-transport-button tsugi-play-toggle inline-flex ${large ? 'size-[66px]' : 'size-11'} items-center justify-center disabled:opacity-50`}>
        <TransportGlyph action="toggle" paused={p.paused && !(p.live && p.loading)} className={large ? 'text-4xl' : 'text-3xl'} />
      </button>
      <button type="button" disabled={p.live} onClick={() => p.onNext()} aria-label={t`Next track`}
        data-transport-action="next" className={transportButton}><TransportGlyph action="next" className={large ? 'text-2xl' : 'text-xl'} /></button>
      {!primaryOnly && <button type="button" disabled={p.live} onClick={() => p.onRepeat(p.repeat === 'off' ? 'all' : p.repeat === 'all' ? 'one' : 'off')}
        aria-pressed={p.repeat !== 'off'} aria-label={t`Repeat`} data-transport-action="repeat"
        aria-description={p.repeat === 'one' ? t`Repeat one` : p.repeat === 'all' ? t`Repeat all` : t`Repeat off`}
        className={transportButton}>
        <TransportGlyph action="repeat" repeatOne={p.repeat === 'one'} className={large ? 'text-2xl' : 'text-xl'} />
      </button>}
    </div>
  );
}

export function Timeline({ p, palette, showDuration = false, ruler = false }: { p: Pick<MusicPlayerProps, 'position' | 'duration' | 'paused' | 'onSeek'> & Partial<Pick<MusicPlayerProps, 'live' | 'loading' | 'error'>>; palette: PlayerPalette; showDuration?: boolean; ruler?: boolean }) {
  const {prefs} = useVisuals();
  if (p.live) return <div className="oto-live-timeline" data-ui="live-broadcast-timeline" style={{color:palette.muted}}>
    {!p.loading && !p.paused && !p.error && <i aria-hidden="true" />}
    {p.error ? <Trans>Broadcast unavailable</Trans> : p.loading ? <Trans>Tuning in…</Trans> : p.paused ? <Trans>Broadcast stopped</Trans> : <Trans>Live broadcast</Trans>}
  </div>;
  const splice = prefs.seekTheme === 'splice' && Number.isFinite(p.duration) && p.duration > 0;
  return (
    <div className={`oto-timeline flex w-full items-center gap-3 text-xs tabular-nums${ruler ? ' oto-timeline-ruler' : ''}`}
      style={{color:palette.muted}}>
      {!ruler && <span className="w-10 shrink-0 text-right">{musicTime(splice ? 0 : p.position)}</span>}
      <DotSeeker position={p.position} duration={p.duration} paused={p.paused}
        palette={palette} onSeek={p.onSeek} theme={prefs.seekTheme} color={prefs.seekColor} reactive={prefs.seekMotion} />
      {!ruler && <span className="w-10 shrink-0">{showDuration || splice ? musicTime(p.duration) : '-' + musicTime(Math.max(0,p.duration-p.position))}</span>}
    </div>
  );
}

type ListeningDockMode = 'closed' | 'now' | 'lyrics' | 'queue';

export function MusicPlayer({ p, dockAvailable = true, browseRoute, artworkAccent, artworkAccentEnabled, onArtworkAccentEnabled, visualizerPrefs,visualizerColors,onVisualizerPrefs,onBack }: {
  p: MusicPlayerProps; dockAvailable?: boolean; browseRoute?: object; artworkAccent: ArtworkAccent | null;
  artworkAccentEnabled: boolean; onArtworkAccentEnabled(value: boolean): void;
  visualizerPrefs:ArtVisualPalette; visualizerColors:readonly string[]; onVisualizerPrefs(value:ArtVisualPalette):void;
  onBack?: () => void;
}) {
  const [dockMode, setDockMode] = React.useState<ListeningDockMode>('closed');
  const dockTrigger = React.useRef<HTMLButtonElement>(null);
  const toolbarDockTrigger = React.useRef<HTMLButtonElement>(null);
  const toolbarSettingsTrigger = React.useRef<HTMLButtonElement>(null);
  const expandedSettingsTrigger = React.useRef<HTMLButtonElement>(null);
  const restoreSettingsFocus = React.useRef(false);
  const dockPanel = React.useRef<HTMLElement>(null);
  const pendingDockFocus = React.useRef(false);
  const previousBrowseRoute=React.useRef(browseRoute);
  React.useLayoutEffect(()=>{
    if(previousBrowseRoute.current===browseRoute)return;
    previousBrowseRoute.current=browseRoute;
    if(window.matchMedia('(max-width:760px)').matches){
      // A rail or catalogue action reveals its destination in the narrow pane.
      // Do not steal focus from the destination or change the shared audio.
      setDockMode('closed');
    }
  },[browseRoute]);
  const expandedOpener = React.useRef<string | null>(null);
  const restoreExpandedFocus = React.useRef(false);
  const [initialStage] = React.useState(readPlayerStage);
  const [stageId, setStageId] = React.useState<PlayerStageId>(initialStage.id);
  const offcut = !p.live && stageId === 'offcut';
  const [findOpen, setFindOpen] = React.useState(false);
  const findTrigger = React.useRef<HTMLButtonElement>(null);
  const closeFind = React.useCallback(() => {
    setFindOpen(false);
    findTrigger.current?.focus({ preventScroll: true });
  }, []);
  React.useEffect(() => {
    if (!offcut || !p.expanded || p.visible === false) setFindOpen(false);
  }, [offcut, p.expanded, p.visible]);
  const [importedTemplate, setImportedTemplate] = React.useState(initialStage.template);
  const [importedJson, setImportedJson] = React.useState<unknown>(initialStage.imported);
  const [importError, setImportError] = React.useState('');
  const [basePalette, setPalette] = React.useState(resolveGlobalPalette);
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [badgePreferences,setBadgePreferences] = React.useState(readAudioBadgePreferences);
  const badgePack = activeAudioBadgePack(badgePreferences);
  const changeBadgePreferences = (next:AudioBadgePreferences) => { setBadgePreferences(next); saveAudioBadgePreferences(next); };
  const [downloadTrack,setDownloadTrack] = React.useState<{id:string;title:string}|null>(null);
  const [studioContained, setStudioContained] = React.useState(() =>
    storage.get<boolean>('tsugi-studio-contained-v1') === true
  );
  const [showHeader, setShowHeader] = React.useState(() =>
    storage.get<boolean>('tsugi-player-header-visible-v1') !== false
  );
  const [matrixMode, setMatrixMode] = React.useState<MatrixMode>(readMatrixMode);
  const activeVisualColors = visualizerPrefs.mode === 'default' ? undefined : visualizerColors;
  const template = !p.live && stageId === 'imported' ? importedTemplate : null;
  const visualSettings = usePlayerVisualSettings();
  const motionAllowed = useMotionAllowed();
  const motionRoot = React.useRef<HTMLElement>(null);
  const visible = p.visible !== false && !!p.track;
  const dockVisible = visible && dockAvailable && !p.expanded && dockMode !== 'closed';
  const dockNow = dockVisible && dockMode === 'now';
  const dockViewport = usePanelViewport<HTMLDivElement>(dockVisible ? dockMode : null, !dockNow);
  const [lyricSession] = React.useState(createTrackLyricsSession);
  const dockLyrics = useTrackLyrics(p.live ? null : p.track, p.sourceId ?? p.sourceName, p.mediaDuration, !p.live && dockVisible && dockMode !== 'queue', lyricSession);
  React.useEffect(() => { if (p.live && dockMode === 'lyrics') setDockMode('now'); }, [p.live, dockMode]);
  const presentation = !visible ? 'hidden' : p.expanded ? 'expanded:' + stageId : dockNow ? 'dock' : 'mini';
  const trackIdentity = JSON.stringify([p.sourceId, p.track?.id, p.track?.artworkURL]);
  const capturePresentation = usePresentationMotion(motionRoot, presentation, trackIdentity, motionAllowed);
  const changeExpanded = React.useCallback((next: boolean, opener?: string) => {
    if (next === p.expanded) return;
    capturePresentation();
    if (next) expandedOpener.current = opener ?? null;
    else restoreExpandedFocus.current = true;
    p.onExpanded(next);
  }, [p.expanded, p.onExpanded, capturePresentation]);
  React.useLayoutEffect(() => {
    if (p.expanded || !restoreExpandedFocus.current) return;
    restoreExpandedFocus.current = false;
    const opener = expandedOpener.current;
    expandedOpener.current = null;
    if (!visible) return;
    const workspace = motionRoot.current?.closest('[data-page="music"]');
    const target = opener ? workspace?.querySelector<HTMLButtonElement>('[data-player-expand-origin="' + opener + '"]') : null;
    (target ?? motionRoot.current?.querySelector<HTMLButtonElement>('[data-player-expand-origin]') ?? toolbarDockTrigger.current)?.focus({ preventScroll: true });
  }, [p.expanded, visible]);
  const changeDock = (mode: ListeningDockMode) => {
    if (mode === dockMode) return;
    if (dockNow !== (dockAvailable && visible && !p.expanded && mode === 'now')) capturePresentation();
    if (mode === 'closed' || dockMode === 'closed') pendingDockFocus.current = true;
    setDockMode(mode);
  };
  React.useLayoutEffect(() => {
    if (!pendingDockFocus.current) return;
    pendingDockFocus.current = false;
    const target = dockVisible ? (dockNow ? motionRoot.current : dockPanel.current) :
      (dockTrigger.current ?? toolbarDockTrigger.current);
    target?.focus({ preventScroll: true });
  }, [dockVisible, dockNow]);
  const nativeLayout = p.live || !p.expanded || stageId !== 'imported';
  const activeArtworkAccent = nativeLayout ? artworkAccent : null;
  const palette = activeArtworkAccent ? { ...basePalette, ...activeArtworkAccent } : basePalette;
  const floating = useFloatingMusic({ ...p, openFloatingCatalogue:p.openFloatingCatalogue ? item => {
    if(!p.openFloatingCatalogue?.(item))return false;
    setDockMode('closed');
    return true;
  } : undefined }, palette, visualSettings.prefs);
  const matrixActive = visible && !p.live && nativeLayout && matrixMode !== 'off' && (p.expanded || matrixMode === 'frequency');
  const mascotVisible = visualSettings.prefs.mascot === 'builtin' ||
    (visualSettings.prefs.mascot === 'custom' && !!visualSettings.urls);
  const motionActive = visible && nativeLayout && motionAllowed && !p.paused && !p.loading && !p.error &&
    !p.visualizerUnavailable && (visualSettings.prefs.seekMotion || mascotVisible);
  usePlayerMotion(motionRoot,motionActive,JSON.stringify([p.sourceId,p.track?.id,stageId,dockNow]),p.expanded,p.analyser,p.nativeMeter);
  const analysisWanted = matrixActive || motionActive;
  const onMatrixActive = p.onMatrixActive;
  React.useEffect(() => {
    onMatrixActive?.(analysisWanted);
    return () => onMatrixActive?.(false);
  }, [analysisWanted, onMatrixActive]);

  React.useEffect(() => {
    const sync = () => {
      const saved = readPlayerStage();
      setStageId(saved.id);
      setImportedJson(saved.imported);
      setImportedTemplate(saved.template);
      setMatrixMode(readMatrixMode());
    };
    window.addEventListener('tsugi-player-preferences-change', sync);
    return () => window.removeEventListener('tsugi-player-preferences-change', sync);
  }, []);

  React.useEffect(() => {
    notifyEclipseAppearance();
  }, [stageId, importedTemplate, importedJson]);

  React.useEffect(() => {
    const sync = () => setPalette(resolveGlobalPalette());
    sync();
    window.addEventListener('tsugi-theme-change', sync);
    window.addEventListener('tsugi-eclipse-appearance-change', sync);
    return () => { window.removeEventListener('tsugi-theme-change', sync); window.removeEventListener('tsugi-eclipse-appearance-change', sync); };
  }, []);

  function changeStage(next: PlayerStageId) {
    if (next === 'imported' && !importedTemplate) return;
    if (p.expanded && next !== stageId) capturePresentation();
    setStageId(next);
    savePlayerStage(next, importedJson);
    setImportError('');
  }

  async function importLayout(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 1024 * 1024) {
      setImportError(t`Player layouts must be smaller than 1 MB.`);
      return;
    }
    try {
      const json = JSON.parse(await file.text()) as unknown;
      const result = parsePlayerTemplate(json);
      setImportedJson(json);
      setImportedTemplate(result);
      setStageId('imported');
      savePlayerStage('imported', json);
      setImportError('');
      setSettingsOpen(false);
    } catch (reason) {
      setImportError(reason instanceof Error ? reason.message : t`This Eclipse player file could not be imported.`);
    }
  }

  const closeSettings = React.useCallback(() => {
    restoreSettingsFocus.current = true;
    setSettingsOpen(false);
  }, []);
  // Restore focus in the closing commit, not a later animation frame that
  // could steal focus from the user's next intentional keyboard action.
  React.useLayoutEffect(() => {
    if (settingsOpen || !restoreSettingsFocus.current) return;
    restoreSettingsFocus.current = false;
    if (p.visible === false) return;
    (p.expanded ? expandedSettingsTrigger : toolbarSettingsTrigger).current?.focus({ preventScroll: true });
  }, [settingsOpen, p.expanded, p.visible]);
  React.useEffect(() => {
    if (p.visible === false || !dockAvailable) setSettingsOpen(false);
  }, [p.visible, dockAvailable]);
  React.useEffect(() => {
    if (!p.expanded && !settingsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || downloadTrack) return;
      if (settingsOpen) { e.preventDefault(); closeSettings(); }
      else if (findOpen) { e.preventDefault(); closeFind(); }
      else { e.preventDefault(); changeExpanded(false); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [p.expanded, changeExpanded, settingsOpen, downloadTrack, closeSettings, findOpen, closeFind]);

  // One transport listener for every expanded layout, never for a hidden workspace.
  const latestPlayer = React.useRef(p);
  latestPlayer.current = p;
  React.useLayoutEffect(() => {
    if (!visible || !p.expanded || settingsOpen || downloadTrack) return;
    const root = motionRoot.current;
    if (!root) return;
    if (!root.contains(document.activeElement)) root.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target || (target !== document.body && target !== document.documentElement && !root.contains(target))) return;
      const dialog = target.closest('[role=dialog],[role=alertdialog]');
      if (dialog && dialog !== root) return;
      const ownsKeys = !!target.closest('input,textarea,select,[contenteditable],[role=slider],[role=spinbutton],[role=menu],[role=listbox],[role=tablist],[role=radiogroup],[data-ui="lyric-scroll"]');
      const ownsSpace = !!target.closest('button,a[href],summary,[role=button],[role=link],[role=checkbox],[role=switch],[role=radio]');
      const action = playerShortcut(event, ownsKeys, ownsSpace);
      const current = latestPlayer.current;
      if (!action || current.loading || current.visible === false || !current.expanded || !current.track) return;
      if (current.live && action !== 'toggle' && action !== 'volume-up' && action !== 'volume-down') return;
      if ((action === 'seek-back' || action === 'seek-forward') && (!Number.isFinite(current.duration) || current.duration <= 0)) return;
      event.preventDefault();
      switch (action) {
        case 'toggle': current.onToggle(); break;
        case 'previous': current.onPrevious(); break;
        case 'next': current.onNext(); break;
        case 'seek-back': current.onSeek(Math.max(0, current.position - 10)); break;
        case 'seek-forward': current.onSeek(Math.min(current.duration, current.position + 10)); break;
        case 'volume-up': current.onVolume(Math.min(1, current.volume + .05)); break;
        case 'volume-down': current.onVolume(Math.max(0, current.volume - .05)); break;
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [visible, p.expanded, settingsOpen, downloadTrack]);

  // Reference workspace shortcuts live in the existing desktop drag strip.
  // Distinct accessible labels preserve the existing mini/dock control entry points.
  const workspaceToolbar = p.visible !== false && dockAvailable && !p.expanded && (
    <header data-ui="music-workspace-topbar" className="oto-workspace-titlebar tsugi-workspace-titlebar">
      <div className="oto-workspace-titlebar-left tsugi-workspace-titlebar-left">
        {onBack && <button type="button" className="oto-workspace-shortcut tsugi-workspace-shortcut" aria-label={t`Back in Music`} title={t`Back`} onClick={onBack}><BrushLeft aria-hidden /></button>}
        <span><Trans>TSUGI · Music</Trans></span>
      </div>
      <nav className="oto-workspace-shortcuts tsugi-workspace-shortcuts" aria-label={t`Music player shortcuts`}>
        <button ref={toolbarDockTrigger} type="button" className="oto-workspace-shortcut tsugi-workspace-shortcut" title={t`Toggle listening panel`} aria-label={t`Toggle listening panel`} aria-expanded={dockVisible} disabled={!p.track} onClick={() => changeDock(dockVisible ? 'closed' : 'now')}><TsugiIcon name="panel" /></button>
        <button type="button" className="oto-workspace-shortcut tsugi-workspace-shortcut" title={t`Show lyrics`} aria-label={t`Show lyrics`} aria-pressed={dockVisible && dockMode === 'lyrics'} disabled={!p.track || p.live} onClick={() => changeDock(dockVisible && dockMode === 'lyrics' ? 'closed' : 'lyrics')}><BrushLyrics aria-hidden /></button>
        <button type="button" className="oto-workspace-shortcut tsugi-workspace-shortcut" title={t`Show queue`} aria-label={t`Show queue`} aria-pressed={dockVisible && dockMode === 'queue'} disabled={!p.track} onClick={() => changeDock(dockVisible && dockMode === 'queue' ? 'closed' : 'queue')}><TsugiIcon name="queue" /></button>
        <button type="button" className="oto-workspace-shortcut tsugi-workspace-shortcut" title={t`Expand player`} aria-label={t`Expand full player`} disabled={!p.track} data-player-expand-origin="toolbar" onClick={() => changeExpanded(true, 'toolbar')}><TsugiIcon name="up" /></button>
        {floating.available && !p.live && <button type="button" className="oto-workspace-shortcut tsugi-workspace-shortcut" title={t`Floating player`} aria-label={t`Floating player`} aria-pressed={floating.open} disabled={!p.track && !floating.open} onClick={floating.toggle}><TsugiIcon name="floating" /></button>}
        <button ref={toolbarSettingsTrigger} type="button" className="oto-workspace-shortcut tsugi-workspace-shortcut" title={t`Player settings`} aria-label={t`Open player settings`} aria-haspopup="dialog" aria-expanded={settingsOpen} onClick={() => setSettingsOpen(true)}><TsugiWorkspaceSettingsIcon aria-hidden /></button>
      </nav>
    </header>
  );
  const playerSettings = (
    <PlayerSettings onClose={closeSettings} importError={importError}
              badgePreferences={badgePreferences} onBadgePreferences={changeBadgePreferences}
              badgeLightSurface={isLightAudioBadgeSurface(palette.canvas)}
              stage={stageId} onStage={changeStage}
              importedName={importedTemplate?.name || (importedTemplate ? t`Imported Studio layout` : undefined)}
              audioProfile={p.audioProfile} onAudioProfile={p.onAudioProfile}
              eqEnabled={p.eqEnabled} eqAvailable={p.eqAvailable}
              onEqEnabled={p.onEqEnabled} eqError={p.eqError}
              crossfadeSeconds={p.crossfadeSeconds} crossfadeAvailable={p.crossfadeAvailable} onCrossfadeSeconds={p.onCrossfadeSeconds}
              matrixMode={matrixMode} onMatrixMode={(value) => { setMatrixMode(value); saveMatrixMode(value); }}
              visualSettings={visualSettings} visualizerPrefs={visualizerPrefs} visualizerColors={visualizerColors} visualizerAccent={palette.accent} seekPalette={palette} onVisualizerPrefs={onVisualizerPrefs}
              artworkAccentEnabled={artworkAccentEnabled} onArtworkAccentEnabled={onArtworkAccentEnabled}
              showHeader={showHeader}
              studioContained={studioContained}
              onStudioContained={(value) => {
                setStudioContained(value);
                storage.set('tsugi-studio-contained-v1', value);
              }}
              onShowHeader={(value) => {
                setShowHeader(value);
                storage.set('tsugi-player-header-visible-v1', value);
              }}
              onImport={(event) => { void importLayout(event); }} />
  );
  const track = p.track;
  const openCatalogue:CatalogueOpener=sourceId=>{
    const open=p.catalogueOpener?.(sourceId);
    return open?item=>{setDockMode('closed');motionRoot.current?.querySelector('details[data-ui="mini-queue"]')?.removeAttribute('open');open(item);}:undefined;
  };
  const cataloguePlayer={...p,catalogueOpener:openCatalogue};
  const openCurrent=p.live?undefined:openCatalogue(p.sourceId);
  if (!track) return <>{workspaceToolbar}{p.visible !== false && p.queue.length > 0 && <section aria-label={t`Music player`} className="tsugi-mini-player oto-mini-player fixed inset-x-0 bottom-0 z-30">
    <div className="tsugi-idle-queue">
      <button type="button" className="tsugi-read-action" onClick={()=>p.onQueue(0)}><BiPlay aria-hidden/><Trans>Play queue</Trans></button>
      <details className="tsugi-mini-queue" data-ui="mini-queue">
        <summary className="tsugi-control" aria-label={t`Playback queue`}><FiList aria-hidden/><span className="tsugi-mini-queue-count">{p.queue.length}</span></summary>
        <div className="tsugi-mini-queue-panel"><PlaybackQueue p={cataloguePlayer} onSelect={event=>event.currentTarget.closest('details')?.removeAttribute('open')}/></div>
      </details>
    </div>
  </section>}{settingsOpen && p.visible !== false && dockAvailable && <div className="oto-workspace-player-settings">{playerSettings}</div>}</>;
  return (
    <PlayerVisualsProvider value={{prefs:visualSettings.prefs,urls:visualSettings.urls}}>
      {workspaceToolbar}
      {!p.expanded && settingsOpen && p.visible !== false && dockAvailable && <div className="oto-workspace-player-settings">{playerSettings}</div>}
      {!p.expanded && !dockNow && <section ref={motionRoot} aria-label={t`Music player`}
        className="tsugi-mini-player oto-mini-player fixed inset-x-0 bottom-0 z-30">
        <div className="tsugi-mini-player-grid">
          <div className="tsugi-mini-track flex min-w-0 items-center gap-3 text-left">
            <span className="relative shrink-0"><button type="button" className="tsugi-mini-art-trigger" aria-label={t`Open current track player`} onClick={()=>changeExpanded(true,'mini-track')}><Artwork track={track} fade /><ListeningSpirit /></button></span>
            <span className="min-w-0 flex-1">
              <button type="button" data-player-expand-origin="mini-track" onClick={()=>changeExpanded(true,'mini-track')} className="tsugi-mini-title tsugi-catalogue-link block truncate font-semibold">{track.title}</button>
              {(track.artist||track.album)&&<span className="tsugi-mini-artist block truncate"><CatalogueByline track={track} kind="artist" open={openCurrent}/>{track.artist&&track.album?' · ':''}<CatalogueByline track={track} kind="album" open={openCurrent}/></span>}
              {(p.sourceName || p.quality) && <span className="tsugi-mini-meta block truncate">{[p.sourceName, p.quality].filter(Boolean).join(' · ')}</span>}
            </span>
          </div>
          <div className="tsugi-mini-transport flex w-full flex-col items-center gap-1">
            <Transport p={p} palette={palette} spectrum={matrixMode === 'frequency'} visualColors={activeVisualColors} />
            <Timeline p={p} palette={palette} />
          </div>
          <div className="tsugi-mini-tools flex items-center justify-self-end gap-3">
            {p.canDownload&&<button type="button" className={buttonClass} aria-label={t`Download track`} title={t`Download track`} onClick={()=>setDownloadTrack({id:track.id,title:track.title})}><BrushDownload aria-hidden className="text-lg"/></button>}
            {p.canFavorite && <button type="button" className={buttonClass} onClick={p.onFavorite}
              aria-label={t`Save playing track`} aria-pressed={p.isFavorite}>
              <FiHeart aria-hidden className="text-lg" fill={p.isFavorite ? 'currentColor' : 'none'} />
            </button>}
            {dockAvailable && <button ref={dockTrigger} type="button" className={buttonClass}
              aria-label={dockVisible ? t`Close listening panel` : t`Open listening panel`}
              title={dockVisible ? t`Close listening panel` : t`Open listening panel`}
              aria-expanded={dockVisible} onClick={() => changeDock(dockVisible ? 'closed' : 'now')}><BiDisc aria-hidden className="text-lg" /></button>}
            {!dockVisible && <details className="tsugi-mini-queue" data-ui="mini-queue">
              <summary className="tsugi-control" aria-label={t`Playback queue`}>
                <FiList aria-hidden /><span className="tsugi-mini-queue-count">{p.queue.length}</span>
              </summary>
              <div className="tsugi-mini-queue-panel">
                <PlaybackQueue p={cataloguePlayer} onSelect={event => event.currentTarget.closest('details')?.removeAttribute('open')} />
              </div>
            </details>}
            <div className="tsugi-mini-volume">
              <VolumeControl compact value={p.volume} onChange={p.onVolume} />
            </div>
            <button type="button" className={`${buttonClass} oto-mini-settings`} aria-label={t`Player settings`} title={t`Player settings`} data-player-expand-origin="mini-settings" onClick={() => { changeExpanded(true, 'mini-settings'); setSettingsOpen(true); }}><TsugiWorkspaceSettingsIcon aria-hidden /></button>
            <button type="button" data-player-expand-origin="mini-expand" onClick={() => changeExpanded(true, 'mini-expand')} aria-label={t`Expand player`}
              className={buttonClass}><FiMaximize2 aria-hidden className="text-xl" /></button>
          </div>
        </div>
        {(p.loading || p.error) && (
          <p role={p.error ? 'alert' : 'status'} className="mt-2 text-center text-xs text-amber-200">
            {p.error || <Trans>Resolving audio…</Trans>}
          </p>
        )}
      </section>}
      {dockVisible && <aside ref={dockNow ? motionRoot : dockPanel} aria-label={t`Listening panel`}
        data-ui="music-listening-dock" data-mode={dockMode} tabIndex={-1} className="tsugi-listening-dock"
        onKeyDown={event => {
          if (event.key !== 'Escape' || event.defaultPrevented) return;
          event.preventDefault(); event.stopPropagation(); changeDock('closed');
        }}>
        <header className="tsugi-dock-header">
          <nav aria-label={t`Listening views`}>
            <button type="button" aria-pressed={dockMode === 'now'} onClick={() => changeDock('now')}><Trans>Now playing</Trans></button>
            <button type="button" disabled={p.live} aria-pressed={dockMode === 'lyrics'} onClick={() => changeDock('lyrics')}><Trans>Lyrics</Trans></button>
            <button type="button" aria-pressed={dockMode === 'queue'} onClick={() => changeDock('queue')}><Trans>Queue</Trans></button>
          </nav>
          <button type="button" className={buttonClass} aria-label={t`Close listening panel`} onClick={() => changeDock('closed')}><BrushClose aria-hidden /></button>
        </header>
        <div className="tsugi-dock-body" {...dockViewport}>
          {dockNow && <>
            <div className="tsugi-dock-cover relative isolate"><Artwork track={track} large fade /><ListeningSpirit /></div>
            <div className="tsugi-dock-title">
              <div className="min-w-0"><h2>{track.title}</h2><p><CatalogueByline track={track} kind="artist" open={openCurrent}/></p></div>
              {p.canFavorite && <button type="button" className={buttonClass} onClick={p.onFavorite} aria-label={t`Save playing track`} aria-pressed={p.isFavorite}><FiHeart aria-hidden fill={p.isFavorite ? 'currentColor' : 'none'} /></button>}
            </div>
            <Timeline p={p} palette={palette} showDuration />
            <Transport p={p} palette={palette} spectrum={matrixMode === 'frequency'} visualColors={activeVisualColors} />
            <p className="tsugi-dock-source"><CatalogueByline track={track} kind="album" open={openCurrent}/>{track.album&&(p.sourceName||p.quality)?' · ':''}{[p.sourceName,p.quality].filter(Boolean).join(' · ')}</p>
            {(p.loading || p.error) && <p role={p.error ? 'alert' : 'status'} className="text-sm text-amber-200">{p.error || <Trans>Resolving audio…</Trans>}</p>}
          </>}
          {dockMode === 'queue' ? <PlaybackQueue p={cataloguePlayer} grouped compact /> : !p.live && <section className="tsugi-dock-lyrics" aria-label={t`Track lyrics`}>
            {dockMode === 'lyrics' && <div className="tsugi-dock-lyric-track"><Artwork track={track} /><div className="min-w-0"><h2>{track.title}</h2><p><CatalogueByline track={track} kind="artist" open={openCurrent}/></p></div></div>}
            <LyricsPanel state={dockLyrics} position={p.position} duration={p.duration} onSeek={p.onSeek} focusMode={dockMode === 'lyrics'} />
          </section>}
        </div>
        {dockNow && <footer className="tsugi-dock-tools" data-ui="music-dock-footer">
          <VolumeControl compact value={p.volume} onChange={p.onVolume} />
          {p.canDownload && <button type="button" className={buttonClass} aria-label={t`Download track`} onClick={() => setDownloadTrack({id:track.id,title:track.title})}><BrushDownload aria-hidden /></button>}
          <button type="button" className={buttonClass} aria-label={t`Expand player`} data-player-expand-origin="dock-expand" onClick={() => changeExpanded(true, 'dock-expand')}><FiMaximize2 aria-hidden /></button>
          <button type="button" className={buttonClass} aria-label={t`Player settings`} data-player-expand-origin="dock-settings" onClick={() => { changeExpanded(true, 'dock-settings'); setSettingsOpen(true); }}><TsugiWorkspaceSettingsIcon aria-hidden /></button>
        </footer>}
      </aside>}
      {p.expanded && (
        <section ref={motionRoot} role="dialog" aria-modal="true" aria-label={t`Now playing`} tabIndex={-1}
          data-stage={p.live ? 'broadcast' : stageId} data-music-artwork-accent={!!activeArtworkAccent || undefined} className="tsugi-player-dialog oto-player fixed inset-0 z-50 overflow-y-auto"
          style={{backgroundColor:palette.canvas,...artworkAccentVariables(activeArtworkAccent)}}>
          {!p.live && stageId === 'imported' && <div aria-hidden className="tsugi-player-ambient" />}
          <div className="tsugi-player-shell flex min-h-dvh w-full flex-col px-[3vw] pb-10 pt-14">
            {offcut ? <header className="tsugi-player-hud oto-reference-hud oto-offcut-masthead relative z-40">
              <button type="button" className="oto-offcut-minimise" aria-label={t`Minimise player`} title={t`Minimise player`} onClick={() => changeExpanded(false)}><FiChevronDown aria-hidden /></button>
              <span className="oto-offcut-crumb">{showHeader && <Trans>Listening room</Trans>}</span>
              <div className="oto-offcut-head-tools">
                {p.automix && <AutoMixControl state={p.automix} variant="header" />}
                {p.canDownload && <button type="button" className={buttonClass} aria-label={t`Download track`} title={t`Download track`} onClick={() => setDownloadTrack({id:track.id,title:track.title})}><BrushDownload aria-hidden /></button>}
                <button ref={findTrigger} type="button" className="oto-offcut-find-toggle" aria-label={t`Find track`} aria-expanded={findOpen} aria-controls="oto-offcut-find" onClick={() => findOpen ? closeFind() : setFindOpen(true)}><BrushSearch aria-hidden /><span><Trans>Find track</Trans></span></button>
                <button ref={expandedSettingsTrigger} type="button" className={buttonClass} aria-label={t`Player settings`} onClick={() => setSettingsOpen(true)}><TsugiWorkspaceSettingsIcon aria-hidden /></button>
              </div>
            </header> : p.live || stageId !== 'imported' ? <header className="tsugi-player-hud oto-reference-hud relative z-40">
              <div className="oto-reference-hud-left">
                <button type="button" className={buttonClass} aria-label={t`Minimise player`} onClick={() => changeExpanded(false)}><FiChevronDown aria-hidden className="text-xl" /></button>
                {showHeader && <span className="oto-player-context"><Trans>Now playing</Trans></span>}
                {p.automix && <AutoMixControl state={p.automix} variant="header" />}
              </div>
              <div className="oto-reference-hud-right">
                {p.canDownload && <button type="button" className={buttonClass} aria-label={t`Download track`} title={t`Download track`} onClick={() => setDownloadTrack({id:track.id,title:track.title})}><BrushDownload aria-hidden className="text-xl" /></button>}
                <button ref={expandedSettingsTrigger} type="button" className={buttonClass} aria-label={t`Player settings`} onClick={() => setSettingsOpen(true)}><TsugiWorkspaceSettingsIcon aria-hidden className="text-xl" /></button>
              </div>
            </header> : <header className="tsugi-player-hud relative z-40 flex min-h-12 items-center justify-between gap-6">
              <button type="button" className={buttonClass}
                aria-label={t`Minimise player`} onClick={() => changeExpanded(false)}>
                <FiChevronDown aria-hidden className="text-2xl" />
              </button>
              {showHeader && (
                <div className="oto-player-context min-w-0 text-center">
                  <p className="text-xs font-semibold uppercase tracking-widest text-[--tsugi-muted]">
                    <Trans>Now playing</Trans>
                  </p>
                  <p className="truncate text-sm">{p.sourceName}</p>
                </div>
              )}
              <div className="flex items-center gap-2">{p.canDownload&&<button type="button" className={buttonClass} aria-label={t`Download track`} title={t`Download track`} onClick={()=>setDownloadTrack({id:track.id,title:track.title})}><BrushDownload aria-hidden className="text-xl"/></button>}
              <button type="button" className={buttonClass}
                ref={expandedSettingsTrigger} aria-label={t`Player settings`} onClick={() => setSettingsOpen(true)}>
                <TsugiWorkspaceSettingsIcon aria-hidden className="text-xl" />
              </button></div>
            </header>}
            {!settingsOpen && importError && <p role="alert" className="mt-4 text-sm text-amber-200">{importError}</p>}
            {p.live ? <section className="oto-ink-broadcast-stage" data-ui="ink-broadcast-player" aria-label={t`Radio broadcast`}>
              <Timeline p={p} palette={palette} />
              <h1>{track.title}</h1><p>{track.artist}</p>
              <Transport p={p} palette={palette} large />
              <VolumeControl compact value={p.volume} onChange={p.onVolume} />
              {p.error && <p role="alert">{p.error}</p>}
            </section> : template ? (
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center py-4">
                <EclipseStudioStage p={cataloguePlayer} template={template} palette={palette} lyricSession={lyricSession}
                  contained={studioContained} />
                {(p.loading || p.error) && (
                  <p role={p.error ? 'alert' : 'status'} className="mt-3 text-sm text-amber-200">
                    {p.error || <Trans>Resolving audio…</Trans>}
                  </p>
                )}
              </div>
            ) : <JunctionPlayer key={stageId} p={cataloguePlayer} palette={palette} badgePack={badgePack} lyricSession={lyricSession} matrixMode={matrixMode} visualColors={activeVisualColors} readArtworkAccent={artworkAccentEnabled||visualizerPrefs.mode==='artwork'} layout={stageId === 'imported' ? 'default' : stageId} findOpen={offcut && findOpen} onCloseFind={closeFind} />}
          </div>
          {settingsOpen && playerSettings}
        </section>
      )}
      {downloadTrack&&<TrackDownload track={downloadTrack} onClose={()=>setDownloadTrack(null)}/>}
    </PlayerVisualsProvider>
  );
}
