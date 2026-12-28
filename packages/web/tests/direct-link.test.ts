import {describe,it,expect} from 'vitest';
import {looksLikeMediaAddress,parseDirectLink} from '../src/lib/playback/direct-link';

describe('direct video link privacy',()=>{
  it('distinguishes pasted media addresses from ordinary titles',()=>{
    for(const text of ['https://video.example.test/sample.mp4?token=private','http://localhost:81/video','C:\\Movies\\sample.mp4','"C:\\Movies\\sample.mp4"','file:///C:/sample.mp4','magnet:?xt=abc','a'.repeat(40),'//server/file.mp4'])expect(looksLikeMediaAddress(text)).toBe(true);
    for(const text of ['Star Wars: A New Hope','Naruto: Shippuden','12 Angry Men'])expect(looksLikeMediaAddress(text)).toBe(false);
  });
  it('retains the exact user address, exposes only the host as name and rejects unsafe protocols or embedded credentials',()=>{
    const url='https://video.example.test/Original%20scene.mp4?token=private';
    expect(parseDirectLink(url)).toEqual({url,name:'video.example.test'});
    for(const text of ['file:///C:/sample.mp4','magnet:?xt=abc','javascript:alert(1)','https://user:pass@example.test/video','https://example.test/a.nzb','https://example.test/getnzb','https://example.test/api?t=get','https://example.test/a\n.mp4'])expect(parseDirectLink(text)).toBeNull();
  });
});
