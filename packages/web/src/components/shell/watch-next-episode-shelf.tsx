import React from 'react';
import { t } from '@lingui/core/macro';
import { WideCard } from '@/components/media/cards';
import { MediaRow } from '@/components/media/media-row';
import { loadAddonMetadata, type AddonMetadata, type AddonSource, type WatchHistoryEntry, type WatchProgress } from '@/lib/hosts/shell/stremio';
import { watchImdbBackdrop } from '@/lib/hosts/shell/watch-artwork';
import { nextEpisodeCandidates, nextEpisodeFromMetadata, nextEpisodeSources, type NextWatchEpisode } from '@/lib/hosts/shell/watch-next-episodes';

type Props={
  profileId:number;history:WatchHistoryEntry[]|null;sources:AddonSource[];active:boolean;busy:boolean;
  open(progress:WatchProgress,metadata:AddonMetadata):void;
};

/** A quiet, secondary history shelf. Metadata is passive and profile-scoped;
 * only a click enters the existing exact-episode stream-selection flow. */
export function WatchNextEpisodeShelf({profileId,history,sources,active,busy,open}:Props){
  const [result,setResult]=React.useState<{profileId:number;history:WatchHistoryEntry[];sources:AddonSource[];rows:NextWatchEpisode[]}|null>(null);
  const completed=React.useRef<{profileId:number;history:WatchHistoryEntry[];sources:AddonSource[]}|null>(null);
  React.useEffect(()=>{
    if(!active||!history?.length)return;
    const previous=completed.current;
    if(previous?.profileId===profileId&&previous.history===history&&previous.sources===sources)return;
    const candidates=nextEpisodeCandidates(history);
    if(!candidates.length)return;
    let live=true,cursor=0;
    const resolved:(NextWatchEpisode|null)[]=candidates.map(()=>null);
    async function worker(){
      while(live&&cursor<candidates.length){
        const index=cursor++,anchor=candidates[index],p=anchor.progress;
        for(const sourceId of nextEpisodeSources(sources,p.itemId)){
          if(!live)return;
          try{
            const metadata=await loadAddonMetadata(profileId,sourceId,p.mediaType,p.itemId,true);
            if(!live)return;
            // Keep provider priority only when that provider actually knows
            // the saved episode. Empty or incompatible metadata can fall back.
            if(!metadata.videos.some(video=>video.id===p.videoId))continue;
            resolved[index]=nextEpisodeFromMetadata(anchor,history!,metadata);
            if(resolved[index])break;
          }catch{/* An unavailable provider never blocks the home catalogue. */}
        }
      }
    }
    void Promise.all(Array.from({length:Math.min(2,candidates.length)},()=>worker())).then(()=>{
      if(!live)return;
      completed.current={profileId,history,sources};
      setResult({profileId,history,sources,rows:resolved.filter((row):row is NextWatchEpisode=>row!==null)});
    });
    return()=>{live=false;};
  },[active,profileId,history,sources]);
  const rows=result?.profileId===profileId&&result.history===history&&result.sources===sources?result.rows:[];
  if(!rows.length)return null;
  return <section className="tsugi-watch-shelf tsugi-home-next-episodes" data-ui="watch-next-episode-shelf">
    <MediaRow contained id={profileId+':watch-next-episodes'} title={t`Next episodes`} shape="wide" itemClass="basis-[12rem] max-w-full">
      {rows.map(({entry,season,episode,images,metadata})=><WideCard
        key={JSON.stringify([entry.mediaType,entry.itemId,entry.videoId])}
        image={[...images,...(watchImdbBackdrop(entry.itemId)?[watchImdbBackdrop(entry.itemId)!]:[])]}
        title={entry.title} subtitle={[t`S${season} E${episode}`,entry.episodeTitle].filter(Boolean).join(' · ')}
        onClick={()=>{if(!busy)open(entry,metadata);}}/>)}
    </MediaRow>
  </section>;
}
