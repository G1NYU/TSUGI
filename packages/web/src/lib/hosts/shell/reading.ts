import type { MihonReconstruction } from '@/lib/backup/mihon';
import { t } from '@lingui/core/macro';
import { appBridge, ask } from './bridge';
import type { EngineReadRequest, ReaderIdentity } from './reader-engines';
import { invalidateScancoreCovers, isScancoreCoverMutation, matchesScancoreCoverResponse, scancoreCoverEpoch, type ScancoreCoverAction } from './scancore-cover-contract';

export type MangaProgressPatch = {
  identity:string; expectedRead:boolean; expectedBookmarked:boolean;
  expectedLastPage:number; expectedPageCount:number; expectedLastReadAt:string;
  markRead:boolean; bookmark:boolean; page?:number;
};

export type AidokuRepository = 'community'|'amqx'|'popmango';
export type AidokuSourceKey = {repository:AidokuRepository;id:string};
export type AidokuDirectoryRequest = {kind:'directory'|'saved-sources'}|{kind:'save-source'|'remove-source';source:AidokuSourceKey;expectedBinding:string}|{kind:'refresh-repository';repository:AidokuRepository;expectedIndexSha256:string};

export type RedoCommunityRegion = 'EU'|'NA'|'LATAM'|'APAC'|'SOUTH_ASIA'|'MENA'|'AFRICA'|'OTHER';
export type ReadAction =
  | ScancoreCoverAction
  | {kind:'redo-community-scores';region:RedoCommunityRegion;refresh:boolean}
  | {kind:'aidoku';request:AidokuDirectoryRequest}
  | { kind: 'engine-read'; request: EngineReadRequest }
  | { kind: 'prepare' | 'status' | 'sources' | 'source-inventory' | 'library' | 'updates' | 'categories' | 'library-update-status' | 'start-library-update' | 'stores' | 'refresh-extensions' | 'trackers' }
  | { kind: 'history'; home?: boolean }
  | { kind: 'device-sync-status' | 'device-sync-now' | 'device-sync-disconnect' }
  | { kind: 'device-sync-pair'; server: string; token: string }
  | { kind: 'library-page'; offset: number }
  | { kind: 'save-category'; id?: number; name: string }
  | { kind: 'delete-category' | 'cached-manga' | 'backup-manga'; id: number }
  | { kind: 'restore-manga-progress'; id:number; identity:string; changes:MangaProgressPatch[] }
  | { kind: 'assign-category'; mangaId: number; categoryId: number; assigned: boolean }
  | { kind: 'add-store' | 'remove-store'; index: string }
  | { kind: 'extension-website-status'; package: string; version: string; store: string }
  | { kind: 'extensions'; offset: number; reviewedOnly?: boolean; query?: string; store?: string; language?: string; languages?: string[]; installed?: boolean; updatesOnly?: boolean; obsoleteOnly?: boolean; contentWarning?: 'SAFE' | 'MIXED' | 'NSFW' }
  | { kind: 'install-extension' | 'update-extension' | 'uninstall-extension'; package: string }
  | { kind: 'extension-icon'; package: string }
  | { kind: 'source-preferences' | 'open-source-webview' | 'source-permissions' | 'review-source-permissions' | 'revoke-source-permissions'; source: string }
  | { kind: 'cancel-source-preferences'; reviewId: string }
  | { kind: 'apply-source-preference'; reviewId: string; controlId: string; value: boolean | number }
  | { kind: 'global-catalogue'; source: string; query: string }
  | { kind: 'catalogue'; source: string; page: number; mode: 'popular' | 'latest' | 'search'; query?: string }
  | { kind: 'manga' | 'chapter' | 'cover'; id: number }
  | { kind: 'close-chapter'; chapterId: number; session: string }
  | { kind: 'download-cleanup-candidates'; offset: number }
  | { kind: 'download-status' | 'pause-downloads' | 'resume-downloads' }
  | { kind: 'enqueue-downloads' | 'cancel-downloads' | 'retry-downloads'; ids: number[] }
  | { kind: 'review-mihon-import'; input: MihonReconstruction & { includePartialPages: boolean; includeTrackers: boolean } }
  | { kind: 'apply-mihon-import' | 'cancel-mihon-import'; reviewId: string }
  | { kind: 'begin-local-import' }
  | { kind: 'begin-vault-comic-import'; jobId: string }
  | { kind: 'apply-local-import' | 'cancel-local-import'; reviewId: string }
  | { kind: 'review-download-cleanup'; ids: number[] }
  | { kind: 'apply-download-cleanup' | 'cancel-download-cleanup'; reviewId: string }
  | { kind: 'review-image-cache-cleanup' }
  | { kind: 'apply-image-cache-cleanup' | 'cancel-image-cache-cleanup'; reviewId: string }
  | { kind: 'set-library'; id: number; inLibrary: boolean }
  | { kind: 'page'; chapterId: number; index: number; interactive?: boolean }
  | { kind: 'progress'; chapterId: number; session: string; index: number; finished: boolean }
  | { kind: 'chapter-flags'; ids: number[]; read?: boolean; bookmarked?: boolean }
  | { kind: 'tracker-login' | 'tracker-logout'; id: number }
  | { kind: 'track-records' | 'tracker-sync'; mangaId: number }
  | { kind: 'tracker-search'; id: number; query: string }
  | { kind: 'tracker-bind'; mangaId: number; id: number; remoteId: string }
  | { kind:'copy-tracker-binding'; originalId:number; replacementId:number; originalIdentity:string; replacementIdentity:string; recordId:number; trackerId:number; remoteId:string }
  | { kind: 'tracker-unbind'; mangaId: number; recordId: number }
  | { kind: 'auto-tracker-status'; mangaId?: number }
  | { kind: 'auto-tracker-connect'; id: number; token: string }
  | { kind: 'auto-tracker-enable'; id: number; enabled: boolean }
  | { kind: 'auto-tracker-disconnect' | 'auto-tracker-retry'; id: number }
  | { kind: 'auto-tracker-bind'; mangaId: number; recordId: number; id: number }
  | { kind: 'auto-tracker-unbind'; mangaId: number; recordId: number };

