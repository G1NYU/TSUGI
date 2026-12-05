import React from 'react';
import { Trans } from '@lingui/react/macro';
import { BrushBack as FiArrowLeft } from '@/components/tsugi-icons';
import { BrushHeading } from '@/components/brush-heading';
import { importedSnapshot, importedSourceEntry, type ImportedLibraryTitle, type ImportedSnapshot } from './library-items';
import type { CatalogueCollection } from '@/lib/backup/mal-manga';
import { cleanSynopsis } from './reader-utils';
import { ImportedMangaCover, useImportedMangaMetadata } from './imported-manga-artwork';
import { MalMangaLibrary } from './mal-manga-library';

export function ImportedMangaSnapshot({entry,linked=false}:{entry:ImportedSnapshot;linked?:boolean}){
  return <span className="text-xs text-[--tsugi-muted]" data-ui="imported-manga-progress">
    {entry.repeating?<Trans id="Rereading">Rereading</Trans>:entry.status==='active'?<Trans id="Reading">Reading</Trans>:entry.status==='completed'?<Trans id="Completed">Completed</Trans>:entry.status==='on-hold'?<Trans id="On hold">On hold</Trans>:entry.status==='dropped'?<Trans id="Dropped">Dropped</Trans>:<Trans id="Plan to read">Plan to read</Trans>}
    <span aria-hidden="true"> · </span>{entry.progress}{entry.total>0?' / '+entry.total:''} <Trans id="chapters">chapters</Trans>
    {entry.volumesRead>0||entry.volumesTotal>0?<span className="block">{entry.volumesRead}{entry.volumesTotal>0?' / '+entry.volumesTotal:''} <Trans id="volumes">volumes</Trans></span>:null}
    {linked&&<span className="block"><Trans id="Source selected">Source selected</Trans></span>}
  </span>;
}
type ResolvedManga={id:number|string;title:string;sourceId?:string;readerIdentity?:string;author?:string|null;inLibrary:boolean};
export function ImportedMangaDetail({entry,collection,visible,busy,run,onBack,onOpen,onRemove,openExtensions}:{
  entry:ImportedLibraryTitle;collection:CatalogueCollection|null;visible:boolean;busy:boolean;run(work:()=>Promise<void>):Promise<void>;onBack():void;
  onOpen(manga:ResolvedManga):Promise<void>;onRemove():Promise<void>;openExtensions():void;
}){
  const metadata=useImportedMangaMetadata(entry,visible);
  const snapshot=importedSnapshot(entry);
  const source=importedSourceEntry(entry,collection);
  const [confirmRemoval,setConfirmRemoval]=React.useState(false);
  return <section data-ui="imported-manga-detail" data-imported-mal-id={entry.mal?.malId} data-imported-anilist-id={entry.anilist?.anilistId}>
    <button type="button" className="tsugi-read-action mb-6" disabled={busy} onClick={onBack}><FiArrowLeft aria-hidden/><Trans id="Back">Back</Trans></button>
    <div className="tsugi-manga-detail yomi-series-hero">
      <ImportedMangaCover entry={entry} active={visible} metadata={metadata}/>
      <div className="min-w-0">
        <p className="yomi-eyebrow"><Trans id="In your library">In your library</Trans></p>
        <BrushHeading as="h2" className="text-3xl font-semibold tracking-tight">{entry.title}</BrushHeading>
        {metadata?.author&&<p className="mt-2 text-[--tsugi-muted]">{metadata.author}</p>}
        <p className="mt-3 text-sm text-[--tsugi-muted]"><Trans id="Imported reading progress">Imported reading progress</Trans></p>
        <ImportedMangaSnapshot entry={snapshot}/>
        {snapshot.score>0&&<p className="mt-2 text-sm"><Trans id="Imported score">Imported score</Trans> · {snapshot.score}/10</p>}
        {!!entry.anilist?.lists.length&&<p className="mt-2 text-sm text-[--tsugi-muted]"><Trans id="AniList custom lists">AniList custom lists</Trans> · {entry.anilist.lists.join(' · ')}</p>}
        {!!entry.anilist?.repeat&&<p className="mt-2 text-sm text-[--tsugi-muted]"><Trans id="Imported rereads">Imported rereads</Trans> · {entry.anilist.repeat}</p>}
        {entry.mal&&entry.anilist&&<p className="mt-2 text-sm text-[--tsugi-muted]"><Trans id="AniList">AniList</Trans> · {entry.anilist.progress} <Trans id="chapters">chapters</Trans> · {entry.anilist.score/10}/10</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          {confirmRemoval?<><button type="button" className="tsugi-read-action" disabled={busy} onClick={()=>void run(onRemove)}><Trans id="Confirm removal">Confirm removal</Trans></button><button type="button" className="tsugi-read-action" disabled={busy} onClick={()=>setConfirmRemoval(false)}><Trans id="Cancel">Cancel</Trans></button></>:<button type="button" className="tsugi-read-action" disabled={busy} onClick={()=>setConfirmRemoval(true)}><Trans id="Remove from library">Remove from library</Trans></button>}
        </div>
      </div>
    </div>
    {metadata?.description&&<section className="mt-6 space-y-2"><h3 className="text-xl font-semibold"><Trans id="Synopsis">Synopsis</Trans></h3><p className="max-w-3xl whitespace-pre-line text-sm text-[--tsugi-muted]">{cleanSynopsis(metadata.description)}</p></section>}
    <section className="mt-6 space-y-3">
      <h3 className="text-xl font-semibold"><Trans id="Chapters">Chapters</Trans></h3>
      <p className="text-sm text-[--tsugi-muted]"><Trans id="Imported title source needed">Choose a reading source to load chapters. This title is already saved in your library.</Trans></p>
      <MalMangaLibrary key={source.provider+':'+source.id} entryId={source.id} provider={source.provider} aliases={metadata?.aliases} busy={busy} run={run} onOpen={onOpen} openExtensions={openExtensions}/>
    </section>
  </section>;
}
