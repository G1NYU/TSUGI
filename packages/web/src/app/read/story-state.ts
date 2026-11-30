/** Public story metadata only. Discovery and playback transport are injected. */
export const STORY_CATEGORIES = ['reincarnation', 'kingdom-building', 'stone-age', 'apocalypse', 'system-progression', 'visual-stories'] as const;
export type StoryCategory = typeof STORY_CATEGORIES[number];
export type StoryRequest = StoryCategory | `search:${string}` | `import:${string}`;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
export function storySearchQuery(value: string): string | null {
  const query = value.trim();
  return query && query.length <= 240 && !/[\u0000-\u001f\u007f-\u009f]/.test(query) ? query : null;
}
/** Extract one exact video ID; tracking and playlist parameters are discarded. */
export function storyVideoId(value: string): string | null {
  if (value.length > 2048 || /[\u0000-\u001f\u007f-\u009f]/.test(value)) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    let id: string | null = null;
    if (url.hostname === 'youtu.be') id = /^\/([A-Za-z0-9_-]{11})\/?$/.exec(url.pathname)?.[1] ?? null;
    else if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(url.hostname)) {
      if (url.pathname === '/watch' && url.searchParams.getAll('v').length === 1) id = url.searchParams.get('v');
      else id = /^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})\/?$/.exec(url.pathname)?.[1] ?? null;
    }
    return id && VIDEO_ID.test(id) ? id : null;
  } catch { return null; }
}
export type Story = { id: string; title: string; creator: string; duration: number };
export type StoryCheckpoint = Story & { positionMs: number; durationMs: number; updatedAt: number };
export const STORIES_ENABLED_KEY = 'tsugi-ai-stories-enabled-v1';
export const STORIES_HISTORY_KEY = 'tsugi-ai-stories-history-v1';
const MIN_DURATION = 3600;
const MAX_DURATION = 36000;
const MAX_RESULTS = 100;
const MAX_HISTORY = 256;
const MAX_HISTORY_BYTES = 512 * 1024;
type Store = Pick<Storage, 'getItem' | 'setItem'>;
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('invalid-story-data');
  return value as Record<string, unknown>;
}
function label(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f-\u009f]/.test(value)) throw Error('invalid-story-data');
  return value;
}
function integer(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) throw Error('invalid-story-data');
  return value;
}
function story(value: unknown): Story {
  const row = record(value);
  if (typeof row.id !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(row.id)) throw Error('invalid-story-data');
  return { id: row.id, title: label(row.title, 300), creator: label(row.creator, 200), duration: integer(row.duration, MIN_DURATION, MAX_DURATION) };
}
export function parseStoryCatalogue(value: unknown): Story[] {
  if (!Array.isArray(value) || value.length > MAX_RESULTS) throw Error('invalid-story-data');
  const rows = value.map(story);
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw Error('invalid-story-data');
  return rows;
}
/** The only enabled representation is the literal value written by opt-in. */
export function readStoriesEnabled(store: Store): boolean {
  try { return store.getItem(STORIES_ENABLED_KEY) === 'true'; } catch { return false; }
}
export function writeStoriesEnabled(store: Store, enabled: boolean): void {
  const value = enabled === true ? 'true' : 'false';
  store.setItem(STORIES_ENABLED_KEY, value);
  if (store.getItem(STORIES_ENABLED_KEY) !== value) throw Error('story-preference-write');
}
export function parseStoryHistory(raw: string | null): StoryCheckpoint[] {
  if (raw === null) return [];
  if (raw.length > MAX_HISTORY_BYTES || new TextEncoder().encode(raw).length > MAX_HISTORY_BYTES) throw Error('invalid-story-history');
  const root = record(JSON.parse(raw));
  if (root.version !== 1 || !Array.isArray(root.rows) || root.rows.length > MAX_HISTORY) throw Error('invalid-story-history');
  const ids = new Set<string>();
  return root.rows.map(value => {
    const item = record(value), base = story(item);
    if (ids.has(base.id)) throw Error('invalid-story-history');
    ids.add(base.id);
    const durationMs = integer(item.durationMs, MIN_DURATION * 1000, MAX_DURATION * 1000);
    return { ...base, durationMs, positionMs: integer(item.positionMs, 0, durationMs), updatedAt: integer(item.updatedAt, 1, Number.MAX_SAFE_INTEGER) };
  });
}
/** Accept measured player state only for the exact current identity. A stale
 * checkpoint cannot replace a newer position; a deliberate backward seek can. */
