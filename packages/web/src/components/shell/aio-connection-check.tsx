import React from 'react';
import { Trans } from '@lingui/react/macro';
import { currentAioResumeAccount } from '@/app/desktop-landing/home-aio-resume';
import { currentServer } from '@/lib/jellyfin/servers';
import { JellyfinClient, JellyfinError } from '@/lib/jellyfin/client';
import type { UserDto } from '@/lib/jellyfin/types';

type Result = 'checking'|'connected'|'login'|'unavailable';

/** A check of the existing unlocked account only. Never sign in, switch users,
 * expose the server URL/token, or send a request before the user clicks. */
export function AioConnectionCheck({onManage}:{onManage:()=>void}) {
  const account=currentAioResumeAccount();
  const [result,setResult]=React.useState<{account:NonNullable<typeof account>;status:Result}>();
  const controller=React.useRef<AbortController|null>(null);
  React.useEffect(()=>()=>{const running=controller.current;controller.current=null;running?.abort();},[]);
  const same=!!account&&result?.account.base===account.base&&result.account.userId===account.userId&&result.account.token===account.token;
  const status=same?result!.status:undefined;
  async function check(){
    if(!account||status==='checking')return;
    controller.current?.abort();
    const running=new AbortController();controller.current=running;
    const timer=window.setTimeout(()=>running.abort(),8000);
    setResult({account,status:'checking'});
    try{
      const client=new JellyfinClient(account.base,account.token);
      const user=await client.get<UserDto>('/Users/Me',undefined,running.signal);
      if(controller.current===running)setResult({account,status:user.Id===account.userId?'connected':'login'});
    }catch(error){
      if(controller.current===running)setResult({account,status:error instanceof JellyfinError&&(error.status===401||error.status===403)?'login':'unavailable'});
    }finally{window.clearTimeout(timer);if(controller.current===running)controller.current=null;}
  }
  return <div className="space-y-2" data-ui="aio-connection-check">
    <h4><Trans>AIOStreams</Trans></h4>
    <p role="status">{!account?(currentServer()?<Trans>Sign in or unlock your profile to check the connection.</Trans>:<Trans>No server configured.</Trans>):status==='connected'?<Trans>Connected. Your profile was verified.</Trans>:status==='login'?<Trans>Sign in again or unlock the correct profile.</Trans>:status==='unavailable'?<Trans>Server did not respond. Try again when it is available.</Trans>:status==='checking'?<Trans>Checking connection…</Trans>:<Trans>Not checked in this panel.</Trans>}</p>
    <div className="flex flex-wrap gap-2">
      {account&&<button type="button" className="tsugi-read-action" disabled={status==='checking'} onClick={()=>void check()}><Trans>Test connection</Trans></button>}
      <button type="button" className="tsugi-read-action" onClick={onManage}><Trans>Open AIOStreams</Trans></button>
    </div>
  </div>;
}
