import {describe,expect,it} from 'vitest';
import {parseTvmaze,tvmazeFeedPath,groupTvmazeShows,diversifyTvmazeCategories,tvmazeHighlights,seriesCategories} from '../src/lib/hosts/shell/tvmaze';

describe('TVmaze discovery',()=>{
  const image='https://static.tvmaze.com/uploads/images/medium_portrait/1/123.jpg';
  const show={id:123,name:'Example series',type:'Scripted',genres:['Drama'],externals:{imdb:'tt123'},image:{medium:image},premiered:'2024-03-01'};
  it('handles schedules, web schedules and search without inventing playback identities',()=>{
    expect(parseTvmaze([{show},{_embedded:{show}},{score:1,show}])).toEqual([{id:'tt123',imdbId:'tt123',mediaType:'series',name:'Example series',poster:image,releaseInfo:'2024-03-01'}]);
    expect(parseTvmaze([{show:{...show,externals:{imdb:null}}},{show:{...show,externals:{imdb:'tvmaze:123'}}},{show:{...show,genres:['Anime']}},{show:{...show,type:'Reality'}}])).toEqual([]);
  });
  it('rejects private or decorated image routes and malformed payloads',()=>{
    for(const medium of ['https://localhost/a.jpg',image+'?token=test','https://u@static.tvmaze.com/uploads/images/medium_portrait/1/123.jpg']){
      expect(parseTvmaze([{show:{...show,image:{medium}}}])[0].poster).toBeUndefined();
    }
    expect(()=>parseTvmaze({show})).toThrow('tvmaze-response');
  });
  it('builds genre and Korean shelves from direct index and schedule records with real IMDb IDs',()=>{
    const kr={...show,name:'Korean drama fixture',language:'Korean',network:{country:{code:'KR'}},genres:['Drama','Romance'],rating:{average:8.8}};
    const thriller={...show,name:'Crime fixture',externals:{imdb:'tt456'},genres:['Crime','Thriller','Mystery']};
    const documentary={...show,name:'Documentary fixture',externals:{imdb:'tt789'},type:'Documentary',genres:[]};
    const foreign={...show,name:'Foreign drama',externals:{imdb:'tt999'},language:'English',genres:['Drama']};
    const rows=groupTvmazeShows([kr,{show:kr},thriller,{_embedded:{show:documentary}},foreign,{...kr,externals:{imdb:null}}]);
    expect(rows['korean-dramas'].map(x=>x.name)).toEqual(['Korean drama fixture']);
    expect(rows.drama.map(x=>x.name)).toEqual(['Korean drama fixture','Foreign drama']);
    expect(rows.romance.map(x=>x.id)).toEqual(['tt123']);
    expect(rows.crime.map(x=>x.id)).toEqual(['tt456']);
    expect(rows.thriller.map(x=>x.id)).toEqual(['tt456']);
    expect(rows.documentaries.map(x=>x.id)).toEqual(['tt789']);
    expect(parseTvmaze([kr,kr]).map(x=>x.id)).toEqual(['tt123']);
  });
  it('varies adjacent category leaders without dropping or inventing titles',()=>{
    const shared={...show,genres:['Drama','Crime','Thriller'],rating:{average:10}};
    const drama={...show,name:'Drama only',externals:{imdb:'tt456'},genres:['Drama'],rating:{average:9}};
    const crime={...show,name:'Crime only',externals:{imdb:'tt789'},genres:['Crime'],rating:{average:9}};
    const thriller={...show,name:'Thriller only',externals:{imdb:'tt999'},genres:['Thriller'],rating:{average:9}};
    const ranked=groupTvmazeShows([shared,drama,crime,thriller]);
    const display=diversifyTvmazeCategories(ranked);
    expect([ranked.drama[0].id,ranked.crime[0].id,ranked.thriller[0].id]).toEqual(['tt123','tt123','tt123']);
    expect([display.drama[0].id,display.crime[0].id,display.thriller[0].id]).toEqual(['tt123','tt789','tt999']);
    for(const category of seriesCategories)expect(display[category].map(x=>x.id).sort()).toEqual(ranked[category].map(x=>x.id).sort());
    expect(diversifyTvmazeCategories(ranked)).toEqual(display);
    expect(diversifyTvmazeCategories(groupTvmazeShows([shared])).crime[0].id).toBe('tt123');
  });
  it('keeps provider summaries inert and editorial selections distinct',()=>{
    const one={...show,summary:'<p>First &amp; foremost</p><b> A mystery.</b>',rating:{average:9},genres:['Drama','Mystery']};
    const two={...show,name:'New show',externals:{imdb:'tt456'},premiered:'2026-03-01',genres:['Action']};
    const three={...show,name:'Late show',externals:{imdb:'tt789'},genres:['Thriller']};
    const rows=groupTvmazeShows([one,two,three]);
    const info={'tt123':{rating:9,genres:one.genres},'tt456':{rating:8,genres:two.genres},'tt789':{rating:7,genres:three.genres}};
    expect(parseTvmaze([one])[0].description).toBe('First & foremost A mystery.');
    expect(tvmazeHighlights(rows,info).map(row=>[row.kind,row.item.id])).toEqual([['spotlight','tt123'],['new','tt456'],['late','tt789']]);
    expect(tvmazeHighlights(groupTvmazeShows([one]),info).map(row=>row.item.id)).toEqual(['tt123']);
  });
  it('uses fixed schedule endpoints and crosses dates correctly',()=>{
    const date=new Date(2024,11,31,12);
    expect(tvmazeFeedPath('streaming-today',date)).toBe('/schedule/web?date=2024-12-31');
    expect(tvmazeFeedPath('streaming-tomorrow',date)).toBe('/schedule/web?date=2025-01-01');
    expect(tvmazeFeedPath('broadcast-gb',date)).toBe('/schedule?country=GB&date=2024-12-31');
    expect(tvmazeFeedPath('broadcast-us',date)).toBe('/schedule?country=US&date=2024-12-31');
    expect(tvmazeFeedPath('broadcast-ca',date)).toBe('/schedule?country=CA&date=2024-12-31');
    expect(tvmazeFeedPath('broadcast-au',date)).toBe('/schedule?country=AU&date=2024-12-31');
  });
});
