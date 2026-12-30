import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseReaderSeriesMetadata } from '../src/app/read/series-metadata';

// Authored fixtures match documented public response contracts, not live API claims.
const title='Fixture comic',author='Writer, Example';
const mal={mal_id:172750,type:'Manhwa',title,authors:[{name:'Example Writer',role:'Story'}],explicit_genres:[],status:'Publishing',published:{prop:{from:{year:2024}}},score:8.22,scored_by:5212,chapters:null,volumes:null,titles:[{type:'Synonym',title:'Fixture alternate'}],themes:[{name:'Martial Arts'}],serializations:[{name:'Naver Webtoon'}]};
const ani={id:180891,idMal:172750,type:'MANGA',format:'MANGA',isAdult:false,title:{english:title},staff:{nodes:[{name:{full:'Example Writer'}}],edges:[{role:'Story',node:{name:{full:'Example Writer'}}}]},status:'RELEASING',startDate:{year:2024},countryOfOrigin:'KR',averageScore:83,chapters:null,volumes:null,tags:[{name:'Safe theme',isAdult:false,isMediaSpoiler:false,isGeneralSpoiler:false},{name:'Plot spoiler',isAdult:false,isMediaSpoiler:true,isGeneralSpoiler:false}],relations:{edges:[{relationType:'SEQUEL',node:{id:345,type:'MANGA',format:'MANGA',isAdult:false,title:{userPreferred:'Fixture related'}}}]}};
const envelope=(rows:unknown[],next=false)=>({data:{Page:{pageInfo:{hasNextPage:next},media:rows}}});
const baka={id:1186,state:'active',content_rating:'safe',type:'manhwa',title,authors:['Example Writer'],source:{anilist:{id:180891},my_anime_list:{id:172750}}};
const signal=()=>new AbortController().signal;
afterEach(()=>{vi.unstubAllGlobals();});
async function lookup(){vi.resetModules();return (await import('../src/app/read/series-artwork')).lookupReaderSeriesMetadata;}
describe('public series metadata',()=>{
 it('retains the native scale, credits and publication status, omits null chapter counts',()=>{
   const row=parseReaderSeriesMetadata('mal',mal,'172750',[title,'Fixture alternate']);
   expect(row).toMatchObject({provider:'mal',id:'172750',page:'https://myanimelist.net/manga/172750',format:'Manhwa',year:2024,status:'Publishing',rating:{value:8.22,scale:10,votes:5212},aliases:[title,'Fixture alternate'],staff:[{name:'Example Writer',role:'Story'}],themes:['Martial Arts'],serializations:['Naver Webtoon']});
   expect(row?.publicationChapters).toBeUndefined();expect(row?.publicationVolumes).toBeUndefined();
   expect(parseReaderSeriesMetadata('mal',{...mal,score:101,chapters:-1},'172750',[])?.rating).toBeUndefined();
   expect(parseReaderSeriesMetadata('mal',{...mal,explicit_genres:[{}]},'172750',[])).toBeUndefined();
 });
 it('keeps AniList source claims separate, filters spoilers and adult related records',()=>{
   const row=parseReaderSeriesMetadata('anilist',ani,'180891',[title]);
   expect(row).toMatchObject({provider:'anilist',rating:{value:83,scale:100},origin:'KR',themes:['Safe theme'],related:[{title:'Fixture related',relation:'SEQUEL',page:'https://anilist.co/manga/345'}]});
   expect(parseReaderSeriesMetadata('anilist',{...ani,isAdult:true},'180891',[])).toBeUndefined();
 });
 it('uses confirmed exact MAL crosswalk to AniList, canonical pages only, and session cache',async()=>{
   const read=await lookup();const fetch=vi.fn(async(input:URL,init:RequestInit)=>{
     expect(init).toMatchObject({credentials:'omit',referrerPolicy:'no-referrer'});
     if(input.hostname==='api.tenrai.org'){
       expect(input.pathname).toBe('/v1/manga');expect(input.searchParams.get('q')).toBe(title);
       return Response.json({data:[mal],pagination:{has_next_page:false}});
     }
     if(input.hostname==='graphql.anilist.co'){
       expect(JSON.parse(String(init.body))).toMatchObject({variables:{id:172750}});
       expect(JSON.parse(String(init.body)).query).toContain('idMal:$id');
       return Response.json(envelope([ani]));
     }
     return Response.json({data:[baka],pagination:{next:null}});
   });vi.stubGlobal('fetch',fetch);
   const identity={title,author,format:'manhwa'} as const;
   expect((await read(identity,signal())).map(row=>row.provider)).toEqual(['mal','anilist','mangabaka']);
   expect((await read(identity,signal())).map(row=>row.provider)).toEqual(['mal','anilist','mangabaka']);
   expect(fetch).toHaveBeenCalledTimes(3);
 });
 it('omits ambiguous or partial unbound searches, with no request for missing creators or invalid IDs',async()=>{
   const read=await lookup();const fetch=vi.fn(async(input:URL)=>input.hostname==='api.tenrai.org'?Response.json({data:[mal,{...mal,mal_id:2}],pagination:{has_next_page:false}}):input.hostname==='graphql.anilist.co'?Response.json(envelope([ani],true)):Response.json({data:[baka],pagination:{next:'next'}}));vi.stubGlobal('fetch',fetch);
   expect(await read({title},signal())).toEqual([]);expect(await read({title,author,malId:-1},signal())).toEqual([]);expect(fetch).not.toHaveBeenCalled();
   expect(await read({title,author},signal())).toEqual([]);
 });
 it('uses reviewed ID even with unrelated translated source label but rejects contradictory crosswalks, provider outages',async()=>{
   const read=await lookup();vi.stubGlobal('fetch',vi.fn(async(input:URL)=>{
     if(input.hostname==='api.tenrai.org'){expect(input.pathname).toBe('/v1/manga/172750');return Response.json({data:mal});}
     if(input.hostname==='graphql.anilist.co')return Response.json(envelope([{...ani,idMal:12}]));
     return new Response('',{status:403});
   }));
   const rows=await read({title:'Different source title',malId:172750,anilistId:180891},signal());
   expect(rows.map(row=>row.provider)).toEqual(['mal']);
 });
 it('never promotes a response when the requested comic format contradicts the source',async()=>{
   const read=await lookup();vi.stubGlobal('fetch',vi.fn(async(input:URL)=>input.hostname==='api.tenrai.org'?Response.json({data:[mal],pagination:{has_next_page:false}}):input.hostname==='graphql.anilist.co'?Response.json(envelope([])):Response.json({data:[baka],pagination:{next:null}})));
   expect(await read({title,author,format:'manga'},signal())).toEqual([]);
 });
});
