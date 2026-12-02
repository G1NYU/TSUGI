import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { AddonError,simklStatus,simklPinStart,simklPinPoll,simklPinCancel,simklDisconnect,simklSetListStatus,simklTitleSupported,simklListStatus,type SimklStatus,type SimklListStatus } from '@/lib/hosts/shell/stremio';

function feedback(code:string){
  switch(code){
    case 'simkl-auth':return t`SIMKL rejected authorization. Check the client ID or app access.`;
    case 'simkl-expired':return t`This authorization code has expired. Request a new code.`;
    case 'simkl-rate':return t`SIMKL is limiting requests. Wait before checking again.`;
    case 'simkl-network':return t`SIMKL could not be reached. Your local history is unchanged.`;
    case 'simkl-connected':return t`Disconnect the current account before connecting another.`;
    case 'simkl-disconnected':return t`Connect SIMKL for this Watch profile first.`;
    case 'simkl-invalid-title':case 'simkl-unmatched':return t`SIMKL could not match this exact title.`;
    case 'simkl-invalid-status':return t`That status does not apply to this title.`;
    case 'profile-changed':return t`The active Watch profile changed. Open SIMKL again.`;
    case 'profile-store':case 'profile-store-limit':return t`Could not save this connection in the protected profile store.`;
    default:return t`SIMKL could not complete this request.`;
  }
}
type Props={profileId:number;busy:boolean;run(work:()=>Promise<void>):Promise<void>};
export function SimklSettings({profileId,busy,run}:Props){
  const [status,setStatus]=React.useState<SimklStatus|null>(null);
  const [client,setClient]=React.useState('');
  const [error,setError]=React.useState('');
  const [confirm,setConfirm]=React.useState(false);
  const [received,setReceived]=React.useState(0);
  const [now,setNow]=React.useState(0);
  const mounted=React.useRef(false),flight=React.useRef(false);
  const elapsed=Math.max(0,Math.floor((now-received)/1000));
  const pending=status?.pin&&status.pin.expiresIn>elapsed?status.pin:null;
  const wait=Math.max(0,(status?.retryAfter??0)-elapsed,(pending?.retryAfter??0)-elapsed);
  const expiresIn=Math.max(0,(pending?.expiresIn??0)-elapsed);
  async function perform(work:()=>Promise<SimklStatus>){
    if(flight.current)return;
    flight.current=true;
    try{
      await run(async()=>{
        if(mounted.current)setError('');
        try{
          const data=await work();
          if(mounted.current){const at=Date.now();setStatus(data);setReceived(at);setNow(at);setError(data.error?feedback(data.error):'');setConfirm(false);}
        }catch(reason){
          if(mounted.current)setError(feedback(reason instanceof AddonError?reason.code:'request'));
        }
      });
    }finally{flight.current=false;}
  }
  React.useEffect(()=>{
    mounted.current=true;
    const start=setTimeout(()=>void perform(()=>simklStatus(profileId)),0);
    return()=>{mounted.current=false;clearTimeout(start);};
  },[profileId]);
  React.useEffect(()=>{
    if(!status?.pin&&!status?.retryAfter)return;
    const timer=setInterval(()=>setNow(Date.now()),1000);
    return()=>clearInterval(timer);
  },[status]);
  const validClient=/^[a-z0-9._-]{16,512}$/i.test(client.trim());
  return <section className="space-y-3" data-ui="watch-simkl">
    <h4><Trans>SIMKL</Trans></h4>
    <p><Trans>Connect SIMKL for this Watch profile using your own client ID and a browser authorization code. TSUGI never needs your password or client secret.</Trans></p>
    <a href="https://simkl.com/" target="_blank" rel="noreferrer"><Trans>SIMKL</Trans></a>
    {status?.connected?<div className="space-y-3">
      <p role="status"><Trans>Connected to SIMKL:</Trans> <strong className="break-words">{status.username}</strong></p>
      <p><Trans>Your connection is protected by your Windows account. Change SIMKL list status from a supported title. Automatic playback synchronization is not enabled yet.</Trans></p>
      {!confirm?<button type="button" className="tsugi-read-action" disabled={busy} onClick={()=>setConfirm(true)}><Trans>Disconnect</Trans></button>:<div className="space-y-2">
        <p><Trans>Remove this local connection? Your SIMKL library and TSUGI history will not be deleted.</Trans></p>
        <div className="flex flex-wrap gap-2"><button type="button" className="tsugi-read-action" disabled={busy} onClick={()=>void perform(()=>simklDisconnect(profileId))}><Trans>Confirm disconnect</Trans></button>
        <button type="button" className="tsugi-read-action" disabled={busy} onClick={()=>setConfirm(false)}><Trans>Cancel</Trans></button></div>
      </div>}
      <p><Trans>Revoke access separately in your SIMKL connected apps settings.</Trans> <a href="https://simkl.com/settings/connected-apps/" target="_blank" rel="noreferrer"><Trans>Manage connected apps</Trans></a></p>
    </div>:pending?<div className="space-y-3" aria-live="polite">
      <p><Trans>Open SIMKL in your browser and enter this authorization code:</Trans></p>
      <p className="text-xl font-medium tabular-nums select-text" data-ui="simkl-pin">{pending.code}</p>
      <a href="https://simkl.com/pin/" target="_blank" rel="noreferrer"><Trans>Open SIMKL authorization</Trans></a>
      <p><Trans>After authorizing access, check the connection below.</Trans></p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="tsugi-read-action" disabled={busy||wait>0} onClick={()=>void perform(()=>simklPinPoll(profileId))}><Trans>Check connection</Trans>{wait>0&&<span> ({wait}<Trans> s</Trans>)</span>}</button>
        <button type="button" className="tsugi-read-action" disabled={busy} onClick={()=>void perform(()=>simklPinCancel(profileId))}><Trans>Cancel</Trans></button>
      </div>
      <p className="tsugi-settings-note"><Trans>Expires in {expiresIn} seconds</Trans></p>
    </div>:status?<form className="space-y-2" onSubmit={event=>{
      event.preventDefault();if(!validClient||busy||wait>0)return;
      const id=client.trim();setClient('');void perform(()=>simklPinStart(profileId,id));
    }}>
      {status.pin&&<p role="status"><Trans>The previous code expired. Request a new code.</Trans></p>}
      <p><Trans>Create a public client in your own SIMKL developer settings.</Trans> <a href="https://simkl.com/settings/developer/" target="_blank" rel="noreferrer"><Trans>Developer settings</Trans></a></p>
      <label className="block"><Trans>SIMKL client ID</Trans><input className="tsugi-read-input w-full" type="password" autoComplete="off" maxLength={512} value={client} onChange={event=>setClient(event.target.value)} disabled={busy}/></label>
      <button type="submit" className="tsugi-read-action" disabled={busy||!validClient||wait>0}><Trans>Request authorization code</Trans>{wait>0&&<span> ({wait}<Trans> s</Trans>)</span>}</button>
    </form>:<button type="button" className="tsugi-read-action" disabled={busy} onClick={()=>void perform(()=>simklStatus(profileId))}><Trans>Check connection</Trans></button>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}

export function simklStatusLabel(value:SimklListStatus){
  switch(value){
    case 'plantowatch':return t`Plan to watch`;
    case 'watching':return t`Watching`;
    case 'hold':return t`On hold`;
    case 'completed':return t`Completed`;
    case 'dropped':return t`Dropped`;
  }
}
export function simklStatusChoices(mediaType:string):SimklListStatus[]{
  return mediaType==='movie'?['plantowatch','completed','dropped']:['plantowatch','watching','hold','completed','dropped'];
}
/** Explicit status update, never a local playback-history mutation. The
 * owning title keys the component by profile and exact identity. */
export function SimklTitleStatus({profileId,busy,run,mediaType,itemId}:Props&{mediaType:string;itemId:string}){
  const [connected,setConnected]=React.useState(false);
  const [status,setStatus]=React.useState<SimklListStatus>('plantowatch');
  const [confirm,setConfirm]=React.useState(false);
  const [saved,setSaved]=React.useState<SimklListStatus|null>(null);
  const [error,setError]=React.useState('');
  const mounted=React.useRef(false);
  const supported=simklTitleSupported(mediaType,itemId);
  React.useEffect(()=>{
    mounted.current=true;
    if(supported)void simklStatus(profileId).then(value=>{if(mounted.current)setConnected(value.connected);}).catch(()=>{});
    return()=>{mounted.current=false;};
  },[profileId,supported]);
  if(!connected||!supported)return null;
  const choices=simklStatusChoices(mediaType);
  function apply(){
    if(busy||!confirm)return;
    void run(async()=>{
      setError('');setSaved(null);setConfirm(false);
      try{const actual=await simklSetListStatus(profileId,mediaType,itemId,status);
        if(mounted.current){setSaved(actual);setStatus(actual);}
      }catch(reason){if(mounted.current)setError(feedback(reason instanceof AddonError?reason.code:'request'));}
    });
  }
  return <details data-ui="watch-simkl-list" className="tsugi-watch-optional-action space-y-2">
    <summary><Trans>SIMKL watchlist</Trans></summary>
    <p><Trans>Set the remote list status for this title. Your local watch history is unchanged.</Trans></p>
    <label className="block"><Trans>SIMKL list status</Trans><select aria-label={t`SIMKL list status`} className="tsugi-menu-select w-full" value={status} disabled={busy} onChange={event=>{const value=event.target.value;if(simklListStatus(value)){setStatus(value);setConfirm(false);setSaved(null);}}}>{choices.map(value=><option key={value} value={value}>{simklStatusLabel(value)}</option>)}</select></label>
    {confirm?<div className="space-y-2"><p><Trans>Change this title on your connected SIMKL account?</Trans></p><div className="flex flex-wrap gap-2"><button className="tsugi-read-action" type="button" disabled={busy} onClick={apply}><Trans>Confirm SIMKL status</Trans></button><button className="tsugi-read-action" type="button" disabled={busy} onClick={()=>setConfirm(false)}><Trans>Cancel</Trans></button></div></div>:<button className="tsugi-read-action" type="button" disabled={busy} onClick={()=>{setConfirm(true);setError('');}}><Trans>Apply SIMKL status</Trans></button>}
    {saved&&<p role="status"><Trans>SIMKL saved:</Trans> {simklStatusLabel(saved)}</p>}{error&&<p role="alert">{error}</p>}
  </details>;
}
