import type { ReactNode } from 'react';

export type ExtensionProviderChoice = {
  id: string;
  label: string;
  description?: string;
  mark: string;
  selected: boolean;
  busy?: boolean;
  unavailable?: string;
  onSelect: () => void;
};

/** A single provider switch, separate from repository and legacy recovery actions. */
export function ReaderExtensionHeader({ providers, tools, label }: {
  providers: readonly ExtensionProviderChoice[];
  tools: ReactNode;
  label: string;
}) {
  return <header className="yomi-extension-header" data-ui="extension-header" data-active-provider={providers.find(row=>row.selected)?.id}>
    <div className="yomi-extension-providers" role="group" aria-label={label}>
      {providers.map(row => <button key={row.id} type="button" className="yomi-extension-provider" data-provider={row.id}
        aria-label={row.label} aria-description={row.unavailable || row.description}
        aria-pressed={row.selected} disabled={row.busy || !!row.unavailable} title={row.unavailable} onClick={row.onSelect}>
        <img src={row.mark} alt="" width={36} height={36} draggable={false}/>
        <span className="yomi-extension-provider-name"><strong>{row.label}</strong>
          {(row.unavailable || row.description) && <small>{row.unavailable || row.description}</small>}
        </span>
        <span className="yomi-extension-selected-mark" aria-hidden="true"/>
      </button>)}
    </div>
    <div className="yomi-extension-tools">{tools}</div>
  </header>;
}
