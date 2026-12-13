import type { ComponentProps, ReactNode, Ref } from 'react';
import { t } from '@lingui/core/macro';
import { FiArrowRight, FiSearch, FiX } from 'react-icons/fi';
import './screening-search-bar.css';

type Props = Omit<ComponentProps<'form'>, 'children' | 'className'> & {
  inputRef: Ref<HTMLInputElement>;
  inputId?: string;
  inputLabel: string;
  placeholder: string;
  query: string;
  limit: number;
  shortcut?: string;
  submitDisabled?: boolean;
  closeLabel: string;
  onQueryChange(query: string): void;
  onClose(): void;
  children?: ReactNode;
};

/** In-workspace video search, shared by Theme Videos and INK. */
export function ScreeningSearchBar({
  inputRef, inputId, inputLabel, placeholder, query, limit, shortcut, submitDisabled,
  closeLabel, onQueryChange, onClose, children, ...form
}: Props) {
  const search = t`Search`;
  return <form {...form} className="screening-search">
    <label className="screening-search-field"><FiSearch aria-hidden/>
      <input id={inputId} ref={inputRef} type="search" aria-label={inputLabel} aria-keyshortcuts={shortcut}
        value={query} maxLength={limit} placeholder={placeholder} onChange={event => onQueryChange(event.currentTarget.value)}/>
    </label>
    {children}
    <button className="screening-search-submit" type="submit" disabled={submitDisabled} aria-label={search} title={search}>
      <FiArrowRight aria-hidden/>
    </button>
    <button className="screening-search-close" type="button" aria-label={closeLabel} title={closeLabel} onClick={onClose}>
      <FiX aria-hidden/>
    </button>
  </form>;
}
