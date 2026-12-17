import { WatchIcon } from '@/components/shell/watch-icons';
import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { TsugiIcon } from '@/components/tsugi-icons';
import { useDesktopArea } from '@/lib/desktop-area';
import { checkTsugiRelease, supportsTsugiReleaseCheck, tsugiReleasePage, TSUGI_RELEASES, getTsugiReleaseSnapshot, subscribeTsugiRelease } from '@/lib/hosts/shell/tsugi-release';
import './tsugi-release-settings.css';

function useLatestRelease() {
  return React.useSyncExternalStore(subscribeTsugiRelease, getTsugiReleaseSnapshot, getTsugiReleaseSnapshot);
}

export function TsugiReleaseShortcut({ className='', disabled=false }: { className?: string; disabled?: boolean }) {
  const area = useDesktopArea();
  const release = useLatestRelease();
  const updateId = React.useId();
  if (!supportsTsugiReleaseCheck() || !area?.openUpdates) return null;
  const available = release?.status === 'newer-release';
  const latestTag = release?.latestTag ?? '';
  const label = t`Tsugi updates`;
  const update = available ? t`Update available: ${latestTag}` : undefined;
  return <button type="button" className={'tsugi-release-shortcut '+className} data-ui="tsugi-release-shortcut" data-release-available={available||undefined} aria-label={label} aria-describedby={available?updateId:undefined} title={update??label} disabled={disabled} onClick={area.openUpdates}>
    <i className="tsugi-release-shortcut-icon" aria-hidden="true"><WatchIcon name="Update"/></i>
    <span><Trans>Updates</Trans></span>
    {available&&<span id={updateId} hidden>{update}</span>}
  </button>;
}

export function TsugiReleaseSettings() {
  const [busy, setBusy] = React.useState(false);
  const release = useLatestRelease();
  const [error, setError] = React.useState(false);
  if (!supportsTsugiReleaseCheck()) return null;

  async function check() {
    setBusy(true);
    setError(false);
    try { await checkTsugiRelease(); }
    catch { setError(true); }
    finally { setBusy(false); }
  }

  return <section className="tsugi-app-general" data-ui="tsugi-release-settings" aria-label={t`Tsugi updates`}>
    <h3><TsugiIcon name="cicada" aria-hidden="true" data-ui="tsugi-cicada-update"/><Trans>Tsugi updates</Trans></h3>
    <p><Trans>Tsugi checks for the stable Windows x64 release at startup. Updates aren’t downloaded or installed automatically.</Trans></p>
    {busy&&<p role="status"><Trans>Checking Tsugi releases…</Trans></p>}
    {error&&<p role="alert"><Trans>Could not verify the official release information. No update was installed.</Trans></p>}
    {release&&!busy&&<div className="tsugi-release-result" data-newer={!error&&release.status==='newer-release'||undefined} role={error?undefined:'status'}>
      <strong>{release.latestTag}</strong>
      <p>{error?t`Last verified stable release.`:release.status==='newer-release'?t`A newer stable Tsugi release is available.`:release.status==='same-build'?t`This build matches the latest stable release.`:release.status==='different-build'?t`This build differs from the stable release. Compare versions before upgrading.`:t`Current build identity is unknown. Compare the release manually before upgrading.`}</p>
    </div>}
    <div className="tsugi-release-actions">
      {release&&<a className="tsugi-read-action tsugi-release-primary" href={tsugiReleasePage(release)} target="_blank" rel="noopener noreferrer"><Trans>Open official release</Trans></a>}
      <button className="tsugi-read-action" type="button" disabled={busy} onClick={()=>void check()}><Trans>Check stable release</Trans></button>
      {!release&&<a className="tsugi-release-history" href={TSUGI_RELEASES} target="_blank" rel="noopener noreferrer"><Trans>Browse GitHub releases</Trans></a>}
    </div>
    {release&&<>
      <details className="tsugi-release-disclosure"><summary><Trans>Release notes</Trans></summary>
        <p className="whitespace-pre-wrap break-words max-h-60 overflow-auto">{release.notes||t`No release notes provided.`}</p>
        <a className="tsugi-release-history" href={TSUGI_RELEASES} target="_blank" rel="noopener noreferrer"><Trans>Browse GitHub releases</Trans></a>
      </details>
      <details className="tsugi-release-disclosure"><summary><Trans>Build and checksum</Trans></summary>
        <dl className="tsugi-release-metadata">
          <dt><Trans>Current source revision</Trans></dt><dd>{release.currentCommit??t`Unknown`}</dd>
          <dt><Trans>Stable source revision</Trans></dt><dd>{release.latestCommit}</dd>
          <dt><Trans>Windows package size</Trans></dt><dd>{(release.packageBytes/1048576).toFixed(1)} MiB</dd>
          <dt><Trans>Published package SHA-256</Trans></dt><dd>{release.sha256}</dd>
        </dl>
        <p><Trans>The published digest has not been checked against a downloaded file. Back up your data and review manual upgrade instructions before changing installations.</Trans></p>
      </details>
    </>}
  </section>;
}
