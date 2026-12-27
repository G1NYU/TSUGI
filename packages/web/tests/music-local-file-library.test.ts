import { afterEach, describe, expect, it, vi } from 'vitest';
import { MusicFolderIndex } from '../src/lib/music/folder-index';
import { localArtistNames, readLocalAudioMetadata, readLocalCover, readLocalLyrics } from '../src/lib/music/local-audio-metadata';
import { observeMusicFolder, scanMusicFolder, type MusicFileHandle, type MusicFolderHandle } from '../src/lib/music/remembered-folder';

const track = (name: string, title = 'Thunder Road', lastModified = 30) => {
  const text = (kind: string, value: string) => {
    const data = Buffer.concat([Buffer.of(0), Buffer.from(value, 'latin1')]);
    const header = Buffer.alloc(10);
    header.write(kind);
    header.writeUInt32BE(data.length, 4);
    return Buffer.concat([header, data]);
  };
  const tags = Buffer.concat([text('TIT2', title), text('TPE1', 'AC/DC; The Band / Solo'), text('TALB', 'Thunder Album')]);
  const header = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, tags.length >> 7, tags.length & 127]);
  const frame = Buffer.alloc(417);
  Buffer.of(0xff, 0xfb, 0x90, 0x64).copy(frame);
  return new File([header, tags, ...Array.from({ length: 8 }, () => frame)], name, { type: 'audio/mpeg', lastModified });
};

