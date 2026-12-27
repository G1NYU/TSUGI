import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { kaiEdition } from '@/lib/edition';
import { currentServer } from '@/lib/jellyfin/servers';
import { STORAGE_CHANGED } from '@/lib/storage';
import { readCredentials, signedOut } from '@/lib/jellyfin/credentials';
import { asksWho, stayingUser } from '@/lib/jellyfin/session';
import { JellyfinClient, JellyfinError } from '@/lib/jellyfin/client';
import { nextUpQueryOptions, resumeQueryOptions } from '@/lib/jellyfin/queries';
import type { UserDto } from '@/lib/jellyfin/types';
import { backdropUrl, landscapeUrl } from '@/lib/artwork/urls';
import { aioResumeItems, type AioResumeScope, type AioResumeTarget } from '@/lib/aio-resume';
import { resumeKey, type ResumeRow } from '@/lib/up-next';

export function currentAioResumeAccount() {
  const base=currentServer();
  if(!kaiEdition||!base||signedOut(base)||asksWho(base))return null;
  const auth=readCredentials(base);
  if(!auth||stayingUser(base)!==auth.userId)return null;
  return {base,userId:auth.userId,token:auth.token};
}

export function canOpenAioResume(target:AioResumeTarget,client?:JellyfinClient) {
  const account=currentAioResumeAccount();
  return !!account&&account.base===target.base&&account.userId===target.userId&&(!client||client.base===account.base&&client.token===account.token);
}

type Status='idle'|'loading'|'ready'|'error';
const emptyRows:ResumeRow[]=[];
const emptyArt=new Map<string,{url:string}>();

/** This desktop surface is intentionally outside SessionProvider. Verify the
 * already-unlocked current account without creating a session, changing
 * profiles or storing any new credential. Read the same server queries that
 * are invalidated after real playback stops. */
export function useHomeAioResume(enabled:boolean, revision:number) {
  const [accountRevision,bumpAccount]=React.useState(0);
  React.useEffect(()=>{
    if(!enabled)return;
    const changeKey=(key:string|null)=>{
      if(key===null||key==='jellyfin_credentials'||key==='aiostreams-web-server'||key==='aiostreams-web-servers'||key==='aiostreams-web-account-ask-who'||key==='aiostreams-web-ask-who'||key.startsWith('aiostreams-web-left-user:')||key.startsWith('aiostreams-web-picked-user:')||key.startsWith('aiostreams-web-signed-out:'))bumpAccount(value=>value+1);
    };
    const change=(event:StorageEvent)=>changeKey(event.key);
    const localChange=(event:Event)=>{const key=(event as CustomEvent<string>).detail;if(typeof key==='string')changeKey(key);};
    window.addEventListener('storage',change);
    window.addEventListener(STORAGE_CHANGED,localChange);
    return()=>{window.removeEventListener('storage',change);window.removeEventListener(STORAGE_CHANGED,localChange);};
  },[enabled]);
  const account=enabled?currentAioResumeAccount():null;
  const base=account?.base,token=account?.token,userId=account?.userId;
  const client=React.useMemo(()=>base&&token?new JellyfinClient(base,token):null,[base,token]);
  const [verified,setVerified]=React.useState<{client:JellyfinClient;state:'ready'|'error';userId:string;revision:number;accountRevision:number}>();
  React.useEffect(()=>{
    if(!client||!userId)return;
    const controller=new AbortController();
    const timeout=window.setTimeout(()=>{setVerified({client,userId,revision,accountRevision,state:'error'});controller.abort();},8000);
    void client.get<UserDto>('/Users/Me',undefined,controller.signal).then(me=>{
      const current=currentAioResumeAccount();
      if(!controller.signal.aborted&&me.Id===userId&&current?.base===client.base&&current.userId===userId&&current.token===client.token)
        setVerified({client,userId,revision,accountRevision,state:'ready'});
      else if(!controller.signal.aborted)setVerified({client,userId,revision,accountRevision,state:'error'});
    }).catch(()=>{if(!controller.signal.aborted)setVerified({client,userId,revision,accountRevision,state:'error'});}).finally(()=>window.clearTimeout(timeout));
    return()=>{window.clearTimeout(timeout);controller.abort();};
  },[client,userId,revision,accountRevision]);
  const sameAccount=!!client&&verified?.client===client&&verified.userId===userId&&verified.accountRevision===accountRevision;
  const checked=sameAccount&&verified.revision===revision;
  const ready=checked&&verified.state==='ready';
  const previouslyVerified=sameAccount&&verified.state==='ready';
  const resume=useQuery({...resumeQueryOptions(client,userId),enabled:ready,refetchOnMount:'always',retry:false});
  const next=useQuery({...nextUpQueryOptions(client,userId),enabled:ready,refetchOnMount:'always',retry:false});
  const refetchResume=resume.refetch,refetchNext=next.refetch;
  React.useEffect(()=>{
    if(!ready)return;
    void refetchResume({cancelRefetch:false});void refetchNext({cancelRefetch:false});
    // The local AIO server may batch Pause progress for ten seconds. One
    // bounded recheck covers that flush; no recurring polling or local writes.
    const timer=window.setTimeout(()=>{const current=currentAioResumeAccount();if(client&&current?.base===client.base&&current.userId===userId&&current.token===client.token){
      void refetchResume();void refetchNext();
    }},11000);
    return()=>window.clearTimeout(timer);
  },[ready,client,userId,revision,refetchResume,refetchNext]);

  return React.useMemo(()=>{
    let status:Status='idle';
    if(!client||!userId)return {rows:emptyRows,art:emptyArt,status,accountVerified:false};
    if(!previouslyVerified){
      status=checked&&verified.state==='error'?'error':'loading';
      return {rows:emptyRows,art:emptyArt,status,accountVerified:false};
    }
    const current=currentAioResumeAccount();
    if(current?.base!==client.base||current.userId!==userId||current.token!==client.token)return {rows:emptyRows,art:emptyArt,status,accountVerified:false};
    // Retain genuine results during a transient refresh. Never retain them
    // after authorization failure or when the account scope changes.
    if([resume.error,next.error].some(error=>error instanceof JellyfinError&&(error.status===401||error.status===403)))return {rows:emptyRows,art:emptyArt,status:'error' as const,accountVerified:false};
    const scope:AioResumeScope={base:client.base,userId};
    const items=aioResumeItems(scope,resume.data?.Items,next.data?.Items);
    status=!ready||resume.isFetching||next.isFetching?'loading':resume.isError||next.isError?'error':'ready';
    const art=new Map<string,{url:string}>();
    for(const {row,item} of items){
      const url=backdropUrl(client,item,{maxWidth:1280})??landscapeUrl(client,item,{maxWidth:1280});
      if(url)art.set(resumeKey(row.target),{url});
    }
    return {rows:items.map(item=>item.row),art,status,accountVerified:true};
  },[ready,checked,previouslyVerified,client,userId,verified,resume.data,resume.error,resume.isError,resume.isFetching,next.data,next.error,next.isError,next.isFetching]);
}
