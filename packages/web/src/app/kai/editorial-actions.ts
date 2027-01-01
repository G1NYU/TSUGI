import React from 'react';
import { t } from '@lingui/core/macro';
import { toast } from 'sonner';
import { useServerInfo } from '@/lib/jellyfin/server-info';
import { useSession } from '@/lib/jellyfin/session';
import { useItemPages } from '@/lib/jellyfin/queries';
import { useSetFavorite } from '@/lib/jellyfin/watch-state';
import { itemPath, navigate, to } from '@/lib/paths';
import type { BaseItemDtoQueryResult } from '@/lib/jellyfin/types';
import { editorialProviderIds, editorialType, exactEditorialMatch, editorialDetailIdentity, exactEditorialDetail, type EditorialItem, type EditorialDetailPane } from './editorial-identity';
import type { CardContextAction } from '@/components/media/card-context-menu';

/** Kai uses the AIO server's identity and favourites only; no native Watch writes. */
export function useKaiEditorialActions(active:boolean,detailPane?:EditorialDetailPane){
  const {client,user}=useSession();
  const {stock}=useServerInfo();
  const savedPages=useItemPages('',{filter:'favorite',types:'Movie,Series',recursive:true,enabled:active});
  const favorites=savedPages.data?.pages.flatMap(page=>page.Items??[])??[];
  const save=useSetFavorite();
  const [changed,setChanged]=React.useState<Record<string,boolean>>({});
  const [notice,setNotice]=React.useState('');
  const [pending,setPending]=React.useState(false);
  const request=React.useRef<AbortController|null>(null);
  const identity=React.useRef(user.Id);
  React.useEffect(()=>{
    identity.current=user.Id;
    setChanged({});setNotice('');setPending(false);
    return()=>{request.current?.abort();request.current=null;};
  },[client,user.Id]);
  React.useEffect(()=>{if(!active){request.current?.abort();request.current=null;setPending(false);}},[active]);
  async function resolve(item:EditorialItem,signal:AbortSignal){
    if(!editorialProviderIds(item)?.size)return undefined;
    const saved=exactEditorialMatch(item,favorites);
    if(saved)return saved;
    const result=await client.get<BaseItemDtoQueryResult>('/Items',{
      userId:user.Id,SearchTerm:item.name,IncludeItemTypes:editorialType(item),
      Recursive:true,Fields:'ProviderIds',Limit:48,
    },signal);
    return exactEditorialMatch(item,result.Items??[]);
  }
  async function resolveDetail(item:EditorialItem,pane:EditorialDetailPane,signal:AbortSignal){
    if(stock)return; // Stock Jellyfin has no portable content-ID route.
    const target=editorialDetailIdentity(item,pane);
    if(!target)return;
    const lookup=new AbortController();
    const cancel=()=>lookup.abort();
    signal.addEventListener('abort',cancel,{once:true});
    if(signal.aborted)cancel();
    const deadline=setTimeout(cancel,15000);
    try{
      const result=await client.get<BaseItemDtoQueryResult>('/Items',{
        userId:user.Id,Ids:target.itemId,Fields:'ProviderIds',
      },lookup.signal);
      return exactEditorialDetail(item,target,result);
    }finally{
      clearTimeout(deadline);
      signal.removeEventListener('abort',cancel);
    }
  }
  function reportDetailFailure(){
    const message=stock?t`Direct catalogue details require an AIOStreams server. Check your server connection.`:t`Could not verify this title on your AIO server. Check its metadata sources and try again.`;
    setNotice(message);toast.error(message);
  }
  function perform(item:EditorialItem,operation:'open'|'save'|'remove'){
    if(!active)return;
    request.current?.abort();
    const controller=new AbortController();request.current=controller;
    const owner=user.Id;
    setPending(true);setNotice('');
    void (async()=>{
      try{
        const match=operation==='open'&&detailPane
          ?await resolveDetail(item,detailPane,controller.signal)
          :await resolve(item,controller.signal);
        if(controller.signal.aborted||identity.current!==owner)return;
        if(!match){
          if(operation==='open'&&detailPane)reportDetailFailure();
          else if(operation==='open')navigate(to.search(item.name));
          else setNotice(t`No exact AIO title match. Open the title and select the correct result before saving.`);
          return;
        }
        if(operation==='open'){navigate(itemPath(match));return;}
        const favorite=operation==='save';
        await save.mutateAsync({itemId:match.Id!,favorite});
        if(!controller.signal.aborted&&identity.current===owner){
          setChanged(previous=>({...previous,[item.mediaType+':'+item.id]:favorite}));
          setNotice(favorite?t`Saved to AIO favourites.`:t`Removed from AIO favourites.`);
        }
      }catch{
        if(controller.signal.aborted||identity.current!==owner)return;
        if(operation==='open'&&detailPane)reportDetailFailure();
        else if(operation==='open')navigate(to.search(item.name));
        else setNotice(t`AIO could not update favourites. Try again.`);
      }finally{
        if(request.current===controller){request.current=null;setPending(false);}
      }
    })();
  }
  const openTitle=(item:EditorialItem)=>perform(item,'open');
  function cardActions(item:EditorialItem):CardContextAction[]{
    const key=item.mediaType+':'+item.id;
    const selected=changed[key]??!!exactEditorialMatch(item,favorites);
    return [{id:'queue',label:selected?t`Remove from AIO favourites`:t`Save to AIO favourites`,selected,disabled:pending||save.isPending,run:()=>perform(item,selected?'remove':'save')}];
  }
  return {openTitle,cardActions,notice,pending};
}
