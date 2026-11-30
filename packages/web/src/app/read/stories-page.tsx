import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { TsugiRail } from '@/components/shell/tsugi-rail';
import { BrushBook, BrushGrid, BrushPlay, BrushRefresh, BrushBack, BrushHistory } from '@/components/tsugi-icons';
import { useDesktopArea } from '@/lib/desktop-area';
import { appEngine } from '@/lib/hosts/shell/player';
import { usePlayer } from '@/lib/playback/use-player';
import { usePlayerPage, PageSubtitle, PlayerStats } from '@/app/player/page';
import { PlayerControls } from '@/features/player/controls';
import { leaveFullscreen } from '@/lib/playback/fullscreen';
import { usePlaybackPrefs } from '@/lib/jellyfin/user-config';
import type { BaseItemDto, SourceInfo } from '@/lib/jellyfin/types';
import type { PlayerController } from '@/lib/playback/controller';
import { settings, useSetting } from '@/lib/settings';
import { useLatest } from '@/hooks/use-latest';
import { storiesEnabledNow, useStoriesEnabled } from './story-preferences';
import { requestStoryCatalogue, requestStoryVideo } from './story-transport';
import { StoryCatalogue, parseStoryHistory, saveStoryCheckpoint, STORIES_HISTORY_KEY, STORY_CATEGORIES, type Story, type StoryCategory, type StoryCheckpoint } from './story-state';
import './yomi.css';

const categoryLabel = (category: StoryCategory) => {
  switch (category) {
    case 'reincarnation': return t({ id: "Reincarnation", message: "Reincarnation" });
    case 'kingdom-building': return t({ id: "Kingdom building", message: "Kingdom building" });
    case 'stone-age': return t({ id: "Stone age", message: "Stone age" });
    case 'apocalypse': return t({ id: "Apocalypse & survival", message: "Apocalypse & survival" });
    case 'system-progression': return t({ id: "Systems & progression", message: "Systems & progression" });
    case 'visual-stories': return t({ id: "Visual stories & recaps", message: "Visual stories & recaps" });
  }
};
function storyTime(seconds: number) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, Math.floor(seconds) % 60]
    .map((part,index)=>index ? String(part).padStart(2,'0') : String(part)).join(':');
}
function storyUrl(id: string) {
  return 'https://www.youtube.com/watch?v=' + id;
}
function loadHistory(): {rows:StoryCheckpoint[]; failed:boolean} {
  try { return {rows:parseStoryHistory(localStorage.getItem(STORIES_HISTORY_KEY)),failed:false}; }
  catch { return {rows:[],failed:true}; }
}
type Playing = {story:Story; url:string; originalLanguage?:string; startMs:number};

