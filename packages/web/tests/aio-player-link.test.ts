import { afterEach,describe,expect,it,vi } from 'vitest';
vi.mock('@lingui/core/macro',()=>({t:(strings:TemplateStringsArray)=>strings.join('')}));
vi.mock('@/lib/hosts',()=>({currentHost:()=>({name:'desktop'})}));
vi.mock('@/lib/settings',()=>({settings:{}}));
vi.mock('@/lib/storage',()=>({storage:{get:()=>undefined}}));
vi.mock('@/lib/hosts/shell/bridge',()=>({appBridge:()=>null}));
import {playerLink} from '../src/lib/playback/player-choice';
afterEach(()=>vi.unstubAllGlobals());
describe('external player link',()=>{
  it('starts the query at the first remaining parameter after dropping absent metadata',()=>{
    vi.stubGlobal('location',{href:'https://example.test/'});
    const uri=playerLink('exampleplayer://open?title={title}&mode=video&url={encodedUrl}&filename={filename}&start={position}','https://media.example.test/original.mp4',{startMs:1500});
    const parsed=new URL(uri);
    expect(parsed.searchParams.get('mode')).toBe('video');
    expect(parsed.searchParams.get('url')).toBe('https://media.example.test/original.mp4');
    expect(parsed.searchParams.get('start')).toBe('1');
    expect(parsed.searchParams.has('title')).toBe(false);
    expect(parsed.searchParams.has('filename')).toBe(false);
  });
  it('encodes given metadata and repeats subtitle parameters',()=>{
    vi.stubGlobal('location',{href:'https://example.test/'});
    const uri=playerLink('exampleplayer://open?title={title}&sub={subtitles}&url={encodedUrl}','https://media.example.test/original.mp4',{title:'Original & synthetic',subtitles:['https://example.test/a.srt','https://example.test/b.srt']});
    const parsed=new URL(uri);
    expect(parsed.searchParams.get('title')).toBe('Original & synthetic');
    expect(parsed.searchParams.getAll('sub')).toEqual(['https://example.test/a.srt','https://example.test/b.srt']);
  });
});
