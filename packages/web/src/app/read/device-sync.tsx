import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { BrushRefresh } from '@/components/tsugi-icons';
import { readRequest } from '@/lib/hosts/shell/reading';
import { sha256 } from '@noble/hashes/sha2.js';
import { copyToClipboard } from '@aiostreams/ui/utils/clipboard';

export type DeviceSyncStatus = { connected: boolean; server: string | null; lastSync: number | null };
export async function deviceSyncStatus(): Promise<DeviceSyncStatus> {
  const status = await readRequest<DeviceSyncStatus>({kind:'device-sync-status'});
  if (typeof status.connected !== 'boolean') throw Error(t({id:'Device sync status unavailable.',message:'Device sync status unavailable.'}));
  return status;
}

async function copyFingerprint(value: string, setFeedback: (value: string) => void) {
  // Compute locally. Never send the raw password or key to a web service.
  const bytes = new TextEncoder().encode(value);
  let hash: string;
  try { hash = Array.from(sha256(bytes), byte => byte.toString(16).padStart(2, '0')).join(''); }
  finally { bytes.fill(0); }
  await copyToClipboard(hash, {
    onSuccess: () => setFeedback(t({id:'SHA-256 fingerprint copied. Only the fingerprint is on your clipboard.',message:'SHA-256 fingerprint copied. Only the fingerprint is on your clipboard.'})),
    onError: () => setFeedback(t({id:'Automatic copy unavailable. Copy the fingerprint from the displayed prompt.',message:'Automatic copy unavailable. Copy the fingerprint from the displayed prompt.'})),
  });
}

function PrivateSyncGuide({busy}: {busy: boolean}) {
  const password = React.useRef<HTMLInputElement>(null);
  const [ready, setReady] = React.useState(false);
  const [feedback, setFeedback] = React.useState('');
  function copyAdminFingerprint() {
    const value = password.current?.value || '';
    if (busy || value.length < 24) return;
    if(password.current)password.current.value='';
    setReady(false);
    void copyFingerprint(value, setFeedback);
  }
  return <details className="reader-sync-guide" data-ui="reader-private-sync-guide">
    <summary className="font-semibold"><Trans id="Set up a private free server">Set up a private free server</Trans></summary>
    <div className="space-y-3 pt-3 text-sm text-[--tsugi-muted]">
      <p><Trans id="Private SyncYomi Railway manual hosting">Railway is an optional no-cost host for a private SyncYomi service. A one-click TSUGI deployment template is not yet available. Follow the manual pilot guide if you want to create your own instance.</Trans></p>
      <p><Trans id="Railway free trial and plan">A new account starts with a trial ($5 usage or 30 days). When it ends, switch to Free and redeploy. Free includes $5 of usage each month without a card; services pause when the allowance runs out. Do not select a paid plan or add payment details.</Trans></p>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        <a className="underline underline-offset-4 text-[--tsugi-ink]" href="https://docs.railway.com/pricing/free-plan" target="_blank" rel="noopener noreferrer"><Trans id="Railway Free plan details">Railway Free plan details</Trans></a>
        <a className="underline underline-offset-4 text-[--tsugi-ink]" href="https://github.com/G1NYU/TSUGI/tree/research/tsugi-sync-pilot/services/sync-pilot" target="_blank" rel="noopener noreferrer"><Trans id="Private sync deployment guide">Private sync deployment guide</Trans></a>
      </div>
      <ol className="list-decimal space-y-3 pl-5">
        <li><Trans id="Railway private sync service settings">Create one project and one service with the pilot branch and service root /services/sync-pilot. Attach a persistent volume at /config before deployment, enable Serverless sleep and configure the public HTTPS gateway and health check as described in the deployment guide.</Trans></li>
        <li className="space-y-2">
          <p><Trans id="Railway operator password fingerprint">Generate a unique operator password of at least 24 characters in your password manager. Paste it into the local helper below and copy the fingerprint into the Railway variable PILOT_ADMIN_PASSWORD_SHA256. Initially leave PILOT_DEVICE_KEY_HASHES empty. The helper clears the password after computing its fingerprint.</Trans></p>
          <div className="reader-sync-fingerprint">
            <label className="yomi-repository-field">
              <span><Trans id="Operator password (local helper only)">Operator password (local helper only)</Trans></span>
              <input ref={password} className="tsugi-read-input w-full" type="password" autoComplete="new-password" maxLength={512} spellCheck={false} disabled={busy} onChange={event=>{setReady(event.target.value.length>=24);setFeedback('');}}/>
            </label>
            <button type="button" className="tsugi-read-action" disabled={busy||!ready} onClick={copyAdminFingerprint}><Trans id="Copy operator password fingerprint">Copy operator password fingerprint</Trans></button>
          </div>
          {feedback&&<p role="status">{feedback}</p>}
        </li>
        <li><Trans id="Private sync initialize operator">Deploy and open your generated Railway HTTPS domain. Sign in as tsugi-admin with your operator password, then initialize the separate SyncYomi administrator account with a different strong password. Keep the administration URL and credentials private.</Trans></li>
        <li><Trans id="Private sync key allowlist setup">Generate a separate device API key in SyncYomi for your library. Paste it into the Device API key field below, use Copy key fingerprint, and add the resulting digest to the Railway variable PILOT_DEVICE_KEY_HASHES. Redeploy while retaining the same volume. Never put raw passwords or API keys in the repository, chat or build logs.</Trans></li>
      </ol>
      <p><Trans id="Railway sync cold start">A free service may sleep when idle. If the first connection fails, allow it to wake and retry. Keep local reading data and backups; cloud storage and availability are limited.</Trans></p>
    </div>
  </details>;
}

