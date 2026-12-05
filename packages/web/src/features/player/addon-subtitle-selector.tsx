import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { FiSearch, FiRefreshCw, FiCheck, FiSliders } from 'react-icons/fi';
import { Button } from '@aiostreams/ui/button';
import { SubtitleAppearance } from './subtitle-appearance';
import { inspectAddonSubtitle, type AddonOptions, type AddonStreamGroup, type WatchPlayback } from '@/lib/hosts/shell/stremio';
import { subtitleMatch, canAutoSelectSubtitle, rememberedSubtitleProvider, type SubtitleMatch } from '@/lib/subtitles/studio';
import { subtitleType, subtitleTypes } from '@/lib/subtitles/tracks';
import { tagName, sameLanguage } from '@/lib/languages';
import { subtitleLanguages, usePlaybackPrefs } from '@/lib/jellyfin/user-config';
import { settings, useSetting } from '@/lib/settings';
import type { PlayerController } from '@/lib/playback/controller';
import type { Span } from '@/lib/subtitles/align';
import './subtitle-studio.css';

type Result = {sourceId:number;provider:string;result:AddonOptions;index:number;key:string};
type Inspection = {match:SubtitleMatch|null;cues:{startMs:number;endMs:number;text:string}[];failed?:boolean};
const option=(r:Result)=>r.result.rows[r.index];
const language=(r:Result)=>option(r).language??'';
const kind=(r:Result)=>subtitleType({title:option(r).name});
const kindLabel=(value:string):string=>(({normal:t`Full`,sdh:t`SDH / CC`,forced:t`Forced`,signs:t`Signs and songs`,commentary:t`Commentary`} as Record<string,string>)[value]??value);
const langLabel=(code:string)=>code?(tagName(code)??code):t`Unknown language`;
function timestamp(ms:number){const seconds=Math.max(0,Math.floor(ms/1000));return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,'0')).join(':');}

