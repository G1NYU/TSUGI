import { describe, expect, it, vi } from 'vitest';
import { lookupSeriesArtwork, selectSeriesArtwork } from '../src/app/read/series-artwork';

const identity={title:'SSS Class Suicide Hunter',author:'Shin Noah (신노아), Neida, Bill K'};
const cover='https://s4.anilist.co/file/anilistcdn/media/manga/cover/large/128067.jpg';
const banner='https://s4.anilist.co/file/anilistcdn/media/manga/banner/128067.jpg';
const exact={id:128067,type:'MANGA',format:'MANGA',isAdult:false,
  title:{english:'SSS-Class Revival Hunter',romaji:'SSS-geup Jugeoya Saneun Hunter'},synonyms:['SSS-Class Suicide Hunter'],
  staff:{nodes:[{name:{full:'Neida'}},{name:{full:'Bill K'}}]},bannerImage:banner,coverImage:{extraLarge:cover}};
const response=(...media:unknown[])=>({data:{Page:{media}}});
describe('title-matched series artwork',()=>{
  it('uses the exact alias and media type, never the first fuzzy result or an anime/novel adaptation',()=>{
    const wrong={...exact,id:2,title:{english:'SSS-Class Suicide Hunter sequel'},synonyms:[]};
    const anime={...exact,id:3,type:'ANIME'};
    const novel={...exact,id:4,format:'NOVEL'};
    expect(selectSeriesArtwork(response(wrong,anime,novel,exact),'anilist',identity)).toEqual([
      {provider:'anilist',kind:'banner',url:banner,page:'https://anilist.co/manga/128067'},
      {provider:'anilist',kind:'cover',url:cover,page:'https://anilist.co/manga/128067'}
    ]);
    expect(selectSeriesArtwork(response(wrong),'anilist',identity)).toEqual([]);
  });
  it('rejects ambiguous aliases, contradictory creator credits, adult entries and unsafe image locations',()=>{
    expect(selectSeriesArtwork(response(exact,{...exact,id:5}),'anilist',identity)).toEqual([]);
    expect(selectSeriesArtwork(response({...exact,staff:{nodes:[{name:{full:'Different author'}}]}}),'anilist',identity)).toEqual([]);
    expect(selectSeriesArtwork(response({...exact,isAdult:true}),'anilist',identity)).toEqual([]);
    for(const url of ['http://s4.anilist.co/file/anilistcdn/media/manga/banner/a.jpg','https://s4.anilist.co.evil.test/file/anilistcdn/media/manga/banner/a.jpg','https://token@s4.anilist.co/file/anilistcdn/media/manga/banner/a.jpg','https://s4.anilist.co/file/anilistcdn/media/anime/banner/a.jpg']){
      expect(selectSeriesArtwork(response({...exact,bannerImage:url}),'anilist',identity).map(item=>item.kind)).toEqual(['cover']);
    }
  });
  it('prefers a matching Kitsu wide cover over its poster and rejects unrelated/popular entries',()=>{
    const row={id:'123',type:'manga',attributes:{adult:false,ageRating:'PG',subtype:'manhwa',canonicalTitle:'SSS-Class Revival Hunter',abbreviatedTitles:['SSS-Class Suicide Hunter'],coverImage:{original:'https://media.kitsu.io/manga/cover_images/123/original.jpg'},posterImage:{large:'https://media.kitsu.io/manga/poster_images/123/large.jpg'}}};
    expect(selectSeriesArtwork({data:[{...row,id:'456',attributes:{...row.attributes,canonicalTitle:'Wrong title',abbreviatedTitles:[]}},row]},'kitsu',identity).map(item=>item.kind)).toEqual(['banner','cover']);
    expect(selectSeriesArtwork({data:[row,{...row,id:'456'}]},'kitsu',identity)).toEqual([]);
  });
  it('uses only exact creator-confirmed comic covers from Open Library',()=>{
    const book={key:'/works/OL123W',title:'Fixture Comic',author_name:['Original Author'],cover_i:1234};
    const work={title:'Fixture Comic',author:'Original Author'};
    expect(selectSeriesArtwork({docs:[{...book,key:'/works/OL124W',author_name:['Another Author']},book]},'open-library',work)).toEqual([{provider:'open-library',kind:'cover',page:'https://openlibrary.org/works/OL123W',url:'https://covers.openlibrary.org/b/id/1234-L.jpg?default=false'}]);
    expect(selectSeriesArtwork({docs:[book]},'open-library',{title:'Fixture Comic'})).toEqual([]);
    expect(selectSeriesArtwork({docs:[{...book,title:'Fixture Comic Volume 2'}]},'open-library',work)).toEqual([]);
  });
  it('keeps a metadata cover when a matching record has no wide art',()=>{
    expect(selectSeriesArtwork(response({...exact,bannerImage:null}),'anilist',identity).map(item=>item.kind)).toEqual(['cover']);
    const manga={mal_id:12,type:'Manhwa',title:'SSS-Class Revival Hunter',titles:[{title:'SSS-Class Suicide Hunter'}],authors:[{name:'Neida'}],images:{jpg:{large_image_url:'https://cdn.myanimelist.net/images/manga/1/12.jpg'}}};
    expect(selectSeriesArtwork({data:[manga]},'jikan',identity).map(item=>item.provider)).toEqual(['jikan']);
    expect(selectSeriesArtwork({data:[{...manga,type:'Novel'}]},'jikan',identity)).toEqual([]);
  });
});

