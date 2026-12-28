import { formatSpeed } from '@aiostreams/ui/core/format';
import { useEngineLink, usesStreamEngine, hasStreamEngine, probeVersion, firstReady, canPrepareTorrent, prepareTorrent, offerPreparedTorrent, type EngineStats as SourceEngineStats } from '@/lib/playback/engine-stream';
import { t } from '@lingui/core/macro';
import { aioErrorMessage, aioAuthRequired } from '@/components/aio-recovery';
import { JellyfinError } from '@/lib/jellyfin/client';
import { Trans } from '@lingui/react/macro';
import React from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import {
  BiArrowBack,
  BiChevronDown,
  BiChevronUp,
  BiCopy,
  BiLayer,
  BiRefresh,
} from 'react-icons/bi';
import { Button } from '@aiostreams/ui/button';
import { copyToClipboard } from '@aiostreams/ui/utils/clipboard';
import { cn } from '@aiostreams/ui/core/styling';
import { useSession } from '@/lib/jellyfin/session';
import { useItem } from '@/lib/jellyfin/queries';
import {
  useLaterSubtitles,
  useMaxBitrate,
  usePlaybackInfo,
  usePlaybackInfoOptions,
  useSegments,
} from '@/lib/jellyfin/playback-info';
import { useRefreshAll } from '@/lib/jellyfin/watch-state';
import {
  findVersion,
  lastVersionOf,
  confirmedVersions,
  lastVersions,
  playableSources,
} from '@/lib/playback/sources';
import { type Live, useLive } from '@/lib/live-value';
import { chosenPlayer } from '@/lib/playback/player-choice';
import {
  directUrl,
  requiredHeaders,
  useYouTubeStream,
} from '@/lib/playback/stream';
import { PlaybackReporter } from '@/lib/playback/reporter';
import { playbackDiagnosticsText, type PlaybackDiagnosticFacts } from '@/lib/playback/playback-diagnostics';
import { useServerRefract } from '@/lib/playback/server-refract';
import { AioContentAdvisory } from '@/features/player/aio-content-advisory';
import { currentHost } from '@/lib/hosts';
import { appBridge, appLog } from '@/lib/hosts/shell/bridge';
import { useFeature } from '@/lib/jellyfin/server-info';
import {
  leaveFullscreen,
  usePlayerFullscreen,
} from '@/lib/playback/fullscreen';
import { usePlayer } from '@/lib/playback/use-player';
import { nextVersion, shortOfTitle } from '@/lib/playback/failover';
import { playbackFilterMatcher } from '@/lib/version-filter-memory';
import type { EngineFactory, StatsRow } from '@/lib/playback/engine';
import { videoEngine } from '@/lib/playback/video';
import { playsWithWebGpu } from '@/lib/playback/player-choice';
import { webGpuEngine } from '@/lib/playback/webgpu';
import {
  transcodes,
  transcodeServer,
  transcodingEngine,
} from '@/lib/playback/transcoding';
import { mayConvert } from '@/lib/playback/quality';
import { serverChapters, trickplayFeed } from '@/lib/playback/trickplay';
import { useNowPlaying } from '@/lib/playback/now-playing';
import { usePlayingAnime } from '@/lib/playback/upscaling';
import {
  useShowPicks,
  useShowTrackPicks,
  withShowPick,
} from '@/lib/playback/show-tracks';
import type {
  PlayerOptions,
  PlayerController,
} from '@/lib/playback/controller';
import {
  settings,
  useSetting,
  type SubtitleStyle,
  type VideoFit,
} from '@/lib/settings';
import {
  SUBTITLE_LIFT_EASE,
  SUBTITLE_LIFT_MS,
  subtitleCss,
  subtitleHeight,
  subtitleLine,
  subtitleScale,
} from '@/lib/subtitles/style';
import {
  usePlaybackPrefs,
  type PlaybackPrefs,
} from '@/lib/jellyfin/user-config';
import { fullTitle } from '@/lib/format';
import { navigate, to, versionsPath } from '@/lib/paths';
import {
  canMinimise,
  closePlayback,
  minimisePlayback,
  playbackNow,
  playOn,
  zapTo,
  setLaunched,
  stopPlayback,
  usePlayback,
} from '@/lib/playback/session';
import { leaveAppPip, useAppPip } from '@/lib/hosts/shell/pip';
import {
  canUseDocumentPip,
  closeDocumentPip,
  onDocumentPipLeave,
  openDocumentPip,
  useDocumentPip,
} from '@/lib/playback/document-pip';
import { PictureInPicture } from '@/features/player/picture-in-picture';
import { endOf, startOf, noteChannelPlayed } from '@/features/live-tv/live-tv';
import { useZap, type Zap } from '@/features/player/live';
import { useAction } from '@/lib/input';
import { MiniPlayer, type MiniVideoPlace } from '@/features/player/mini-player';
import { noteLastPlayed } from '@/lib/last-played';
import { PlayerControls } from '@/features/player/controls';
import { countPlayedOn, useUpNextPrompt } from '@/features/player/next-episode';
import { useSegmentSkip } from '@/features/player/segments';
import {
  useVersionPicker,
  VersionPickerProvider,
} from '@/features/versions/version-picker';
import { chapterSegments, guessedSegments } from '@/lib/playback/chapters';
import type {
  BaseItemDto,
  MediaSegmentDto,
  MediaStream,
  SourceInfo,
} from '@/lib/jellyfin/types';
import { useDownloadOf, type Download } from '@/lib/downloads';
import { Cover } from '@/features/player/cover';
import { party, useParty } from '@/lib/party/party';
import {
  leavePartyPlayback,
  usePartyBinding,
  usePartyNeighbours,
} from '@/lib/party/follow';
import { usePlayForParty } from '@/lib/party/actions';
import { usePartyPlayer } from '@/lib/party/playback';
import { PartyLayer } from '@/features/party/party-layer';
import { useRemotePlayer } from '@/features/remote/remote-target';
import { indexForTrack } from '@/lib/remote/tracks';
import { useLatest } from '@/hooks/use-latest';
import { openPartySheet } from '@/features/party/sheet-state';
import { usePlaylistEdits, usePlaylistName } from '@/lib/playlists';

interface PlayerProps {
  mini: boolean;
  item: BaseItemDto;
  source: SourceInfo;
  playSessionId: string | null;
  viewingId?: string;
  exact?: boolean;
  startMs: number;
  prefs: PlaybackPrefs;
  launched?: PlayerOptions['launched'];
  local?: Download;
  /** A YouTube version's stream. */
  youTube?: string;
  engineUrl?:string;
  sourceStats?:Live<SourceEngineStats|null>;
  /** Whether the cover still hides the player, until its first frame. */
  onCovered(covered: boolean): void;
  /** The playlist it was started from. */
  playlist?: string;
  onQuality?(bitrate: number, positionMs: number): void;
  episodeEnd: { active: boolean; set(active: boolean): void };
}

