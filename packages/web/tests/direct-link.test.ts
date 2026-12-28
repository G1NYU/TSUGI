import {describe,it,expect} from 'vitest';
import {looksLikeMediaAddress,parseDirectLink,parseLocalVideoPath,parseDirectTorrent} from '../src/lib/playback/direct-link';

describe('direct video link privacy',()=>{
  it('distinguishes pasted media addresses from ordinary titles',()=>{
    for(const text of ['https://video.example.test/sample.mp4?token=private','http://localhost:81/video','C:\\Movies\\sample.mp4','"C:\\Movies\\sample.mp4"','file:///C:/sample.mp4','magnet:?xt=abc','a'.repeat(40),'//server/file.mp4'])expect(looksLikeMediaAddress(text)).toBe(true);
    for(const text of ['Star Wars: A New Hope','Naruto: Shippuden','12 Angry Men'])expect(looksLikeMediaAddress(text)).toBe(false);
  });
  it('parses only valid explicit v1 torrent identifiers and safe tracker URLs',()=>{
    const hash='ab'.repeat(20);
    expect(parseDirectTorrent(hash)).toEqual({hash,trackers:[]});
    expect(parseDirectTorrent('A'.repeat(32))).toEqual({hash:'0'.repeat(40),trackers:[]});
    expect(parseDirectTorrent('magnet:?xt=urn:btih:'+hash+'&tr='+encodeURIComponent('udp://tracker.example.test:80/announce'))).toEqual({hash,trackers:['udp://tracker.example.test:80/announce']});
    expect(parseDirectTorrent('magnet:?xt=urn:btih:'+hash+'&tr='+encodeURIComponent('https://user:secret@example.test/announce'))).toBeNull();
    expect(parseDirectTorrent('magnet:?xt=urn:btih:'+hash+'&xt=urn:btih:'+'bb'.repeat(20))).toBeNull();
  });
  it('treats a local video path only as a chooser hint',()=>{
    expect(parseLocalVideoPath('"C:\\Media\\original.mp4"')).toBe('C:\\Media\\original.mp4');
    expect(parseLocalVideoPath('file:///C:/Media/original%20video.mkv')).toBe('C:/Media/original video.mkv');
    for(const text of ['file://nas/film.mp4','C:\\private.txt','C:\\file:stream.mp4','C:\\playlist.m3u','../local.mp4','https://example.test/clip.mp4'])expect(parseLocalVideoPath(text)).toBeNull();
  });
  it('retains the exact user address, exposes only the host as name and rejects unsafe protocols or embedded credentials',()=>{
    const url='https://video.example.test/Original%20scene.mp4?token=private';
    expect(parseDirectLink(url)).toEqual({url,name:'video.example.test'});
    for(const text of ['file:///C:/sample.mp4','magnet:?xt=abc','javascript:alert(1)','https://user:pass@example.test/video','https://example.test/a.nzb','https://example.test/getnzb','https://example.test/api?t=get','https://example.test/a\n.mp4'])expect(parseDirectLink(text)).toBeNull();
  });
});
