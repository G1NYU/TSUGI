import React from 'react';
import type { EngineSourceInventory } from '@/lib/hosts/shell/reader-engines';
import type { ReadAction } from '@/lib/hosts/shell/reading';
import { FeedController, type FeedRequest } from './source-feed-state';
import type { FeedState } from './source-feed';
import { readSourceFeedPreferences, saveSourceFeedPreferences, type SourceFeedPreferences } from './source-feed-preferences';
import { currentRedoFeedRequest, parseRedoFeedCatalogue, parseRedoFeedPreferences, redoFeedSources, REDO_FEED_STORAGE, type RedoFeedManga } from './redo-feed-state';
import type { SavedRedoSource } from './redo-source-preferences';
import { REDO_HEALTH_CHANGED } from './redo-local-health';

type StoredChoices = { preferences: SourceFeedPreferences; error: boolean };
function readChoices(): StoredChoices {
  try { return { preferences: readSourceFeedPreferences(REDO_FEED_STORAGE), error: false }; }
  catch { return { preferences: { version: 1, sources: [] }, error: true }; }
}
export function useRedoSourceFeed({ visible, inventory, inventoryStatus, saved, enabled, reloadSources, request }: {
  visible: boolean; inventory: EngineSourceInventory | null; inventoryStatus: FeedState<RedoFeedManga>['inventoryStatus'];
  saved: readonly SavedRedoSource[] | null; enabled: readonly string[];
  reloadSources: () => void | Promise<unknown>; request: <T>(action: ReadAction) => Promise<T>;
}): FeedState<RedoFeedManga> & { canLoadCover: (item:RedoFeedManga)=>boolean; clearCoverOwner:()=>void } {
  const live = React.useRef({ visible, inventory, enabled, request });
  React.useLayoutEffect(() => { live.current = { visible, inventory, enabled, request }; }, [visible, inventory, enabled, request]);
  const [coverOwner,setCoverOwner] = React.useState<FeedRequest|null>(null);
  const coverGeneration = React.useRef(0);
  const clearCoverOwner = React.useCallback(()=>{coverGeneration.current++;setCoverOwner(null);},[]);
  const [controller] = React.useState(() => new FeedController<RedoFeedManga>(async action => {
    clearCoverOwner();
    const generation = coverGeneration.current;
    const latest = live.current;
    if (!latest.visible) throw Error('Feed is no longer visible.');
    const source = currentRedoFeedRequest(latest.inventory, action, latest.enabled);
    if (!source) throw Error('Feed source is no longer selected or available.');
    const result = await latest.request({ kind:'engine-read', request:{ kind:'catalogue', source: source.identity, page: action.page, mode: action.mode } });
    const current = live.current;
    if (!current.visible || !currentRedoFeedRequest(current.inventory, action, current.enabled)) throw Error('Feed source changed.');
    // A validated final catalogue response is the only proven active native owner.
    parseRedoFeedCatalogue(result,action);
    if(generation===coverGeneration.current)setCoverOwner(action);
    return result;
  }, parseRedoFeedCatalogue, parseRedoFeedPreferences));
  const snapshot = React.useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const [stored, setStored] = React.useState(readChoices);
  const [health,setHealth]=React.useState(0);
  React.useEffect(()=>{const changed=()=>setHealth(n=>n+1);window.addEventListener(REDO_HEALTH_CHANGED,changed);return()=>window.removeEventListener(REDO_HEALTH_CHANGED,changed);},[]);
  const selection = React.useMemo(() => {
    try { return { sources:redoFeedSources(inventory, saved, enabled), valid:saved !== null }; }
    catch { return { sources:[], valid:false }; }
  }, [inventory, saved, enabled,health]);
  const sources = selection.sources;
  const status = selection.valid ? inventoryStatus : 'error';
  React.useLayoutEffect(() => {
    clearCoverOwner();
    controller.configure(stored.preferences, stored.error ? [] : sources);
    controller.setActive(visible && !stored.error && status === 'ready');
    return () => controller.setActive(false);
  }, [controller, clearCoverOwner, visible, stored, sources, status]);
  React.useEffect(() => {
    const changed = (event: Event) => {
      if (event instanceof StorageEvent && event.key !== REDO_FEED_STORAGE.key && event.key !== null) return;
      clearCoverOwner(); controller.cancel(); setStored(readChoices());
    };
    window.addEventListener(REDO_FEED_STORAGE.event, changed);
    window.addEventListener('storage', changed);
    return () => {
      controller.setActive(false);
      window.removeEventListener(REDO_FEED_STORAGE.event, changed); window.removeEventListener('storage', changed);
    };
  }, [controller,clearCoverOwner]);
  function save(preferences: SourceFeedPreferences) {
    clearCoverOwner(); controller.cancel();
    try { setStored({ preferences: saveSourceFeedPreferences(preferences, REDO_FEED_STORAGE), error: false }); }
    catch { setStored(previous => ({ ...previous, error: true })); }
  }
  const canLoadCover = (item:RedoFeedManga) => visible && !snapshot.busy && !stored.error && status==='ready' && !!coverOwner &&
    item.request.source===coverOwner.source && item.request.mode===coverOwner.mode && item.request.page===coverOwner.page &&
    snapshot.rows.some(row=>row.sourceId===coverOwner.source && row.mode===coverOwner.mode && row.page===coverOwner.page &&
      row.status==='ready' && row.result?.mangas.some(manga=>manga.identity.id===item.identity.id));
  return { controller, snapshot, canLoadCover, clearCoverOwner, preferences: stored.preferences, storageError: stored.error, sources, inventoryStatus:status,
    reloadSources, save, reloadChoices: () => { clearCoverOwner(); controller.cancel(); setStored(readChoices()); } };
}
