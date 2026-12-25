import React from 'react';
import { useSession } from '@/lib/jellyfin/session';
import { useItem } from '@/lib/jellyfin/queries';
import { useFeature } from '@/lib/jellyfin/server-info';
import { appBridge } from '@/lib/hosts/shell/bridge';
import { listAddonProfiles, loadWatchSetup, loadTmdbTitle, type WatchCertification } from '@/lib/hosts/shell/stremio';
import { readWatchHomeLayout } from '@/lib/hosts/shell/watch-home-layout';
import { serverWatchIdentity } from '@/lib/playback/server-refract-identity';
import type { BaseItemDto } from '@/lib/jellyfin/types';
import { ContentAdvisory } from './watch-content-advisory';

const OPTIONAL_METADATA_MS = 1200;

/** Existing Kai-allowed editorial TMDB metadata only. Never use an episode's
 * own provider IDs, guessed title names, or unconfigured credentials. */
export function AioContentAdvisory({item,started,hidden}: {item:BaseItemDto;started:boolean;hidden:boolean}) {
  const {client,user}=useSession();
  const aio=useFeature('history');
  const bridge=appBridge();
  const canEnrich=aio&&bridge?.platform==='windows'&&!!bridge.stremioAddons;
  const direct=React.useMemo(()=>serverWatchIdentity(item),[item]);
  const parent=useItem(canEnrich&&!direct&&item.Type==='Episode'?item.SeriesId??'':'').data;
  const identity=React.useMemo(()=>direct??(parent?serverWatchIdentity(item,parent):null),[direct,item,parent]);
  const id=identity?.itemId;
  const mediaType=identity?.mediaType;
  const supported=!!id&&(/^tt[0-9]{1,12}$/.test(id)||/^tmdb:(movie|tv):[1-9][0-9]{0,9}$/.test(id));
  const scope=JSON.stringify([client.base,user.Id,item.Id,id,mediaType]);
  const [resolved,setResolved]=React.useState<{scope:string;certification:WatchCertification|null}>();
  const [decision,setDecision]=React.useState<{rating:string|null;descriptors?:string[]}>();
  const deadline=React.useRef<number | undefined>(undefined);
  React.useEffect(()=>{
    if(!canEnrich||!supported||!id||!mediaType)return;
    let active=true;
    void (async()=>{
      try {
        const {activeProfileId:profileId}=await listAddonProfiles();
        const region=readWatchHomeLayout(profileId).region;
        // A region is a saved preference, never an inferred external identity.
        if(!active||!region||!(await loadWatchSetup(profileId)).tmdbConnected||!active)return null;
        const title=await loadTmdbTitle(profileId,mediaType,id);
        if(!active||title.mediaType!==mediaType||(id.startsWith('tt')?title.imdbId!==id:title.id!==id))return null;
        return title.certifications.find(row=>row.region===region)??null;
      } catch {return null;}
    })().then(certification=>{if(active)setResolved({scope,certification});});
    return ()=>{active=false;};
  },[canEnrich,supported,id,mediaType,scope]);
  React.useEffect(()=>{
    if(!started||decision)return;
    const fallback={rating:item.OfficialRating??null};
    deadline.current??=Date.now()+OPTIONAL_METADATA_MS;
    // A final result is selected once. A slow metadata response never delays
    // playback, moves the rendered lockup, or replays an expired advisory.
    const choose=()=>{
      const certification=resolved?.scope===scope?resolved.certification:null;
      setDecision(certification?{rating:certification.rating,descriptors:certification.descriptors}:fallback);
    };
    if(!canEnrich||(!supported&&item.Type!=='Episode')||resolved?.scope===scope){choose();return;}
    const timer=window.setTimeout(choose,Math.max(0,deadline.current-Date.now()));
    return ()=>window.clearTimeout(timer);
  },[started,decision,item.OfficialRating,item.Type,canEnrich,supported,resolved,scope]);
  return <ContentAdvisory rating={decision?.rating} descriptors={decision?.descriptors}
    started={!!decision} hidden={hidden||!started}/>;
}
