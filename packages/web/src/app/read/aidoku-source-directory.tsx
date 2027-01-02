import { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { BrushBookmark, BrushCheck, BrushRefresh } from '@/components/tsugi-icons';
import { CompactSearch } from '@/components/shell/search-controls';
import { appBridge } from '@/lib/hosts/shell/bridge';
import { readRequest, type AidokuDirectoryRequest, type AidokuRepository, type AidokuSourceKey } from '@/lib/hosts/shell/reading';
import { readerLanguageMatches, sourceLanguages } from './source-metadata';
import { SourceIcon } from './source-icon';

type AidokuSource = AidokuSourceKey & {sourceBinding:string;repositoryIndexSha256:string;name:string;version:number;languages:string[];contentRating:0|1|2;minAppVersion:string|null;sourceHost:string;capability:'directory-only'|'manifest-verified'|'fixture-verified';saved:boolean;reviewRequired:boolean};
type AidokuHeld = AidokuSourceKey & {savedVersion:number;sourceBinding:string;reason:'identity-changed'|'source-missing'|'repo-unavailable'};
type AidokuRepo = {repository:AidokuRepository;name:string;indexSha256:string;sourceCount:number;origin:'bundled'|'refreshed'};
type AidokuDirectory = {engine:'aidoku';items:AidokuSource[];revision:string;repositories:AidokuRepo[];heldSources:AidokuHeld[];legacyRecoveryAvailable:boolean;refresh:'explicit';refreshOutcome?:'updated'|'unchanged'};
const REPO_ORDER:readonly AidokuRepository[]=['community','amqx','popmango'];
const repoName=(repo:AidokuRepository)=>repo==='community'?'Community':repo==='amqx'?'AMQX':'PoppingMango';
const exactKey=(item:AidokuSourceKey)=>`${item.repository}:${item.id}`;

const utf8=new TextEncoder();
const safeText=(x:unknown,max:number):x is string=>typeof x==='string'&&x.length>0&&x.length<=max&&utf8.encode(x).length<=max&&!/\p{Cc}/u.test(x);
const sourceId=(x:unknown):x is string=>safeText(x,96)&&/^[a-z0-9._-]+$/.test(x)&&x.includes('.');
const repository=(x:unknown):x is AidokuRepository=>typeof x==='string'&&REPO_ORDER.includes(x as AidokuRepository);
const hex64=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uint=(x:unknown):x is number=>typeof x==='number'&&Number.isInteger(x)&&x>0&&x<=0xffffffff;
const record=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const host=(x:unknown):x is string=>safeText(x,253)&&/^[a-z0-9._-]+\.?$/i.test(x)&&!/^\d+(?:\.\d+){3}$/.test(x);
function checkedAidokuDirectory(value:unknown):AidokuDirectory {
  const invalid=()=>Error('Invalid Aidoku directory');
  if(!record(value)||value.engine!=='aidoku'||!hex64(value.revision)||value.runtime!=='not-admitted'||value.liveVerified!==0||value.refresh!=='explicit'||(value.refreshOutcome!==undefined&&value.refreshOutcome!=='updated'&&value.refreshOutcome!=='unchanged')||typeof value.legacyRecoveryAvailable!=='boolean'||!Array.isArray(value.repositories)||value.repositories.length!==3||!value.repositories.every((r:unknown)=>record(r)&&repository(r.repository)&&safeText(r.name,128)&&hex64(r.indexSha256)&&uint(r.sourceCount)&&r.sourceCount<=4096&&(r.origin==='bundled'||r.origin==='refreshed')))throw invalid();
  const repos=value.repositories as AidokuRepo[], repoRows=new Map(repos.map(r=>[r.repository,r]));
  if(repoRows.size!==3||!REPO_ORDER.every(repo=>repoRows.has(repo)))throw invalid();
  if(!Array.isArray(value.items)||value.items.length>4096||!value.items.every((r:unknown)=>record(r)&&repository(r.repository)&&sourceId(r.id)&&hex64(r.sourceBinding)&&r.repositoryIndexSha256===repoRows.get(r.repository)?.indexSha256&&safeText(r.name,128)&&uint(r.version)&&Array.isArray(r.languages)&&r.languages.length>0&&r.languages.length<=128&&r.languages.every(l=>safeText(l,32))&&(r.contentRating===0||r.contentRating===1||r.contentRating===2)&&(r.minAppVersion===null||safeText(r.minAppVersion,32))&&host(r.sourceHost)&&(r.capability==='directory-only'||r.capability==='manifest-verified'||r.capability==='fixture-verified')&&typeof r.saved==='boolean'&&typeof r.reviewRequired==='boolean'&&(!r.reviewRequired||r.saved)))throw invalid();
  const items=value.items as AidokuSource[], rows=new Map(items.map(r=>[exactKey(r),r]));
  if(rows.size!==items.length||repos.some(repo=>items.filter(item=>item.repository===repo.repository).length!==repo.sourceCount))throw invalid();
  const held=value.heldSources;
  if(!Array.isArray(held)||held.length>4096||!held.every((r:unknown)=>record(r)&&repository(r.repository)&&sourceId(r.id)&&hex64(r.sourceBinding)&&uint(r.savedVersion)&&(r.reason==='identity-changed'||r.reason==='source-missing'||r.reason==='repo-unavailable')))throw invalid();
  const heldSources=held as AidokuHeld[], heldRows=new Map(heldSources.map(r=>[exactKey(r),r]));
  if(heldRows.size!==heldSources.length||heldSources.some(r=>{const row=rows.get(exactKey(r));return r.reason==='identity-changed'?!row?.saved||!row.reviewRequired||row.sourceBinding===r.sourceBinding:!!row;})||items.some(r=>r.reviewRequired&&heldRows.get(exactKey(r))?.reason!=='identity-changed'))throw invalid();
  return {engine:'aidoku',revision:value.revision,items,repositories:repos,heldSources,legacyRecoveryAvailable:value.legacyRecoveryAvailable,refresh:value.refresh,refreshOutcome:value.refreshOutcome as AidokuDirectory['refreshOutcome']};
}

// Package hashes identify preferences only. No package code is bundled or executed.
const aidokuCandidates=[
  {id:'en.atsumaru',name:'Atsumaru',version:5,sourceBinding:'eafc46b0e861d2cda0d9992d37b931d51dd782788871e6b74af207d0a1ebe310'},
  {id:'en.baetoon',name:'BaeToon',version:1,sourceBinding:'42dd2151b88c75cab8c575c3e31c8eab9bede1aa1abe1f2431359de8a64c02f1'},
  {id:'en.mangak',name:'MangaK',version:2,sourceBinding:'8414618b565bbcb3a4bc1f5ee41a48c15421b0cd0fc27d855d76422560115df8'},
];

export async function aidokuMatchCandidates(){
  if(!appBridge()?.nativeAidokuDirectory)return aidokuCandidates.map(row=>({...row,repository:'community',languages:['en']}));
  const directory=checkedAidokuDirectory(await readRequest({kind:'aidoku',request:{kind:'directory'}}));
  return directory.items.filter(row=>row.saved&&!row.reviewRequired);
}


export function AidokuSourceDirectory({languageLabel,enabledLanguages}:{languageLabel:(code:string)=>string;enabledLanguages:readonly string[]}) {
  if(appBridge()?.nativeAidokuDirectory)return <NativeAidokuDirectory languageLabel={languageLabel} enabledLanguages={enabledLanguages}/>;
  return <section data-ui="aidoku-source-directory">
    <p><Trans id="Aidoku offline status">You can pick a preferred source on an imported title. Live search and chapters are unavailable in this build.</Trans></p>
    {readerLanguageMatches('en',enabledLanguages)&&aidokuCandidates.map(row=><div key={row.id} className="tsugi-read-row">{row.name} · {languageLabel('en')} · v{row.version}</div>)}
  </section>;
}

function NativeAidokuDirectory({languageLabel,enabledLanguages}:{languageLabel:(code:string)=>string;enabledLanguages:readonly string[]}) {
  const [inventory,setInventory]=useState<AidokuDirectory|null>(null);
  const [showCandidates,setShowCandidates]=useState(false);
  const [query,setQuery]=useState('');
  const [language,setLanguage]=useState('');
  const [repo,setRepo]=useState<AidokuRepository|'preferred'|'all'>('preferred');
  const [page,setPage]=useState(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [refreshStatus,setRefreshStatus]=useState('');
  const generation=useRef(0);
  const request = async (action:AidokuDirectoryRequest={kind:'directory'}) => {
    const seq=++generation.current;
    setBusy(true);setError('');
    try {
      if(action.kind!=='directory') await readRequest<AidokuDirectory>({kind:'aidoku',request:action});
      const result=checkedAidokuDirectory(await readRequest<unknown>({kind:'aidoku',request:{kind:'directory'}}));
      if(seq===generation.current)setInventory(result);
    } catch {if(seq===generation.current)setError(t({id:'Aidoku directory is unavailable on this device.',message:'Aidoku directory is unavailable on this device.'}));}
    finally{if(seq===generation.current)setBusy(false);}
  };
  useEffect(()=>{void request();return()=>{generation.current++;};},[]);
  async function refreshRepositories(){
    if(busy||!inventory)return;
    const seq=++generation.current;setBusy(true);setError('');setRefreshStatus('');
    let last=inventory;const failed:AidokuRepository[]=[];let updated=0;
    try{
      for(const repository of REPO_ORDER){
        if(seq!==generation.current)return;
        const existing=last.repositories.find(row=>row.repository===repository);if(!existing){failed.push(repository);continue;}
        try{const response=checkedAidokuDirectory(await readRequest<unknown>({kind:'aidoku',request:{kind:'refresh-repository',repository,expectedIndexSha256:existing.indexSha256}}));
          if(seq!==generation.current)return;last=response;setInventory(last);if(response.refreshOutcome==='updated')updated++;
        }catch{if(seq!==generation.current)return;failed.push(repository);}
      }
      if(seq===generation.current){setPage(0);setRefreshStatus(updated? t({id:'Repository lists updated.',message:'Repository lists updated.'}):t({id:'Repository check complete.',message:'Repository check complete.'}));if(failed.length)setError(t({id:'Repository refresh failed: {names}. Previous validated listings are retained.',message:`Repository refresh failed: ${failed.map(repoName).join(', ')}. Previous validated listings are retained.`}));}
    }finally{if(seq===generation.current)setBusy(false);}
  }

  const rows=useMemo(()=> inventory?.items.filter(item=>item.languages.some(lang=>readerLanguageMatches(lang,enabledLanguages)))??[],[inventory,enabledLanguages]);
  const matching=rows.filter(item=>!item.reviewRequired&&(showCandidates||item.saved)&&(!language||item.languages.includes(language))&&(!query.trim()||[item.name,item.sourceHost,item.id].some(x=>x.toLowerCase().includes(query.trim().toLowerCase()))));
  const preferred=useMemo(()=>{const chosen=new Map<string,AidokuSource>();for(const item of matching.slice().sort((a,b)=>REPO_ORDER.indexOf(a.repository)-REPO_ORDER.indexOf(b.repository)))if(!chosen.has(item.id))chosen.set(item.id,item);return new Set([...chosen.values()].map(exactKey));},[matching]);
  const shown=matching.filter(item=>repo==='all'||(repo==='preferred'?(item.saved||preferred.has(exactKey(item))):item.repository===repo));
  const sorted=shown.slice().sort((a,b)=>a.name.localeCompare(b.name)||REPO_ORDER.indexOf(a.repository)-REPO_ORDER.indexOf(b.repository));
  const alternateCounts=useMemo(()=>{const map=new Map<string,number>();for(const item of inventory?.items??[])map.set(item.id,(map.get(item.id)??0)+1);return map;},[inventory]);
  const availableLanguages=sourceLanguages(rows.flatMap(r=>r.languages.map(lang=>({id:exactKey(r),name:r.name,lang,supportsLatest:false}))));
  const size=40,pages=Math.max(1,Math.ceil(sorted.length/size)),current=Math.min(page,pages-1);
  return <section data-ui="aidoku-source-directory">
    <div className="yomi-extension-directory-head">
      <div className="tsugi-reading-filters yomi-extension-directory-search">
        <CompactSearch fieldClass="grow" aria-label={t({id:'Search Aidoku sources',message:'Search Aidoku sources'})} placeholder={t({id:'Search sources',message:'Search sources'})} value={query} maxLength={200} onChange={event=>{setQuery(event.target.value);setPage(0);}}/>
        <button type="button" className="tsugi-read-action" disabled={busy||!inventory} onClick={()=>void refreshRepositories()}><BrushRefresh aria-hidden/><Trans id="Refresh repositories">Refresh repositories</Trans></button>
        <select className="tsugi-read-input" aria-label={t({id:'Aidoku repository',message:'Aidoku repository'})} value={repo} onChange={event=>{setRepo(event.target.value as typeof repo);setPage(0);}}><option value="preferred"><Trans id="Preferred repositories">Preferred repositories</Trans></option><option value="all"><Trans id="All repositories">All repositories</Trans></option>{REPO_ORDER.map(id=><option key={id} value={id}>{repoName(id)}</option>)}</select>
        {!enabledLanguages.length&&<select className="tsugi-read-input" aria-label={t({id:'Source language',message:'Source language'})} value={language} onChange={event=>{setLanguage(event.target.value);setPage(0);}}><option value=""><Trans id="All languages">All languages</Trans></option>{availableLanguages.map(code=><option key={code} value={code}>{languageLabel(code)}</option>)}</select>}
      </div>
      {inventory&&<div className="yomi-extension-directory-meta" data-ui="aidoku-health-summary">
        <strong className="text-[--tsugi-ink]"><Trans id="No verified readable sources yet.">No verified readable sources yet.</Trans></strong>
        <p>{inventory.items.length} <Trans id="package listings">package listings</Trans> · {alternateCounts.size} <Trans id="distinct source IDs">distinct source IDs</Trans></p>
        <label className="flex items-center gap-2"><input type="checkbox" checked={showCandidates} onChange={event=>{setShowCandidates(event.target.checked);setPage(0);}}/><Trans id="Inspect unverified candidates">Inspect unverified candidates</Trans></label>
        <p className="yomi-source-count" role="status">{shown.length} <Trans id="matching sources">matching sources</Trans></p>
      </div>}
      <p className="mb-3 text-xs text-[--tsugi-muted]"><Trans id="Refresh the official source lists when needed. Shortlisting does not install extensions or enable unverified reading.">Refresh the official source lists when needed. Shortlisting does not install extensions or enable unverified reading.</Trans></p>
    </div>
    {refreshStatus&&<p role="status" className="mb-3 text-xs text-[--tsugi-muted]">{refreshStatus}</p>}
    {inventory?.legacyRecoveryAvailable&&<p className="mb-3 text-xs text-[--tsugi-muted]"><Trans id="Earlier local Aidoku test selections are retained. Save them again from their exact repository to use the new directory.">Earlier local Aidoku test selections are retained. Save them again from their exact repository to use the new directory.</Trans></p>}
    {inventory?.heldSources?.length ? <div className="tsugi-read-error mb-3" role="status"><strong><Trans id="Saved sources need review">Saved sources need review</Trans></strong><p><Trans id="Changed source identities are never silently replaced. Remove a held entry before saving its current version.">Changed source identities are never silently replaced. Remove a held entry before saving its current version.</Trans></p>{inventory.heldSources.map(item=><div key={exactKey(item)} className="flex items-center justify-between gap-2 py-2"><span>{repoName(item.repository)} · {item.id} · v{item.savedVersion} · {item.reason==='source-missing'?<Trans id="No longer listed">No longer listed</Trans>:item.reason==='repo-unavailable'?<Trans id="Repository unavailable">Repository unavailable</Trans>:<Trans id="Identity changed">Identity changed</Trans>}</span><button type="button" className="tsugi-read-action" disabled={busy} onClick={()=>void request({kind:'remove-source',source:{repository:item.repository,id:item.id},expectedBinding:item.sourceBinding})}><Trans id="Remove from shortlist">Remove from shortlist</Trans></button></div>)}</div> : null}
    {busy&&!inventory&&<p role="status" className="yomi-loading"><Trans id="Loading…">Loading…</Trans></p>}
    {error&&<div role="alert" className="tsugi-read-error mb-3"><span>{error}</span> <button type="button" className="tsugi-read-action" disabled={busy} onClick={()=>void request()}><BrushRefresh aria-hidden/><Trans id="Retry">Retry</Trans></button></div>}
    {sorted.slice(current*size,(current+1)*size).map(source=><div key={exactKey(source)} data-aidoku-source={exactKey(source)} className="tsugi-read-row yomi-source-directory-row yomi-redo-source-row">
      <div className="yomi-source-directory-main text-left"><SourceIcon/><span className="min-w-0 flex-1 text-left"><span className="yomi-source-directory-name">{source.name}</span><span className="yomi-source-directory-meta"><span className="yomi-source-engine">{repoName(source.repository)}</span><span>{source.languages.map(languageLabel).join(', ')}</span><span>v{source.version}</span>{repo==='preferred'&&(alternateCounts.get(source.id)??0)>1&&<span>{(alternateCounts.get(source.id)??1)-1} <Trans id="alternate repository listings">alternate repository listings</Trans></span>}</span><span className="yomi-source-directory-meta">{source.reviewRequired&&<span className="text-[--tsugi-ink]"><Trans id="Saved source has changed · Review required">Saved source has changed · Review required</Trans></span>}{source.capability==='fixture-verified'?<Trans id="Controlled image decode passed · Live reading unverified">Controlled image decode passed · Live reading unverified</Trans>:source.capability==='manifest-verified'?<Trans id="Chapter manifest tested · Image decoding unverified">Chapter manifest tested · Image decoding unverified</Trans>:<Trans id="Reading not verified">Reading not verified</Trans>}</span></span></div>
      <button type="button" className="tsugi-read-action" disabled={busy} onClick={()=>void request({kind:source.saved?'remove-source':'save-source',source:{repository:source.repository,id:source.id},expectedBinding:source.sourceBinding})}>{source.saved?<><BrushCheck aria-hidden/><Trans id="Remove from shortlist">Remove from shortlist</Trans></>:<><BrushBookmark aria-hidden/><Trans id="Save candidate">Save candidate</Trans></>}</button>
    </div>)}
    {inventory&&showCandidates&&!shown.length&&<p className="py-6 text-[--tsugi-muted]"><Trans id="No sources match these filters.">No sources match these filters.</Trans></p>}
    {pages>1&&<div className="mt-4 flex items-center justify-between"><button className="tsugi-read-action" disabled={!current} onClick={()=>setPage(current-1)}><Trans id="Previous">Previous</Trans></button><span>{current+1} / {pages}</span><button className="tsugi-read-action" disabled={current+1>=pages} onClick={()=>setPage(current+1)}><Trans id="Next">Next</Trans></button></div>}
  </section>;
}
