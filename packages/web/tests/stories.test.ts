import { describe, expect, it } from 'vitest';
import { parseStoryCatalogue, storySearchQuery, storyVideoId, parseStoryHistory, readStoriesEnabled, writeStoriesEnabled, saveStoryCheckpoint, StoryCatalogue, STORIES_ENABLED_KEY, STORIES_HISTORY_KEY, STORIES_LIBRARY_KEY, parseStoryLibrary, setStorySaved } from '../src/app/read/story-state';

const row = { id: 'abcdefghijk', title: 'A story', creator: 'Creator', duration: 7200 };
function store() {
  const data = new Map<string,string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
}
describe('opt-in long-form stories state', () => {
  it('requires exact opt-in and projects only bounded public metadata', () => {
    const storage = store();
    expect(readStoriesEnabled(storage)).toBe(false);
    storage.setItem(STORIES_ENABLED_KEY, '{"enabled":true}');
    expect(readStoriesEnabled(storage)).toBe(false);
    writeStoriesEnabled(storage, true);
    expect(readStoriesEnabled(storage)).toBe(true);
    expect(parseStoryCatalogue([{ ...row, url: 'ignored' }])).toEqual([row]);
    for (const duration of [3599, 36001, NaN, 3600.5]) expect(() => parseStoryCatalogue([{...row, duration}])).toThrow();
    expect(() => parseStoryCatalogue([row,row])).toThrow();
    expect(() => parseStoryCatalogue(Array(101).fill(row))).toThrow();
    expect(() => parseStoryCatalogue([{...row,id:'https://example.org'}])).toThrow();
  });
  it('never fetches while disabled and ignores replaced or cancelled results', async () => {
    const calls: { signal: AbortSignal; resolve: (value: unknown) => void }[] = [];
    const catalogue = new StoryCatalogue((_category, signal) => new Promise(resolve => calls.push({signal,resolve})));
    expect(await catalogue.refresh('reincarnation')).toBe(false);
    expect(calls).toHaveLength(0);
    catalogue.setEnabled(true);
    expect(calls).toHaveLength(0);
    const first = catalogue.refresh('reincarnation');
    const second = catalogue.refresh('stone-age');
    expect(calls[0].signal.aborted).toBe(true);
    calls[0].resolve([row]);
    expect(await first).toBe(false);
    calls[1].resolve([row]);
    expect(await second).toBe(true);
    expect(catalogue.getSnapshot().rows).toEqual([row]);
    const third = catalogue.refresh('stone-age');
    catalogue.setEnabled(false);
    expect(calls[2].signal.aborted).toBe(true);
    calls[2].resolve([row]);
    expect(await third).toBe(false);
    expect(catalogue.getSnapshot().rows).toEqual([]);
  });
  it('submits exact title requests and imports only the expected video, cancelling stale results', async () => {
    const calls: { target: string; signal: AbortSignal; resolve(value: unknown): void }[] = [];
    const catalogue = new StoryCatalogue((target,signal)=>new Promise(resolve=>calls.push({target,signal,resolve})));
    expect(await catalogue.search('Emperor Chapter 37')).toBe(false);
    expect(await catalogue.importVideo(row.id)).toBe(false);
    expect(calls).toHaveLength(0);
    catalogue.setEnabled(true);
    const first = catalogue.search('  Emperor Chapter 37  ');
    expect(calls[0].target).toBe('search:Emperor Chapter 37');
    const imported = catalogue.importVideo(row.id);
    expect(calls[0].signal.aborted).toBe(true);
    expect(calls[1].target).toBe('import:'+row.id);
    calls[0].resolve([row]);expect(await first).toBe(false);
    calls[1].resolve([{...row,id:'abcdefghijl'}]);expect(await imported).toBe(false);
    expect(catalogue.getSnapshot().status).toBe('error');
    const retry = catalogue.importVideo(row.id);calls[2].resolve([row]);
    expect(await retry).toBe(true);expect(catalogue.getSnapshot().rows).toEqual([row]);
    const stale = catalogue.importVideo(row.id);catalogue.setEnabled(false);
    calls[3].resolve([row]);expect(await stale).toBe(false);expect(catalogue.getSnapshot().rows).toEqual([]);
  });
  it('normalizes a single YouTube URL without retaining arbitrary addresses or query parameters', () => {
    for(const url of [
      'https://www.youtube.com/watch?v=abcdefghijk&t=42&list=playlist',
      'https://youtu.be/abcdefghijk?si=tracking',
      'https://m.youtube.com/watch?v=abcdefghijk',
      'https://www.youtube.com/live/abcdefghijk',
    ]) expect(storyVideoId(url)).toBe(row.id);
    for(const url of ['http://youtu.be/abcdefghijk','https://youtube.com.evil.test/watch?v=abcdefghijk',
      'https://www.youtube.com@evil.test/watch?v=abcdefghijk','https://www.youtube.com:444/watch?v=abcdefghijk',
      'https://youtube.com/watch?v=abcdefghijk&v=abcdefghijl','https://www.youtube.com/playlist?list=abcdefghijk',
      'https://youtu.be/abcdefghijk/extra','file:///abcdefghijk','abcdefghijk']) expect(storyVideoId(url)).toBeNull();
    expect(storySearchQuery('  Chapter 37  ')).toBe('Chapter 37');
    for(const value of ['', '   ', 'x'.repeat(241), 'bad\nquery']) expect(storySearchQuery(value)).toBeNull();
  });
  it('preserves history when disabled and accepts only the current measured identity', () => {
    const storage = store();
    writeStoriesEnabled(storage, true);
    const measured = { id: row.id, positionMs: 2000, durationMs: 7200000, updatedAt: 10 };
    expect(saveStoryCheckpoint(storage,row,measured)[0].positionMs).toBe(2000);
    expect(saveStoryCheckpoint(storage,row,{...measured,positionMs:999,updatedAt:9})[0].positionMs).toBe(2000);
    expect(saveStoryCheckpoint(storage,row,{...measured,positionMs:1000,updatedAt:11})[0].positionMs).toBe(1000);
    expect(saveStoryCheckpoint(storage,row,{...measured,id:'abcdefghijl',updatedAt:12})[0].positionMs).toBe(1000);
    writeStoriesEnabled(storage,false);
    expect(saveStoryCheckpoint(storage,row,{...measured,updatedAt:12})[0].positionMs).toBe(1000);
    expect(parseStoryHistory(storage.getItem(STORIES_HISTORY_KEY))).toHaveLength(1);
  });
});

