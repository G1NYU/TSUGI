import { describe, expect, it } from 'vitest';
import { selectSeriesArtwork } from '../src/app/read/series-artwork';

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
