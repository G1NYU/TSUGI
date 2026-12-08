import { describe, expect, it, vi } from 'vitest';
import {
  animeThemeRequest, decodeSavedAnimeThemes, encodeSavedAnimeThemes, parseAnimeThemePage, searchAnimeThemes, toggleSavedAnimeTheme,
} from '../src/lib/music/anime-themes';

const theme = (id: number, type: string, sequence: number, title: string) => ({
  id, type, sequence, song: { title, artists: [{ name: 'Performer' }, { name: 'Performer' }], url: 'https://ignored.test/recording' },
  animethemeentries: [{ videos: [{ link: 'https://ignored.test/video' }] }],
});
const raw = { anime: [
  { id: 5, name: 'Twin Title', season: 'Spring', year: 2005, animethemes: [
    theme(4, 'ED', 1, 'Closing'), theme(2, 'OP', 2, 'Opening B'), theme(1, 'OP', 1, 'Opening A'),
    theme(1, 'OP', 1, 'Duplicate'), theme(3, 'INSERT', 1, 'Undocumented Type'),
  ]},
  { id: 7, name: 'Twin Title', season: 'Fall', year: 2011, animethemes: [theme(1, 'OP', 1, 'Separate work')] },
], meta: { last_page: 40 }, links: { next: 'https://ignored.test/next' } };

describe('AnimeThemes metadata boundary', () => {
  it('uses a bounded fixed-origin search with explicit OP/ED metadata only', () => {
    const url = animeThemeRequest('  Twin   Title & other ', 2);
    expect(url.origin).toBe('https://api.animethemes.moe');
    expect(url.pathname).toBe('/anime/');
    expect(url.searchParams.get('q')).toBe('Twin Title & other');
    expect(url.searchParams.get('include')).toBe('animethemes.song.artists');
    expect(url.searchParams.get('page[size]')).toBe('8');
    expect(() => animeThemeRequest('a', 1)).toThrow();
    expect(() => animeThemeRequest('Twin Title', 31)).toThrow();
  });
  it('sorts OP and ED versions by sequence, keeps editions distinct and ignores media fields', () => {
    const page = parseAnimeThemePage(raw, 1);
    expect(page.results.map(row => [row.id, row.season])).toEqual([[5, 'spring'], [7, 'fall']]);
    expect(page.results[0].themes.map(t => [t.id,t.title])).toEqual([[1,'Opening A'],[2,'Opening B'],[4,'Closing']]);
    expect(page.results[0].themes[0].artists).toEqual(['Performer']);
    expect(JSON.stringify(page)).not.toContain('ignored.test');
    expect(page.more).toBe(true);
    expect(parseAnimeThemePage(raw, 30).more).toBe(false);
  });
  it('requests anonymously and fails safely on blocked or oversized responses', async () => {
    const signal = new AbortController().signal;
    const fetcher = vi.fn(async () => new Response(JSON.stringify(raw)));
    expect((await searchAnimeThemes('Twin Title', 1, signal, fetcher)).results).toHaveLength(2);
    expect(fetcher).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({redirect:'error', credentials:'omit', referrerPolicy:'no-referrer', signal}));
    await expect(searchAnimeThemes('Twin Title', 1, signal, async () => new Response('', {status:403}))).rejects.toThrow();
    await expect(searchAnimeThemes('Twin Title', 1, signal, async () => new Response(' '.repeat(800_000)))).rejects.toThrow();
  });
  it('keeps saved identity and type separate from playback', () => {
    const r = parseAnimeThemePage(raw, 1).results;
    const one = {animeId: r[0].id, anime: r[0].title, theme: r[0].themes[0]};
    const two = {animeId: r[1].id, anime: r[1].title, theme: r[1].themes[0]};
    const rows = toggleSavedAnimeTheme(toggleSavedAnimeTheme([], one), two);
    expect(decodeSavedAnimeThemes(encodeSavedAnimeThemes(rows))).toEqual([two,one]);
    expect(toggleSavedAnimeTheme(rows, one)).toEqual([two]);
    const long = { ...one, theme: { ...one.theme, artists: Array.from({length:12},(_,i)=>String(i).padEnd(240,'x')) } };
    expect(() => encodeSavedAnimeThemes(Array.from({length:250},(_,i)=>({...long,animeId:i+1})))).toThrow('anime-theme-save-limit');
    expect(decodeSavedAnimeThemes(JSON.stringify({version:1,themes:[{...one,theme:{...one.theme,kind:'invented'}}]}))).toEqual([]);
  });
});
