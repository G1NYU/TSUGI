import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { BrushClose } from '@/components/tsugi-icons';
import type { readRequest } from '@/lib/hosts/shell/reading';
import type { SourceMetadata } from './source-metadata';
import { checkedSourcePermission, checkedSourceRevocation, type ReaderNetworkOperation, type ReaderNetworkScope, type ReaderSourcePermission } from './native-reader-registry';
import './reader-settings-overlays.css';

function operationName(operation: ReaderNetworkOperation) {
  switch (operation) {
    case 'popular': return t({ id: 'Browse catalogue', message: 'Browse catalogue' });
    case 'search': return t({ id: 'Search', message: 'Search' });
    case 'details': return t({ id: 'Title details', message: 'Title details' });
    case 'pages': return t({ id: 'Chapter page lists', message: 'Chapter page lists' });
    case 'image': return t({ id: 'Page images', message: 'Page images' });
  }
}
function Scope({ scope }: { scope: ReaderNetworkScope }) {
  return <dl className="space-y-3 break-words text-sm">
    <div><dt className="mb-1 font-medium"><Trans id="Source operations">Source operations</Trans></dt>
      <dd className="text-[--tsugi-muted]">{scope.operations.length ? scope.operations.map(operationName).join(' · ') : <Trans id="None reviewed">None reviewed</Trans>}</dd></div>
    <div><dt className="mb-1 font-medium"><Trans id="Metadata origins">Metadata origins</Trans></dt>
      <dd className="text-[--tsugi-muted]">{scope.metadataOrigins.length ? <ul className="space-y-1">{scope.metadataOrigins.map(origin=><li key={origin}>{origin}</li>)}</ul> : <Trans id="None reviewed">None reviewed</Trans>}</dd></div>
    <div><dt className="mb-1 font-medium"><Trans id="Media origins">Media origins</Trans></dt>
      <dd className="text-[--tsugi-muted]">{scope.mediaOrigins.length ? <ul className="space-y-1">{scope.mediaOrigins.map(origin=><li key={origin}>{origin}</li>)}</ul> : <Trans id="None reviewed">None reviewed</Trans>}</dd></div>
  </dl>;
}

/** Only native review can grant network access. The renderer never sends an
 * origin, operation, approval bit, or publisher identity to authorize it. */
