import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { Button } from '@aiostreams/ui/button';
import React from 'react';
import { PageSubtitle, PlayerStats, usePlayerPage } from '@/app/player/page';
import { PlayerControls } from '@/features/player/controls';
import { MiniPlayer } from '@/features/player/mini-player';
import { PictureInPicture } from '@/features/player/picture-in-picture';
import { appBridge, ask } from '@/lib/hosts/shell/bridge';
import { appEngine } from '@/lib/hosts/shell/player';
import { useAppPip, leaveAppPip } from '@/lib/hosts/shell/pip';
import type { BaseItemDto, SourceInfo } from '@/lib/jellyfin/types';
import { usePlaybackPrefs } from '@/lib/jellyfin/user-config';
import type { DirectLink } from '@/lib/playback/direct-link';
import { leaveFullscreen, usePlayerFullscreen } from '@/lib/playback/fullscreen';
import { canMinimise, closePlayback, minimisePlayback } from '@/lib/playback/session';
import { usePlayer } from '@/lib/playback/use-player';
import { useYouTubeStream } from '@/lib/playback/stream';
import { goBackInApp, navigate, to } from '@/lib/paths';
import { settings, useSetting } from '@/lib/settings';

export function LinkPlayer({ id, link, mini }: { id: string; link: DirectLink; mini: boolean }) {
  const { prefs, isLoading } = usePlaybackPrefs();
  const resolved=useYouTubeStream(link.youtubeId,id);
  usePlayerPage(!mini);
  usePlayerFullscreen(!mini);
  if (isLoading || (link.youtubeId && resolved.isFetching && !resolved.data)) return mini ? null : <div data-page="player" role="status" className="fixed inset-0 grid place-items-center"><Trans>Opening video…</Trans></div>;
  if(link.youtubeId&&!resolved.data) return mini ? null : <div data-page="player" role="alert" className="fixed inset-0 grid place-items-center bg-black"><div className="space-y-4 text-center"><p><Trans>This YouTube video could not be opened.</Trans></p><Button intent="gray-outline" onClick={()=>void resolved.refetch()}><Trans>Try again</Trans></Button><Button intent="gray-outline" onClick={()=>{closePlayback();if(!mini)goBackInApp(to.home);}}><Trans>Back</Trans></Button></div></div>;
  const playable=link.youtubeId?{name:link.name,url:resolved.data!}:link;
  return <PlayingLink id={id} link={playable} mini={mini} prefs={prefs}/>;
}

function PlayingLink({ id, link, mini, prefs }: { id: string; link: DirectLink; mini: boolean; prefs: ReturnType<typeof usePlaybackPrefs>['prefs'] }) {
  const [ended,setEnded] = React.useState(false);
  const [timedOut,setTimedOut] = React.useState(false);
  const [subtitleStyle] = useSetting(settings.subtitle.style);
  const item = React.useMemo<BaseItemDto>(()=>({Id:id,Type:'Movie',Name:link.name}),[id,link.name]);
  const source = React.useMemo<SourceInfo>(()=>({Id:id}),[id]);
  const openNative=link.grant ? async (active:()=>boolean)=>{
    if(!active())return;
    const request=crypto.randomUUID();
    const result=await ask({type:'local-video-open',request,grant:link.grant},'local-video-opened',{matches:r=>r.request===request,timeoutMs:10000});
    if(active()&&!result.accepted)throw new Error(t`The selected local video is unavailable.`);
  }:undefined;
  const player = usePlayer([appEngine], { item,source,url:link.url??'tsugi-local-video:'+id,openNative,startMs:0,thumbnails:false,prefs,subtitleStyle,onEnded:()=>setEnded(true) });
  const pip = useAppPip();
  const failed = !!player.state.error || (timedOut && !player.state.started);
  React.useEffect(()=>{
    if(player.state.started||player.state.error)return;
    const timer=setTimeout(()=>setTimedOut(true),25_000);
    return ()=>clearTimeout(timer);
  },[player.state.started,player.state.error]);
  React.useEffect(()=>{
    if(ended||failed)leaveAppPip();
  },[ended,failed]);
  React.useEffect(()=>()=>{leaveAppPip();},[]);
  const stop = ()=>{leaveAppPip();leaveFullscreen();closePlayback();if(!mini)goBackInApp(to.home);};
  if (mini) return <MiniPlayer item={item} player={player} error={failed||ended?t`Video link unavailable`:undefined}/>;
  if(pip && !ended && !failed) return <div data-page="player" className="fixed inset-0"><PictureInPicture player={player} skipping={{segments:[],segment:undefined,fresh:false,skip:undefined,notice:null}} live={false} onClose={stop} onLeave={leaveAppPip} onDrag={()=>appBridge()?.send({type:'window-drag'})}/></div>;
  return <section data-page="player" data-ui="direct-link-player" className="fixed inset-0 text-white">
    <PageSubtitle text={player.subtitleText} lift={player.subtitleLift} style={subtitleStyle}/>
    {player.stats&&<PlayerStats rows={player.stats.rows}/>}
    {failed||ended?<div className="fixed inset-0 z-20 grid place-items-center bg-black/70 p-6"><div className="max-w-md space-y-4 text-center">
      <p role={failed?'alert':'status'}>{failed?link.grant?<Trans>The selected local video could not be played. Choose the file again.</Trans>:<Trans>This video link could not be played. Check the address and try again.</Trans>:<Trans>Playback ended.</Trans>}</p>
      <Button intent="gray-outline" onClick={stop}><Trans>Back</Trans></Button>
    </div></div>:<PlayerControls item={item} player={player} displayTitle={link.name} caption={link.grant?t`Local video`:t`Direct video link`} onBack={stop} onMinimise={canMinimise()?()=>minimisePlayback(to.home):undefined} showAtOpen/>}
  </section>;
}

export function MissingLink() {
  usePlayerPage();
  return <div data-page="player" className="fixed inset-0 grid place-items-center bg-black"><div className="space-y-4 text-center"><p role="status"><Trans>This video link is no longer open.</Trans></p><Button intent="gray-outline" onClick={()=>navigate(to.search(),{replace:true})}><Trans>Back to search</Trans></Button></div></div>;
}