export function supportsReadingSection(): boolean {
  const bridge = appBridge();
  return bridge?.platform === 'windows' && (bridge.reading === true || bridge.readingSetup === true);
}

export function supportsNativeReaderRegistry(): boolean { return appBridge()?.nativeReaderRegistry === true && supportsReading(); }
export function supportsNativeReaderTracking(): boolean { return supportsNativeReaderRegistry() && appBridge()?.nativeReaderTracking===true; }

export function supportsDeviceSync(): boolean { return appBridge()?.readingSync === true && supportsReading(); }

export function supportsSourceWebview(): boolean {
  return appBridge()?.readingWebview === true && supportsReading();
}

let preparedInSession = false;

export function supportsReading(): boolean {
  const bridge = appBridge();
  return bridge?.platform === 'windows' && (bridge.reading === true || preparedInSession);
}

let sequence = 0;
// An unmounted reader may encounter a busy native queue while releasing its
// capability. Retry that exact, idempotent release before a cleanup request.
const closingChapters = new Map<string, number>();
export async function readRequest<T>(action: ReadAction): Promise<T> {
  if (action.kind === 'prepare' ? !supportsReadingSection() : !supportsReading()) throw new Error(t({ id: "Reading is not available in this app.", message: "Reading is not available in this app." }));
  if(isScancoreCoverMutation(action.kind))invalidateScancoreCovers();
  if (action.kind === 'device-sync-now' || action.kind === 'device-sync-pair' || action.kind === 'download-cleanup-candidates' || action.kind === 'review-download-cleanup' || action.kind === 'apply-download-cleanup' || action.kind === 'review-image-cache-cleanup' || action.kind === 'apply-image-cache-cleanup' || action.kind === 'source-preferences' || action.kind === 'review-source-permissions' || action.kind === 'revoke-source-permissions' || action.kind === 'apply-source-preference' || action.kind === 'begin-local-import' || action.kind === 'begin-vault-comic-import' || action.kind === 'apply-local-import' || action.kind === 'review-mihon-import' || action.kind === 'apply-mihon-import') {
    for (const [session, chapterId] of [...closingChapters]) await closeReadingChapter(chapterId, session);
  }
  const request = 'read-' + Date.now() + '-' + ++sequence;
  const response = await ask({ type: 'read-request', request, action }, 'read-result', {
    timeoutMs: action.kind === 'prepare' || action.kind === 'open-source-webview' ? 20 * 60_000 : action.kind === 'device-sync-now' || action.kind === 'device-sync-pair' || action.kind === 'update-extension' || action.kind === 'review-source-permissions' || action.kind === 'page' && action.interactive === true || action.kind === 'apply-download-cleanup' || action.kind === 'review-download-cleanup' || action.kind === 'review-image-cache-cleanup' || action.kind === 'apply-image-cache-cleanup' || action.kind === 'apply-source-preference' || action.kind === 'begin-local-import' || action.kind === 'begin-vault-comic-import' || action.kind === 'apply-local-import' || action.kind === 'review-mihon-import' || action.kind === 'apply-mihon-import' ? 10 * 60_000 : action.kind === 'tracker-login' ? 240_000 : action.kind === 'global-catalogue' ? 10_000 : 180_000, matches: (message) => message.request === request,
  });
  if (response.error || response.data == null) throw new Error(response.error || t({ id: "Reading request returned no data.", message: "Reading request returned no data." }));
  return response.data as T;
}

