import {describe,it,expect,vi} from 'vitest';
vi.mock('@lingui/core/macro',()=>({t:(v:TemplateStringsArray)=>v.join('')}));
vi.mock('@/lib/hosts/shell/bridge',()=>({appBridge:()=>null,ask:()=>Promise.reject()}));
vi.mock('@/lib/settings',()=>({settings:{},useSetting:()=>[]}));
vi.mock('@/lib/live-value',async()=>await import('../src/lib/live-value'));
import {engineReference,firstReady,usesStreamEngine} from '../src/lib/playback/engine-stream';

describe('exact engine source and bounded preflight',()=>{
  it('requires an exact supplied filename and will not select an arbitrary release',()=>{
    const source={Id:'x',aiostreams:{torrent:{infoHash:'a'.repeat(40),fileIdx:2}}} as Parameters<typeof engineReference>[0];
    expect(usesStreamEngine(source)).toBe(true);expect(engineReference(source)).toBeNull();
    source.aiostreams!.filename='original.mp4';expect(engineReference(source)).toEqual({torrent:{infoHash:'a'.repeat(40),fileIdx:2,filename:'original.mp4'}});
  });
  it('gives an earlier version its grace, but chooses a valid later version if it fails', async()=>{
    let early:(ok:boolean)=>void=()=>{};const answer=firstReady(['a','b'],id=>id==='a'?new Promise(resolve=>{early=resolve;}):Promise.resolve(true),1000);
    await Promise.resolve();early(true);expect(await answer).toBe('a');
    expect(await firstReady(['a','b'],id=>Promise.resolve(id==='b'),10)).toBe('b');
    expect(await firstReady(['a','b'],()=>Promise.resolve(false),10)).toBeUndefined();
  });
  it('does not wait indefinitely for an earlier link if a later link is ready',async()=>{
    expect(await firstReady(['a','b'],id=>id==='a'?new Promise(()=>{}):Promise.resolve(true),10)).toBe('b');
  });
});
