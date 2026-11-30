import { appBridge, ask } from '@/lib/hosts/shell/bridge';
import { storiesEnabledNow } from './story-preferences';
import type { StoryCategory } from './story-state';

let sequence = 0;
/** The same request identity is used to stop the native catalogue worker.
 * The request is metadata-only and never selects or downloads a stream. */
export function requestStoryCatalogue(category: StoryCategory, signal: AbortSignal): Promise<unknown> {
  const bridge = appBridge();
  if (!bridge?.storyCatalogue || !storiesEnabledNow() || signal.aborted)
    return Promise.reject(new DOMException('', 'AbortError'));
  const request = 'stories-' + ++sequence;
  return new Promise((resolve, reject) => {
    let done = false;
    let unsubscribe = () => {};
    const finish = (cancel: boolean) => {
      if (done) return false;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      unsubscribe();
      if (cancel) {
        try { bridge.send({type:'youtube-music-request', request, operation:'story-stop', value:''}); }
        catch { /* The native request is independently time-bounded. */ }
      }
      return true;
    };
    const abort = () => {
      if (finish(true)) reject(new DOMException('', 'AbortError'));
    };
    const timer = setTimeout(() => {
      if (finish(true)) reject(Error('story-search-timeout'));
    }, 35_000);
    unsubscribe = bridge.subscribe(message => {
      if (message.type !== 'youtube-music-result' || message.request !== request) return;
      if (!finish(false)) return;
      if (message.error || message.data == null) reject(Error('story-search-failed'));
      else resolve(message.data);
    });
    signal.addEventListener('abort', abort, {once:true});
    if (signal.aborted || !storiesEnabledNow()) { abort(); return; }
    try { bridge.send({type:'youtube-music-request', request, operation:'stories', value:category}); }
    catch { if (finish(true)) reject(Error('story-search-failed')); }
  });
}

/** Explicit visual-story resolver, never the YouTube Music audio operation. */
export async function requestStoryVideo(id: string): Promise<{url:string; originalLanguage?:string}|null> {
  if (!appBridge()?.storyCatalogue || !storiesEnabledNow() || !/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
  const request = 'story-video-' + ++sequence;
  const result = await ask({type:'youtube-music-request',request,operation:'story-play',value:id},'youtube-resolved',{
    timeoutMs:55_000,matches:message=>message.request===request,
  });
  return storiesEnabledNow() && result.url && /^https:\/\/tsugi-story\.invalid\/play\/[1-9]\d*$/.test(result.url)
    ? {url:result.url,originalLanguage:result.originalLanguage} : null;
}