// Engine-aware callers opt in; existing Suwayomi callers retain their wire shape.
export function readEngineRequest<T>(request: EngineReadRequest): Promise<T> {
  return readRequest<T>({ kind: 'engine-read', request });
}

export async function closeReadingChapter(chapterId: number, session: string): Promise<void> {
  if (!Number.isSafeInteger(chapterId) || chapterId <= 0 || !/^chapter-[1-9]\d{0,19}$/.test(session)) {
    throw new Error(t({ id: "The reading session could not be closed.", message: "The reading session could not be closed." }));
  }
  closingChapters.set(session, chapterId);
  const result = await readRequest<{ closed: boolean }>({ kind: 'close-chapter', chapterId, session });
  if (typeof result.closed !== 'boolean') throw new Error(t({ id: "The reading session could not be closed.", message: "The reading session could not be closed." }));
  closingChapters.delete(session);
}

export async function prepareReading(): Promise<void> {
  const result = await readRequest<{ ready: boolean }>({ kind: 'prepare' });
  if (result.ready !== true) throw new Error(t({ id: "Reading setup did not complete.", message: "Reading setup did not complete." }));
  preparedInSession = true;
}

export function isReaderPagePath(path: unknown): path is string {
  return typeof path === 'string' && /^\/__tsugi_read\/page\/\d+$/.test(path);
}

