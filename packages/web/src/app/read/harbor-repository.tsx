import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { CompactSearch } from '@/components/shell/search-controls';

export const HARBOR_REPOSITORY_URL = 'https://g1nyu.github.io/harbor-plugins/manga/repo.json';
export const HARBOR_PROVIDER_STORE_URL = 'https://github.com/keiyoushi/extensions/raw/repo/index.pb';
const ENABLED_KEY = 'tsugi-harbor-manga-repository-v1';

export function readHarborRepositoryEnabled() {
  try { return localStorage.getItem(ENABLED_KEY) === 'true'; } catch { return false; }
}
export function saveHarborRepositoryEnabled(enabled: boolean) {
  try { if (enabled) localStorage.setItem(ENABLED_KEY, 'true'); else localStorage.removeItem(ENABLED_KEY); } catch { /* Session remains usable. */ }
}

type Status = 'store-required' | 'unsupported' | 'unavailable' | 'obsolete' | 'installed' | 'available';
type Identity = {
  package: string; sourceId: string; sourceLanguage: string; domain: string;
  sourceName: string; observedVersion: string; contentWarning: 'SAFE' | 'MIXED' | 'NSFW';
};
export type HarborPlugin = {
  id: string; name: string; language: string; nsfw: boolean;
  matched: Identity | null; status: Status; currentVersion: string | null;
};
export type HarborCatalogue = {
  name: string; indexUrl: string; providerStoreUrl: string;
  providerStoreRegistered: boolean; providerCatalogueAvailable: boolean; matchedCount: number; plugins: HarborPlugin[];
};

function statusLabel(status: Status) {
  switch (status) {
    case 'store-required': return t({ id: 'Add compatible store first', message: 'Add compatible store first' });
    case 'unsupported': return t({ id: 'No reviewed match', message: 'No reviewed match' });
    case 'unavailable': return t({ id: 'Package unavailable', message: 'Package unavailable' });
    case 'obsolete': return t({ id: 'Obsolete', message: 'Obsolete' });
    case 'installed': return t({ id: 'Installed', message: 'Installed' });
    case 'available': return t({ id: 'Available', message: 'Available' });
  }
}
function languageLabel(language: string) {
  if (language === 'multi' || language === 'all') return t({ id: 'Multilingual', message: 'Multilingual' });
  try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(language === 'jp' ? 'ja' : language) || language; }
  catch { return language; }
}