export function StoriesPage() {
  const actions = useDesktopArea();
  const enabled = useStoriesEnabled();
  const [catalogue] = React.useState(()=>new StoryCatalogue(requestStoryCatalogue));
  const state = React.useSyncExternalStore(catalogue.subscribe,catalogue.getSnapshot,catalogue.getSnapshot);
  const [history,setHistory] = React.useState(loadHistory);
  const [playing,setPlaying] = React.useState<Playing|null>(null);
  const [pending,setPending] = React.useState<Story|null>(null);
  const [failed,setFailed] = React.useState<Story|null>(null);
  const generation = React.useRef(0);
  React.useEffect(()=>{
    catalogue.setEnabled(enabled);
    return ()=>{catalogue.setEnabled(false);generation.current++;};
  },[catalogue,enabled]);
  async function play(story:Story, startMs:number) {
    if (!storiesEnabledNow()) return;
    const request = ++generation.current;
    catalogue.cancel();
    setPending(story);setFailed(null);
    try {
      const found = await requestStoryVideo(story.id);
      if (request !== generation.current || !storiesEnabledNow()) return;
      if (!found) {setFailed(story);return;}
      setPlaying({story,url:found.url,originalLanguage:found.originalLanguage,startMs});
    } catch {
      if (request===generation.current && storiesEnabledNow()) setFailed(story);
    } finally {
      if (request===generation.current) setPending(null);
    }
  }
  function cancelPlayback() {generation.current++;setPending(null);}
  function closePlayer() {setPlaying(null);}
  if (!enabled) return null;
  if (playing) return <StoryNativePlayer key={playing.story.id} playing={playing} close={closePlayer} onSaved={rows=>setHistory({rows,failed:false})} onSaveError={()=>setHistory(previous=>({...previous,failed:true}))}/>;
  const resumes=history.rows.filter(row=>row.positionMs>=1000 && row.positionMs<row.durationMs-2000);
  const rows=(items:Story[])=>items.map(story=>{
    const saved=history.rows.find(row=>row.id===story.id);
    const resume=saved && saved.positionMs>=1000 && saved.positionMs<saved.durationMs-2000 ? saved.positionMs : 0;
    return <div className="tsugi-read-row tsugi-story-result" key={story.id} data-ui="story-result">
      <span className="tsugi-story-result-copy flex min-w-0 flex-1 items-center gap-4">
        <img loading="lazy" referrerPolicy="no-referrer" src={'https://i.ytimg.com/vi/'+story.id+'/hqdefault.jpg'} alt="" className="tsugi-story-thumbnail shrink-0 rounded-md object-cover aspect-video"/>
        <span className="min-w-0">
          <strong className="block [overflow-wrap:anywhere]">{story.title}</strong>
          <small className="block text-[--tsugi-muted] [overflow-wrap:anywhere]">{story.creator} · <Trans id="YouTube">YouTube</Trans> · {storyTime(story.duration)}</small>
          {resume>0 && <small className="block text-[--tsugi-muted]"><Trans id="Continue from">Continue from</Trans> {storyTime(resume/1000)}</small>}
        </span>
      </span>
      <button className="tsugi-read-action shrink-0" type="button" disabled={!!pending} onClick={()=>void play(story,resume)}><BrushPlay aria-hidden/>{resume?<Trans id="Resume">Resume</Trans>:<Trans id="Play">Play</Trans>}</button>
    </div>;
  });
  return <main data-page="stories" data-read-view="stories" className="tsugi-read-root tsugi-read-workspace yomi-workspace">
    <TsugiRail area="read" className="tsugi-reading-rail" mediaClassName="tsugi-read-media-header">
      <nav className="tsugi-rail-local" aria-label={t({ id: "Reading sections", message: "Reading sections" })}>
        <span className="tsugi-rail-label"><Trans id="Read">Read</Trans></span>
        {actions?.openManga && <button type="button" onClick={actions.openManga}><BrushGrid aria-hidden/><Trans id="Manga">Manga</Trans></button>}
        {actions?.openBooks && <button type="button" onClick={actions.openBooks}><BrushBook aria-hidden/><Trans id="Books">Books</Trans></button>}
        <button type="button" aria-current="page"><BrushPlay aria-hidden/><Trans id="AI Slop Stories">AI Slop Stories</Trans></button>
      </nav>
    </TsugiRail>
    <div className="tsugi-reading-content">
      <header className="tsugi-reading-header">
        <div><p className="yomi-eyebrow"><Trans id="Your reading space">Your reading space</Trans></p><h1><Trans id="AI Slop Stories">AI Slop Stories</Trans></h1><p className="tsugi-library-summary"><Trans id="Long-form illustrated stories, recaps and animated adventures from YouTube.">Long-form illustrated stories, recaps and animated adventures from YouTube.</Trans></p></div>
      </header>
      {history.failed&&<p role="alert" className="tsugi-read-error"><Trans id="Story history could not be confirmed. Existing saved data has not been replaced.">Story history could not be confirmed. Existing saved data has not been replaced.</Trans></p>}
      {resumes.length>0&&<section className="mb-8" data-ui="story-resume">
        <div className="yomi-section-heading"><h2><BrushHistory aria-hidden/><Trans id="Continue watching">Continue watching</Trans></h2></div>
        {rows(resumes)}
      </section>}
      <section data-ui="story-discover" className="space-y-4">
        <div className="yomi-section-heading"><h2><Trans id="Discover stories">Discover stories</Trans></h2>
          <button type="button" className="tsugi-read-action" disabled={!!pending} onClick={()=>void catalogue.refresh(state.category)}><BrushRefresh aria-hidden/><Trans id="Refresh">Refresh</Trans></button>
        </div>
        <p className="text-sm text-[--tsugi-muted]"><Trans id="Choose a theme to discover one-to-ten-hour visual stories. Titles and creators come from YouTube; genre matches are suggestions, not verified AI authorship.">Choose a theme to discover one-to-ten-hour visual stories. Titles and creators come from YouTube; genre matches are suggestions, not verified AI authorship.</Trans></p>
        <nav className="tsugi-read-subnav" aria-label={t({ id: "Story themes", message: "Story themes" })}>
          {STORY_CATEGORIES.map(category=><button type="button" key={category} aria-current={state.category===category?'page':undefined} disabled={!!pending} onClick={()=>void catalogue.refresh(category)}>{categoryLabel(category)}</button>)}
        </nav>
        {state.status==='idle'&&!state.rows.length&&<p className="text-[--tsugi-muted]"><Trans id="Choose a theme or refresh to find stories.">Choose a theme or refresh to find stories.</Trans></p>}
        {state.status==='loading'&&<div className="flex items-center gap-3" role="status"><Trans id="Finding stories…">Finding stories…</Trans><button className="tsugi-read-action" onClick={()=>catalogue.cancel()}><Trans id="Cancel">Cancel</Trans></button></div>}
        {state.status==='error'&&<p role="alert" className="tsugi-read-error"><Trans id="YouTube could not complete this search. Refresh to try again.">YouTube could not complete this search. Refresh to try again.</Trans></p>}
        {state.status==='ready'&&!state.rows.length&&<p role="status"><Trans id="No matching long-form stories were returned.">No matching long-form stories were returned.</Trans></p>}
        {pending&&<div className="flex flex-wrap items-center gap-3" role="status"><Trans id="Opening story…">Opening story…</Trans><strong>{pending.title}</strong><button className="tsugi-read-action" onClick={cancelPlayback}><Trans id="Cancel">Cancel</Trans></button></div>}
        {failed&&<div className="space-y-2" role="alert"><p><Trans id="A playable video with picture and sound was not available.">A playable video with picture and sound was not available.</Trans> {failed.title}</p><button type="button" className="tsugi-read-action" onClick={()=>window.open(storyUrl(failed.id),'_blank','noopener')}><Trans id="Open on YouTube">Open on YouTube</Trans></button></div>}
        {rows(state.rows)}
      </section>
    </div>
  </main>;
}

