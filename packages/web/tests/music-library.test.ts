import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createMusicPlaylist, addToMusicPlaylist, importMusicPlaylist,
  exportMusicPlaylist, saveMusicLibrary, readMusicLibrary, savedTrack,
  findLocalPlaylistMatch, saveMusicCollection, saveMusicTracks, sameMusicCollection,
  importMusicPlaylists, importSpotifyPlaylists, spotifyTrackUrl, findImportedTrackMatch, isTransferredTrack,
} from '../src/lib/music/library';

import {
  scanMusicFolder, type MusicFolderHandle, type MusicFileHandle,
} from '../src/lib/music/remembered-folder';

const data = new Map<string,string>();
beforeEach(() => {
  data.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key:string) => data.get(key) ?? null,
    setItem: (key:string, value:string) => { data.set(key, value); },
    removeItem: (key:string) => { data.delete(key); },
  });
  vi.stubGlobal('crypto', { randomUUID: () => '11111111-2222-4333-8444-555555555555' });
});

afterEach(() => vi.unstubAllGlobals());

describe('independent Tsugi playlists', () => {
  it('creates, saves and reloads collections without stream credentials', () => {
    const list = createMusicPlaylist('Evening');
    const song = savedTrack({
      id:'a',title:'Track',artist:'Artist',streamURL:'https://private.example/token',
    });
    const updated = addToMusicPlaylist(list,song);
    saveMusicLibrary([updated]);
    expect(readMusicLibrary()[0].tracks).toHaveLength(1);
    expect([...data.values()].join('')).not.toContain('private.example');
    expect(addToMusicPlaylist(updated,song).tracks).toHaveLength(1);
  });
  it('retains artistless tracks with a provider identity, but rejects ambiguous imports', () => {
    const sourceId = 'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
    const song = savedTrack({ id: 'abcdefghijk', title: 'Track without artist', artist: '' }, sourceId);
    const list = addToMusicPlaylist(createMusicPlaylist('Saved'), song);
    expect(list.tracks).toHaveLength(1);
    expect(addToMusicPlaylist(list, song).tracks).toHaveLength(1);
    saveMusicLibrary([list]);
    expect(readMusicLibrary()[0].tracks[0]).toMatchObject({ id: song.id, artist: '', sourceId });
    expect(importMusicPlaylist('test.json', exportMusicPlaylist(list)).tracks).toHaveLength(1);
    expect(addToMusicPlaylist(list, { id: 'ambiguous', title: 'Ambiguous', artist: '' }).tracks).toHaveLength(1);
  });
  it('persists ordered provider collections independently from individual saves', () => {
    const sourceId = 'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
    const identity = { sourceId, id:'album-1', type:'album' as const };
    const tracks = [{id:'b',title:'Second',artist:'Artist',streamURL:'https://private.example/token'}, {id:'a',title:'First',artist:''}];
    const lists = saveMusicCollection([],identity,'Album',tracks)!;
    expect(lists[0].tracks.map(track=>track.id)).toEqual(['b','a']);
    expect(lists[0].tracks[0].album).toBe('Album');
    expect(saveMusicCollection(lists,identity,'Album',tracks)).toBe(lists);
    saveMusicLibrary(lists);
    const restored=readMusicLibrary();
    expect(sameMusicCollection(restored[0].collection,identity)).toBe(true);
    expect(JSON.stringify(restored)).not.toContain('private.example');
    const bulk=saveMusicTracks(restored,'saved','Saved tracks',tracks,sourceId)!;
    expect(bulk).toHaveLength(2);
    expect(saveMusicTracks(bulk,'saved','Saved tracks',tracks,sourceId)![1].tracks).toHaveLength(2);
    expect(saveMusicCollection([],identity,'Album',Array(1001).fill(tracks[0]))).toBeNull();
    expect(saveMusicTracks([],'saved','Saved tracks',Array.from({length:1001},(_,i)=>({...tracks[0],id:String(i)})),sourceId)).toBeNull();
  });
  it('reports a blocked storage write without pretending the library was saved', () => {
    vi.stubGlobal('localStorage', { setItem: () => { throw new Error('quota'); }, getItem: () => null });
    expect(saveMusicLibrary([createMusicPlaylist('Test')])).toBe(false);
  });
  it('exports and imports Tsugi playlists without stream URLs', () => {
    const list = addToMusicPlaylist(createMusicPlaylist('Test'),
      savedTrack({id:'s',title:'Song',artist:'Singer'}));
    const imported = importMusicPlaylist('test.json',exportMusicPlaylist(list));
    expect(imported.name).toBe('Test');
    expect(imported.tracks[0].title).toBe('Song');
    expect(imported.tracks[0]).not.toHaveProperty('streamURL');
  });
  it('imports M3U metadata without storing paths or URLs', () => {
    const list = importMusicPlaylist('tracks.m3u',
      '#EXTM3U\n#EXTINF:210,Artist - Song\nhttps://secret.example/stream?access=abc\n');
    expect(list.tracks[0].title).toBe('Song');
    expect(JSON.stringify(list)).not.toContain('secret.example');
  });
  it('does not convert a URL without EXTINF into stored metadata', () => {
    const list = importMusicPlaylist('remote.m3u',
      '#EXTM3U\nhttps://private.example/secret-token/song.mp3?code=abc\n');
    expect(list.tracks).toHaveLength(0);
    expect(JSON.stringify(list)).not.toContain('secret-token');
  });
  it('matches M3U metadata to an unambiguous opened local audio file', () => {
    const saved = importMusicPlaylist('mix.m3u',
      '#EXTM3U\n#EXTINF:250,Artist - Song\nSong.mp3\n').tracks[0];
    const file = { id:'local:1', title:'Artist - Song', artist:'Local file' };
    expect(findLocalPlaylistMatch(saved,[file])?.id).toBe('local:1');
    expect(findLocalPlaylistMatch(saved,[file,file])).toBeNull();
  });
  it('rejects invalid formats and overlarge imports', () => {
    expect(() => importMusicPlaylist('list.txt','invalid')).toThrow();
    expect(() => importMusicPlaylist('list.json','{}')).toThrow();
    expect(() => importMusicPlaylist('list.m3u','X'.repeat(1024*1024+1))).toThrow();
  });
});