/**
 * The page keeps no scrollbar, or the space reserved for one, over the video,
 * and no backdrop (see PageBackground).
 */
export function usePlayerPage(enabled = true) {
  React.useLayoutEffect(() => {
    if (!enabled) return;
    const html = document.documentElement;
    const previous = [html.style.overflowY, html.style.scrollbarGutter];
    html.style.overflowY = 'hidden';
    html.style.scrollbarGutter = 'auto';
    html.classList.add('playing');
    return () => {
      [html.style.overflowY, html.style.scrollbarGutter] = previous;
      html.classList.remove('playing');
    };
  }, [enabled]);
}

export const OBJECT_FIT: Record<VideoFit, string> = {
  fit: 'object-contain',
  crop: 'object-cover',
  stretch: 'object-fill',
};

function pageEngines(
  video: React.RefObject<HTMLVideoElement | null>
): EngineFactory[] {
  const own = videoEngine(video);
  return playsWithWebGpu() ? [webGpuEngine(video), own] : [own];
}

export function PlayerPage({
  itemId,
  sourceId,
  exact = false,
  startMs,
  playlist,
  mini,
  viewingId,
  episodeEnd,
}: {
  itemId: string;
  sourceId: string;
  exact?: boolean;
  startMs: number;
  playlist?: string;
  mini: boolean;
  viewingId?: string;
  episodeEnd: PlayerProps['episodeEnd'];
}) {
  const { client, user } = useSession();
  const download = useDownloadOf(itemId);
  // A finished download plays its own file, with or without the server.
  const local =
    !exact && download?.state === 'done' &&
    download.local &&
    download.source &&
    (!sourceId || sourceId === download.source.Id)
      ? download
      : undefined;
  const fetched = useItem(itemId);
  const item = { ...fetched, data: fetched.data ?? local?.item };
  const listed = usePlaybackInfo(itemId, { enabled: !local && !sourceId });
  const [instead, setInstead] = React.useState<string>();
  const [autoPlay] = useSetting(settings.playback.autoPlayFirst);
  const named =
    instead || sourceId || playableSources(listed.data)[0]?.Id || undefined;
  const info = usePlaybackInfo(itemId, {
    sourceId: named,
    fresh: exact,
    enabled: !local && !!named,
  });
  const playback = usePlaybackPrefs();
  const picks = useShowPicks();
  usePlayerPage(!mini);
  const host = currentHost();
  usePlayerFullscreen((!host.player || !!host.fullscreen) && !mini);

  // Pinned once found: a refreshed version list must not restart playback.
  const [playing, setPlaying] = React.useState<Omit<
    PlayerProps,
    'startMs' | 'onCovered' | 'playlist' | 'mini' | 'onQuality' | 'episodeEnd'
  > | null>(null);
  const [restart, setRestart] = React.useState<{ at: number; n: number }>();
  const changeQuality = React.useCallback((bitrate: number, at: number) => {
    settings.player.quality.write(bitrate);
    setRestart((r) => ({ at, n: (r?.n ?? 0) + 1 }));
    setPlaying(null);
  }, []);
  const [covered, setCovered] = React.useState(true);
  const verified = !exact || (info.isFetchedAfterMount && !info.isFetching);
  const sources = local ? [local.source!] : verified && !info.isError ? playableSources(info.data) : [];
  const source = named ? sources.find((s) => s.Id === named) : sources[0];
  const channel = item.data?.Type === 'TvChannel';
  const gone =
    !playing &&
    !!item.data &&
    (exact ? verified && (info.error instanceof JellyfinError && info.error.status===404 || !info.isError && !!info.data && !source) : !info.isError && !!info.data && !source);
  // A named version that is gone: its release from another addon, else the
  // first where the setting skips the list.
  let standIn: SourceInfo | undefined;
  if (!exact && gone && info.data && !instead && !channel) {
    const last = lastVersions.get(itemId);
    standIn =
      findVersion(sources, last?.id === named ? last : undefined) ??
      (autoPlay ? sources[0] : undefined);
    if (standIn) setInstead(standIn.Id!);
  }
  const missing = gone && !standIn;
  const zap = useZap(itemId, channel);
  const youTubeId = playing ? undefined : source?.aiostreams?.ytId;
  const youTube = useYouTubeStream(youTubeId);
  const nativeEngine=useEngineLink(local?undefined:playing?.source??source,JSON.stringify([client.base,user.Id,itemId,viewingId]));
  const miniNow = React.useRef(mini);
  miniNow.current = mini;
  React.useEffect(() => {
    if (!missing || !item.data) return;
    if (exact) confirmedVersions.set(client.base, user.Id, item.data);
    else if (!exact) lastVersions.set(itemId, undefined);
    // In the mini player, a title moved on to has no page to list its versions on.
    if (miniNow.current) {
      closePlayback();
      if (channel) toast.error(t`Nothing plays on this channel right now.`);
    }
    // A channel stays in the player, which zaps on from it.
    else if (!channel)
      navigate(versionsPath(item.data, playlist, false, exact ? startMs : undefined), { replace: true });
  }, [missing, item.data, itemId, playlist, channel]);
  React.useEffect(() => {
    if (playing) noteLastPlayed(playing.item, playing.source);
  }, [playing]);
  if (
    !playing &&
    item.data &&
    source &&
    (!youTubeId || youTube.data) &&
    (!nativeEngine.needed || nativeEngine.url&&!nativeEngine.error) &&
    !playback.isLoading &&
    !picks.isLoading
  ) {
    const player = chosenPlayer();
    setPlaying({
      item: item.data,
      source,
      playSessionId: info.data?.PlaySessionId ?? null,
      prefs: withShowPick(playback.prefs, picks.data, item.data),
      launched: player.kind === 'launched' ? player : undefined,
      local,
      youTube: youTube.data ?? undefined,
      engineUrl:nativeEngine.url,
      sourceStats:nativeEngine.needed?nativeEngine.stats:undefined,
    });
  }

  const loading =
    (!item.data && item.isLoading) ||
    listed.isLoading || (!playing&&listed.isError&&listed.isFetching) ||
    info.isLoading || (!playing&&info.isError&&info.isFetching) || (!playing&&fetched.isError&&fetched.isFetching) || (exact && !!named && !verified) ||
    playback.isLoading ||
    picks.isLoading ||
    youTube.isLoading ||
    (nativeEngine.needed&&!nativeEngine.url&&!nativeEngine.error) ||
    (missing && !channel);
  useFullWindowFor(mini || (!playing && !loading));
  // Unless the next title's page took over.
  React.useEffect(
    () => () => {
      const open = playbackNow();
      if (!open || open.mini) leaveAppPip();
      if (!open) closeDocumentPip();
    },
    []
  );
  // A transient error is not proof the named version has disappeared. Keep
  // the exact ID and confirmed seek on this route until retry or an explicit
  // version choice; a successful missing response still opens the picker.
  const failedQuery = local ? null : fetched.isError && !fetched.data ? fetched : info.isError ? info : listed.isError ? listed : null;
  const retryQuery=nativeEngine.error ? {label:t`Retry this version`,run:()=>{setPlaying(null);nativeEngine.retry();}} : failedQuery ? {
    label:aioAuthRequired(failedQuery.error)?t`Account settings`:t`Retry this version`,
    run:()=>{if(aioAuthRequired(failedQuery.error))navigate(to.settings('account'));else void failedQuery.refetch();},
  } : undefined;
  const chooseVersion=!!item.data&&!channel&&!aioAuthRequired(failedQuery?.error)
    ? () => navigate(versionsPath(item.data!,playlist,false,startMs),{replace:true})
    : undefined;
  const failed = nativeEngine.error ?? (failedQuery ? aioErrorMessage(failedQuery.error) : missing
    ? t`Nothing plays on this channel right now.`
    : youTubeId && !youTube.data
      ? t`This video didn't load.`
      : t`This version is no longer available.`);
  if (mini && !playing)
    return <MiniPlayer item={item.data} error={loading ? undefined : failed} />;
  return (
    <>
      {!playing&&nativeEngine.needed&&!nativeEngine.url&&item.data&&source&&!exact&&!local&&viewingId&&settings.failover.enabled.read()&&<EngineStartRecovery item={item.data} source={source} viewingId={viewingId} playlist={playlist} startMs={startMs} failed={!!nativeEngine.error}/>}
      {!mini && (
        <Cover
          item={item.data}
          hidden={!!playing && !covered}
          status={
            nativeEngine.status??(!sourceId && !playing && loading ? t`Finding a version…` : undefined)
          }
        />
      )}
      {playing ? (
        <VersionPickerProvider>
          <Player
            key={restart?.n}
            {...playing}
            viewingId={viewingId}
            exact={exact}
            startMs={restart?.at ?? startMs}
            playlist={playlist}
            onCovered={setCovered}
            mini={mini}
            onQuality={changeQuality}
            episodeEnd={episodeEnd}
          />
        </VersionPickerProvider>
      ) : loading ? null : (
        <Failure itemId={itemId} message={failed} retry={retryQuery} onVersions={chooseVersion} zap={zap} diagnostic={{
          category: failedQuery ? 'server-request-failed' : missing ? 'channel-unavailable' : youTubeId && !youTube.data ? 'online-video-unavailable' : 'version-unavailable',
          engine:'not-started',source:'not-selected',retryAvailable:!!retryQuery,
        }} />
      )}
    </>
  );
}

