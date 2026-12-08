import { describe, expect, it, vi } from 'vitest';
import { parseYouTubeAmvs, searchYouTubeAmvs, validYouTubeAmvKey, youtubeAmvEmbedUrl } from '../src/lib/amv-youtube-catalogue';

const key = 'AIza' + 'a'.repeat(35); // synthetic, never sent to Google
const id = 'aBcDo_Ex-12';
const fixture = { id: {kind:'youtube#video', videoId:id}, snippet: {title:'One &amp; two', channelTitle:'Example &#65;', liveBroadcastContent:'none',
  thumbnails:{medium:{url:'https://i.ytimg.com/vi/' + id + '/mqdefault.jpg'}}} };
const input = { key, anime: '  Cowboy   Bebop  ', kind: 'amv' as const, signal: new AbortController().signal };

describe('official YouTube AMV discovery', () => {
  it('uses one bounded public video search with the key header only', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({items:[fixture]}));
    await expect(searchYouTubeAmvs({...input, request})).resolves.toEqual([{id, title:'One & two', creator:'Example A', anime:'Cowboy Bebop', thumbnail:'https://i.ytimg.com/vi/' + id + '/mqdefault.jpg'}]);
    expect(request).toHaveBeenCalledOnce();
    const [url, options] = request.mock.calls[0];
    const endpoint = new URL(String(url));
    expect(endpoint.origin + endpoint.pathname).toBe('https://www.googleapis.com/youtube/v3/search');
    expect(Object.fromEntries(endpoint.searchParams)).toMatchObject({
      q:'Cowboy Bebop AMV', maxResults:'8', safeSearch:'strict', type:'video', videoEmbeddable:'true', videoSyndicated:'true', order:'relevance',
    });
    expect(String(url)).not.toContain(key);
    expect(options).toMatchObject({credentials:'omit', redirect:'error', referrerPolicy:'no-referrer', cache:'no-store', headers:{'X-Goog-Api-Key':key}});
    request.mockResolvedValue(Response.json({items:[]}));
    await searchYouTubeAmvs({...input, kind:'edit', request});
    expect(new URL(String(request.mock.calls[1][0])).searchParams.get('q')).toBe('Cowboy Bebop edit');
  });
  it('does not make a request for invalid credentials or query syntax', async () => {
    const request = vi.fn<typeof fetch>();
    expect(validYouTubeAmvKey(key)).toBe(true);
    expect(validYouTubeAmvKey(key+'\nhi')).toBe(false);
    await expect(searchYouTubeAmvs({...input, key:'not a key', request})).rejects.toMatchObject({code:'key'});
    await expect(searchYouTubeAmvs({...input, anime:'anime|unrelated', request})).rejects.toMatchObject({code:'input'});
    expect(request).not.toHaveBeenCalled();
  });
  it('drops invalid IDs, live videos and duplicates; confines image URLs and embed paths', () => {
    const other = 'abcdefghijk';
    const rows = parseYouTubeAmvs({items:[fixture, fixture, {id:{videoId:'a/b'},snippet:fixture.snippet},
      {...fixture,id:{videoId:'12A34567890'},snippet:{...fixture.snippet,liveBroadcastContent:'live'}},
      {...fixture,id:{videoId:other},snippet:{...fixture.snippet,thumbnails:{medium:{url:'https://i.ytimg.com/vi/'+id+'/mqdefault.jpg'},high:{url:'https://example.com/image.jpg'}}}},
    ]},'Cowboy Bebop');
    expect(rows.map(row=>row.id)).toEqual([id,other]);
    expect(rows[1]).not.toHaveProperty('thumbnail');
    expect(youtubeAmvEmbedUrl(id)).toBe('https://www.youtube.com/embed/' + id);
    expect(()=>youtubeAmvEmbedUrl('x?autoplay=1')).toThrow('amv-youtube-input');
    expect(()=>parseYouTubeAmvs({items:Array(9).fill(fixture)},'Cowboy Bebop')).toThrow('amv-youtube-response');
  });
  it.each([[403,'quotaExceeded','quota'],[429,'rateLimitExceeded','quota'],[400,'API_KEY_INVALID','key'],[403,'SERVICE_DISABLED','permission'],[503,'backendError','unavailable']])(
    'reports %s %s without propagating provider messages', async (status, reason, code) => {
      const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({error:{message:key,errors:[{reason}]}},{status}));
      await expect(searchYouTubeAmvs({...input,request})).rejects.toMatchObject({code,message:'amv-youtube-'+code});
    });
  it('limits response data and suppresses raw network errors', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(' '.repeat(129*1024)));
    await expect(searchYouTubeAmvs({...input,request})).rejects.toMatchObject({code:'response'});
    request.mockRejectedValue(new Error('unsafe-error-'+key));
    await expect(searchYouTubeAmvs({...input,request})).rejects.toMatchObject({code:'unavailable',message:'amv-youtube-unavailable'});
  });
});
