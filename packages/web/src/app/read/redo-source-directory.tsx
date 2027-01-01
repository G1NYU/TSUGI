import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { BrushRight, BrushPlus, BrushCheck, BrushMinus } from '@/components/tsugi-icons';
import { CompactSearch } from '@/components/shell/search-controls';
import type { EngineSource, EngineSourceInventory } from '@/lib/hosts/shell/reader-engines';
import { sourceLanguages, readerLanguageMatches, sourceMatchesFilters } from './source-metadata';
import { boundRedoSource, sourceSelection, type SavedRedoSource } from './redo-source-preferences';
import { SourceIcon } from './source-icon';
import { redoDirectoryHealth, type RedoHealthStatus } from './redo-directory-health';
import { localRedoHealthReceipts, REDO_HEALTH_CHANGED } from './redo-local-health';

import { readRequest, type RedoCommunityRegion } from '@/lib/hosts/shell/reading';
import { COMMUNITY_REGIONS, COMMUNITY_MIN_SAMPLES, communitySignalIndex, parseCommunitySearchSnapshot, rankCommunitySources, type CommunitySearchSnapshot } from './redo-community-signal';

export function RedoSourceLabel({ source }: { source?: EngineSource }) {
  return <>{source?.pageSupport === 'viewer-required' ? <Trans id="Native reading unavailable">Native reading unavailable</Trans> : source?.pageSupport === 'conditional-images' ? <Trans id="Some chapter images may not be supported">Some chapter images may not be supported</Trans> : <Trans id="Live status unknown">Live status unknown</Trans>}</>;
}

export function SavedRedoSourceRow({ saved, inventory, busy, onOpen, onRemove, languageLabel, status }: {
  saved: SavedRedoSource; inventory: EngineSourceInventory | null; busy: boolean; status?:RedoHealthStatus;
  onOpen: (source: EngineSource) => void; onRemove: () => void; languageLabel: (code:string)=>string;
}) {
  const source=boundRedoSource(inventory,saved);
  const unavailable=!!source&&status==='unavailable';
  return <div role="group" aria-label={source?.name??saved.name} data-ui="saved-redo-source-row" data-redo-source={saved.id} className="tsugi-read-row yomi-source-directory-row yomi-redo-source-row">
    <button className="yomi-source-directory-main rounded text-left" disabled={busy || !source || unavailable} onClick={()=>{if(source&&!unavailable)onOpen(source);}}>
      <SourceIcon/><span className="min-w-0 flex-1 text-left"><span className="yomi-source-directory-name">{source?.name ?? saved.name}</span>
        <span className="yomi-source-directory-meta"><span className="yomi-source-engine"><Trans id="Kotatsu">Kotatsu</Trans></span><span>{languageLabel(saved.lang)}</span>{source?.contentType&&<span>{source.contentType}</span>}</span>
        <span className="yomi-source-directory-meta">{unavailable?<Trans id="Native reading unavailable">Native reading unavailable</Trans>:source?status==='readable'?<Trans id="Recently read on this device">Recently read on this device</Trans>:<RedoSourceLabel source={source}/>:inventory?<Trans id="Source changed or unavailable. Review in Extensions.">Source changed or unavailable. Review in Extensions.</Trans>:<Trans id="Checking saved source">Checking saved source</Trans>}</span>
      </span><BrushRight aria-hidden className="shrink-0"/>
    </button>
    <div className="yomi-directory-row-tools"><button className="yomi-directory-icon" type="button" aria-label={t({id:"Remove source",message:"Remove source"})} title={t({id:"Remove source",message:"Remove source"})} disabled={busy} onClick={onRemove}><BrushMinus aria-hidden/></button></div>
  </div>;
}

