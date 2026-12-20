import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { FiCompass, FiHeadphones, FiRadio } from 'react-icons/fi';
import { Artwork } from '@/components/media/cards';
import { askMediaQuestion, supportsMediaPlanner, useMediaPlannerPreference } from '@/lib/media-planner';
import { watchLandscapeSources } from '@/lib/watch-poster-pattern';
import type { WatchCollectionItem, WatchHistoryEntry } from '@/lib/hosts/shell/stremio';
import { tasteHistory, type TasteKind, type TasteSeed } from '@/lib/hosts/shell/watch-taste';

const tasteAnswerPreviewLimit = 120;

export function TasteAnswer({ answer }: { answer: string }) {
  const [expanded, setExpanded] = React.useState(false);
  const id = React.useId();
  const compact = answer.replace(/\s+/gu, ' ').trim();
  const segments = new Intl.Segmenter().segment(compact);
  const boundary = segments.containing(tasteAnswerPreviewLimit)?.index;
  const canExpand = boundary !== undefined || answer.split("\n").length > 2;
  let preview = compact;
  if (boundary !== undefined) {
    const sentence = new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(compact).containing(0)?.segment.trim();
    const prefix = compact.slice(0, boundary);
    const space = prefix.lastIndexOf(' ');
    preview = sentence && sentence.length <= boundary
      ? sentence
      : (space > boundary / 2 ? prefix.slice(0, space) : prefix).trimEnd() + '…';
  }
  return <div className="tsugi-taste-answer">
    <div role="status">
      <small><Trans>AI answer · Not checked against your library or catalogue</Trans></small>
      <p id={id} dir="auto">{expanded || !canExpand ? answer : preview}</p>
    </div>
    {canExpand && <button type="button" className="tsugi-taste-link" data-focus="own" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(value => !value)}>
      {expanded ? t`Collapse answer` : t`Expand answer`}
    </button>}
  </div>;
}

type MissionTitle = {
  key:string; kind:TasteKind; item:WatchCollectionItem; art:string[];
  progress:WatchHistoryEntry['progress']; updatedAt:number; importedStremio?:boolean;
};
type MissionProps = {
  recent:readonly MissionTitle[]; featured?:string; posterPattern?:string;
  preference:ReturnType<typeof useMediaPlannerPreference>; busy:boolean; onSettings():void;
  onAiBusy(value:boolean):void;
  onMix?:(cue:string)=>void; onPicks(seed:TasteSeed,kind:TasteKind,signal:AbortSignal):Promise<boolean>; onHype?():void;
};

function isPublicMissionTitle({kind,item}:MissionTitle) {
  return (kind === 'anime'
    ? /^(?:mal|anilist|kitsu):[1-9]\d{0,9}$/
    : /^(?:tt\d{1,12}|tmdb:(?:(?:movie|tv):)?[1-9]\d{0,9})$/).test(item.id);
}

export function TasteMission({recent,featured,onHype,posterPattern,...props}:MissionProps) {
  const panelId=React.useId();
  const [picked,setPicked]=React.useState('');
  const target=recent.find(row=>row.key===(picked || featured)) ?? recent[0];
  return <section className="tsugi-taste-panel tsugi-taste-mission" aria-labelledby={panelId}>
    <header className="tsugi-taste-section-head">
      <h2 id={panelId}><Trans>Mission Brief</Trans></h2>
      {onHype && <button className="tsugi-taste-link" type="button" onClick={onHype}><Trans>Explore Hype</Trans></button>}
    </header>
    {target ? <div className="tsugi-taste-mission-deck">
      <div className="tsugi-taste-mission-target">
        <div className="tsugi-taste-mission-art"><Artwork src={watchLandscapeSources(target.item,posterPattern,...target.art)} alt="" eager standIn={<FiRadio aria-hidden/>}/></div>
        <label><span><Trans>Briefing title</Trans></span>
          <select value={target.key} onChange={event=>setPicked(event.currentTarget.value)}>
            {recent.map(row=><option key={row.key} value={row.key}>{row.item.name}</option>)}
          </select>
        </label>
      </div>
      <MissionControls key={target.key} target={target} {...props}/>
    </div> : <p className="tsugi-taste-muted"><Trans>Watch a title to start your first brief.</Trans></p>}
  </section>;
}

