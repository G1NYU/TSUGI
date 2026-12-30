import React from 'react';
import { providerFor, type MusicPageSession } from '@/lib/music/providers';
import { fetchDiscoverySuggestions, fetchEclipseRecommendations, fetchMusicSuggestions, fetchVerifiedRadioFallback, type MusicSuggestions } from '@/lib/music/suggestions';
import { youtubeMusicConnection, type MusicConnection } from '@/lib/music/connections';
import { supportsYouTubeMusic } from '@/lib/hosts/shell/youtube-music';
import { deezerRadio, deezerSearchTracks } from '@/lib/music/deezer-radio';
import { readDeezerMetadata, supportsDeezerMetadata } from '@/lib/hosts/shell/deezer-metadata';
import type { EclipseTrack } from '@/lib/music/eclipse';

export type SuggestionState = MusicSuggestions & {
  sourceId:string; seedId:string; loading:boolean; error:boolean; metadata?:'deezer'|'youtube-music';
  more?:boolean; loadingMore?:boolean; pageError?:boolean; loadMore?:()=>void; loadFallback?:()=>void;
};
const noAlternates:readonly MusicConnection[]=[];
const blank=(source:MusicConnection,seed:EclipseTrack):SuggestionState=>({
  sourceId:source.id,seedId:seed.id,kind:source.kind==='youtube-music'?'radio':'artist',tracks:[],loading:true,error:false,
});

/** A response is usable only for its originating source and seed. Disable or
 * change either and the old response cannot extend another queue. */
export function useMusicSuggestions(source:MusicConnection|undefined,seed:EclipseTrack|null,enabled:boolean,scope?:number,addonMode:'artist'|'same'|'related'='artist',excluded?: (track:EclipseTrack)=>boolean,anime=false,autoMix=false,alternates:readonly MusicConnection[]=noAlternates):SuggestionState|null{
  const [state,setState]=React.useState<{source:MusicConnection;seed:EclipseTrack;scope?:number;addonMode:typeof addonMode;autoMix:boolean;alternates:readonly MusicConnection[];value:SuggestionState}|null>(null);
  React.useEffect(()=>{
    if(!enabled||!source||!seed)return;
    const controller=new AbortController();
    const initial=blank(source,seed);
    let session: MusicPageSession<EclipseTrack[]> | null = null;
    let busy = false, fallbackStarted=false;
    const update=(change:(value:SuggestionState)=>SuggestionState)=>{
      if(!controller.signal.aborted)setState(previous=>previous?.source===source && previous.seed===seed && previous.scope===scope && previous.addonMode===addonMode&&previous.autoMix===autoMix&&previous.alternates===alternates
        ? {...previous,value:change(previous.value)}:previous);
    };
    const fallback=()=>{
      if(controller.signal.aborted||fallbackStarted||source.kind!=='youtube-music'||!autoMix)return;
      fallbackStarted=true;session?.close();session=null;
      update(value=>({...value,loadingMore:true,more:false,loadFallback:undefined,pageError:false,error:false}));
      void fetchVerifiedRadioFallback(providerFor(source),seed,controller.signal).then(result=>{
        update(value=>({...value,kind:value.tracks.length?value.kind:result.kind,tracks:[...value.tracks,...result.tracks],loading:false,loadingMore:false,more:false}));
      }).catch(()=>update(value=>({...value,loading:false,loadingMore:false,more:false,error:!value.tracks.length})));
    };
    const loadMore=()=>{
      if(controller.signal.aborted||busy||!session?.more)return;
      busy=true;
      const active=session;
      update(value=>({...value,loadingMore:true,pageError:false}));
      void (async()=>{
        try{
          let page:{tracks:EclipseTrack[];more:boolean}={tracks:[],more:active.more};
          // The native cursor may return the seed/duplicate IDs alone before
          // useful results. Drain bounded empty pages in the same request,
          // rather than relying on a React render to schedule another fetch.
          for(let index=0;index<10&&page.more&&!controller.signal.aborted;index++){
            page=await active.next();
            if(page.tracks.length)break;
          }
          if(!page.tracks.length&&page.more){active.close();page.more=false;}
          busy=false;
          update(value=>({...value,tracks:[...value.tracks,...page.tracks],more:page.more,loadingMore:false}));
          if(!page.more&&!page.tracks.length)fallback();
        }catch{
          busy=false;
          update(value=>({...value,loadingMore:false,pageError:true}));
          fallback();
        }
      })();
    };
    setState({source,seed,scope,addonMode,autoMix,alternates,value:initial});
    void (async()=>{
      try{
        const provider=providerFor(source);
        if(provider.openRadio){
          session=await provider.openRadio(seed,controller.signal);
          if(controller.signal.aborted){session.close();return;}
          setState({source,seed,scope,addonMode,autoMix,alternates,value:{...initial,kind:'radio',tracks:session.first,more:session.more,loadMore,loadFallback:autoMix?fallback:undefined,loading:false}});
          if(!session.first.length&&!session.more)fallback();
        }else{
          const result=provider.kind==='eclipse'
            ? await fetchEclipseRecommendations(provider,seed,addonMode==='related'&&supportsYouTubeMusic()?providerFor(youtubeMusicConnection()):undefined,controller.signal,source.id,
              (tracks,kind)=>update(value=>({...value,kind:kind??'related',tracks})),addonMode==='artist'?undefined:addonMode,addonMode==='related'?{excluded,anime,alternatives:alternates.map(connection=>({id:connection.id,provider:providerFor(connection),native:connection.kind==='youtube-music'})),metadataOwner:alternates.find(connection=>connection.kind==='youtube-music')?.id,deezer:supportsDeezerMetadata()?(track,signal)=>deezerRadio(track,readDeezerMetadata,signal):undefined}:undefined)
            : await fetchMusicSuggestions(provider,seed,controller.signal);
          if(!controller.signal.aborted){
            setState({source,seed,scope,addonMode,autoMix,alternates,value:{...initial,...result,loadFallback:source.kind==='youtube-music'&&autoMix?fallback:undefined,loading:false}});
            if(!result.tracks.length)fallback();
          }
        }
      }catch{
        if(!controller.signal.aborted){
          setState({source,seed,scope,addonMode,autoMix,alternates,value:{...initial,loading:false,error:true}});
          fallback();
        }
      }
    })();
    return()=>{controller.abort();session?.close();};
  },[source,seed,enabled,scope,addonMode,excluded,anime,autoMix,alternates]);
  if(!enabled||!source||!seed)return null;
  return state?.source===source&&state.seed===seed&&state.scope===scope&&state.addonMode===addonMode&&state.autoMix===autoMix&&state.alternates===alternates?state.value:blank(source,seed);
}

