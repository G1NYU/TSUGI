import { describe,expect,it } from 'vitest';
import { orderedActions,safeChoice,safeWorkspace,sanitizeMemory } from '../src/lib/workspace-navigation-state';
import { initialDesktopArea, isStartupArea } from '../src/lib/desktop-area';
describe('durable workspace navigation',()=>{
  it('only accepts fixed safe routes; startup falls back to Home before identity check',()=>{
    expect(isStartupArea('last')).toBe(true);
    expect(initialDesktopArea(true,true,true,'last')).toBe('welcome');
    expect(safeWorkspace({area:'read',pane:'books',item:'private'})).toEqual({area:'read',pane:'books'});
    expect(safeWorkspace({area:'watch',profile:7})).toBeUndefined();
    expect(safeWorkspace({area:'video',route:'/play/private'})).toEqual({area:'video'});
    expect(safeWorkspace({area:'read',pane:'stories'})).toEqual({area:'read'});
  });
  it('sanitizes only named local choices and bounded scroll offsets',()=>{
    expect(safeChoice('music-view','private-playlist-id')).toBeUndefined();
    expect(safeChoice('music-filter','https://private.example/path')).toBeUndefined();
    expect(safeChoice('manga-query','a'.repeat(32))).toBeUndefined();
    expect(safeChoice('manga-view','mal')).toBeUndefined();
    expect(safeChoice('manga-category',7)).toBe('7');
    expect(safeChoice('manga-category','7')).toBe('7');
    expect(safeChoice('manga-category','007')).toBeUndefined();
    expect(safeChoice('manga-category',0)).toBe('0');
    expect(safeChoice('manga-category',-1)).toBeUndefined();
    expect(safeChoice('manga-category',1.5)).toBeUndefined();
    expect(safeChoice('books-query','École des héros')).toBe('École des héros');
    const safe=sanitizeMemory({choices:{'books-sort':'title','provider-url':'http://secret','vault-kind':'music'},scroll:{books:300,vault:-1,manga:Infinity,secret:1},token:'secret'});
    expect(safe.choices).toEqual({'books-sort':'title'});
    expect(safe.scroll).toEqual({books:300});
    expect(JSON.stringify(safe)).not.toContain('secret');
  });
  it('orders pinned then recent then available actions, ignoring stale or transport commands',()=>{
    const memory=sanitizeMemory({pinned:['music','gone','music','music-toggle'],recent:['read','music','vault','home','settings','updates','up-next']});
    expect(memory.pinned).toEqual(['music']);
    expect(memory.recent).toHaveLength(5);
    expect(orderedActions([{id:'home'},{id:'video'},{id:'music'},{id:'vault'}],memory).map(a=>a.id)).toEqual(['music','vault','home','video']);
  });
});
