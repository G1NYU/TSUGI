export type SourceFeedMode = 'popular' | 'latest';
export type SourceFeedPreferences = { version: 1; sources: { sourceId: string; mode: SourceFeedMode }[] };
export const MAX_FEED_SOURCES = 8;
export const SOURCE_FEED_PREFERENCE_KEY = 'tsugi-reader-feed-v1';
export const SOURCE_FEED_PREFERENCE_EVENT = 'tsugi-source-feed-preferences-change';
const STORAGE_LIMIT = 2048;
export type FeedPreferenceStorage = { key: string; event: string; limit: number; parse: (value: unknown) => SourceFeedPreferences };
const legacyStorage: FeedPreferenceStorage = { key: SOURCE_FEED_PREFERENCE_KEY, event: SOURCE_FEED_PREFERENCE_EVENT, limit: STORAGE_LIMIT, parse: parseSourceFeedPreferences };
type SourceFeedPreferencesErrorCode = 'invalid' | 'read' | 'write' | 'rollback-failed';
export class SourceFeedPreferencesError extends Error {
  constructor(readonly code: SourceFeedPreferencesErrorCode) { super('source-feed-' + code); this.name = 'SourceFeedPreferencesError'; }
}
function invalid(): never { throw new SourceFeedPreferencesError('invalid'); }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  return value as Record<string, unknown>;
}
function exact(value: Record<string, unknown>, keys: string[]) {
  if (Object.keys(value).length !== keys.length || keys.some(key => !Object.prototype.hasOwnProperty.call(value, key))) invalid();
}
/** Selection metadata only: unknown fields are rejected, never copied or
 * normalized into a provider URL, credential, query, or executable action. */
export function parseSourceFeedPreferences(value: unknown): SourceFeedPreferences {
  const root = object(value); exact(root, ['version', 'sources']);
  if (root.version !== 1 || !Array.isArray(root.sources) || root.sources.length > MAX_FEED_SOURCES) return invalid();
  const seen = new Set<string>();
  const sources = root.sources.map((value): SourceFeedPreferences['sources'][number] => {
    const row = object(value); exact(row, ['sourceId', 'mode']);
    if (typeof row.sourceId !== 'string' || !/^-?[1-9]\d{0,18}$/.test(row.sourceId) || seen.has(row.sourceId) ||
      (row.mode !== 'popular' && row.mode !== 'latest')) return invalid();
    const id = BigInt(row.sourceId);
    if (id < -9223372036854775808n || id > 9223372036854775807n) return invalid();
    seen.add(row.sourceId);
    return { sourceId: row.sourceId, mode: row.mode };
  });
  return { version: 1, sources };
}
export function readSourceFeedPreferences(storage = legacyStorage): SourceFeedPreferences {
  let raw: string | null;
  try { raw = localStorage.getItem(storage.key); }
  catch { throw new SourceFeedPreferencesError('read'); }
  if (raw === null) return { version: 1, sources: [] };
  try {
    if (new TextEncoder().encode(raw).length > storage.limit) return invalid();
    return storage.parse(JSON.parse(raw));
  } catch { throw new SourceFeedPreferencesError('invalid'); }
}
/** Notification only. Consumers must never fetch providers on this event. */
export function announceSourceFeedPreferencesChange(storage = legacyStorage) {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(storage.event));
}
export function saveSourceFeedPreferences(value: SourceFeedPreferences, storage = legacyStorage): SourceFeedPreferences {
  const preferences = storage.parse(value), encoded = JSON.stringify(preferences);
  if (new TextEncoder().encode(encoded).length > storage.limit) return invalid();
  let previous: string | null;
  try { previous = localStorage.getItem(storage.key); }
  catch { throw new SourceFeedPreferencesError('read'); }
  if (previous === encoded) return preferences;
  try {
    localStorage.setItem(storage.key, encoded);
    if (localStorage.getItem(storage.key) !== encoded) throw new SourceFeedPreferencesError('write');
  } catch {
    let recovered = false;
    try {
      if (localStorage.getItem(storage.key) !== previous) {
        if (previous === null) localStorage.removeItem(storage.key);
        else localStorage.setItem(storage.key, previous);
      }
      recovered = localStorage.getItem(storage.key) === previous;
    } catch { /* The caller must surface an unconfirmed rollback. */ }
    if (!recovered) {
      announceSourceFeedPreferencesChange(storage);
      throw new SourceFeedPreferencesError('rollback-failed');
    }
    throw new SourceFeedPreferencesError('write');
  }
  announceSourceFeedPreferencesChange(storage);
  return preferences;
}