describe('MangaBaka multilingual series identity',()=>{
  const url='https://images.mangabaka.dev/9/d/f/d/5/9/c/6/f032/4552/b91f/86686c9e7c8b.jpg';
  const base={id:3397,state:'active',content_rating:'safe',type:'manhwa',title:'Solo Leveling',native_title:'나 혼자만 레벨업',
    romanized_title:'Na Honjaman Lebel-eob',authors:['Chu-Gong'],artists:['DUBU'],cover:{raw:{url}},
    secondary_titles:{en:[{title:'Only I Level Up'}],zh:[{title:'我独自升级'}]}};
  it.each([
    ['manhwa','Only I Level Up'],['manhwa','나 혼자만 레벨업'],['manhwa','Na Honjaman Lebel-eob'],
    ['manga','鋼の錬金術師'],['manhua','斗罗大陆']
  ])('matches a %s by its published name %s',(type,title)=>{
    const row=type==='manhwa'?base:{...base,type,native_title:title};
    expect(selectSeriesArtwork({data:[row]},'mangabaka',{title})).toEqual([
      {kind:'cover',provider:'mangabaka',page:'https://mangabaka.org/'+type+'/3397',url}
    ]);
  });
  it('rejects shared aliases, adaptations, inactive records, unknown ratings and foreign cover hosts',()=>{
    const resolve=(...data:unknown[])=>selectSeriesArtwork({data},'mangabaka',{title:'我独自升级'});
    expect(resolve(base,{...base,id:4512})).toEqual([]);
    for(const override of [{type:'novel'},{state:'merged'},{content_rating:null},{cover:{raw:{url:'https://example.com/image.jpg'}}}]){
      expect(resolve({...base,...override})).toEqual([]);
    }
    expect(resolve({...base,id:34,type:'novel'},base)).toHaveLength(1);
  });
});

it('fetches a linked AniList banner by confirmed ID even when the provider titles differ',async()=>{
  const requests: string[]=[];
  vi.stubGlobal('fetch',async(input:URL,init:RequestInit)=>{
    requests.push(input.hostname);
    if(input.hostname==='api.mangabaka.org'){
      expect(input.searchParams.get('q')).toBe('异名');
      return Response.json({data:[{id:14,state:'active',content_rating:'safe',type:'manhua',title:'异名',source:{anilist:{id:128067}}}]});
    }
    const body=JSON.parse(String(init.body));
    expect(body.variables).toEqual({id:128067});
    expect(body.query).toContain('media(id:$id,type:MANGA,isAdult:false)');
    return Response.json(response({...exact,id:17},exact));
  });
  try {
    const result=await lookupSeriesArtwork({title:'异名'},new AbortController().signal);
    expect(result[0]?.url).toBe(banner);
    expect(requests).toEqual(['api.mangabaka.org','graphql.anilist.co']);
  } finally {vi.unstubAllGlobals();}
});

it('uses MangaBaka manhwa 1451 for SSS-Class Suicide Hunter when novel 85315 comes first',()=>{
  const url='https://images.mangabaka.dev/0/4/1/2/d/2/c/8/4f6e/41d9/a482/ab9a20afabc6';
  const comic={id:1451,type:'manhwa',state:'active',content_rating:'safe',title:'SSS-Class Revival Hunter',
    secondary_titles:{unknown:[{title:'SSS-Class Suicide Hunter'}]},authors:['Neida','No-A Sin'],artists:['Bill K'],cover:{raw:{url}}};
  const novel={...comic,id:85315,type:'novel',authors:['SHIN Noah']};
  for(const title of ['SSS-Class Revival Hunter','SSS Class Suicide Hunter']){
    expect(selectSeriesArtwork({data:[novel,comic]},'mangabaka',{...identity,title})).toEqual([
      {kind:'cover',provider:'mangabaka',page:'https://mangabaka.org/manhwa/1451',url}
    ]);
  }
});
