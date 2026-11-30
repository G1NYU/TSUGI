import React from 'react';
import { providerFor } from '@/lib/music/providers';
import { fetchMusicSuggestions, type MusicSuggestions } from '@/lib/music/suggestions';
import type { MusicConnection } from '@/lib/music/connections';
import type { EclipseTrack } from '@/lib/music/eclipse';

export type SuggestionState = MusicSuggestions & { sourceId:string; seedId:string; loading:boolean; error:boolean };
const blank=(source:MusicConnection,seed:EclipseTrack):SuggestionState=>({
  sourceId:source.id,seedId:seed.id,kind:source.kind==='youtube-music'?'radio':'artist',tracks:[],loading:true,error:false,
});

/** A response is usable only for its originating source and seed. Disable or
 * change either and the old response cannot extend another queue. */
export function useMusicSuggestions(source:MusicConnection|undefined,seed:EclipseTrack|null,enabled:boolean):SuggestionState|null{
  const [state,setState]=React.useState<{source:MusicConnection;seed:EclipseTrack;value:SuggestionState}|null>(null);
  React.useEffect(()=>{
    if(!enabled||!source||!seed)return;
    const controller=new AbortController();
    const initial=blank(source,seed);
    setState({source,seed,value:initial});
    void (async()=>{
      try{
        const result=await fetchMusicSuggestions(providerFor(source),seed,controller.signal);
        if(!controller.signal.aborted)setState({source,seed,value:{...initial,...result,loading:false}});
      }catch{
        if(!controller.signal.aborted)setState({source,seed,value:{...initial,loading:false,error:true}});
      }
    })();
    return()=>controller.abort();
  },[source,seed,enabled]);
  if(!enabled||!source||!seed)return null;
  return state?.source===source&&state.seed===seed?state.value:blank(source,seed);
}