describe('explicit story library', () => {
  it('stores exact public metadata separately from playback history and survives opt-out', () => {
    const storage = store();
    expect(setStorySaved(storage,row,true)).toEqual([]);
    expect(storage.getItem(STORIES_LIBRARY_KEY)).toBeNull();
    writeStoriesEnabled(storage,true);
    const item = {...row, privateUrl:'not saved'};
    expect(setStorySaved(storage,item,true)).toEqual([row]);
    expect(setStorySaved(storage,row,true)).toEqual([row]);
    expect(storage.getItem(STORIES_HISTORY_KEY)).toBeNull();
    const other = {...row,id:'abcdefghijl',duration:36000};
    expect(setStorySaved(storage,other,true)).toEqual([other,row]);
    expect(setStorySaved(storage,row,false)).toEqual([other]);
    const before = storage.getItem(STORIES_LIBRARY_KEY);
    writeStoriesEnabled(storage,false);
    expect(setStorySaved(storage,other,false)).toEqual([other]);
    expect(storage.getItem(STORIES_LIBRARY_KEY)).toBe(before);
    writeStoriesEnabled(storage,true);
    expect(parseStoryLibrary(storage.getItem(STORIES_LIBRARY_KEY))).toEqual([other]);
  });
  it('rejects malformed, duplicated, oversized and out-of-range data without replacing existing rows', () => {
    const storage = store();
    writeStoriesEnabled(storage,true);
    const old = JSON.stringify({version:1,rows:[row]});
    storage.setItem(STORIES_LIBRARY_KEY,old);
    for(const duration of [3599,36001,NaN]) {
      expect(()=>setStorySaved(storage,{...row,duration},true)).toThrow();
      expect(storage.getItem(STORIES_LIBRARY_KEY)).toBe(old);
    }
    for(const invalid of ['invalid',JSON.stringify({version:1,rows:[row,row]}),JSON.stringify({version:1,rows:[{...row,duration:3599}]}),'x'.repeat(512*1024+1)]) {
      storage.setItem(STORIES_LIBRARY_KEY,invalid);
      expect(()=>setStorySaved(storage,row,true)).toThrow();
      expect(storage.getItem(STORIES_LIBRARY_KEY)).toBe(invalid);
    }
    const many = Array.from({length:256},(_,i)=>({...row,id:'v'+String(i).padStart(10,'0')}));
    const full = JSON.stringify({version:1,rows:many});
    storage.setItem(STORIES_LIBRARY_KEY,full);
    expect(()=>setStorySaved(storage,row,true)).toThrow();
    expect(storage.getItem(STORIES_LIBRARY_KEY)).toBe(full);
    expect(setStorySaved(storage,many[0],false)).toHaveLength(255);
  });
});