export function DeviceSyncSettings({status, busy, run, onStatus, sync}: {
  status: DeviceSyncStatus | null; busy: boolean;
  run: (work: () => Promise<void>) => Promise<void>;
  onStatus: (value: DeviceSyncStatus) => void; sync: () => void;
}) {
  const endpoint = React.useRef<HTMLInputElement>(null);
  const token = React.useRef<HTMLInputElement>(null);
  const [keyReady,setKeyReady] = React.useState(false);
  const [fingerprintFeedback,setFingerprintFeedback] = React.useState('');
  return <section className="tsugi-reading-settings-index max-w-3xl" data-ui="reader-device-sync">
    <div className="space-y-4">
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
      </> : status ? <>
        <div className="space-y-2">
          <h3 className="font-semibold"><Trans id="Choose a SyncYomi server">Choose a SyncYomi server</Trans></h3>
          <p className="text-sm text-[--tsugi-muted]"><Trans id="Sync existing server or create">Already have a private SyncYomi v2 service that both devices can reach? Use it directly below. No NAS or Railway account is needed if you have a compatible hosted server.</Trans></p>
          <PrivateSyncGuide busy={busy}/>
        </div>
        <form className="grid gap-3" onSubmit={event=>{
          event.preventDefault();
          const key=token.current?.value.trim()||'';
          const server=endpoint.current?.value.trim()||'';
          if(token.current)token.current.value='';
          setKeyReady(false);setFingerprintFeedback('');
          if(key&&server)void run(async()=>onStatus(await readRequest<DeviceSyncStatus>({kind:'device-sync-pair',server,token:key})));
        }}>
          <h3 className="font-semibold"><Trans id="Connect TSUGI">Connect TSUGI</Trans></h3>
          <label className="yomi-repository-field">
            <span><Trans id="SyncYomi server">SyncYomi server</Trans></span>
            <input ref={endpoint} className="tsugi-read-input w-full" type="url" required maxLength={512} placeholder="https://sync.example.org" autoComplete="url" disabled={busy} spellCheck={false}/>
          </label>
          <label className="yomi-repository-field">
            <span><Trans id="Device API key">Device API key</Trans></span>
            <input ref={token} className="tsugi-read-input w-full" type="password" required maxLength={512} autoComplete="new-password" spellCheck={false} disabled={busy} onChange={event=>{setKeyReady(!!event.target.value.trim());setFingerprintFeedback('');}}/>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" className="tsugi-read-action tsugi-series-primary" disabled={busy}><Trans id="Connect device sync">Connect device sync</Trans></button>
            <button type="button" className="tsugi-read-action" disabled={busy||!keyReady} onClick={()=>{const key=token.current?.value.trim();if(key)void copyFingerprint(key,setFingerprintFeedback);}}><Trans id="Copy key fingerprint">Copy key fingerprint</Trans></button>
          </div>
          {fingerprintFeedback&&<p role="status" className="text-sm text-[--tsugi-muted]">{fingerprintFeedback}</p>}
          <p className="text-sm text-[--tsugi-muted]"><Trans id="Device sync key check help">Enter the HTTPS server URL and private device key, then select Connect device sync to check the connection. The key stays encrypted on Windows after pairing. Copy key fingerprint is only needed for a private gateway allowlist; it never copies the raw key.</Trans></p>
        </form>
      </> : <button type="button" className="tsugi-read-action" disabled={busy} onClick={()=>void run(async()=>onStatus(await deviceSyncStatus()))}><Trans id="Check device sync connection">Check device sync connection</Trans></button>}
      <div className="space-y-2 pt-2">
        <h3 className="font-semibold"><Trans id="Set up Komikku">Set up Komikku</Trans></h3>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-[--tsugi-muted]">
          <li><Trans id="Komikku sync service instructions">In Komikku, open Settings → Data and storage → Sync, select SyncYomi and enter the same server and private key.</Trans></li>
          <li><Trans id="Komikku safe sync data">Enable manga, chapters and history only. Turn off app, source and private settings, categories and trackers before the first sync.</Trans></li>
          <li><Trans id="Komikku install matching sources">Install the same manga extension and language source on both devices so chapter and page identities match.</Trans></li>
        </ol>
        <h3 className="font-semibold pt-2"><Trans id="Switch between devices">Switch between devices</Trans></h3>
        <p className="text-sm text-[--tsugi-muted]"><Trans id="Komikku manual sync handoff">Before changing devices, close the chapter and use Sync now on the device you are leaving. Sync on the other device before resuming.</Trans></p>
        <p className="text-sm text-[--tsugi-muted]"><Trans id="Reader sync limits">Only the installed extension manga library and reading metadata sync, not downloads, source logins, web-source sessions, books or light novels. Both devices need matching manga sources.</Trans> <Trans id="Device sync no images">No page images or downloaded chapters are uploaded.</Trans></p>
        <details className="reader-sync-guide">
          <summary className="font-semibold"><Trans id="Device sync troubleshooting">Troubleshooting</Trans></summary>
          <ul className="list-disc space-y-2 pl-5 pt-3 text-sm text-[--tsugi-muted]">
            <li><Trans id="Sync connection troubleshooting">Connection rejected? Check the HTTPS URL, key, and private gateway allowlist. On an idle free host, wait briefly for it to wake before retrying.</Trans></li>
            <li><Trans id="Sync missing page troubleshooting">Missing progress? Confirm the same extension and language source, close the chapter on the outgoing device, wait for that device to finish syncing, then sync on the receiving device.</Trans></li>
            <li><Trans id="Sync uncertain troubleshooting">If a sync may have reached the server but was not confirmed, inspect the saved position on both devices before trying again. TSUGI does not automatically retry uncertain writes.</Trans></li>
          </ul>
        </details>
      </div>
    </div>
  </section>;
}
