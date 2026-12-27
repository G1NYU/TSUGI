import React from 'react';
import {
  chooseMusicFolder, folderAccessSupported, readMusicFolder,
  rememberMusicFolder, scanMusicFolder, observeMusicFolder, type FolderAudio, type MusicFolderHandle,
} from '@/lib/music/remembered-folder';
import { MusicFolderIndex } from '@/lib/music/folder-index';
import { recoverMusicFolder, type FolderInventory, type FolderRecovery } from '@/lib/music/folder-recovery';

type FolderStatus = 'empty' | 'ready' | 'permission' | 'error' | 'unsupported';
type FolderState = {
  handle: MusicFolderHandle | null;
  entries: FolderAudio[];
  truncated: boolean;
  status: FolderStatus;
};
const empty = (status: FolderStatus = 'empty', handle: MusicFolderHandle | null = null): FolderState =>
  ({ handle, entries: [], truncated: false, status });

async function loadFolder(handle: MusicFolderHandle, interactive = false): Promise<FolderState> {
  try {
    const permission = interactive
      ? await handle.requestPermission({ mode: 'read' })
      : await handle.queryPermission({ mode: 'read' });
    if (permission !== 'granted') return empty('permission', handle);
    const result = await scanMusicFolder(handle);
    return { handle, ...result, status: 'ready' };
  } catch {
    return empty('error', handle);
  }
}