export function HarborRepositoryPanel({ catalogue, busy, onRefresh, onRegisterProvider, onInstall, onBack, onBrowseSources }: {
  catalogue: HarborCatalogue | null; busy: boolean;
  onRefresh: () => void; onRegisterProvider: () => void; onInstall: (id: string) => void; onBack: () => void; onBrowseSources: () => void;
}) {
  const [query, setQuery] = React.useState('');
  const [status, setStatus] = React.useState<'all' | Status>('all');
  const term = query.trim().toLocaleLowerCase();
  const rows = catalogue?.plugins.filter(row =>
    (status === 'all' || row.status === status) &&
    (!term || [row.name, row.id, row.matched?.sourceName, row.matched?.domain, row.matched?.package].some(value => value?.toLocaleLowerCase().includes(term)))
  ) ?? [];
  const matched = catalogue?.matchedCount ?? 0;
  const total = catalogue?.plugins.length ?? 0;
  const shown = rows.length;
  return <section data-ui="harbor-catalogue" aria-label={t({ id: 'Harbor catalogue', message: 'Harbor catalogue' })}>
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 className="text-lg font-semibold">{catalogue?.name || <Trans id="Harbor manga catalogue">Harbor manga catalogue</Trans>}</h3>
        <p className="mt-1 text-sm text-[--tsugi-muted]"><Trans id="Harbor is a curated catalogue. Compatible extensions are installed from the reviewed Keiyoushi store and run in the existing Reader. Harbor scripts are not executed.">Harbor is a curated catalogue. Compatible extensions are installed from the reviewed Keiyoushi store and run in the existing Reader. Harbor scripts are not executed.</Trans></p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="tsugi-read-action" disabled={busy} onClick={onBack}><Trans id="All extensions">All extensions</Trans></button>
        <button type="button" className="tsugi-read-action" disabled={busy} onClick={onRefresh}><Trans id="Refresh catalogue">Refresh catalogue</Trans></button>
        <button type="button" className="tsugi-read-action" disabled={busy} onClick={onBrowseSources}><Trans id="Browse installed sources">Browse installed sources</Trans></button>
      </div>
    </div>
    {catalogue && <>
      {!catalogue.providerStoreRegistered && <div className="tsugi-read-row mb-4 flex-wrap">
        <div className="min-w-0 flex-1">
          <strong className="block"><Trans id="Compatible extension store required">Compatible extension store required</Trans></strong>
          <p className="mt-1 text-sm text-[--tsugi-muted]"><Trans id="Register Keiyoushi separately to install a matched extension. Nothing is installed when a repository is added.">Register Keiyoushi separately to install a matched extension. Nothing is installed when a repository is added.</Trans></p>
          <p className="break-all text-xs text-[--tsugi-muted]">{catalogue.providerStoreUrl}</p>
        </div>
        <button type="button" className="tsugi-read-action" disabled={busy} onClick={onRegisterProvider}><Trans id="Add compatible extension store">Add compatible extension store</Trans></button>
      </div>}
      {catalogue.providerStoreRegistered && !catalogue.providerCatalogueAvailable && <p className="mb-4 text-sm text-[--tsugi-muted]" role="status"><Trans id="The compatible store catalogue could not be verified. Refresh before installing.">The compatible store catalogue could not be verified. Refresh before installing.</Trans></p>}
      <div className="tsugi-reading-filters mb-4">
        <CompactSearch fieldClass="grow" value={query} maxLength={200} onChange={event => setQuery(event.target.value)} placeholder={t({ id: 'Search Harbor sources', message: 'Search Harbor sources' })} aria-label={t({ id: 'Search Harbor sources', message: 'Search Harbor sources' })} />
        <select className="tsugi-read-input" value={status} onChange={event => setStatus(event.target.value as typeof status)} aria-label={t({ id: 'Harbor source status', message: 'Harbor source status' })}>
          <option value="all"><Trans id="All sources">All sources</Trans></option>
          {(['available','installed','store-required','unsupported','unavailable','obsolete'] as const).map(value => <option key={value} value={value}>{statusLabel(value)}</option>)}
        </select>
      </div>
      <p className="mb-3 text-sm text-[--tsugi-muted]" role="status"><Trans id="{matched} of {total} sources have reviewed identities">{matched} of {total} sources have reviewed identities</Trans> · <Trans id="{shown} shown">{shown} shown</Trans></p>
      {!rows.length && <p className="py-6 text-[--tsugi-muted]"><Trans id="No matching sources.">No matching sources.</Trans></p>}
      {rows.map(row => <div key={row.id} className="tsugi-read-row flex-wrap" data-harbor-source={row.id}>
        <div className="min-w-0 basis-56 flex-1">
          <strong className="block break-words">{row.name}</strong>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-[--tsugi-muted]">
            <span>{languageLabel(row.language)}</span>
            <span>{statusLabel(row.status)}</span>
            {(row.nsfw || row.matched?.contentWarning === 'NSFW') && <span><Trans id="Flagged content">Flagged content</Trans></span>}
            {row.currentVersion && <span>{row.currentVersion}</span>}
          </div>
          {row.matched ? <><p className="mt-1 break-words text-xs text-[--tsugi-muted]">{row.matched.sourceName} · {row.matched.domain}</p><p className="break-all text-xs text-[--tsugi-muted]">{row.matched.package}</p></> :
            <p className="mt-1 text-xs text-[--tsugi-muted]"><Trans id="No exact reviewed domain and language match is available.">No exact reviewed domain and language match is available.</Trans></p>}
        </div>
        {row.status === 'available' && <button type="button" className="tsugi-read-action" disabled={busy} onClick={() => onInstall(row.id)}><Trans id="Install">Install</Trans></button>}
      </div>)}
      <p className="mt-4 text-xs text-[--tsugi-muted]"><Trans id="A matched identity is not proof of live reading compatibility. Update or remove installed packages from All extensions.">A matched identity is not proof of live reading compatibility. Update or remove installed packages from All extensions.</Trans></p>
    </>}
    {!catalogue && !busy && <p className="text-sm text-[--tsugi-muted]"><Trans id="Refresh to retrieve the published Harbor catalogue.">Refresh to retrieve the published Harbor catalogue.</Trans></p>}
  </section>;
}