/** Keep metadata display-only, even when playback falls back on a later click. */
export function useDiscoverSuggestions(source:MusicConnection|undefined,seed:EclipseTrack|null,
  primary:SuggestionState|null,visible:boolean):SuggestionState|null{
  const fallback=visible&&!!source&&(!source.kind||source.kind==='eclipse')&&!!seed&&!!primary&&
    !primary.loading&&!primary.tracks.length&&(supportsDeezerMetadata()||supportsYouTubeMusic());
  const [result,setResult]=React.useState<{source:MusicConnection;seed:EclipseTrack;value:SuggestionState}>();
  React.useEffect(()=>{
    if(!fallback||!source||!seed)return;
    const controller=new AbortController();
    const {signal}=controller;
    const commit=(tracks:EclipseTrack[],metadata:SuggestionState['metadata'])=>{
      if(!signal.aborted)setResult({source,seed,value:{...blank(source,seed),kind:'related',tracks,metadata,muzoMetadata:primary?.muzoMetadata,loading:false}});
    };
    void (async()=>{
      if(supportsDeezerMetadata()){
        const tracks=await fetchDiscoverySuggestions(seed,(query,attempt,field)=>
          deezerSearchTracks(field+':"'+query.replace(/["\\]/g,' ')+'"',readDeezerMetadata,attempt),signal);
        if(tracks.length){commit(tracks,'deezer');return;}
      }
      if(supportsYouTubeMusic()){
        const provider=providerFor(youtubeMusicConnection());
        const tracks=await fetchDiscoverySuggestions(seed,async (query,attempt,field)=>{
          const results=await provider.search(query,attempt);
          if(field!=='album')return results.tracks;
          const albums=results.albums.filter(item=>item.title.trim().toLowerCase()===query.toLowerCase());
          const album=albums.length===1 ? await provider.detail(albums[0],attempt) : null;
          return album?.tracks.length?album.tracks:results.tracks;
        },signal);
        if(tracks.length){commit(tracks,'youtube-music');return;}
      }
      commit([],undefined);
    })().catch(()=>commit([],undefined));
    return ()=>controller.abort();
  },[fallback,source,seed]);
  if(!fallback||!source||!seed||!primary)return primary;
  if(result?.source!==source||result.seed!==seed)return {...primary,kind:'related',loading:true};
  return result.value.tracks.length?result.value:primary;
}
