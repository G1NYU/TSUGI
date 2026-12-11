import { useEffect, useRef, type ReactNode } from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { TsugiBrand, TsugiMediaIcon } from '@/components/tsugi-brand';
import { TsugiAppSettingsIcon, TsugiWorkspaceSettingsIcon } from '@/components/tsugi-icons';
import { useDesktopArea } from '@/lib/desktop-area';
import { mediaDestinations } from './media-navigation';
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
  return <><aside ref={rail} className={'tsugi-desktop-rail ' + className} data-ui="tsugi-desktop-rail" data-area={area} aria-label={sectionLabel}>
    <button type="button" className="tsugi-rail-brand" disabled={disabled} onClick={actions.openWelcome} title={allMedia} aria-label={allMedia}>
      <TsugiBrand className="tsugi-rail-signature" />
      <span className="tsugi-rail-context" aria-hidden="true">{sectionLabel}</span>
    </button>
    <div className="tsugi-rail-body">
      <div className="tsugi-rail-workspace">{children}</div>
      <div className="tsugi-rail-bottom">
        {(utilities || footer) && <div className="tsugi-rail-utilities">{utilities}{footer&&<div className="tsugi-rail-local">{footer}</div>}</div>}
        <span className="tsugi-rail-label" aria-hidden="true"><Trans>Media sections</Trans></span>
        <nav className={'tsugi-rail-media ' + mediaClassName} aria-label={t({ id: 'Media sections', message: 'Media sections' })}>
          {mediaDestinations(actions).map(({ id, label, open }) => <button type="button" key={id} data-name={id} disabled={disabled} onClick={() => id === 'video' && onVideoOpen ? onVideoOpen() : open()} aria-current={area === id ? 'page' : undefined} title={label} aria-label={label}><TsugiMediaIcon area={id} /></button>)}
        </nav>
        <div className="tsugi-rail-footer" data-ui="tsugi-shared-rail-footer"><TsugiReleaseShortcut disabled={disabled} className="tsugi-rail-global"/>{globalSettings && <button type="button" className="tsugi-rail-global" disabled={disabled} onClick={actions.openSettings} title={settings} aria-label={settings}><TsugiAppSettingsIcon /><span>{settings}</span></button>}</div>
      </div>
    </div>
  </aside>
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
