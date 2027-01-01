import { describe,it,expect,vi } from 'vitest';
// The actual server encoder/decoder is exercised below; no database, cache,
// logger or watch-state dependency should be needed for portable title IDs.
vi.mock('../../core/src/db/repositories/jellyfin.js',()=>({JellyfinRepository:{}}));
vi.mock('../../core/src/utils/cache.js',()=>({Cache:{getInstance:()=>({})}}));
vi.mock('../../core/src/logging/logger.js',()=>({createLogger:()=>({})}));
vi.mock('../../core/src/watch-state/types.js',()=>({matchedEpisodeOf:vi.fn(),seriesIdOf:vi.fn()}));
vi.mock('../../core/src/watch-state/canonical.js',()=>({matchKeyFor:vi.fn()}));
import { encodeItemId,decodeItemId } from '../../core/src/jellyfin/ids';
import { editorialDetailIdentity,exactEditorialDetail,exactEditorialMatch } from '../src/app/kai/editorial-identity';

describe('exact Anime and Asian Drama root item identity',()=>{
  const anime={id:'mal:1234',mediaType:'series'};
  const drama={id:'tmdb:tv:1234',mediaType:'series'};
  const animeTarget=editorialDetailIdentity(anime,'anime')!;
  const dramaTarget=editorialDetailIdentity(drama,'drama')!;
  const animeDto={Id:animeTarget.itemId,Type:'Series',Name:'Not a title match',ProviderIds:{MyAnimeList:'1234'}} as const;
  const dramaDto={Id:dramaTarget.itemId,Type:'Series',Name:'Different localized title',ProviderIds:{Tmdb:'1234'}} as const;
  it('uses the pinned AIO packed title-root contract, distinguishing providers and movie/series',()=>{
    expect(animeTarget).toEqual({itemId:'a125030000000004d2ffffffff000000',provider:'myanimelist',value:'1234'});
    expect(dramaTarget).toEqual({itemId:'a122020000000004d2ffffffff000000',provider:'tmdb',value:'1234'});
    expect(editorialDetailIdentity({...anime,mediaType:'movie'},'anime')?.itemId).toBe('a115030000000004d2ffffffff000000');
    expect(editorialDetailIdentity({id:'tmdb:movie:1234',mediaType:'movie'},'drama')?.itemId).toBe('a112010000000004d2ffffffff000000');
    expect(exactEditorialDetail(anime,animeTarget,{Items:[animeDto],TotalRecordCount:1})).toBe(animeDto);
    expect(exactEditorialDetail(drama,dramaTarget,{Items:[dramaDto],TotalRecordCount:1})).toBe(dramaDto);
  });
  it('matches the actual server encoder and decoder for title roots',async()=>{
    for(const [item,pane,descriptor] of [
      [anime,'anime',{k:'series',t:'anime',i:'mal:1234'}],
      [{...anime,mediaType:'movie'},'anime',{k:'movie',t:'anime',i:'mal:1234'}],
      [drama,'drama',{k:'series',t:'series',i:'tmdb:1234'}],
      [{id:'tmdb:movie:1234',mediaType:'movie'},'drama',{k:'movie',t:'movie',i:'tmdb:1234'}],
    ] as const){
      const target=editorialDetailIdentity(item,pane)!;
      expect(target.itemId).toBe(encodeItemId(descriptor));
      expect(await decodeItemId(target.itemId)).toEqual({kind:'descriptor',descriptor});
    }
  });
  it('refuses missing, wrong-kind, ambiguous and noncanonical identity without substituting aliases',()=>{
    for(const item of [{...anime,id:'tt1234'},{...anime,id:'mal:0001234'},{...anime,id:'mal:2147483648'},{...anime,mediaType:'other'},{...anime,identities:['mal:5678']},{...anime,id:'kitsu:1234'}])
      expect(editorialDetailIdentity(item,'anime')).toBeUndefined();
    for(const item of [{...drama,id:'tmdb:1234'},{...drama,id:'tmdb:movie:1234'},{...drama,id:'tmdb:tv:4294967296'},{...drama,identities:['tmdb:tv:5678']},{...drama,id:'tvdb:1234'}])
      expect(editorialDetailIdentity(item,'drama')).toBeUndefined();
  });
  it('rejects missing metadata stubs, incorrect ID/provider/kind, duplicate or conflicting responses',()=>{
    for(const Items of [[],[animeDto,animeDto],[{...animeDto,Id:'other'}],[{...animeDto,Type:'Movie' as const}],[{...animeDto,ProviderIds:{Tmdb:'1234'}}],[{...animeDto,ProviderIds:{MyAnimeList:'5678'}}],[{...animeDto,ProviderIds:{MyAnimeList:'1234',myanimelist:'1234'}}],[{...animeDto,aiostreams:{noMeta:true}}]])
      expect(exactEditorialDetail(anime,animeTarget,{Items,TotalRecordCount:Items.length})).toBeUndefined();
    expect(exactEditorialDetail(anime,animeTarget,{Items:[animeDto],TotalRecordCount:2})).toBeUndefined();
    const aliased={...anime,identities:['tmdb:tv:1234']};
    expect(exactEditorialDetail(aliased,animeTarget,{Items:[{...animeDto,ProviderIds:{MyAnimeList:'1234',Tmdb:'5678'}}]})).toBeUndefined();
  });
  it('retains the unrelated Discover exact matching contract',()=>{
    const discover={id:'tvmaze:1',imdbId:'tt1234567',mediaType:'series'};
    const matching={Id:'some-library-id',Type:'Series' as const,ProviderIds:{Imdb:'tt1234567'}};
    expect(exactEditorialMatch(discover,[matching])).toBe(matching);
    expect(exactEditorialMatch(discover,[matching,{...matching,Id:'duplicate-library-id'}])).toBeUndefined();
  });
});