type ControlsProps=Omit<MissionProps,'recent'|'featured'|'onHype'|'posterPattern'> & {target:MissionTitle};
type Task='brief'|'picks'|'mix';
function MissionControls({target,preference,busy,onSettings,onMix,onPicks,onAiBusy}:ControlsProps) {
  const flight=React.useRef<AbortController|null>(null);
  const [running,setRunning]=React.useState<Task>();
  const [message,setMessage]=React.useState('');
  const [result,setResult]=React.useState<{kind:'brief'|'mix';text:string}>();
  React.useEffect(()=>()=>{flight.current?.abort();onAiBusy(false);},[onAiBusy]);
  const ai=supportsMediaPlanner() && isPublicMissionTitle(target);
  const aiReady=ai && !!preference.key;
  const seed=tasteHistory([target],[])[target.kind].seeds[0];

  async function run(task:Task) {
    if (flight.current || busy || (task!=='picks' && !aiReady) || (task==='picks' && !seed)) return;
    const controller=new AbortController();
    const {signal}=controller;
    flight.current=controller;
    setRunning(task); setMessage(''); setResult(undefined);
    if (task!=='picks') onAiBusy(true);
    try {
      if (task==='picks') {
        if (seed && !await onPicks(seed,target.kind,signal) && !signal.aborted) setMessage(t`No follow-up titles found in the catalogue.`);
        return;
      }
      const title=JSON.stringify(Array.from(target.item.name.replace(/\s+/gu,' ').trim()).slice(0,160).join(''));
      const domain=task==='mix' ? 'media' : target.kind==='movie' ? 'movies' : target.kind;
      const question=task==='mix'
        ? t`From the atmosphere of ${title}, write one short music-search prompt with mood, tempo, and instrumentation. Do not list tracks, quote lyrics, or include plot spoilers. If you do not recognize this title, say so.`
        : t`Give a short, spoiler-free debrief for ${title}: what makes it distinctive and one thing worth noticing. Do not reveal plot events or endings. If you do not recognize this title, say so.`;
      const response=await askMediaQuestion({domain,question,preference,signal});
      if (signal.aborted) return;
      if (response.status==='answered') setResult({kind:task,text:response.answer});
      else setMessage(t`The AI could not complete this brief.`);
    } catch {
      if (!signal.aborted) setMessage(task==='picks'?t`Couldn’t load the follow-up titles. Try again.`:t`Couldn’t reach the AI provider. Try again.`);
    } finally {
      if (flight.current===controller) flight.current=null;
      if (!signal.aborted) {
        setRunning(undefined);
        if (task!=='picks') onAiBusy(false);
      }
    }
  }

  const locked=busy || !!running;
  return <div className="tsugi-taste-mission-controls">
    <div className="tsugi-taste-mission-status">
      <span data-ready={aiReady}><i aria-hidden/>{aiReady?t`AI ready`:ai?t`AI key needed`:t`AI unavailable for this title`}</span>
      {ai && !aiReady && <button type="button" className="tsugi-taste-link" onClick={onSettings}><Trans>Set up AI</Trans></button>}
    </div>
    <div className="tsugi-taste-mission-actions">
      <button type="button" disabled={locked||!aiReady} onClick={()=>void run('brief')}><FiRadio aria-hidden/><span><b><Trans>Run debrief</Trans></b><small><Trans>A spoiler-free read on the title.</Trans></small></span></button>
      <button type="button" disabled={locked||!seed} onClick={()=>void run('picks')}><FiCompass aria-hidden/><span><b><Trans>Find a follow-up</Trans></b><small>{seed?t`Unseen picks from the catalogue.`:t`Needs a finished, supported title.`}</small></span></button>
      {onMix && <button type="button" disabled={locked||!aiReady} onClick={()=>void run('mix')}><FiHeadphones aria-hidden/><span><b><Trans>Draft a mood mix</Trans></b><small><Trans>Turn the title’s atmosphere into a mix cue.</Trans></small></span></button>}
    </div>
    {aiReady && <p className="tsugi-taste-muted"><Trans>Only the selected title is sent with an AI request.</Trans></p>}
    {running && <p className="tsugi-taste-muted" role="status">{running==='picks'?t`Finding follow-ups…`:t`Generating with your AI provider…`}</p>}
    {message && <p className="tsugi-taste-muted" role="status">{message}</p>}
    {result && <div className="tsugi-taste-mission-result">
      <TasteAnswer key={result.text} answer={result.text}/>
      {result.kind==='mix' && onMix && <button className="tsugi-taste-link" type="button"
        onClick={()=>onMix(Array.from(result.text.replace(/\s+/gu,' ').trim()).slice(0,200).join(''))}>
        <Trans>Open in Mix Builder</Trans>
      </button>}
    </div>}
  </div>;
}
