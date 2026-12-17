import { createPortal } from 'react-dom';
import { WatchIcon } from './watch-icons';
import { useState, useEffect, useRef, type ReactNode } from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { TsugiBrand } from '@/components/tsugi-brand';
import { TsugiAppSettingsIcon, TsugiWorkspaceSettingsIcon } from '@/components/tsugi-icons';
import { useDesktopArea } from '@/lib/desktop-area';
import { RailMediaSwitcher } from './rail-media-switcher';
import { RailSelectionGlide } from './rail-selection-glide';
import { TsugiReleaseShortcut } from './tsugi-release-settings';

/** Shared desktop navigation. One scrollable body keeps the actual
 * destinations and bottom utilities reachable in short windows. */
export function TsugiRail({ area, disabled = false, children, utilities, footer, className = '', mediaClassName = '', globalSettings = true, onVideoOpen, titleStrip = true, workspaceTitle, workspaceSettings }: {
  area: 'home' | 'video' | 'music' | 'read' | 'vault';
  disabled?: boolean;
  children?: ReactNode;
  utilities?: ReactNode;
  footer?: ReactNode;
  className?: string;
  mediaClassName?: string;
  globalSettings?: boolean;
  onVideoOpen?: () => void;
  titleStrip?: boolean;
  workspaceTitle?: string;
  workspaceSettings?: { label: string; open: () => void };
}) {
  const watch = className.split(' ').includes('tsugi-watch-shared-rail');
  const [expanded, setExpanded] = useState(() => {
    try { return watch && localStorage.getItem('tsugi-watch-sidebar') === 'expanded'; }
    catch { return false; }
  });
  const toggleLabel = expanded ? t`Collapse sidebar` : t`Expand sidebar`;
  function toggle() {
    setExpanded(!expanded);
    try { localStorage.setItem('tsugi-watch-sidebar', expanded ? 'collapsed' : 'expanded'); }
    catch { /* The in-memory control still works in private mode. */ }
  }
  const [tip,setTip]=useState<{label:string;top:number;left:number}|null>(null);
  const hideTip=()=>setTip(null);
  function showTip(target:EventTarget){
    if(!watch||expanded||!(target instanceof Element))return;
    const button=target.closest('button');
    const label=button?.getAttribute('aria-label')||button?.title;
    if(!button||!label||!rail.current)return;
    const bounds=button.getBoundingClientRect();
    setTip({label,top:Math.max(4,Math.min(innerHeight-40,bounds.top+4)),left:rail.current.getBoundingClientRect().right+6});
  }
  const actions = useDesktopArea();
  const rail = useRef<HTMLElement>(null);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      const node = rail.current;
      if (event.defaultPrevented || event.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k' || !node?.getClientRects().length || node.closest('[hidden],[inert]')) return;
      // Custom drawers are modal too; never launch search behind one.
      const modal = Array.from(document.querySelectorAll('dialog[open],[role="dialog"][aria-modal="true"]')).some(element =>
        element.getClientRects().length > 0 && !element.closest('[hidden],[inert],[aria-hidden="true"]') && getComputedStyle(element).visibility === 'visible');
      if (modal) return;
      const trigger = node.querySelector<HTMLButtonElement>('[data-rail-primary="search"]');
      if (!trigger || trigger.disabled || !trigger.getClientRects().length) return;
      event.preventDefault();
      trigger.click();
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  if (!actions) return null;
  const allMedia = t({ id: 'All media', message: 'All media' });
  const settings = t({ id: 'App settings', message: 'App settings' });
  const sectionLabel = area === 'home' ? t({ id: 'Home', message: 'Home' }) : area === 'read' ? t({ id: 'Read', message: 'Read' }) : area === 'music' ? t({ id: 'Music', message: 'Music' }) : area === 'vault' ? t({ id: 'Vault', message: 'Vault' }) : t({ id: 'Movies & TV', message: 'Movies & TV' });
  const stripSettings = workspaceSettings ?? { label: t`Open app settings`, open: actions.openSettings };
  const stripTitle = workspaceTitle ?? sectionLabel;
  const StripSettingsIcon = workspaceSettings ? TsugiWorkspaceSettingsIcon : TsugiAppSettingsIcon;
  const brand = <button type="button" className="tsugi-rail-brand" disabled={disabled} onClick={actions.openWelcome} title={allMedia} aria-label={allMedia}>
    <span className="tsugi-rail-brand-copy" aria-hidden="true">
      <TsugiBrand className="tsugi-rail-signature" />
      <span className="tsugi-rail-context">{sectionLabel}</span>
    </span>
  </button>;
  return <><aside ref={rail}
    onPointerOver={e=>showTip(e.target)} onPointerOut={hideTip}
    onFocus={e=>showTip(e.target)} onBlur={hideTip} onScrollCapture={hideTip} onClickCapture={hideTip}
    data-expanded={watch ? expanded : undefined} className={'tsugi-desktop-rail ' + className} data-ui="tsugi-desktop-rail" data-area={area} aria-label={sectionLabel}>
    <div className="tsugi-rail-header" data-ui="tsugi-rail-header">{brand}</div>
    <div className="tsugi-rail-body">
      <div className="tsugi-rail-workspace">{children}<RailSelectionGlide /></div>
      <div className="tsugi-rail-bottom">
        {(utilities || footer || watch) && <div className="tsugi-rail-utilities">{utilities}{(footer || watch)&&<div className="tsugi-rail-local">{footer}{watch&&<TsugiReleaseShortcut disabled={disabled} className="tsugi-rail-global"/>}</div>}</div>}
        <RailMediaSwitcher area={area} actions={actions} disabled={disabled} className={mediaClassName} onVideoOpen={onVideoOpen}/>
        <div className="tsugi-rail-footer" data-ui="tsugi-shared-rail-footer">
          {!watch&&<TsugiReleaseShortcut disabled={disabled} className="tsugi-rail-global"/>}
          {globalSettings&&<button type="button" className="tsugi-rail-global" disabled={disabled} onClick={actions.openSettings} title={settings} aria-label={settings}><WatchIcon name="Settings" data-settings-scope="app"/><span>{settings}</span></button>}
          {watch&&<button className="watch-collapse" type="button" aria-expanded={expanded} aria-label={toggleLabel} title={toggleLabel} onClick={toggle}>
            <WatchIcon name={expanded ? 'PanelLeftClose' : 'PanelLeftOpen'}/>
          </button>}
        </div>
      </div>
    </div>
  </aside>
    {tip&&!expanded&&createPortal(<div aria-hidden="true" className="watch-rail-tip" style={{top:tip.top,left:tip.left}}>{tip.label}</div>,document.body)}
    {titleStrip && area !== 'music' && area !== 'home' && <div data-ui="tsugi-workspace-titlebar" className="tsugi-workspace-titlebar">
      <div className="tsugi-workspace-titlebar-left">
        <span><Trans>TSUGI · {stripTitle}</Trans></span>
      </div>
      <nav className="tsugi-workspace-shortcuts" aria-label={t`Workspace shortcuts`}>
        <button type="button" className="tsugi-workspace-shortcut" disabled={disabled} title={stripSettings.label} aria-label={stripSettings.label} onClick={stripSettings.open}><StripSettingsIcon /></button>
      </nav>
    </div>}
  </>;
}