/** The window shrunk to the video takes its size back for what it can't show. */
function useFullWindowFor(needed: boolean) {
  React.useEffect(() => {
    if (needed) leaveAppPip();
  }, [needed]);
}

/**
 * The end of the file plays on or stops; a ref, since the player needs the
 * handler before the prompt that decides it exists. Stopping closes a player
 * in its own window, which playing on keeps.
 */
function useEnded(item: BaseItemDto, mini: boolean, close?: () => void) {
  const latestClose = React.useRef(close);
  latestClose.current = close;
  const small = React.useRef(mini);
  small.current = mini;
  const stop = React.useCallback(() => {
    latestClose.current?.();
    if (small.current) closePlayback();
    else stopPlayback(to.item(item.Id!));
  }, [item.Id]);
  const ended = React.useRef(stop);
  const onEnded = React.useCallback(() => ended.current(), []);
  const connect = (next: ReturnType<typeof useUpNextPrompt>) => {
    ended.current = () => {
      if (!next.autoplay || !next.next) return stop();
      void next.playOn().then((ok) => {
        if (!ok) stop();
      });
    };
  };
  return { stop, onEnded, connect };
}

function useSwitchVersion(
  item: BaseItemDto,
  source: SourceInfo,
  player: PlayerController,
  playlist?: string
) {
  const picker = useVersionPicker();
  return () =>
    picker.open(item, {
      startMs: player.playhead.positionMs,
      playing: source.Id ?? undefined,
      playlist,
    });
}

function useNextLiveVersion(
  item: BaseItemDto,
  source: SourceInfo,
  playlist?: string
) {
  const queryClient = useQueryClient();
  const infoOptions = usePlaybackInfoOptions();
  return async (): Promise<boolean> => {
    const info = await queryClient
      .fetchQuery(infoOptions(item.Id!))
      .catch(() => undefined);
    const versions = playableSources(info);
    const index = versions.findIndex((v) => v.Id === source.Id) + 1;
    const next = versions[index];
    if (!next) return false;
    appLog('info', `live: trying version ${index + 1} of ${versions.length}`);
    playOn({ itemId: item.Id!, sourceId: next.Id!, startMs: 0, playlist });
    return true;
  };
}