export function SourcePermissions({ source, busy, request, onClose }: {
  source: SourceMetadata; busy: boolean; request: typeof readRequest; onClose: () => void;
}) {
  const dialog = React.useRef<HTMLDialogElement>(null);
  const initial = React.useRef<Promise<ReaderSourcePermission> | null>(null);
  const [permission, setPermission] = React.useState<ReaderSourcePermission | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState('');
  const [notice, setNotice] = React.useState('');
  const working = busy || loading;
  const fail = (reason: unknown) => reason instanceof Error ? reason.message : t({ id: 'Could not verify source permissions.', message: 'Could not verify source permissions.' });
  React.useEffect(() => {
    const node=dialog.current;
    if (node && !node.open) node.showModal();
    let live=true;
    const pending=initial.current ||= request<unknown>({ kind:'source-permissions', source: source.id }).then(value=>checkedSourcePermission(value,source.id));
    pending.then(value=>{if(live)setPermission(value);},reason=>{if(live)setError(fail(reason));}).finally(()=>{if(live)setLoading(false);});
    return ()=>{live=false;if(node?.open)node.close();};
  }, [source.id, request]);
  async function refresh() {
    setPermission(null);
    const value=await request<unknown>({kind:'source-permissions',source: source.id});
    setPermission(checkedSourcePermission(value,source.id));
  }
  async function reload() {
    if (working) return;
    setLoading(true);setError('');setNotice('');
    try { await refresh(); } catch(reason){setError(fail(reason));}
    finally{setLoading(false);}
  }
  async function change(kind: 'review-source-permissions' | 'revoke-source-permissions') {
    if(working || !permission || permission.status==='metadata-only' || (kind==='revoke-source-permissions' && permission.status!=='approved'))return;
    setLoading(true);setError('');setNotice('');setPermission(null);
    try {
      const result=await request<unknown>({kind,source:source.id});
      if(kind==='review-source-permissions'){
        if((result as {status?:string})?.status==='cancelled')setNotice(t({id:'Review cancelled.',message:'Review cancelled.'}));
        else checkedSourcePermission(result,source.id);
      }else checkedSourceRevocation(result,source.id);
      // The reply may have been lost or approval invalidated. Only a fresh
      // authoritative status is displayed, never an optimistic grant/revoke.
      await refresh();
    }catch(reason){setError(fail(reason));}
    finally{setLoading(false);}
  }
  return <dialog ref={dialog} className="tsugi-global-settings tsugi-settings-surface tsugi-reader-preferences-modal" data-ui="source-permissions" aria-modal="true" aria-label={t({id:'Network permissions',message:'Network permissions'})} onCancel={event=>{event.preventDefault();if(!working)onClose();}}>
    <header className="tsugi-reader-preferences-header"><h2><Trans id="Network permissions">Network permissions</Trans></h2><button type="button" className="tsugi-read-action tsugi-reader-preferences-close" data-focus="own" aria-label={t`Close`} disabled={working} onClick={onClose}><BrushClose aria-hidden/></button></header>
    <section className="tsugi-settings-section tsugi-reader-source-panel">
      <div className="mb-4"><h3 className="break-words font-semibold">{source.displayName || source.name}</h3>
        <p className="break-all text-xs text-[--tsugi-muted]"><Trans id="Source ID">Source ID</Trans> {source.id}</p>
        {permission && <p className="mt-1 break-all text-xs text-[--tsugi-muted]">{permission.package} · {permission.versionCodeLong}</p>}
      </div>
      {working && <p role="status" className="py-2"><Trans id="Checking network permissions…">Checking network permissions…</Trans></p>}
      {error && <p role="alert" className="my-3 break-words text-sm">{error}</p>}
      {notice && <p role="status" className="my-3 text-sm">{notice}</p>}
      {permission && <div data-permission-status={permission.status}>
        <p className="mb-1 font-medium">{permission.status==='approved' ? <Trans id="Network permission approved">Network permission approved</Trans> : permission.status==='review-required' ? <Trans id="Network permission not approved">Network permission not approved</Trans> : <Trans id="Metadata only">Metadata only</Trans>}</p>
        {permission.reason && <p className="mb-3 break-words text-sm text-[--tsugi-muted]">{permission.reason}</p>}
        {permission.status==='approved' && <p className="mb-4 text-sm text-[--tsugi-muted]">{!permission.networkPolicyVerified ? <Trans id="Network policy has not been verified by the running source. Approval is not a connection test.">Network policy has not been verified by the running source. Approval is not a connection test.</Trans> : <Trans id="Approval is not a connection test.">Approval is not a connection test.</Trans>}</p>}
        {permission.approved ? <><h4 className="mb-3 mt-4 font-semibold"><Trans id="Approved access">Approved access</Trans></h4><Scope scope={permission.approved}/></> : <><h4 className="mb-3 mt-4 font-semibold"><Trans id="Available for review">Available for review</Trans></h4><Scope scope={permission.available}/></>}
        {permission.available.reviewableMedia && <div className="mt-4 text-sm">
          <h4 className="mb-1 font-medium"><Trans id="Chapter media origins">Chapter media origins</Trans></h4>
          {permission.approved?.dynamicMediaOrigins.length ? <ul className="mb-2 space-y-1 break-words text-[--tsugi-muted]">{permission.approved.dynamicMediaOrigins.map(origin=><li key={origin}>{origin}</li>)}</ul> : <p className="mb-2 text-[--tsugi-muted]"><Trans id="No chapter media origins approved.">No chapter media origins approved.</Trans></p>}
          <p className="text-[--tsugi-muted]"><Trans id="A selected chapter page may request native review for its exact media origin. Downloads use already-approved origins only.">A selected chapter page may request native review for its exact media origin. Downloads use already-approved origins only.</Trans></p>
        </div>}
        {!permission.available.reviewableMedia && !permission.approved?.operations.includes('image') && !permission.available.operations.includes('image') && <p className="mt-4 text-sm text-[--tsugi-muted]"><Trans id="Page image access has not been reviewed for this source.">Page image access has not been reviewed for this source.</Trans></p>}
        <p className="mt-4 text-xs text-[--tsugi-muted]"><Trans id="Revoking network access keeps your library, reading progress and downloaded chapters.">Revoking network access keeps your library, reading progress and downloaded chapters.</Trans></p>
      </div>}
      <div className="mt-4 flex flex-wrap gap-2">
        {permission && permission.status!=='metadata-only' && <button className="tsugi-read-action" disabled={working} onClick={()=>void change('review-source-permissions')}><Trans id="Review network access">Review network access</Trans></button>}
        {permission?.status==='approved' && <button className="tsugi-read-action" disabled={working} onClick={()=>void change('revoke-source-permissions')}><Trans id="Revoke network access">Revoke network access</Trans></button>}
        <button className="tsugi-read-action" disabled={working} onClick={()=>void reload()}><Trans id="Reload permissions">Reload permissions</Trans></button>
      </div>
    </section>
  </dialog>;
}
