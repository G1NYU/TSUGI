import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { FiX } from 'react-icons/fi';
import ReactMarkdown from 'react-markdown';
import { WatchIcon } from '@/components/shell/watch-icons';
import { useDesktopArea } from '@/lib/desktop-area';
import {
  checkTsugiRelease,downloadTsugiUpdate,getTsugiReleaseSnapshot,getTsugiUpdateSnapshot,installTsugiUpdate,
  prepareTsugiUpdateInBackground,readTsugiAutoCheck,readTsugiAutoDownload,readTsugiInstalledBuild,subscribeTsugiRelease,subscribeTsugiUpdate,supportsTsugiReleaseCheck,supportsTsugiReleaseInstall,
  safeTsugiReleaseNotesLink,tsugiReleasePage,TSUGI_RELEASES,type TsugiUpdate,type TsugiRelease,writeTsugiAutoCheck,writeTsugiAutoDownload,
} from '@/lib/hosts/shell/tsugi-release';
import './tsugi-release-settings.css';
import { isOfficialMigrationBuild, migrationHighlights } from '@/lib/migration-notice';
import { StagedProgressBar } from './staged-progress';

function useLatestRelease() {
  return React.useSyncExternalStore(subscribeTsugiRelease,getTsugiReleaseSnapshot,getTsugiReleaseSnapshot);
}

export function TsugiReleaseShortcut({className='',disabled=false}:{className?:string;disabled?:boolean}){
  const area=useDesktopArea(), release=useLatestRelease(), updateId=React.useId();
  if(!supportsTsugiReleaseCheck()||!area?.openUpdates)return null;
  const available=release?.status==='newer-release';
  const latestTag=release?.latestTag??'';
  const label=t`Tsugi updates`;
  const update=available?t`Update available: ${latestTag}`:undefined;
  return <button type="button" className={'tsugi-release-shortcut '+className} data-ui="tsugi-release-shortcut" data-release-available={available||undefined} aria-label={label} aria-describedby={available?updateId:undefined} title={update??label} disabled={disabled} onClick={area.openUpdates}>
    <i className="tsugi-release-shortcut-icon" aria-hidden="true"><WatchIcon name="Update"/></i>
    <span><Trans>Updates</Trans></span>
    {available&&<span id={updateId} hidden>{update}</span>}
  </button>;
}

const mib=(bytes:number)=>new Intl.NumberFormat(undefined,{maximumFractionDigits:1}).format(bytes/1048576);
function updateError(error:string){
  switch(error){
    case 'update-authorization-cancelled':return t`Windows administrator approval was canceled. TSUGI is still open; retry when you’re ready.`;
    case 'update-authorization-unavailable':return t`Windows administrator approval couldn’t start. TSUGI is still open. Check your Windows account and retry.`;
    case 'update-other-session-active':return t`Another Windows session is using TSUGI. Close that copy before trying again.`;
    case 'update-fast-unavailable':return t`Fast preparation couldn’t finish. TSUGI is still open. Retry or check for an update again.`;
    case 'update-release-changed':return t`The release changed while downloading. Close this window and check for updates again.`;
    case 'update-integrity':return t`The update didn’t pass verification. Download it again.`;
    case 'update-manual-setup-required':return t`This update needs the official Windows installer. Open the release on GitHub.`;
    case 'update-storage':return t`The update couldn’t be saved. Check free disk space and try again.`;
    case 'update-shutdown-blocked':return t`TSUGI couldn’t close safely. Close the player or reader, or pause active downloads, then try again.`;
    case 'update-setup-unavailable':return t`The update couldn’t start. Try again or open the release on GitHub.`;
    case 'update-not-ready':return t`The update is no longer ready. Download it again.`;
    case 'update-busy':return t`An update is already in progress. Try again in a moment.`;
    case 'update-rate-limit':return t`GitHub has limited update requests. Try again in a few minutes.`;
    default:return t`The update couldn’t finish. Check your connection and try again.`;
  }
}
function updateTitle(update:TsugiUpdate){
  switch(update.phase){
    case 'authorizing':return t`Waiting for Windows approval`;
    case 'downloading':return t`Downloading update`;
    case 'verifying-hash':return t`Verifying download`;
    case 'verifying-stage':return t`Preparing update`;
    case 'ready-to-restart':return t`Ready to install`;
    case 'installing':return t`Installing update`;
    case 'error':return t`Update couldn’t finish`;
    case 'idle':return t`Update`;
  }
}