export function saveStoryCheckpoint(store: Store, active: Story, measurement: { id: string; positionMs: number; durationMs: number; updatedAt: number }): StoryCheckpoint[] {
  const rows = parseStoryHistory(store.getItem(STORIES_HISTORY_KEY));
  if (!readStoriesEnabled(store) || active.id !== measurement.id) return rows;
  const next = parseStoryHistory(JSON.stringify({ version: 1, rows: [{ ...story(active), ...measurement }] }))[0];
  const previous = rows.find(row => row.id === next.id);
  if (previous && previous.updatedAt >= next.updatedAt) return rows;
  const updated = [...rows.filter(row => row.id !== next.id), next].sort((a,b) => b.updatedAt - a.updatedAt);
  const raw = JSON.stringify({ version: 1, rows: updated });
  parseStoryHistory(raw); // Full history is retained; overflow fails visibly.
  store.setItem(STORIES_HISTORY_KEY, raw);
  if (store.getItem(STORIES_HISTORY_KEY) !== raw) throw Error('story-history-write');
  return updated;
}
export type StorySnapshot = { enabled: boolean; category: StoryCategory; request: StoryRequest; status: 'idle' | 'loading' | 'ready' | 'error'; rows: Story[] };
/** A single explicit refresh, cancelled on disable, navigation or replacement.
 * Transport must honor AbortSignal; late results are independently discarded. */
export class StoryCatalogue {
  private state: StorySnapshot = { enabled: false, category: 'reincarnation', request: 'reincarnation', status: 'idle', rows: [] };
  private active: AbortController | null = null;
  private generation = 0;
  private listeners = new Set<() => void>();
  constructor(private readonly discover: (request: StoryRequest, signal: AbortSignal) => Promise<unknown>) {}
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(next: StorySnapshot) { this.state = next; for (const listener of this.listeners) listener(); }
  private invalidate() { this.generation++; this.active?.abort(); this.active = null; }
  setEnabled(enabled: boolean) {
    if (enabled === this.state.enabled) return;
    this.invalidate();
    this.publish({ ...this.state, enabled, status: 'idle', rows: [] });
  }
  cancel() {
    this.invalidate();
    if (this.state.status === 'loading') this.publish({ ...this.state, status: this.state.rows.length ? 'ready' : 'idle' });
  }
  refresh(category: StoryCategory): Promise<boolean> {
    if (!STORY_CATEGORIES.includes(category)) return Promise.resolve(false);
    return this.load(category, category);
  }
  search(value: string): Promise<boolean> {
    const query = storySearchQuery(value);
    return query ? this.load(`search:${query}`, this.state.category) : Promise.resolve(false);
  }
  importVideo(id: string): Promise<boolean> {
    return VIDEO_ID.test(id) ? this.load(`import:${id}`, this.state.category) : Promise.resolve(false);
  }
  private async load(target: StoryRequest, category: StoryCategory): Promise<boolean> {
    if (!this.state.enabled) return false;
    this.invalidate();
    const generation = this.generation, request = new AbortController();
    this.active = request;
    this.publish({ enabled: true, category, request: target, status: 'loading', rows: !target.startsWith('import:') && this.state.request === target ? this.state.rows : [] });
    try {
      if (request.signal.aborted || generation !== this.generation || !this.state.enabled) return false;
      const rows = parseStoryCatalogue(await this.discover(target, request.signal));
      if (request.signal.aborted || generation !== this.generation || !this.state.enabled) return false;
      if (target.startsWith('import:') && (rows.length !== 1 || rows[0]?.id !== target.slice(7))) throw Error('invalid-story-import');
      this.active = null;
      this.publish({ enabled: true, category, request: target, status: 'ready', rows });
      return true;
    } catch {
      if (generation !== this.generation || request.signal.aborted || !this.state.enabled) return false;
      this.active = null;
      this.publish({ ...this.state, status: 'error' });
      return false;
    }
  }
}

export const STORIES_LIBRARY_KEY = 'tsugi-ai-stories-library-v1';
/** A separate, bounded store of explicitly saved public video metadata. */
export function parseStoryLibrary(raw: string | null): Story[] {
  if (raw === null) return [];
  if (raw.length > MAX_HISTORY_BYTES || new TextEncoder().encode(raw).length > MAX_HISTORY_BYTES) throw Error('invalid-story-library');
  const root = record(JSON.parse(raw));
  if (root.version !== 1 || !Array.isArray(root.rows) || root.rows.length > MAX_HISTORY) throw Error('invalid-story-library');
  const rows = root.rows.map(story);
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw Error('invalid-story-library');
  return rows;
}
export function setStorySaved(store: Store, active: Story, saved: boolean): Story[] {
  const rows = parseStoryLibrary(store.getItem(STORIES_LIBRARY_KEY));
  if (!readStoriesEnabled(store)) return rows;
  const item = story(active);
  const updated = saved ? [item, ...rows.filter(row => row.id !== item.id)] : rows.filter(row => row.id !== item.id);
  const raw = JSON.stringify({version: 1, rows: updated});
  parseStoryLibrary(raw);
  store.setItem(STORIES_LIBRARY_KEY, raw);
  if (store.getItem(STORIES_LIBRARY_KEY) !== raw) throw Error('story-library-write');
  return updated;
}
