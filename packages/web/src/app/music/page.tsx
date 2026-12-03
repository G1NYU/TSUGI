import { SiYoutubemusic, SiSoundcloud } from 'react-icons/si';
import { BrushDisc as BiDisc, BrushSearch as BiSearch, BrushPlug as BiPlug, BrushClose as FiX, BrushPlus as FiPlus } from '@/components/tsugi-icons';
import { TransportGlyph } from './transport-glyph';
import React from 'react';
import { useReadingAudioDemand, useReadingAudioSource } from '@/components/reading-cat';
import { toast } from 'sonner';
import { QueueTrackMenu, QueueTrackContext } from './queue-track-menu';
import { useMediaPresence } from '@/lib/rich-presence';
import './oto.css';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';


import {
  loadAddon, loadStore, desktopStoreSuggestions, manifestUrlFor,
  type EclipseCatalogItem, type EclipseStoreEntry, type EclipseTrack, type EclipseSearchResults,
} from '@/lib/music/eclipse';
import {
  readMusicSources, remembersMusicSources, saveMusicSources, youtubeMusicConnection, YOUTUBE_MUSIC_ID,
  soundcloudMusicConnection, SOUNDCLOUD_MUSIC_ID, nativeMusicKind, nativeMusicSourceId,
  type MusicConnection,
} from '@/lib/music/connections';
import { providerFor, clearYouTubeMusicMetadata } from '@/lib/music/providers';
import { mountAddonHls } from '@/lib/music/eclipse-hls';
import { storage } from '@/lib/storage';
import { LOCAL_QUEUE_SOURCE, MUSIC_QUEUE_KEY, musicQueueSnapshot } from '@/lib/music/queue-persistence';
import { isVideoRecording, stableMediaDuration } from '@/lib/music/lyrics';
import { recordingAlbumCover, nativeYouTubeTarget, nextNativeYouTubeTarget, shouldPrefetchNativeTrack, nativeCrossfadeIndex, nativeCrossfadeSeconds, matchesNativeCrossfadeOffer, YOUTUBE_SEARCH_FILTERS, type NativeCrossfadeIntent, type NativeCrossfadeSeconds, type YouTubeSearchFilter } from '@/lib/music/youtube-music';
import { requestYouTubeMusic, supportsYouTubeMusic } from '@/lib/hosts/shell/youtube-music';
import { supportsSoundCloudMusic } from '@/lib/hosts/shell/soundcloud-music';
import { publicSoundCloudId } from '@/lib/music/soundcloud';
import { appBridge, type ShellMessage } from '@/lib/hosts/shell/bridge';
import { MusicPlayer, type RepeatMode } from './player';
import { useBrowserAudioMeter } from './use-browser-audio-meter';
import { MusicArtwork, PlayingArtwork } from './music-artwork';
import { artworkAccentVariables } from '@/lib/music/artwork-accent';
import { useMusicArtworkAccent } from './use-artwork-accent';
import { RecentAudioSettings, YouTubeSessionSettings } from './youtube-session-settings';
import { moveUpcoming, removeUpcoming, clearUpcoming, queueTracks, enqueueTracks, nextQueueIndex, consumeQueuePriority, type QueueEntry, type QueueMode } from '@/lib/music/queue';
import { MusicLibrary } from './library';
import { useRememberedMusicFolder } from './use-remembered-folder';
import { listVaultAudio, getVaultAudioFile, removeVaultAudio, VAULT_AUDIO_CHANGED, type VaultAudioEntry } from '@/lib/music/vault-audio';
import {
  createBrowserAudioGraph, readAudioProfile, saveAudioProfile,
  setBrowserEqualizer, nativeDspMode, type AudioProfile, type BrowserAudioGraph,
} from '@/lib/music/audio-profiles';
import {
  findLocalPlaylistMatch, findImportedTrackMatch, isTransferredTrack,
  readMusicLibrary, saveMusicLibrary, saveMusicCollection, saveMusicTracks, sameMusicCollection, isSavedMusicTrack,
  savedTrack, type SavedMusicTrack,
} from '@/lib/music/library';
import { TsugiRail } from '@/components/shell/tsugi-rail';
import { BrushCompass, BrushSearch, BrushMusicLibrary, BrushDownload, BrushHistory, BrushFolder, BrushHeart, BrushRight, BrushRefresh } from '@/components/tsugi-icons';
import { useDesktopArea } from '@/lib/desktop-area';
import { MusicCollection, MusicDiscover, MusicRecommendations, type PlayCollection } from './browse';
import { useMusicSuggestions } from './use-music-suggestions';
import { radioContinuation } from '@/lib/music/suggestions';
import type { TrendingRecording } from '@/lib/music/discovery';
import { musicResumeRows, type ResumeRow } from '@/lib/up-next';
import { makeRecentPlay, mergeRecentPlays, readRecentPlays, storeRecentPlays, type RecentMusicPlay } from '@/lib/music/history';

const SAVED_PLAYLIST_ID = 'tsugi-saved-tracks';
type BrowserAudioMode = 'local' | 'cors' | 'direct' | 'hls' | 'hls-direct';
const isHlsAudioMode = (mode?: BrowserAudioMode) => mode === 'hls' || mode === 'hls-direct';
const bypassBrowserGraph = (mode?: BrowserAudioMode) => mode === 'direct' || mode === 'hls-direct';
type BrowserPlayback = { request: number; mode: BrowserAudioMode; ready: boolean; autoPlay: boolean };
type BrowserSession = { request: number; mode: BrowserAudioMode; shouldPlay: boolean; resumeAt: number | null };

