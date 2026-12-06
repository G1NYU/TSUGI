import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { catalogTrack, type EclipseCatalogItem, type EclipseTrack } from '@/lib/music/eclipse';
import { musicMoodGroups, musicMoodShelves, type MusicMood, type MusicMoodGroup } from '@/lib/music/mood-discovery';
import { requestYouTubeMusic } from '@/lib/hosts/shell/youtube-music';
import { BiDisc } from 'react-icons/bi';
import { MusicArtwork } from './music-artwork';

export function MoodExplorer({ onOpen, onPlay, needsMatch = false }: {
  needsMatch?: boolean;
  onOpen(item: EclipseCatalogItem): void;
  onPlay(track: EclipseTrack): void;
}) {
  const titleId = React.useId();
  const controller = React.useRef<AbortController | null>(null);
  const topicButtons = React.useRef(new Map<string, HTMLButtonElement>());
  const resultTitle = React.useRef<HTMLHeadingElement>(null);
  const [groups, setGroups] = React.useState<MusicMoodGroup[]>();
  const [selected, setSelected] = React.useState<MusicMood>();
  const [shelves, setShelves] = React.useState<ReturnType<typeof musicMoodShelves>>([]);
  const [status, setStatus] = React.useState<'idle' | 'pending' | 'error'>('idle');
  React.useLayoutEffect(() => () => controller.current?.abort(), []);
  function back() {
    controller.current?.abort();
    controller.current = null;
    setStatus('idle');
    setSelected(undefined);
    setShelves([]);
    const previous = selected?.token;
    if (previous) requestAnimationFrame(() => topicButtons.current.get(previous)?.focus());
  }
  async function load(topic?: MusicMood) {
    if (controller.current) return;
    const active = new AbortController();
    controller.current = active;
    setStatus('pending');
    setSelected(topic);
    setShelves([]);
    try {
      const result = await requestYouTubeMusic(topic ? 'mood-page' : 'mood-list', topic?.token ?? '', active.signal);
      if (active.signal.aborted) return;
      if (topic) {
        setShelves(musicMoodShelves(result));
        requestAnimationFrame(() => { if (!active.signal.aborted) resultTitle.current?.focus(); });
      } else setGroups(musicMoodGroups(result));
      setStatus('idle');
    } catch {
      if (!active.signal.aborted) setStatus('error');
    } finally {
      if (controller.current === active) controller.current = null;
    }
  }
  return <section aria-labelledby={titleId} className="tsugi-discovery-note">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 id={titleId} className="text-xl font-semibold"><Trans>Moods &amp; genres</Trans></h3>
      {!groups && <button type="button" className="tsugi-read-action" aria-disabled={status === 'pending'} onClick={() => void load()}><Trans>Browse moods &amp; genres</Trans></button>}
      {selected && <button type="button" className="tsugi-read-action" onClick={back}><Trans>Back to moods &amp; genres</Trans></button>}
    </div>
    <p className="text-sm text-[--tsugi-muted]"><Trans>Categories from YouTube Music. Browsing won’t change what’s playing.</Trans></p>
    {status === 'pending' && <p role="status" className="text-sm text-[--tsugi-muted]"><Trans>Loading categories…</Trans></p>}
    {status === 'error' && <p role="alert" className="text-sm text-[--tsugi-muted]"><Trans>YouTube Music couldn’t load this view.</Trans>
      {selected && <button type="button" className="tsugi-read-action ml-2" onClick={() => void load(selected)}><Trans>Try again</Trans></button>}
    </p>}
    {!selected && groups && (groups.length ? groups.map((group, index) => <section key={group.title + ':' + index} aria-label={group.title} className="mt-4">
      <h4 className="text-sm font-semibold">{group.title}</h4>
      <div className="mt-2 flex flex-wrap gap-2">{group.items.map((topic, at) => <button key={topic.token} type="button"
        data-music-nav-key={'mood-topic:' + index + ':' + at}
        ref={node => { if (node) topicButtons.current.set(topic.token, node); else topicButtons.current.delete(topic.token); }}
        className="tsugi-read-action" onClick={() => void load(topic)}>{topic.title}</button>)}</div>
    </section>) : <p className="text-sm text-[--tsugi-muted]"><Trans>No categories are available right now.</Trans></p>)}
    {selected && <div className="mt-4">
      <h4 ref={resultTitle} tabIndex={-1} className="text-lg font-semibold">{selected.title}</h4>
      {status === 'idle' && !shelves.length && <p className="text-sm text-[--tsugi-muted]"><Trans>No tracks or collections are available for this category.</Trans></p>}
      {shelves.map(({ definition, items }) => <section key={definition.id} className="mt-4" aria-label={definition.name}>
        <h5 className="mb-2 text-sm text-[--tsugi-muted]">{definition.name}</h5>
        <div className="tsugi-library-card-grid">
          {items.map(item => {
            const name = item.title;
            return <button key={item.id} className="tsugi-library-card scroll-mb-40" type="button"
              data-music-nav-key={'mood-result:' + definition.id + ':' + item.id}
              aria-label={item.type === 'track' ? (needsMatch ? t`Find playable match for ${name}` : t`Play ${name}`) : t`Open ${name}`}
              onClick={() => item.type === 'track' ? onPlay(catalogTrack(item)) : onOpen(item)}>
              <span className="tsugi-library-cover">{item.artworkURL ? <MusicArtwork source={item.artworkURL} target={220} loading="lazy" className="size-full object-cover" /> : <BiDisc aria-hidden />}</span>
              <strong>{item.title}</strong>{item.artist && <small>{item.artist}</small>}
            </button>;
          })}
        </div>
      </section>)}
    </div>}
  </section>;
}
