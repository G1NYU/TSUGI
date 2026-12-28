import React from 'react';
import { plural,t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { useQuery } from '@tanstack/react-query';
import { Modal } from '@aiostreams/ui/modal';
import { Button } from '@aiostreams/ui/button';
import { Select } from '@aiostreams/ui/select';
import { useSession } from '@/lib/jellyfin/session';
import { usePageShown } from '@/lib/page-shown';
import { episodeCode,pickable } from '@/lib/format';
import type { BaseItemDto,BaseItemDtoQueryResult } from '@/lib/jellyfin/types';
import { episodeRange,fullEpisodeList } from './episode-range';
import './episode-range.css';

export const EpisodeRangeLauncher=React.createContext<((opener:HTMLButtonElement|null)=>void)|undefined>(undefined);

export function ChooseEpisodeRange({series,onClose,onConfirm,opener}:{
  series:BaseItemDto;onClose():void;onConfirm(items:BaseItemDto[]):void;opener:React.RefObject<HTMLButtonElement|null>;
}){
  const {client,user}=useSession();
  const shown=usePageShown();
  const identity=JSON.stringify([client.base,user.Id,series.Id]);
  const initial=React.useRef(identity);
  const scope=shown&&initial.current===identity;
  React.useEffect(()=>{if(!scope)onClose();},[scope,onClose]);
  const all=useQuery({
    queryKey:['episode-download-range',client.base,user.Id,series.Id],
    queryFn:({signal})=>fullEpisodeList(series.Id!, (start,limit)=>client.get<BaseItemDtoQueryResult>(
      `/Shows/${series.Id}/Episodes`, {userId:user.Id,StartIndex:String(start),Limit:String(limit)},signal)),
    enabled:scope&&!!series.Id,retry:false,refetchOnWindowFocus:false,
  });
  const [from,setFrom]=React.useState(''),[to,setTo]=React.useState('');
  const episodes=React.useMemo(()=>all.data?.filter(pickable)??[],[all.data]);
  const options=React.useMemo(()=>episodes.map((e,i)=>{
    const number=i+1;
    return {value:e.Id!,label:[episodeCode(e.ParentIndexNumber,e.IndexNumber)||e.SeasonName,e.Name].filter(Boolean).join(' · ')||t`Episode ${number}`,
      group:e.SeasonName??undefined};
  }),[episodes]);
  const selection=episodeRange(episodes,from,to);
  const endpoint=(episode:BaseItemDto)=>episodeCode(episode.ParentIndexNumber,episode.IndexNumber)||episode.Name;
  const ready=scope&&!all.isFetching&&!all.isError&&selection.length>0;
  const confirming=React.useRef(false);
  return <Modal data-ui="dialog" data-name="episode-range" open={scope}
    onOpenChange={open=>{if(!open)onClose();}}
    onCloseAutoFocus={e=>{e.preventDefault();if(!confirming.current)opener.current?.focus();}}
    title={t`Choose episodes`} description={series.Name} contentClass="max-w-lg tsugi-episode-range" overlayClass="tsugi-episode-range-overlay">
    <div className="space-y-4">
      {all.isFetching?<p role="status" className="text-sm text-[--muted]"><Trans>Loading the episode list…</Trans></p>:
       all.isError?<div role="alert" className="space-y-3"><p><Trans>Could not load the complete episode list.</Trans></p><Button intent="gray-subtle" onClick={()=>void all.refetch()}><Trans>Try again</Trans></Button></div>:
       !episodes.length?<p role="status"><Trans>No episodes to download there</Trans></p>:
       <>
         <p className="text-sm text-[--muted]"><Trans>Choose the first and last available episode, across seasons if needed.</Trans></p>
         <Select aria-label={t`First episode`} label={t`First episode`} placeholder={t`Choose first episode`} options={options} value={from} onValueChange={setFrom} nativeMenuScroll menuPosition="popper"/>
         <Select aria-label={t`Last episode`} label={t`Last episode`} placeholder={t`Choose last episode`} options={options} value={to} onValueChange={setTo} nativeMenuScroll menuPosition="popper"/>
         <div role="status" className="space-y-1">
           {selection.length>0?<>
             <p className="text-sm font-semibold">{plural(selection.length,{one:'# episode selected',other:'# episodes selected'})}</p>
             <p className="text-sm text-[--muted]">{endpoint(selection[0])}{selection.length>1&&' – '+endpoint(selection[selection.length-1])}</p>
           </>:<p className="text-sm text-[--muted]"><Trans>Select both endpoints to review the range.</Trans></p>}
         </div>
       </>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button intent="gray-subtle" onClick={onClose}><Trans>Cancel</Trans></Button>
        <Button intent="white" disabled={!ready} onClick={()=>{if(!ready)return;confirming.current=true;onConfirm(selection);onClose();}}><Trans>Continue to download</Trans></Button>
      </div>
    </div>
  </Modal>;
}