describe('remembered music folders', () => {
  function file(name: string): MusicFileHandle {
    return { kind: 'file', name, getFile: vi.fn(async () => { throw new Error('scan must not read audio'); }) };
  }
  function directory(name: string, children: (MusicFileHandle | MusicFolderHandle)[]): MusicFolderHandle {
    return {
      kind: 'directory', name,
      async *values() { yield* children; },
      queryPermission: async () => 'granted',
      requestPermission: async () => 'granted',
    };
  }
  it('scans nested audio and ignores non-audio without opening file contents', async () => {
    const track = file('A.FLAC');
    const result = await scanMusicFolder(directory('Music', [file('ignore.txt'), directory('Album', [track]), file('B.mp3')]));
    expect(result.entries.map(entry => entry.path)).toEqual(['Album/A.FLAC', 'B.mp3']);
    expect(result.entries[0].id).toBe('folder:Album/A.FLAC');
    expect(track.getFile).not.toHaveBeenCalled();
    expect(result.truncated).toBe(false);
  });
  it('caps the number of indexed files', async () => {
    const result = await scanMusicFolder(directory('Music', [file('1.mp3'), file('2.mp3'), file('3.mp3')]), 2);
    expect(result.entries).toHaveLength(2);
    expect(result.truncated).toBe(true);
  });
});

describe('Spotify account-data playlist transfer',()=>{
  const song=(id:string,title:string,artist='Fixture artist')=>({track:{trackUri:'spotify:track:'+id,trackName:title,artistName:artist,albumName:'Fixture album',token:'ignore',streamURL:'https://private.example/token'}});
  const first=song('0123456789ABCDEFGHIJKL','First');
  const second=song('ABCDEFGHIJKL0123456789','Second');
  it('imports multiple playlists, preserving order and repeated entries, and reports unsupported items',()=>{
    const input={playlists:[{name:'One',items:[second,{episode:{name:'Podcast'}},first,second]},{name:'Two',items:[first]}],email:'not imported'};
    const result=importMusicPlaylists('Playlist1.json',JSON.stringify(input));
    expect(result.spotify).toBe(true);
    expect(result.skipped).toBe(1);
    expect(result.playlists.map(list=>list.name)).toEqual(['One','Two']);
    expect(result.playlists[0].tracks.map(track=>track.title)).toEqual(['Second','First','Second']);
    expect(result.playlists[0].tracks[0].sourceId).toBeUndefined();
    expect(spotifyTrackUrl(result.playlists[0].tracks[0])).toBe('https://open.spotify.com/track/ABCDEFGHIJKL0123456789');
    expect(saveMusicLibrary(result.playlists)).toBe(true);
    const persisted=JSON.stringify(readMusicLibrary());
    expect(persisted).not.toContain('private.example');
    expect(persisted).not.toContain('not imported');
  });
  it('rejects forged identities, unrelated data, and partial oversized playlists',()=>{
    expect(()=>importSpotifyPlaylists({playlists:[{name:'Unsafe',items:[{track:{...first.track,trackUri:'https://evil.example/track'}}]}]})).toThrow();
    expect(()=>importSpotifyPlaylists({tracks:[first]})).toThrow();
    expect(()=>importSpotifyPlaylists({playlists:[{name:'Huge',items:Array(1001).fill(first)}]})).toThrow();
  });
  it('matches exact Unicode title and artist or verified ISRC without forwarding Spotify IDs to playback',()=>{
    const saved={id:'spotify:track:0123456789ABCDEFGHIJKL',title:'\u591c\u66f2',artist:'\u5468\u6770\u502b',album:'Original'};
    const wrong={id:'wrong',title:'\u591c\u66f2 Remix',artist:'\u5468\u6770\u502b'};
    const match={id:'source-id',title:'\u591c\u66f2',artist:'\u5468\u6770\u502b',album:'Original'};
    expect(findImportedTrackMatch(saved,[wrong,match])).toBe(match);
    expect(findImportedTrackMatch(saved,[wrong])).toBeNull();
    expect(findImportedTrackMatch({...saved,isrc:'ABC123'},[{...wrong,isrc:'ABC123'}])?.id).toBe('wrong');
  });
});

