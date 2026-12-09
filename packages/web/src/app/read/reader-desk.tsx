import { useId, type ReactNode } from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import './reader-desk.css';

type ReaderDeskProps = {
  title: string;
  subtitle: string;
  navOpen: boolean;
  settingsOpen: boolean;
  focusMode: boolean;
  topStart?: ReactNode;
  topActions?: ReactNode;
  navigation: ReactNode;
  reading: ReactNode;
  settings: ReactNode;
  footer: ReactNode;
  onDismissPanels: () => void;
  children?: ReactNode;
};

/** The supplied Desk layout. Readers supply real data and engine state. */
export function ReaderDeskFrame(props: ReaderDeskProps) {
  const titleId = useId();
  return <section className="tsugi-reader-desk" data-ui="reader-desk" data-variant="desk" data-nav={props.navOpen}
    data-settings={props.settingsOpen} data-focus={props.focusMode} aria-labelledby={titleId}>
    <header className="rd-topbar">
      <div className="rd-brand" aria-label={t`TSUGI Reader`}>
        <span className="rd-mark" aria-hidden="true"/>
        <span className="rd-brand-name" aria-hidden="true">TSUGI<small><Trans>Reader</Trans></small></span>
      </div>
      {props.topStart}
      <div className="rd-title rd-top-title">
        <strong id={titleId} title={props.title}>{props.title}</strong>
        <span title={props.subtitle}>{props.subtitle}</span>
      </div>
      <div className="rd-top-actions">{props.topActions}</div>
    </header>
    <div className="rd-workbench">
      <aside className="rd-sidebar" aria-label={t`Book navigation`} inert={!props.navOpen||props.focusMode}>{props.navigation}</aside>
      <section className="rd-reading-area" aria-label={t`Reading canvas`}>{props.reading}</section>
      <aside className="rd-inspector" aria-label={t`Reader settings`} inert={!props.settingsOpen||props.focusMode}>{props.settings}</aside>
      <button className={`rd-shade${!props.focusMode&&(props.navOpen||props.settingsOpen)?' rd-visible':''}`} type="button"
        aria-label={t`Close reader panels`} tabIndex={-1} onClick={props.onDismissPanels}/>
    </div>
    <footer className="rd-footer">{props.footer}</footer>
    {props.children}
  </section>;
}