// Only keep failed versions for the currently active viewing, not a title or a profile globally.
let failedViewing: { key: string; tried: Set<string>; selection?: string; matches: (source:SourceInfo)=>boolean } | undefined;
function EngineStartRecovery({item,source,viewingId,playlist,startMs,failed}:{item:BaseItemDto;source:SourceInfo;viewingId:string;playlist?:string;startMs:number;failed:boolean}) {
  const next=useNextVersion(item,source,viewingId,playlist);
  const latest=useLatest(next);
  const inParty=!!useParty();
  React.useEffect(()=>{if(inParty||source.IsInfiniteStream||!(item.Type==='Episode'||item.Type==='Movie'))return;let active=true;const run=()=>void latest.current(startMs,()=>active&&settings.failover.enabled.read(),!failed);const timer=failed?undefined:window.setTimeout(run,8000);if(failed)run();return()=>{active=false;clearTimeout(timer);};},[item.Id,source.Id,viewingId,startMs,inParty,latest,failed]);
  return null;
}
function useNextVersion(item: BaseItemDto, source: SourceInfo, viewingId: string | undefined, playlist?: string) {
  const queryClient = useQueryClient();
  const infoOptions = usePlaybackInfoOptions();
  const {client,user,versionFilters} = useSession();
  const scope = JSON.stringify([client.base,user.Id,item.Id,viewingId]);
  const [pickedFilters] = React.useState(()=>versionFilters.selection(item.Id,'playback'));
  const [matchesPicked] = React.useState(()=>playbackFilterMatcher(pickedFilters??{filter:'',quickName:null,resolution:null}, settings.playback.quickFilters.read()));
  return async (startMs: number, active: () => boolean, preflight=false): Promise<boolean> => {
    const origin = playbackNow();
    const owns = () => active() && !!origin && playbackNow() === origin && origin.itemId === item.Id && (!origin.sourceId || origin.sourceId === source.Id) && origin.viewingId === viewingId && !origin.exact;
    if (!viewingId || !source.Id || !owns()) return false;
    const selection = pickedFilters ? JSON.stringify(pickedFilters) : undefined;
    if (failedViewing?.key !== scope) failedViewing = { key:scope, tried:new Set(), selection, matches:matchesPicked };
    else if (selection && selection!==failedViewing.selection) { failedViewing.selection=selection; failedViewing.matches=matchesPicked; }
    const tried = failedViewing.tried;
    if (!preflight) tried.add(source.Id);
    if (tried.size >= 8) return false;
    let timer: number | undefined;
    const list = await Promise.race([
      queryClient.fetchQuery(infoOptions(item.Id!)).catch(() => undefined),
      new Promise<undefined>(resolve => { timer = window.setTimeout(resolve, 10_000); }),
    ]).finally(() => clearTimeout(timer));
    if (!owns() || failedViewing?.key !== scope) return false;
    const matches = failedViewing.matches;
    const eligible=playableSources(list).filter(v=>v.Id===source.Id||matches(v));
    const after=eligible.slice(eligible.findIndex(v=>v.Id===source.Id)+1).filter(v=>v.Id&&v.Id!==source.Id&&!v.IsInfiniteStream&&!tried.has(v.Id));
    let next:SourceInfo|undefined;
    if(preflight){
      if(!eligible.some(v=>v.Id===source.Id))return false;
      // Usenet sessions can share the native news-server engine and opening a
      // different server set may stop a live transfer. Only speculate on torrents
      // and safe direct HTTP links; news-server versions stay sequential.
      const candidates=after.filter(v=>canPrepareTorrent(v)||!usesStreamEngine(v)&&!v.aiostreams?.ytId&&!requiredHeaders(v)&&/^https?:\/\//i.test(v.Path??'')).slice(0,2);
      const offers=new Map<string,NonNullable<ReturnType<typeof prepareTorrent>>>();
      let racing=true;
      const activeRace=()=>racing&&owns()&&failedViewing?.key===scope&&settings.failover.enabled.read();
      next=await firstReady(candidates,v=>{
        if(!activeRace())return Promise.resolve(false);
        if(!usesStreamEngine(v))return probeVersion(v);
        const offer=prepareTorrent(v,scope,activeRace);
        if(!offer)return Promise.resolve(false);
        offers.set(v.Id!,offer);return offer.ready;
      });
      const winner=next?.Id?offers.get(next.Id):undefined;
      const allowed=!!next?.Id&&activeRace()&&tried.size<8;
      if(allowed&&winner){if(!offerPreparedTorrent(winner))next=undefined;}
      racing=false;
      for(const offer of offers.values())if(!allowed||!next||offer!==winner)offer.close();
      if(!allowed||!next?.Id)return false;
      tried.add(source.Id);
    }else next=nextVersion(eligible,source.Id,tried);
    if(!next?.Id||!owns()||failedViewing?.key!==scope)return false;
    toast.info(t`Trying another version…`);
    playOn({ itemId:item.Id!, sourceId:next.Id, startMs, playlist });
    return true;
  };
}

/** Reports the playback the way a Jellyfin client does once it starts. */
function useReporting(
  player: PlayerController,
  {
    item,
    source,
    playSessionId,
  }: Pick<PlayerProps, 'item' | 'source' | 'playSessionId'>,
  remember = true,
  validTitle = true
) {
  const { client, user } = useSession();
  const state = React.useRef(player.state);
  state.current = player.state;
  const tracks = useLatest(() => {
    const streams = source.MediaStreams ?? [];
    return {
      audio: indexForTrack(
        streams,
        player.audioTracks,
        'audio',
        player.state.audio
      ),
      subtitle: indexForTrack(
        streams,
        player.subtitleTracks,
        'subtitle',
        player.state.subtitle
      ),
    };
  });
  const reporter = React.useRef<PlaybackReporter | null>(null);
  const refreshAll = useRefreshAll();
  const refresh = React.useRef(refreshAll);
  refresh.current = refreshAll;
  const { started: playing, paused, stream, loaded, error } = player.state;
  const started = playing && validTitle;
  const session = stream ? stream.playSessionId : playSessionId;
  const liveStreamId = stream?.liveStreamId;
  const transcoded = !!stream;
  // A server that sends the object without the feature numbers versions by position.
  const lasting = useFeature('versions') || !source.aiostreams;

  React.useEffect(() => {
    if (started && lasting) lastVersions.set(item.Id!, lastVersionOf(source));
  }, [started, lasting, item.Id, source]);
  React.useEffect(() => {
    if (remember && started && loaded && !error && lasting && !source.IsInfiniteStream && source.Id)
      confirmedVersions.set(client.base, user.Id, item, source.Id);
  }, [remember, started, loaded, error, lasting, client.base, user.Id, item, source]);
  React.useEffect(() => {
    if (started && item.Type === 'TvChannel')
      noteChannelPlayed(user.Id!, item.Id!);
  }, [started, user.Id, item.Type, item.Id]);

  const live = !!source.IsInfiniteStream;
  React.useEffect(() => {
    if (!started) return;
    const current = new PlaybackReporter(
      client,
      {
        itemId: item.Id!,
        mediaSourceId: source.Id!,
        playSessionId: session,
        userId: user.Id,
        live,
        transcode: transcoded ? { liveStreamId } : undefined,
      },
      () => ({
        ms: player.playhead.positionMs,
        paused: state.current.paused,
        durationMs: state.current.durationMs,
        ...tracks.current(),
      })
    );
    current.start();
    reporter.current = current;
    const onHide = () => void current.stop();
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      // The position it leaves is what the pages behind offer to resume; live keeps none.
      void current.stop().then(() => {
        if (!live) refresh.current();
      });
      reporter.current = null;
    };
  }, [
    started,
    client,
    user.Id,
    item.Id,
    source.Id,
    session,
    live,
    transcoded,
    liveStreamId,
  ]);

  React.useEffect(() => {
    reporter.current?.progress(paused ? 'Pause' : 'Unpause');
  }, [paused]);

  const { audio, subtitle } = player.state;
  React.useEffect(() => {
    reporter.current?.progress('AudioTrackChange');
  }, [audio]);
  React.useEffect(() => {
    reporter.current?.progress('SubtitleTrackChange');
  }, [subtitle]);
  return React.useCallback(() => reporter.current?.finish(), []);
}

