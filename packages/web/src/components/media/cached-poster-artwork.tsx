import React from 'react';
import { useNear } from '@/hooks/use-in-view';
import { drawnArtwork, holdArtwork } from '@/lib/artwork/drawn';
import { readImage } from '@/lib/cache/store';
import { settings, useSetting } from '@/lib/settings';

/** Already drawn or stored artwork. A cache miss never becomes a network
 * request, which keeps passive Watch history visits local. */
export function CachedPosterArtwork({urls,alt}:{urls:string[];alt:string}){
  const [view,near]=useNear<HTMLDivElement>('300px');
  const [cacheEnabled]=useSetting(settings.cache.enabled);
  const [artworkEnabled]=useSetting(settings.cache.categories.artwork);
  const candidates=JSON.stringify([...new Set(urls)].slice(0,12));
  const [stored,setStored]=React.useState<{key:string;src:string}|null>(null);
  const displayed=stored?.key===candidates?stored.src:undefined;
  const [unusable,setUnusable]=React.useState<string>();
  React.useEffect(()=>{
    if(!near)return;
    let current=true;
    let release:(()=>void)|undefined;
    void (async()=>{
      for(const src of JSON.parse(candidates) as string[]){
        if(!current)return;
        const drawn=drawnArtwork(src);
        if(drawn){
          release=holdArtwork(drawn.src);
          setStored({key:candidates,src:drawn.src});
          return;
        }
        if(!cacheEnabled||!artworkEnabled)continue;
        const saved=await readImage(src).catch(()=>null);
        if(current&&saved?.blob.size){
          const local=URL.createObjectURL(saved.blob);
          release=()=>URL.revokeObjectURL(local);
          setStored({key:candidates,src:local});
          return;
        }
      }
    })();
    return()=>{current=false;release?.();};
  },[near,candidates,cacheEnabled,artworkEnabled]);
  return <div ref={view} className="absolute inset-0">
    {displayed&&unusable!==displayed?<img src={displayed} alt={alt} data-ui="artwork" decoding="async" draggable={false} onError={()=>setUnusable(displayed)} className="absolute inset-0 h-full w-full object-cover transition-transform group-hover/poster:scale-[1.04] group-focus-visible/poster:scale-[1.04]"/>:
      <div data-ui="artwork-fallback" className="absolute inset-0 flex items-end bg-gray-900 p-3 text-sm text-[--muted]"><span className="line-clamp-3">{alt}</span></div>}
  </div>;
}