// The native image capability is a single-slot cache. Transfer each image
// completely into a local blob before issuing the next image operation.
// Reading pages take priority over queued covers, while one in-flight native
// transfer remains atomic. Covers and icons cache compressed bytes only, not object URLs.
type EnginePageAction = { kind: 'engine-read'; request: Extract<EngineReadRequest, { kind: 'session-page' }> | { kind: 'cover'; manga: ReaderIdentity<'manga'> } };
type ImageAction = Extract<ReadAction, { kind: 'page' | 'extension-icon' | 'scancore-cover' }> | { kind: 'cover'; id: number } | EnginePageAction;
type ImageJob = { action: ImageAction; signal?: AbortSignal; cacheTag?: string; coverEpoch?:object; retried?: boolean; resolve(url: string): void; reject(error: unknown): void };
const imageQueue: ImageJob[] = [];
const coverCache = new Map<number | string, Blob>();
const iconCache = new Map<string, Blob>();
let coverBytes = 0;
let iconBytes = 0;
let imageRunning = false;
function cachedIcon(key: string) {
  const blob = iconCache.get(key);
  if (blob) { iconCache.delete(key); iconCache.set(key, blob); }
  return blob;
}
function rememberIcon(key: string, blob: Blob) {
  const prior = iconCache.get(key);
  if (prior) iconBytes -= prior.size;
  iconCache.delete(key); iconCache.set(key, blob); iconBytes += blob.size;
  while (iconCache.size > 64 || iconBytes > 8 * 1024 * 1024) {
    const oldest = iconCache.keys().next().value;
    if (oldest === undefined) break;
    iconBytes -= iconCache.get(oldest)!.size; iconCache.delete(oldest);
  }
}
/** Read an already-decoded cover without starting a Reader or provider request. */
export function peekReaderCover(id: number): Blob | undefined {
  return coverCache.get(id);
}
function cachedCover(id: number | string) {
  const blob = coverCache.get(id);
  if (blob) { coverCache.delete(id); coverCache.set(id, blob); }
  return blob;
}
function rememberCover(id: number | string, blob: Blob) {
  const prior = coverCache.get(id);
  if (prior) coverBytes -= prior.size;
  coverCache.delete(id);
  coverCache.set(id, blob);
  coverBytes += blob.size;
  while (coverCache.size > 48 || coverBytes > 32 * 1024 * 1024) {
    const oldest = coverCache.keys().next().value;
    if (oldest === undefined) break;
    coverBytes -= coverCache.get(oldest)!.size;
    coverCache.delete(oldest);
  }
}
async function transferImage(action: ImageAction, signal?: AbortSignal, cacheTag?: string, allowRetry = false, epoch?:object): Promise<string | null> {
  signal?.throwIfAborted();
  const scancore=action.kind==='scancore-cover';
  if(scancore&&epoch!==scancoreCoverEpoch())throw new Error('Reader cover changed.');
  const iconKey = action.kind === 'extension-icon' ? JSON.stringify([action.package, cacheTag || '']) : undefined;
  const coverKey = action.kind === 'cover' ? action.id
    : action.kind === 'engine-read' && action.request.kind === 'cover'
      ? engineCoverKey(action.request.manga, cacheTag) : undefined;
  const cached = coverKey !== undefined ? cachedCover(coverKey) : iconKey ? cachedIcon(iconKey) : undefined;
  if (cached) return URL.createObjectURL(cached);
  let result: { path: string; index?: number; session?: string; mangaId?: string };
  try {
    result = await readRequest<typeof result>(action);
  } catch (reason) {
    if (allowRetry && (coverKey !== undefined || scancore) && reason instanceof Error && reason.message === 'Reading is busy. Try again.') return null;
    throw reason;
  }
  // On the Scancore lane, drain the owned single-slot response before
  // observing component cancellation or a newer consent epoch.
  if(!scancore)signal?.throwIfAborted();
  if (!isReaderPagePath(result.path) || (scancore&&!matchesScancoreCoverResponse(result,action)) || (action.kind === 'page' && result.index !== action.index)
      || (action.kind === 'engine-read' && (action.request.kind === 'cover'
        ? result.mangaId !== action.request.manga.id
        : result.index !== action.request.index || result.session !== action.request.session)))
    throw new Error(t({ id: "Invalid reading image.", message: "Invalid reading image." }));
  // Once a single-slot capability is being transferred, keep the queue
  // occupied until the response body is drained (or its bounded timeout).
  // Component unmount must not abort that transport and issue another native
  // image capability while the previous request is still in flight.
  const response = await fetch(result.path, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
  // The host returns 404 for an expired local capability, not a provider response.
  if (allowRetry && (coverKey !== undefined || scancore) && response.status === 404) {
    await response.body?.cancel();
    return null;
  }
  if (!response.ok) throw new Error(t({ id: "Could not load reading image.", message: "Could not load reading image." }));
  const blob = await response.blob();
  if(scancore&&epoch!==scancoreCoverEpoch())throw new Error('Reader cover changed.');
  signal?.throwIfAborted();
  const limit = action.kind === 'extension-icon' ? 512 * 1024 : (coverKey !== undefined || scancore) ? 4 * 1024 * 1024 : 24 * 1024 * 1024;
  const avifArtwork = action.kind === 'page' || action.kind === 'cover'
    || (action.kind === 'engine-read' && (action.request.kind === 'cover'
      ? action.request.manga.engine === 'suwayomi' || action.request.manga.engine === 'kotatsu-redo'
      : action.request.chapter.engine === 'kotatsu-redo'));
  const supported = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(blob.type)
    || (avifArtwork && blob.type === 'image/avif');
  if (!supported || blob.size === 0 || blob.size > limit)
    throw new Error(t({ id: "Invalid reading image.", message: "Invalid reading image." }));
  if (coverKey !== undefined) rememberCover(coverKey, blob);
  if (iconKey) rememberIcon(iconKey, blob);
  return URL.createObjectURL(blob);
}
function pumpImages() {
  if (imageRunning) return;
  while (imageQueue.length) {
    const priority = imageQueue.findIndex((job) => job.action.kind === 'page' || (job.action.kind === 'engine-read' && job.action.request.kind === 'session-page'));
    const [job] = imageQueue.splice(priority < 0 ? 0 : priority, 1);
    if (job.signal?.aborted) { job.reject(job.signal.reason); continue; }
    imageRunning = true;
    void transferImage(job.action, job.signal, job.cacheTag, !job.retried,job.coverEpoch).then(url => {
      if (url !== null) { job.resolve(url); return; }
      job.retried = true;
      // Do not hold the image slot during backoff or jump ahead of reading pages.
      setTimeout(() => { imageQueue.push(job); pumpImages(); }, 150);
    }, job.reject).finally(() => { imageRunning = false; pumpImages(); });
    return;
  }
}
export function readImage(action: ImageAction, signal?: AbortSignal, cacheTag?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    imageQueue.push({ action, signal, cacheTag, coverEpoch:action.kind==='scancore-cover'?scancoreCoverEpoch():undefined, resolve, reject });
    pumpImages();
  });
}

/** Share the existing single-slot image queue across both Reader engines. */
export function readEnginePage(request: Extract<EngineReadRequest, { kind: 'session-page' }>, signal?: AbortSignal): Promise<string> {
  return readImage({ kind: 'engine-read', request }, signal);
}

/** Cover bytes use the common bounded queue, keyed by exact engine/title identity. */
function engineCoverKey(manga:ReaderIdentity<'manga'>, scope?:string) {
  return JSON.stringify(scope ? [manga.engine,manga.id,scope] : [manga.engine,manga.id]);
}
/** Cache-only access for inactive feed sources, scoped to the exact approved source binding. */
export function peekEngineCover(manga:ReaderIdentity<'manga'>, scope:string):Blob|undefined {
  return coverCache.get(engineCoverKey(manga,scope));
}
export function readEngineCover(manga: ReaderIdentity<'manga'>, signal?: AbortSignal, scope?:string): Promise<string> {
  return readImage({ kind: 'engine-read', request: { kind: 'cover', manga } }, signal,scope);
}
