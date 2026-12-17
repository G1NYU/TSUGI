import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { FiCheck, FiMoreHorizontal } from 'react-icons/fi';
import { DropdownMenu, DropdownMenuItem, DropdownMenuLabel } from '@aiostreams/ui/dropdown-menu';
import { SourceLanguageMark } from './source-language-mark';
import { CompactSearch } from '@/components/shell/search-controls';
import { sourceLanguageEnabled, uniqueSourceLanguages, type SourceMetadata } from './source-metadata';

type LanguageLabel = (language: string) => string;

export function SourceLanguageMenu({ members, selected, label, busy, onSelect }: {
  members: readonly SourceMetadata[]; selected: SourceMetadata; label: LanguageLabel;
  busy: boolean; onSelect: (source: SourceMetadata) => void;
}) {
  const options = uniqueSourceLanguages(members, selected).sort((a, b) => label(a.lang).localeCompare(label(b.lang)));
  if (!selected.lang) return null;
  const activeLanguage = label(selected.lang);
  const mark = <SourceLanguageMark language={selected.lang} />;
  if (options.length < 2) return <span className="yomi-source-language-chip yomi-source-language-static" data-ui="source-language-indicator">
    {mark}<span>{activeLanguage}</span>
  </span>;
  return <DropdownMenu align="end" className="yomi-transfer-menu yomi-source-language-menu" aria-label={t`Source languages`}
    trigger={<button type="button" className="tsugi-read-action yomi-source-language-chip" data-ui="source-language-indicator" aria-disabled={busy || undefined} aria-label={t`Change source language: ${activeLanguage}`}>
      {mark}<span>{activeLanguage}</span><FiMoreHorizontal aria-hidden />
    </button>}>
    <DropdownMenuLabel><Trans id="Source language">Source language</Trans></DropdownMenuLabel>
    {options.map(item => <DropdownMenuItem key={item.lang} role="menuitemradio" data-focus="own" disabled={busy} aria-checked={selected.lang === item.lang} textValue={label(item.lang)}
      onSelect={() => { if (item.id !== selected.id) onSelect(item); }}>
      <SourceLanguageMark language={item.lang} /><span className="flex-1 break-words">{label(item.lang)}</span>{selected.lang === item.lang && <FiCheck aria-hidden />}
    </DropdownMenuItem>)}
  </DropdownMenu>;
}

export function SourceLanguageSettings({ name, members, hidden, label, busy, saveError, onToggle, onClose }: {
  name: string; members: readonly SourceMetadata[]; hidden: ReadonlySet<string>; label: LanguageLabel;
  busy: boolean; saveError: boolean; onToggle: (source: SourceMetadata, enabled: boolean) => void; onClose: () => void;
}) {
  const dialog = React.useRef<HTMLDialogElement>(null);
  const [query, setQuery] = React.useState('');
  const options = uniqueSourceLanguages(members).sort((a, b) => label(a.lang).localeCompare(label(b.lang)));
  const term = query.trim().toLocaleLowerCase();
  const visible = options.filter(item => `${label(item.lang)} ${item.lang}`.toLocaleLowerCase().includes(term));
  React.useEffect(() => {
    const node = dialog.current;
    if (node && !node.open) node.showModal();
    return () => { if (node?.open) node.close(); };
  }, []);
  return <dialog ref={dialog} className="tsugi-global-settings yomi-source-language-settings" data-ui="source-language-settings"
    aria-label={t`Source languages`} onCancel={event => { event.preventDefault(); onClose(); }}>
    <header><h2><Trans id="Source languages">Source languages</Trans></h2><button type="button" className="tsugi-read-action" onClick={onClose}><Trans id="Close">Close</Trans></button></header>
    <p className="mt-4 break-words font-semibold">{name}</p>
    <p className="my-3 text-sm text-[--tsugi-muted]"><Trans id="Enable languages for Browse and global search. Saved manga and progress stay unchanged.">Enable languages for Browse and global search. Saved manga and progress stay unchanged.</Trans></p>
    {saveError && <p className="tsugi-read-error" role="alert"><Trans id="Could not save your source languages.">Could not save your source languages.</Trans></p>}
    {options.length > 12 && <CompactSearch fieldClass="mb-2" value={query} maxLength={80} onChange={event => setQuery(event.target.value)}
      aria-label={t`Filter languages`} placeholder={t`Filter languages`} />}
    <div className="yomi-source-language-options">
      {visible.map(item => <label key={item.lang} className="tsugi-read-row gap-3">
        <input type="checkbox" className="shrink-0" checked={sourceLanguageEnabled(item, hidden)} disabled={busy} onChange={event => onToggle(item, event.target.checked)} />
        <SourceLanguageMark language={item.lang} /><span className="min-w-0 break-words">{label(item.lang)}</span>
      </label>)}
    </div>
    {!options.length && !busy && <p className="py-3 text-sm text-[--tsugi-muted]"><Trans id="No languages are available for this extension.">No languages are available for this extension.</Trans></p>}
    {!!options.length && !visible.length && <p className="py-3 text-sm text-[--tsugi-muted]"><Trans id="No languages match this search.">No languages match this search.</Trans></p>}
  </dialog>;
}