function StoryNativePlayer({playing,close,onSaved,onSaveError}:{playing:Playing;close():void;onSaved(rows:StoryCheckpoint[]):void;onSaveError():void}) {
  const {story,url,originalLanguage,startMs}=playing;
  const latest=React.useRef<PlayerController|null>(null);
  const closing=React.useRef(false);
  const last=React.useRef('');
  const advanced=React.useRef(false);
  const [subtitleStyle]=useSetting(settings.subtitle.style);
  const {prefs}=usePlaybackPrefs();
  const item=React.useMemo<BaseItemDto>(()=>({Id:'story:'+story.id,Type:'Movie',Name:story.title}),[story]);
  const source=React.useMemo<SourceInfo>(()=>({Id:'story:'+story.id,MediaStreams:originalLanguage?[{Type:'Audio',Index:0,Language:originalLanguage}]:[],DefaultAudioStreamIndex:originalLanguage?0:undefined}),[story.id,originalLanguage]);
  function checkpoint(ended=false) {
    const p=latest.current;
    if (!p?.state.loaded||!p.state.started||!storiesEnabledNow()) return;
    const durationMs=Math.floor(p.state.durationMs);
    const positionMs=ended?durationMs:Math.min(durationMs,Math.max(0,Math.floor(p.playhead.positionMs)));
    if(!Number.isSafeInteger(durationMs)||durationMs<3600000||durationMs>36000000||!Number.isSafeInteger(positionMs)) {
      if (durationMs>0) onSaveError();
      return;
    }
    // A zero during startup must not erase an existing resume position.
    // Once a real position has been saved, a backward seek can replace it.
    if (positionMs>=1000) advanced.current=true;
    if (!ended && !advanced.current) return;
    const fingerprint=positionMs+':'+durationMs;
    if(fingerprint===last.current)return;
    try {
      onSaved(saveStoryCheckpoint(localStorage,story,{id:story.id,positionMs,durationMs,updatedAt:Date.now()}));
      last.current=fingerprint;
    } catch {onSaveError();}
  }
  function leave(ended=false) {
    if(closing.current)return;
    closing.current=true;
    latest.current?.setPaused(true);
    checkpoint(ended);leaveFullscreen();close();
  }
  const player=usePlayer([appEngine],{item,source,url,startMs,prefs,subtitleStyle,thumbnails:false,onEnded:()=>leave(true)});
  latest.current=player;
  const save=useLatest(checkpoint);
  usePlayerPage();
  React.useEffect(()=>{
    const timer=setInterval(()=>save.current(),15_000);
    return ()=>{clearInterval(timer);if(!closing.current)save.current();};
  },[save]);
  const [timedOut,setTimedOut]=React.useState(false);
  React.useEffect(()=>{
    if(player.state.started||player.state.error)return;
    const timer=setTimeout(()=>setTimedOut(true),45_000);
    return ()=>clearTimeout(timer);
  },[player.state.started,player.state.error]);
  return <section className="fixed inset-0 text-white" data-page="player" data-ui="story-player" aria-label={story.title}>
    <PageSubtitle text={player.subtitleText} lift={player.subtitleLift} style={subtitleStyle}/>
    {player.stats&&<PlayerStats rows={player.stats.rows}/>}
    {player.state.error||(timedOut&&!player.state.started)?<div className="fixed inset-0 z-20 grid place-items-center bg-black/80 p-6">
      <div className="max-w-md space-y-4 text-center"><p role="alert"><Trans id="This story did not play. Try another result or open it on YouTube.">This story did not play. Try another result or open it on YouTube.</Trans></p>
      <button type="button" className="tsugi-read-action" onClick={()=>leave()}><BrushBack aria-hidden/><Trans id="Back">Back</Trans></button>
      <button type="button" className="tsugi-read-action" onClick={()=>{window.open(storyUrl(story.id),'_blank','noopener');leave();}}><Trans id="Open on YouTube">Open on YouTube</Trans></button>
      </div></div>:<PlayerControls item={item} player={player} caption={story.creator} onBack={()=>leave()} showAtOpen/>}
  </section>;
}
