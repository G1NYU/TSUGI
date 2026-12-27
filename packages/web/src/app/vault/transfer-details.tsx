import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { ask } from '@/lib/hosts/shell/bridge';
import { revealCompletedVaultFile } from './completed-file';
import { TaskProgress } from '@/components/shell/staged-progress';
import { vaultEta, vaultTransferRate, type VaultQueueRow } from './queue-model';
import { isVaultVideo } from './transfer';

function byteLabel(bytes:number) {
  if(bytes<1024)return t`${bytes} B`;
  if(bytes<1048576){const kib=(bytes/1024).toFixed(1);return t`${kib} KiB`;}
  const mib=(bytes/1048576).toFixed(1);return t`${mib} MiB`;
}

function TransferSpeed({speed,active}:{speed:number;active:boolean}) {
  const [samples,setSamples]=useState<number[]>([]);
  const latest=useRef(speed);
  latest.current=speed;
  useEffect(()=>{
    if(!active)return;
    const timer=window.setInterval(()=>setSamples(old=>[...old.slice(-29),latest.current]),2000);
    return()=>window.clearInterval(timer);
  },[active]);
  const maximum=Math.max(1,...samples);
  return <section className="kura-transfer-speed" aria-label={t`Transfer speed history`}>
    <header><h3><Trans>Transfer speed</Trans></h3><strong>{active?vaultTransferRate(speed):'—'}</strong></header>
    {samples.length>1?<svg viewBox="0 0 280 76" role="img" aria-label={t`Recent measured speed for this download`} className="tsugi-dashboard-sparkline">
      <path d={samples.map((n,i)=>(i?'L':'M')+(i/(samples.length-1)*280).toFixed(1)+' '+(72-n/maximum*68).toFixed(1)).join(' ')} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
    </svg>:<p className="tsugi-vault-hint">{active?<Trans>Collecting transfer samples…</Trans>:<Trans>Speed history is collected while this inspector is open and the download is running.</Trans>}</p>}
  </section>;
}

