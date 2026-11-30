import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import type { AddonOption, AddonOptions, AddonStreamGroup } from '@/lib/hosts/shell/stremio';
import { VersionFrame } from './version-frame';
import { addonAudioTags,reportedAddonStreamTags } from '@/lib/hosts/shell/watch-stream-tags';

import { qualities,codecs,editions,qualityOf,codecOf,editionOf,preferredFormat,matchesPreferred,readPreferredVersion,readRememberedVersion,rememberSelectedVersion,clearContinuityPreference,writePreferredVersion,type VersionScope } from '@/lib/hosts/shell/watch-version-preference';

/** The same reviewed addon choices appear on the title and inside the player.
 * Rows carry only native review handles, never playback URLs. */
export function AddonVersionList({groups,sources,busy,resumeMs=0,switching=false,preferFor,onPick,onRetry}:{
  groups:AddonStreamGroup[];sources:{sourceId:number;name:string}[];busy:boolean;resumeMs?:number;switching?:boolean;
  preferFor?:VersionScope;
  onPick(group:AddonStreamGroup,options:AddonOptions,index:number,resume:boolean):void;
  onRetry?(sourceId:number):void;
}){
  const [provider,setProvider]=React.useState('all');
  const [quality,setQuality]=React.useState('all');
  const [codec,setCodec]=React.useState('all'),[edition,setEdition]=React.useState('all'),[playable,setPlayable]=React.useState(false);
  const [audio,setAudio]=React.useState('all'),[size,setSize]=React.useState('all'),[cacheStatus,setCacheStatus]=React.useState('all');
  const [limits,setLimits]=React.useState<Record<number,number>>({});
  const [moreFilters,setMoreFilters]=React.useState(false);
  const [,refreshPreference]=React.useReducer((n:number)=>n+1,0);
  const [preferenceError,setPreferenceError]=React.useState(false);
  const preference=preferFor?readPreferredVersion(preferFor):null;
  const remembered=preferFor?readRememberedVersion(preferFor):null;
  const continuity=preference??remembered;
  function savePreference(value:ReturnType<typeof preferredFormat>){
    if(!preferFor)return;
    const saved=value?writePreferredVersion(preferFor,value):clearContinuityPreference(preferFor);
    setPreferenceError(!saved);
    if(saved)refreshPreference();
  }
  function pick(group:AddonStreamGroup,result:AddonOptions,index:number,resume:boolean){
    const row=result.rows[index];
    if(preferFor&&row?.supported)rememberSelectedVersion(preferFor,group.sourceId,row);
    onPick(group,result,index,resume);
  }
  const chosen=groups.some(group=>String(group.sourceId)===provider)?provider:'all';
  const count=(group:AddonStreamGroup)=>group.options?.rows.length??0;
  const total=groups.reduce((sum,group)=>sum+count(group),0);
  const visible=chosen==='all'?groups:groups.filter(group=>String(group.sourceId)===chosen);
  // Parse a provider snapshot once. Filtering never rewrites its native review index.
  const indexed=React.useMemo(()=>new Map(groups.map(group=>[group.sourceId,(group.options?.rows??[]).map((row,index)=>({row,index,quality:qualityOf(row),codec:codecOf(row),edition:editionOf(row),tags:reportedAddonStreamTags(row)}))])),[groups]);
  const allEntries=React.useMemo(()=>Array.from(indexed.values()).flat(),[indexed]);
  const audioOptions=addonAudioTags.filter(tag=>allEntries.some(entry=>entry.tags.audio.includes(tag)));
  const hasSize=allEntries.some(entry=>entry.tags.size!==undefined),hasCache=allEntries.some(entry=>entry.tags.cache!==undefined);
  const selectedAudio=audioOptions.some(tag=>tag===audio)?audio:'all';
  const activeExtraCount=[codec!=='all',edition!=='all',selectedAudio!=='all',hasSize&&size!=='all',hasCache&&cacheStatus!=='all'].filter(Boolean).length;
  const rowsFor=(group:AddonStreamGroup)=>(indexed.get(group.sourceId)??[])
    .filter(entry=>(quality==='all'||(quality==='unknown'?!entry.quality:entry.quality===quality))&&(codec==='all'||entry.codec===codec)&&(edition==='all'||entry.edition===edition)&&(!playable||entry.row.supported)
      &&(selectedAudio==='all'||entry.tags.audio.some(tag=>tag===selectedAudio))&&(!hasSize||size==='all'||entry.tags.size===size)&&(!hasCache||cacheStatus==='all'||entry.tags.cache===cacheStatus));
  return <div className="tsugi-addon-version-list space-y-3">
    {continuity&&<div className="flex flex-wrap items-center justify-between gap-2" data-ui="watch-preferred-version">
      <span>{preference?<Trans>Preferred format:</Trans>:<Trans>Last selected stream:</Trans>} {sources.find(s=>s.sourceId===continuity.sourceId)?.name??t`Unavailable addon`}{(continuity.quality||continuity.codec||continuity.edition)&&<> · {[continuity.quality,continuity.codec,continuity.edition].filter(Boolean).join(' · ')}</>}</span>
      <button type="button" className="tsugi-read-action" disabled={busy} onClick={()=>savePreference(null)}><Trans>Clear preference</Trans></button>
    </div>}
    {preferFor&&<p className="text-xs text-[--muted]"><Trans>Your last series stream is remembered. Prefer a format to override it. Playback asks you to choose if the match is unavailable or ambiguous.</Trans></p>}
    {preferenceError&&<p role="alert"><Trans>Could not save your preferred format.</Trans></p>}
    {groups.length===0?<p><Trans>No enabled addon declares support for this video.</Trans></p>:<div className="flex flex-wrap items-end gap-3" data-ui="watch-version-filters" data-more-filters={moreFilters}>
      <label className="min-w-[8rem] flex-1"><Trans>Source provider</Trans>
        <select aria-label={t`Source provider`} className="tsugi-menu-select block w-full" value={chosen} onChange={e=>setProvider(e.target.value)}>
          <option value="all"><Trans>All sources</Trans> ({total})</option>
          {groups.map(group=><option key={group.sourceId} value={String(group.sourceId)}>{sources.find(s=>s.sourceId===group.sourceId)?.name??t`Unknown addon`} ({count(group)})</option>)}
        </select>
      </label>
      <label className="min-w-[8rem] flex-1"><Trans>Quality</Trans>
        <select aria-label={t`Quality filter`} className="tsugi-menu-select block w-full" value={quality} onChange={e=>setQuality(e.target.value)}>
          <option value="all"><Trans>All qualities</Trans></option>
          {qualities.map(value=><option key={value} value={value}>{value}</option>)}
          <option value="unknown"><Trans>Unspecified</Trans></option>
        </select>
      </label>
      <label data-extra-filter className="min-w-[8rem] flex-1"><Trans>Codec</Trans><select aria-label={t`Codec filter`} className="tsugi-menu-select block w-full" value={codec} onChange={e=>setCodec(e.target.value)}><option value="all"><Trans>All codecs</Trans></option>{codecs.map(value=><option key={value} value={value}>{value}</option>)}</select></label>
      <label data-extra-filter className="min-w-[8rem] flex-1"><Trans>Release</Trans><select aria-label={t`Release filter`} className="tsugi-menu-select block w-full" value={edition} onChange={e=>setEdition(e.target.value)}><option value="all"><Trans>All releases</Trans></option>{editions.map(value=><option key={value} value={value}>{value}</option>)}</select></label>
      {audioOptions.length>0&&<label data-extra-filter className="min-w-[8rem] flex-1"><Trans>Audio format</Trans><select aria-label={t`Audio format filter`} className="tsugi-menu-select block w-full" value={selectedAudio} onChange={e=>setAudio(e.target.value)}><option value="all"><Trans>All audio formats</Trans></option>{audioOptions.map(value=><option key={value} value={value}>{value}</option>)}</select></label>}
      {hasSize&&<label data-extra-filter className="min-w-[8rem] flex-1"><Trans>Reported size</Trans><select aria-label={t`File size filter`} className="tsugi-menu-select block w-full" value={size} onChange={e=>setSize(e.target.value)}><option value="all"><Trans>Any size</Trans></option><option value="under-1"><Trans>Under 1 GB</Trans></option><option value="1-to-5"><Trans>1 GB to under 5 GB</Trans></option><option value="5-to-15"><Trans>5 GB to under 15 GB</Trans></option><option value="15-plus"><Trans>15 GB or more</Trans></option></select></label>}
      {hasCache&&<label data-extra-filter className="min-w-[8rem] flex-1"><Trans>Provider cache</Trans><select aria-label={t`Provider cache filter`} className="tsugi-menu-select block w-full" value={cacheStatus} onChange={e=>setCacheStatus(e.target.value)}><option value="all"><Trans>Any cache status</Trans></option><option value="cached"><Trans>Reported cached</Trans></option><option value="uncached"><Trans>Reported uncached</Trans></option></select></label>}
      <button type="button" className="tsugi-read-action tsugi-stream-more-filters" aria-expanded={moreFilters} onClick={()=>setMoreFilters(value=>!value)}>{moreFilters?<Trans>Fewer filters</Trans>:<Trans>More filters</Trans>}{activeExtraCount>0&&<span> ({activeExtraCount})</span>}</button>
      <div className="flex basis-full flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2"><input type="checkbox" checked={playable} onChange={e=>setPlayable(e.target.checked)}/><Trans>Playable only</Trans></label>
        <span role="status">{visible.reduce((sum,group)=>sum+rowsFor(group).length,0)} <Trans>returned streams</Trans></span>
      </div>
      {(audioOptions.length>0||hasSize||hasCache)&&<p data-extra-filter className="basis-full text-xs text-[--muted]"><Trans>Audio, sizes and cache status are provider-reported, not independently verified.</Trans></p>}
    </div>}
    {visible.map(group=>{
      const result=group.options,rows=rowsFor(group),limit=limits[group.sourceId]??24;
      const sourceName=sources.find(s=>s.sourceId===group.sourceId)?.name;
      const filteredCount=rows.length,returnedCount=count(group);
      return <section key={group.sourceId} className="space-y-2" data-stream-source={group.sourceId}>
        <header className="flex flex-wrap items-center justify-between gap-3"><h5 className="font-medium flex items-center gap-3"><span aria-hidden="true" className="grid place-items-center size-9 rounded-lg bg-[--tsugi-wash] text-[--tsugi-ink] font-bold">{sourceName?.trim()[0]?.toUpperCase()??'?'}</span>{sourceName}</h5>{result&&<small className="text-[--muted] tabular-nums"><Trans>{filteredCount} of {returnedCount} streams</Trans></small>}</header>
        {!result||result.rows.length===0?<div className="space-y-2">
          {group.error==='unsupported-resource'?<p><Trans>This addon does not support this video identity.</Trans></p>:!result?<><p><Trans>This addon could not return streams. Other sources remain available.</Trans></p>
            {group.error==='network'?<small><Trans>Network request failed.</Trans></small>:group.error==='rate'?<small><Trans>Provider rate limit reached.</Trans></small>:group.error==='auth'?<small><Trans>Provider authorization failed.</Trans></small>:null}</>:<p><Trans>No streams returned.</Trans></p>}
          {onRetry&&group.error!=='unsupported-resource'&&<button type="button" className="tsugi-read-action" disabled={busy} onClick={()=>onRetry(group.sourceId)}><Trans>Retry provider</Trans></button>}
        </div>:rows.length===0?<p><Trans>No streams match these filters.</Trans></p>:<><ul className="space-y-2">{rows.slice(0,limit).map(({row,index})=><li key={index}>
          <VersionFrame><div className="tsugi-addon-version-row flex w-full items-start gap-3 p-3">
            <span className="tsugi-addon-version-copy min-w-0 flex-1">
              <strong data-ui="version-name" className="block whitespace-pre-wrap [overflow-wrap:anywhere]">{row.name}</strong>
              {row.detail&&<span data-ui="version-description" className="block whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{row.detail}</span>}
              <small className="block text-[--muted]">{row.supported?<Trans>Direct HTTPS</Trans>:row.reason==='proxy-headers'?<Trans>Proxy headers required</Trans>:row.reason==='invalid-media-url'?<Trans>Invalid media URL</Trans>:<Trans>Unsupported transport</Trans>}</small>
            </span>
            {row.supported&&<div className="tsugi-addon-version-actions flex flex-none flex-wrap gap-2">{preferFor&&preferredFormat(group.sourceId,row)&&<button className="tsugi-read-action" type="button" aria-pressed={!!preference&&matchesPreferred(preference,group.sourceId,row)} disabled={busy} onClick={()=>savePreference(preferredFormat(group.sourceId,row))}><Trans>Prefer format</Trans></button>}{resumeMs>0&&!switching&&<button className="tsugi-read-action tsugi-series-primary" type="button" disabled={busy} onClick={()=>pick(group,result,index,true)}><Trans>Resume</Trans></button>}
              <button className="tsugi-read-action" type="button" disabled={busy} onClick={()=>pick(group,result,index,switching)}>{switching?<Trans>Switch stream</Trans>:resumeMs>0?<Trans>Play from beginning</Trans>:<Trans>Play</Trans>}</button>
            </div>}
          </div></VersionFrame>
        </li>)}</ul>{rows.length>limit&&<button type="button" className="tsugi-read-action" onClick={()=>setLimits(old=>({...old,[group.sourceId]:limit+24}))}><Trans>Show more streams</Trans> ({rows.length-limit})</button>}</>}
      </section>;
    })}
  </div>;
}