export function RedoSourceDirectory({ inventory, busy, saved, onSave, onOpen, onRemove, onReload, error, enabledLanguages, languageLabel }: {
  inventory: EngineSourceInventory|null; busy:boolean; saved:SavedRedoSource[]|null;
  onSave:(source:EngineSource)=>void; onOpen:(source:EngineSource)=>void; onRemove:(row:SavedRedoSource)=>void; onReload:()=>void;
  error:string; enabledLanguages:readonly string[]; languageLabel:(code:string)=>string;
}) {
  const [query,setQuery]=React.useState('');
  const [lang,setLang]=React.useState('');
  const [showCandidates,setShowCandidates]=React.useState(false);
  const [showUnsupported,setShowUnsupported]=React.useState(false);
  const [page,setPage]=React.useState(0);
  const [communityRegion,setCommunityRegion]=React.useState<RedoCommunityRegion>('EU');
  const [community,setCommunity]=React.useState<CommunitySearchSnapshot|null>(null);
  const [communityBusy,setCommunityBusy]=React.useState(false);
  const [communityError,setCommunityError]=React.useState(false);
  const communityGeneration=React.useRef(0);
  React.useEffect(()=>()=>{communityGeneration.current++;},[]);
  React.useEffect(()=>{if(!community)return;const expiry=Math.min(community.generatedAt,community.fetchedAt)+86400;
    const timer=setTimeout(()=>setCommunity(null),Math.max(0,expiry*1000-Date.now()));return()=>clearTimeout(timer);},[community]);
  async function loadCommunity(){
    if(busy||communityBusy)return;
    const generation=++communityGeneration.current;
    setCommunityBusy(true);setCommunityError(false);
    try{const response=await readRequest({kind:'redo-community-scores',region:communityRegion,refresh:true});
      if(generation!==communityGeneration.current)return;
      setCommunity(parseCommunitySearchSnapshot(response,communityRegion,Math.floor(Date.now()/1000)));
      setShowCandidates(true);setShowUnsupported(false);setPage(0);
    }catch{if(generation===communityGeneration.current)setCommunityError(true);}
    finally{if(generation===communityGeneration.current)setCommunityBusy(false);}
  }
  const rows=(inventory?.nodes??[]).filter(row=>readerLanguageMatches(row.lang,enabledLanguages));
  const filtered=rows.filter(row=>sourceMatchesFilters({id:row.identity.id,name:row.name,lang:row.lang,supportsLatest:false},query,lang,''));
  const [healthEpoch,setHealthEpoch]=React.useState(0);
  React.useEffect(()=>{const changed=()=>setHealthEpoch(n=>n+1);window.addEventListener(REDO_HEALTH_CHANGED,changed);return()=>window.removeEventListener(REDO_HEALTH_CHANGED,changed);},[]);
  const receipts=React.useMemo(()=>localRedoHealthReceipts(inventory),[inventory,healthEpoch]);
  const {eligible,readable,unverified,unavailable,statuses}=redoDirectoryHealth(inventory,filtered,receipts,Date.now());
  const matching=showUnsupported?filtered:showCandidates?eligible:readable;
  const signals=communitySignalIndex(community,Math.floor(Date.now()/1000));
  const sorted=community?rankCommunitySources(matching,signals):matching.slice().sort((a,b)=>a.name.localeCompare(b.name));
  const size=40, pages=Math.max(1,Math.ceil(sorted.length/size)), current=Math.min(page,pages-1);
  return <section data-ui="redo-source-directory">
    <div className="yomi-extension-directory-head">
      <div className="tsugi-reading-filters yomi-extension-directory-search">
        <CompactSearch fieldClass="grow" aria-label={t({id:'Search Kotatsu sources',message:'Search Kotatsu sources'})} placeholder={t({id:'Search sources',message:'Search sources'})} value={query} maxLength={200} onChange={event=>{setQuery(event.target.value);setPage(0);}}/>
        {!enabledLanguages.length&&<select className="tsugi-read-input" aria-label={t({id:'Source language',message:'Source language'})} value={lang} onChange={event=>{setLang(event.target.value);setPage(0);}}><option value=""><Trans id="All languages">All languages</Trans></option>{sourceLanguages(rows).map(code=><option key={code} value={code}>{languageLabel(code)}</option>)}</select>}
      </div>
      {inventory&&<section aria-label={t({id:'Source reading health',message:'Source reading health'})} className="yomi-extension-directory-meta" data-ui="redo-health-summary">
        <strong data-health={readable.length?'verified':'unverified'} className="text-[--tsugi-ink]">{readable.length?<>{readable.length} <Trans id="sources recently read on this device">sources recently read on this device</Trans></>:<Trans id="No recent reading checks on this device.">No recent reading checks on this device.</Trans>}</strong>
        <p>{unavailable.length} <Trans id="sources unavailable for native reading">sources unavailable for native reading</Trans></p>
        <p>{unverified.length} <Trans id="eligible candidates, awaiting actual reading checks.">eligible candidates, awaiting actual reading checks.</Trans></p>
        <label className="flex items-center gap-2"><input type="checkbox" checked={showCandidates} disabled={showUnsupported} onChange={event=>{setShowCandidates(event.target.checked);setPage(0);}}/><Trans id="Show unverified candidates">Show unverified candidates</Trans></label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={showUnsupported} onChange={event=>{setShowUnsupported(event.target.checked);setPage(0);}}/><Trans id="Show unsupported sources">Show unsupported sources</Trans></label>
        <details className="basis-full yomi-community-ranking"><summary className="cursor-pointer text-sm font-medium"><Trans id="Community search ranking">Community search ranking</Trans></summary>
        <div className="flex flex-wrap items-center gap-2 mt-2">
          <label className="flex items-center gap-2 text-sm"><Trans id="Community region">Community region</Trans><select aria-label={t({id:'Community region',message:'Community region'})} className="tsugi-read-input" value={communityRegion} disabled={busy||communityBusy} onChange={event=>{const region=event.target.value as RedoCommunityRegion;if(!COMMUNITY_REGIONS.includes(region))return;communityGeneration.current++;setCommunityRegion(region);setCommunity(null);setCommunityError(false);setPage(0);}}>{COMMUNITY_REGIONS.map(region=><option key={region} value={region}>{region}</option>)}</select></label>
          <button type="button" className="tsugi-read-action" disabled={busy||communityBusy} onClick={()=>void loadCommunity()}>{communityBusy?<Trans id="Loading community search signals…">Loading community search signals…</Trans>:community?<Trans id="Refresh community search signals">Refresh community search signals</Trans>:<Trans id="Show community-ranked candidates">Show community-ranked candidates</Trans>}</button>
          {community&&<button type="button" className="tsugi-read-action" disabled={communityBusy} onClick={()=>{communityGeneration.current++;setCommunity(null);setPage(0);}}><Trans id="Hide community search signals">Hide community search signals</Trans></button>}
        </div>
        <p className="mt-1 text-xs text-[--tsugi-muted]"><Trans id="Optional public aggregate from Kotatsu Redo. Search stability only, not chapter readability. No account or reading history is sent.">Optional public aggregate from Kotatsu Redo. Search stability only, not chapter readability. No account or reading history is sent.</Trans></p>
        {communityError&&<p role="alert" className="text-sm"><Trans id="Community search signals are unavailable. Existing reading checks are unchanged.">Community search signals are unavailable. Existing reading checks are unchanged.</Trans></p>}
        {community&&<p role="status" className="text-xs text-[--tsugi-muted]"><Trans id="Community search signal">Community search signal</Trans> · {community.region} · {new Date(community.generatedAt*1000).toLocaleString()} {community.stale&&<Trans id="Cached results">Cached results</Trans>}</p>}
        </details>
        <p className="yomi-source-count" role="status">{matching.length} <Trans id="matching sources">matching sources</Trans></p>
      </section>}
      <p className="mb-3 text-xs text-[--tsugi-muted]"><Trans id="Your saved sources are retained. Only recent in-app reading checks establish readability.">Your saved sources are retained. Only recent in-app reading checks establish readability.</Trans></p>
    </div>
    {error&&<div role="alert" className="tsugi-read-error mb-3"><span>{error}</span> <button className="tsugi-read-action" disabled={busy} onClick={onReload}><Trans id="Retry">Retry</Trans></button></div>}
    {!inventory&&busy&&<p role="status" className="yomi-loading"><Trans id="Loading…">Loading…</Trans></p>}
    {sorted.slice(current*size,(current+1)*size).map(source=>{
      const status=statuses.get(source.identity.id);
      const selection=status!=='unavailable'?sourceSelection(inventory,source):null, old=saved?.find(row=>row.id===source.identity.id);
      const isSaved=!!old&&!!inventory&&boundRedoSource(inventory,old)===source;
      const signal=selection?signals.get(source.identity.id):undefined;
      const score=signal?`${Math.round(signal.stability*100)}/100`:'';
      const samples=signal?.samples??0;
      return <div key={source.identity.id} data-redo-discover={source.identity.id} className="tsugi-read-row yomi-source-directory-row yomi-redo-source-row">
        <button type="button" className="yomi-source-directory-main text-left" disabled={busy || !selection} onClick={()=>onOpen(source)}>
          <SourceIcon/><span className="min-w-0 flex-1 text-left"><span className="yomi-source-directory-name">{source.name}</span><span className="yomi-source-directory-meta"><span className="yomi-source-engine"><Trans id="Kotatsu">Kotatsu</Trans></span><span>{languageLabel(source.lang)}</span>{source.contentType&&<span>{source.contentType}</span>}</span><span className="yomi-source-directory-meta">{selection?(readable.includes(source)?<Trans id="Recently read on this device">Recently read on this device</Trans>:<RedoSourceLabel source={source}/>):<Trans id="Native reading unavailable">Native reading unavailable</Trans>}</span>{community&&selection&&<span className="yomi-source-directory-meta" data-community-search-signal={signal&&samples>=COMMUNITY_MIN_SAMPLES?'ranked':'unknown'}>{signal&&samples>=COMMUNITY_MIN_SAMPLES?<><Trans id="Community search score">Community search score</Trans> · {score} · <Trans id="{samples} search samples">{samples} search samples</Trans></>:signal?<><Trans id="Limited community search signal">Limited community search signal</Trans> · <Trans id="{samples} search samples">{samples} search samples</Trans></>:<Trans id="Community search signal unknown">Community search signal unknown</Trans>}</span>}</span><BrushRight aria-hidden className="shrink-0"/>
        </button>
        {isSaved&&old?<button type="button" className="tsugi-read-action" disabled={busy} onClick={()=>onRemove(old)}><BrushCheck aria-hidden/><Trans id="Remove source">Remove source</Trans></button>:<button type="button" className="tsugi-read-action" disabled={busy||!selection||!saved||status!=='readable'} onClick={()=>onSave(source)}><BrushPlus aria-hidden/>{old?<Trans id="Replace saved source">Replace saved source</Trans>:<Trans id="Add source">Add source</Trans>}</button>}
      </div>;
    })}
    {inventory&&(showCandidates||showUnsupported)&&!matching.length&&<p className="py-6 text-[--tsugi-muted]"><Trans id="No sources match these filters.">No sources match these filters.</Trans></p>}
    {pages>1&&<div className="mt-4 flex items-center justify-between"><button className="tsugi-read-action" disabled={!current} onClick={()=>setPage(current-1)}><Trans id="Previous">Previous</Trans></button><span>{current+1} / {pages}</span><button className="tsugi-read-action" disabled={current+1>=pages} onClick={()=>setPage(current+1)}><Trans id="Next">Next</Trans></button></div>}
  </section>;
}
