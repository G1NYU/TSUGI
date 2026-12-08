/** Public YouTube Data API search, distinct from locally saved edits.
 * https://developers.google.com/youtube/data/reference/rest/v3/search/list */
const SEARCH_ENDPOINT = 'https://www.googleapis.com/youtube/v3/search';
const MAX_RESULTS = 8;
const MAX_BYTES = 128 * 1024;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/u;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export type AmvQueryKind = 'amv' | 'edit';
export type YouTubeAmv = { id: string; title: string; creator: string; anime: string; thumbnail?: string };
export type YouTubeAmvErrorCode = 'input' | 'key' | 'quota' | 'permission' | 'unavailable' | 'response';
export class YouTubeAmvError extends Error {
  constructor(public readonly code: YouTubeAmvErrorCode) { super('amv-youtube-' + code); this.name = 'YouTubeAmvError'; }
}

export function validYouTubeAmvKey(key: string) {
  // Standard Google API keys. Reject URLs, whitespace, and header injection.
  return /^AIza[A-Za-z0-9_-]{35}$/u.test(key.trim());
}

export function youtubeAmvEmbedUrl(id: string) {
  if (!VIDEO_ID.test(id)) throw new YouTubeAmvError('input');
  return 'https://www.youtube.com/embed/' + id;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function safeLabel(value: unknown, limit: number) {
  if (typeof value !== 'string' || value.length > limit * 4) return '';
  const label = value.replace(/&([a-z]+|#\d{1,7}|#x[0-9a-f]{1,6});/giu, (original, entity: string) => {
    const name = entity.toLowerCase();
    if (name.startsWith('#')) {
      const n = name.startsWith('#x') ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
      if (n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff)) return String.fromCodePoint(n);
      return original;
    }
    return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : original;
  }).trim();
  return CONTROL.test(label) || label.length > limit ? '' : label;
}

function trustedThumbnail(value: unknown, id: string): string | undefined {
  if (typeof value !== 'string' || value.length > 200) return;
  try {
    const url = new URL(value);
    if (url.origin !== 'https://i.ytimg.com' || url.username || url.password || url.search || url.hash) return;
    if (['mqdefault.jpg','hqdefault.jpg','default.jpg','sddefault.jpg','maxresdefault.jpg'].some(file => url.pathname === '/vi/' + id + '/' + file))
      return url.href;
  } catch { /* Do not forward arbitrary image URLs. */ }
}

export function parseYouTubeAmvs(raw: unknown, anime: string): YouTubeAmv[] {
  const items = record(raw)?.items;
  if (!Array.isArray(items) || items.length > MAX_RESULTS) throw new YouTubeAmvError('response');
  const seen = new Set<string>();
  const result: YouTubeAmv[] = [];
  for (const rawItem of items) {
    const item = record(rawItem), id = record(item?.id), snippet = record(item?.snippet);
    if ((id?.kind !== undefined && id.kind !== 'youtube#video') || typeof id?.videoId !== 'string' ||
      !VIDEO_ID.test(id.videoId) || seen.has(id.videoId) || (snippet?.liveBroadcastContent !== undefined && snippet.liveBroadcastContent !== 'none')) continue;
    const videoId = id.videoId;
    const title = safeLabel(snippet?.title, 180), creator = safeLabel(snippet?.channelTitle, 120);
    if (!title || !creator) continue;
    const thumbs = record(snippet?.thumbnails);
    const thumbnail = ['medium', 'high', 'default'].map(size => trustedThumbnail(record(thumbs?.[size])?.url, videoId)).find(Boolean);
    seen.add(videoId);
    result.push({ id: videoId, title, creator, anime, ...(thumbnail ? { thumbnail } : {}) });
  }
  return result;
}

async function boundedJSON(response: Response) {
  if (!response.body || Number(response.headers.get('Content-Length')) > MAX_BYTES) throw new YouTubeAmvError('response');
  const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0, text = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > MAX_BYTES) throw new YouTubeAmvError('response');
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode()) as unknown;
  } catch { throw new YouTubeAmvError('response'); }
  finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

function failureCode(status: number, raw: unknown): YouTubeAmvErrorCode {
  const error = record(record(raw)?.error);
  const items = Array.isArray(error?.errors) ? error.errors.slice(0, 8) : [];
  const details = Array.isArray(error?.details) ? error.details.slice(0, 8) : [];
  const reasons = [...items, ...details].map(item => record(item)?.reason).filter((reason): reason is string => typeof reason === 'string');
  if (status === 429 || reasons.some(reason => ['quotaExceeded','dailyLimitExceeded','rateLimitExceeded','userRateLimitExceeded','RATE_LIMIT_EXCEEDED'].includes(reason))) return 'quota';
  if (status === 401 || reasons.some(reason => ['keyInvalid','API_KEY_INVALID','authError'].includes(reason))) return 'key';
  if (status === 403 || reasons.some(reason => ['accessNotConfigured','SERVICE_DISABLED','API_KEY_SERVICE_BLOCKED','API_KEY_HTTP_REFERRER_BLOCKED'].includes(reason))) return 'permission';
  return status >= 500 ? 'unavailable' : 'response';
}

export async function searchYouTubeAmvs({key, anime, kind, signal, request = fetch}: {
  key: string; anime: string; kind: AmvQueryKind; signal: AbortSignal; request?: typeof fetch;
}): Promise<YouTubeAmv[]> {
  if (!validYouTubeAmvKey(key)) throw new YouTubeAmvError('key');
  const title = anime.trim().replace(/ +/gu, ' ');
  if (!title || title.length > 120 || CONTROL.test(title) || /[|]/u.test(title) ||
    !/[\p{L}\p{N}]/u.test(title) || (kind !== 'amv' && kind !== 'edit')) throw new YouTubeAmvError('input');
  const url = new URL(SEARCH_ENDPOINT);
  url.search = new URLSearchParams({
    part: 'snippet', type: 'video', videoEmbeddable: 'true', videoSyndicated: 'true', safeSearch: 'strict',
    order: 'relevance', maxResults: String(MAX_RESULTS), q: title + (kind === 'amv' ? ' AMV' : ' edit'),
    fields: 'items(id(kind,videoId),snippet(title,channelTitle,liveBroadcastContent,thumbnails(default(url),medium(url),high(url)))',
  }).toString();
  let response: Response;
  try {
    response = await request(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store',
      headers: { Accept: 'application/json', 'X-Goog-Api-Key': key.trim() },
    });
  } catch { throw new YouTubeAmvError('unavailable'); }
  if (!response.ok) throw new YouTubeAmvError(failureCode(response.status, await boundedJSON(response).catch(() => undefined)));
  return parseYouTubeAmvs(await boundedJSON(response), title);
}
