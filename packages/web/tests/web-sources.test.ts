import { describe,it,expect,vi } from 'vitest';
vi.mock('@lingui/core/macro',()=>({t:(strings:TemplateStringsArray)=>strings.join('')}));
vi.mock('../src/lib/hosts/shell/bridge',()=>({appBridge:()=>null,ask:()=>Promise.reject(new Error('No native fixture'))}));
import { applyWebCapture,parseWebCapture,websiteUrl,websiteCoverUrl,type WebSource } from '../src/lib/hosts/shell/web-sources';

const home='https://example.org/';
const source:WebSource={id:'a'.repeat(32),name:'Example',home,lastCapture:0,cards:[]};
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
