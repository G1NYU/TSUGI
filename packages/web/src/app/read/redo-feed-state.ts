import type { EngineSource, EngineSourceInventory, ReaderIdentity } from '@/lib/hosts/shell/reader-engines';
import type { ReadAction } from '@/lib/hosts/shell/reading';
import { checkedRedoInventory } from './redo-global-search';
import { noteRedoCatalogue } from './redo-local-health';
import { currentRedoSource, readSavedRedoSources, type SavedRedoSource } from './redo-source-preferences';
import { nativeRedoStatuses } from './redo-source-availability';
import { readerLanguageMatches } from './source-metadata';
import { MAX_FEED_SOURCES, readSourceFeedPreferences, SourceFeedPreferencesError, type FeedPreferenceStorage, type SourceFeedPreferences } from './source-feed-preferences';
import { InvalidFeedResponse, MAX_FEED_PAGE, type FeedCatalogue, type FeedRequest, type FeedSource } from './source-feed-state';

// A source ID is never converted to an integer, aliased by display name, or rebound to a changed domain.
const BOUND_KEY = /^([A-Z_][A-Z_0-9]{3,255}):([a-f0-9]{64})$/;
export const REDO_FEED_MAX_TITLES = 500;
export const REDO_FEED_STORAGE: FeedPreferenceStorage = {
  key: 'tsugi-reader-feed-kotatsu-v1', event: 'tsugi-kotatsu-feed-preferences-change', limit: 4096,
  parse: parseRedoFeedPreferences,
};
function preferenceInvalid(): never { throw new SourceFeedPreferencesError('invalid'); }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return preferenceInvalid();
  return value as Record<string, unknown>;
}
export function parseRedoFeedPreferences(value: unknown): SourceFeedPreferences {
  const root = object(value);
  if (Object.keys(root).length !== 2 || root.version !== 1 || !Array.isArray(root.sources) || root.sources.length > MAX_FEED_SOURCES) return preferenceInvalid();
  const seen = new Set<string>();
  const sources = root.sources.map(value => {
    const row = object(value), key = typeof row.sourceId === 'string' && BOUND_KEY.exec(row.sourceId);
    if (Object.keys(row).length !== 2 || !key || seen.has(key[1]) || (row.mode !== 'popular' && row.mode !== 'latest')) return preferenceInvalid();
    seen.add(key[1]);
    return { sourceId: row.sourceId as string, mode: row.mode as 'popular' | 'latest' };
  });
  return { version: 1, sources };
}
const sourceKey = (source: SavedRedoSource) => `${source.id}:${source.binding}`;
export function redoFeedSources(inventory: EngineSourceInventory | null, saved: readonly SavedRedoSource[] | null, enabled: readonly string[]): FeedSource[] {
  if (!inventory || !saved) return [];
  checkedRedoInventory(inventory);
  const statuses=nativeRedoStatuses(inventory);
  return saved.flatMap(selection => {
    const source = currentRedoSource(inventory, selection,statuses);
    return source && statuses.get(selection.id)==='readable' && readerLanguageMatches(source.lang, enabled) ? [{ id: sourceKey(selection), name: source.name, lang: source.lang,
      displayName: source.displayName ?? undefined, supportsLatest: source.supportsLatest === true }] : [];
  });
}
export function boundRedoFeedSource(inventory: EngineSourceInventory | null, saved: readonly SavedRedoSource[] | null, request: FeedRequest, enabled: readonly string[]): EngineSource | undefined {
  if (!inventory || !saved || !Number.isSafeInteger(request.page) || request.page < 1 || request.page > MAX_FEED_PAGE) return;
  checkedRedoInventory(inventory);
  const selection = saved.find(source => sourceKey(source) === request.source);
  const statuses=nativeRedoStatuses(inventory);
  const source = selection && statuses.get(selection.id)==='readable' && currentRedoSource(inventory, selection,statuses);
  if (source && readerLanguageMatches(source.lang, enabled) && (request.mode === 'popular' || request.mode === 'latest' && source.supportsLatest === true)) return source;
}
export type RedoFeedManga = { identity: ReaderIdentity<'manga'>; title: string; request: FeedRequest };
function invalid(): never { throw new InvalidFeedResponse('invalid-redo-feed-response'); }
export function parseRedoFeedCatalogue(value: unknown, request: FeedRequest): FeedCatalogue<RedoFeedManga> {
  const key = BOUND_KEY.exec(request.source);
  if (!key || !Number.isSafeInteger(request.page) || request.page < 1 || request.page > MAX_FEED_PAGE ||
    (request.mode !== 'popular' && request.mode !== 'latest') || !value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  const row = value as {engine?: unknown; source?: ReaderIdentity<'source'>; nextPage?: unknown; items?: {identity?: ReaderIdentity<'manga'>; title?: unknown}[]};
  if (row.engine !== 'kotatsu-redo' || row.source?.engine !== 'kotatsu-redo' || row.source.kind !== 'source' || row.source.id !== key[1] ||
    (row.nextPage !== null && row.nextPage !== request.page + 1) || !Array.isArray(row.items) || row.items.length > REDO_FEED_MAX_TITLES) return invalid();
  const prefix = `${key[1]}:`, seen = new Set<string>();
  const mangas = row.items.map(item => {
    if (!item || item.identity?.engine !== 'kotatsu-redo' || item.identity.kind !== 'manga' || typeof item.identity.id !== 'string' ||
      !item.identity.id.startsWith(prefix) || seen.has(item.identity.id) || typeof item.title !== 'string' || !item.title.trim() ||
      item.title.length > 500 || /[\u0000-\u001f\u007f-\u009f]/.test(item.title)) return invalid();
    const suffix = item.identity.id.slice(prefix.length);
    if (!/^(?:0|-?[1-9]\d{0,18})$/.test(suffix)) return invalid();
    const id = BigInt(suffix);
    if (id < -9223372036854775808n || id > 9223372036854775807n) return invalid();
    seen.add(item.identity.id);
    return { identity: { engine: 'kotatsu-redo', kind: 'manga', id: item.identity.id } as const, title: item.title, request: {...request} };
  });
  return { mangas, hasNextPage: row.nextPage !== null };
}
/** Before touching the native worker, verify the saved source and exact user-selected mode still exist. */
export function currentRedoFeedRequest(inventory: EngineSourceInventory | null, request: FeedRequest, enabled: readonly string[]) {
  const choices = readSourceFeedPreferences(REDO_FEED_STORAGE);
  return choices.sources.some(row => row.sourceId === request.source && row.mode === request.mode)
    ? boundRedoFeedSource(inventory, readSavedRedoSources(), request, enabled) : undefined;
}

/** The native worker retains only its last catalogue. Explicitly replay the
 * clicked card's exact owner, mode and page, then check it is still present. */
export async function replayRedoFeedResult(item: RedoFeedManga, enabled: readonly string[],
  send: <T>(action: ReadAction) => Promise<T>, current: () => boolean): Promise<ReaderIdentity<'manga'> | null> {
  if (!current()) return null;
  const inventory = checkedRedoInventory(await send<EngineSourceInventory>({ kind:'engine-read', request:{ kind:'source-inventory', engine:'kotatsu-redo' } }));
  if (!current()) return null;
  const source = currentRedoFeedRequest(inventory, item.request, enabled);
  if (!source) throw new InvalidFeedResponse('feed-source-unavailable');
  const result = parseRedoFeedCatalogue(await send({ kind:'engine-read', request:{ kind:'catalogue', source:source.identity, mode:item.request.mode, page:item.request.page } }), item.request);
  if (!current()) return null;
  if (!currentRedoFeedRequest(inventory,item.request,enabled) || !result.mangas.some(row=>row.identity.engine===item.identity.engine && row.identity.kind===item.identity.kind && row.identity.id===item.identity.id)) throw new InvalidFeedResponse('feed-result-unavailable');
  noteRedoCatalogue(inventory,source.identity.id,result.mangas);
  return item.identity;
}
