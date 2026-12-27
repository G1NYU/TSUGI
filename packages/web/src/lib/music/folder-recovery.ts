import type { FolderAudio } from './remembered-folder';

// A folder can be moved without changing the playlists that refer to its files.
// Compare the user-selected relative path and exact file stat; never use tags,
// title similarity or a basename alone. This is not a content checksum; the
// Locate preview makes the stat witness explicit rather than hashing thousands
// of files on every startup.
export type FolderFileIdentity = { id: string; path: string; size: number; modified: number };
export type FolderInventory = { active: string[]; files: FolderFileIdentity[] };
export type FolderRecovery = {
  entries: FolderAudio[]; inventory: FolderInventory;
  matched: number; missing: number; unmatched: number; matchedPaths: string[];
};
const MAX_IDENTITIES = 2_000; // Current scan (at most 1,000) plus prior missing files.
const validId = (id: unknown): id is string => typeof id === 'string' && id.startsWith('folder:') && id.length <= 350;

export function storedFolderInventory(value: unknown): FolderInventory | undefined {
  if (!value || typeof value !== 'object') return;
  const row = value as Partial<FolderInventory>;
  if (!Array.isArray(row.active) || !Array.isArray(row.files) || row.files.length > MAX_IDENTITIES || row.active.length > 1_000) return;
  const ids = new Set<string>();
  const files: FolderFileIdentity[] = [];
  for (const file of row.files) {
    if (!file || !validId(file.id) || ids.has(file.id) || typeof file.path !== 'string' || !file.path ||
      file.path.length > 1024 || !Number.isSafeInteger(file.size) || file.size < 0 || !Number.isSafeInteger(file.modified)) return;
    ids.add(file.id);
    files.push({ id: file.id, path: file.path, size: file.size, modified: file.modified });
  }
  if (new Set(row.active).size !== row.active.length || row.active.some(id => !ids.has(id))) return;
  return { active: row.active, files };
}

/** No audio bytes are read or copied. A new root gets fresh IDs for everything
 * not witnessed by the old inventory; same-path changed files cannot inherit
 * a previously saved track's identity. Keep bounded missing witnesses so a
 * subsequent Locate action can still recover them. */
export async function recoverMusicFolder(entries: readonly FolderAudio[], previous: FolderInventory | undefined,
  mode: 'legacy' | 'same' | 'locate'): Promise<FolderRecovery> {
  const old = previous?.files ?? [];
  const active = new Set(previous?.active ?? []);
  const witnessed = new Set<string>();
  const prepared: FolderAudio[] = [];
  const files: FolderFileIdentity[] = [];
  for (let at = 0; at < entries.length; at += 4) {
    const batch = await Promise.all(entries.slice(at, at + 4).map(async entry => {
      let file: File;
      try { file = await entry.file.getFile(); } catch { return; }
      if (!Number.isSafeInteger(file.size) || file.size < 0 || !Number.isSafeInteger(file.lastModified)) return;
      const samePath = old.filter(row => row.path === entry.path && !witnessed.has(row.id));
      // A routine rescan may only keep the current active witness. Reattaching
      // an older missing occurrence requires a deliberate Locate review.
      const candidates = mode === 'same' ? samePath.filter(row => active.has(row.id)) : samePath;
      const exact = candidates.filter(row => row.size === file.size && row.modified === file.lastModified);
      const reused = exact.length === 1 ? exact[0] : undefined;
      const id = reused?.id ?? (mode === 'legacy' && validId(entry.id) ? entry.id : 'folder:' + crypto.randomUUID());
      if (reused) witnessed.add(reused.id);
      return { entry: { ...entry, id, witness:{size:file.size,modified:file.lastModified} }, identity: { id, path: entry.path, size: file.size, modified: file.lastModified } };
    }));
    for (const item of batch) if (item) { prepared.push(item.entry); files.push(item.identity); }
  }
  const found = new Set(files.map(row => row.id));
  return {
    entries: prepared,
    inventory: { active: files.map(row => row.id), files: [...files, ...old.filter(row => !found.has(row.id))].slice(0, MAX_IDENTITIES) },
    matched: witnessed.size, matchedPaths: files.filter(row => witnessed.has(row.id)).map(row => row.path), missing: [...active].filter(id => !found.has(id)).length,
    unmatched: prepared.length - witnessed.size,
  };
}

/** Verify fresh file stats at playback as well as scan time. A file can be
 * replaced while the directory observer or explicit scan is still pending. */
export function folderFileMatches(entry: FolderAudio, file: File): boolean {
  return !!entry.witness && entry.witness.size === file.size && entry.witness.modified === file.lastModified;
}
