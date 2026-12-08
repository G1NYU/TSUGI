import { canFetchNovelURL, readSourceChapter, type InstalledNovelSource, type SourceChapter, type SourceNovel } from './lnreader-actions';

type IdentitySource = Pick<InstalledNovelSource, 'sourceKey' | 'sourceOrigin' | 'digest' | 'name'>;
export type NovelDownload = {
  id: string;
  sourceKey: string;
  digest: string;
  sourceName: string;
  novel: SourceNovel;
  chapter: SourceChapter;
  bytes: number;
  savedAt: number;
};
const MAX_DOWNLOADS = 192;
const MAX_CHAPTER_BYTES = 512 * 1024;
const MAX_BOOKMARKS = 2000;
const BOOKMARKS = 'tsugi-lnreader-chapter-bookmarks-v1';
const dbName = 'tsugi-lnreader-offline-v1';
const cards = 'chapters';
const bodies = 'text';

function fail(): never { throw new Error('novel-chapter-storage'); }
export function novelChapterKey(source:IdentitySource, novel:Pick<SourceNovel,'path'>, chapter:Pick<SourceChapter,'path'>) {
  const titleURL = canFetchNovelURL(novel.path, source.sourceOrigin);
  const chapterURL = canFetchNovelURL(chapter.path, source.sourceOrigin);
  if (!titleURL || !chapterURL) return fail();
  return JSON.stringify([source.sourceKey, source.digest, titleURL, chapterURL]);
}
export function novelBookmarkKey(source:IdentitySource, novel:Pick<SourceNovel,'path'>, chapter:Pick<SourceChapter,'path'>) {
  const titleURL = canFetchNovelURL(novel.path, source.sourceOrigin);
  const chapterURL = canFetchNovelURL(chapter.path, source.sourceOrigin);
  if (!titleURL || !chapterURL) return fail();
  return JSON.stringify([source.sourceKey, titleURL, chapterURL]);
}
export function readNovelChapterBookmarks(storage:Pick<Storage,'getItem'>=localStorage): string[] {
  const value = storage.getItem(BOOKMARKS);
  if (!value) return [];
  if (value.length > 10 * 1024 * 1024) return fail();
  const raw:unknown = JSON.parse(value);
  if (!Array.isArray(raw) || raw.length > MAX_BOOKMARKS || raw.some(id => typeof id !== 'string' || id.length > 5100)) return fail();
  return [...new Set(raw)];
}
export function toggleNovelChapterBookmark(id:string, storage:Pick<Storage,'getItem'|'setItem'>=localStorage) {
  const previous = readNovelChapterBookmarks(storage);
  if (!previous.includes(id) && previous.length >= MAX_BOOKMARKS) return fail();
  const value = previous.includes(id) ? previous.filter(key => key !== id) : [...previous,id];
  storage.setItem(BOOKMARKS,JSON.stringify(value));
  return value;
}
function checkedBlocks(value:unknown) {
  const blocks = readSourceChapter(value);
  if (blocks.reduce((sum, block)=>sum+block.length,0)>MAX_CHAPTER_BYTES) return fail();
  const bytes = new TextEncoder().encode(JSON.stringify(blocks)).length;
  if (bytes > MAX_CHAPTER_BYTES) return fail();
  return {blocks, bytes};
}
function openStorage() {
  return new Promise<IDBDatabase>((resolve,reject) => {
    const req = indexedDB.open(dbName,1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(cards,{keyPath:'id'});
      req.result.createObjectStore(bodies);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = req.onblocked = () => reject(new Error('novel-chapter-storage'));
  });
}
async function readValue<T>(table:string,operation:(store:IDBObjectStore)=>IDBRequest<T>):Promise<T> {
  const db = await openStorage();
  try {
    return await new Promise((resolve,reject) => {
      const tx = db.transaction(table,'readonly');
      const req = operation(tx.objectStore(table));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(new Error('novel-chapter-storage'));
    });
  } finally { db.close(); }
}
export async function listNovelDownloads() {
  const rows = await readValue<NovelDownload[]>(cards,store=>store.getAll(undefined,MAX_DOWNLOADS));
  return rows.sort((a,b)=>b.savedAt-a.savedAt);
}
export async function savedNovelChapter(id:string) {
  const text:unknown = await readValue(bodies,store=>store.get(id));
  return text === undefined ? undefined : checkedBlocks(text).blocks;
}
export async function storeNovelDownload(source:IdentitySource, novel:SourceNovel, chapter:SourceChapter, value:unknown, signal:AbortSignal) {
  // Explicit user action only; do not cache locked chapters, source HTML, or
  // scripts. The source revision and exact canonical URLs own the saved text.
  if (/^🔒\s*/u.test(chapter.name)) return fail();
  const id = novelChapterKey(source,novel,chapter);
  const {blocks,bytes} = checkedBlocks(value);
  const row:NovelDownload = {id,sourceKey:source.sourceKey,digest:source.digest,sourceName:source.name,
    novel:{path:novel.path,name:novel.name},chapter:{path:chapter.path,name:chapter.name},bytes,savedAt:Date.now()};
  const db = await openStorage();
  try {
    signal.throwIfAborted();
    await new Promise<void>((resolve,reject) => {
      const tx = db.transaction([cards,bodies],'readwrite');
      const table = tx.objectStore(cards);
      const old = table.getKey(id);
      const size = table.count();
      size.onsuccess = () => {
        if (signal.aborted || (old.result === undefined && size.result >= MAX_DOWNLOADS)) { tx.abort(); return; }
        table.put(row); tx.objectStore(bodies).put(blocks,id);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(new Error('novel-chapter-storage'));
    });
    return row;
  } finally { db.close(); }
}
export async function removeNovelDownload(id:string) {
  const db = await openStorage();
  try {
    await new Promise<void>((resolve,reject) => {
      const tx = db.transaction([cards,bodies],'readwrite');
      tx.objectStore(cards).delete(id);tx.objectStore(bodies).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(new Error('novel-chapter-storage'));
    });
  } finally { db.close(); }
}
