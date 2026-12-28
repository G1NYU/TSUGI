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
import { hasStreamEngine, syncEngineSettings } from '@/lib/playback/engine-stream';
import type { DirectTorrent } from '@/lib/playback/direct-link';

export function LinkPlayer({ id, link, mini }: { id: string; link: DirectLink; mini: boolean }) {
  const { prefs, isLoading } = usePlaybackPrefs();
  const resolved=useYouTubeStream(link.youtubeId,id);
  usePlayerPage(!mini);
  usePlayerFullscreen(!mini);
  if (isLoading || (link.youtubeId && resolved.isFetching && !resolved.data)) return mini ? null : <div data-page="player" role="status" className="fixed inset-0 grid place-items-center"><Trans>Opening video…</Trans></div>;
  if(link.youtubeId&&!resolved.data) return mini ? null : <div data-page="player" role="alert" className="fixed inset-0 grid place-items-center bg-black"><div className="space-y-4 text-center"><p><Trans>This YouTube video could not be opened.</Trans></p><Button intent="gray-outline" onClick={()=>void resolved.refetch()}><Trans>Try again</Trans></Button><Button intent="gray-outline" onClick={()=>{closePlayback();if(!mini)goBackInApp(to.home);}}><Trans>Back</Trans></Button></div></div>;
  if(link.torrent)return <DirectTorrentPlayer id={id} torrent={link.torrent} mini={mini} prefs={prefs}/>;
  const playable=link.youtubeId?{name:link.name,url:resolved.data!}:link;
  return <PlayingLink id={id} link={playable} mini={mini} prefs={prefs}/>;
}