function Failure({
  itemId,
  message,
  item,
  source,
  onVersions,
  retry,
  zap,
  diagnostic,
}: {
  itemId: string;
  message: string;
  item?: BaseItemDto;
  source?: SourceInfo;
  onVersions?: () => void;
  retry?: { label: string; run(): void };
  zap?: Zap;
  diagnostic: PlaybackDiagnosticFacts;
}) {
  const { client } = useSession();
  const step = zap?.step;
  const leave = () => stopPlayback(to.item(itemId));
  // A TV's Back would look for the navigation, which the player covers.
  useAction('back', leave);
  useAction('live.channelUp', () => step?.(1) ?? false, !!step);
  useAction('live.channelDown', () => step?.(-1) ?? false, !!step);
  const link =
    item && source && !currentHost().tv
      ? directUrl(client, item.Id!, source)
      : null;
  return (
    <div
      data-ui="player-error"
      className="fixed inset-0 z-20 flex items-center justify-center bg-black/90 p-6"
    >
      <div className="w-full max-w-md space-y-4 text-center">
        <p className="text-lg font-semibold [overflow-wrap:anywhere]">
          {message}
        </p>
        <div className="flex flex-col justify-center gap-2 sm:flex-row">
          <Button
            intent="gray-outline"
            className="rounded-full"
            leftIcon={<BiArrowBack className="rtl:-scale-x-100" />}
            autoFocus={!onVersions && !retry && !step}
            onClick={leave}
          >
            <Trans>Back</Trans>
          </Button>
          {retry && (
            <Button
              intent="white"
              className="rounded-full"
              leftIcon={<BiRefresh />}
              autoFocus
              onClick={retry.run}
            >
              {retry.label}
            </Button>
          )}
          {onVersions && (
            <Button
              intent={retry ? 'gray-outline' : 'white'}
              className="rounded-full"
              leftIcon={<BiLayer />}
              autoFocus={!retry}
              onClick={onVersions}
            >
              <Trans>Other versions</Trans>
            </Button>
          )}
          {step && (
            <>
              <Button
                data-name="previous-channel"
                intent="gray-outline"
                className="rounded-full"
                leftIcon={<BiChevronUp />}
                onClick={() => step(-1)}
              >
                <Trans>Previous channel</Trans>
              </Button>
              <Button
                data-name="next-channel"
                intent={retry || onVersions ? 'gray-outline' : 'white'}
                className="rounded-full"
                leftIcon={<BiChevronDown />}
                autoFocus={!retry && !onVersions}
                onClick={() => step(1)}
              >
                <Trans>Next channel</Trans>
              </Button>
            </>
          )}
          {link && (
            <Button
              intent="gray-outline"
              className="rounded-full"
              leftIcon={<BiCopy />}
              onClick={() =>
                copyToClipboard(link, {
                  onSuccess: () => toast.success(t`Stream link copied`),
                  onError: () => toast.error(t`Could not copy the link`),
                })
              }
            >
              <Trans>Copy link</Trans>
            </Button>
          )}
        </div>
        {!currentHost().tv && <div className="flex flex-col items-center gap-2">
          <Button
            intent="gray-outline"
            className="min-h-11 max-w-full rounded-full"
            data-ui="copy-playback-diagnostics"
            leftIcon={<BiCopy />}
            onClick={() => copyToClipboard(playbackDiagnosticsText({
              webVersion:__APP_VERSION__,webBuild:__APP_COMMIT__,bridge:appBridge(),facts:diagnostic,
            }),{
              onSuccess:()=>toast.success(t`Playback diagnostics copied`),
              onError:()=>toast.error(t`Could not copy playback diagnostics`),
            })}
          >
            <Trans>Copy playback diagnostics</Trans>
          </Button>
          <p className="text-xs text-white/70"><Trans>No links, titles or account details included.</Trans></p>
        </div>}
      </div>
    </div>
  );
}

function windowSize(source: SourceInfo): { width: number; height: number } {
  const video = source.MediaStreams?.find((s) => s.Type === 'Video');
  const ratio =
    video?.Width && video.Height ? video.Width / video.Height : 16 / 9;
  const area = 480 * 270;
  return {
    width: Math.round(Math.sqrt(area * ratio)),
    height: Math.round(Math.sqrt(area / ratio)),
  };
}

/** Sized from the video's height, as a cue is by default; Firefox reads a percentage against the page font. */
function cueCss(style: SubtitleStyle): string {
  const css = subtitleCss(style);
  return `video::cue {
    font-size: calc(${subtitleScale(style)} * 5vh);
    font-weight: ${css.fontWeight};
    color: ${css.color};
    background-color: ${css.backgroundColor};
    text-shadow: ${css.textShadow};
    ${css.letterSpacing ? `letter-spacing: ${css.letterSpacing};` : ''}
    ${css.fontFamily ? `font-family: ${css.fontFamily};` : ''}
  }`;
}

/** For a player that draws no subtitles, placed and sized as the page's own video draws cues. */
function SubtitleText({
  text,
  style,
  lift,
  framed,
}: {
  text: string;
  style: SubtitleStyle;
  lift: number;
  framed?: boolean;
}) {
  const { fontWeight, fontFamily, color, backgroundColor, textShadow, letterSpacing, lineHeight } =
    subtitleCss(style);
  const raise = subtitleHeight(style, lift) - subtitleHeight(style);
  const unit = framed ? 'cqh' : 'vh';
  return (
    <div
      data-ui="player-subtitle"
      className={cn(
        'pointer-events-none inset-x-0 flex justify-center px-[5%] text-center transition-transform motion-reduce:transition-none',
        // Over the engine's canvas.
        framed ? 'absolute z-[2]' : 'fixed'
      )}
      style={{
        bottom: `${100 - subtitleLine(style)}%`,
        transform: `translateY(${-raise}${unit})`,
        transitionDuration: `${SUBTITLE_LIFT_MS}ms`,
        transitionTimingFunction: SUBTITLE_LIFT_EASE,
        paddingInline: style.horizontalMargin === undefined ? undefined : `${style.horizontalMargin / 12.8}%`,
      }}
    >
      {/* Each line takes its own direction, as native cues do. */}
      <span
        className="whitespace-pre-line px-2 [unicode-bidi:plaintext]"
        style={{
          fontSize: `calc(${subtitleScale(style)} * 5${unit})`,
          fontWeight,
          fontFamily,
          color,
          backgroundColor,
          textShadow,
          letterSpacing,
          lineHeight,
        }}
      >
        {text}
      </span>
    </div>
  );
}

/** What another device queues goes into the playlist this plays from: after this title, or at the end. */
function useQueue(item: BaseItemDto, playlist?: string) {
  const edits = usePlaylistEdits();
  const name = usePlaylistName(playlist) ?? '';
  if (!playlist) return undefined;
  return (itemIds: string[], soon: boolean) =>
    void edits.add(playlist, itemIds, soon ? item.Id! : undefined).then(
      (added) => added && toast.success(t`Added to ${name}`),
      () => toast.error(t`Could not add to ${name}`)
    );
}

function useKeepAwake(player: PlayerController, own: boolean) {
  const awake = own && player.state.started && !player.state.paused;
  React.useEffect(() => {
    const { keepAwake } = currentHost();
    if (!awake || !keepAwake) return;
    keepAwake(true);
    return () => keepAwake(false);
  }, [awake]);
}

/**
 * The server's segments and the ones the file's chapters name: where both have
 * a kind, the chapters' when preferred, else the server's. Guesses from
 * chapter lengths fill the kinds neither has.
 */
