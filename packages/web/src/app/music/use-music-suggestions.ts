import React from 'react';
import { providerFor, type MusicPageSession } from '@/lib/music/providers';
import { fetchEclipseRecommendations, fetchMusicSuggestions, type MusicSuggestions } from '@/lib/music/suggestions';
import { youtubeMusicConnection, type MusicConnection } from '@/lib/music/connections';
import { supportsYouTubeMusic } from '@/lib/hosts/shell/youtube-music';
import { deezerRadio } from '@/lib/music/deezer-radio';
import { readDeezerMetadata, supportsDeezerMetadata } from '@/lib/hosts/shell/deezer-metadata';
import type { EclipseTrack } from '@/lib/music/eclipse';

export type SuggestionState = MusicSuggestions & {
  sourceId:string; seedId:string; loading:boolean; error:boolean;
  more?:boolean; loadingMore?:boolean; pageError?:boolean; loadMore?:()=>void;
};
const blank=(source:MusicConnection,seed:EclipseTrack):SuggestionState=>({
  sourceId:source.id,seedId:seed.id,kind:source.kind==='youtube-music'?'radio':'artist',tracks:[],loading:true,error:false,
});

/** A response is usable only for its originating source and seed. Disable or
 * change either and the old response cannot extend another queue. */
export function useMusicSuggestions(source:MusicConnection|undefined,seed:EclipseTrack|null,enabled:boolean,scope?:number,addonMode:'artist'|'same'|'related'='artist',excluded?: (track:EclipseTrack)=>boolean,anime=false):SuggestionState|null{
  const [state,setState]=React.useState<{source:MusicConnection;seed:EclipseTrack;scope?:number;addonMode:typeof addonMode;value:SuggestionState}|null>(null);
  React.useEffect(()=>{
    if(!enabled||!source||!seed)return;
    const controller=new AbortController();
    const initial=blank(source,seed);
    let session: MusicPageSession<EclipseTrack[]> | null = null;
    let busy = false;
    const update=(change:(value:SuggestionState)=>SuggestionState)=>{
      if(!controller.signal.aborted)setState(previous=>previous?.source===source && previous.seed===seed && previous.scope===scope && previous.addonMode===addonMode
        ? {...previous,value:change(previous.value)}:previous);
    };
    const loadMore=()=>{
      if(controller.signal.aborted||busy||!session?.more)return;
      busy=true;
      update(value=>({...value,loadingMore:true,pageError:false}));
      void session.next().then(page=>{
        update(value=>({...value,tracks:[...value.tracks,...page.tracks],more:page.more,loadingMore:false}));
      }).catch(()=>{
        update(value=>({...value,loadingMore:false,pageError:true}));
      }).finally(()=>{busy=false;});
    };
    setState({source,seed,scope,addonMode,value:initial});
    void (async()=>{
      try{
        const provider=providerFor(source);
        if(provider.openRadio){
          session=await provider.openRadio(seed,controller.signal);
          if(controller.signal.aborted){session.close();return;}
          setState({source,seed,scope,addonMode,value:{...initial,kind:'radio',tracks:session.first,more:session.more,loadMore,loading:false}});
        }else{
          const result=provider.kind==='eclipse'
            ? await fetchEclipseRecommendations(provider,seed,addonMode==='related'&&supportsYouTubeMusic()?providerFor(youtubeMusicConnection()):undefined,controller.signal,source.id,
              (tracks,kind)=>update(value=>({...value,kind:kind??'related',tracks})),addonMode==='artist'?undefined:addonMode,addonMode==='related'?{excluded,anime,deezer:supportsDeezerMetadata()?(track,signal)=>deezerRadio(track,readDeezerMetadata,signal):undefined}:undefined)
            : await fetchMusicSuggestions(provider,seed,controller.signal);
          if(!controller.signal.aborted)setState({source,seed,scope,addonMode,value:{...initial,...result,loading:false}});
        }
      }catch{
        if(!controller.signal.aborted)setState({source,seed,scope,addonMode,value:{...initial,loading:false,error:true}});
      }
    })();
    return()=>{controller.abort();session?.close();};
  },[source,seed,enabled,scope,addonMode,excluded,anime]);
  if(!enabled||!source||!seed)return null;
  return state?.source===source&&state.seed===seed&&state.scope===scope&&state.addonMode===addonMode?state.value:blank(source,seed);
}
