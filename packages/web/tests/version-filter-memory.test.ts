import { describe, expect, it } from 'vitest';
import { playbackFilterMatcher, VersionFilterMemory } from '../src/lib/version-filter-memory';

const blank={filter:'',quickName:null,resolution:null};
const selected={filter:'Remux',quickName:'Preferred transport',resolution:'4k'} as const;

describe('session-only version filter recovery',()=>{
  it('restores exactly the same item and purpose across picker remounts',()=>{
    const memory=new VersionFilterMemory();
    expect(memory.restore('episode-one','playback')).toEqual(blank);
    memory.remember('episode-one','playback',selected);
    expect(memory.restore('episode-one','playback')).toEqual(selected);
    expect(memory.restore('episode-two','playback')).toEqual(blank);
    expect(memory.restore('episode-one','download')).toEqual(blank);
    // Session recreation on server/profile change cannot see any old state.
    const switched=new VersionFilterMemory();
    expect(switched.epoch).not.toBe(memory.epoch);
    expect(switched.restore('episode-one','playback')).toEqual(blank);
  });
  it('recovery cannot widen the typed, quick or resolution filter',()=>{
    const matches=playbackFilterMatcher(selected,[{name:'Preferred transport',query:'English'}]);
    const version=(name:string,resolution:string)=>({Name:name,aiostreams:{name,resolution} as never});
    expect(matches(version('4K Remux English','2160p'))).toBe(true);
    expect(matches(version('1080p Remux English','1080p'))).toBe(false);
    expect(matches(version('4K Remux French','2160p'))).toBe(false);
    expect(matches(version('4K Encode English','2160p'))).toBe(false);
    expect(playbackFilterMatcher(selected,[])(version('4K Remux English','2160p'))).toBe(false);
  });
  it('keeps one bounded, copied snapshot and accepts an empty selection',()=>{
    const memory=new VersionFilterMemory();
    memory.remember('first','playback',selected);
    memory.restore('first','playback').filter='changed locally';
    expect(memory.restore('first','playback')).toEqual(selected);
    memory.remember('second','download',selected);
    expect(memory.restore('first','playback')).toEqual(blank);
    expect(memory.restore('second','download')).toEqual(selected);
    memory.remember('second','download',blank);
    expect(memory.restore('second','download')).toEqual(blank);
    memory.remember('second','download',{...selected,filter:'x'.repeat(2049)});
    expect(memory.restore('second','download')).toEqual(blank);
  });
});