function UpdateDialog({update,release,releaseUrl,onClose}:{update:TsugiUpdate;release:TsugiRelease|null;releaseUrl:string;onClose:()=>void}){
  const dialog=React.useRef<HTMLDialogElement>(null), title=React.useId();
  React.useEffect(()=>{
    const node=dialog.current;
    if(node&&!node.open)node.showModal();
  },[]);
  const progress=update.phase==='authorizing'||update.phase==='downloading'||update.phase==='verifying-hash'||update.phase==='verifying-stage'?update:null;
  const ready=update.phase==='ready-to-restart'?update:null;
  const downloaded=progress?mib(progress.bytesDownloaded):'';
  const total=progress?mib(progress.totalBytes):'';
  const speed=progress?mib(progress.speed):'';
  const verifiedTag=ready?.tag??'';
  const label=updateTitle(update);
  const setup=update.phase!=='idle'&&update.mode==='setup';
  const fallback=update.phase==='error'&&update.error==='update-fast-unavailable'&&release?.setupAvailable===true;
  const stages=[{id:'download',label:t`Download`},{id:'verify',label:t({id:'Verify',message:'Verify'})},{id:'install',label:t`Install`}];
  return <dialog ref={dialog} className="tsugi-update-dialog" data-ui="tsugi-update-dialog" aria-labelledby={title}
    onCancel={event=>{event.preventDefault();event.stopPropagation();onClose();}}>
    <header>
      <h3 id={title} aria-live="polite">{label}</h3>
      <button type="button" className="tsugi-update-close" data-focus="own" aria-label={t`Close update progress`} onClick={onClose}><FiX aria-hidden/></button>
    </header>
    {update.phase!=='idle'&&<small className="tsugi-release-version">{setup?<Trans>Windows installer</Trans>:<Trans>Fast update</Trans>}</small>}
    {progress&&<>
      {progress.phase==='authorizing'?<p><Trans>Approve Windows administrator access when prompted. TSUGI stays open.</Trans></p>:progress.phase==='downloading'?<p>{setup?<Trans>Downloading the Windows installer. Installation will take longer after TSUGI closes.</Trans>:<Trans>You can close this window. The download will continue while you use TSUGI.</Trans>}</p>:
        progress.phase==='verifying-stage'?<p><Trans>Preparing and checking the new version while TSUGI stays open.</Trans></p>:<p>{setup?<Trans>Checking the Windows installer against the published SHA-256 checksum.</Trans>:<Trans>Checking the download against the published SHA-256 checksum.</Trans>}</p>}
      <StagedProgressBar stages={stages} current={progress.phase==='authorizing'||progress.phase==='downloading'?0:1} label={label}
        value={progress.phase==='downloading'&&progress.totalBytes>0?progress.bytesDownloaded:undefined} max={progress.totalBytes}
        valueText={progress.phase==='downloading'&&progress.totalBytes>0?t`${downloaded} of ${total} MiB`:label}/>
      {progress.phase!=='authorizing'&&progress.phase!=='verifying-stage'&&progress.totalBytes>0&&<div className="tsugi-update-transfer" aria-hidden="true">
        <span><Trans>{downloaded} of {total} MiB</Trans></span>
        {progress.phase==='downloading'&&progress.speed>0&&<span><Trans>{speed} MiB/s</Trans></span>}
      </div>}
    </>}
    {ready&&<>
      <StagedProgressBar stages={stages} current={2} label={label} state={ready.retryError?'error':'queued'}/>
      <p className="tsugi-release-verified"><Trans>{verifiedTag} · SHA-256 verified</Trans></p>
      <p>{setup?<Trans>TSUGI will close for the full Windows installer, which takes longer, then reopen.</Trans>:<Trans>TSUGI will close to apply the verified update, then reopen.</Trans>}</p>
      {ready.retryError&&<p role="alert">{updateError(ready.retryError)}</p>}
    </>}
    {update.phase==='installing'&&<><StagedProgressBar stages={stages} current={2} label={label}/><p role="status"><Trans>Preparing to close TSUGI safely.</Trans></p></>}
    {update.phase==='error'&&<p role="alert">{updateError(update.error)}</p>}
    {(ready||(update.phase==='error'&&update.error!=='update-release-changed'))&&<footer>
      {ready?<button type="button" className="tsugi-read-action tsugi-update-primary" data-focus="own" onClick={()=>void installTsugiUpdate()}>{ready.retryError?<Trans>Retry installation</Trans>:setup?<Trans>Install Windows update</Trans>:<Trans>Install update</Trans>}</button>:
        update.phase==='error'&&update.error==='update-manual-setup-required'?<a href={releaseUrl} target="_blank" rel="noopener noreferrer" className="tsugi-release-link"><Trans>View release on GitHub</Trans></a>:
        <button type="button" className="tsugi-read-action tsugi-update-primary" data-focus="own" onClick={()=>{if(update.phase==='error')void downloadTsugiUpdate(update.installWhenReady,update.mode);}}>{update.phase==='error'&&update.installWhenReady?<Trans>Retry download and install</Trans>:<Trans>Retry download</Trans>}</button>}
      {fallback&&<button type="button" className="tsugi-read-action" data-focus="own" onClick={()=>void downloadTsugiUpdate(true,'setup')}><Trans>Download and install (Windows installer)</Trans></button>}
      {fallback&&<small><Trans>The Windows installer will take longer after TSUGI closes.</Trans></small>}
    </footer>}
  </dialog>;
}

