import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { BrushRight, BrushPlus, BrushCheck, BrushMinus } from '@/components/tsugi-icons';
import { CompactSearch } from '@/components/shell/search-controls';
import type { EngineSource, EngineSourceInventory } from '@/lib/hosts/shell/reader-engines';
import { sourceLanguages, readerLanguageMatches, sourceMatchesFilters } from './source-metadata';
import { currentRedoSource, sourceSelection, type SavedRedoSource } from './redo-source-preferences';
import { SourceIcon } from './source-icon';

export function RedoSourceLabel({ source }: { source?: EngineSource }) {
  return <>{source?.pageSupport === 'viewer-required' ? <Trans id="Chapter uses website viewer">Chapter uses website viewer</Trans> : source?.pageSupport === 'conditional-images' ? <Trans id="Some chapter images may not be supported">Some chapter images may not be supported</Trans> : <Trans id="Live status unknown">Live status unknown</Trans>}</>;
}

export function SavedRedoSourceRow({ saved, inventory, busy, onOpen, onRemove, languageLabel }: {
  saved: SavedRedoSource; inventory: EngineSourceInventory | null; busy: boolean;
  onOpen: (source: EngineSource) => void; onRemove: () => void; languageLabel: (code:string)=>string;
}) {
  const source=currentRedoSource(inventory,saved);
  return <div role="group" aria-label={source?.name??saved.name} data-ui="saved-redo-source-row" data-redo-source={saved.id} className="tsugi-read-row yomi-source-directory-row yomi-redo-source-row">
    <button className="yomi-source-directory-main rounded text-left" disabled={busy || !source} onClick={()=>{if(source)onOpen(source);}}>
      <SourceIcon/><span className="min-w-0 flex-1 text-left"><span className="yomi-source-directory-name">{source?.name ?? saved.name}</span>
        <span className="yomi-source-directory-meta"><span className="yomi-source-engine"><Trans id="Kotatsu">Kotatsu</Trans></span><span>{languageLabel(saved.lang)}</span>{source?.contentType&&<span>{source.contentType}</span>}</span>
        <span className="yomi-source-directory-meta">{source?<RedoSourceLabel source={source}/>:inventory?<Trans id="Source changed or unavailable. Review in Extensions.">Source changed or unavailable. Review in Extensions.</Trans>:<Trans id="Checking saved source">Checking saved source</Trans>}</span>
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
  const [showUnsupported,setShowUnsupported]=React.useState(false);
  const [page,setPage]=React.useState(0);
  const rows=(inventory?.nodes??[]).filter(row=>readerLanguageMatches(row.lang,enabledLanguages));
  const matching=rows.filter(row=>(showUnsupported || row.desktopReadable===true && !row.upstreamBroken) && sourceMatchesFilters({id:row.identity.id,name:row.name,lang:row.lang,supportsLatest:false},query,lang,''));
  const sorted=matching.slice().sort((a,b)=>a.name.localeCompare(b.name));
  const size=40, pages=Math.max(1,Math.ceil(sorted.length/size)), current=Math.min(page,pages-1);
  return <section data-ui="redo-source-directory">
    <div className="tsugi-reading-filters mb-4">
      <CompactSearch fieldClass="grow" aria-label={t({id:'Search Kotatsu sources',message:'Search Kotatsu sources'})} placeholder={t({id:'Search sources',message:'Search sources'})} value={query} maxLength={200} onChange={event=>{setQuery(event.target.value);setPage(0);}}/>
      {!enabledLanguages.length&&<select className="tsugi-read-input" aria-label={t({id:'Source language',message:'Source language'})} value={lang} onChange={event=>{setLang(event.target.value);setPage(0);}}><option value=""><Trans id="All languages">All languages</Trans></option>{sourceLanguages(rows).map(code=><option key={code} value={code}>{languageLabel(code)}</option>)}</select>}
    </div>
    <p className="text-sm text-[--tsugi-muted] mb-3"><Trans id="Add the sources you use. Kotatsu parsers are built in; nothing is downloaded when adding a source.">Add the sources you use. Kotatsu parsers are built in; nothing is downloaded when adding a source.</Trans></p>
    <label className="flex items-center gap-2 text-sm text-[--tsugi-muted] mb-3"><input type="checkbox" checked={showUnsupported} onChange={event=>{setShowUnsupported(event.target.checked);setPage(0);}}/><Trans id="Show unsupported sources">Show unsupported sources</Trans></label>
    {error&&<div role="alert" className="tsugi-read-error mb-3"><span>{error}</span> <button className="tsugi-read-action" disabled={busy} onClick={onReload}><Trans id="Retry">Retry</Trans></button></div>}
    {!inventory&&busy&&<p role="status" className="yomi-loading"><Trans id="Loading…">Loading…</Trans></p>}
    {inventory&&<p className="mb-3 text-xs text-[--tsugi-muted]" role="status">{matching.length} <Trans id="matching sources">matching sources</Trans></p>}
    {sorted.slice(current*size,(current+1)*size).map(source=>{
      const selection=sourceSelection(inventory,source), old=saved?.find(row=>row.id===source.identity.id);
      const isSaved=!!old&&!!inventory&&currentRedoSource(inventory,old)===source;
      return <div key={source.identity.id} data-redo-discover={source.identity.id} className="tsugi-read-row yomi-source-directory-row yomi-redo-source-row">
        <button type="button" className="yomi-source-directory-main text-left" disabled={busy || !selection} onClick={()=>onOpen(source)}>
          <SourceIcon/><span className="min-w-0 flex-1 text-left"><span className="yomi-source-directory-name">{source.name}</span><span className="yomi-source-directory-meta"><span className="yomi-source-engine"><Trans id="Kotatsu">Kotatsu</Trans></span><span>{languageLabel(source.lang)}</span>{source.contentType&&<span>{source.contentType}</span>}</span><span className="yomi-source-directory-meta">{selection?<RedoSourceLabel source={source}/>:<Trans id="Unsupported on desktop">Unsupported on desktop</Trans>}</span></span><BrushRight aria-hidden className="shrink-0"/>
        </button>
        {isSaved&&old?<button type="button" className="tsugi-read-action" disabled={busy} onClick={()=>onRemove(old)}><BrushCheck aria-hidden/><Trans id="Remove source">Remove source</Trans></button>:<button type="button" className="tsugi-read-action" disabled={busy||!selection||!saved} onClick={()=>onSave(source)}><BrushPlus aria-hidden/>{old?<Trans id="Replace saved source">Replace saved source</Trans>:<Trans id="Add source">Add source</Trans>}</button>}
      </div>;
    })}
    {inventory&&!matching.length&&<p className="py-6 text-[--tsugi-muted]"><Trans id="No sources match these filters.">No sources match these filters.</Trans></p>}
    {pages>1&&<div className="mt-4 flex items-center justify-between"><button className="tsugi-read-action" disabled={!current} onClick={()=>setPage(current-1)}><Trans id="Previous">Previous</Trans></button><span>{current+1} / {pages}</span><button className="tsugi-read-action" disabled={current+1>=pages} onClick={()=>setPage(current+1)}><Trans id="Next">Next</Trans></button></div>}
  </section>;
}
