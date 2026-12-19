import type { CatalogPage, MalAnimeMatch, WatchHistoryEntry } from './stremio';
import { watchKind } from './watch-identities';

export const tasteKinds = ['anime', 'series', 'movie'] as const;
export type TasteKind = typeof tasteKinds[number];
export type TasteTitle = CatalogPage['items'][number];
export type TasteSeed = { id: string; title: string; malId?: number; mediaType: string };
export type SeenTitles = { ids: ReadonlySet<string>; names: ReadonlySet<string> };

const tmdbIdentity = /^tmdb:(?:(movie|tv):)?([1-9][0-9]{0,9})$/;
const animeIdentity = /^(?:mal|kitsu|anilist):[1-9][0-9]{0,9}$/;
const titleKey = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

function identityKey(kind: TasteKind, id: string) {
  const match = tmdbIdentity.exec(id);
  if (!match || kind === 'anime') return id;
  return 'tmdb:' + (match[1] ?? (kind === 'movie' ? 'movie' : 'tv')) + ':' + match[2];
}

export function tasteHistory(history: readonly WatchHistoryEntry[], matches: readonly MalAnimeMatch[]) {
  const matched = new Map(matches.map(row => [JSON.stringify([row.mediaType, row.itemId]), row.malId]));
  const shelves = {
    anime: { seeds: [] as TasteSeed[], ids: new Set<string>(), names: new Set<string>() },
    series: { seeds: [] as TasteSeed[], ids: new Set<string>(), names: new Set<string>() },
    movie: { seeds: [] as TasteSeed[], ids: new Set<string>(), names: new Set<string>() },
  };
  for (const { progress, importedStremio } of [...history].sort((a, b) => b.updatedAt - a.updatedAt)) {
    const { mediaType, itemId, title, completed } = progress;
    const matchedMal = matched.get(JSON.stringify([mediaType, itemId]));
    const mal = itemId.startsWith('mal:') && animeIdentity.test(itemId) ? Number(itemId.slice(4)) : matchedMal;
    const anime = mediaType === 'anime' || mediaType === 'anime.movie' || mediaType === 'anime.series' || animeIdentity.test(itemId) || matchedMal !== undefined;
    const type = watchKind(mediaType);
    const kind = anime ? 'anime' : type === 'series' || type === 'movie' ? type : undefined;
    if (!kind) continue;
    const shelf = shelves[kind], id = identityKey(kind, itemId);
    shelf.ids.add(id);
    if (mal !== undefined) shelf.ids.add('mal:' + mal);
    const name = titleKey(title);
    if (name) shelf.names.add(name);
    // Imported resumes and unfinished titles can hide duplicate suggestions,
    // but do not influence taste. Do not retry unresolvable private addon IDs.
    const eligible = kind === 'anime'
      ? mal !== undefined || /^kitsu:[1-9][0-9]{0,9}$/.test(id)
      : /^tt[0-9]{1,12}$/.test(id) || id.startsWith(kind === 'movie' ? 'tmdb:movie:' : 'tmdb:tv:') && tmdbIdentity.test(id);
    if (!eligible || !completed || importedStremio || shelf.seeds.length >= 2 ||
      shelf.seeds.some(seed => seed.id === id || (mal !== undefined && seed.malId === mal))) continue;
    shelf.seeds.push({ id, title, mediaType, ...(mal !== undefined && { malId: mal }) });
  }
  return shelves;
}

export function unseenTasteTitles(kind: TasteKind, candidates: readonly TasteTitle[], seen: SeenTitles) {
  const ids = new Set(seen.ids), names = new Set(seen.names);
  const items: TasteTitle[] = [];
  for (const candidate of candidates) {
    const keys = [candidate.id, candidate.imdbId, ...(candidate.identities ?? [])]
      .filter((id): id is string => !!id).map(id => identityKey(kind, id));
    const name = titleKey(candidate.name);
    if (kind === 'anime' ? !animeIdentity.test(candidate.id) : candidate.mediaType !== kind) continue;
    if (!candidate.poster || keys.some(key => ids.has(key)) || name && names.has(name)) continue;
    keys.forEach(key => ids.add(key));
    if (name) names.add(name);
    items.push(candidate);
    if (items.length === 8) break;
  }
  return items;
}
