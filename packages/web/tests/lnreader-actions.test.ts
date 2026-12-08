import { describe, expect, it, vi } from 'vitest';
import { canFetchNovelURL, readSourceChapter, readSourceEdition, readSourceNovels } from '../src/app/read/lnreader-actions';
import { readNovelSourceLinks, writeNovelSourceLink } from '../src/app/read/lnreader-links';

vi.mock('../src/app/read/lnreader-native',()=>({novelNative:vi.fn()}));

const source={ sourceOrigin:'https://fiction.example.org',artworkOrigin:'https://cdn.example.org' };
describe('LNReader result and shelf boundaries',()=>{
  it('only admits the agreed origin and never treats content paths as executable markup',()=>{
    for(const url of ['https://elsewhere.example.org/1','//evil.example.org/1','https://fiction.example.org@evil.example.org/1',
      '/secret?token=hidden','javascript:alert(1)','https://fiction.example.org:8333/1','/chapter#unknown']) {
      expect(canFetchNovelURL(url,source.sourceOrigin)).toBeUndefined();
    }
    expect(canFetchNovelURL('/novel?id=2',source.sourceOrigin)).toBe('https://fiction.example.org/novel?id=2');
    expect(()=>readSourceChapter({html:'<script>...</script>'})).toThrow();
  });
  it('preserves same-title source editions and distinguishes a missing cover from a missing book',()=>{
    const rows=readSourceNovels([
      {name:'Pride and Prejudice',author:'Jane Austen',path:'/novel/1342',cover:'https://cdn.example.org/1342.jpg'},
      {name:'Pride and Prejudice',author:'Jane Austen',path:'/novel/42671',cover:'https://evil.example.org/tracker.gif'},
    ],source);
    expect(rows.map(row=>[row.path,Boolean(row.cover)])).toEqual([['/novel/1342',true],['/novel/42671',false]]);
    expect(readSourceEdition({chapters:[{name:'Chapter 2',path:'/42671/2'}]},rows[1],source).chapters[0].path).toBe('/42671/2');
    expect(()=>readSourceNovels([{name:'Unknown',path:'https://evil.example.org/novel'}],source)).toThrow();
    expect(readSourceNovels([],source)).toEqual([]);
  });
  it('persists chapter and paragraph by shelf id without touching normal ebook data',()=>{
    const map=new Map<string,string>([['tsugi-light-novels-v1','existing novel record'],['existing-ebook','saved epub position']]);
    const storage={getItem:(key:string)=>map.get(key)??null,setItem:(key:string,value:string)=>{map.set(key,value);}};
    const id='9'.repeat(32);
    writeNovelSourceLink(id,{sourceKey:'example/repository:fiction',novel:{name:'Pride and Prejudice',path:'/novel/42671'},chapter:'/42671/2',chapterName:'Chapter 2',paragraph:29},storage);
    expect(readNovelSourceLinks(storage).get(id)?.paragraph).toBe(29);
    expect(map.get('tsugi-light-novels-v1')).toBe('existing novel record');
    expect(map.get('existing-ebook')).toBe('saved epub position');
  });
});
