import { useEffect, useState } from 'react';
import { lookupReaderSeriesMetadata, type ReaderSeriesMetadataIdentity } from './series-artwork';
import type { ReaderSeriesMetadata } from './series-metadata';

type State={key:string;status:'loading'|'ready';records:ReaderSeriesMetadata[]};
const idle={status:'idle' as const,records:[] as ReaderSeriesMetadata[]};

/** A selected Series only; no background scans, source URLs, progress, account
 * identities or provider credentials. The local selection token never leaves React. */
export function useReaderSeriesMetadata(identity:ReaderSeriesMetadataIdentity|null,selection:string){
  const title=identity?.title,author=identity?.author,artist=identity?.artist,malId=identity?.malId,anilistId=identity?.anilistId,format=identity?.format;
  const eligible=!!title&&!!(author?.trim()||artist?.trim()||malId||anilistId);
  const key=eligible?JSON.stringify([selection,title,author,artist,malId,anilistId,format]):'';
  const [state,setState]=useState<State|null>(null);
  useEffect(()=>{
    if(!key||!title)return;
    const controller=new AbortController();
    setState(previous=>previous?.key===key?previous:{key,status:'loading',records:[]});
    void lookupReaderSeriesMetadata({title,author,artist,malId,anilistId,format},controller.signal).then(records=>{
      if(!controller.signal.aborted)setState({key,status:'ready',records});
    },()=>{
      if(!controller.signal.aborted)setState({key,status:'ready',records:[]});
    });
    return ()=>controller.abort();
  },[key,title,author,artist,malId,anilistId,format]);
  if(!key)return idle;
  return state?.key===key?state:{status:'loading' as const,records:[] as ReaderSeriesMetadata[]};
}
