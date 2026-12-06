import React from 'react';
import { Trans } from '@lingui/react/macro';
import { lookupMusicBrainzAlbum, MusicBrainzUnavailable } from '@/lib/hosts/shell/musicbrainz';
import { musicBrainzCoverCandidate, type MusicBrainzMatch } from '@/lib/music/musicbrainz';
import { MusicArtwork } from './music-artwork';

type Status = 'idle' | 'pending' | 'empty' | 'error' | 'busy' | MusicBrainzMatch;

/** Supplementary metadata only. Never replaces an album, cover or playback ID. */
export function MusicBrainzLookup({ title, artist, mayShowGroupCover }: { title: string; artist: string; mayShowGroupCover: boolean }) {
  const [status, setStatus] = React.useState<Status>('idle');
  const [coverRequested, setCoverRequested] = React.useState(false);
  const [coverUnavailable, setCoverUnavailable] = React.useState(false);
  const groupCover = typeof status === 'object' && mayShowGroupCover
    ? musicBrainzCoverCandidate({ hasProviderArtwork: false, view: 'release-group', group: status }) : undefined;
  React.useEffect(() => {
    if (!groupCover) { setCoverRequested(false); setCoverUnavailable(false); }
  }, [groupCover?.url]);
  const onCoverUnavailable = React.useCallback(() => setCoverUnavailable(true), []);
  const controller = React.useRef<AbortController | null>(null);
  const descriptionId = React.useId();
  React.useLayoutEffect(() => () => controller.current?.abort(), []);
  const cancel = () => {
    controller.current?.abort();
    controller.current = null;
    setStatus('idle');
  };
  async function lookup() {
    if (controller.current || typeof status === 'object') return;
    const active = new AbortController();
    controller.current = active;
    setStatus('pending');
    try {
      const match = await lookupMusicBrainzAlbum(title, artist, active.signal);
      if (!active.signal.aborted) setStatus(match ?? 'empty');
    } catch (error) {
      if (!active.signal.aborted) setStatus(error instanceof MusicBrainzUnavailable && error.busy ? 'busy' : 'error');
    } finally {
      if (controller.current === active) controller.current = null;
    }
  }
  return <section className="mt-4" data-ui="musicbrainz-lookup">
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" className="tsugi-read-action" aria-describedby={descriptionId}
        aria-disabled={status === 'pending' || typeof status === 'object'} onClick={() => void lookup()}>
        <Trans>Look up album on MusicBrainz</Trans>
      </button>
      {status === 'pending' && <button type="button" className="tsugi-read-action" onClick={cancel}><Trans>Cancel lookup</Trans></button>}
      {typeof status === 'object' && <a className="tsugi-read-action underline" href={'https://musicbrainz.org/release-group/' + status.id}
        target="_blank" rel="noopener noreferrer"><Trans>Open album group on MusicBrainz</Trans></a>}
      {groupCover && !coverRequested && <button type="button" className="tsugi-read-action" onClick={() => setCoverRequested(true)}>
        <Trans>Show group cover</Trans>
      </button>}
    </div>
    <p id={descriptionId} className="oto-reference-collection-meta"><Trans>Sends this album’s title and artist only. Playback stays with your current source.</Trans></p>
    <p role="status" className="oto-reference-collection-meta">
      {status === 'pending' && <Trans>Looking up album metadata…</Trans>}
      {status === 'empty' && <Trans>No unambiguous album match found.</Trans>}
      {status === 'busy' && <Trans>MusicBrainz is busy. Try again in a moment.</Trans>}
      {status === 'error' && <Trans>MusicBrainz lookup is unavailable. Try again.</Trans>}
      {typeof status === 'object' && <Trans>Album group found. This does not identify a specific edition.</Trans>}
    </p>
    {groupCover && coverRequested && <div className="mt-3" data-ui="musicbrainz-group-cover">
      {coverUnavailable ? <p role="status" className="oto-reference-collection-meta"><Trans>No group cover is available.</Trans></p>
        : <figure>
            <MusicArtwork source={groupCover.url} target={500} loading="lazy" onUnavailable={onCoverUnavailable}
              className="aspect-square size-32 object-cover tsugi-discovery-cover" />
            <figcaption className="mt-2 oto-reference-collection-meta"><Trans>Cover Art Archive · Album group, not a specific edition</Trans></figcaption>
          </figure>}
    </div>}
  </section>;
}