describe('flat playlist migration',()=>{
  const uri='spotify:track:0123456789ABCDEFGHIJKL';
  const url='https://open.spotify.com/track/0123456789ABCDEFGHIJKL?si=discard';
  const row={'Track URI':uri,'Track Name':'Say "Hi", then leave','Artist Name(s)':'A, B','Album Name':'Album','Track Duration (ms)':'210000',ISRC:'USABC1234567','Track Preview URL':'https://private.example/token'};
  it('imports real export columns, quoted multiline CSV and BOM while preserving duplicates',()=>{
    const csv='\uFEFF"Track URI","Track Name","Artist Name(s)","Album Name","Track Duration (ms)","ISRC","Track Preview URL"\r\n'+
      `"${uri}","Say ""Hi"",\nthen leave","A, B","Album","210000","USABC1234567","https://private.example/token"\r\n`;
    const result=importMusicPlaylists('Mixtape.csv',csv+csv.slice(csv.indexOf('\r\n')+2));
    expect(result.playlists[0].name).toBe('Mixtape');
    expect(result.playlists[0].tracks.map(track=>track.title)).toEqual(['Say "Hi",\nthen leave','Say "Hi",\nthen leave']);
    expect(result.playlists[0].tracks[0]).toMatchObject({id:uri,artist:'A, B',album:'Album',duration:210,isrc:'USABC1234567'});
    expect(JSON.stringify(result)).not.toContain('private.example');
  });
  it('accepts flat JSON arrays and converter wrappers; canonicalizes Spotify links',()=>{
    for(const input of [[row],{tracks:[row]},{data:[{...row,'Track URI':url}]}]){
      const result=importMusicPlaylists('converted.json',JSON.stringify(input));
      expect(result.playlists[0].tracks[0].id).toBe(uri);
      expect(result.spotify).toBe(true);
      expect(JSON.stringify(result)).not.toContain('discard');
    }
  });
  it('normalizes escaped artist names in tab CSV and converted JSON for provider matching',()=>{
    const artist='A\\, B';
    const csv='Track URI\tTrack Name\tArtist Name(s)\n'+uri+'\tSong\t'+artist+'\n';
    for(const [filename,body] of [['mix.csv',csv],['converted.json',JSON.stringify([{'Track URI':uri,'Track Name':'Song','Artist Name(s)':artist}])]]){
      const result=importMusicPlaylists(filename,body);
      expect(result.skipped).toBe(0);
      const track=result.playlists[0].tracks[0];
      expect(track.artist).toBe('A, B');
      expect(track.id).toBe(uri);
      expect(findImportedTrackMatch(track,[{id:'provider-track',title:'Song',artist:'A, B'}])?.id).toBe('provider-track');
    }
  });
  it('preserves metadata-only tracks without assigning fake Spotify IDs',()=>{
    const result=importMusicPlaylists('list.csv','Title;Artist;Album\nSecond;Singer;Album\nFirst;Singer;Album\nSecond;Singer;Album');
    const list=result.playlists[0];
    expect(result.spotify).toBe(false);
    expect(result.transfer).toBe(true);
    expect(list.tracks.map(track=>track.title)).toEqual(['Second','First','Second']);
    expect(list.tracks.every(isTransferredTrack)).toBe(true);
    expect(list.tracks.every(track=>spotifyTrackUrl(track)===null&&!track.sourceId)).toBe(true);
    expect(saveMusicLibrary([list])).toBe(true);
    expect(readMusicLibrary()[0].tracks.every(isTransferredTrack)).toBe(true);
    expect(findImportedTrackMatch(list.tracks[0],[{id:'actual-provider-id',title:'Second',artist:'Singer'}])?.id).toBe('actual-provider-id');
  });
  it('skips unsupported rows, rejects malformed, unrelated or oversized inputs',()=>{
    const result=importMusicPlaylists('list.json',JSON.stringify([row,{...row,'Track URI':'spotify:episode:0123456789ABCDEFGHIJKL'},{...row,'Track URI':'https://evil.example/track/0123456789ABCDEFGHIJKL'},{...row,'Artist Name(s)':''}]));
    expect(result.skipped).toBe(3);
    expect(result.playlists[0].tracks).toHaveLength(1);
    expect(()=>importMusicPlaylists('bad.csv','Title,Artist\n"Unclosed,Artist')).toThrow();
    expect(()=>importMusicPlaylists('history.json',JSON.stringify([{trackName:'Song',artistName:'Artist',msPlayed:123}]))).toThrow();
    expect(()=>importMusicPlaylists('huge.json',JSON.stringify(Array(1001).fill(row)))).toThrow();
    expect(()=>importMusicPlaylists('unrelated.json',JSON.stringify([{name:'Unknown'}]))).toThrow();
    expect(()=>importMusicPlaylists('bad.json',JSON.stringify({format:'other',tracks:[row]}))).toThrow();
  });
});
