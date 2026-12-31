import { afterEach,describe,it,expect,vi } from 'vitest';
vi.mock('@lingui/core/macro',()=>({t:(value:TemplateStringsArray|{message:string})=>'message' in value?value.message:value.join('')}));
vi.mock('../src/lib/hosts/shell/bridge',()=>({appBridge:()=>null,ask:()=>Promise.reject(new Error('No native fixture'))}));
import { applyWebCapture,readWebSources,writeWebSources,importWebDirectory,parseWebCapture,readWebDirectory,websiteUrl,websiteCoverUrl,parseCapturedPageSummary,capturedPageStart,type WebSource } from '../src/lib/hosts/shell/web-sources';

const home='https://example.org/';
const source:WebSource={id:'a'.repeat(32),name:'Example',home,lastCapture:0,cards:[]};
describe('Website directory',()=>{
  it('returns only same-origin chapter metadata and rejects page-image mode',()=>{
    const result={url:home+'title/1',truncated:true,items:[{title:'Chapter 1',url:home+'chapter/1',cover:'https://img.example.org/1.jpg',progress:'Chapter 1'},{title:'Foreign',url:'https://elsewhere.test/2'}]};
    expect(parseWebCapture(result,home,'chapters')).toEqual({url:result.url,truncated:true,items:[{title:'Chapter 1',url:home+'chapter/1'}]});
    expect(()=>parseWebCapture(result,home,'pages' as 'chapters')).toThrow();
    expect(()=>parseWebCapture({...result,url:'https://elsewhere.test/title/1'},home,'chapters')).toThrow();
  });
  it('keeps the local resume page through capture and reload without changing site progress',()=>{
    const storage=new Map<string,string>();
    vi.stubGlobal('localStorage',{setItem:storage.set.bind(storage),getItem:storage.get.bind(storage)});
    const capture={url:home+'library',truncated:false,items:[{title:'One',url:home+'one',progress:'Ch. 9'}]};
    const selected=new Set([home+'one']);
    const saved=applyWebCapture(source,capture,selected);
    const resume={chapter:home+'chapter/2',index:3,finished:false};
    saved.cards[0].resume=resume;
    writeWebSources('read',[applyWebCapture(saved,capture,selected)]);
    expect(readWebSources('read')[0].cards[0]).toMatchObject({resume,progress:'Ch. 9'});
  });
  afterEach(()=>vi.unstubAllGlobals());
  it('imports current, legacy and simple lists without running extensions or mixing shelves',async()=>{
    const storage=new Map<string,string>();
    vi.stubGlobal('localStorage',{setItem:storage.set.bind(storage),getItem:storage.get.bind(storage)});
    const file=(data:unknown)=>new File([JSON.stringify(data)],'index.json');
    const sources=[
      {name:'Example',homeUrl:'https://EXAMPLE.org',language:'en',id:'9999999999999999999'},
      {name:'Example',homeUrl:home,language:'fr'},
      {homeUrl:'https://127.0.0.1'},{homeUrl:'javascript:alert(1)'},{homeUrl:home+'?token=private'},
    ];
    await importWebDirectory('read',file({extensionList:{extensions:[{sources,apk:'ignored.apk'}]}}));
    expect(readWebDirectory('read')).toEqual([{name:'Example',url:home,languages:['en','fr']}]);
    expect(readWebDirectory('anime-1')).toEqual([]);
    expect(storage.size).toBe(1);
    await importWebDirectory('anime-1',file([{name:'Legacy',sources:[{baseUrl:home,lang:'en'}]},{name:'Simple',url:home+'new'}]));
    expect(readWebDirectory('anime-1')).toEqual([{name:'Legacy',url:home,languages:['en']},{name:'Simple',url:home+'new',languages:[]}]);
    for(const bad of [new File(['{'],'index.json'),file([]),file([{url:'http://example.org'}]),new File([new Uint8Array(8*1024*1024+1)],'large.json')]){
      await expect(importWebDirectory('read',bad)).rejects.toThrow();
    }
    expect(readWebDirectory('read')).toEqual([{name:'Example',url:home,languages:['en','fr']}]);
  });
});
describe('Website shelf boundaries',()=>{
  it('rejects credentials, local destinations and cross-origin card URLs',()=>{
    for(const url of ['http://example.org','https://127.0.0.1','https://[::1]','https://foo.localhost','https://a.local','https://x:y@example.org','https://example.org/a?token=x','https://example.org/#code=x'])expect(websiteUrl(url)).toBeUndefined();
    expect(websiteUrl('https://cdn.example.org/item',home)).toBeUndefined();
    expect(websiteUrl('https://example.org/title/1',home)).toBe('https://example.org/title/1');
    expect(websiteCoverUrl('https://images.example.org/art.webp',home)).toBe('https://images.example.org/art.webp');
    expect(websiteCoverUrl('https://example.org.other.test/art.webp',home)).toBeUndefined();
    expect(websiteCoverUrl('https://images.example.org/art.webp?token=x',home)).toBeUndefined();
    expect(websiteCoverUrl('https://images.example.org/art.webp','https://reader.example.org/')).toBeUndefined();
    const mangago='https://www.mangago.me/';
    expect(websiteCoverUrl('https://i2.mangapicgallery.com/cover.jpg',mangago)).toBe('https://i2.mangapicgallery.com/cover.jpg');
    expect(websiteCoverUrl('https://pic1.mangapicgallery.com/cover.jpg',mangago)).toBe('https://pic1.mangapicgallery.com/cover.jpg');
    expect(websiteCoverUrl('https://i2.mangapicgallery.com.attacker.test/cover.jpg',mangago)).toBeUndefined();
    expect(websiteCoverUrl('https://i2.mangapicgallery.com/cover.jpg?token=x',mangago)).toBeUndefined();
    expect(websiteCoverUrl('https://i2.mangapicgallery.com/cover.jpg',home)).toBeUndefined();
  });
  it('merges exact reviewed URLs, preserves absent items, and derives updates only after initial capture',()=>{
    const first=parseWebCapture({url:home+'library',truncated:true,items:[{title:'One',url:home+'one',progress:'Chapter 2 / 8'},{title:'Two',url:home+'two'},{title:'Invalid',url:'https://other.example.org/title'}]},home);
    const saved=applyWebCapture(source,first,new Set(first.items.map(i=>i.url)),1);
    expect(saved.cards.length).toBe(2);expect(saved.cards.every(c=>c.changedAt===0)).toBe(true);
    const next=parseWebCapture({url:home+'library',truncated:false,items:[{title:'One',url:home+'one',progress:'Chapter 3 / 8'}]},home);
    const changed=applyWebCapture(saved,next,new Set([home+'one']),2);
    expect(changed.cards.length).toBe(2);expect(changed.cards[0].changedAt).toBe(2);expect(changed.cards[1].changedAt).toBe(0);
    expect(()=>parseWebCapture({url:'https://other.example.org/library',truncated:false,items:[]},home)).toThrow();
  });
});

describe('Captured page identity',()=>{
  it('accepts only opaque bounded partial summaries and exact manifest resume',()=>{
    const summary=parseCapturedPageSummary({session:'a'.repeat(32),manifestDigest:'b'.repeat(64),count:3,capturedOnly:true});
    const card={title:'One',url:home+'title/1',addedAt:0,openedAt:0,changedAt:0,capturedResume:{chapter:home+'chapter/1',digest:summary.manifestDigest,index:2}};
    expect(capturedPageStart(card,home+'chapter/1',summary)).toEqual(2);
    expect(capturedPageStart(card,home+'chapter/2',summary)).toEqual(0);
    expect(capturedPageStart(card,home+'chapter/1',{...summary,manifestDigest:'c'.repeat(64)})).toEqual(0);
    expect(capturedPageStart(card,home+'chapter/1',{...summary,count:1})).toEqual(0);
    for(const bad of [{...summary,count:513},{...summary,count:0},{...summary,capturedOnly:false},{...summary,session:'https://example.org/page.png'},{...summary,manifestDigest:'x'}])expect(()=>parseCapturedPageSummary(bad)).toThrow();
  });
});