/** Music lives outside the AIOStreams/Jellyfin session. */
export function MusicPage({
  visible,
  playbackAllowed,
  reading,
  libraryRequest = 0,
  vaultAudio = null,
  onVaultAudioImported,
  onResumeRows,
}: {
  openVideo(): void;
  openWelcome(): void;
  visible: boolean;
  playbackAllowed: boolean;
  reading: boolean;
  libraryRequest?: number;
  vaultAudio?: File | null;
  onVaultAudioImported?: () => void;
  onResumeRows?: (rows: ResumeRow[]) => void;
}) {
  const desktopArea = useDesktopArea();
  const lastVaultAudio = React.useRef<File | null>(null);
  const [store, setStore] = React.useState<EclipseStoreEntry[]>([]);
  const [storeError, setStoreError] = React.useState('');
  const [storeLoading, setStoreLoading] = React.useState(true);
  const [manifestInput, setManifestInput] = React.useState('');
  const [connections, setConnections] = React.useState<MusicConnection[]>(readMusicSources);
  const [rememberSources, setRememberSources] = React.useState(remembersMusicSources);
  const [restoredQueue] = React.useState(() => musicQueueSnapshot(rememberSources ? storage.get<unknown>(MUSIC_QUEUE_KEY) : null, new Set(connections.map(source => source.id))));
  // No resolution or playback is initiated until a user explicitly plays the restored item.
  const resumeOnPlay = React.useRef<number | null>(restoredQueue.index >= 0 ? restoredQueue.position : null);
  const [selectedId, setSelectedId] = React.useState(() => readMusicSources()[0]?.id ?? '');
  const activeSource = connections.find((source) => source.id === selectedId);
  const activeAddon = activeSource?.manifest ?? null;
  const connectedName = activeAddon?.name ?? '';
  const [playingSourceId, setPlayingSourceId] = React.useState(restoredQueue.queue[restoredQueue.index]?.queueSourceId ?? '');
  const [connectError, setConnectError] = React.useState('');
  const [connecting, setConnecting] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [searchedQuery, setSearchedQuery] = React.useState('');
  const [searchFilter, setSearchFilter] = React.useState<YouTubeSearchFilter>('all');
  const [topResult, setTopResult] = React.useState<EclipseSearchResults['topResult']>();
  const railSearchInput = React.useRef<HTMLInputElement>(null);
  const [searching, setSearching] = React.useState(false);
  const [searchError, setSearchError] = React.useState('');
  const [tracks, setTracks] = React.useState<EclipseTrack[]>([]);
  const [collections, setCollections] = React.useState<EclipseCatalogItem[]>([]);
  const [selectedCollection, setSelectedCollection] = React.useState<EclipseCatalogItem | null>(null);
  const [tab, setTabState] = React.useState<'discover' | 'search' | 'library'>('discover');
  const collectionOpener = React.useRef<HTMLElement | null>(null);
  const setTab = React.useCallback((next: 'discover' | 'search' | 'library') => {
    setSelectedCollection(null);
    setTabState(next);
  }, []);
  const openCollection = React.useCallback((item: EclipseCatalogItem) => {
    collectionOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSelectedCollection(item);
  }, []);
  const closeCollection = React.useCallback(() => {
    const opener = collectionOpener.current;
    setSelectedCollection(null);
    requestAnimationFrame(() => { if (opener?.isConnected && opener.getClientRects().length) opener.focus({ preventScroll: true }); });
  }, []);
  const [libraryView, setLibraryView] = React.useState('overview');
  const [playlists, setPlaylists] = React.useState(readMusicLibrary);
  React.useEffect(()=>{
    const refresh=()=>setPlaylists(readMusicLibrary());
    window.addEventListener('tsugi-music-library-restored',refresh);
    return ()=>window.removeEventListener('tsugi-music-library-restored',refresh);
  },[]);
  const [libraryError, setLibraryError] = React.useState('');
  const [importMatchProgress,setImportMatchProgress]=React.useState<{done:number;total:number}|null>(null);
  const [saveNotice, setSaveNotice] = React.useState('');
  const [sessionTracks, setSessionTracks] = React.useState<EclipseTrack[]>([]);
  const [localLibraryRequest,setLocalLibraryRequest]=React.useState(0);
  const folder = useRememberedMusicFolder();
  const folderTracks = React.useMemo<EclipseTrack[]>(() => folder.entries.map(entry => ({
    id: entry.id, title: entry.file.name.replace(/\.[^.]+$/, ''),
    artist: t`Local file`, album: folder.handle?.name,
  })), [folder.entries, folder.handle]);
  const folderFiles = React.useMemo(() =>
    new Map(folder.entries.map(entry => [entry.id, entry.file])), [folder.entries]);
  const [savedAudio,setSavedAudio]=React.useState<VaultAudioEntry[]>([]);
  React.useEffect(()=>{
    if(appBridge()?.platform!=='windows')return;
    let alive=true, revision=0;
    const refresh=()=>{
      const request=++revision;
      void listVaultAudio().then(entries=>{if(alive&&request===revision)setSavedAudio(entries);})
        .catch(()=>{if(alive&&request===revision)setLibraryError(t`Could not load saved Vault audio.`);});
    };
    refresh();
    window.addEventListener(VAULT_AUDIO_CHANGED,refresh);
    return()=>{alive=false;window.removeEventListener(VAULT_AUDIO_CHANGED,refresh);};
  },[]);
  const savedAudioTracks=React.useMemo<EclipseTrack[]>(()=>savedAudio.map(entry=>({
    id:entry.id,title:entry.title,artist:t`Local file`,album:t`Saved from Vault`,duration:entry.duration,
  })),[savedAudio]);
  const localTracks = React.useMemo(() => [...sessionTracks, ...folderTracks, ...savedAudioTracks], [sessionTracks, folderTracks, savedAudioTracks]);
  const localURLs = React.useRef(new Map<string,string>());
  const folderURL = React.useRef<string | null>(null);
  const playbackAllowedRef = React.useRef(playbackAllowed);
  playbackAllowedRef.current = playbackAllowed;
  // Session-only opt-in. The isolated provider child view is a separate playback owner.
  const providerSession = React.useRef<string | null>(null);
  const providerOpened = React.useRef<string | null>(null);
  const providerSurface = React.useRef<HTMLDivElement>(null);
  const [providerMode, setProviderMode] = React.useState(false);
  const [providerReady, setProviderReady] = React.useState(false);
  const LOCAL_SOURCE = LOCAL_QUEUE_SOURCE;
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [sourcePane, setSourcePane] = React.useState<'connected' | 'store'>('connected');
  const [storeRevision, setStoreRevision] = React.useState(0);
  React.useEffect(() => { if (libraryRequest) { setLibraryView('local'); setTab('library'); setSettingsOpen(false);setLocalLibraryRequest(v=>v+1); } }, [libraryRequest]);

  const [history, setRecent] = React.useState<RecentMusicPlay[]>(readRecentPlays);
  const settingsCloseRef = React.useRef<HTMLButtonElement>(null);
  const settingsTriggerRef = React.useRef<HTMLButtonElement>(null);
  const wasSettingsOpen = React.useRef(false);
  const [selectedTrack, setPlaying] = React.useState<EclipseTrack | null>(restoredQueue.queue[restoredQueue.index] ?? null);
  const recent = React.useMemo(() => history.map(entry => entry.albumCover
    ? { ...entry, track: { ...entry.track, artworkURL: entry.albumCover, recordingType: isVideoRecording(entry.track) ? 'video' as const : entry.track.recordingType } } : entry), [history]);
  const activeCover = history.find(entry => entry.sourceId === playingSourceId && entry.track.id === selectedTrack?.id)?.albumCover;
  const playing = React.useMemo(() => selectedTrack && activeCover
    ? { ...selectedTrack, artworkURL: activeCover, recordingType: isVideoRecording(selectedTrack) ? 'video' as const : selectedTrack.recordingType } : selectedTrack, [selectedTrack, activeCover]);
  const [streamUrl, setStreamUrl] = React.useState('');
  const [playError, setPlayError] = React.useState('');
  const [resolving, setResolving] = React.useState(false);
  const [queue, setQueue] = React.useState<QueueEntry<EclipseTrack>[]>(restoredQueue.queue);
  const [queueIndex, setQueueIndex] = React.useState(restoredQueue.index);
  const [paused, setPaused] = React.useState(true);
  const [position, setPosition] = React.useState(restoredQueue.position);
  const [duration, setDuration] = React.useState(restoredQueue.queue[restoredQueue.index]?.duration ?? 0);
  const queuePosition = React.useRef(position);
  queuePosition.current = position;
  const queueCheckpoint = Math.floor(position / 5);
  const [mediaDuration, setMediaDuration] = React.useState(0);
  const [quality, setQuality] = React.useState('');
  useMediaPresence(playing && playbackAllowed && !resolving && !playError && (!paused || visible) ? {
    media: 'music', title: playing.title, subtitle: playing.artist || null, imdb: null,
    position: position * 1000, duration: duration > 0 ? duration * 1000 : null, paused, browsing: false,
  } : null);
  const [volume, setVolume] = React.useState(0.85);
  const [audioProfile, setAudioProfile] = React.useState<AudioProfile>(readAudioProfile);
  const [eqEnabled, setEqEnabled] = React.useState(false);
  const [crossfadeSeconds, setCrossfadeSeconds] = React.useState<NativeCrossfadeSeconds>(0);
  const crossfadeAvailable = appBridge()?.platform === 'windows' && !!appBridge()?.nativeMusicCrossfade;
  const [eqError, setEqError] = React.useState('');
  const eqGraph = React.useRef<BrowserAudioGraph | null>(null);
  const graphResume = React.useRef<{ graph: BrowserAudioGraph; timer: ReturnType<typeof setTimeout> } | null>(null);
  const [matrixAnalyser, setMatrixAnalyser] = React.useState<AnalyserNode | null>(null);
  const [browserPlayback, setBrowserPlayback] = React.useState<BrowserPlayback | null>(null);
  const browserSession = React.useRef<BrowserSession | null>(null);
  const hlsCleanup = React.useRef<(() => void) | null>(null);
  const [playerMatrixWanted, setPlayerMatrixWanted] = React.useState(false);
  const readerDemand = useReadingAudioDemand();
  const browserMeterSupported = appBridge()?.platform === 'windows' && !!appBridge()?.browserAudioMeter;
  const browserFallback = bypassBrowserGraph(browserPlayback?.mode);
  const readerMotionWanted = readerDemand && reading && !visible && playbackAllowed && !!playing && !paused && !resolving && !playError && (!browserFallback || browserMeterSupported);
  const matrixWanted = playerMatrixWanted || readerMotionWanted;
  const browserMeter = useBrowserAudioMeter(browserFallback && browserMeterSupported && !!browserPlayback?.ready && !!playing &&
    playbackAllowed && !paused && !resolving && !playError && matrixWanted,
    JSON.stringify([browserPlayback?.request, browserPlayback?.mode]));
  const [nativeMeterAvailable, setNativeMeterAvailable] = React.useState(false);
  const nativeMeter = React.useRef<{ level: number; at: number } | null>(null);
  const [expanded, setExpanded] = React.useState(false);
  const musicRoot = React.useRef<HTMLElement>(null);
  const collectionBack = React.useRef<(() => void) | null>(null);
  const artworkAppearance = useMusicArtworkAccent(musicRoot, visible && playbackAllowed, playing?.artworkURL, expanded);
  const [shuffle, setShuffle] = React.useState(restoredQueue.shuffle);
  const [repeat, setRepeat] = React.useState<RepeatMode>(restoredQueue.repeat);
  // Session opt-in, bound to the original playback source.
  const [autoMixSource, setAutoMixSource] = React.useState<string | null>(null);
  const [radioEnd,setRadioEnd]=React.useState<{request:number;sourceId:string;seedId:string}|null>(null);
  const playbackRequest = React.useRef(0);
  const playingSource = connections.find(source => source.id === playingSourceId);
  const suggestionSource = playing ? playingSource : activeSource;
  const suggestionSeed = playing ?? recent.find(entry=>entry.sourceId===suggestionSource?.id)?.track ?? null;
  const eclipsePlaying = !!playingSource && (playingSource.kind===undefined || playingSource.kind==='eclipse');
  const eclipseSearch = !!activeSource && (activeSource.kind===undefined || activeSource.kind==='eclipse');
  const canAutoMix = !!playingSource && (playingSource.kind==='youtube-music' || eclipsePlaying);
  const autoMix = canAutoMix && autoMixSource===playingSource?.id;
  const prefetchRadio=autoMix&&!shuffle&&repeat==='off'&&queueIndex===queue.length-1;
  const suggestions = useMusicSuggestions(suggestionSource,suggestionSeed,playbackAllowed&&!resolving&&!playError&&
    ((visible&&(tab==='discover'||eclipsePlaying))||prefetchRadio), playbackRequest.current, eclipsePlaying&&autoMix);
  const automixControl = playing&&playingSource&&canAutoMix ? {
    enabled:autoMix, addon:eclipsePlaying, relatedMetadata:eclipsePlaying&&supportsYouTubeMusic(),
    onChange:(enabled:boolean)=>setAutoMixSource(enabled?playingSource.id:null),
  } : undefined;
  const audioRef = React.useRef<HTMLAudioElement>(null);
  useReadingAudioSource(readerMotionWanted, JSON.stringify([playingSourceId, playing?.id, browserPlayback?.request]),
    eqGraph.current?.element === audioRef.current ? matrixAnalyser : null,
    nativeMusicSourceId(playingSourceId) ? nativeMeter : browserFallback && browserMeterSupported ? browserMeter.meter : undefined);
  const nativeAudio = React.useRef<{ request: string; sourceId: string; track: EclipseTrack; recorded: boolean; resumeAt?: number; timer?: ReturnType<typeof setTimeout> } | null>(null);
  const prefetchSent = React.useRef<NativeCrossfadeIntent | null>(null);
  const fadeEpoch = React.useRef(0);
  const crossfadeReady = React.useRef<(message: Extract<ShellMessage, { type: 'music-audio-crossfade-ready' }>) => void>(() => {});
  const nativeEvent = React.useRef<(message: Extract<ShellMessage, { type: 'music-audio-state' }>) => void>(() => {});
  const volumeRef = React.useRef(volume);
  volumeRef.current = volume;
  const generation = React.useRef(0);
  const searchAbort = React.useRef<AbortController | null>(null);

  function cancelSearch() {
    searchAbort.current?.abort();
    searchAbort.current = null;
    setImportMatchProgress(null);
  }

  function beginSearch() {
    cancelSearch();
    const controller = new AbortController();
    searchAbort.current = controller;
    return { controller, request: ++generation.current };
  }

  function disposeBrowserGraph() {
    if (graphResume.current) clearTimeout(graphResume.current.timer);
    graphResume.current = null;
    const graph = eqGraph.current;
    eqGraph.current = null;
    if (!graph) return;
    graph.source.disconnect();
    graph.filters.forEach(filter => filter.disconnect());
    graph.analyser.disconnect();
    void graph.context.close().catch(() => {});
  }

  function stopBrowserHls() {
    const stop = hlsCleanup.current;
    hlsCleanup.current = null;
    stop?.();
  }

  function clearBrowserAudio() {
    setMediaDuration(0);
    browserSession.current = null;
    stopBrowserHls();
    const element = audioRef.current;
    if (element) { element.pause(); element.removeAttribute('src'); element.load(); }
    disposeBrowserGraph();
    setMatrixAnalyser(null);
    setBrowserPlayback(null);
    setStreamUrl('');
  }

  function startBrowserAudio(url: string, request: number, mode: 'local' | 'cors' | 'hls', resumeAt = 0) {
    browserSession.current = { request, mode, shouldPlay: true, resumeAt: resumeAt > 0 ? resumeAt : null };
    setBrowserPlayback({ request, mode, ready: false, autoPlay: true });
    setStreamUrl(url);
  }

  function currentBrowserSession(element: HTMLAudioElement): BrowserSession | null {
    const session = browserSession.current;
    return audioRef.current === element && session?.request === playbackRequest.current
      && element.dataset.audioMode === session.mode && element.dataset.audioRequest === String(session.request) ? session : null;
  }

  function fallbackBrowserAudio(element: HTMLAudioElement): boolean {
    const session = currentBrowserSession(element);
    if (!session || bypassBrowserGraph(session.mode)) return false;
    const resumeAt = session.resumeAt ?? (Number.isFinite(element.currentTime) ? Math.max(0, element.currentTime) : null);
    // A media element stays owned by its AudioContext even after disconnection.
    // A different React key creates an untouched element for direct playback.
    const mode = isHlsAudioMode(session.mode) ? 'hls-direct' : 'direct';
    browserSession.current = { ...session, mode, resumeAt };
    stopBrowserHls();
    element.pause();
    element.removeAttribute('src');
    element.load();
    disposeBrowserGraph();
    setMatrixAnalyser(null);
    if (isHlsAudioMode(mode)) setResolving(true);
    setBrowserPlayback({ request: session.request, mode, ready: false, autoPlay: session.shouldPlay });
    setPlayError('');
    return true;
  }

  function resumeBrowserGraph(graph: BrowserAudioGraph) {
    if (eqGraph.current !== graph || !currentBrowserSession(graph.element)) return;
    if (graph.context.state === 'running') {
      if (graphResume.current?.graph === graph) {
        clearTimeout(graphResume.current.timer);
        graphResume.current = null;
      }
      setMatrixAnalyser(graph.analyser);
      return;
    }
    if (graphResume.current?.graph === graph) return;
    const fail = () => {
      if (eqGraph.current !== graph || !currentBrowserSession(graph.element)) return;
      setEqError(t`Audio analysis could not be initialized on this device.`);
      fallbackBrowserAudio(graph.element);
    };
    // A suspended context must not leave otherwise playable audio silent.
    const timer = setTimeout(fail, 2000);
    graphResume.current = { graph, timer };
    try {
      void graph.context.resume().then(() => {
        if (graphResume.current?.graph !== graph) return;
        clearTimeout(timer);
        graphResume.current = null;
        if (eqGraph.current !== graph || !currentBrowserSession(graph.element)) return;
        if (graph.context.state === 'running') setMatrixAnalyser(graph.analyser);
        else fail();
      }).catch(fail);
    } catch { fail(); }
  }

  function restoreBrowserPosition(element: HTMLAudioElement, session: BrowserSession) {
    if (session.resumeAt === null) return;
    const at = Number.isFinite(element.duration) ? Math.min(session.resumeAt, element.duration) : session.resumeAt;
    try { element.currentTime = at; session.resumeAt = null; } catch { /* Retry after the media data is ready. */ }
  }

  // Revoke synchronously before user actions; a queued bridge event must
  // not use a React render that predates a queue edit, pause or seek.
  function revokeCrossfade() {
    const intent = prefetchSent.current;
    if (!intent || !intent.seconds) return;
    prefetchSent.current = { ...intent, seconds: 0, epoch: 0 };
    appBridge()?.send({ type: 'music-audio-prefetch', request: intent.request, url: intent.url, crossfadeSeconds: 0, fadeEpoch: 0 });
  }

  function changeCrossfade(value: NativeCrossfadeSeconds) {
    revokeCrossfade();
    nativeControl('fade-off');
    setCrossfadeSeconds(nativeCrossfadeSeconds(value));
  }

  function nativeControl(action: 'stop' | 'pause' | 'seek' | 'volume' | 'dsp' | 'fade-off', value = 0) {
    if (action === 'pause' || action === 'seek' || action === 'stop') revokeCrossfade();
    const current = nativeAudio.current;
    if (current) appBridge()?.send({ type: 'music-audio-control', request: current.request, action, value });
  }

  function stopNativeAudio(advance = false) {
    const current = nativeAudio.current;
    if (current) {
      nativeMeter.current = null;
      setNativeMeterAvailable(false);
      clearTimeout(current.timer);
      nativeAudio.current = null;
      appBridge()?.send({ type: 'music-audio-control', request: current.request, action: advance ? 'advance' : 'stop', value: 0 });
    }
    if (!advance && !current && playingSourceId === YOUTUBE_MUSIC_ID && appBridge()?.platform === 'windows') {
      // Natural EOF releases the frontend handle before the native replay
      // slots expire. Revoke extra retained history on leaving that source.
      void requestYouTubeMusic('cache', 'clear').catch(() => {});
    }
    if (!advance && prefetchSent.current) {
      appBridge()?.send({ type: 'music-audio-prefetch', request: prefetchSent.current.request, url: null });
      prefetchSent.current = null;
    }
  }

  function stopProviderMusic() {
    const request = providerSession.current;
    if (!request) return;
    providerSession.current = null;
    providerOpened.current = null;
    appBridge()?.send({ type: 'music-provider', request, action: 'close' });
    setProviderMode(false);
    setProviderReady(false);
  }

  function openProviderMusic() {
    const bridge = appBridge();
    if (!visible || !playbackAllowedRef.current || !bridge?.musicProviderPlayback) return;
    if (window.innerWidth < 1000 || window.innerHeight < 440) {
      toast.error(t`Enlarge TSUGI to at least 1000 by 440 pixels to use the embedded player.`);
      return;
    }
    if (providerSession.current) {
      setSettingsOpen(false);
      bridge.send({ type: 'music-provider', request: providerSession.current, action: 'focus' });
      return;
    }
    // Invalidate every pending native/local/addon load before transferring ownership.
    ++playbackRequest.current;
    resumeOnPlay.current = null;
    setRadioEnd(null);
    stopNativeAudio();
    clearBrowserAudio();
    releaseFolderURL();
    setPlaying(null);
    setPlayingSourceId('');
    setPaused(true);
    setResolving(false);
    setExpanded(false);
    setPlayError('');
    setEqError('');
    setQuality('');
    const request = 'provider-' + crypto.randomUUID();
    providerSession.current = request;
    providerOpened.current = null;
    setProviderMode(true);
    setProviderReady(false);
    setSettingsOpen(false);
  }

  React.useLayoutEffect(() => {
    if (!visible || !playbackAllowed || settingsOpen) stopProviderMusic();
  }, [visible, playbackAllowed, settingsOpen]);

  // Reserve the provider surface before opening the native child. Synchronize
  // only actual rectangle changes, and close rather than obscure app dialogs
  // or play from a hidden/off-screen browser surface.
  React.useLayoutEffect(() => {
    if (!providerMode || !visible || !playbackAllowed || settingsOpen) return;
    const request = providerSession.current;
    const bridge = appBridge();
    const surface = providerSurface.current;
    if (!request || !bridge?.musicProviderPlayback || !surface) return;
    let last = '';
    function sync() {
      if (providerSession.current !== request || !surface || !bridge) return;
      const rect = surface.getBoundingClientRect();
      const points = [
        [rect.left + 3, rect.top + 3], [rect.right - 3, rect.top + 3],
        [rect.left + 3, rect.bottom - 3], [rect.right - 3, rect.bottom - 3],
        [rect.left + rect.width / 2, rect.top + rect.height / 2],
      ];
      const modal = Array.from(document.querySelectorAll('[aria-modal="true"]'))
        .some(node => node.getClientRects().length > 0);
      if (document.hidden || modal || rect.left < 0 || rect.top < 0 ||
          rect.right > window.innerWidth + 1 || rect.bottom > window.innerHeight + 1 ||
          rect.width < 240 || rect.height < 240 ||
          points.some(([x,y]) => !surface.contains(document.elementFromPoint(x,y)))) {
        stopProviderMusic();
        return;
      }
      const frame = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      const key = JSON.stringify(frame);
      if (key === last) return;
      last = key;
      const action = providerOpened.current === request ? 'layout' : 'open';
      providerOpened.current = request;
      bridge.send({ type: 'music-provider', request, action, frame });
    }
    sync();
    const interval = window.setInterval(sync, 150);
    window.addEventListener('resize', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      clearInterval(interval);
      window.removeEventListener('resize', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [providerMode, visible, playbackAllowed, settingsOpen]);

  React.useEffect(() => {
    if (!providerMode || providerReady) return;
    const timer = window.setTimeout(() => {
      stopProviderMusic();
      toast.error(t`The AdGuard content filter did not initialize in time.`);
    }, 45000);
    return () => clearTimeout(timer);
  }, [providerMode, providerReady]);

  React.useEffect(() => {
    const unsubscribe = appBridge()?.subscribe(message => {
      if (message.type === 'music-provider-state' && message.request === providerSession.current) {
        if (message.open) setProviderReady(true);
        else {
          providerSession.current = null;
          providerOpened.current = null;
          setProviderMode(false);
          setProviderReady(false);
          if (message.error) toast.error(message.error);
        }
      }
      if (message.type === 'music-audio-state') nativeEvent.current(message);
      if (message.type === 'music-audio-crossfade-ready') crossfadeReady.current(message);
      if (message.type === 'music-audio-meter' && nativeAudio.current?.request === message.request && Number.isFinite(message.level)) {
        nativeMeter.current = { level: Math.min(1,Math.max(0,message.level)), at: performance.now() };
        setNativeMeterAvailable(true);
      }
      if (message.type === 'music-audio-dsp' && nativeAudio.current?.request === message.request) setEqError(message.error ?? '');
    });
    return () => {
      stopNativeAudio();
      const request = providerSession.current;
      providerSession.current = null;
      if (request) appBridge()?.send({ type: 'music-provider', request, action: 'close' });
      unsubscribe?.();
    };
  }, []);

  React.useLayoutEffect(() => {
    const current = nativeAudio.current;
    const bridge = appBridge();
    if (!current || current.sourceId !== YOUTUBE_MUSIC_ID || bridge?.platform !== 'windows' || !playbackAllowed) return;
    // Compute the wanted intent before deduplication: pausing, seeking back,
    // buffering, shuffling or changing the queue must invalidate a previous target.
    // The native worker defers any network work until the current spool verifies.
    const url = !resolving && shouldPrefetchNativeTrack(position, mediaDuration, paused)
      ? nextNativeYouTubeTarget(queue, queueIndex, shuffle, repeat, current.sourceId) : null;
    const index = nativeCrossfadeIndex(queue, queueIndex, shuffle, repeat, current.sourceId, current.track.id);
    const seconds = crossfadeAvailable && url && index >= 0 ? crossfadeSeconds : 0;
    const previous = prefetchSent.current;
    if (previous?.request === current.request && previous.url === url && previous.seconds === seconds) return;
    if (!url && previous?.request !== current.request) return;
    const epoch = seconds ? (fadeEpoch.current = fadeEpoch.current % 0xffffffff + 1) : 0;
    prefetchSent.current = { request: current.request, url, seconds, epoch };
    bridge.send({ type: 'music-audio-prefetch', request: current.request, url, crossfadeSeconds: seconds, fadeEpoch: epoch });
  }, [queue, queueIndex, shuffle, repeat, paused, position, mediaDuration, resolving, playbackAllowed, crossfadeSeconds, crossfadeAvailable]);

  React.useEffect(() => {
    saveMusicSources(rememberSources, connections);
  }, [rememberSources, connections]);

  React.useEffect(() => {
    storeRecentPlays(history, rememberSources);
  }, [history, rememberSources]);

  // Repair old history in place, one metadata lookup at a time, away from audio startup.
  const triedCovers = React.useRef(new Set<string>());
  React.useEffect(() => {
    if (!visible || resolving || !supportsYouTubeMusic() || !connections.some(source => source.id === YOUTUBE_MUSIC_ID)) return;
    const controller = new AbortController();
    const updateCovers = async () => {
      for (const entry of history) {
        const { id, artworkURL } = entry.track;
        if (controller.signal.aborted) return;
        if (entry.sourceId !== YOUTUBE_MUSIC_ID || entry.albumCover || triedCovers.current.has(id)
          || (tab !== 'library' && (playingSourceId !== entry.sourceId || selectedTrack?.id !== id))
          || (artworkURL && !artworkURL.startsWith('https://i.ytimg.com/'))) continue;
        try {
          const cover = await recordingAlbumCover(requestYouTubeMusic, id, controller.signal);
          if (controller.signal.aborted) return;
          triedCovers.current.add(id);
          if (cover) setRecent(items => items.map(item => item.sourceId === entry.sourceId && item.track.id === id
            ? { ...item, albumCover: cover } : item));
        } catch { if (controller.signal.aborted) return; }
      }
      for (const id of triedCovers.current) {
        if (!history.some(entry => entry.track.id === id)) triedCovers.current.delete(id);
      }
    };
    void updateCovers();
    return () => controller.abort();
  }, [visible, resolving, connections, history, tab, playingSourceId, selectedTrack?.id]);

  React.useEffect(() => {
    if (!rememberSources) { storage.remove(MUSIC_QUEUE_KEY); return; }
    const sources = new Set(connections.map(source => source.id));
    const persist = () => storage.set(MUSIC_QUEUE_KEY, musicQueueSnapshot({ version: 1, queue, index: queueIndex,
      position: queuePosition.current, shuffle, repeat }, sources));
    persist();
    window.addEventListener('pagehide', persist);
    return () => window.removeEventListener('pagehide', persist);
  }, [rememberSources, connections, queue, queueIndex, shuffle, repeat, queueCheckpoint, paused]);

  function persistLibrary(next: typeof playlists): boolean {
    if (!saveMusicLibrary(next)) {
      setSaveNotice(t`Could not write the library. Check available storage or library limits.`);
      setLibraryError(t`Could not write the library. Check available storage or library limits.`);
      return false;
    }
    setLibraryError('');
    setPlaylists(next);
    return true;
  }

  React.useEffect(() => {
    saveAudioProfile(audioProfile);
  }, [audioProfile]);

  React.useEffect(() => {
    if (!nativeAudio.current || resolving || !playbackAllowed) return;
    nativeControl('dsp', nativeDspMode(audioProfile, eqEnabled, matrixWanted));
    if (!matrixWanted) { nativeMeter.current = null; setNativeMeterAvailable(false); }
  }, [playing, resolving, playbackAllowed, audioProfile, eqEnabled, matrixWanted]);

  const browserMode = browserPlayback?.mode, browserRequest = browserPlayback?.request;
  React.useEffect(() => {
    const element = audioRef.current;
    if (!element || !streamUrl || !isHlsAudioMode(browserMode) || !currentBrowserSession(element)) return;
    const stop = mountAddonHls(streamUrl, element, () => {
      if (!currentBrowserSession(element)) return;
      element.pause();
      setResolving(false);
      setPaused(true);
      setPlayError(t`The addon HLS stream could not be played. Check its availability and desktop compatibility.`);
    });
    hlsCleanup.current = stop;
    return () => {
      if (hlsCleanup.current === stop) hlsCleanup.current = null;
      stop();
    };
  }, [streamUrl, browserMode, browserRequest]);

  React.useEffect(() => {
    const element = audioRef.current;
    const active = eqGraph.current;
    if (active && (active.element !== element || bypassBrowserGraph(browserPlayback?.mode))) {
      disposeBrowserGraph();
      setMatrixAnalyser(null);
    }
    if (!element || !streamUrl || !browserPlayback?.ready || bypassBrowserGraph(browserPlayback.mode)) return;
    const local = browserPlayback.mode === 'local';
    if (!(local && eqEnabled) && !matrixWanted && !eqGraph.current) return;
    try {
      if (!eqGraph.current) eqGraph.current = createBrowserAudioGraph(element);
      // Remote streams gain analysis only; their original sound stays unchanged.
      setBrowserEqualizer(eqGraph.current, audioProfile, local && eqEnabled);
      resumeBrowserGraph(eqGraph.current);
      setEqError('');
    } catch {
      setEqError(t`Audio analysis could not be initialized on this device.`);
      if (local) setEqEnabled(false);
      fallbackBrowserAudio(element);
    }
  }, [streamUrl, browserPlayback, eqEnabled, audioProfile, matrixWanted]);

  React.useEffect(() => {
    return () => {
      browserSession.current = null;
      stopBrowserHls();
      disposeBrowserGraph();
    };
  }, []);

  React.useEffect(() => {
    const urls = localURLs.current;
    return () => {
      for (const url of urls.values()) URL.revokeObjectURL(url);
      if (folderURL.current) URL.revokeObjectURL(folderURL.current);
      folderURL.current = null;
      playbackRequest.current++;
    };
  }, []);

  React.useLayoutEffect(() => {
    if (wasSettingsOpen.current && !settingsOpen && visible) settingsTriggerRef.current?.focus({ preventScroll: true });
    wasSettingsOpen.current = settingsOpen;
  }, [settingsOpen, visible]);

  React.useEffect(() => {
    if (!settingsOpen || !visible) return;
    settingsCloseRef.current?.focus({ preventScroll: true });
    setSourcePane('connected');
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); setSettingsOpen(false); }
    };
    document.addEventListener('keydown', dismiss);
    return () => document.removeEventListener('keydown', dismiss);
  }, [settingsOpen, visible]);

  React.useEffect(() => {
    if (!visible) setExpanded(false);
  }, [visible]);

  React.useEffect(() => {
    if (!playbackAllowed) {
      // Stop native music before entering the native video environment.
      if (nativeAudio.current || nativeMusicSourceId(playingSourceId)) {
        ++playbackRequest.current;
        stopNativeAudio();
        setResolving(false);
      }
      if (browserSession.current) browserSession.current.shouldPlay = false;
      audioRef.current?.pause();
      setPaused(true);
      setExpanded(false);
    }
  }, [playbackAllowed]);

  React.useEffect(() => {
    const controller = new AbortController();
    setStoreError('');
    setStoreLoading(true);
    loadStore(controller.signal).then(items => {
      if (!controller.signal.aborted) setStore(desktopStoreSuggestions(items));
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setStoreError((error as Error).message);
    }).finally(() => {
      if (!controller.signal.aborted) setStoreLoading(false);
    });
    return () => { controller.abort(); };
  }, [storeRevision]);
  React.useEffect(() => () => { generation.current++; searchAbort.current?.abort(); }, []);

  async function connect(event: React.FormEvent) {
    event.preventDefault();
    cancelSearch();
    const request = ++generation.current;
    setConnecting(true);
    setSearching(false);
    setResolving(false);
    setConnectError('');
    setTracks([]);
    setSearchedQuery('');
    setSearchFilter('all');
    setTopResult(undefined);
    setPlayError('');
    try {
      const url = manifestUrlFor(manifestInput);
      const addon = await loadAddon(url);
      if (request !== generation.current) return;
      const existing = connections.find((source) => source.url === url);
      const id = existing?.id ?? crypto.randomUUID();
      setConnections((previous) => existing
        ? previous.map((source) => source.id === id ? { id, url, manifest: addon, kind: 'eclipse' as const } : source)
        : [...previous, { id, url, manifest: addon, kind: 'eclipse' as const }]);
      setSelectedId(id);
      setManifestInput('');
      setSearchError('');
      setQuery('');
      setCollections([]);
      setTab(addon.catalogs?.length ? 'discover' : 'search');
      setSettingsOpen(false);
    } catch (error) {
      if (request === generation.current) setConnectError((error as Error).message);
    } finally {
      if (request === generation.current) setConnecting(false);
    }
  }

  function connectYouTubeMusic() {
    if (!supportsYouTubeMusic()) return;
    const source = youtubeMusicConnection();
    setConnections(previous => previous.some(item => item.id === source.id) ? previous : [...previous, source]);
    switchSource(source.id);
    setTab('search');
    setSettingsOpen(false);
  }

  function connectSoundCloudMusic() {
    if (!supportsSoundCloudMusic()) return;
    const source = soundcloudMusicConnection();
    setConnections(previous => previous.some(item => item.id === source.id) ? previous : [...previous, source]);
    switchSource(source.id);
    setTab('search');
    setSettingsOpen(false);
  }

  async function search(event: React.SyntheticEvent, refresh = false, filter = searchFilter) {
    event.preventDefault();
    if (!activeSource || !query.trim()) return;
    setSearchedQuery(query.trim());
    const { controller, request } = beginSearch();
    setSearching(true);
    setConnecting(false);
    setResolving(false);
    setSearchError('');
    setTracks([]);
    setCollections([]);
    setTopResult(undefined);
    try {
      const result = await providerFor(activeSource).search(query.trim(), controller.signal, partial => {
        if (request === generation.current && !controller.signal.aborted) setTracks(partial.tracks);
      }, refresh, activeSource.kind === 'youtube-music' ? filter : 'all');
      if (request === generation.current && !controller.signal.aborted) {
        setTracks(result.tracks);
        setCollections([...result.albums, ...result.artists, ...result.playlists]);
        setTopResult(result.topResult);
      }
    } catch (error) {
      if (request === generation.current && !controller.signal.aborted) setSearchError((error as Error).message);
    } finally {
      if (searchAbort.current === controller) searchAbort.current = null;
      if (request === generation.current) setSearching(false);
    }
  }

  function chooseSearchFilter(event: React.MouseEvent, filter: YouTubeSearchFilter) {
    if (filter === searchFilter) return;
    setSearchFilter(filter);
    if (query.trim()) void search(event, false, filter);
    else {
      ++generation.current; cancelSearch(); setSearching(false);
      setTracks([]); setCollections([]); setTopResult(undefined); setSearchedQuery(''); setSearchError('');
    }
  }

  async function findChartTrack(song: TrendingRecording) {
    // ListenBrainz supplies only metadata. Always let the user select the track.
    const source = activeSource;
    const term = song.artist + ' ' + song.title;
    setTab('search');
    setQuery(term);
    setSearchedQuery(term);
    setSearchFilter('all');
    setTopResult(undefined);
    setTracks([]);
    setCollections([]);
    setSearchError('');
    if (!source) return;
    const { controller, request } = beginSearch();
    setSearching(true);
    try {
      const result = await providerFor(source).search(term, controller.signal, partial => {
        if (request === generation.current && !controller.signal.aborted) setTracks(partial.tracks);
      });
      if (request === generation.current && !controller.signal.aborted) {
        setTracks(result.tracks);
        setCollections([...result.albums, ...result.artists, ...result.playlists]);
        setTopResult(result.topResult);
      }
    } catch (reason) {
      if (request === generation.current && !controller.signal.aborted)
        setSearchError(reason instanceof Error ? reason.message : t`Search failed.`);
    } finally {
      if (searchAbort.current === controller) searchAbort.current = null;
      if (request === generation.current) setSearching(false);
    }
  }

  async function play(track: EclipseTrack, at: number, source: MusicConnection, fromQueue = false, resumeAt = 0,
    fade?: { from: string; epoch: number }) {
    if (providerSession.current && source.kind === 'youtube-music') {
      if (!visible || !playbackAllowedRef.current) { stopProviderMusic(); return; }
      if (!/^[\w-]{11}$/.test(track.id)) { toast.error(t`Invalid YouTube Music track.`); return; }
      // Keep explicit selection metadata coherent, but never claim native playback.
      if (!fromQueue) setQueue(queueTracks(source.id,tracks));
      setQueueIndex(at);
      setPosition(0);
      setDuration(track.duration ?? 0);
      appBridge()?.send({ type: 'music-provider', request: providerSession.current, action: 'select', videoId: track.id });
      return;
    }
    stopProviderMusic();
    resumeOnPlay.current = null;
    const request = ++playbackRequest.current;
    if (searchAbort.current) { ++generation.current; cancelSearch(); }
    const validNative = source.kind === 'youtube-music' ? /^[\w-]{11}$/.test(track.id)
      : source.kind === 'soundcloud' && publicSoundCloudId(track.id);
    const advance = validNative && playingSourceId === source.id && appBridge()?.platform === 'windows'
      && !!appBridge()?.nativeMusicAudio && playbackAllowedRef.current;
    const adopt = fade && advance && source.id === YOUTUBE_MUSIC_ID && crossfadeAvailable
      && nativeAudio.current?.request === fade.from && resumeAt === 0;
    if (adopt && nativeAudio.current) {
      // The new load is the handoff; issuing advance here would destroy the
      // foreground before the native worker could overlap both decoders.
      clearTimeout(nativeAudio.current.timer);
      nativeAudio.current = null;
      prefetchSent.current = null;
    } else stopNativeAudio(advance);
    clearBrowserAudio();
    releaseFolderURL();
    if (!fromQueue) setQueue(queueTracks(source.id,tracks));
    setQueueIndex(at);
    setPlaying(track);
    setEqError('');
    nativeMeter.current = null;
    setNativeMeterAvailable(false);
    setPlayingSourceId(source.id);
    setSearching(false);
    setStreamUrl('');
    setPlayError('');
    setPosition(resumeAt);
    setDuration(track.duration ?? 0);
    setPaused(true);
    setQuality('');
    setResolving(true);
    try {
      if (source.kind === 'soundcloud' && !supportsSoundCloudMusic()) throw new Error(t`Native music playback is unavailable in this build.`);
      // Windows already resolves the public watch target in the native worker.
      // Avoid an unnecessary bridge worker and round trip on the hot path.
      const stream = source.kind === 'youtube-music' && appBridge()?.platform === 'windows'
        ? { url: nativeYouTubeTarget(track.id), quality: undefined, format: undefined }
        : await providerFor(source).resolve(track);
      if (request !== playbackRequest.current) return;
      if (!playbackAllowedRef.current) {
        setPlaying(null);
        setPlayingSourceId('');
        setQueue([]);
        setQueueIndex(-1);
        return;
      }
      setQuality(stream.quality ?? stream.format ?? '');
      if (nativeMusicKind(source.kind)) {
        const bridge = appBridge();
        if (!bridge?.nativeMusicAudio) throw new Error(t`Native music playback is unavailable in this build.`);
        const id = 'music-audio-' + request;
        const timer = setTimeout(() => {
          if (nativeAudio.current?.request !== id) return;
          stopNativeAudio();
          setResolving(false);
          setPaused(true);
          setPlayError(t`Native music playback timed out.`);
        // Windows bounds initial YouTube bytes at 60s and decoder opening
        // at another 20s. Let native diagnostics arrive before the UI watchdog
        // cancels the request; other platforms keep their original deadline.
        }, source.kind === 'soundcloud' ? 125_000 : bridge.platform === 'windows' ? 95_000 : 50_000);
        nativeAudio.current = { request: id, sourceId: source.id, track, recorded: false, timer,
          ...(resumeAt > 0 ? { resumeAt } : {}) };
        bridge.send({ type: 'music-audio-load', request: id, url: stream.url, volume: volumeRef.current,
          ...(adopt && fade ? { fadeFrom: fade.from, fadeEpoch: fade.epoch } : {}) });
      } else {
        const mode = 'manifest' in stream && stream.manifest === 'hls' ? 'hls' : 'cors';
        startBrowserAudio(stream.url, request, mode, resumeAt);
        setRecent((current) => mergeRecentPlays(current, makeRecentPlay(source.id, track, Date.now())));
      }
    } catch (error) {
      if (request === playbackRequest.current) {
        stopNativeAudio();
        if (adopt && fade) appBridge()?.send({ type: 'music-audio-control', request: fade.from, action: 'stop', value: 0 });
        setPlayError(error instanceof Error ? error.message : t`The browser audio engine could not play this stream.`);
      }
    } finally {
      if (request === playbackRequest.current && !nativeAudio.current && !isHlsAudioMode(browserSession.current?.mode)) setResolving(false);
    }
  }

  function playSearchTrack(track: EclipseTrack, at: number, source: MusicConnection) {
    if (source.kind === undefined || source.kind === 'eclipse') {
      // A song selection is not an implicit Play all for unrelated search results.
      setQueue(queueTracks(source.id,[track]));
      void play(track, 0, source, true);
    } else void play(track, at, source);
  }

  const playCollection: PlayCollection = (source, songs, at) => {
    if (!songs[at]) return;
    setQueue(queueTracks(source.id,songs));
    void play(songs[at], at, source, true);
  };

  const importLocalFiles = React.useCallback((files: File[]) => {
    const supported = files.filter(file =>
      /^audio\//.test(file.type) || /\.(mp3|m4a|flac|wav|ogg)$/i.test(file.name))
      .slice(0, Math.max(0, 250 - localURLs.current.size));
    const tracks = supported.map(file => {
      const id = 'local:' + crypto.randomUUID();
      localURLs.current.set(id, URL.createObjectURL(file));
      return {
        id,
        title: file.name.replace(/\.[^.]+$/, ''),
        artist: t`Local file`,
        album: t`This session`,
      } satisfies EclipseTrack;
    });
    if (tracks.length) {
      setSessionTracks(current => [...current,...tracks].slice(-250));
      setLibraryView('local');
      setLocalLibraryRequest(v=>v+1);
      setLibraryError('');
    } else {
      setLibraryError(t`No supported audio files were selected.`);
    }
  }, []);
  React.useEffect(() => {
    if (!vaultAudio) { lastVaultAudio.current = null; return; }
    if (lastVaultAudio.current === vaultAudio) return;
    lastVaultAudio.current = vaultAudio;
    importLocalFiles([vaultAudio]);
    onVaultAudioImported?.();
  }, [vaultAudio, importLocalFiles, onVaultAudioImported]);

  function releaseFolderURL() {
    if (folderURL.current) URL.revokeObjectURL(folderURL.current);
    folderURL.current = null;
  }

  function stopFolderPlayback() {
    if (playingSourceId !== LOCAL_SOURCE || !playing?.id.startsWith('folder:')) return;
    ++playbackRequest.current;
    clearBrowserAudio();
    releaseFolderURL();
    setPlaying(null);
    setPlayingSourceId('');
    setStreamUrl('');
    setQueue([]);
    setQueueIndex(-1);
    setResolving(false);
    setPlayError('');
    setExpanded(false);
  }

  async function playLocalTrack(track: EclipseTrack, at: number, fromQueue = false, resumeAt = 0) {
    const sessionUrl = localURLs.current.get(track.id);
    const file = folderFiles.get(track.id);
    const saved=savedAudio.find(entry=>entry.id===track.id);
    if (file && folder.busy) return;
    if (!sessionUrl && !file && !saved) {
      setLibraryError(t`This local file is no longer available. Reopen it from your device.`);
      return;
    }
    stopProviderMusic();
    resumeOnPlay.current = null;
    const request = ++playbackRequest.current;
    stopNativeAudio();
    clearBrowserAudio();
    releaseFolderURL();
    if (!fromQueue) {
      const list = saved ? savedAudioTracks : file ? folderTracks : sessionTracks;
      setQueue(queueTracks(LOCAL_SOURCE,list));
      setQueueIndex(Math.max(0, list.findIndex(item => item.id === track.id)));
    } else setQueueIndex(at);
    setPlaying(track);
    setPlayingSourceId(LOCAL_SOURCE);
    setStreamUrl('');
    setLibraryError('');
    setPlayError('');
    setPosition(resumeAt);
    setDuration(track.duration ?? 0);
    setPaused(true);
    setResolving(!!(file||saved));
    setQuality(t`Local`);
    try {
      if (file||saved) {
        const selected = saved ? await getVaultAudioFile(saved) : await file!.getFile();
        if (request !== playbackRequest.current) return;
        if (!playbackAllowedRef.current) {
          setPlaying(null);
          setPlayingSourceId('');
          setQueue([]);
          setQueueIndex(-1);
          return;
        }
        folderURL.current = URL.createObjectURL(selected);
        startBrowserAudio(folderURL.current, request, 'local', resumeAt);
      } else if (sessionUrl) startBrowserAudio(sessionUrl, request, 'local', resumeAt);
    } catch {
      if (request === playbackRequest.current)
        setPlayError(t`This local file is no longer available. Reopen it from your device.`);
    } finally {
      if (request === playbackRequest.current) setResolving(false);
    }
  }

  const favorites = playlists.find(list => list.id === SAVED_PLAYLIST_ID);
  const isTrackSaved = (source: MusicConnection, track: EclipseTrack) => isSavedMusicTrack(favorites, track, source.id);
  const isCollectionSaved = (source: MusicConnection, item: EclipseCatalogItem) => item.type !== 'track' &&
    playlists.some(list => sameMusicCollection(list.collection, { sourceId: source.id, id: item.id, type: item.type as 'album' | 'artist' | 'playlist' }));
  function saveTracksInLibrary(sourceId: string, tracks: EclipseTrack[]): boolean {
    const next = saveMusicTracks(playlists, SAVED_PLAYLIST_ID, t`Saved tracks`, tracks, sourceId);
    if (!next) { setSaveNotice(t`Library limit reached or invalid track metadata. No changes were made.`); return false; }
    if (!persistLibrary(next)) return false;
    setSaveNotice(t`Saved to your library.`);
    return true;
  }
  function toggleTrackInLibrary(sourceId: string, track: EclipseTrack): boolean {
    if (isSavedMusicTrack(favorites, track, sourceId)) {
      if (!persistLibrary(playlists.map(list => list.id !== SAVED_PLAYLIST_ID ? list : {
        ...list, tracks: list.tracks.filter(entry => entry.id !== track.id || entry.sourceId !== sourceId),
      }))) return false;
      setSaveNotice(t`Removed from saved tracks.`);
      return true;
    }
    return saveTracksInLibrary(sourceId, [track]);
  }
  function saveCollectionInLibrary(source: MusicConnection, item: EclipseCatalogItem, title: string, tracks: EclipseTrack[]): boolean {
    if (item.type === 'track') return false;
    const next = saveMusicCollection(playlists, { sourceId: source.id, id: item.id, type: item.type }, title, tracks);
    if (!next) { setSaveNotice(t`Collection exceeds library limits or contains invalid tracks. No changes were made.`); return false; }
    if (!persistLibrary(next)) return false;
    setSaveNotice(t`Collection saved to your library.`);
    return true;
  }
  function queueMusic(sourceId:string,items:EclipseTrack[],mode:QueueMode) {
    if(!items.length||!playbackAllowedRef.current)return;
    if(queue.length+items.length>1000){toast.error(t`The playback queue is full.`);return;}
    if(sourceId!==LOCAL_SOURCE&&!connections.some(source=>source.id===sourceId)){toast.error(t`Connect the original music source to queue this track.`);return;}
    revokeCrossfade();
    setQueue(current=>enqueueTracks(current,queueIndex,queueTracks(sourceId,items),mode));
    toast.success(mode==='next'?t`Added to play next.`:t`Added to playback queue.`);
  }
  function queueSavedTrack(track:SavedMusicTrack,mode:QueueMode) {
    if(track.sourceId&&track.sourceId!==LOCAL_SOURCE){queueMusic(track.sourceId,[track],mode);return;}
    const local=localTracks.find(item=>item.id===track.id)||(isTransferredTrack(track)?findLocalPlaylistMatch(track,localTracks):null);
    if(local){queueMusic(LOCAL_SOURCE,[local],mode);return;}
    if(isTransferredTrack(track)&&activeSource){void matchTransferredTracks([track],mode);return;}
    toast.error(t`Find a playable match for this track before adding it to the queue.`);
  }

  async function matchTransferredTracks(entries:SavedMusicTrack[],mode:QueueMode|'play'){
    const source=activeSource;
    if(!source||!playbackAllowedRef.current){setLibraryError(t`Connect a music source to match this imported playlist.`);return;}
    const {controller,request}=beginSearch();
    const playback=playbackRequest.current;
    const valid=()=>request===generation.current&&!controller.signal.aborted&&playbackAllowedRef.current&&playback===playbackRequest.current;
    setLibraryError('');
    setImportMatchProgress({done:0,total:entries.length});
    const results:EclipseTrack[]=[];
    try{
      // Never pass a Spotify identity to an unrelated playback provider.
      // Keep results in original order; no queue mutation until matching ends.
      const total=entries.length;
      const seen=new Map<string,EclipseTrack|null>();
      for(let index=0;index<total;index++){
        if(!valid())return;
        const entry=entries[index], key=JSON.stringify([entry.id,entry.title,entry.artist,entry.album,entry.isrc]);
        let match=seen.get(key);
        if(match===undefined){
          const result=await providerFor(source).search(entry.artist+' '+entry.title,controller.signal);
          if(!valid())return;
          match=findImportedTrackMatch(entry,result.tracks);
          seen.set(key,match);
        }
        if(match)results.push(match);
        setImportMatchProgress({done:index+1,total});
      }
      if(!valid())return;
      if(!results.length){setLibraryError(t`No matching playable tracks were found in the active music source.`);return;}
      const missing=total-results.length;
      if(mode==='play'){playCollection(source,results,0);}
      else{queueMusic(source.id,results,mode);}
      if(missing)toast.info(t`${missing} tracks could not be matched and were not queued.`);
    }catch{
      if(valid())setLibraryError(t`Could not match this imported playlist. No tracks were queued. Try again later.`);
    }finally{
      if(searchAbort.current===controller){searchAbort.current=null;setImportMatchProgress(null);}
      else if(request===generation.current)setImportMatchProgress(null);
    }
  }
  function playQueueAt(at:number, fade?: { from: string; epoch: number }) {
    const entry=queue[at];
    if(!entry||!playbackAllowedRef.current)return;
    const {queueSourceId,...track}=entry;
    delete track.playNext;
    const resumeAt = at === queueIndex && playing?.id === entry.id && playingSourceId === queueSourceId ? resumeOnPlay.current ?? 0 : 0;
    if(queueSourceId===LOCAL_SOURCE){
      if(!localTracks.some(item=>item.id===track.id)||(folder.busy&&folderFiles.has(track.id))){toast.error(t`This local file is no longer available. Reopen it from your device.`);return;}
      setQueue(items=>consumeQueuePriority(items,at));
      void playLocalTrack(track,at,true,resumeAt);
      return;
    }
    const source=connections.find(item=>item.id===queueSourceId);
    if(!source){toast.error(t`Connect the original music source to play this track.`);return;}
    setQueue(items=>consumeQueuePriority(items,at));
    void play(track,at,source,true,resumeAt,fade);
  }
  const collectionSaving = {
    isTrackSaved, isCollectionSaved,
    onToggleTrack: (source: MusicConnection, track: EclipseTrack) => toggleTrackInLibrary(source.id, track),
    onSaveCollection: saveCollectionInLibrary,
    onQueue: (source:MusicConnection,tracks:EclipseTrack[],mode:QueueMode)=>queueMusic(source.id,tracks,mode),
  };
  function togglePlayingFavorite() {
    if (playing && playingSourceId && playingSourceId !== LOCAL_SOURCE) toggleTrackInLibrary(playingSourceId, playing);
  }

  async function playSavedTrack(entry: SavedMusicTrack) {
    setLibraryError('');
    const localTrack = localURLs.current.has(entry.id)
      ? entry : entry.artist || !entry.sourceId ? findLocalPlaylistMatch(entry, localTracks) : null;
    if (localTrack) {
      const at = localTracks.findIndex(track => track.id === localTrack.id);
      void playLocalTrack(localTrack, Math.max(0,at), false);
      return;
    }
    const exactSource = connections.find((source) => source.id === entry.sourceId);
    if (!exactSource && entry.sourceId && (!entry.artist || entry.sourceId === SOUNDCLOUD_MUSIC_ID)) {
      setLibraryError(t`Connect the original music source to play this track.`);
      return;
    }
    const source = exactSource ?? activeSource;
    if (!source) {
      setLibraryError(t`Connect a music source to play saved tracks.`);
      return;
    }
    const selected = exactSource ? entry : null;
    if (selected) {
      setQueue(queueTracks(source.id,[selected]));
      void play(selected, 0, source, true);
      return;
    }
    const { controller, request } = beginSearch();
    setSearching(false);
    try {
      const result = await providerFor(source).search(entry.artist + ' ' + entry.title, controller.signal);
      if (request !== generation.current || controller.signal.aborted) return;
      const match = findImportedTrackMatch(entry,result.tracks);
      if (!match) {
        setLibraryError(t`No matching playable track was found in the active music source.`);
        return;
      }
      setQueue(queueTracks(source.id,[match]));
      void play(match, 0, source, true);
    } catch {
      if (request === generation.current && !controller.signal.aborted)
        setLibraryError(t`Could not search the active music source for this saved track.`);
    } finally {
      if (searchAbort.current === controller) searchAbort.current = null;
    }
  }

  function seek(seconds: number) {
    if (resumeOnPlay.current !== null && Number.isFinite(seconds)) {
      const at = Math.max(0, Math.min(seconds, duration || 86400));
      resumeOnPlay.current = at;
      setPosition(at);
      return;
    }
    if (nativeAudio.current && Number.isFinite(seconds)) {
      if (!resolving) nativeControl('seek', Math.max(0, Math.min(seconds, duration || seconds)));
      return;
    }
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(seconds)) return;
    const maximum = Number.isFinite(audio.duration) ? audio.duration : duration;
    audio.currentTime = Math.max(0, Math.min(seconds, maximum));
    setPosition(audio.currentTime);
  }

  function toggle() {
    if (!playbackAllowedRef.current || resolving) return;
    setRadioEnd(null);
    if (resumeOnPlay.current !== null && playing && queueIndex >= 0) { playQueueAt(queueIndex); return; }
    if (nativeAudio.current) {
      if (!resolving) nativeControl('pause', paused ? 0 : 1);
      return;
    }
    const source = connections.find(item => item.id === playingSourceId);
    if (playing && source && playError && isHlsAudioMode(browserSession.current?.mode)) {
      void play(playing, queueIndex, source, true, position);
      return;
    }
    if (playing && nativeMusicKind(source?.kind) && source && !resolving) {
      void play(playing, queueIndex, source, true);
      return;
    }
    const audio = audioRef.current;
    if (!audio) return;
    const session = currentBrowserSession(audio);
    if (audio.paused) {
      if (session) session.shouldPlay = true;
      setPlayError('');
      void audio.play().catch(() => {
        if (currentBrowserSession(audio)) setPlayError(t`The browser audio engine could not play this stream.`);
      });
    } else {
      if (session) session.shouldPlay = false;
      audio.pause();
    }
  }

  // Report metadata only; the playback queue and URLs remain in this mounted player.
  React.useEffect(() => {
    onResumeRows?.(musicResumeRows(recent, connections.map(source => source.id),
      playing && !resolving && !playError ? {sourceId:playingSourceId, track:playing} : undefined));
  }, [recent, connections, playing, playingSourceId, resolving, playError, onResumeRows]);

  const handledResume = React.useRef<unknown>(null);
  React.useEffect(() => {
    const target = desktopArea?.resumeTarget;
    if (!visible || !playbackAllowed || target?.kind !== 'music' || handledResume.current === target) return;
    handledResume.current = target;
    desktopArea?.consumeResume?.(target);
    // Opening the current player must never replace its queue or reset position.
    if (playing?.id === target.trackId && playingSourceId === target.sourceId && !playError) return;
    if(target.sourceId===LOCAL_SOURCE){
      const local=localTracks.find(track=>track.id===target.trackId);
      if(local){setLibraryView('local');setTab('library');void playLocalTrack(local,0);return;}
    }
    const source = connections.find(item => item.id === target.sourceId);
    const entry = recent.find(item => item.sourceId === target.sourceId && item.track.id === target.trackId);
    setTab('library');
    if (!source || !entry) {
      setLibraryError(t`Connect the original music source to play this track.`);
      return;
    }
    setLibraryError('');
    setQueue(queueTracks(source.id,[entry.track]));
    void play(entry.track, 0, source, true);
  }, [visible, playbackAllowed, desktopArea?.resumeTarget]);

  function next(auto = false) {
    const source = connections.find((item) => item.id === playingSourceId);
    if (!queue.length) return;
    if (auto && repeat === 'one' && playing) {
      if (source && nativeMusicKind(source.kind) && playing) {
        void play(playing, queueIndex, source, true);
        return;
      }
      seek(0);
      const audio = audioRef.current;
      if (audio) {
        const session = currentBrowserSession(audio);
        if (session) session.shouldPlay = true;
        void audio.play().catch(() => {
          if (currentBrowserSession(audio)) setPlayError(t`The browser audio engine could not play this stream.`);
        });
      }
      return;
    }
    const at=nextQueueIndex(queue,queueIndex,shuffle,repeat);
    if(at<0){
      if(auto){
        setPaused(true);
        if(autoMix&&source&&playing)setRadioEnd({request:playbackRequest.current,sourceId:source.id,seedId:playing.id});
      }
      return;
    }
    playQueueAt(at);
  }

  // Consume the natural-end intent after React has committed pending manual
  // queue edits. A manual addition in the same batch always wins over radio;
  // a new playback session or disabled opt-in invalidates the intent.
  React.useEffect(()=>{
    if(!radioEnd)return;
    if(!autoMix||!playingSource||!playing||resolving||!playbackAllowedRef.current||
      playbackRequest.current!==radioEnd.request||playingSource.id!==radioEnd.sourceId||playing.id!==radioEnd.seedId){
      setRadioEnd(null);return;
    }
    const manual=nextQueueIndex(queue,queueIndex,shuffle,repeat);
    if(manual>=0){setRadioEnd(null);playQueueAt(manual);return;}
    if(!suggestions||(playingSource.kind==='youtube-music'&&suggestions.kind!=='radio')||suggestions.sourceId!==playingSource.id||suggestions.seedId!==playing.id||
      shuffle||repeat!=='off'||queueIndex!==queue.length-1||queue.length>=1000){setRadioEnd(null);return;}
    if(suggestions.loading||suggestions.loadingMore)return;
    if(suggestions.error){setRadioEnd(null);return;}
    const extra=radioContinuation(queue,queueIndex,playingSource.id,playing.id,suggestions.tracks,{automatic:true,enabled:autoMix,shuffle,repeat});
    if(!extra.length && suggestions.more && !suggestions.pageError && suggestions.loadMore){
      suggestions.loadMore();return;
    }
    setRadioEnd(null);
    if(!extra.length)return;
    setQueue([...queue,...extra]);
    void play(extra[0],queue.length,playingSource,true);
  },[radioEnd,suggestions,autoMix,playingSource,playing,resolving,queue,queueIndex,shuffle,repeat]);

  function previous() {
    if (position > 3) return seek(0);
    if(queueIndex<0||!queue.length)return;
    const at = queueIndex > 0 ? queueIndex - 1 : repeat === 'all' ? queue.length - 1 : 0;
    playQueueAt(at);
  }

  function changeVolume(value: number) {
    const safe = Math.min(1, Math.max(0, value));
    setVolume(safe);
    volumeRef.current = safe;
    nativeControl('volume', safe);
    if (audioRef.current) audioRef.current.volume = safe;
  }

  function switchSource(id: string) {
    if (id !== YOUTUBE_MUSIC_ID) stopProviderMusic();
    cancelSearch();
    ++generation.current;
    setSelectedId(id);
    setSearchedQuery('');
    setSearchFilter('all');
    setTopResult(undefined);
    setTracks([]);
    setCollections([]);
    setSelectedCollection(null);
    setQuery('');
    setSearchError('');
    setSearching(false);
    setConnecting(false);
    setConnectError('');
  }

  function removeSource(id: string) {
    revokeCrossfade();
    if (id === YOUTUBE_MUSIC_ID) {
      stopProviderMusic();
      clearYouTubeMusicMetadata();
      if (appBridge()?.platform === 'windows') void requestYouTubeMusic('cache', 'disable').catch(() => {});
    }
    if(autoMixSource===id)setAutoMixSource(null);
    cancelSearch();
    setSearching(false);
    ++generation.current;
    setConnections((previous) => previous.filter((source) => source.id !== id));
    setRecent((previous) => previous.filter((entry) => entry.sourceId !== id));
    if (selectedId === id) {
      setSelectedId(connections.find((source) => source.id !== id)?.id ?? '');
      setSearchedQuery('');
      setSearchFilter('all');
      setTopResult(undefined);
      setTracks([]);
      setCollections([]);
      setSelectedCollection(null);
      setQuery('');
    }
    if (playingSourceId === id) {
      resumeOnPlay.current = null;
      ++playbackRequest.current;
      stopNativeAudio();
      clearBrowserAudio();
      setPlaying(null);
      setPlayingSourceId('');
      setStreamUrl('');
      setQueue([]);
      setQueueIndex(-1);
      setResolving(false);
      setPlayError('');
      setExpanded(false);
    } else {
      setQueue(items=>items.filter((entry,index)=>index<=queueIndex||entry.queueSourceId!==id));
    }
  }

  crossfadeReady.current = message => {
    const current = nativeAudio.current;
    const intent = prefetchSent.current;
    if (!crossfadeAvailable || !crossfadeSeconds || !current || current.request !== message.request
      || current.sourceId !== YOUTUBE_MUSIC_ID || playingSourceId !== current.sourceId
      || paused || resolving || playError || !playbackAllowedRef.current || !matchesNativeCrossfadeOffer(intent, message)
      || message.seconds !== crossfadeSeconds || !connections.some(source => source.id === current.sourceId)) return;
    const at = nativeCrossfadeIndex(queue, queueIndex, shuffle, repeat, current.sourceId, current.track.id);
    if (at < 0 || nativeYouTubeTarget(queue[at].id) !== message.url) return;
    // Consume first so a duplicate offer or the old decoder's EOF cannot
    // adopt twice. Ordinary queue bookkeeping still owns history/presence.
    prefetchSent.current = null;
    playQueueAt(at, { from: current.request, epoch: message.epoch });
  };

  nativeEvent.current = message => {
    const current = nativeAudio.current;
    if (!current || current.request !== message.request || !playbackAllowedRef.current) return;
    if (message.status === 'paused' || message.status === 'loading') revokeCrossfade();
    if (message.status !== 'loading') {
      clearTimeout(current.timer);
      current.timer = undefined;
    }
    if (message.status === 'error') {
      nativeAudio.current = null;
      nativeMeter.current = null;
      setNativeMeterAvailable(false);
      prefetchSent.current = null;
      setResolving(false);
      setPaused(true);
      setPlayError(message.error || t`Native music playback failed.`);
      return;
    }
    if (Number.isFinite(message.duration) && message.duration > 0) {
      setDuration(message.duration);
      setMediaDuration(previous => stableMediaDuration(previous, message.duration));
    }
    if (current.resumeAt !== undefined && (message.status === 'playing' || message.status === 'paused') && Number.isFinite(message.duration) && message.duration > 0) {
      const at = Math.min(current.resumeAt, message.duration);
      current.resumeAt = undefined;
      nativeControl('seek', at);
    } else if (current.resumeAt === undefined && Number.isFinite(message.position)) setPosition(Math.max(0, message.position));
    setResolving(message.status === 'loading');
    setPaused(message.status !== 'playing');
    if (message.status === 'playing' && !current.recorded) {
      current.recorded = true;
      setRecent(previous => mergeRecentPlays(previous, makeRecentPlay(current.sourceId, current.track, Date.now())));
    }
    if (message.status === 'ended') {
      nativeAudio.current = null;
      nativeMeter.current = null;
      setNativeMeterAvailable(false);
      next(true);
    }
  };

  const importMatchDone = importMatchProgress?.done ?? 0;
  const importMatchTotal = importMatchProgress?.total ?? 0;
  const filterLabels: Record<YouTubeSearchFilter, string> = {
    all:t`All`, songs:t`Songs`, videos:t`Videos`, albums:t`Albums`, artists:t`Artists`, playlists:t`Playlists`,
  };
  const showTop = activeSource?.kind === 'youtube-music' && searchFilter === 'all';
  const topTrackIndex = showTop && topResult?.type === 'track' ? tracks.findIndex(track => track.id === topResult.id) : -1;
  const topCollection = showTop && topResult && topResult.type !== 'track'
    ? collections.find(item => item.type === topResult.type && item.id === topResult.id) : undefined;
  const remainingTracks = tracks.length - (topTrackIndex >= 0 ? 1 : 0);
  const saveSearchTracks = activeSource && tracks.length > 0
    ? <button type="button" className="tsugi-read-action" disabled={tracks.every(track=>isTrackSaved(activeSource,track))}
        onClick={()=>saveTracksInLibrary(activeSource.id,tracks)}><FiPlus aria-hidden/><Trans>Save all tracks</Trans></button>
    : null;
  const renderSearchTrack = (track: EclipseTrack, at: number) => (
                <li key={track.id} className="tsugi-search-track-line" data-active={playing?.id === track.id && playingSourceId === activeSource?.id ? 'true' : 'false'}>
                  <QueueTrackContext title={track.title} onQueue={activeSource ? mode=>queueMusic(activeSource.id,[track],mode) : undefined}>
                  <button type="button" onClick={() => activeSource && playSearchTrack(track, at, activeSource)}
                    data-ui="music-track-row" className="flex min-w-0 flex-1 items-center gap-4 px-4 py-3 text-start focus-visible:outline focus-visible:outline-2 focus-visible:outline-white">
                    {track.artworkURL
                      ? <MusicArtwork source={track.artworkURL} target={160} loading="lazy" className="oto-row-art" />
                      : <span className="oto-row-art oto-row-placeholder"><BiDisc aria-hidden /></span>}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{track.title}</span>
                      <span className="block truncate text-xs text-[--muted]">
                        {track.artist}{track.album ? ' · ' + track.album : ''}
                      </span>
                    </span>
                    {typeof track.duration === 'number' && <span className="tsugi-track-duration">{Math.floor(track.duration / 60)}:{String(Math.floor(track.duration % 60)).padStart(2, '0')}</span>}
                  </button></QueueTrackContext>
                  {activeSource && <QueueTrackMenu onQueue={mode=>queueMusic(activeSource.id,[track],mode)} />}
                  {activeSource?.id === YOUTUBE_MUSIC_ID && desktopArea?.openVaultMusic && <button type="button" className="tsugi-icon-action shrink-0" onClick={() => desktopArea.openVaultMusic?.({ id: track.id, title: track.title })} aria-label={t`Send track to Vault`} title={t`Send track to Vault`}><BrushDownload aria-hidden/></button>}
                  <button type="button" className="tsugi-icon-action shrink-0 tsugi-save-track" disabled={!activeSource} onClick={() => activeSource && toggleTrackInLibrary(activeSource.id,track)}
                    aria-pressed={!!activeSource && isTrackSaved(activeSource,track)} aria-label={t`Save track to library`} title={activeSource && isTrackSaved(activeSource,track) ? t`Remove from saved tracks` : t`Save track to library`}>
                    {activeSource && isTrackSaved(activeSource,track) ? <span aria-hidden>✓</span> : <FiPlus aria-hidden />}
                  </button>
                </li>
  );
  const renderSearchCollection = (item: EclipseCatalogItem) => (
                    <button key={item.type + ':' + item.id} type="button"
                      onClick={() => openCollection(item)}
                      className="tsugi-search-collection shrink-0 text-left">
                      {item.artworkURL
                        ? <MusicArtwork source={item.artworkURL} target={384} loading="lazy"
                            className="aspect-square w-full rounded-xl object-cover" />
                        : <span className="tsugi-discovery-placeholder flex aspect-square items-center justify-center rounded-xl">
                            <BiDisc aria-hidden className="text-4xl" />
                          </span>}
                      <span className="mt-2 block truncate text-sm font-medium">{item.title}</span>
                      <span className="block truncate text-xs text-white/45">{item.artist ?? item.type}</span>
                      {activeSource && isCollectionSaved(activeSource,item) && <span className="text-xs text-[--tsugi-accent]"><Trans>Saved</Trans></span>}
                    </button>
  );

  const musicNavigation = (
    <nav className="tsugi-rail-local tsugi-music-navigation"
          aria-label={t`Music sections`}>
          <button type="button" data-rail-primary="search" aria-keyshortcuts="Control+k Meta+k" aria-label={t`Search`} title={t`Search`} aria-current={!selectedCollection && tab === 'search' ? 'page' : undefined} onClick={() => { setTab('search'); requestAnimationFrame(() => railSearchInput.current?.focus()); }}><BrushSearch /><span><Trans>Search</Trans></span><kbd aria-hidden="true"><Trans>Ctrl K</Trans></kbd></button>
          <span className="tsugi-rail-label"><Trans>Music</Trans></span>
          <button type="button" aria-current={tab === 'discover' ? 'page' : undefined}
            title={t`Discover`} onClick={() => setTab('discover')}><BrushCompass /><Trans>Discover</Trans></button>
          <button type="button" aria-current={tab === 'library' && libraryView === 'overview' ? 'page' : undefined}
            title={t`Library`} onClick={() => { setLibraryView('overview'); setTab('library'); }}><BrushMusicLibrary /><Trans>Library</Trans></button>
          <div className="oto-rail-collection-links" hidden={!!selectedCollection}>
            <button type="button" aria-current={tab === 'library' && libraryView === 'songs' ? 'page' : undefined} onClick={() => { setLibraryView('songs'); setTab('library'); }}><Trans>Songs</Trans></button>
            <button type="button" aria-current={tab === 'library' && libraryView === 'albums' ? 'page' : undefined} onClick={() => { setLibraryView('albums'); setTab('library'); }}><Trans>Albums</Trans></button>
          </div>
          <button type="button" title={t`Artists`} aria-current={selectedCollection?.type === 'artist' || (tab === 'library' && libraryView === 'artists') ? 'page' : undefined} onClick={() => { setSelectedCollection(null); setLibraryView('artists'); setTab('library'); }}><BrushMusicLibrary /><Trans>Artists</Trans></button>
           <button type="button" aria-current={tab === 'library' && libraryView === 'recent' ? 'page' : undefined}
            title={t`Recently played`} onClick={() => { setLibraryView('recent'); setTab('library'); }}><BrushHistory /><Trans>Recently played</Trans></button>
          <button type="button" aria-current={tab === 'library' && libraryView === 'local' ? 'page' : undefined}
            title={t`Local music`} onClick={() => { setLibraryView('local'); setTab('library'); }}><BrushFolder /><Trans>Local music</Trans></button>
          <span className="tsugi-rail-label"><Trans>Playlists & albums</Trans></span>
          <button type="button" aria-current={tab === 'library' && libraryView === SAVED_PLAYLIST_ID ? 'page' : undefined}
            title={t`Saved tracks`} onClick={() => { setLibraryView(SAVED_PLAYLIST_ID); setTab('library'); }}><BrushHeart /><Trans>Saved tracks</Trans></button>
          {playlists.some(list => list.id !== SAVED_PLAYLIST_ID) && <div className="oto-rail-collections">
            {playlists.filter(list => list.id !== SAVED_PLAYLIST_ID).map(list => {
              const name = list.name;
              const artwork = list.tracks.find(track => track.artworkURL)?.artworkURL;
              return <button key={list.id} type="button"
              aria-label={t`Open saved collection: ${name}`} title={list.name} aria-current={tab === 'library' && libraryView === list.id ? 'page' : undefined}
              onClick={() => { setLibraryView(list.id); setTab('library'); }}>
              {artwork ? <MusicArtwork source={artwork} target={160} loading="lazy" className="oto-rail-cover" /> : <span className="oto-rail-cover oto-row-placeholder"><BiDisc aria-hidden /></span>}
              <span className="oto-rail-collection-copy"><strong>{list.name}</strong><small>{list.collection?.type === 'album' ? <Trans>Album</Trans> : list.collection?.type === 'artist' ? <Trans>Artist</Trans> : <Trans>Playlist</Trans>}</small></span>
            </button>; })}
          </div>}
        </nav>
  );

  return (
    <>
    {reading && playing && <div className="tsugi-reading-music" data-ui="reading-music-controls">
      <div className="tsugi-reading-track"><strong className="truncate" title={playing.title}>{playing.title}</strong>{playing.artist && <small className="truncate">{playing.artist}</small>}</div>
      <button type="button" disabled={resolving} onClick={previous} aria-label={t({ id: "Previous track", message: "Previous track" })} className="tsugi-transport-button" data-transport-action="previous"><TransportGlyph action="previous" /></button>
      <button type="button" disabled={resolving} onClick={toggle} aria-label={paused ? t({ id: "Play", message: "Play" }) : t({ id: "Pause", message: "Pause" })} className="tsugi-transport-button" data-transport-action="toggle"><TransportGlyph action="toggle" paused={paused} /></button>
      <button type="button" disabled={resolving} onClick={() => next()} aria-label={t({ id: "Next track", message: "Next track" })} className="tsugi-transport-button" data-transport-action="next"><TransportGlyph action="next" /></button>
    </div>}
    <main ref={musicRoot} data-page="music" data-provider-mode={providerMode || undefined} data-music-view={tab} data-music-artwork-accent={!expanded && !!artworkAppearance.accent || undefined} style={{ display: visible ? 'block' : 'none', ...artworkAccentVariables(expanded ? null : artworkAppearance.accent) }}
      className="tsugi-music-root tsugi-oto min-h-screen px-6 pb-36 pt-14 sm:px-[3vw]">
      <TsugiRail area="music" utilities={<nav className="tsugi-rail-local" aria-label={t`Music tools`}><button ref={settingsTriggerRef} type="button" className="tsugi-music-source-trigger" title={t`Music sources`} onClick={() => setSettingsOpen(true)}><BiPlug aria-hidden /><Trans>Music sources</Trans></button></nav>}>{musicNavigation}</TsugiRail>
      {visible && playbackAllowed && !expanded && playing?.artworkURL && <div data-ui="music-workspace-backdrop" aria-hidden="true" className="oto-workspace-backdrop">
        <PlayingArtwork source={playing.artworkURL} target={544} projection readable={artworkAppearance.enabled} className="oto-workspace-art" />
      </div>}
      <div className="tsugi-music-workspace w-full" hidden={!!activeSource && !!selectedCollection}>
        <header className="oto-topbar">
          <nav aria-label={t`Music location`} className="oto-breadcrumb">
            <button type="button" onClick={() => setTab('discover')}><Trans>Your space</Trans></button>
            <BrushRight aria-hidden />
            <span>{tab === 'discover' ? t`Discover` : tab === 'search' ? t`Search` : t`Library`}</span>
          </nav>
          <button type="button" className="oto-search-shortcut" aria-label={t`Search music`} onClick={() => setTab('search')}>
            <BiSearch aria-hidden /><span><Trans>Find your next sound</Trans></span>
          </button>
        </header>
        {tab !== 'library' && <div className="tsugi-music-section-header">
          <h1 id="music-workspace-heading">{tab === 'search' ? <Trans>Search music</Trans> : <Trans>Discover</Trans>}</h1>
          <p className="oto-page-note"><span aria-hidden="true" lang="ja"><Trans>今夜の音</Trans></span><Trans>Your night, your frequency</Trans></p>
        </div>}

        {tab === 'discover' && <MusicDiscover source={activeSource} onPlay={playCollection} saving={collectionSaving} onOpenCollection={openCollection}
          onFind={(song) => { void findChartTrack(song); }}
          recent={recent}
          onPlayRecent={(entry) => {
            const source = connections.find((item) => item.id === entry.sourceId);
            if (!source) return;
            setQueue(queueTracks(source.id,[entry.track]));
            void play(entry.track, 0, source, true);
          }}
          onConfigure={() => setSettingsOpen(true)} onLibrary={() => setTab('library')} onSearch={() => setTab('search')}
          recommendations={suggestionSource&&suggestionSeed&&suggestions&&<MusicRecommendations source={suggestionSource} seed={suggestionSeed} state={suggestions} automix={automixControl} onPlay={playCollection} onQueue={queueMusic}/>}/>}

        {tab === 'library' && (
          <>
            {libraryError && <p role="alert" className="mb-6 text-sm text-amber-200">{libraryError}</p>}
            {importMatchProgress&&<div className="tsugi-collection-actions"><span role="status"><Trans>Matching imported tracks: {importMatchDone} / {importMatchTotal}</Trans></span><button type="button" className="tsugi-read-action" onClick={cancelSearch}><Trans>Cancel</Trans></button></div>}
            <MusicLibrary playlists={playlists} onChange={persistLibrary} recent={recent} localRequest={localLibraryRequest}
              view={libraryView} onViewChange={setLibraryView}
              sources={connections.map(source=>({id:source.id,name:source.manifest.name}))}
              onManageSources={()=>setSettingsOpen(true)} onDiscover={()=>setTab('discover')} onSearch={()=>setTab('search')}
              onPlaySavedCollection={(entries)=>{
                const source=connections.find(item=>item.id===entries[0]?.sourceId);
                if(source&&entries.every(entry=>entry.sourceId===source.id)){playCollection(source,entries,0);return;}
                const local=entries.flatMap(entry=>{const item=localTracks.find(track=>track.id===entry.id);return item?[item]:[];});
                if(local.length===entries.length&&local.length){setQueue(queueTracks(LOCAL_SOURCE,local));void playLocalTrack(local[0],0,true);return;}
                if(entries.length&&entries.every(isTransferredTrack)){void matchTransferredTracks(entries,'play');return;}
                setLibraryError(t`Play all requires tracks from the same connected source or local files. Filter by source first.`);
              }}
              activeTrackId={playing?.id} activeSourceId={playingSourceId} onPlayRecent={(entry) => {
                const source = connections.find(item => item.id === entry.sourceId);
                if (!source) { setLibraryError(t`Connect the original music source to play this track.`); return; }
                setQueue(queueTracks(source.id,[entry.track]));
                void play(entry.track, 0, source, true);
              }}
              onPlay={(entry) => { void playSavedTrack(entry); }}
              onQueueTrack={queueSavedTrack}
              playing={playing && playingSourceId !== LOCAL_SOURCE
                ? savedTrack(playing, playingSourceId) : null}
              localTracks={[...sessionTracks,...savedAudioTracks]}
              onRemoveVaultAudio={async id=>{if(playing?.id===id)return false;try{await removeVaultAudio(id);setLibraryError('');return true;}catch{setLibraryError(t`Could not remove the saved audio copy.`);return false;}}}
              folderTracks={folderTracks}
              folder={folder}
              onChooseFolder={() => { stopFolderPlayback(); void folder.choose(); }}
              onRescanFolder={() => { stopFolderPlayback(); void folder.rescan(); }}
              onForgetFolder={() => { stopFolderPlayback(); void folder.forget(); }}
              onImportLocal={importLocalFiles}
              onPlayLocal={(track) => { void playLocalTrack(track, 0); }}
              onPlayLocalCollection={(entries) => {
                const playable=entries.flatMap(entry=>{const track=localTracks.find(item=>item.id===entry.id);return track?[track]:[];});
                if(playable.length){setQueue(queueTracks(LOCAL_SOURCE,playable));void playLocalTrack(playable[0],0,true);}
              }} />
          </>
        )}

        {tab === 'search' && !activeAddon && <section className="tsugi-music-search tsugi-hub-empty">
          <h2><Trans>Connect a music source</Trans></h2>
          <p><Trans>Connect a source to search for artists, albums and tracks, or play your local music.</Trans></p>
          <div className="tsugi-empty-actions">
            <button type="button" className="tsugi-read-action tsugi-empty-primary" onClick={() => setSettingsOpen(true)}><Trans>Manage music sources</Trans></button>
            <button type="button" className="tsugi-read-action" onClick={() => setTab('library')}><Trans>Open library</Trans></button>
          </div>
        </section>}
        {tab === 'search' && activeAddon && (
          <section aria-labelledby="music-workspace-heading" className="tsugi-music-search mb-10 space-y-4" data-empty={!query.trim() ? 'true' : undefined}>
            <form onSubmit={event => void search(event)} className="flex flex-col gap-3 sm:flex-row">
              <input ref={railSearchInput} aria-label={t`Search music`} value={query} onChange={(e) => setQuery(e.target.value)}
                placeholder={t`Artist, album or track`}
                className="min-w-0 flex-1 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm placeholder:text-[--muted] focus-visible:outline focus-visible:outline-2" />
              <button type="submit" disabled={searching || !query.trim()}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.05] px-6 py-3 text-sm disabled:opacity-50">
                <BiSearch aria-hidden />{searching ? <Trans>Searching…</Trans> : <Trans>Search</Trans>}
              </button>
              {activeSource?.kind === 'youtube-music' && <button type="button" className="tsugi-read-action" disabled={searching || !query.trim()}
                onClick={event => void search(event, true)}><BrushRefresh aria-hidden /><Trans>Refresh results</Trans></button>}
              {searching && activeSource?.kind === 'soundcloud' && <button type="button" className="tsugi-read-action" onClick={() => {
                ++generation.current; cancelSearch(); setSearching(false);
              }}><Trans>Cancel search</Trans></button>}
            </form>
            {activeSource?.kind === 'youtube-music' && <div role="group" aria-label={t`YouTube Music search filters`} className="flex flex-wrap gap-2">
              {YOUTUBE_SEARCH_FILTERS.map(filter => <button key={filter} type="button" aria-pressed={searchFilter === filter}
                className={'tsugi-read-action' + (searchFilter === filter ? ' oto-primary' : '')}
                onClick={event => chooseSearchFilter(event, filter)}>{filterLabels[filter]}</button>)}
            </div>}
            {searchError && <p role="alert" className="text-sm text-red-300">{searchError}</p>}
            {saveNotice && <p role="status" className="text-sm text-[--tsugi-muted]">{saveNotice}</p>}
            {(topTrackIndex >= 0 || topCollection) && <section aria-label={t`Top result`} data-ui="music-top-result" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-lg font-semibold"><Trans>Top result</Trans></h3>
                {topTrackIndex >= 0 && remainingTracks === 0 && saveSearchTracks}
              </div>
              {topTrackIndex >= 0 ? <ul className="tsugi-search-track-list">{renderSearchTrack(tracks[topTrackIndex], topTrackIndex)}</ul>
                : topCollection ? renderSearchCollection(topCollection) : null}
            </section>}
            {collections.some(item => item !== topCollection) && (
              <section className="space-y-3">
                <h3 className="text-lg font-semibold">{searchFilter === 'albums' ? <Trans>Albums</Trans> : searchFilter === 'artists' ? <Trans>Artists</Trans> : searchFilter === 'playlists' ? <Trans>Playlists</Trans> : <Trans>Albums, artists and playlists</Trans>}</h3>
                <div className="tsugi-search-collections flex gap-4 overflow-x-auto pb-3">
                  {collections.filter(item => item !== topCollection).map(renderSearchCollection)}
                </div>
              </section>
            )}
            {remainingTracks > 0 && <>
              <div className="tsugi-search-results-heading"><h2>{searchFilter === 'songs' ? <Trans>Songs</Trans> : searchFilter === 'videos' ? <Trans>Videos</Trans> : <Trans>Tracks</Trans>} <span>{remainingTracks}</span></h2><span>{connectedName}</span>{eclipseSearch&&activeSource&&<button type="button" className="tsugi-read-action" disabled={searching} onClick={()=>playCollection(activeSource,tracks,0)}><Trans>Play search results</Trans></button>}{saveSearchTracks}</div>
              <ul className="tsugi-search-track-list">
                {tracks.map((track, at) => at === topTrackIndex ? null : renderSearchTrack(track, at))}
              </ul>
            </>}
            {eclipsePlaying&&suggestionSource?.id===activeSource?.id&&suggestionSource&&suggestionSeed&&suggestions&&<div className="pt-6"><MusicRecommendations source={suggestionSource} seed={suggestionSeed} state={suggestions} automix={automixControl} onPlay={playCollection} onQueue={queueMusic}/></div>}
            {!searching && tracks.length === 0 && collections.length === 0 && !searchError &&
              <div className="tsugi-music-search-help">
                <BiSearch aria-hidden />
                <h2>{searchedQuery ? <Trans>No matching results</Trans> : <Trans>Find your next listen</Trans>}</h2>
                <p>{searchedQuery ? <Trans>Try another search or category.</Trans> : <Trans>Search by artist, album or track using your connected music source.</Trans>}</p>
                <div className="tsugi-search-shortcuts">
                  <button type="button" className="tsugi-read-action" onClick={() => setTab('discover')}><Trans>Explore music</Trans></button>
                  <button type="button" className="tsugi-read-action" onClick={() => setTab('library')}><Trans>Open library</Trans></button>
                </div>
              </div>}
          </section>
        )}

      </div>

      {providerMode && <section className="oto-provider-dock" aria-label={t`Embedded YouTube Music player`}>
        <header className="oto-provider-header">
          <div className="min-w-0">
            <h2><Trans>YouTube Music</Trans></h2>
            <p role="status">{providerReady ? <Trans>Content filter enabled</Trans> : <Trans>Initializing content filter…</Trans>}</p>
          </div>
          <button type="button" className="tsugi-library-action" onClick={stopProviderMusic}><Trans>Native player</Trans></button>
        </header>
        <div ref={providerSurface} data-ui="tsugi-provider-surface" className="oto-provider-surface" aria-label={t`Provider playback surface`} />
      </section>}

      {settingsOpen && (
        <div className="tsugi-settings-backdrop tsugi-source-backdrop fixed inset-0 z-40 flex justify-end"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSettingsOpen(false);
          }}>
          <aside role="dialog" aria-modal="true" aria-label={t`Music sources`}
            className="tsugi-settings-sheet tsugi-source-sheet h-full w-full overflow-y-auto px-6 pb-14 pt-10 sm:px-9">
            <div className="mb-10 flex items-center justify-between gap-4">
              <h2 className="text-2xl font-semibold"><Trans>Music sources</Trans></h2>
              <button ref={settingsCloseRef} type="button" className="tsugi-icon-action"
                onClick={() => setSettingsOpen(false)} aria-label={t`Close`}>
                <FiX aria-hidden className="text-xl" />
              </button>
            </div>
            <div role="group" aria-label={t`Music source views`} className="tsugi-source-tabs">
              <button type="button" aria-pressed={sourcePane === 'connected'} onClick={() => setSourcePane('connected')}><Trans>Installed sources</Trans> <span>{connections.length}</span></button>
              <button type="button" aria-pressed={sourcePane === 'store'} onClick={() => setSourcePane('store')}><Trans>Addon store</Trans></button>
            </div>
            {sourcePane === 'connected' ? <>
              <section aria-label={t`Connected music sources`} className="tsugi-source-section">
                <h3><Trans>Your sources</Trans></h3>
                {connections.length === 0 && <p className="text-sm text-[--tsugi-muted]"><Trans>No sources connected yet.</Trans></p>}
                <div className="tsugi-source-connected">
                  {connections.map(source => <div key={source.id} className="tsugi-source-row" data-active={selectedId === source.id}>
                    {source.kind==='youtube-music'?<SiYoutubemusic aria-hidden/>:source.kind==='soundcloud'?<SiSoundcloud aria-hidden/>:<BiPlug aria-hidden/>}
                    <button type="button" className="min-w-0 flex-1 text-start" onClick={() => switchSource(source.id)} aria-pressed={selectedId === source.id}>
                      <strong className="block truncate">{source.manifest.name}</strong>
                      <small>{selectedId === source.id ? t`Active source` : t`Connected`}</small>
                    </button>
                    <button type="button" className="tsugi-icon-action" onClick={() => removeSource(source.id)} aria-label={t`Remove music source`}><FiX aria-hidden /></button>
                  </div>)}
                </div>
                {activeAddon && <p role="status" className="text-sm text-[--tsugi-muted]"><Trans>Connected to {connectedName}</Trans></p>}
              </section>
              {appBridge()?.musicProviderPlayback && connections.some(source => source.id === YOUTUBE_MUSIC_ID) && <section aria-labelledby="youtube-playback-heading" className="tsugi-source-section">
                <h3 id="youtube-playback-heading"><Trans>YouTube playback</Trans></h3>
                <p className="text-sm text-[--tsugi-muted]"><Trans>The embedded player uses a separate browser profile with standalone AdGuard network filtering. No separate window opens. Playback uses the provider controls; ad-free behavior is not guaranteed. Native playback remains the default.</Trans></p>
                <div className="flex flex-wrap items-center gap-3" role="group" aria-label={t`YouTube playback mode`}>
                  <button type="button" className="tsugi-library-action" aria-pressed={!providerMode} onClick={stopProviderMusic}><Trans>Native player</Trans></button>
                  <button type="button" className="tsugi-library-action" aria-pressed={providerMode} onClick={openProviderMusic}><Trans>Filtered embedded player (experimental)</Trans></button>
                </div>
                {providerMode && <p role="status" className="text-sm text-[--tsugi-muted]">{providerReady ? <Trans>Embedded player open.</Trans> : <Trans>Initializing content filter…</Trans>}</p>}
              </section>}
              {supportsYouTubeMusic() && appBridge()?.platform === 'windows' && !providerMode && <YouTubeSessionSettings
                trackId={playingSourceId === YOUTUBE_MUSIC_ID ? playing?.id : undefined}
                onChanged={() => {
                  if (playingSourceId !== YOUTUBE_MUSIC_ID) return;
                  ++playbackRequest.current;
                  stopNativeAudio();
                  setResolving(false);
                  setPaused(true);
                  setPlayError('');
                }} />}
              {supportsYouTubeMusic() && appBridge()?.platform === 'windows' && connections.some(source => source.id === YOUTUBE_MUSIC_ID) && <RecentAudioSettings />}
              <section aria-labelledby="music-source-heading" className="tsugi-source-section">
                <h3 id="music-source-heading"><Trans>Connect a music source</Trans></h3>
                <p className="text-sm text-[--tsugi-muted]"><Trans>Connect multiple Eclipse music sources. Their private URLs are kept only in memory unless you choose to remember them on this device.</Trans></p>
                {supportsYouTubeMusic() && !connections.some(source => source.id === YOUTUBE_MUSIC_ID) && <button type="button" className="tsugi-library-action" onClick={connectYouTubeMusic}><SiYoutubemusic aria-hidden /> <Trans>Connect YouTube Music</Trans></button>}
                {supportsSoundCloudMusic() && !connections.some(source => source.id === SOUNDCLOUD_MUSIC_ID) && <button type="button" className="tsugi-library-action" onClick={connectSoundCloudMusic}><SiSoundcloud aria-hidden /> <Trans>Connect SoundCloud</Trans></button>}
                <form onSubmit={connect} className="tsugi-source-form">
                  <input aria-label={t`Eclipse addon manifest URL`} type="url" required autoComplete="off" spellCheck={false}
                    value={manifestInput} onChange={e => setManifestInput(e.target.value)} placeholder="https://example.com/manifest.json" />
                  <button type="submit" disabled={connecting} className="tsugi-library-action" style={{background:'var(--tsugi-accent)',color:'var(--tsugi-on-accent)'}}>{connecting ? <Trans>Connecting…</Trans> : <Trans>Connect</Trans>}</button>
                </form>
                {connectError && <p role="alert" className="text-sm text-red-300">{connectError}</p>}
                <label className="flex items-start gap-3 text-xs text-[--tsugi-muted]">
                  <input type="checkbox" checked={rememberSources} onChange={event => setRememberSources(event.target.checked)} className="mt-0.5" />
                  <span><Trans>Remember my music sources on this device (stored locally without encryption).</Trans></span>
                </label>
                <p className="text-xs text-[--tsugi-muted]"><Trans>Also remembers the playback queue and position on this device. Playback resumes only when you choose Play.</Trans></p>
              </section>
            </> : <section aria-labelledby="music-store-heading" className="tsugi-source-section">
              <div className="flex items-center justify-between gap-4">
                <h3 id="music-store-heading"><Trans>Eclipse community addon store</Trans></h3>
                <a href="https://eclipsemusic.app/web/addon-store" target="_blank" rel="noopener noreferrer" className="text-sm text-[--tsugi-accent] underline"><Trans>Open official store</Trans></a>
              </div>
              {storeError && <div role="alert" className="tsugi-source-store-error">
                <p className="text-sm"><Trans>Could not load the addon registry: {storeError}</Trans></p>
                <button type="button" className="tsugi-library-action" onClick={() => setStoreRevision(value => value + 1)}><Trans>Retry</Trans></button>
              </div>}
              {storeLoading && <p role="status" className="text-sm text-[--tsugi-muted]"><Trans>Loading community addons…</Trans></p>}
              {!storeLoading && !storeError && store.length === 0 && <p className="text-sm text-[--tsugi-muted]"><Trans>No community addons found.</Trans></p>}
              <div className="tsugi-source-addon">
                <h4 className="font-semibold"><Trans>DebridVault library</Trans></h4>
                <p className="text-sm text-[--tsugi-muted]"><Trans>Manage your personal Real-Debrid or TorBox music library in DebridVault. This website is not itself an Eclipse addon manifest.</Trans></p>
                <a href="https://debridvault.elfhosted.com/settings" target="_blank" rel="noopener noreferrer" className="text-sm text-[--tsugi-accent] underline"><Trans>Configure DebridVault</Trans></a>
              </div>
              <div className="tsugi-source-store-grid grid gap-3">
                {store.map(addon => <article key={addon.id} className="tsugi-source-addon">
                  <div className="flex items-center gap-3">
                    {addon.icon ? <img src={addon.icon} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-10 rounded-lg object-contain" /> : <BiDisc aria-hidden className="text-3xl text-[--tsugi-muted]" />}
                    <div className="min-w-0"><h4 className="break-words font-semibold">{addon.name}</h4><p className="text-xs text-[--tsugi-muted]">{addon.author ?? t`Community`}</p></div>
                  </div>
                  <p className="text-sm text-[--tsugi-muted]">{addon.description}</p>
                  {addon.manifestUrl ? <button type="button" onClick={() => { setManifestInput(addon.manifestUrl!); setSourcePane('connected'); }} className="tsugi-library-action self-start"><Trans>Use manifest</Trans></button>
                    : addon.setupUrl ? <a href={addon.setupUrl} target="_blank" rel="noopener noreferrer" className="tsugi-library-action self-start"><Trans>Set up addon</Trans></a> : null}
                </article>)}
              </div>
            </section>}
          </aside>
        </div>
      )}

      {activeSource && selectedCollection && (
        <MusicCollection key={JSON.stringify([activeSource.id, selectedCollection.type, selectedCollection.id])}
          source={activeSource} selected={selectedCollection} playing={playing} playingSourceId={playingSourceId}
          visible={visible && !expanded && !settingsOpen} backRef={collectionBack} onClose={closeCollection} onPlay={playCollection} saving={collectionSaving} />
      )}
      <MusicPlayer onBack={activeSource && selectedCollection ? () => collectionBack.current?.() : tab !== 'discover' ? () => setTab('discover') : undefined} dockAvailable={!settingsOpen && !providerMode} artworkAccent={artworkAppearance.accent} artworkAccentEnabled={artworkAppearance.enabled} onArtworkAccentEnabled={artworkAppearance.changeEnabled} p={{
        visible: visible && playbackAllowed && !providerMode,
        playbackAllowed, playbackEpoch: playbackRequest.current,
        track: playing,
        sourceId: playingSourceId,
        sourceName: playingSourceId === LOCAL_SOURCE ? t`Local audio` :
          connections.find((item) => item.id === playingSourceId)?.manifest.name ?? '',
        queue, queueSourceName:id=>id===LOCAL_SOURCE?t`Local audio`:connections.find(source=>source.id===id)?.manifest.name??t`Disconnected source`, index: queueIndex, paused, loading: resolving, error: playError,
        position, duration, mediaDuration, volume, quality, expanded, shuffle, repeat,
        audioProfile, eqEnabled, eqAvailable: (playingSourceId === LOCAL_SOURCE && browserPlayback?.mode !== 'direct') || (nativeMusicSourceId(playingSourceId) && appBridge()?.platform === 'windows' && !!appBridge()?.nativeMusicAudio), eqError,
        analyser: eqGraph.current?.element === audioRef.current ? matrixAnalyser : null,
        visualizerUnavailable: browserFallback && !browserMeterSupported,
        nativeMeter: nativeMusicSourceId(playingSourceId) ? nativeMeter : browserFallback && browserMeterSupported ? browserMeter.meter : undefined,
        nativeMeterAvailable: nativeMusicSourceId(playingSourceId) ? nativeMeterAvailable : browserFallback && browserMeterSupported && browserMeter.available,
        onMatrixActive: setPlayerMatrixWanted,
        isFavorite: !!playing && !!playlists.find(list => list.id === SAVED_PLAYLIST_ID)
          ?.tracks.some(track => track.id === playing.id && track.sourceId === playingSourceId),
        canFavorite: playingSourceId !== LOCAL_SOURCE,
        canDownload: playingSourceId === YOUTUBE_MUSIC_ID && appBridge()?.platform === 'windows',
        onFavorite: togglePlayingFavorite,
        onAudioProfile: setAudioProfile, onEqEnabled: setEqEnabled,
        onExpanded: setExpanded, onToggle: toggle, onNext: next,
        onPrevious: previous, onSeek: seek, onVolume: changeVolume,
        crossfadeSeconds, crossfadeAvailable, onCrossfadeSeconds: changeCrossfade,
        onShuffle: value => { revokeCrossfade(); setShuffle(value); }, onRepeat: value => { revokeCrossfade(); setRepeat(value); }, automix:automixControl,
        recommendations: eclipsePlaying&&suggestionSource&&suggestionSeed&&suggestions ? <MusicRecommendations compact source={suggestionSource} seed={suggestionSeed} state={suggestions} onPlay={playCollection} onQueue={queueMusic}/> : undefined,
        onMoveQueue: (at,direction) => { if (!resolving) { revokeCrossfade(); setQueue(items => moveUpcoming(items,queueIndex,at,direction)); } },
        onRemoveQueue: at => { if (!resolving) { revokeCrossfade(); setQueue(items => removeUpcoming(items,queueIndex,at)); } },
        onClearUpcoming: () => { if (!resolving) { revokeCrossfade(); setQueue(items => clearUpcoming(items,queueIndex)); setAutoMixSource(null); } },
        onQueue: playQueueAt,
      }} />
    </main>
      {playing && streamUrl && browserPlayback && (
        <audio data-ui="tsugi-audio-engine" data-audio-mode={browserPlayback.mode} data-audio-request={browserPlayback.request}
          ref={audioRef} key={browserPlayback.request + ':' + browserPlayback.mode}
          crossOrigin={browserPlayback.mode === 'cors' ? 'anonymous' : undefined}
          autoPlay={browserPlayback.autoPlay} preload="metadata" src={isHlsAudioMode(browserPlayback.mode) ? undefined : streamUrl}
          onLoadedMetadata={(event) => {
            const audio = event.currentTarget;
            const session = currentBrowserSession(audio);
            if (!session) return;
            audio.volume = volumeRef.current;
            if (Number.isFinite(audio.duration) && audio.duration > 0) {
              setDuration(audio.duration);
              setMediaDuration(previous => stableMediaDuration(previous, audio.duration));
            }
            restoreBrowserPosition(audio, session);
          }}
          onDurationChange={(event) => {
            const audio = event.currentTarget;
            if (currentBrowserSession(audio) && Number.isFinite(audio.duration) && audio.duration > 0) {
              setDuration(audio.duration);
              setMediaDuration(previous => stableMediaDuration(previous, audio.duration));
            }
          }}
          onLoadedData={(event) => {
            const audio = event.currentTarget;
            const session = currentBrowserSession(audio);
            if (!session) return;
            restoreBrowserPosition(audio, session);
            if (isHlsAudioMode(session.mode)) setResolving(false);
            setBrowserPlayback(previous => previous?.request === session.request && previous.mode === session.mode && !previous.ready
              ? { ...previous, ready: true } : previous);
            if (!session.shouldPlay || !playbackAllowedRef.current) audio.pause();
          }}
          onTimeUpdate={(event) => {
            const session = currentBrowserSession(event.currentTarget);
            if (session && session.resumeAt === null) setPosition(event.currentTarget.currentTime);
          }}
          onPlay={(event) => {
            const audio = event.currentTarget;
            const session = currentBrowserSession(audio);
            if (!session) return;
            if (!session.shouldPlay || !playbackAllowedRef.current) { audio.pause(); return; }
            setPaused(false);
            if (eqGraph.current?.element === audio) resumeBrowserGraph(eqGraph.current);
          }}
          onPause={(event) => {
            if (currentBrowserSession(event.currentTarget)) setPaused(true);
          }}
          onEnded={(event) => {
            if (currentBrowserSession(event.currentTarget)) next(true);
          }}
          onError={(event) => {
            const audio = event.currentTarget;
            const session = currentBrowserSession(audio);
            if (!session) return;
            if (session.mode === 'cors' && fallbackBrowserAudio(audio)) return;
            if (isHlsAudioMode(session.mode)) {
              stopBrowserHls();
              setResolving(false);
              setPaused(true);
              setPlayError(t`The addon HLS stream could not be played. Check its availability and desktop compatibility.`);
              return;
            }
            setPlayError(t`The browser audio engine could not play this stream.`);
          }} />
      )}
    </>
  );
}