/** One saved selection for source discovery, not a change to an installed package. */
export function ReaderLanguageToggle({ languages, enabled, label, busy, onApply }: {
  languages: readonly string[]; enabled: readonly string[]; label: LanguageLabel;
  busy: boolean; onApply: (languages: string[]) => boolean;
}) {
  const dialog = React.useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = React.useState<string[]>([]);
  const [query, setQuery] = React.useState('');
  const [saveError, setSaveError] = React.useState(false);
  const options = [...new Set([...languages, ...enabled])].sort((a, b) => label(a).localeCompare(label(b)));
  const term = query.trim().toLocaleLowerCase();
  const enabledCount = enabled.length;
  const labelCounts = new Map<string, number>();
  for (const code of options) {
    const name = label(code);
    labelCounts.set(name, (labelCounts.get(name) ?? 0) + 1);
  }
  const optionLabel = (code: string) => {
    const name = label(code);
    return (labelCounts.get(name) ?? 0) > 1 ? `${name} (${code.toUpperCase()})` : name;
  };
  const shown = options.filter(code => `${optionLabel(code)} ${code}`.toLocaleLowerCase().includes(term));
  const open = () => { setDraft([...enabled]); setQuery(''); setSaveError(false); dialog.current?.showModal(); };
  return <>
    <button type="button" className="tsugi-read-action yomi-source-language-chip" aria-haspopup="dialog"
      aria-label={t`Reader languages`} disabled={busy} onClick={open}>
      {enabled.length === 1 && <SourceLanguageMark language={enabled[0]} />}
      <span>{enabled.length === 1 ? label(enabled[0]) : enabled.length ? t`${enabledCount} languages` : t`All languages`}</span><FiMoreHorizontal aria-hidden />
    </button>
    <dialog ref={dialog} className="tsugi-global-settings yomi-source-language-settings" aria-label={t`Reader languages`} data-ui="reader-language-preferences">
      <header><h2><Trans id="Reader languages">Reader languages</Trans></h2>
        <button type="button" className="tsugi-read-action" onClick={() => dialog.current?.close()}><Trans id="Cancel">Cancel</Trans></button></header>
      <p className="my-3 text-sm text-[--tsugi-muted]"><Trans id="Show only these languages in Browse, Extensions and global search. Saved manga and progress stay unchanged.">Show only these languages in Browse, Extensions and global search. Saved manga and progress stay unchanged.</Trans></p>
      {saveError && <p className="tsugi-read-error" role="alert"><Trans id="Could not save your source languages.">Could not save your source languages.</Trans></p>}
      <CompactSearch fieldClass="mb-2" value={query} maxLength={80} onChange={event => setQuery(event.target.value)} aria-label={t`Filter languages`} placeholder={t`Filter languages`} />
      <div className="yomi-source-language-options">
        {shown.map(code => <label key={code} className="tsugi-read-row gap-3">
          <input type="checkbox" className="shrink-0" checked={draft.includes(code)} onChange={event => { const checked = event.currentTarget.checked; setDraft(previous => checked ? [...previous, code] : previous.filter(item => item !== code)); }} />
          <SourceLanguageMark language={code} /><span className="min-w-0 break-words">{optionLabel(code)}</span>
        </label>)}
      </div>
      {!shown.length && <p className="py-3 text-sm text-[--tsugi-muted]"><Trans id="No languages match this search.">No languages match this search.</Trans></p>}
      <footer className="mt-4 flex flex-wrap justify-end gap-3">
        <button type="button" className="tsugi-read-action" onClick={() => setDraft([])}><Trans id="Show all languages">Show all languages</Trans></button>
        <button type="button" className="tsugi-read-action tsugi-series-primary" disabled={busy} onClick={() => {
          if (onApply(draft)) dialog.current?.close(); else setSaveError(true);
        }}><Trans id="Apply languages">Apply languages</Trans></button>
      </footer>
    </dialog>
  </>;
}
