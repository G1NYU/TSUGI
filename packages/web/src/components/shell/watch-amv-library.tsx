import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { MovieGlyph } from '@/components/movie-icons';
import {
  addWatchAmv, amvAnimeFilters, AmvCollectionError, AMV_FIELDS, filterWatchAmvs,
  readWatchAmvs, removeWatchAmv, youtubeAmvUrl, type AmvDraft, type AmvFailure, type WatchAmv,
} from '@/lib/amv-collection';
import './watch-amv-library.css';

const EMPTY: AmvDraft = { url: '', title: '', creator: '', anime: '' };
type CollectionState = { rows: WatchAmv[]; writable: boolean };

function loadCollection(profileId?: number): CollectionState {
  try {
    return { rows: readWatchAmvs(window.localStorage, profileId), writable: true };
  } catch {
    return { rows: [], writable: false };
  }
}

function failureMessage(error: AmvFailure) {
  switch (error) {
    case 'link': return t`Paste a link to one YouTube video, not a playlist.`;
    case 'labels': return t`Enter a title and creator using plain text.`;
    case 'duplicate': return t`This video is already saved.`;
    case 'limit': return t`Your AMV collection is full. Remove one to save another.`;
    case 'storage': return t`Could not save your AMV collection on this device.`;
  }
}

/** Personal shortcuts only. No account, external metadata fetch or embedded player. */
export function WatchAmvLibrary({ profileId }: { profileId?: number }) {
  // A profile switch must not reuse another profile's draft, labels or list.
  return <AmvCollection key={profileId ?? 'local'} profileId={profileId} />;
}

