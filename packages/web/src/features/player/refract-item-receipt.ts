import React from 'react';
import { t } from '@lingui/core/macro';
import { toast } from 'sonner';
import { appBridge } from '@/lib/hosts/shell/bridge';
import { listAddonProfiles, refractServerStatus, refractServerItemReceipt, subscribeAddonProfileScope } from '@/lib/hosts/shell/stremio';
import { serverRefractScope, serverWatchIdentity, type ServerMedia } from '@/lib/playback/server-refract-identity';
import { useSession } from '@/lib/jellyfin/session';
import { useFeature } from '@/lib/jellyfin/server-info';
import { requestItem } from '@/lib/jellyfin/queries';
import type { BaseItemDto } from '@/lib/jellyfin/types';
import { navigate, to } from '@/lib/paths';

/** Explicit local receipt lookup: no per-poster native calls, provider lookup,
 * history mutation, or inference from a title/series name. */
export function useRefractItemReceipt(item: BaseItemDto) {
  const {client,user}=useSession();
  const history=useFeature('history');
  const native=appBridge();
  const enabled=history&&native?.platform==='windows'&&!!native.stremioAddons&&!!user.Id&&!!item.Id&&
    (item.Type==='Episode'||item.Type==='Movie');
  const revision=React.useRef(0);
  const notice=React.useRef<string|number>(undefined);
  const clear=React.useCallback(()=>{
    ++revision.current;
    if(notice.current!==undefined)toast.dismiss(notice.current);
    notice.current=undefined;
  },[]);
  React.useEffect(()=>{
    const off=subscribeAddonProfileScope(clear);
    return()=>{off();clear();};
  },[client,user.Id,item.Id,clear]);
  return enabled ? () => {
    clear();
    const run=revision.current;
    const id=toast.loading(t`Checking local Refract receipt…`);
    notice.current=id;
    const settingsAction={label:t`Account settings`,onClick:()=>navigate(to.settings('account'))};
    const show=(message:string,manage=false)=>{
      if(run!==revision.current)return;
      toast(message,{id,action:manage?settingsAction:undefined});
    };
    void (async()=>{
      const scope=await serverRefractScope(client.base,user.Id);
      if(run!==revision.current)return;
      if(!scope)return show(t`Could not verify this server account for Refract.`,true);
      let identity=serverWatchIdentity(item);
      if(!identity&&item.Type==='Episode'&&(item as ServerMedia).aiostreams?.sharedId&&item.SeriesId){
        const parent=await requestItem(client,user.Id!,item.SeriesId);
        identity=serverWatchIdentity(item,parent);
      }
      if(run!==revision.current)return;
      if(!identity)return show(t`No exact Refract identity is available for this item.`);
      const profiles=await listAddonProfiles();
      if(run!==revision.current)return;
      const profileId=profiles.activeProfileId;
      const status=await refractServerStatus(profileId,scope);
      if(run!==revision.current)return;
      if(!status.bindingId)return show(t`This server account is not linked to Refract.`,true);
      const receipt=await refractServerItemReceipt(profileId,scope,status.bindingId,identity);
      if(receipt.state==='sent')show(t`Refract: Sent. The latest local viewing receipt confirms delivery.`);
      else if(receipt.state==='queued')show(receipt.reason?t`Refract: Queued · retry pending`:t`Refract: Queued`,true);
      else if(receipt.state==='needs-attention')show(
        receipt.reason==='refract-auth'||receipt.reason==='refract-scope'?t`Refract: Needs attention · check key`:t`Refract: Needs attention · watch not sent`,true);
      else show(t`No retained Refract delivery receipt for this exact item. Local history is unchanged.`);
    })().catch(()=>show(t`Could not read the local Refract delivery receipt. Check account settings or try again.`,true));
  } : null;
}
