import type { EngineSource, EngineSourceInventory } from '@/lib/hosts/shell/reader-engines';
import type { LocalRedoHealthReceipt } from './redo-local-health';
export type VerifiedRedoHealth=LocalRedoHealthReceipt;
export type RedoHealthStatus='readable'|'unavailable'|'unverified';
const WEEK=7*24*60*60*1000;
export function redoDirectoryHealth(inventory:EngineSourceInventory|null,rows:readonly EngineSource[],receipts:readonly VerifiedRedoHealth[],now:number) {
  const statuses=new Map<string,RedoHealthStatus>();
  const current=new Set(inventory?.nodes??[]);
  const exact=new Map<string,VerifiedRedoHealth|null>();
  if(inventory?.engine==='kotatsu-redo'&&inventory.complete&&/^[a-f0-9]{40}$/.test(inventory.revision??'')&&/^[a-f0-9]{64}$/.test(inventory.healthRuntime??'')&&Number.isSafeInteger(now)){
    for(const r of receipts){
      if(r.revision!==inventory.revision||r.runtimeRevision!==inventory.healthRuntime||!Number.isSafeInteger(r.checkedAt)||r.checkedAt<0||r.checkedAt>now||now-r.checkedAt>=WEEK)continue;
      const key=r.sourceId+':'+r.sourceBinding;
      exact.set(key,exact.has(key)?null:r);
    }
  }
  for(const row of rows){
    let status:RedoHealthStatus='unverified';
    if(row.desktopReadable!==true||row.upstreamBroken||row.pageSupport==='viewer-required')status='unavailable';
    else if(row.identity.engine==='kotatsu-redo'&&row.identity.kind==='source'&&current.has(row)&&/^[a-f0-9]{64}$/.test(row.sourceBinding??'')){
      const observation=exact.get(row.identity.id+':'+row.sourceBinding);
      if(observation?.status==='readable'||observation?.status==='unavailable')status=observation.status;
    }
    statuses.set(row.identity.id,status);
  }
  const readable=rows.filter(row=>statuses.get(row.identity.id)==='readable');
  const unverified=rows.filter(row=>statuses.get(row.identity.id)==='unverified');
  const unavailable=rows.filter(row=>statuses.get(row.identity.id)==='unavailable');
  const eligible=rows.filter(row=>statuses.get(row.identity.id)!=='unavailable');
  return {eligible,readable,unverified,unavailable,statuses};
}