type TorrentFile={selector:string;name:string;size:number};
function fileName(path:string){return path.split(/[\\/]/).pop()||path;}
function localVideo(value:string){
  try{const u=new URL(value);const name=fileName(decodeURIComponent(u.pathname));
    if(u.protocol!=='http:'||!['127.0.0.1','[::1]'].includes(u.hostname)||!u.port||u.username||u.password||!/\.(mp4|mkv|webm|mov|avi|m4v|mpg|mpeg|ts|m2ts)$/i.test(name))return null;
    return {url:u.href,name};
  }catch{return null;}
}
function DirectTorrentPlayer({id,torrent,mini,prefs}:{id:string;torrent:DirectTorrent;mini:boolean;prefs:ReturnType<typeof usePlaybackPrefs>['prefs']}){
  const [enabled]=useSetting(settings.streamEngine.torrent);
  const [attempt,setAttempt]=React.useState(0);
  const [files,setFiles]=React.useState<TorrentFile[]>();
  const [ready,setReady]=React.useState<{name:string;url:string}>();
  const [approved,setApproved]=React.useState(false);
  const [error,setError]=React.useState(false);
  const [status,setStatus]=React.useState<null|'sources'|'details'|'buffer'>(null);
  const opening=React.useRef<{choose:(file:TorrentFile)=>void}|undefined>(undefined);
  React.useEffect(()=>{
    const native=appBridge();
    setReady(undefined);setFiles(undefined);setApproved(false);setError(false);setStatus(null);
    if(!enabled||!hasStreamEngine()||!native)return;
    const stream=crypto.randomUUID();let active=true,chosen:TorrentFile|undefined,listed:TorrentFile[]|undefined;
    const fail=()=>{if(!active)return;active=false;clearTimeout(timer);off();native.send({type:'stream-close',id:stream});opening.current=undefined;setError(true);};
    let timer=setTimeout(fail,90000);
    const off=native.subscribe(m=>{
      if(!active||!('id'in m)||m.id!==stream)return;
      if(m.type==='stream-files'){
        clearTimeout(timer);
        if(chosen||listed||!m.files.length)return fail();
        listed=m.files;setFiles(listed);
      }else if(m.type==='stream-ready'){
        const result=localVideo(m.url);
        if(!result||listed&&!chosen||chosen&&fileName(chosen.name).toLowerCase()!==result.name.toLowerCase())return fail();
        clearTimeout(timer);setReady(result);
        // Selecting a file already expresses consent. An automatically opened
        // sole candidate must be explicitly confirmed before loading the player.
        if(chosen)setApproved(true);
      }else if(m.type==='stream-failed'||m.type==='stream-corrupt')fail();
      else if(m.type==='stream-stats')setStatus(m.stats.waiting==='sources'?'sources':m.stats.waiting==='details'?'details':'buffer');
    });
    opening.current={choose:file=>{if(!active||chosen||!listed?.includes(file))return;chosen=file;setFiles(undefined);timer=setTimeout(fail,90000);native.send({type:'stream-choose',id:stream,selector:file.selector});}};
    syncEngineSettings(true);
    native.send({type:'direct-torrent-open',id:stream,hash:torrent.hash,trackers:torrent.trackers});
    native.send({type:'stream-stats',id:stream,on:true});
    return ()=>{clearTimeout(timer);opening.current=undefined;if(active){active=false;off();native.send({type:'stream-close',id:stream});}};
  },[id,torrent,enabled,attempt]);
  const back=()=>{leaveAppPip();leaveFullscreen();closePlayback();if(!mini)goBackInApp(to.home);};
  if(enabled&&ready&&approved&&!error)return <PlayingLink id={id} link={ready} mini={mini} prefs={prefs}/>;
  if(mini)return <div className="fixed bottom-4 right-4 z-50 glass-card p-4"><Trans>Video link unavailable</Trans><Button onClick={back}><Trans>Close</Trans></Button></div>;
  const unavailable=!enabled||!hasStreamEngine();
  return <section data-page="player" data-ui="direct-torrent-picker" className="fixed inset-0 grid place-items-center bg-black/85 p-6 text-white">
    <div className="w-full max-w-lg space-y-4 rounded-2xl border border-white/10 bg-white/10 p-6 backdrop-blur-xl">
      <h2 className="text-xl font-semibold"><Trans>Torrent video</Trans></h2>
      {unavailable?<p><Trans>Enable torrent support in stream engine settings first.</Trans></p>:error?<p role="alert"><Trans>The selected release could not be opened.</Trans></p>:files?<><p><Trans>Choose the video you want to play.</Trans></p><div className="max-h-[50vh] overflow-y-auto space-y-1">
        {files.map(file=><button type="button" key={file.selector} data-ui="direct-torrent-file" className="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left hover:bg-white/10 focus-visible:outline focus-visible:outline-white" onClick={()=>opening.current?.choose(file)}><span className="min-w-0 flex-1 break-all">{file.name}</span><span className="shrink-0 text-xs opacity-70">{(file.size/1048576).toFixed(1)} MB</span></button>)}</div></>:ready?<><p className="break-all">{ready.name}</p><Button data-ui="direct-torrent-confirm" onClick={()=>setApproved(true)}><Trans>Play this video</Trans></Button></>:<p role="status">{status==='sources'?t`Finding sources…`:status==='details'?t`Reading the release…`:t`Preparing the video…`}</p>}
      <div className="flex justify-end gap-2"><Button intent="gray-outline" onClick={back}><Trans>Back</Trans></Button>{unavailable?<Button onClick={()=>{leaveAppPip();leaveFullscreen();closePlayback();navigate(to.settings('player'),{replace:true});}}><Trans>Open settings</Trans></Button>:error?<Button onClick={()=>setAttempt(n=>n+1)}><Trans>Try again</Trans></Button>:null}</div>
    </div>
  </section>;
}

function PlayingLink({ id, link, mini, prefs }: { id: string; link: DirectLink; mini: boolean; prefs: ReturnType<typeof usePlaybackPrefs>['prefs'] }) {
  const [ended,setEnded] = React.useState(false);
  const [timedOut,setTimedOut] = React.useState(false);
  const [subtitleStyle] = useSetting(settings.subtitle.style);
  const item = React.useMemo<BaseItemDto>(()=>({Id:id,Type:'Movie',Name:link.name}),[id,link.name]);
  const source = React.useMemo<SourceInfo>(()=>({Id:id,Container:/\.(mkv|webm|mp4|m4v|mov)(?:[?#]|$)/i.exec(link.url??link.name)?.[1]?.toLowerCase()}),[id,link.url,link.name]);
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