function useShownSegments(
  item: BaseItemDto,
  segments: MediaSegmentDto[] | null | undefined,
  player: PlayerController
) {
  const { chapters } = player;
  const { durationMs } = player.state;
  const [preferChapters] = useSetting(settings.playback.chapterSkips);
  const episode = item.Type === 'Episode';
  return React.useMemo(() => {
    const named = chapterSegments(chapters ?? [], durationMs);
    const server = segments ?? [];
    const guessed = episode ? guessedSegments(chapters ?? [], durationMs) : [];
    const kinds = new Set<string>();
    return (
      preferChapters ? [named, server, guessed] : [server, named, guessed]
    ).flatMap((source) => {
      const added = source.filter((s) => !kinds.has(String(s.Type)));
      added.forEach((s) => kinds.add(String(s.Type)));
      return added;
    });
  }, [segments, chapters, durationMs, preferChapters, episode]);
}

/**
 * The host's player beneath the page, which stays transparent from the first
 * paint, or the page's own video. The page's cover hides the wait for the
 * first frame; a player in its own window keeps it behind the controls that
 * drive it.
 */
function Player({
  item,
  source,
  playSessionId,
  viewingId,
  exact,
  startMs,
  prefs,
  launched,
  local,
  youTube,
  engineUrl,
  sourceStats,
  onCovered,
  playlist,
  mini,
  onQuality,
  episodeEnd,
}: PlayerProps) {
  const { client, user } = useSession();
  const video = React.useRef<HTMLVideoElement>(null);
  const [hostPlayer] = React.useState(() => currentHost().player);
  const maxBitrate = useMaxBitrate();
  // A version the server converts plays its conversion; one the page's
  // engines can't read goes to it last.
  const [engines] = React.useState((): EngineFactory[] => {
    const page = () => videoEngine(video);
    if (local?.local || youTube)
      return hostPlayer ? [hostPlayer] : pageEngines(video);
    const server = transcodeServer(client, user.Id!, item.Id!, maxBitrate);
    if (transcodes(source))
      return [transcodingEngine(hostPlayer ?? page(), server)];
    if (hostPlayer) return [hostPlayer];
    return [
      ...pageEngines(video),
      ...(source.SupportsTranscoding
        ? [transcodingEngine(page(), server)]
        : []),
    ];
  });
  usePlayingAnime(item);
  const close = React.useRef<() => void>(undefined);
  const refractComplete = React.useRef<() => void>(undefined);
  const ended = useEnded(item, mini, () => close.current?.());
  const { connect } = ended;
  const playlistItemId = usePartyBinding(item.Id!);
  // What the party plays opens paused, until the party starts it.
  const [startPaused] = React.useState(() => !!playlistItemId);
  const inParty = !!useParty();
  React.useEffect(() => { if (inParty) episodeEnd.set(false); }, [inParty, episodeEnd.set]);
  const playForParty = usePlayForParty();
  const queued = usePartyNeighbours(playlistItemId);
  const stopEnded = ended.stop;
  const stop = React.useCallback(() => {
    if (playlistItemId) leavePartyPlayback();
    stopEnded();
  }, [playlistItemId, stopEnded]);
  const minimise =
    canMinimise() && !launched
      ? () => minimisePlayback(to.item(item.Id!))
      : undefined;
  React.useEffect(() => {
    setLaunched(!!launched);
    return () => setLaunched(false);
  }, [launched]);
  const docked = !!usePlayback()?.docked;
  // A party's player stops, whatever the setting; a preview's goes back to it.
  const back = () => {
    if (docked && !playlistItemId && !launched) minimisePlayback(to.live());
    else if (
      minimise &&
      !playlistItemId &&
      settings.player.back.read() === 'minimise'
    )
      minimise();
    else stop();
  };
  const onEnded = React.useCallback(() => {
    refractComplete.current?.();
    if (!playlistItemId) {
      const now = Date.now();
      if (!inParty && !episodeEnd.active && item.Type === 'Program' && item.ChannelId &&
          !source.IsInfiniteStream && startOf(item) <= now && now < endOf(item))
        return zapTo({ itemId: item.ChannelId, sourceId: lastVersions.get(item.ChannelId)?.id ?? '', startMs: 0 });
      return ended.onEnded();
    }
    const state = party.state();
    const more = !!state && state.queue.length > state.playingIndex + 1;
    party.request(
      more ? { type: 'NextItem', playlistItemId } : { type: 'Stop' }
    );
  }, [playlistItemId, ended, inParty, episodeEnd.active, item, source.IsInfiniteStream]);
  const nextLiveVersion = useNextLiveVersion(item, source, playlist);
  const nextVersion = useNextVersion(item, source, viewingId, playlist);
  const runtimeMs = !local && !youTube && !launched && !source.IsInfiniteStream && (item.Type === 'Movie' || item.Type === 'Episode') ? (item.RunTimeTicks ?? 0) / 10_000 : 0;
  const canFailover = (item.Type === 'Movie' || item.Type === 'Episode') && !exact && !local && !launched && !inParty && !source.IsInfiniteStream && !!viewingId;
  const zap = useZap(item.Id!, item.Type === 'TvChannel');
  const [subtitleStyle] = useSetting(settings.subtitle.style);
  const [fit] = useSetting(settings.video.fit);
  const localSubtitle = React.useCallback(
    (stream: MediaStream) => {
      const at = local?.subtitleStreams?.indexOf(stream.Index!) ?? -1;
      return at >= 0 ? (local?.local?.subtitles[at] ?? null) : null;
    },
    [local]
  );
  const [quality] = useSetting(settings.player.quality);
  const convertible =
    !!onQuality &&
    !!source.SupportsTranscoding &&
    mayConvert(user) &&
    !local?.local &&
    !youTube &&
    !launched;
  // A download plays offline, and a YouTube video has none of these.
  const fromServer = React.useMemo(() => {
    if (local?.local || youTube) return {};
    const chapters = serverChapters(item);
    return {
      chapters: chapters.length ? chapters : undefined,
      pictures: trickplayFeed(client, item, source),
    };
  }, [local, youTube, client, item, source]);
  const laterSubtitles = useLaterSubtitles(item.Id!, source, !local?.local);
  const own = usePlayer(engines, {
    client,
    item,
    url: local?.local
      ? local.local.video
      : (engineUrl??youTube ?? directUrl(client, item.Id!, source)),
    headers: local?.local||engineUrl ? undefined : requiredHeaders(source),
    subtitleUrl: local ? localSubtitle : undefined,
    laterSubtitles,
    source,
    startMs,
    onEnded,
    runtimeMs,
    onFailover: canFailover ? nextVersion : undefined,
    onPreflight:canFailover&&hasStreamEngine()&&!youTube&&(!requiredHeaders(source)||!!engineUrl)?(at,active)=>nextVersion(at,active,true):undefined,
    onClosed: stop,
    onAdvance: (next) => {
      if (episodeEnd.active&&!inParty) { stop(); return; }
      countPlayedOn();
      playOn({
        itemId: next.itemId,
        sourceId: next.source.Id!,
        startMs: next.startMs,
        playlist: next.playlist,
      });
    },
    // A party plays one version for everyone.
    onLiveFailed: playlistItemId ? undefined : nextLiveVersion,
    prefs,
    subtitleStyle,
    launched,
    startPaused,
    chapters: fromServer.chapters,
    pictures: fromServer.pictures,
  });
  const player = usePartyPlayer(own, playlistItemId);
  const short = player.state.loaded && shortOfTitle(player.state.durationMs, runtimeMs);
  close.current = player.close;
  const segments = useShownSegments(
    item,
    useSegments(item.Id!).data?.Items,
    player
  );
  const group = React.useMemo(
    () =>
      playlistItemId
        ? {
            queued,
            step: (direction: 'next' | 'previous') =>
              party.request({
                type: direction === 'next' ? 'NextItem' : 'PreviousItem',
                playlistItemId,
              }),
            play: (target: BaseItemDto, playlist?: string) =>
              void playForParty(target, null, 0, playlist),
          }
        : undefined,
    [playlistItemId, playForParty, queued]
  );
  const completeAutoAdvance = React.useCallback(() => refractComplete.current?.(), []);
  const finish = useReporting(player, { item, source, playSessionId }, !local && !launched, !runtimeMs || player.state.loaded && !short);
  const next = useUpNextPrompt({
    item,
    source,
    player,
    segments,
    onBack: stop,
    onAutoAdvance: completeAutoAdvance,
    finish: !launched && !short && !source.IsInfiniteStream && (item.Type === 'Movie' || item.Type === 'Episode') ? finish : undefined,
    stopAfter: short || episodeEnd.active && !inParty,
    group,
    playlist,
  });
  connect(next);
  const switchVersion = useSwitchVersion(item, source, player, next.playlist);
  const together = () =>
    openPartySheet(
      inParty
        ? {}
        : {
            play: {
              title: fullTitle(item),
              run: () => {
                own.setPaused(true);
                return playForParty(
                  item,
                  source,
                  own.playhead.positionMs,
                  next.playlist
                );
              },
            },
          }
    );
  const queue = useQueue(item, next.playlist);
  const rememberedControls = useShowTrackPicks(player, item, source);
  const [sourceStatsShown,setSourceStatsShown]=React.useState(false);
  const stats=rememberedControls.stats;
  const controls=sourceStats&&stats?{...rememberedControls,stats:{...stats,
    pages:[...stats.pages,{id:'stream-engine',label:t`Stream engine`}],
    page:sourceStatsShown?'stream-engine':stats.page,
    show:(page:string|null)=>{setSourceStatsShown(page==='stream-engine');stats.show(page==='stream-engine'?null:page);},
  }}:rememberedControls;
  // Here rather than in a view, so it skips in picture-in-picture too.
  const skipping = useSegmentSkip({
    items: segments,
    player: controls,
    offeringNext: !!next.element,
  });
  const refract=useServerRefract(player,item,viewingId,!source.IsInfiniteStream&&!launched&&!short);
  refractComplete.current=refract.complete;
  const act = useNowPlaying(item, player, {
    onStop: stop,
    onNext: next.next ? next.playNext : undefined,
    onPrevious: next.previous ? next.playPrevious : undefined,
  });
  useRemotePlayer(controls, item, source, act, queue);
  useKeepAwake(player, !hostPlayer);
  const launchedName = launched?.name ?? '';
  const failure = player.state.error ?? '';
  const pip = useAppPip();
  const needsPage = !!failure || next.asking || !!launched;
  useFullWindowFor(needsPage);
  const covered = !pip && (!player.state.started || !!launched);
  React.useLayoutEffect(() => onCovered(covered), [covered, onCovered]);
  const [place, setPlace] = React.useState<MiniVideoPlace | null>(null);
  React.useEffect(() => {
    if (mini) leaveFullscreen();
  }, [mini]);

  const [pipWindow] = useSetting(settings.player.pictureInPicture);
  const windowed = !hostPlayer && canUseDocumentPip() && pipWindow === 'player';
  const pageWindow = useDocumentPip();
  const inWindow = windowed ? pageWindow : null;
  React.useEffect(() => {
    if (needsPage || !windowed) closeDocumentPip();
  }, [needsPage, windowed]);
  const [frameHost] = React.useState(() => {
    const host = document.createElement('div');
    host.className = 'contents';
    return host;
  });
  const slot = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    (inWindow?.document.body ?? slot.current)?.prepend(frameHost);
  }, [inWindow, frameHost]);
  React.useEffect(() => {
    const leave = onDocumentPipLeave(() => slot.current?.append(frameHost));
    return () => {
      leave();
      frameHost.remove();
    };
  }, [frameHost]);
  const followWindow = useLatest(own.setPictureInPicture);
  React.useEffect(() => {
    followWindow.current?.(!!inWindow);
  }, [inWindow, followWindow]);
  const shownControls: PlayerController = windowed
    ? {
        ...controls,
        togglePictureInPicture: () =>
          inWindow
            ? closeDocumentPip()
            : void openDocumentPip(windowSize(source)),
        // The window's controls lift the subtitles instead.
        liftSubtitles: inWindow ? undefined : controls.liftSubtitles,
      }
    : controls;
  const elsewhere = !!inWindow || !!player.state.pictureInPicture;
  // The actual server rating is the fallback; read-only configured TMDB
  // enrichment is optional and cannot block playback.
  const advisory = (item.Type === 'Movie' || item.Type === 'Episode') && !source.IsInfiniteStream && !launched
    ? <AioContentAdvisory key={JSON.stringify([client.base,user.Id,item.Id])} item={item}
        started={player.state.started && player.state.loaded && !player.state.error}
        hidden={!!failure || !!pip || !!mini || elsewhere || !!next.asking || player.state.paused} />
    : null;

  if (pip)
    return (
      <div data-page="player" className="fixed inset-0">
        {advisory}
        {/* Android draws its own controls over the small window. */}
        {currentHost().name === 'desktop' && (
          <PictureInPicture
            player={controls}
            skipping={skipping}
            live={!!source.IsInfiniteStream}
            onClose={stop}
            onLeave={leaveAppPip}
            onDrag={() => appBridge()?.send({ type: 'window-drag' })}
          />
        )}
      </div>
    );
  // The same element either way, as a new video would start the file again.
  return (
    <div data-page="player" className={mini ? 'contents' : 'fixed inset-0'}>
      {advisory}
      {!hostPlayer && (
        <>
          <div ref={slot} className="contents" />
          {createPortal(
            <>
              <style>{cueCss(subtitleStyle)}</style>
              {/* The engine's canvas and the subtitle layers sit here with the video, and move with it. */}
              <div
                data-ui="video-frame"
                className={cn(
                  '[container-type:size]',
                  // Over the mini player's card, which comes after it.
                  mini && !inWindow
                    ? 'pointer-events-none fixed left-0 top-0 z-[41] h-full w-full overflow-hidden'
                    : 'absolute inset-0 isolate',
                  player.state.pictureInPicture && 'invisible'
                )}
                style={mini && place && !inWindow ? place : undefined}
              >
                <video
                  ref={video}
                  data-ui="video"
                  className={cn(
                    'h-full w-full bg-black transition-opacity duration-700 ease-out',
                    mini || inWindow ? 'object-contain' : OBJECT_FIT[fit],
                    !player.state.started && 'opacity-0'
                  )}
                  autoPlay
                  playsInline
                />
                <PageSubtitle
                  framed
                  text={player.subtitleText}
                  style={subtitleStyle}
                  lift={mini ? undefined : player.subtitleLift}
                />
              </div>
            </>,
            frameHost
          )}
        </>
      )}
      {inWindow &&
        createPortal(
          <PictureInPicture
            player={controls}
            skipping={skipping}
            live={!!source.IsInfiniteStream}
            onClose={stop}
            onLeave={closeDocumentPip}
          />,
          inWindow.document.body
        )}
      {mini && (
        <MiniPlayer
          item={item}
          player={player}
          error={player.state.error ? failure : undefined}
          onVideoPlace={hostPlayer ? undefined : setPlace}
        />
      )}
      {!mini && (
        <>
          {hostPlayer && (
            <PageSubtitle
              text={player.subtitleText}
              style={subtitleStyle}
              lift={player.subtitleLift}
            />
          )}
          {sourceStatsShown&&sourceStats?<SourceStreamStats stats={sourceStats}/>:player.stats && <PlayerStats rows={player.stats.rows} />}
          {launched && (
            <p
              data-ui="player-external"
              className="pointer-events-none fixed inset-x-0 top-1/4 text-center text-lg font-medium text-white/80"
            >
              <Trans>Playing in {launchedName}</Trans>
            </p>
          )}
          {elsewhere && (
            <p
              data-ui="player-elsewhere"
              className="pointer-events-none fixed inset-x-0 top-1/4 text-center text-lg font-medium text-white/80"
            >
              <Trans>Playing in picture-in-picture</Trans>
            </p>
          )}
          {player.state.error ? (
            <Failure
              itemId={item.Id!}
              item={item}
              source={source}
              message={t`Playback failed: ${failure}`}
              onVersions={switchVersion}
              retry={player.retry}
              zap={zap}
              diagnostic={{
                category: player.state.started ? 'during-playback' : player.state.loaded ? 'before-first-frame' : 'before-load',
                engine: launched ? 'external-mpv' : hostPlayer ? currentHost().name==='desktop' ? 'mpv' : 'native' : 'browser',
                source: source.IsInfiniteStream ? 'live' : local?.local ? 'local-file' : youTube ? 'online-video' : 'server',
                loaded: player.state.loaded,firstFrame:player.state.started,waiting:player.state.waiting,
                retryAvailable:!!player.retry,converting:!!player.state.stream,
                directPlaySupported:source.SupportsDirectPlay??undefined,conversionSupported:source.SupportsTranscoding??undefined,
              }}
            />
          ) : (
            <>
              {!next.asking && (
                <PlayerControls
                  item={item}
                  player={shownControls}
                  refractReceipt={refract.receipt}
                  skipping={skipping}
                  onBack={back}
                  onMinimise={minimise}
                  offeringNext={!!next.element}
                  episodeEnd={item.Type === 'Episode' && !source.IsInfiniteStream ? episodeEnd : undefined}
                  onVersions={switchVersion}
                  onPrevious={next.previous ? next.playPrevious : undefined}
                  onNext={next.next ? next.playNext : undefined}
                  onEpisode={next.playEpisode}
                  loadingEpisode={next.loading}
                  steps={next.listed ? 'playlist' : undefined}
                  playlist={
                    next.playlist
                      ? { id: next.playlist, onPlay: next.playEntry }
                      : undefined
                  }
                  onParty={together}
                  quality={
                    convertible
                      ? {
                          value: quality,
                          select: (bitrate) =>
                            onQuality(bitrate, player.playhead.positionMs),
                        }
                      : undefined
                  }
                  live={!!source.IsInfiniteStream}
                />
              )}
              {inParty && <PartyLayer />}
              {next.element}
            </>
          )}
        </>
      )}
    </div>
  );
}

