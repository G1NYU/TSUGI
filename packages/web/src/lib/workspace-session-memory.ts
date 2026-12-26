import { useLayoutEffect, useState } from 'react';

// Only local browsing controls live here, for the current renderer session.
// Never persist provider credentials, an active reader/player, or transfer
// drafts. Those continue to use their existing lifecycle and storage.
interface BrowseChoices {
  'books-query': string;
  'books-filter': 'all' | 'reading';
  'books-format': 'all' | 'epub' | 'pdf';
  'books-sort': 'recent' | 'title';
  'novel-view': 'shelf' | 'catalogue' | 'sources' | 'extensions' | 'downloads' | 'settings';
  'vault-query': string;
  'vault-filter': 'all' | 'active' | 'queued' | 'done';
  'vault-kind': 'all' | 'audio' | 'books';
  'vault-archive': { scope: string; open: boolean; page: number } | null;
}

const choices: Partial<BrowseChoices> = {};
const scroll = new Map<'books' | 'music' | 'manga' | 'vault', number>();

export function useBrowseChoice<K extends keyof BrowseChoices>(key: K, initial: BrowseChoices[K]) {
  const [value, setValue] = useState<BrowseChoices[K]>(() =>
    key in choices ? choices[key] as BrowseChoices[K] : initial);
  useLayoutEffect(() => { choices[key] = value; }, [key, value]);
  return [value, setValue] as const;
}

/**
 * Capture while the workspace is displayed. Reading scrollTop after hiding
 * or unmounting a workspace is too late: the document can already have
 * clamped it to the next hub's height. Restore after real rows are ready.
 */
export function useWorkspaceScrollMemory(
  key: 'books' | 'music' | 'manga' | 'vault',
  active: boolean,
  getPort: () => Element | null,
) {
  useLayoutEffect(() => {
    if (!active) return;
    const port = getPort();
    if (!port) return;
    const target = port === document.scrollingElement ? window : port;
    port.scrollTo({ top: scroll.get(key) ?? 0, behavior: 'instant' });
    const remember = () => { scroll.set(key, port.scrollTop); };
    // Capture actual scroll changes, not a late cleanup after DOM removal.
    target.addEventListener('scroll', remember, { passive: true });
    return () => target.removeEventListener('scroll', remember);
  }, [key, active, getPort]);
}

export const documentScrollPort = () => document.scrollingElement;
