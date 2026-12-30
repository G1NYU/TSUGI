import { describe, expect, it } from 'vitest';
import { indexLocalLibrary, searchIndexedLocalLibrary, searchLocalLibrary, type LibrarySearchRecord } from '../src/lib/local-library-search';

describe('My Library search model', () => {
  const current: LibrarySearchRecord = {target:{kind:'watch',profileId:1,mediaType:'series',id:'mal:49403'},title:'The Apothecary Diaries'};
  const other: LibrarySearchRecord = {target:{kind:'watch',profileId:2,mediaType:'series',id:'mal:49403'},title:current.title};
  const manga: LibrarySearchRecord = {target:{kind:'manga',mangaId:222,sourceId:'2817463819994521845'},title:current.title};
  const novel: LibrarySearchRecord = {target:{kind:'novel',id:'novel-public-fixture'},title:current.title};
  const book: LibrarySearchRecord = {target:{kind:'book',id:'book-fixture'},title:'Résumé',subtitle:'The Apothecary Diaries'};
  const songs: LibrarySearchRecord = {target:{kind:'playlist',id:'playlist-fixture',sourceId:'disconnected'},title:'Apothecary OST',available:false};

  it('scopes Watch results to the active profile and keeps equivalent titles separate', () => {
    const rows=[current,other,manga,manga,novel,book,songs];
    expect(searchLocalLibrary(rows,'the apothecary diaries',1).map(item=>item.target))
      .toEqual([current.target,manga.target,novel.target,book.target]);
    expect(searchLocalLibrary(rows,'apothecary',undefined,'watch')).toHaveLength(0);
    expect(searchLocalLibrary(rows,'apothecary',2,'watch')).toMatchObject([{target:other.target}]);
  });
  it('folds accents, ranks exact matches and does not change unavailable owners', () => {
    expect(searchLocalLibrary([songs,book,manga],'resume').map(row=>row.target)).toEqual([book.target]);
    expect(searchLocalLibrary([songs,manga],'apothecary',1,'playlist')).toMatchObject([{target:songs.target,available:false}]);
  });
  it('rejects URL-shaped targets and does not expose a library on an empty query', () => {
    const bad:LibrarySearchRecord={target:{kind:'vault',jobId:'https://private.example/download'},title:current.title};
    expect(searchLocalLibrary([bad,current],'apothecary',1)).toMatchObject([{target:current.target}]);
    expect(searchLocalLibrary([current],'',1)).toEqual([]);
  });
  it('keeps the first matching duplicate, not merely the first indexed identity', () => {
    const earlier={...manga,title:'Different title'};
    const matching={...manga,title:'  École  des rêves  ',subtitle:'   ',available:false};
    const later={...manga,title:'École',available:true};
    const index=indexLocalLibrary([earlier,matching,later,current,other],1);
    expect(searchIndexedLocalLibrary(index,'ecole','manga')).toEqual([{...matching,title:'École des rêves',subtitle:undefined}]);
    expect(searchIndexedLocalLibrary(index,'different','manga')).toEqual([{...earlier,subtitle:undefined}]);
    expect(searchIndexedLocalLibrary(index,'apothecary','watch')).toEqual([{...current,subtitle:undefined}]);
    expect(searchIndexedLocalLibrary(indexLocalLibrary([current,other],2),'apothecary','watch')).toEqual([{...other,subtitle:undefined}]);
  });
  it('keeps exact, prefix, substring, all-title and subtitle ranks and stable locale ties', () => {
    const make=(id:string,title:string,subtitle?:string):LibrarySearchRecord=>({target:{kind:'book',id},title,subtitle});
    const rows=[make('subtitle','Outside','École rêve'),make('terms','Rêve de l’école'),make('substring','An École rêve'),make('prefix','École rêve extra'),make('exact-a','École rêve'),make('exact-b','École rêve'),make('bad','École rêve'+String.fromCharCode(0))];
    const index=indexLocalLibrary(rows);
    expect(searchIndexedLocalLibrary(index,'ecole reve').map(row=>row.target)).toEqual([
      rows[4].target,rows[5].target,rows[3].target,rows[2].target,rows[1].target,rows[0].target,
    ]);
    expect(searchIndexedLocalLibrary(index,'ecole reve',undefined,1).map(row=>row.target)).toEqual([rows[4].target]);
    expect(searchIndexedLocalLibrary(index,'é','book')).toEqual([]);
    expect(searchIndexedLocalLibrary(index,'ecole'+String.fromCharCode(0))).toEqual([]);
    expect(searchIndexedLocalLibrary(index,'ecole reve','novel')).toEqual([]);
  });
  it('keeps the raw 24,000 input boundary, maximum output, invalid identities and exact provider IDs', () => {
    const rows=Array.from({length:24_005},(_,i):LibrarySearchRecord=>({
      target:{kind:'manga',mangaId:i+1,sourceId:'123'},title:'Title '+i,
    }));
    rows[0]={target:{kind:'manga',mangaId:1,sourceId:'https://invalid'},title:'Invalid needle'};
    rows[23999]={...rows[23999],title:'Last eligible needle'};
    rows[24000]={...rows[24000],title:'Outside limit needle'};
    const index=indexLocalLibrary(rows);
    expect(searchIndexedLocalLibrary(index,'needle').map(row=>row.title)).toEqual(['Last eligible needle']);
    expect(searchIndexedLocalLibrary(index,'title','manga',1000)).toHaveLength(96);
    const sameName=[{...manga,title:'Synced title'},{...manga,target:{...manga.target,kind:'manga' as const,mangaId:222,sourceId:'-123'},title:'Synced title'}];
    expect(searchIndexedLocalLibrary(indexLocalLibrary(sameName),'synced').map(row=>row.target)).toEqual(sameName.map(row=>row.target));
  });
});