export function VaultTransferDetails({row,stateLabel,connectionLimit,completedActions,onClose}:{row:VaultQueueRow;stateLabel:string;connectionLimit?:number;completedActions?:ReactNode;onClose:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const mounted=useRef(false);
  const [busy,setBusy]=useState(false);
  const [revealBusy,setRevealBusy]=useState(false);
  const [revealError,setRevealError]=useState(false);
  const [digest,setDigest]=useState('');
  const [expected,setExpected]=useState('');
  const [problem,setProblem]=useState(false);
  useEffect(()=>{
    mounted.current=true;
    const node=dialog.current;if(node&&!node.open)node.showModal();
    return()=>{mounted.current=false;if(node?.open)node.close();};
  },[]);
  const compare=expected.trim().toLowerCase();
  const validExpected=/^[0-9a-f]{64}$/.test(compare);
  async function checksum(){
    setBusy(true);setProblem(false);setDigest('');
    const request=crypto.randomUUID();
    try{
      const answer=await ask({type:'vault-checksum',request,id:row.id},'vault-checksum-result',{timeoutMs:60000,matches:message=>message.request===request,errors:false});
      if(!mounted.current)return;
      if(answer.digest&&/^[0-9a-f]{64}$/.test(answer.digest))setDigest(answer.digest);
      else setProblem(true);
    }catch{if(mounted.current)setProblem(true);}
    finally{if(mounted.current)setBusy(false);}
  }
  const remaining=row.state==='downloading'?vaultEta(row.bytes,row.total,row.speed||0):null;
  return <dialog ref={dialog} className="tsugi-global-settings kura-import-review kura-transfer-details" aria-label={t`Download details`} data-ui="vault-transfer-details" onCancel={event=>{event.preventDefault();onClose();}}>
    <header><div><h2><Trans>Download details</Trans></h2><p>{row.vault_title}</p></div><button type="button" className="tsugi-read-action" onClick={onClose}><Trans>Close</Trans></button></header>
    <dl className="kura-import-facts">
      <dt><Trans>Status</Trans></dt><dd>{stateLabel}</dd>
      <dt><Trans>Transferred</Trans></dt><dd>{byteLabel(row.bytes)}{row.total!==null&&row.total>0&&<> / {byteLabel(row.total)}</>}</dd>
      <dt><Trans>Time remaining</Trans></dt><dd>{remaining===null?'—':t`${remaining} sec`}</dd>
      <dt><Trans>Source</Trans></dt><dd>{row.vault_direct===true?<Trans>Direct file</Trans>:row.vault_direct===false?<Trans>Managed media</Trans>:<Trans>Local transfer</Trans>}</dd>
      {row.state==='downloading'&&row.activeConnections!==undefined&&<><dt><Trans>Active engine connections</Trans></dt><dd>{row.activeConnections}</dd></>}
      {row.state!=='done'&&row.vault_direct===true&&!isVaultVideo(row.vault_title)&&connectionLimit!==undefined&&<><dt><Trans>Next transfer connection ceiling</Trans></dt><dd>{connectionLimit}</dd></>}
      {row.vault_path?<><dt><Trans>File</Trans></dt><dd className="break-all">{row.vault_path}</dd></>:row.vault_destination&&<><dt><Trans>Destination folder</Trans></dt><dd className="break-all">{row.vault_destination}</dd></>}
    </dl>
    {row.state!=='done'&&<TaskProgress label={t`Download progress`} stage={stateLabel} value={row.total?Math.min(row.bytes,row.total):undefined} max={row.total||undefined} state={row.state==='failed'?'error':row.state==='downloading'?'running':row.state}/>}
    {row.state!=='done'&&<TransferSpeed speed={row.speed||0} active={row.state==='downloading'}/>}
    {row.error&&<p role="alert" className="kura-import-description">{row.error}</p>}
    {row.state==='done'&&<section className="kura-integrity" aria-label={t`Completed file`}>
      <h3><Trans>Completed file</Trans></h3>
      <div className="flex flex-wrap gap-3">{completedActions}<button type="button" className="tsugi-read-action" disabled={revealBusy} onClick={async()=>{setRevealBusy(true);setRevealError(false);const revealed=await revealCompletedVaultFile(row.id);if(mounted.current){setRevealBusy(false);setRevealError(!revealed);}}}><Trans>Show in folder</Trans></button></div>
      {revealError&&<p role="alert"><Trans>The original file could not be located or opened. Reconnect its drive or restore the file to its original path.</Trans></p>}
    </section>}
    {row.state==='done'&&<section className="kura-integrity" aria-label={t`File integrity`}>
      <h3><Trans>File integrity</Trans></h3>
      <p className="tsugi-vault-hint"><Trans>Calculate SHA-256 for the completed local file. Compare it with the checksum published by the file's distributor, if you have one.</Trans></p>
      <label><span><Trans>Expected SHA-256 (optional)</Trans></span><input className="tsugi-read-input" value={expected} maxLength={70} onChange={event=>setExpected(event.target.value)} placeholder={t`64 hexadecimal characters`} autoComplete="off" spellCheck={false}/></label>
      {compare&&!validExpected&&<p role="status" className="tsugi-vault-hint"><Trans>Enter a valid 64-character hexadecimal checksum to compare.</Trans></p>}
      <button className="tsugi-read-action" type="button" disabled={busy} onClick={()=>void checksum()}>{busy?<Trans>Calculating…</Trans>:<Trans>Calculate SHA-256</Trans>}</button>
      {digest&&<><label><span><Trans>Calculated SHA-256</Trans></span><input readOnly className="tsugi-read-input kura-checksum-digest" value={digest} onFocus={event=>event.currentTarget.select()}/></label>
        <p role="status" className="tsugi-vault-hint" data-checksum-result={validExpected?(digest===compare?'match':'mismatch'):'calculated'}>{!validExpected?<Trans>Calculated, not compared with an expected checksum.</Trans>:digest===compare?<Trans>Checksum matches.</Trans>:<Trans>Checksum does not match.</Trans>}</p></>}
      {problem&&<p role="alert" className="tsugi-vault-hint"><Trans>The file could not be checked. It may have moved, changed, or another check may be running.</Trans></p>}

    </section>}
  </dialog>;
}
