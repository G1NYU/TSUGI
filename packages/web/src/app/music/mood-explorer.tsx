import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { catalogTrack, type EclipseCatalogItem, type EclipseTrack } from '@/lib/music/eclipse';
import { musicMoodGroups, musicMoodShelves, type MusicMood, type MusicMoodGroup } from '@/lib/music/mood-discovery';
import { requestYouTubeMusic } from '@/lib/hosts/shell/youtube-music';
import { BiDisc } from 'react-icons/bi';
import { MusicArtwork } from './music-artwork';
import { DiscoverLane, DiscoverCoverTile } from './discover-lane';

function toggleGroup(groups: Set<string>, key: string) {
  const next = new Set(groups);
  if (next.has(key)) next.delete(key); else next.add(key);
  return next;
}

export function MoodExplorer({ onOpen, onPlay, needsMatch = false }: {
  needsMatch?: boolean;
  onOpen(item: EclipseCatalogItem): void;
  onPlay(track: EclipseTrack): void;
}) {
  const titleId = React.useId();
  const controller = React.useRef<AbortController | null>(null);
  const browseButton = React.useRef<HTMLButtonElement>(null);
  const browseFocus = React.useRef<HTMLButtonElement | null>(null);
  const topicButtons = React.useRef(new Map<string, HTMLButtonElement>());
  const groupToggles = React.useRef(new Map<string, HTMLButtonElement>());
  const groupDisclosures = React.useRef(new Map<string, HTMLButtonElement>());
  const resultTitle = React.useRef<HTMLHeadingElement>(null);
  const [groups, setGroups] = React.useState<MusicMoodGroup[]>();
  const [expanded, setExpanded] = React.useState(new Set<string>());
  const [collapsed, setCollapsed] = React.useState(new Set<string>());
  const [selected, setSelected] = React.useState<MusicMood>();
  const [shelves, setShelves] = React.useState<ReturnType<typeof musicMoodShelves>>([]);
  const [status, setStatus] = React.useState<'idle' | 'pending' | 'error'>('idle');
  React.useLayoutEffect(() => () => controller.current?.abort(), []);
  React.useLayoutEffect(() => {
    const launcher = browseFocus.current;
    browseFocus.current = null;
    // The launcher only unmounts if there are categories. Leave focus alone
    // if the listener moved to another control while loading.
    if (!launcher || (document.activeElement !== launcher && document.activeElement !== document.body)) return;
    const first = groups?.[0]?.items[0];
    if (first) topicButtons.current.get(first.token)?.focus();
  }, [groups]);
  function back() {
    controller.current?.abort();
    controller.current = null;
    setStatus('idle');
    setSelected(undefined);
    setShelves([]);
    const previous = selected?.token;
    if (previous) {
      const index = groups?.findIndex(group => group.items.some(topic => topic.token === previous)) ?? -1;
      const key = index >= 0 ? groups?.[index]?.title + ':' + index : '';
      requestAnimationFrame(() => {
        const target = collapsed.has(key) ? groupDisclosures.current.get(key) :
          topicButtons.current.get(previous) ?? groupToggles.current.get(key) ?? groupDisclosures.current.get(key);
        target?.focus();
      });
    }
  }
  async function load(topic?: MusicMood) {
    if (controller.current && !topic) return;
    controller.current?.abort();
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
      } else {
        const categories = musicMoodGroups(result);
        const launcher = browseButton.current;
        if (categories.length && launcher === document.activeElement) browseFocus.current = launcher;
        setGroups(categories);
      }
      setStatus('idle');
    } catch {
      if (!active.signal.aborted) setStatus('error');
    } finally {
      if (controller.current === active) controller.current = null;
    }
  }
  return <section aria-labelledby={titleId} className="oto-mood-explorer">
    <div className="oto-discover-lane-header">
      <h3 id={titleId} className="text-xl font-semibold"><Trans>Moods &amp; genres</Trans></h3>
      {!groups?.length && <button ref={browseButton} type="button" className="oto-discover-text-action" aria-disabled={status === 'pending'} onClick={() => void load()}><Trans>Browse moods &amp; genres</Trans></button>}
      {selected && <button type="button" className="oto-discover-text-action" onClick={back}><Trans>Back to moods &amp; genres</Trans></button>}
    </div>
    <p className="text-sm text-[--tsugi-muted]"><Trans>Categories from YouTube Music. Browsing won’t change what’s playing.</Trans></p>
    {status === 'pending' && <p role="status" className="text-sm text-[--tsugi-muted]"><Trans>Loading categories…</Trans></p>}
    {status === 'error' && <p role="alert" className="text-sm text-[--tsugi-muted]"><Trans>YouTube Music couldn’t load this view.</Trans>
      {selected && <button type="button" className="oto-discover-text-action" onClick={() => void load(selected)}><Trans>Try again</Trans></button>}
    </p>}
    {groups && (groups.length ? groups.map((group, index) => {
      const key = group.title + ':' + index;
      const additional = group.items.length > 8, all = expanded.has(key), open = !collapsed.has(key);
      const activeIndex = group.items.findIndex(topic => topic.token === selected?.token);
      // Showing fewer options does not hide the selected topic. Folding the
      // entire group leaves its active results and playback alone.
      const items = all ? group.items : group.items.filter((_, at) => at < 8 || at === activeIndex);
      // The desktop metadata bridge requests the provider's English directory.
      const genre = /^genres?$/i.test(group.title);
      return <section key={key} aria-label={group.title} data-topic-style={genre ? 'genre' : 'mood'} className="oto-mood-group">
        <DiscoverLane heading={group.title} level="h4" kind="topics" disclosure={{
          open, toggle: () => setCollapsed(current => toggleGroup(current, key)),
          buttonRef: node => { if (node) groupDisclosures.current.set(key, node); else groupDisclosures.current.delete(key); },
        }} actions={additional ? id =>
          <button type="button" className="oto-discover-text-action" aria-controls={id} aria-expanded={all}
            ref={node => { if (node) groupToggles.current.set(key, node); else groupToggles.current.delete(key); }}
            onClick={() => setExpanded(current => toggleGroup(current, key))}>{all ? <Trans>Show less</Trans> : <Trans>Show more</Trans>}</button> : undefined}>
          {items.map(topic => <button key={topic.token} type="button" title={topic.title}
            data-music-nav-key={'mood-topic:' + topic.token}
            ref={node => { if (node) topicButtons.current.set(topic.token, node); else topicButtons.current.delete(topic.token); }}
            className="oto-mood-topic" aria-pressed={selected?.token === topic.token}
            onClick={() => { if (selected?.token !== topic.token || status === 'error') void load(topic); }}>{topic.title}</button>)}
        </DiscoverLane>
      </section>;
    }) : status === 'idle' && <p className="text-sm text-[--tsugi-muted]"><Trans>No categories are available right now.</Trans></p>)}
    {selected && <div className="oto-mood-results">
      <h4 ref={resultTitle} tabIndex={-1} className="text-lg font-semibold">{selected.title}</h4>
      {status === 'idle' && !shelves.length && <p className="text-sm text-[--tsugi-muted]"><Trans>No tracks or collections are available for this category.</Trans></p>}
      {shelves.map(({ definition, items }) => <section key={definition.id} className="mt-4" aria-label={definition.name}>
        <DiscoverLane heading={definition.name} level="h5">
          {items.map(item => {
            const name = item.title;
            return <button key={item.id} className="oto-discover-tile scroll-mb-40" type="button"
              data-music-nav-key={'mood-result:' + definition.id + ':' + item.id}
              aria-label={item.type === 'track' ? (needsMatch ? t`Find playable match for ${name}` : t`Play ${name}`) : t`Open ${name}`}
              onClick={() => item.type === 'track' ? onPlay(catalogTrack(item)) : onOpen(item)}>
              <DiscoverCoverTile playable={item.type === 'track' && !needsMatch}><span className="tsugi-library-cover">
                {item.artworkURL ? <MusicArtwork source={item.artworkURL} target={384} loading="lazy" className="size-full object-cover" /> : <BiDisc aria-hidden />}
              </span></DiscoverCoverTile>
              <strong className="oto-discover-tile-caption">{item.title}</strong>{item.artist && <small className="oto-discover-tile-caption">{item.artist}</small>}
            </button>;
          })}
        </DiscoverLane>
      </section>)}
    </div>}
  </section>;
}