/** Restore only previously granted read access; prompts require a user gesture. */
export function useRememberedMusicFolder() {
  const [supported] = React.useState(folderAccessSupported);
  const [state, setState] = React.useState<FolderState>(() => empty(supported ? 'empty' : 'unsupported'));
  const [busy, setBusy] = React.useState(supported);
  const [preview, setPreview] = React.useState<(FolderRecovery & { handle: MusicFolderHandle; truncated: boolean }) | null>(null);
  const [folderError, setFolderError] = React.useState(false);
  const inventory = React.useRef<FolderInventory | undefined>(undefined);
  const alive = React.useRef(false);
  const running = React.useRef(false);
  const operation = React.useRef(0);
  const [index] = React.useState(() => new MusicFolderIndex());
  const [indexed, setIndexed] = React.useState<{ handle: MusicFolderHandle; entries: FolderAudio[] }>();
  const { handle, entries: discovered, status } = state;

  React.useEffect(() => () => index.clear(), [index, handle]);
  React.useEffect(() => {
    if (!handle || status !== 'ready') { index.clear(); return; }
    const active = new AbortController();
    void index.read(discovered, active.signal).then(entries => {
      if (!active.signal.aborted) setIndexed(previous =>
        previous?.handle === handle && previous.entries.length === entries.length && previous.entries.every((entry, i) => entry === entries[i])
          ? previous : { handle, entries });
    }).catch(() => { /* Keep filename-based rows if optional tag loading fails. */ });
    return () => active.abort();
  }, [discovered, handle, index, status]);

  const entries = React.useMemo(() => {
    if (!indexed || indexed.handle !== handle || status !== 'ready') return discovered;
    const prior = new Map(indexed.entries.map(entry => [entry.id, entry]));
    const merged = discovered.map(entry => prior.get(entry.id) ?? entry);
    return merged.length === indexed.entries.length && merged.every((entry, i) => entry === indexed.entries[i]) ? indexed.entries : merged;
  }, [discovered, handle, indexed, status]);

  const reconcile = React.useCallback(async (next: FolderState, mode: 'legacy' | 'same' | 'locate') => {
    if (next.status !== 'ready' || !next.handle) return null;
    const result = await recoverMusicFolder(next.entries, inventory.current, mode);
    if (next.entries.length && !result.entries.length) return null;
    return { ...result, handle: next.handle, truncated: next.truncated };
  }, []);
  const commit = React.useCallback(async (result: FolderRecovery & { handle: MusicFolderHandle; truncated: boolean }) => {
    await rememberMusicFolder({ handle: result.handle, inventory: result.inventory });
    inventory.current = result.inventory;
    if (alive.current) setState({ handle: result.handle, entries: result.entries, truncated: result.truncated, status: 'ready' });
  }, []);

  React.useEffect(() => {
    if (!handle || status !== 'ready') return;
    let active = true;
    let refreshing = false;
    const disconnect = observeMusicFolder(handle, () => {
      if (!active || running.current || refreshing) return;
      const request = operation.current;
      refreshing = true;
      void (async () => {
        const next = await loadFolder(handle);
        const reconciled = await reconcile(next, 'same');
        if (!active || request !== operation.current || running.current) return;
        // Serialize the short inventory write against any picker operation.
        running.current = true;
        try {
          if (reconciled) await commit(reconciled);
          else if (alive.current) setState(empty(next.status === 'permission' ? 'permission' : 'error', handle));
        } finally { running.current = false; }
      })().catch(() => { if (active) setFolderError(true); }).finally(() => { refreshing = false; });
    });
    return () => { active = false; disconnect(); };
  }, [handle, status, commit, reconcile]);

  React.useEffect(() => {
    alive.current = true;
    if (!supported) return () => { alive.current = false; };
    let current = true;
    running.current = true;
    void (async () => {
      try {
        const folder = await readMusicFolder();
        if (!current) return;
        inventory.current = folder?.inventory;
        if (!folder) { setState(empty()); return; }
        const restored = await loadFolder(folder.handle);
        const reconciled = await reconcile(restored, folder.inventory ? 'same' : 'legacy');
        if (!current) return;
        if (reconciled) await commit(reconciled);
        else setState(restored.status === 'ready' ? empty('error', folder.handle) : restored);
      } catch {
        if (current) setState(empty('error'));
      } finally {
        if (current) {
          running.current = false;
          setBusy(false);
        }
      }
    })();
    return () => { current = false; alive.current = false; };
  }, [supported, commit, reconcile]);

  function begin(): boolean {
    if (!supported || running.current) return false;
    operation.current++;
    setFolderError(false);
    running.current = true;
    setBusy(true);
    return true;
  }
  function finish() {
    running.current = false;
    if (alive.current) setBusy(false);
  }
  async function choose() {
    if (!begin()) return;
    let reviewing = false;
    try {
      // Invoke the picker before any other asynchronous work.
      const handle = await chooseMusicFolder();
      if (!alive.current) return;
      const restored = await loadFolder(handle);
      const result = await reconcile(restored, 'locate');
      if (!alive.current) return;
      if (!result) { setFolderError(true); return; }
      if (state.handle) {
        // Opening a different picker is not approval to replace the saved
        // directory. Keep playback, playlists and the old handle untouched.
        reviewing = true;
        setPreview(result);
        setBusy(false);
      } else await commit(result);
    } catch (reason) {
      if (alive.current && !(reason instanceof DOMException && reason.name === 'AbortError')) setFolderError(true);
    } finally {
      if (!reviewing) finish();
    }
  }
  async function applyPreview() {
    if (!preview || busy) return;
    setBusy(true);
    let reviewing = false;
    try {
      // A file can change while the preview is open. Do not bind a stale
      // witness. Rescan against the same prior inventory before confirming.
      const fresh = await reconcile(await loadFolder(preview.handle), 'locate');
      if (!alive.current) return;
      if (!fresh) { setFolderError(true); setPreview(null); return; }
      const witness = (result: FolderRecovery) => result.inventory.files.filter(row => result.inventory.active.includes(row.id))
        .map(row => JSON.stringify([row.path, row.size, row.modified])).sort().join('\n');
      const oldIds = new Set(inventory.current?.files.map(row => row.id) ?? []);
      const matched = (result: FolderRecovery) => result.inventory.active.filter(id => oldIds.has(id)).sort().join('\n');
      if (fresh.truncated !== preview.truncated || witness(fresh) !== witness(preview) || matched(fresh) !== matched(preview)) {
        reviewing = true; setPreview(fresh); setFolderError(true); return;
      }
      await commit(fresh);
      setFolderError(false);
      setPreview(null);
    } catch { if (alive.current) { setFolderError(true); setPreview(null); } }
    finally { if (alive.current) { running.current = reviewing; setBusy(false); } }
  }
  function cancelPreview() {
    if (busy) return;
    setPreview(null); setFolderError(false); finish();
  }
  async function rescan() {
    if (!state.handle || !begin()) return;
    try {
      const restored = await loadFolder(state.handle, true);
      const result = await reconcile(restored, inventory.current ? 'same' : 'legacy');
      if (alive.current) {
        if (result) await commit(result);
        else setState(restored.status === 'ready' ? empty('error', state.handle) : restored);
      }
    } catch { if (alive.current) setFolderError(true); }
    finally { finish(); }
  }
  async function forget() {
    if (!begin()) return;
    try {
      await rememberMusicFolder(null);
      inventory.current = undefined;
      if (alive.current) setState(empty());
    } catch { if (alive.current) setFolderError(true); }
    finally { finish(); }
  }
  return { ...state, entries, supported, busy, folderError, preview, choose, applyPreview, cancelPreview, rescan, forget };
}