export function AddonSubtitleSelector({playback,player,position,groups,loading,busy,run,onRefresh,onApply,onClose}:{
  playback:WatchPlayback;player:PlayerController;position:number;groups:AddonStreamGroup[]|null;loading:boolean;busy:boolean;
  run:(work:()=>Promise<void>)=>Promise<void>;
  onRefresh:()=>void;onApply:(result:AddonOptions,index:number,sourceId:number)=>Promise<void>;onClose:()=>void;
}){
  const [tab,setTab]=React.useState<'available'|'loaded'|'appearance'>('available');
  const [query,setQuery]=React.useState('');
  const [lang,setLang]=React.useState('');
  const [provider,setProvider]=React.useState('');
  const [type,setType]=React.useState('');
  const [prefer,setPrefer]=useSetting(settings.subtitle.preferBestSync);
  const [auto]=useSetting(settings.subtitle.autoSelectVerified);
  const [style]=useSetting(settings.subtitle.style);
  const {prefs}=usePlaybackPrefs();
  const [checked,setChecked]=React.useState<Record<string,Inspection>>({});
  const [selected,setSelected]=React.useState<string|null>(null);
  const [checking,setChecking]=React.useState<string|null>(null);
  const [status,setStatus]=React.useState('');
  const preferred=subtitleLanguages(prefs);
  const preferredProvider=prefs.RememberSubtitleSelections===false?undefined:rememberedSubtitleProvider(playback.profileId,playback.itemId);
  const reference=React.useRef<Span[]|null|undefined>(undefined);
  const alive=React.useRef(true);
  React.useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  React.useEffect(()=>{setChecked({});setSelected(null);setStatus('');reference.current=undefined;},[groups]);
  const rows=React.useMemo<Result[]>(()=> (groups??[]).flatMap(g=>g.options?g.options.rows.map((_row,index)=>({sourceId:g.sourceId,provider:playback.subtitleSources.find(s=>s.sourceId===g.sourceId)?.name??t`Subtitle provider`,result:g.options!,index,key:JSON.stringify([g.options!.reviewId,index])})):[]),[groups,playback.subtitleSources]);
  const languages=Array.from(new Set(rows.map(language).filter(Boolean)));
  const types=Array.from(new Set(rows.map(kind)));
  const languageRank=(row:Result)=>{
    const at=preferred.findIndex(l=>sameLanguage(l,language(row)));
    return at<0?preferred.length:at;
  };
  const filtered=rows.filter(r=>(!lang||sameLanguage(lang,language(r)))&&(!provider||String(r.sourceId)===provider)&&(!type||kind(r)===type)&&(!query||[option(r).name,option(r).detail,langLabel(language(r)),r.provider].join(' ').toLowerCase().includes(query.toLowerCase())));
  const typeOrder=subtitleTypes(prefs);
  const typeRank=(r:Result)=>{const index=typeOrder.findIndex(v=>v===kind(r));return index<0?typeOrder.length:index;};
  const visible=[...filtered].sort((a,b)=>Number(option(b).supported)-Number(option(a).supported)||(prefer?(checked[b.key]?.match?.percent??-1)-(checked[a.key]?.match?.percent??-1):0)||languageRank(a)-languageRank(b)||typeRank(a)-typeRank(b)||Number(b.sourceId===preferredProvider)-Number(a.sourceId===preferredProvider));
  const picked=rows.find(r=>r.key===selected);
  const inspection=picked?checked[picked.key]:undefined;
  const cue=inspection?.cues.find(c=>c.startMs<=position&&c.endMs>=position)??inspection?.cues.reduce<Inspection['cues'][number]|undefined>((best,c)=>!best||Math.abs(c.startMs-position)<Math.abs(best.startMs-position)?c:best,undefined);
  async function compare(candidates:Result[],automatic=false){
    if(busy||!candidates.length)return;
    let best:Result|undefined;
    await run(async()=>{
      setStatus(t`Checking subtitle timing…`);
      // One reference for every result in a comparison. Never switch reference
      // tracks between candidates or label missing reference data as a score.
      if(reference.current===undefined)reference.current=await player.subtitleReference?.(preferred[0])?.catch(()=>null)??null;
      const next={...checked};
      for(const row of candidates){
        if(!alive.current)break;
        setChecking(row.key);
        try{
          const cues=await inspectAddonSubtitle(playback.profileId,row.result.reviewId,row.index);
          next[row.key]={cues,match:subtitleMatch(reference.current??null,cues)};
        }catch{next[row.key]={cues:[],match:null,failed:true};}
        if(alive.current)setChecked({...next});
      }
      if(!alive.current)return;
      setChecking(null);
      setStatus(reference.current?t`Timing comparison complete. Scores measure overlap with the video's embedded subtitle track, not translation quality.`:t`No readable embedded timing reference. Previews remain available; sync scores are not verified.`);
      if(automatic&&auto&&prefs.SubtitleMode!=='None'){
        const eligible=candidates.filter(r=>option(r).supported&&canAutoSelectSubtitle(next[r.key]?.match)&&(!preferred.length||preferred.some(l=>sameLanguage(l,language(r))))&&(prefs.SubtitleMode!=='OnlyForced'||['forced','signs'].includes(kind(r)))&&kind(r)!=='commentary');
        eligible.sort((a,b)=>next[b.key].match!.percent-next[a.key].match!.percent||languageRank(a)-languageRank(b)||typeRank(a)-typeRank(b));
        best=eligible[0];
      }
    });
    if(best&&alive.current)await onApply(best.result,best.index,best.sourceId);
  }
  const count=visible.length;
  const comparable=visible.filter(r=>option(r).supported&&!checked[r.key]).slice(0,8);
  const loaded=player.subtitleTracks;
  return <div className="tsugi-subtitle-selector" data-ui="watch-player-subtitles">
    <div className="tsugi-subtitle-heading"><div><p className="tsugi-subtitle-context">{playback.title}{playback.episodeTitle?' · '+playback.episodeTitle:''}</p><p className="tsugi-subtitle-description"><Trans>Choose a track, compare its timing, or adjust how subtitles look.</Trans></p></div><button type="button" className="tsugi-subtitle-icon" aria-label={t`Refresh subtitles`} disabled={busy} onClick={onRefresh}><FiRefreshCw aria-hidden/></button></div>
    <div className="tsugi-subtitle-tabs" role="tablist" aria-label={t`Subtitle selector`}>
      <button type="button" role="tab" aria-selected={tab==='available'} onClick={()=>setTab('available')}><Trans>Available</Trans> <span>{rows.length}</span></button>
      <button type="button" role="tab" aria-selected={tab==='loaded'} onClick={()=>setTab('loaded')}><Trans>Loaded</Trans> <span>{loaded.length}</span></button>
      <button type="button" role="tab" aria-selected={tab==='appearance'} onClick={()=>setTab('appearance')}><FiSliders aria-hidden/><Trans>Appearance</Trans></button>
    </div>
    {tab==='appearance'?<SubtitleAppearance/>:tab==='loaded'?<div className="space-y-4">
      <div className="tsugi-subtitle-loaded-list"><button type="button" aria-pressed={!player.state.subtitle} disabled={busy} onClick={()=>{player.setSubtitle(null);onClose();}}><span><Trans>Off</Trans></span>{!player.state.subtitle&&<FiCheck aria-hidden/>}</button>
      {loaded.map(track=><button type="button" key={track.id} aria-pressed={track.id===player.state.subtitle} disabled={busy} onClick={()=>{player.setSubtitle(track.id);onClose();}}><span>{track.label}{track.detail&&<small className="tsugi-subtitle-description"> · {track.detail}</small>}</span>{track.id===player.state.subtitle&&<FiCheck aria-hidden/>}</button>)}</div>
      {player.subtitleFiles&&<label className="tsugi-subtitle-upload"><Trans>Load subtitle file</Trans><input type="file" accept={player.subtitleFiles.types.map(type=>'.'+type).join(',')} disabled={busy} onChange={event=>{const file=event.target.files?.[0];if(file)void run(async()=>{await player.subtitleFiles!.add(file);});}}/></label>}
      {player.setSubtitleDelay&&<div className="tsugi-subtitle-timing-controls"><span><Trans>Timing adjustment</Trans><strong>{player.state.subtitleDelayMs>0?'+':''}{player.state.subtitleDelayMs} ms</strong></span><button type="button" onClick={()=>player.setSubtitleDelay?.(player.state.subtitleDelayMs-100)}>{t`−100 ms`}</button><button type="button" onClick={()=>player.setSubtitleDelay?.(0)}><Trans>Reset</Trans></button><button type="button" onClick={()=>player.setSubtitleDelay?.(player.state.subtitleDelayMs+100)}>{t`+100 ms`}</button></div>}
      {player.autoSync&&<Button intent="gray-outline" disabled={player.autoSync.waiting||!player.state.subtitle} onClick={()=>player.autoSync?.run()}>{player.autoSync.waiting?t`Synchronizing…`:t`Synchronize selected track`}</Button>}
    </div>:<>
      <div className="tsugi-subtitle-search-wrap"><FiSearch aria-hidden/><input className="tsugi-subtitle-search" aria-label={t`Search subtitles`} placeholder={t`Search subtitles, releases or providers`} value={query} onChange={e=>setQuery(e.target.value)}/></div>
      <div className="tsugi-subtitle-filters">
        <select className="tsugi-subtitle-filter" aria-label={t`Language`} value={lang} onChange={e=>setLang(e.target.value)}><option value=""><Trans>All languages</Trans></option>{languages.map(code=><option key={code} value={code}>{langLabel(code)}</option>)}</select>
        <select className="tsugi-subtitle-filter" aria-label={t`Provider`} value={provider} onChange={e=>setProvider(e.target.value)}><option value=""><Trans>All sources</Trans></option>{playback.subtitleSources.filter(s=>groups?.some(g=>g.sourceId===s.sourceId)).map(s=><option key={s.sourceId} value={String(s.sourceId)}>{s.name}</option>)}</select>
        <select className="tsugi-subtitle-filter" aria-label={t`Subtitle type`} value={type} onChange={e=>setType(e.target.value)}><option value=""><Trans>All types</Trans></option>{types.map(v=><option key={v} value={v}>{kindLabel(v)}</option>)}</select>
      </div>
      <div className="tsugi-subtitle-result-heading"><span><Trans>{count} subtitles</Trans></span><label><input type="checkbox" checked={prefer} onChange={e=>setPrefer(e.target.checked)}/><Trans>Best timing first</Trans></label><button className="tsugi-subtitle-compare" type="button" disabled={busy||!comparable.length} onClick={()=>void compare(comparable,true)}><Trans>Compare timing</Trans>{comparable.length>0&&<span>{comparable.length}</span>}</button></div>
      {loading&&<p role="status" className="tsugi-subtitle-description"><Trans>Finding subtitles from your enabled providers…</Trans></p>}
      {!loading&&!visible.length&&<p className="tsugi-subtitle-description"><Trans>No matching subtitles. Change your filters or refresh the sources.</Trans></p>}
      {!!groups?.some(g=>g.error)&&<p className="tsugi-subtitle-description"><Trans>Some providers did not return results. Refresh to try again.</Trans></p>}
      <div className="tsugi-subtitle-results">
        {visible.map(r=>{const row=option(r),entry=checked[r.key];const offset=entry?.match?.delayMs??0;const signedOffset=offset>0?'+'+offset:String(offset);return <div className="tsugi-subtitle-result" data-selected={selected===r.key||undefined} key={r.key}>
          <button type="button" className="tsugi-subtitle-result-main" aria-pressed={selected===r.key} onClick={()=>setSelected(r.key)}>
            <span className="tsugi-subtitle-radio">{selected===r.key&&<FiCheck aria-hidden/>}</span><span className="tsugi-subtitle-result-copy"><strong>{row.name}</strong><span>{langLabel(language(r))} · {r.provider}{kind(r)!=='normal'?' · '+kindLabel(kind(r)):''}</span>{row.detail&&<small>{row.detail}</small>}</span>
            <span className="tsugi-subtitle-match" data-verified={entry?.match?true:undefined}>{entry?.match?<><strong>{entry.match.percent}%</strong><small>{entry.match.confident?t`Timing match`:t`Low confidence`}</small></>:<small>{checking===r.key?t`Checking…`:entry?.failed?t`Unavailable`:entry?t`Not verified`:t`Unchecked`}</small>}</span>
          </button>
          <div className="tsugi-subtitle-result-actions">{entry?.match&&Math.abs(entry.match.delayMs)>150&&<span><Trans>{signedOffset} ms · Estimated correction</Trans></span>}{entry?.match&&Math.abs(entry.match.ratio-1)>=0.001&&<span><Trans>Speed mismatch</Trans></span>}{!row.supported?<span><Trans>Unsupported</Trans></span>:<><button type="button" disabled={busy} onClick={()=>{setSelected(r.key);void compare([r]);}}>{entry?t`Recheck`:t`Check timing`}</button><button type="button" disabled={busy} onClick={()=>void onApply(r.result,r.index,r.sourceId)}><Trans>Use subtitle</Trans></button></>}</div>
        </div>;})}
      </div>
      <div className="tsugi-subtitle-footer">
        {picked&&<div className="tsugi-subtitle-selected-preview"><div><span className="tsugi-subtitle-section-kicker"><Trans>Subtitle preview</Trans></span><p>{option(picked).name}</p>{cue?<><small>{timestamp(cue.startMs)} · <Trans>Original timing</Trans></small><p className="tsugi-subtitle-sample" style={{color:style.textColor}}>{cue.text||t`No readable dialogue at this cue.`}</p></>:<p className="tsugi-subtitle-description"><Trans>Check timing to read the nearest available cue.</Trans></p>}</div><Button intent="white" disabled={busy||!option(picked).supported} onClick={()=>void onApply(picked.result,picked.index,picked.sourceId)}><Trans>Use selected subtitle</Trans></Button></div>}
        {status&&<p role="status" className="tsugi-subtitle-description">{status}</p>}
        <div className="tsugi-subtitle-footer-actions"><button type="button" className="tsugi-subtitle-text-button" disabled={busy} onClick={()=>{player.setSubtitle(null);onClose();}}><Trans>Disable subtitles</Trans></button><button type="button" className="tsugi-subtitle-text-button" disabled={busy} onClick={onClose}><Trans>Done</Trans></button></div>
      </div>
    </>}
  </div>;
}