function AmvCollection({ profileId }: { profileId?: number }) {
  const [collection, setCollection] = React.useState(() => loadCollection(profileId));
  const [adding, setAdding] = React.useState(false);
  const [draft, setDraft] = React.useState(EMPTY);
  const [query, setQuery] = React.useState('');
  const [anime, setAnime] = React.useState('');
  const [error, setError] = React.useState<AmvFailure>();
  const [feedback, setFeedback] = React.useState<'saved' | 'removed'>();
  const addButton = React.useRef<HTMLButtonElement>(null);
  const linkInput = React.useRef<HTMLInputElement>(null);
  const searchInput = React.useRef<HTMLInputElement>(null);
  const titleId = React.useId();
  const formId = React.useId();
  const messageId = React.useId();
  const animeFilters = amvAnimeFilters(collection.rows);
  const currentAnime = animeFilters.some(row => row.key === anime) ? anime : '';
  const shown = filterWatchAmvs(collection.rows, query, currentAnime);

  React.useEffect(() => {
    const refresh = (evt: StorageEvent) => {
      if (evt.key === null || evt.key.startsWith('tsugi-watch-amvs-v1:')) setCollection(loadCollection(profileId));
    };
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, [profileId]);

  React.useEffect(() => {
    if (adding) linkInput.current?.focus();
  }, [adding]);

  function closeForm() {
    setAdding(false);
    setError(undefined);
    setDraft(EMPTY);
    addButton.current?.focus();
  }

  function update(field: keyof AmvDraft, value: string) {
    setDraft(current => ({ ...current, [field]: value }));
    if (error) setError(undefined);
  }

  function save(event: React.FormEvent) {
    event.preventDefault();
    setFeedback(undefined);
    try {
      const rows = addWatchAmv(window.localStorage, profileId, draft);
      setCollection({ rows, writable: true });
      setQuery('');
      setAnime('');
      setFeedback('saved');
      closeForm();
    } catch (reason) {
      setError(reason instanceof AmvCollectionError ? reason.reason : 'storage');
    }
  }

  function remove(id: string) {
    setError(undefined);
    setFeedback(undefined);
    try {
      const rows = removeWatchAmv(window.localStorage, profileId, id);
      (rows.length === 0 ? addButton.current : searchInput.current)?.focus();
      setCollection({ rows, writable: true });
      setFeedback('removed');
    } catch {
      setError('storage');
    }
  }

  return <section className="tsugi-watch-amv" aria-labelledby={titleId} data-ui="watch-amv-library">
    <div className="tsugi-watch-amv-heading">
      <div>
        <h2 id={titleId}><Trans>AMVs</Trans></h2>
        <p><Trans>Save anime music videos and open them on their original YouTube page.</Trans></p>
      </div>
      <button ref={addButton} type="button" className="tsugi-read-action" aria-expanded={adding}
        aria-controls={adding ? formId : undefined} disabled={!collection.writable}
        onClick={() => adding ? closeForm() : setAdding(true)}>
        <MovieGlyph name="add" aria-hidden /><Trans>Add video</Trans>
      </button>
    </div>

    {adding && <form id={formId} aria-label={t`Save an AMV`} className="tsugi-watch-amv-form" onSubmit={save}
      onKeyDown={event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        closeForm();
      }}>
      <label className="tsugi-watch-amv-url"><Trans>YouTube video link</Trans>
        <input ref={linkInput} type="url" required autoComplete="off" maxLength={AMV_FIELDS.url}
          className="tsugi-read-input" value={draft.url} onChange={event => update('url', event.currentTarget.value)}
          aria-invalid={error === 'link' || error === 'duplicate'}
          aria-describedby={error === 'link' || error === 'duplicate' ? messageId : undefined} />
      </label>
      <label><Trans>Video title</Trans>
        <input required autoComplete="off" maxLength={AMV_FIELDS.title} className="tsugi-read-input"
          value={draft.title} onChange={event => update('title', event.currentTarget.value)} />
      </label>
      <label><Trans>Creator</Trans>
        <input required autoComplete="off" maxLength={AMV_FIELDS.creator} className="tsugi-read-input"
          value={draft.creator} onChange={event => update('creator', event.currentTarget.value)} />
      </label>
      <label><Trans>Anime (optional)</Trans>
        <input autoComplete="off" maxLength={AMV_FIELDS.anime} className="tsugi-read-input"
          value={draft.anime} onChange={event => update('anime', event.currentTarget.value)} />
      </label>
      <div className="tsugi-watch-amv-actions">
        <button type="submit" className="tsugi-read-action tsugi-series-primary"><Trans>Save video</Trans></button>
        <button type="button" className="tsugi-watch-text-action" onClick={closeForm}><Trans>Cancel</Trans></button>
      </div>
    </form>}

    {!collection.writable && <p role="alert" className="tsugi-watch-amv-error">
      <Trans>Could not load your saved AMVs. Your collection has not been changed.</Trans>
    </p>}
    {error && <p role="alert" id={messageId} className="tsugi-watch-amv-error">{failureMessage(error)}</p>}
    {feedback && <p role="status" className="sr-only">
      {feedback === 'saved' ? <Trans>Video saved.</Trans> : <Trans>Video removed.</Trans>}
    </p>}

    {collection.writable && (collection.rows.length ? <>
      <div className="tsugi-watch-amv-filters">
        <label><Trans>Search AMVs</Trans>
          <input ref={searchInput} className="tsugi-read-input" type="search" maxLength={180}
            value={query} onChange={event => setQuery(event.currentTarget.value)}
            placeholder={t`Title, creator or anime`} />
        </label>
        {!!animeFilters.length && <label><Trans>Filter by anime</Trans>
          <select className="tsugi-menu-select" value={currentAnime} onChange={event => setAnime(event.currentTarget.value)}>
            <option value=""><Trans>All anime</Trans></option>
            {animeFilters.map(row => <option key={row.key} value={row.key}>{row.label}</option>)}
          </select>
        </label>}
      </div>
      {shown.length ? <ul className="tsugi-watch-amv-list" aria-label={t`Saved AMVs`}>
        {shown.map(row => {
          const { title } = row;
          return <li key={row.id}>
          <div className="tsugi-watch-amv-video">
            <strong><bdi>{row.title}</bdi></strong>
            <p><bdi>{row.creator}</bdi>{row.anime && <> <span aria-hidden>·</span> <bdi>{row.anime}</bdi></>}</p>
          </div>
          <div className="tsugi-watch-amv-actions">
            <a className="tsugi-watch-text-action" href={youtubeAmvUrl(row.id)} target="_blank" rel="noopener noreferrer"
              aria-label={t`Open on YouTube: ${title}`}>
              <Trans>Open on YouTube</Trans><MovieGlyph name="forward" aria-hidden />
            </a>
            <button type="button" className="tsugi-watch-text-action"
              aria-label={t`Remove saved video: ${title}`} onClick={() => remove(row.id)}>
              <Trans>Remove</Trans>
            </button>
          </div>
        </li>;
        })}
      </ul> : <p className="tsugi-watch-amv-empty"><Trans>No saved AMVs match these filters.</Trans></p>}
    </> : !adding && <p className="tsugi-watch-amv-empty"><Trans>No AMVs saved yet.</Trans></p>)}
  </section>;
}