const fileHandle = (file: File): MusicFileHandle => ({ kind: 'file', name: file.name, getFile: async () => file });
const folder = (name: string, ...children: (MusicFileHandle | MusicFolderHandle)[]): MusicFolderHandle => ({
  kind: 'directory', name, async *values() { yield* children; },
  queryPermission: async () => 'granted', requestPermission: async () => 'granted',
});
const cover = (name: string) => new File([Uint8Array.of(0xff, 0xd8, 0xff, 0xd9)], name);
const lyrics = (name: string) => new File(['[ar:AC/DC]\n[00:02.30]Second\n[00:01.00]First'], name);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('remembered music folders', () => {
  it('reads embedded ID3 while preserving unsplit slash names', async () => {
    const metadata = await readLocalAudioMetadata(track('fallback.mp3'));
    expect(metadata).toMatchObject({ title: 'Thunder Road', artists: ['AC/DC', 'The Band', 'Solo'], album: 'Thunder Album' });
    expect(metadata.duration).toBeGreaterThan(0);
    expect(localArtistNames(['AC/DC', ' The Band ; ac/dc ; A/B ', 'One / Two'])).toEqual(['AC/DC', 'The Band', 'A/B', 'One', 'Two']);
    expect(await readLocalAudioMetadata(new File(['bad'], 'invalid.mp3'))).toEqual({ artists: [] });
  });

  it('associates only same-directory covers and matching LRC, regardless of iteration order', async () => {
    const chosen = fileHandle(cover('CoVeR.JPG'));
    const fallback = fileHandle(cover('folder.jpg'));
    const matching = fileHandle(lyrics('sOnG.LRC'));
    const result = await scanMusicFolder(folder('Music', folder('Disc B', fileHandle(track('song.mp3'))), folder('Disc A',
      fileHandle(track('Song.mp3')), fallback, fileHandle(lyrics('not-same.lrc')), chosen, matching,
    )));
    expect(result.entries.map(({ path, cover, lyrics }) => [path, cover?.name, lyrics?.name])).toEqual([
      ['Disc A/Song.mp3', 'CoVeR.JPG', 'sOnG.LRC'],
      ['Disc B/song.mp3', undefined, undefined],
    ]);
    const limited = await scanMusicFolder(folder('Music', fileHandle(track('song.mp3')), chosen), 1);
    expect(limited).toMatchObject({ truncated: true, entries: [{ path: 'song.mp3' }] });
  });

  it('reads matched LRC locally and rejects unsafe artwork types and oversized text', async () => {
    expect(await readLocalLyrics(fileHandle(lyrics('song.lrc')), 'folder:song.mp3')).toEqual({
      identity: 'folder:song.mp3', provider: 'local', timingReason: null, recording: { album: '' },
      synced: [{ at: 1, text: 'First' }, { at: 2.3, text: 'Second' }], plain: ['First', 'Second'],
    });
    expect(await readLocalLyrics(fileHandle(new File(['x'.repeat(65_537)], 'large.lrc')))).toBeNull();
    await expect(readLocalCover(new File(['<svg onload="bad()">'], 'cover.jpg'))).resolves.toBeUndefined();
    await expect(readLocalCover(cover('folder.jpg'))).resolves.toMatchObject({ type: 'image/jpeg' });
  });

  it('reuses unchanged metadata, reconciles changed and deleted tracks, and owns artwork URLs', async () => {
    const index = new MusicFolderIndex();
    const localCover = fileHandle(cover('folder.jpg'));
    const root = folder('Music', fileHandle(track('song.mp3')), fileHandle(track('next.mp3')), localCover);
    const signal = new AbortController().signal;
    const before = await index.read((await scanMusicFolder(root)).entries, signal);
    const art = before[0].metadata?.artworkURL;
    expect(art).toMatch(/^blob:/);
    expect(before[1].metadata?.artworkURL).toBe(art);
    const unchanged = await index.read((await scanMusicFolder(root)).entries, signal);
    expect(unchanged[0]).toBe(before[0]);
    const changed = await index.read((await scanMusicFolder(folder('Music', fileHandle(track('song.mp3', 'Updated title', 40)), localCover))).entries, signal);
    expect(changed.map(row => row.metadata?.title)).toEqual(['Updated title']);
    expect(changed[0].metadata?.artworkURL).toBe(art);
    expect(await (await fetch(art!)).blob()).toMatchObject({ type: 'image/jpeg' });
    const removed = await index.read([], signal);
    expect(removed).toEqual([]);
    await expect(fetch(art!)).rejects.toThrow();
    index.clear();
  });

  it('coalesces directory notices, quietly polls for older WebViews, and disconnects', async () => {
    vi.useFakeTimers();
    const win = Object.assign(new EventTarget(), { setTimeout, clearTimeout, setInterval, clearInterval });
    const doc = Object.assign(new EventTarget(), { hidden: false });
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', doc);
    const refresh = vi.fn();
    const stop = observeMusicFolder(folder('Music'), refresh);
    win.dispatchEvent(new Event('focus'));
    win.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(399);
    expect(refresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(refresh).toHaveBeenCalledTimes(2);
    doc.hidden = true;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(refresh).toHaveBeenCalledTimes(2);
    doc.hidden = false;
    stop();
    win.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('watches subdirectories when the WebView exposes a read-only filesystem observer', async () => {
    vi.useFakeTimers();
    const observe = vi.fn(async () => {});
    const disconnect = vi.fn();
    let notify: () => void = () => {};
    class FileSystemObserver {
      observe = observe;
      disconnect = disconnect;
      constructor(changed: () => void) { notify = changed; }
    }
    vi.stubGlobal('window', Object.assign(new EventTarget(), {
      setTimeout, clearTimeout, setInterval, clearInterval, FileSystemObserver,
    }));
    vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }));
    const root = folder('Music');
    const refresh = vi.fn();
    const stop = observeMusicFolder(root, refresh);
    expect(observe).toHaveBeenCalledWith(root, { recursive: true });
    notify();
    notify();
    await vi.advanceTimersByTimeAsync(400);
    expect(refresh).toHaveBeenCalledTimes(1);
    stop();
    notify();
    await vi.advanceTimersByTimeAsync(400);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});

describe('locating moved music folders', () => {
  it('preserves legacy playlist IDs only for witnessed paths and file stats and keeps missing identities', async () => {
    const { recoverMusicFolder, storedFolderInventory } = await import('../src/lib/music/folder-recovery');
    const original = await scanMusicFolder(folder('Old Music', folder('Disc A', fileHandle(track('match.mp3')), fileHandle(track('changed.mp3'))), fileHandle(track('missing.mp3'))));
    const old = await recoverMusicFolder(original.entries, undefined, 'legacy');
    const unchanged = new Map(old.entries.map(entry => [entry.path, entry.id]));
    const moved = await scanMusicFolder(folder('New drive', folder('Disc A', fileHandle(track('match.mp3')), fileHandle(track('changed.mp3', 'Thunder Road', 40))), folder('Different disc', fileHandle(track('missing.mp3')))));
    const preview = await recoverMusicFolder(moved.entries, storedFolderInventory(old.inventory), 'locate');
    expect(preview).toMatchObject({ matched: 1, missing: 2, unmatched: 2, matchedPaths: ['Disc A/match.mp3'] });
    expect(preview.entries.find(row => row.path === 'Disc A/match.mp3')?.id).toBe(unchanged.get('Disc A/match.mp3'));
    expect(preview.entries.find(row => row.path === 'Disc A/changed.mp3')?.id).not.toBe(unchanged.get('Disc A/changed.mp3'));
    expect(preview.entries.find(row => row.path === 'Different disc/missing.mp3')?.id).not.toBe(unchanged.get('missing.mp3'));
    expect(old.inventory.active).toEqual(original.entries.map(row => row.id)); // Preview/cancel does not mutate prior data.
    const restored = await recoverMusicFolder(original.entries, preview.inventory, 'locate');
    expect(restored.entries.map(row => row.id)).toEqual(original.entries.map(row => row.id));
    expect(storedFolderInventory(preview.inventory)).toEqual(preview.inventory);
  });

  it('does not silently reuse a changed same-path occurrence; playback also rejects a new stat', async () => {
    const { recoverMusicFolder, folderFileMatches } = await import('../src/lib/music/folder-recovery');
    const before = await scanMusicFolder(folder('Music',fileHandle(track('same.mp3'))));
    const first = await recoverMusicFolder(before.entries,undefined,'legacy');
    const changed = await scanMusicFolder(folder('Music',fileHandle(track('same.mp3','New recording',40))));
    const replacement = await recoverMusicFolder(changed.entries,first.inventory,'same');
    expect(replacement.entries[0].id).not.toBe(first.entries[0].id);
    expect(replacement).toMatchObject({matched:0,missing:1,unmatched:1});
    expect(folderFileMatches(first.entries[0],await changed.entries[0].file.getFile())).toBe(false);
    expect(folderFileMatches(replacement.entries[0],await changed.entries[0].file.getFile())).toBe(true);
    const restored = await recoverMusicFolder(before.entries,replacement.inventory,'locate');
    expect(restored.entries[0].id).toBe(first.entries[0].id);
    const same = await recoverMusicFolder(before.entries,replacement.inventory,'same');
    expect(same.entries[0].id).not.toBe(first.entries[0].id);
  });
  it('allocates fresh IDs when the original folder was never inventoried; validates persisted records', async () => {
    const { recoverMusicFolder, storedFolderInventory } = await import('../src/lib/music/folder-recovery');
    const selected = await scanMusicFolder(folder('New', fileHandle(track('sample.mp3'))));
    const preview = await recoverMusicFolder(selected.entries, undefined, 'locate');
    expect(preview.entries[0].id).not.toEqual('folder:sample.mp3');
    const repeat = await recoverMusicFolder(selected.entries, preview.inventory, 'same');
    expect(repeat.entries[0].id).toEqual(preview.entries[0].id);
    expect(storedFolderInventory({ active: ['folder:missing'], files: [] })).toBeUndefined();
  });
});
