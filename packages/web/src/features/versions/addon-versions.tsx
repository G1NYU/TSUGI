import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import type { AddonOption, AddonOptions, AddonStreamGroup } from '@/lib/hosts/shell/stremio';
import { VersionFrame } from './version-frame';
import { AddonLogo } from '@/components/addon-logo';
import { isWatchMovie } from '@/lib/hosts/shell/watch-identities';
import { FiSearch,FiPlay,FiList,FiGrid } from 'react-icons/fi';
import { reportedStreamBadges,reportedHdr,streamBadgeLabel,streamBadgeSize,readStreamSelectorPreferences,writeStreamSelectorPreferences,parseStreamBadgeManifest,fetchStreamBadgeManifest,ELITE_BADGES_MANIFEST,MAX_BADGE_MANIFEST_BYTES,type StreamBadgeId,type StreamBadgeImages,type StreamSelectorPreferences } from '@/lib/hosts/shell/watch-stream-badges';
import { addonAudioTags,reportedAddonStreamTags } from '@/lib/hosts/shell/watch-stream-tags';

import { qualities,codecs,editions,qualityOf,codecOf,editionOf,preferredFormat,matchesPreferred,readPreferredVersion,readRememberedVersion,rememberSelectedVersion,clearContinuityPreference,writePreferredVersion,type VersionScope } from '@/lib/hosts/shell/watch-version-preference';

/** The same reviewed addon choices appear on the title and inside the player.
 * Rows carry only native review handles, never playback URLs. */
