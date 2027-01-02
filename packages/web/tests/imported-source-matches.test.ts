import { beforeEach, expect, it, vi } from 'vitest';
import { matchInventory, readChoice, reviewKotatsu, saveKotatsu, savedKotatsu, searchMatch, storeChoice } from '../src/app/read/imported-source-matches';
import { SCANCORE_SOURCE_ID, SCANCORE_REPO } from '../src/app/read/scancore-source-scope';

const {native,engine}=vi.hoisted(()=>({native:vi.fn(),engine:vi.fn()}));
vi.mock('@/lib/hosts/shell/reading',()=>({readRequest:native,readEngineRequest:engine}));
vi.mock('@/lib/backup/mal-manga',()=>({sourceId:(id:string)=>/^\d+$/.test(id)}));
vi.mock('../src/app/read/aidoku-source-directory',()=>({aidokuMatchCandidates:async()=>[{repository:'community',id:'en.fixture',name:'Fixture',languages:['en'],sourceBinding:'b'.repeat(64)}]}));

const revision='a'.repeat(40),binding='b'.repeat(64),id='FIXTURE_A';
const source={engine:'kotatsu-redo',kind:'source',id};
const manga={engine:'kotatsu-redo',kind:'manga',id:id+':-9223372036854775808'};
const title={identity:manga,title:'A Flame Reborn',authors:[]};
const entry={key:'mal:501',title:title.title};
const parser={identity:source,name:'Fixture',lang:'en',supportsSearch:true,desktopReadable:true,sourceBinding:binding};
const inventory={engine:'kotatsu-redo',complete:true,totalCount:1,revision,nodes:[parser]};
const saved={engine:'kotatsu-redo',repository:'https://github.com/Kotatsu-Redo/kotatsu-parsers-redo',revision,binding,id,name:'Fixture',lang:'en'};
const catalogue={engine:'kotatsu-redo',source,items:[title],nextPage:null};
const pepper={id:SCANCORE_SOURCE_ID,name:'Pepper',lang:'all',nativePageEvidence:'live-exact-scope',nativeScancoreScope:'peppercarrot-en-episode-1',
  nativePopularSupported:true,networkPolicyVerified:true,extension:{pkgName:'eu.kanade.tachiyomi.extension.all.peppercarrot',versionName:'1.6.2',
    versionCodeLong:'106002',storeIndexUrl:SCANCORE_REPO,isInstalled:true,isObsolete:false}};
beforeEach(()=>{
  vi.resetAllMocks();
  const values=new Map([['tsugi-kotatsu-saved-sources-v1',JSON.stringify([saved])]]);
  vi.stubGlobal('localStorage',{getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>values.set(k,v),removeItem:(k:string)=>values.delete(k)});
  native.mockResolvedValueOnce({complete:true,nodes:[pepper,{id:'123',networkPolicyVerified:false}]});
  engine.mockResolvedValueOnce(inventory);
});

it('keeps the approved Mihon catalogue local to Popular page one and filters the title',async()=>{
  const {sources}=await matchInventory(['en']);
  expect(sources.map(s=>s.id)).toEqual([SCANCORE_SOURCE_ID,'kotatsu:FIXTURE_A','aidoku:community:en.fixture']);
  native.mockResolvedValue({mangas:[{title:'Pepper&Carrot',sourceId:SCANCORE_SOURCE_ID,scancoreCover:null}],hasNextPage:false});
  expect((await searchMatch(sources[0],'Pepper Carrot',1)).mangas).toHaveLength(1);
  expect((await searchMatch(sources[0],entry.title,1)).mangas).toHaveLength(0);
  expect(native).toHaveBeenLastCalledWith({kind:'catalogue',source:SCANCORE_SOURCE_ID,mode:'popular',page:1});
});
it('reviews and reopens the exact saved Kotatsu edition without converting its identifier to a number',async()=>{
  const row=(await matchInventory([])).sources[1];
  expect(row.manual).toBe(true);
  engine.mockResolvedValueOnce(inventory).mockResolvedValueOnce(catalogue).mockResolvedValueOnce({title,chapters:[{identity:{kind:'chapter',engine:manga.engine,id:manga.id+':1'}}],saved:false});
  const result=await reviewKotatsu(row,entry.title,manga.id);
  engine.mockResolvedValueOnce({identity:manga,inLibrary:true});
  await saveKotatsu(result.manga.redo!.identity);
  storeChoice(entry,row,manga.id);
  engine.mockResolvedValueOnce(inventory).mockResolvedValueOnce({engine:manga.engine,items:[{identity:manga,inLibrary:true}]});
  expect(await savedKotatsu(readChoice(entry)!)).toEqual(manga);
  storeChoice(entry);
  expect(readChoice(entry)).toBeNull();
});
it('rejects a replaced Kotatsu binding and does not search Aidoku directory entries',async()=>{
  const {sources}=await matchInventory([]);
  engine.mockResolvedValueOnce({...inventory,nodes:[{...parser,sourceBinding:'f'.repeat(64)}]});
  await expect(reviewKotatsu(sources[1],entry.title,manga.id)).rejects.toThrow();
  storeChoice(entry,sources[2]);
  expect(readChoice(entry)?.id).toBeUndefined();
  await expect(searchMatch(sources[2],entry.title,1)).rejects.toThrow();
  expect(native).toHaveBeenCalledTimes(1);
  expect(engine).toHaveBeenCalledTimes(2);
});

it('checks Kotatsu pagination and rejects a different edition in the chapter list',async()=>{
  const row=(await matchInventory([])).sources[1];
  engine.mockResolvedValueOnce({...catalogue,nextPage:3});
  const result=await searchMatch(row,entry.title,2);
  expect(result.hasNextPage).toBe(true);
  expect(result.mangas[0].page).toBe(2);
  engine.mockResolvedValueOnce(inventory).mockResolvedValueOnce(catalogue).mockResolvedValueOnce({title,chapters:[{identity:{kind:'chapter',engine:manga.engine,id:'FIXTURE_A:99:1'}}],saved:false});
  await expect(reviewKotatsu(row,entry.title,manga.id,2)).rejects.toThrow();
  expect(readChoice(entry)).toBeNull();
});

it('keeps other engines usable when the Mihon inventory is incomplete',async()=>{
  native.mockReset().mockResolvedValueOnce({complete:false,nodes:[pepper]});
  const result=await matchInventory(['en']);
  expect(result.unavailable).toEqual(['Mihon']);
  expect(result.sources.map(s=>s.id)).toEqual(['kotatsu:FIXTURE_A','aidoku:community:en.fixture']);
  expect(engine).toHaveBeenCalledTimes(1);
});

it('does not reopen an edition removed from the native library',async()=>{
  const row=(await matchInventory([])).sources[1];
  storeChoice(entry,row,manga.id);
  engine.mockResolvedValueOnce(inventory).mockResolvedValueOnce({engine:manga.engine,items:[{identity:manga,inLibrary:false}]});
  await expect(savedKotatsu(readChoice(entry)!)).rejects.toThrow();
  expect(readChoice({...entry,key:'anilist:501'})).toBeNull();
});

it('never promotes an unreviewed Pepper package to ordinary numeric search',async()=>{
  native.mockReset().mockResolvedValueOnce({complete:true,nodes:[{...pepper,nativeScancoreScope:undefined}]});
  expect((await matchInventory([])).sources.some(s=>s.id===SCANCORE_SOURCE_ID)).toBe(false);
  expect(native).toHaveBeenCalledTimes(1);
});
