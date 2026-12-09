import { describe,expect,it,vi } from 'vitest';
import { animeThemeKey,asAnimeThemeCredit,decodeSavedAnimeThemes,encodeSavedAnimeThemes } from '../src/lib/music/anime-themes';
import { browseAnimeMusicWithFallback,lookupAnimeMusicByMalId,parseMalThemeSeries,readMalTheme,searchAnimeMusicWithFallback } from '../src/lib/music/mal-anime-themes';
import { parseAnimeMusicPortable } from '../src/lib/backup/portable-catalogues';

const full=(mal_id=52991)=>({data:{mal_id,title:'Sousou no Frieren',title_english:'Frieren: Beyond Journey’s End',year:2023,season:'fall',rating:'PG-13 - Teens 13 or older',
  images:{jpg:{large_image_url:'https://cdn.myanimelist.net/images/anime/1015/138006l.jpg'}},
  theme:{openings:['1: "Yuusha" by YOASOBI (eps 1-16)'],endings:['"Anytime Anywhere" by milet'],}}});
const signal=()=>new AbortController().signal;
const response=(value:unknown)=>new Response(JSON.stringify(value));
const unavailable=()=>new Response('',{status:503});

describe('MyAnimeList theme catalogue fallback',()=>{
  it('only accepts exact MAL identity and structured OP/ED credit strings',()=>{
    const row=parseMalThemeSeries(full(),52991)!;
    expect(row.provider).toBe('mal');
    expect(row.themes.map(({kind,title,number,artists})=>({kind,title,number,artists}))).toEqual([
      {kind:'OP',title:'Yuusha',number:1,artists:['YOASOBI']},{kind:'ED',title:'Anytime Anywhere',number:null,artists:['milet']},
    ]);
    expect(parseMalThemeSeries(full(5114),52991)).toBeUndefined();
    expect(parseMalThemeSeries({data:{...full().data,rating:'Rx - Hentai'}},52991)).toBeUndefined();
    expect(readMalTheme('Unstructured artist: Unknown', 'ED')).toBeUndefined();
  });
  it('queries bounded Jikan full records only if AnimeThemes is unavailable',async()=>{
    const request=vi.fn(async (value:URL)=>{
      if(value.hostname==='api.animethemes.moe')return unavailable();
      const id=Number(value.pathname.split('/')[3]);
      if(id===5114)return unavailable();
      return response(full(id));
    });
    const row=await browseAnimeMusicWithFallback(1,signal(),request as typeof fetch);
    expect(row.provider).toBe('mal');
    expect(row.results.map(item=>item.id)).toEqual([52991,16498]);
    expect(request.mock.calls.map(([url])=>url.hostname)).toEqual(['api.animethemes.moe','api.jikan.moe','api.jikan.moe','api.jikan.moe']);
    expect((await lookupAnimeMusicByMalId(52991,signal(),request as typeof fetch)).results[0].id).toBe(52991);
    const primary=vi.fn(async ()=>response({anime:[{id:7,name:'Primary',animethemes:[]}],meta:{page:{lastPage:1}}}));
    await browseAnimeMusicWithFallback(1,signal(),primary as typeof fetch).catch(()=>undefined);
    expect(primary.mock.calls).toHaveLength(1);
  });
  it('sends an explicit title query at most once and hydrates only returned safe IDs',async()=>{
    const request=vi.fn(async (url:URL)=>{
      if(url.hostname==='api.animethemes.moe')return unavailable();
      if(url.pathname==='/v4/anime'){
        expect(url.searchParams.get('q')).toBe('Frieren');expect(url.searchParams.get('sfw')).toBe('true');
        return response({data:[{mal_id:52991}],pagination:{has_next_page:false}});
      }
      return response(full());
    });
    const page=await searchAnimeMusicWithFallback('Frieren',1,signal(),request as typeof fetch);
    expect(page.results[0].title).toMatch(/Frieren/);
    expect(request.mock.calls).toHaveLength(3);
  });
  it('keeps provider identity in saved metadata and portable archives without artwork or credentials',()=>{
    const row=parseMalThemeSeries(full(),52991)!;
    const entry={animeId:row.id,anime:row.title,theme:row.themes[0],provider:'mal' as const};
    const sav=decodeSavedAnimeThemes(encodeSavedAnimeThemes([entry,{...entry,provider:undefined}]));
    expect(sav).toHaveLength(2);
    expect(asAnimeThemeCredit(sav[0]).credit).toBe('https://myanimelist.net/anime/52991#theme-songs');
    expect(animeThemeKey(entry.animeId,entry.theme.id)).not.toBe(animeThemeKey(entry.animeId,entry.theme.id,entry.provider));
    const page={format:'tsugi-anime-music-saves',version:1,themes:sav,starterCredits:[]};
    expect(parseAnimeMusicPortable(JSON.stringify(page)).themes[0].provider).toBe('mal');
    expect(()=>parseAnimeMusicPortable(JSON.stringify({...page,themes:[{...entry,provider:'not-supported'}]}))).toThrow();
  });
});