export function AddonVersionList({groups,sources,busy,resumeMs=0,switching=false,preferFor,context,loading=false,onPick,onRetry}:{
  groups:AddonStreamGroup[];sources:{sourceId:number;name:string;logo?:string}[];busy:boolean;resumeMs?:number;switching?:boolean;
  preferFor?:VersionScope;context?:React.ReactNode;loading?:boolean;
  onPick(group:AddonStreamGroup,options:AddonOptions,index:number,resume:boolean):void;
  onRetry?(sourceId:number):void;
}){
  const [provider,setProvider]=React.useState('all');
  const [quality,setQuality]=React.useState('all');
  const [codec,setCodec]=React.useState('all'),[edition,setEdition]=React.useState('all'),[playable,setPlayable]=React.useState(false);
  const [audio,setAudio]=React.useState('all'),[size,setSize]=React.useState('all'),[cacheStatus,setCacheStatus]=React.useState('all');
  const [limits,setLimits]=React.useState<Record<number,number>>({});
  const [moreFilters,setMoreFilters]=React.useState(false);
  const [hdr,setHdr]=React.useState('all'),[transport,setTransport]=React.useState('all');
  const [search,setSearch]=React.useState(''),[sort,setSort]=React.useState('addon');
  const [appearance,setAppearance]=React.useState(()=>readStreamSelectorPreferences(preferFor?.profileId));
  const appearanceRef=React.useRef(appearance);
  const [appearanceError,setAppearanceError]=React.useState(false);
  function updateAppearance(next:Partial<StreamSelectorPreferences>){
    const value={...appearanceRef.current,...next};
    appearanceRef.current=value;setAppearance(value);
    setAppearanceError(!writeStreamSelectorPreferences(preferFor?.profileId,value));
  }
  function resetFilters(){
    setProvider('all');setQuality('all');setCodec('all');setEdition('all');setPlayable(false);
    setAudio('all');setSize('all');setCacheStatus('all');setHdr('all');setTransport('all');setSearch('');setSort('addon');setLimits({});
  }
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
  const indexed=React.useMemo(()=>new Map(groups.map(group=>[group.sourceId,(group.options?.rows??[]).map((row,index)=>({row,index,quality:qualityOf(row),codec:codecOf(row),edition:editionOf(row),tags:reportedAddonStreamTags(row),badges:reportedStreamBadges(row)}))])),[groups]);
  const allEntries=React.useMemo(()=>Array.from(indexed.values()).flat(),[indexed]);
  const audioOptions=addonAudioTags.filter(tag=>allEntries.some(entry=>entry.tags.audio.includes(tag)));
  const hasSize=allEntries.some(entry=>entry.tags.size!==undefined),hasCache=allEntries.some(entry=>entry.tags.cache!==undefined);
  const selectedAudio=audioOptions.some(tag=>tag===audio)?audio:'all';
  const hdrOptions=Array.from(new Set(allEntries.flatMap(entry=>reportedHdr(entry.badges))));
  const selectedHdr=hdrOptions.some(tag=>tag===hdr)?hdr:'all';
  const activeExtraCount=[codec!=='all',edition!=='all',selectedHdr!=='all',transport!=='all',selectedAudio!=='all',hasSize&&size!=='all',hasCache&&cacheStatus!=='all'].filter(Boolean).length;
  const query=search.trim().toLocaleLowerCase();
  const rowsFor=(group:AddonStreamGroup)=>{const rows=(indexed.get(group.sourceId)??[])
    .filter(entry=>(quality==='all'||(quality==='unknown'?!entry.quality:entry.quality===quality))&&(codec==='all'||entry.codec===codec)&&(edition==='all'||entry.edition===edition)&&(!playable||entry.row.supported)
      &&(selectedAudio==='all'||entry.tags.audio.some(tag=>tag===selectedAudio))&&(!hasSize||size==='all'||entry.tags.size===size)&&(!hasCache||cacheStatus==='all'||entry.tags.cache===cacheStatus)
      &&(selectedHdr==='all'||entry.badges.some(tag=>tag===selectedHdr))
      &&(transport==='all'||(transport==='direct'?entry.row.supported:!entry.row.supported))
      &&(!query||(entry.row.name+'\n'+(entry.row.detail??'')).toLocaleLowerCase().includes(query)));
    const rank=(value:typeof rows[number])=>value.quality?qualities.indexOf(value.quality):qualities.length;
    return sort==='quality'?rows.sort((a,b)=>rank(a)-rank(b)||a.index-b.index):sort==='size'?rows.sort((a,b)=>(b.tags.sizeBytes??-1)-(a.tags.sizeBytes??-1)||a.index-b.index):rows;
  };
  const shown=visible.reduce((sum,group)=>sum+rowsFor(group).length,0);
  const ready=allEntries.filter(entry=>entry.row.supported).length;
  const preferred=continuity?visible.flatMap(group=>rowsFor(group).filter(entry=>matchesPreferred(continuity,group.sourceId,entry.row)).map(entry=>({group,entry}))):[];
  const featured=preferred.length===1?preferred[0]:visible.flatMap(group=>rowsFor(group).filter(entry=>entry.row.supported).map(entry=>({group,entry})))[0];
  const featuredResult=featured?.group.options;
  const featuredSource=sources.find(source=>source.sourceId===featured?.group.sourceId);
  const featuredName=featured?.entry.row.name.split('\n')[0]??'';
  return <div className="tsugi-addon-version-list tsugi-stream-selector" data-layout={appearance.layout}>
    <aside className="tsugi-stream-filter-rail">
    {context}
    <div className="tsugi-stream-availability"><span><strong>{total}</strong> <Trans>returned streams</Trans></span><span><strong>{ready}</strong> <Trans>supported transport</Trans></span></div>
    <div className="tsugi-stream-filter-heading"><h4><Trans>Filters</Trans></h4><button type="button" className="tsugi-watch-text-action" onClick={resetFilters}><Trans>Reset</Trans></button></div>
    <div className="tsugi-stream-filters" data-ui="watch-version-filters" data-more-filters={moreFilters}>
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
      {hdrOptions.length>0&&<label data-extra-filter className="min-w-0"><Trans>HDR format</Trans><select aria-label={t`HDR filter`} className="tsugi-menu-select block w-full" value={selectedHdr} onChange={e=>setHdr(e.target.value)}><option value="all"><Trans>Any HDR format</Trans></option>{hdrOptions.map(tag=><option key={tag} value={tag}>{streamBadgeLabel(tag)}</option>)}</select></label>}
      <label data-extra-filter className="min-w-0"><Trans>Transport</Trans><select aria-label={t`Transport filter`} className="tsugi-menu-select block w-full" value={transport} onChange={e=>setTransport(e.target.value)}><option value="all"><Trans>All transports</Trans></option><option value="direct"><Trans>Direct HTTPS</Trans></option><option value="other"><Trans>Other transport</Trans></option></select></label>
      <label data-extra-filter className="min-w-[8rem] flex-1"><Trans>Release</Trans><select aria-label={t`Release filter`} className="tsugi-menu-select block w-full" value={edition} onChange={e=>setEdition(e.target.value)}><option value="all"><Trans>All releases</Trans></option>{editions.map(value=><option key={value} value={value}>{value}</option>)}</select></label>
      {audioOptions.length>0&&<label data-extra-filter className="min-w-[8rem] flex-1"><Trans>Audio format</Trans><select aria-label={t`Audio format filter`} className="tsugi-menu-select block w-full" value={selectedAudio} onChange={e=>setAudio(e.target.value)}><option value="all"><Trans>All audio formats</Trans></option>{audioOptions.map(value=><option key={value} value={value}>{value}</option>)}</select></label>}
      {hasSize&&<label data-extra-filter className="min-w-[8rem] flex-1"><Trans>Reported size</Trans><select aria-label={t`File size filter`} className="tsugi-menu-select block w-full" value={size} onChange={e=>setSize(e.target.value)}><option value="all"><Trans>Any size</Trans></option><option value="under-1"><Trans>Under 1 GB</Trans></option><option value="1-to-5"><Trans>1 GB to under 5 GB</Trans></option><option value="5-to-15"><Trans>5 GB to under 15 GB</Trans></option><option value="15-plus"><Trans>15 GB or more</Trans></option></select></label>}
      {hasCache&&<label data-extra-filter className="min-w-[8rem] flex-1"><Trans>Provider cache</Trans><select aria-label={t`Provider cache filter`} className="tsugi-menu-select block w-full" value={cacheStatus} onChange={e=>setCacheStatus(e.target.value)}><option value="all"><Trans>Any cache status</Trans></option><option value="cached"><Trans>Reported cached</Trans></option><option value="uncached"><Trans>Reported uncached</Trans></option></select></label>}
      <button type="button" className="tsugi-read-action tsugi-stream-more-filters" aria-expanded={moreFilters} onClick={()=>setMoreFilters(value=>!value)}>{moreFilters?<Trans>Fewer filters</Trans>:<Trans>More filters</Trans>}{activeExtraCount>0&&<span> ({activeExtraCount})</span>}</button>
      <div className="flex basis-full flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2"><input type="checkbox" checked={playable} onChange={e=>setPlayable(e.target.checked)}/><Trans>Playable only</Trans></label>

      </div>
      {(audioOptions.length>0||hasSize||hasCache)&&<p data-extra-filter className="basis-full text-xs text-[--muted]"><Trans>Audio, sizes and cache status are provider-reported, not independently verified.</Trans></p>}
    </div>
    <StreamBadgePackControls preferences={appearance} onChange={updateAppearance} busy={busy}/>
    {appearanceError&&<p role="alert"><Trans>Could not save selector preferences.</Trans></p>}
    </aside>
    <div className="tsugi-stream-results">
      <div className="tsugi-stream-heading"><div><h3><Trans>Choose your stream</Trans></h3><p className="tsugi-watch-muted"><Trans>Original addon order by default</Trans></p></div>
      <div className="tsugi-stream-layout-switch" role="group" aria-label={t`Result layout`}><button type="button" className="tsugi-read-action" aria-pressed={appearance.layout==='formatter'} onClick={()=>updateAppearance({layout:'formatter'})}><FiList aria-hidden/><Trans>Original format</Trans></button><button type="button" className="tsugi-read-action" aria-pressed={appearance.layout==='details'} onClick={()=>updateAppearance({layout:'details'})}><FiGrid aria-hidden/><Trans>Details view</Trans></button></div></div>
    {continuity&&<div className="flex flex-wrap items-center justify-between gap-2" data-ui="watch-preferred-version">
      <span>{preference?<Trans>Preferred format:</Trans>:<Trans>Last selected stream:</Trans>} {sources.find(s=>s.sourceId===continuity.sourceId)?.name??t`Unavailable addon`}{(continuity.quality||continuity.codec||continuity.edition)&&<> · {[continuity.quality,continuity.codec,continuity.edition].filter(Boolean).join(' · ')}</>}</span>
      <button type="button" className="tsugi-read-action" disabled={busy} onClick={()=>savePreference(null)}><Trans>Clear preference</Trans></button>
    </div>}
    {preferFor&&!isWatchMovie(preferFor.mediaType)&&<p className="text-xs text-[--muted]"><Trans>Your last series stream is remembered. Prefer a format to override it. Playback asks you to choose if the match is unavailable or ambiguous.</Trans></p>}
    {preferenceError&&<p role="alert"><Trans>Could not save your preferred format.</Trans></p>}

      {featured&&featuredResult&&<section className="tsugi-stream-featured"><div className="min-w-0"><span className="tsugi-stream-feature-label">{preferred.length===1?<Trans>Matching preferred stream</Trans>:<Trans>First supported stream</Trans>}</span><strong className="tsugi-stream-feature-name"><Trans>Stream: {featuredName}</Trans></strong><p className="tsugi-watch-muted">{featuredSource?.name??t`Unknown addon`}{featured.entry.quality&&<> · {featured.entry.quality}</>}{featured.entry.tags.sizeBytes!==undefined&&<> · {streamBadgeSize(featured.entry.tags.sizeBytes)}</>}</p>{appearance.badges&&<StreamTechnicalBadges tags={featured.entry.badges} images={appearance.images}/>}</div>
        <button type="button" className="tsugi-read-action tsugi-series-primary" disabled={busy} onClick={()=>pick(featured.group,featuredResult,featured.entry.index,switching||resumeMs>0)}><FiPlay aria-hidden/>{switching?<Trans>Switch to highlighted stream</Trans>:resumeMs>0?<Trans>Resume highlighted stream</Trans>:<Trans>Play highlighted stream</Trans>}</button>
      </section>}
      <nav className="tsugi-stream-provider-tabs" aria-label={t`Source providers`}>
        <button type="button" aria-pressed={chosen==='all'} onClick={()=>setProvider('all')}><Trans>All sources</Trans><small>{total}</small></button>
        {groups.map(group=>{const source=sources.find(s=>s.sourceId===group.sourceId);return <button key={group.sourceId} type="button" aria-pressed={chosen===String(group.sourceId)} onClick={()=>setProvider(String(group.sourceId))}><AddonLogo logo={source?.logo}/>{source?.name??t`Unknown addon`}<small>{count(group)}</small></button>;})}
      </nav>
      <div className="tsugi-stream-result-toolbar">
        <label className="tsugi-stream-search"><FiSearch aria-hidden/><input type="search" aria-label={t`Search returned streams`} placeholder={t`Search streams`} value={search} onChange={event=>setSearch(event.target.value)} /></label>
        <span role="status" className="tsugi-watch-muted">{shown===1?<Trans>1 stream</Trans>:<Trans>{shown} streams</Trans>}</span>
        <label className="tsugi-stream-badge-toggle"><input type="checkbox" checked={appearance.badges} onChange={event=>updateAppearance({badges:event.target.checked})}/><Trans>Show technical badges</Trans></label>
        <label className="tsugi-stream-sort"><span className="sr-only"><Trans>Sort results</Trans></span><select className="tsugi-menu-select" aria-label={t`Sort results`} value={sort} onChange={event=>setSort(event.target.value)}><option value="addon"><Trans>Addon order</Trans></option><option value="quality"><Trans>Resolution within addon</Trans></option><option value="size"><Trans>Size within addon</Trans></option></select></label>
      </div>
      {groups.length===0&&!loading&&<p><Trans>No enabled addon declares support for this video.</Trans></p>}
    {visible.map(group=>{
      const result=group.options,rows=rowsFor(group),limit=limits[group.sourceId]??24;
      const source=sources.find(s=>s.sourceId===group.sourceId);
      const filteredCount=rows.length,returnedCount=count(group);
      return <section key={group.sourceId} className="space-y-2" data-stream-source={group.sourceId}>
        <header className="tsugi-stream-provider-header flex flex-wrap items-center justify-between gap-3"><h5 className="font-medium flex items-center gap-3"><AddonLogo logo={source?.logo}/>{source?.name??t`Unknown addon`}</h5>{result&&<small className="text-[--muted] tabular-nums"><Trans>{filteredCount} of {returnedCount} streams</Trans></small>}</header>
        {!result||result.rows.length===0?<div className="space-y-2">
          {group.error==='unsupported-resource'?<p><Trans>This addon does not support this video identity.</Trans></p>:!result?<><p><Trans>This addon could not return streams. Other sources remain available.</Trans></p>
            {group.error==='network'?<small><Trans>Network request failed.</Trans></small>:group.error==='rate'?<small><Trans>Provider rate limit reached.</Trans></small>:group.error==='auth'?<small><Trans>Provider authorization failed.</Trans></small>:null}</>:<p><Trans>No streams returned.</Trans></p>}
          {onRetry&&group.error!=='unsupported-resource'&&<button type="button" className="tsugi-read-action" disabled={busy} onClick={()=>onRetry(group.sourceId)}><Trans>Retry provider</Trans></button>}
        </div>:rows.length===0?<p><Trans>No streams match these filters.</Trans></p>:<><ul className="space-y-2">{rows.slice(0,limit).map(({row,index,quality,codec,badges,tags})=>{const structured=appearance.layout==='details'&&!!(quality||codec||tags.sizeBytes!==undefined||tags.audio.length||reportedHdr(badges).length);
          return <li key={index}>
          <VersionFrame className="tsugi-stream-row-frame" data-featured={!!featured&&featured.group.sourceId===group.sourceId&&featured.entry.index===index||undefined}><div className="tsugi-addon-version-row flex w-full items-start gap-3 p-3" data-structured={structured||undefined}>
            <div className="tsugi-addon-version-copy min-w-0 flex-1">
              <strong data-ui="version-name" className="block whitespace-pre-wrap [overflow-wrap:anywhere]">{row.name}</strong>
              {row.detail&&<span data-ui="version-description" className="block whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{row.detail}</span>}
              <small className="block text-[--muted]">{row.supported?<Trans>Direct HTTPS</Trans>:row.reason==='proxy-headers'?<Trans>Proxy headers required</Trans>:row.reason==='invalid-media-url'?<Trans>Invalid media URL</Trans>:<Trans>Unsupported transport</Trans>}</small>
              {appearance.badges&&<StreamTechnicalBadges tags={badges} images={appearance.images}/>}
            </div>
            {structured&&<dl className="tsugi-stream-technical-columns"><div><dt><Trans>Video</Trans></dt><dd>{quality??'—'}</dd><dd>{[codec,...reportedHdr(badges).map(streamBadgeLabel)].filter(Boolean).join(' · ')}</dd></div><div><dt><Trans>Reported size</Trans></dt><dd>{streamBadgeSize(tags.sizeBytes)??'—'}</dd></div><div><dt><Trans>Audio</Trans></dt><dd>{tags.audio.join(' · ')||'—'}</dd></div></dl>}
            {row.supported&&<div className="tsugi-addon-version-actions flex flex-none flex-wrap gap-2">{preferFor&&preferredFormat(group.sourceId,row)&&<button className="tsugi-read-action" type="button" aria-pressed={!!preference&&matchesPreferred(preference,group.sourceId,row)} disabled={busy} onClick={()=>savePreference(preferredFormat(group.sourceId,row))}><Trans>Prefer format</Trans></button>}{resumeMs>0&&!switching&&<button className="tsugi-read-action tsugi-series-primary" type="button" disabled={busy} onClick={()=>pick(group,result,index,true)}><Trans>Resume</Trans></button>}
              <button className="tsugi-read-action" type="button" disabled={busy} onClick={()=>pick(group,result,index,switching)}>{switching?<Trans>Switch stream</Trans>:resumeMs>0?<Trans>Play from beginning</Trans>:<Trans>Play</Trans>}</button>
            </div>}
          </div></VersionFrame>
        </li>;})}</ul>{rows.length>limit&&<button type="button" className="tsugi-read-action" onClick={()=>setLimits(old=>({...old,[group.sourceId]:limit+24}))}><Trans>Show more streams</Trans> ({rows.length-limit})</button>}</>}
      </section>;
    })}
    </div>
  </div>;
}

function StreamTechnicalBadges({tags,images}:{tags:StreamBadgeId[];images:StreamBadgeImages}){
  if(!tags.length)return null;
  return <span className="tsugi-stream-tech-badges" data-ui="stream-technical-badges">{tags.map(tag=><StreamTechnicalBadge key={tag} label={streamBadgeLabel(tag)} url={images[tag]}/>)}</span>;
}
function StreamTechnicalBadge({label,url}:{label:string;url?:string}){
  const [failed,setFailed]=React.useState<string>();
  const [loaded,setLoaded]=React.useState<string>();
  return <span className="tsugi-stream-tech-badge" data-image-loaded={!!url&&loaded===url&&failed!==url||undefined} title={label}>{url&&failed!==url&&<img src={url} alt="" decoding="async" loading="lazy" crossOrigin="anonymous" referrerPolicy="no-referrer" onLoad={()=>setLoaded(url)} onError={()=>setFailed(url)}/>}<span>{label}</span></span>;
}
function StreamBadgePackControls({preferences,onChange,busy}:{preferences:StreamSelectorPreferences;onChange:(value:Partial<StreamSelectorPreferences>)=>void;busy:boolean}){
  const [url,setUrl]=React.useState(ELITE_BADGES_MANIFEST);
  const [working,setWorking]=React.useState(false),[error,setError]=React.useState(false);
  const [notice,setNotice]=React.useState(false);
  const controller=React.useRef<AbortController|null>(null);
  const mounted=React.useRef(false);
  React.useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;controller.current?.abort();};},[]);
  const count=Object.keys(preferences.images).length;
  async function importPack(file?:File){
    if(working||busy)return;
    const abort=new AbortController();controller.current=abort;
    setWorking(true);setError(false);setNotice(false);
    const timeout=setTimeout(()=>abort.abort(),12000);
    try{
      const images=file?file.size<=MAX_BADGE_MANIFEST_BYTES?parseStreamBadgeManifest(await file.text()):null:await fetchStreamBadgeManifest(url,abort.signal);
      if(!images)throw new Error('badge-manifest');
      if(!abort.signal.aborted&&mounted.current){onChange({images,badges:true});setNotice(true);}
    }catch{if(mounted.current)setError(true);}
    finally{clearTimeout(timeout);if(controller.current===abort)controller.current=null;if(mounted.current)setWorking(false);}
  }
  return <details className="tsugi-stream-badge-settings">
    <summary><Trans>Badge packs</Trans></summary>
    <p className="tsugi-watch-muted"><Trans>Optional badges use explicit provider-reported tags. Original formatter text is always preserved.</Trans></p>
    <label className="tsugi-stream-manifest-label"><Trans>Badge pack URL</Trans><input type="url" aria-label={t`Badge pack URL`} value={url} disabled={working} onChange={event=>setUrl(event.target.value)}/></label>
    <button className="tsugi-read-action" type="button" disabled={working||busy} onClick={()=>void importPack()}><Trans>Import badge pack</Trans></button>
    <label className="tsugi-stream-manifest-label"><Trans>Or import a JSON file</Trans><input type="file" aria-label={t`Import badge JSON file`} accept=".json,application/json" disabled={working||busy} onChange={event=>{const file=event.target.files?.[0];event.target.value='';if(file)void importPack(file);}}/></label>
    <p className="tsugi-watch-muted"><Trans>Known technical tags and public GitHub raster images only. Other rules are ignored. Images are requested only when badges are enabled.</Trans></p>
    {count>0&&<div><p><Trans>{count} imported badge images</Trans></p><button type="button" className="tsugi-read-action" disabled={working} onClick={()=>{onChange({images:{}});setNotice(false);}}><Trans>Remove imported images</Trans></button></div>}
    {notice&&<p role="status"><Trans>Badge pack imported.</Trans></p>}{error&&<p role="alert"><Trans>Could not import a compatible badge pack. Try a local JSON file.</Trans></p>}
    <a href="https://github.com/leonevz/Elite-Badges" target="_blank" rel="noreferrer"><Trans>Elite Badges by LeoneVZ</Trans></a>
  </details>;
}