export function TsugiReleaseSettings(){
  const release=useLatestRelease();
  const update=React.useSyncExternalStore(subscribeTsugiUpdate,getTsugiUpdateSnapshot,getTsugiUpdateSnapshot);
  const [busy,setBusy]=React.useState(false),[error,setError]=React.useState<'unavailable'|'rate-limit'|null>(null),[popup,setPopup]=React.useState(false);
  const [automatic,setAutomatic]=React.useState(readTsugiAutoCheck),[preferenceError,setPreferenceError]=React.useState(false);
  const [background,setBackground]=React.useState(readTsugiAutoDownload);
  const launcher=React.useRef<HTMLButtonElement>(null);
  const installNote=React.useId();
  if(!supportsTsugiReleaseCheck())return null;
  const offered=release?.status==='newer-release';
  const latestTag=release?.latestTag??'';
  const packageSize=release?mib(release.packageBytes):'';
  const downloadable=offered&&release.canDownload===true&&supportsTsugiReleaseInstall()&&(release.installMode==='fast'||release.installMode==='setup');
  const setupOnly=release?.installMode==='setup';
  const active=update.phase!=='idle';
  const displaySetup=active?update.mode==='setup':setupOnly;
  const updating=update.phase==='authorizing'||update.phase==='downloading'||update.phase==='verifying-hash'||update.phase==='verifying-stage'||update.phase==='installing';
  const installed=readTsugiInstalledBuild();
  const version=installed.version??release?.currentVersion??(release?.status==='same-build'?release.latestTag.slice(1):null);
  const installedCommit=installed.commit??release?.currentCommit;
  const currentLabel=version?'v'+version:null;
  const title=busy?t`Checking for updates…`:error?t`Couldn’t check for updates`:offered?t`Update available`:
    release?.status==='same-build'?t`You’re up to date.`:release?t`Check this build on GitHub`:t`Check for a newer version`;
  function closePopup(){
    setPopup(false);
    window.requestAnimationFrame(()=>launcher.current?.focus({preventScroll:true}));
  }

  return <section className="tsugi-app-general" data-ui="tsugi-release-settings" aria-label={t`Tsugi updates`}>
    <h3><Trans>Updates</Trans></h3>
    {isOfficialMigrationBuild()&&<details className="tsugi-release-disclosure" data-ui="tsugi-migration-notes">
      <summary><Trans>What’s new in TSUGI 1.1.0</Trans></summary>
      <div className="tsugi-release-notes"><p>{migrationHighlights()}</p></div>
    </details>}
    <div className="tsugi-release-result">
      <div role={error?'alert':'status'} aria-atomic="true">
        <strong>{title}</strong>
        {error?<p>{error==='rate-limit'?<Trans>GitHub is limiting update checks. Try again later.</Trans>:<Trans>Check your connection and try again.</Trans>}</p>:
          offered?<p>{latestTag}{displaySetup&&<> · <Trans>{packageSize} MiB</Trans></>}</p>:
          release&&release.status!=='same-build'?<p><Trans>Latest stable: {latestTag}. Automatic installation isn’t available for this build.</Trans></p>:null}
      </div>
      {offered&&!displaySetup&&release.installMode==='fast'&&<p>{release.installReason==='machine-eligible'?<Trans>Fast update · approve Windows administrator access before restart</Trans>:<Trans>Fast update · prepares before restart</Trans>}</p>}
      {offered&&displaySetup&&<p><Trans>Windows installer · longer installation after closing</Trans></p>}
      {offered&&release.installMode==='manual'&&<p><Trans>Open the official release for installer repair. TSUGI cannot safely apply this update automatically.</Trans></p>}
      {currentLabel&&<p className="tsugi-release-version"><Trans>Installed {currentLabel}</Trans></p>}
    </div>
    <div className="tsugi-release-actions">
      {downloadable&&<button ref={launcher} type="button" className="tsugi-read-action tsugi-update-primary" disabled={busy} aria-describedby={active?undefined:installNote} onClick={()=>{
        setPopup(true);
        if(update.phase==='ready-to-restart'&&!update.retryError)void installTsugiUpdate();
        else if(!active)void downloadTsugiUpdate(true,setupOnly?'setup':'fast');
      }}>{active?(update.phase==='ready-to-restart'?(update.retryError?<Trans>View downloaded update</Trans>:update.mode==='setup'?<Trans>Install Windows update</Trans>:<Trans>Install update</Trans>):<Trans>View update progress</Trans>):setupOnly?<Trans>Download and install (Windows installer)</Trans>:<Trans>Download and install</Trans>}</button>}
      <button type="button" className="tsugi-read-action" disabled={busy||updating} onClick={()=>{
        setBusy(true);setError(null);
        void checkTsugiRelease().catch((reason:unknown)=>setError(
          reason instanceof Error&&reason.message==='release-rate-limit'?'rate-limit':'unavailable',
        )).finally(()=>setBusy(false));
      }}><Trans>Check for updates</Trans></button>
      {release&&<a href={tsugiReleasePage(release)} target="_blank" rel="noopener noreferrer" className="tsugi-release-link"><Trans>View release on GitHub</Trans></a>}
      {!release&&<a href={TSUGI_RELEASES} target="_blank" rel="noopener noreferrer" className="tsugi-release-link"><Trans>Browse GitHub releases</Trans></a>}
    </div>
    {downloadable&&!active&&<p id={installNote}>{setupOnly?<Trans>This installation uses the full Windows installer. TSUGI will close for installation and reopen.</Trans>:<Trans>TSUGI will close only after the new version is prepared, then reopen automatically.</Trans>}</p>}
    {release?.installReason==='all-users'&&<details className="tsugi-release-disclosure">
      <summary><Trans>About faster updates</Trans></summary>
      <p><Trans>This copy is installed for all Windows users. Per-user installs support fast updates. To switch, back up your data, download the official installer, uninstall the current copy without removing personal data, then run Setup normally and choose Install for me. Your installed personal data is separate from the program files.</Trans></p>
    </details>}
    {popup&&<UpdateDialog update={update} release={release} releaseUrl={release?tsugiReleasePage(release):TSUGI_RELEASES} onClose={closePopup}/>}
    <label className="tsugi-reader-setting-toggle">
      <span><strong><Trans>Check for updates at startup</Trans></strong><small><Trans>Checks in the background. Nothing installs without your approval.</Trans></small></span>
      <input className="tsugi-settings-switch" type="checkbox" checked={automatic} onChange={event=>{
        setPreferenceError(false);
        try{writeTsugiAutoCheck(event.currentTarget.checked);setAutomatic(event.currentTarget.checked);}
        catch{setPreferenceError(true);}
      }}/>
    </label>
    {supportsTsugiReleaseInstall()&&<label className="tsugi-reader-setting-toggle">
      <span><strong><Trans>Download updates in the background</Trans></strong><small><Trans>Requires startup checks. Prepares fast updates when no administrator approval is needed. Restart only when you choose Install update. Full Windows installers and administrator approval require a separate choice.</Trans></small></span>
      <input className="tsugi-settings-switch" type="checkbox" checked={background} disabled={!automatic} onChange={event=>{
        setPreferenceError(false);
        try{writeTsugiAutoDownload(event.currentTarget.checked);setBackground(event.currentTarget.checked);void prepareTsugiUpdateInBackground();}
        catch{setPreferenceError(true);}
      }}/>
    </label>}
    {preferenceError&&<p role="alert"><Trans>Couldn’t save your update preference.</Trans></p>}
    {release&&<>
      <details className="tsugi-release-disclosure">
        <summary><Trans>Release notes</Trans></summary>
        <div className="tsugi-release-notes">
          {release.notes?<ReactMarkdown skipHtml disallowedElements={['img']} urlTransform={safeTsugiReleaseNotesLink}
            components={{a:({href,children})=>href?<a href={href} target="_blank" rel="noopener noreferrer">{children}</a>:<>{children}</>}}>
            {release.notes}
          </ReactMarkdown>:<p><Trans>No release notes provided.</Trans></p>}
        </div>
      </details>
    </>}
    {(currentLabel||installedCommit||release)&&<details className="tsugi-release-disclosure">
      <summary><Trans>Build details</Trans></summary>
      <dl className="tsugi-release-metadata">
        <dt><Trans>Installed version</Trans></dt><dd>{currentLabel??t`Unknown`}</dd>
        <dt><Trans>Installed build</Trans></dt><dd><code>{installedCommit??t`Unknown`}</code></dd>
        {release&&<>
          <dt><Trans>Latest stable build</Trans></dt><dd><code>{release.latestCommit}</code></dd>
          <dt><Trans>Published SHA-256</Trans></dt><dd><code>{release.sha256}</code></dd>
        </>}
      </dl>
    </details>}
  </section>;
}
