import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { MediaRow } from '@/components/media/media-row';
import type { CardContextAction } from '@/components/media/card-context-menu';
import { watchPosterSources } from '@/lib/watch-poster-pattern';
import { listWatchHistory, listMalAnime, loadAddonMetadata, loadTmdbTitle } from '@/lib/hosts/shell/stremio';
import { tasteHistory, tasteKinds, unseenTasteTitles, type TasteKind, type TasteSeed, type TasteTitle } from '@/lib/hosts/shell/watch-taste';
import { loadExactPublicAnime, loadPublicAnimeGenre } from './anime-public-discovery';
import { WatchPosterCard } from './watch-rating-badges';

type Shelf = { items: TasteTitle[]; seed?: string; failed?: boolean };

async function readRelated(profileId: number, kind: TasteKind, seed: TasteSeed, signal: AbortSignal) {
  if (kind !== 'anime') return (await loadTmdbTitle(profileId, kind, seed.id)).related ?? [];
  const genres = seed.malId !== undefined
    ? (await loadExactPublicAnime('mal:' + seed.malId, signal))?.genres
    : (await loadAddonMetadata(profileId, 0, seed.mediaType, seed.id, true)).genres;
  for (const genre of genres?.slice(0, 3) ?? []) {
    if (signal.aborted) return [];
    const items = await loadPublicAnimeGenre(genre, signal);
    if (items.length) return items;
  }
  return [];
}

export function WatchTaste({ profileId, active, hidden, busy, headingId, posterPattern, openTitle, cardActions, actions }: {
  profileId: number;
  active: boolean;
  hidden: boolean;
  busy: boolean;
  headingId: string;
  posterPattern?: string;
  openTitle(item: TasteTitle, opener?: HTMLElement): void;
  cardActions(item: TasteTitle): CardContextAction[];
  actions?: React.ReactNode;
}) {
  const [shelves, setShelves] = React.useState<Partial<Record<TasteKind, Shelf>>>({});
  const [historyFailed, setHistoryFailed] = React.useState(false);
  const [retry, setRetry] = React.useState(0);

  React.useEffect(() => {
    if (!active || hidden) return;
    const controller = new AbortController();
    const { signal } = controller;

    async function refresh() {
      setHistoryFailed(false);
      try {
        const [history, anime] = await Promise.all([listWatchHistory(profileId), listMalAnime(profileId).catch(() => undefined)]);
        if (signal.aborted) return;
        const seen = tasteHistory(history, anime?.matches ?? []);
        for (const kind of tasteKinds) {
          void (async () => {
            let shelf: Shelf = { items: [] };
            for (const seed of seen[kind].seeds) {
              if (signal.aborted) return;
              try {
                const results = await readRelated(profileId, kind, seed, signal);
                const items = unseenTasteTitles(kind, results, seen[kind]);
                if (items.length) {
                  shelf = { items, seed: seed.title };
                  break;
                }
              } catch {
                shelf.failed = true;
              }
            }
            if (!signal.aborted) setShelves(previous => ({ ...previous, [kind]: shelf }));
          })();
        }
      } catch {
        if (!signal.aborted) setHistoryFailed(true);
      }
    }

    void refresh();
    return () => controller.abort();
  }, [profileId, active, hidden, retry]);

  return <section className="tsugi-watch-collection min-w-0" data-ui="watch-taste" aria-labelledby={headingId} hidden={hidden} inert={hidden}>
    <p className="tsugi-watch-muted"><Trans>Suggestions change as you finish titles on this profile.</Trans></p>
    {actions}
    {(historyFailed || tasteKinds.some(kind => shelves[kind]?.failed)) && <div className="flex flex-wrap items-center gap-3">
      <p role="status" className="tsugi-watch-muted"><Trans>Some suggestions could not be refreshed.</Trans></p>
      <button type="button" className="tsugi-read-action" disabled={busy} onClick={() => setRetry(value => value + 1)}><Trans>Try again</Trans></button>
    </div>}
    {!historyFailed && !tasteKinds.some(kind => shelves[kind]) && <p role="status" className="tsugi-watch-muted"><Trans>Finding suggestions from your watch history…</Trans></p>}
    {tasteKinds.map(kind => {
      const row = shelves[kind];
      if (!row) return null;
      const title = kind === 'anime' ? t`Anime` : kind === 'series' ? t`Series` : t`Movies`;
      const seedTitle = row.seed;
      const header = <header className="space-y-1">
        <h2 className="text-xl font-semibold">{title}</h2>
        {seedTitle && <p className="tsugi-watch-muted"><Trans>Because you watched {seedTitle}</Trans></p>}
      </header>;
      return <section data-taste-shelf={kind} aria-label={title} className="min-w-0 space-y-3 pb-3" key={kind}>
        {row.items.length ? <MediaRow header={header} shape="poster" itemClass="basis-[8rem] sm:basis-[9rem]" contained animateCards={false}>
          {row.items.map(item => <WatchPosterCard key={item.id} ratingItem={item} title={item.name} image={watchPosterSources(item, posterPattern)}
            subtitle={item.releaseInfo?.slice(0, 4)} contextActions={cardActions(item)} disabled={busy} onClick={() => openTitle(item, document.activeElement instanceof HTMLElement ? document.activeElement : undefined)} />)}
        </MediaRow> : <>{header}<p className="tsugi-watch-muted">{row.failed
          ? <Trans>This shelf is temporarily unavailable.</Trans>
          : <Trans>Suggestions appear when a title you’ve finished has matches in the catalogue.</Trans>}</p></>}
      </section>;
    })}
  </section>;
}