export function PageSubtitle({
  text,
  lift,
  ...props
}: { text: Live<string | undefined>; lift?: Live<number> } & Omit<
  React.ComponentProps<typeof SubtitleText>,
  'text' | 'lift'
>) {
  const line = useLive(text);
  const shownLift = useLive(lift) ?? 0;
  return line ? <SubtitleText text={line} lift={shownLift} {...props} /> : null;
}

export function PlayerStats({ rows }: { rows: Live<StatsRow[] | undefined> }) {
  const shown = useLive(rows);
  if (!shown?.length) return null;
  return (
    <dl
      data-ui="player-stats"
      className="pointer-events-none fixed start-[calc(1rem+env(safe-area-inset-left))] top-[calc(4.5rem+env(safe-area-inset-top))] grid max-w-[calc(100vw-2rem)] grid-cols-[auto_1fr] gap-x-3 rounded-lg bg-black/60 px-3 py-2 font-mono text-xs leading-relaxed text-white/90"
    >
      {shown.map(({ label, value }, i) => (
        <React.Fragment key={i}>
          <dt className="text-white/60">{label}</dt>
          <dd>{value}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

function SourceStreamStats({stats}:{stats:Live<SourceEngineStats|null>}) {
  const state=useLive(stats);
  if(!state)return null;
  const speed=(v:number)=>Number.isFinite(v)?formatSpeed(v):'—';
  return <dl data-ui="stream-engine-stats" className="pointer-events-none fixed start-[calc(1rem+env(safe-area-inset-left))] top-[calc(4.5rem+env(safe-area-inset-top))] grid grid-cols-[auto_1fr] gap-x-3 rounded-lg bg-black/70 px-3 py-2 font-mono text-xs leading-relaxed text-white/90">
    <dt><Trans>Engine</Trans></dt><dd>{state.kind}</dd><dt><Trans>Download rate</Trans></dt><dd>{speed(state.rate.down)}</dd><dt><Trans>Upload rate</Trans></dt><dd>{speed(state.rate.up)}</dd><dt><Trans>Connected sources</Trans></dt><dd>{state.sources.connected}</dd><dt><Trans>Buffered</Trans></dt><dd>{state.buffered.seconds==null?'—':`${Math.round(state.buffered.seconds)} s`}</dd>
  </dl>;
}
