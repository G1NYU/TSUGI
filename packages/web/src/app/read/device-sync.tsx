import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { BrushRefresh } from '@/components/tsugi-icons';
import { readRequest } from '@/lib/hosts/shell/reading';

export type DeviceSyncStatus = { connected: boolean; server: string | null; lastSync: number | null };
export async function deviceSyncStatus(): Promise<DeviceSyncStatus> {
  const status = await readRequest<DeviceSyncStatus>({kind:'device-sync-status'});
  if (typeof status.connected !== 'boolean') throw Error(t({id:'Device sync status unavailable.',message:'Device sync status unavailable.'}));
  return status;
}

export function DeviceSyncSettings({status, busy, run, onStatus, sync}: {
  status: DeviceSyncStatus | null; busy: boolean;
  run: (work: () => Promise<void>) => Promise<void>;
  onStatus: (value: DeviceSyncStatus) => void; sync: () => void;
}) {
  const endpoint = React.useRef<HTMLInputElement>(null);
  const token = React.useRef<HTMLInputElement>(null);
  return <section className="tsugi-reading-settings-index max-w-3xl" data-ui="reader-device-sync">
    <div className="space-y-3">
      <h2 className="text-xl font-semibold"><Trans id="Device sync">Device sync</Trans></h2>
      <p className="text-sm text-[--tsugi-muted]"><Trans id="Sync your manga reading position with Komikku">Pick up the same chapter and page in TSUGI and Komikku using a reachable SyncYomi server. This connection applies to the manga library on this Windows device.</Trans></p>
      {status?.connected ? <>
        <div className="tsugi-read-row flex-wrap gap-3">
          <span className="min-w-0"><strong className="block"><Trans id="SyncYomi connected">SyncYomi connected</Trans></strong><small className="break-all text-[--tsugi-muted]">{status.server}</small></span>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="tsugi-read-action" disabled={busy} onClick={sync}><BrushRefresh aria-hidden/><Trans id="Sync now">Sync now</Trans></button>
            <button type="button" className="tsugi-read-action" disabled={busy} onClick={()=>void run(async()=>onStatus(await readRequest<DeviceSyncStatus>({kind:'device-sync-disconnect'})))}><Trans id="Disconnect">Disconnect</Trans></button>
          </div>
        </div>
        <p role="status" className="text-sm text-[--tsugi-muted]">{status.lastSync ? <><Trans id="Last verified sync">Last verified sync</Trans> · {new Date(status.lastSync).toLocaleString()}</> : <Trans id="Paired, not synced yet">Paired, not synced yet</Trans>}</p>
      </> : status ? <form className="grid gap-3" onSubmit={event=>{
        event.preventDefault();
        const key=token.current?.value.trim()||'';
        const server=endpoint.current?.value.trim()||'';
        if(token.current)token.current.value='';
        if(key&&server)void run(async()=>onStatus(await readRequest<DeviceSyncStatus>({kind:'device-sync-pair',server,token:key})));
      }}>
        <label className="yomi-repository-field">
          <span><Trans id="SyncYomi server">SyncYomi server</Trans></span>
          <input ref={endpoint} className="tsugi-read-input w-full" type="url" required maxLength={512} placeholder="https://sync.example.org" autoComplete="url" disabled={busy} spellCheck={false}/>
        </label>
        <label className="yomi-repository-field">
          <span><Trans id="Device API key">Device API key</Trans></span>
          <input ref={token} className="tsugi-read-input w-full" type="password" required maxLength={512} autoComplete="new-password" spellCheck={false} disabled={busy}/>
        </label>
        <button type="submit" className="tsugi-read-action justify-self-start" disabled={busy}><Trans id="Connect device sync">Connect device sync</Trans></button>
        <p className="text-sm text-[--tsugi-muted]"><Trans id="SyncYomi hosting requirement">Use your own private API key from a SyncYomi v2 service that both devices can reach. No NAS is required if the service is hosted online. The key stays encrypted on Windows.</Trans></p>
      </form> : <button type="button" className="tsugi-read-action" disabled={busy} onClick={()=>void run(async()=>onStatus(await deviceSyncStatus()))}><Trans id="Check device sync connection">Check device sync connection</Trans></button>}
      <div className="space-y-2 pt-3">
        <h3 className="font-semibold"><Trans id="Set up Komikku">Set up Komikku</Trans></h3>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-[--tsugi-muted]">
          <li><Trans id="Komikku sync service instructions">In Komikku, open Settings → Data and storage → Sync, select SyncYomi and enter the same server and private key.</Trans></li>
          <li><Trans id="Komikku safe sync data">Enable manga, chapters and history only. Turn off app, source and private settings, categories and trackers before the first sync.</Trans></li>
          <li><Trans id="Komikku manual sync handoff">Before changing devices, close the chapter and use Sync now on the device you are leaving. Sync on the other device before resuming.</Trans></li>
        </ol>
        <p className="text-sm text-[--tsugi-muted]"><Trans id="Reader sync limits">Only the installed extension manga library and reading metadata sync, not downloads, source logins, web-source sessions, books or light novels. Both devices need matching manga sources.</Trans></p>
      </div>
    </div>
  </section>;
}
