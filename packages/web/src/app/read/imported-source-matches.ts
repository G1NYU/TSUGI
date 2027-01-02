import type { EngineCatalogue, EngineDetails, EngineSaved, EngineSource, EngineSourceInventory, EngineTitle, ReaderIdentity } from '@/lib/hosts/shell/reader-engines';
import { readEngineRequest, readRequest } from '@/lib/hosts/shell/reading';
import { sourceId } from '@/lib/backup/mal-manga';
import { aidokuMatchCandidates } from './aidoku-source-directory';
import { belongsToManga, checkedRedoInventory, checkedRedoResults, REDO_GLOBAL_LIMIT } from './redo-global-search';
import { currentRedoSource, readSavedRedoSources } from './redo-source-preferences';
import { nativeRedoStatuses } from './redo-source-availability';
import { readerLanguageMatches, type SourceMetadata } from './source-metadata';
import { SCANCORE_SOURCE_ID, checkedScancoreCatalogue, findReviewedScancoreSource } from './scancore-source-scope';

export type MatchSource = {id:string; name:string; lang:string; displayName?:string; redo?:EngineSource; binding?:string; aidoku?:boolean; manual?:boolean};
export type MatchTitle = {id:number|string; sourceId?:string; readerIdentity?:string; title:string; author?:string|null; inLibrary:boolean; redo?:EngineTitle;page?:number};
type Results = {mangas:MatchTitle[];hasNextPage:boolean};
const changed = () => Error('Source changed or unavailable. Reload installed sources.');

async function mihon(){
  const data=await readRequest<{nodes:SourceMetadata[];complete:boolean}>({kind:'source-inventory'});
  if(data.complete!==true||!Array.isArray(data.nodes))throw changed();
  const reviewed=findReviewedScancoreSource(data.nodes);
  return data.nodes.filter(row=>sourceId(row.id)&&(row.id===SCANCORE_SOURCE_ID?row===reviewed:row.networkPolicyVerified!==false));
}

async function kotatsu(languages:readonly string[]){
  const saved=readSavedRedoSources();
  if(!saved)throw changed();
  if(!saved.length)return [];
  const inventory=checkedRedoInventory(await readEngineRequest<EngineSourceInventory>({kind:'source-inventory',engine:'kotatsu-redo'}));
  const statuses=nativeRedoStatuses(inventory);
  let automatic=0;
  return saved.flatMap(item=>{
    const redo=currentRedoSource(inventory,item,statuses);
    if(!redo||redo.supportsSearch===false||!readerLanguageMatches(redo.lang,languages))return [];
    const manual=redo.supportsSearch!==true||statuses.get(item.id)!=='readable'||automatic>=REDO_GLOBAL_LIMIT;
    if(!manual)automatic++;
    return [{id:'kotatsu:'+item.id,name:redo.displayName||redo.name,lang:redo.lang,binding:item.binding,redo,manual}];
  });
}

export async function aidoku(languages:readonly string[]){
  return (await aidokuMatchCandidates()).filter(row=>row.languages.some(lang=>readerLanguageMatches(lang,languages)))
    .map(row=>({id:'aidoku:'+row.repository+':'+row.id,name:row.name,lang:row.languages.join(', '),binding:row.sourceBinding,aidoku:true,manual:true}));
}

export async function matchInventory(languages:readonly string[]){
  const sources:MatchSource[]=[];
  const unavailable:string[]=[];
  for(const [name,load] of [['Mihon',mihon],['Kotatsu',kotatsu],['Aidoku',aidoku]] as const){
    try{sources.push(...await load(languages));}catch{unavailable.push(name);}
  }
  return {sources,unavailable};
}

export function matchLabel(row:MatchSource){
  return [row.redo?'Kotatsu':row.aidoku?'Aidoku':'Mihon',row.displayName||row.name,row.lang].filter(Boolean).join(' · ');
}

export async function searchMatch(row:MatchSource,term:string,page:number):Promise<Results>{
  if(row.aidoku)throw changed();
  if(row.redo){
    if(!Number.isSafeInteger(page)||page<1||page>100||!readSavedRedoSources()?.some(s=>s.id===row.redo?.identity.id&&s.binding===row.binding&&s.lang===row.lang))throw changed();
    const response=await readEngineRequest<EngineCatalogue>({kind:'catalogue',source:row.redo.identity,page,mode:'search',query:term});
    const items=checkedRedoResults(response,row.redo,page);
    return {mangas:items.map(redo=>({id:redo.identity.id,title:redo.title,author:redo.authors?.join(', '),inLibrary:false,redo,page})),hasNextPage:response.nextPage!==null};
  }
  if(row.id===SCANCORE_SOURCE_ID){
    if(page!==1)throw changed();
    const result=await readRequest<Results>({kind:'catalogue',source:row.id,mode:'popular',page:1});
    if(!checkedScancoreCatalogue(result))throw changed();
    const normalized=(s:string)=>s.toLowerCase().replace(/\band\b/g,'').replace(/[^\p{L}\p{N}]/gu,'');
    const query=normalized(term);
    return {mangas:result.mangas.filter(item=>query&&normalized(item.title).includes(query)),hasNextPage:false};
  }
  const result=await readRequest<Results>({kind:'catalogue',source:row.id,mode:'search',page,query:term});
  if(!Array.isArray(result.mangas)||typeof result.hasNextPage!=='boolean')throw changed();
  return result;
}

export async function reviewKotatsu(row:MatchSource,term:string,id:string,page=1){
  const fresh=(await kotatsu([row.lang])).find(item=>item.id===row.id&&item.binding===row.binding);
  if(!fresh)throw changed();
  const title=(await searchMatch(fresh,term,page)).mangas.find(item=>item.id===id);
  if(!title?.redo)throw changed();
  const manga=title.redo.identity;
  const details=await readEngineRequest<EngineDetails>({kind:'manga',manga});
  if(details.title?.identity?.engine!==manga.engine||details.title.identity.kind!=='manga'||details.title.identity.id!==id||
     details.title.title!==title.title||typeof details.saved!=='boolean'||!Array.isArray(details.chapters)||!details.chapters.length||
     details.chapters.length>10000||details.chapters.some(c=>!belongsToManga(c?.identity,manga))||
     new Set(details.chapters.map(c=>c.identity.id)).size!==details.chapters.length)throw changed();
  return {manga:title,chapters:details.chapters,saved:details.saved};
}

export async function saveKotatsu(manga:ReaderIdentity<'manga'>){
  const result=await readEngineRequest<{identity:ReaderIdentity<'manga'>;inLibrary:boolean}>({kind:'set-library',manga,inLibrary:true});
  if(result?.identity?.engine!==manga.engine||result.identity.kind!=='manga'||result.identity.id!==manga.id||result.inLibrary!==true)throw changed();
}

type ImportedKey={key:string;title:string};
type Choice={source:string;binding:string;id?:string};
const storageKey=(entry:ImportedKey)=>'tsugi-imported-source-v1:'+JSON.stringify([entry.key,entry.title]);

export function readChoice(entry:ImportedKey):Choice|null{
  const raw=localStorage.getItem(storageKey(entry));
  if(!raw)return null;
  const value=JSON.parse(raw);
  if(!value||typeof value.source!=='string'||typeof value.binding!=='string'||!/^[a-f0-9]{64}$/.test(value.binding)||
    (value.id!==undefined&&typeof value.id!=='string'))throw changed();
  return {source:value.source,binding:value.binding,id:value.id};
}

export function storeChoice(entry:ImportedKey,row?:MatchSource,id?:string){
  const key=storageKey(entry);
  if(!row){localStorage.removeItem(key);return;}
  if(!row.binding||(!row.aidoku&&!row.redo)||!!row.redo!==!!id)throw changed();
  const raw=JSON.stringify({source:row.id,binding:row.binding,id});
  localStorage.setItem(key,raw);
  if(localStorage.getItem(key)!==raw)throw changed();
}

export async function savedKotatsu(choice:Choice){
  const row=(await kotatsu([])).find(item=>item.id===choice.source&&item.binding===choice.binding);
  if(!row||!choice.id)throw changed();
  const library=await readEngineRequest<EngineSaved>({kind:'library',engine:'kotatsu-redo'});
  if(library?.engine!=='kotatsu-redo'||!Array.isArray(library.items))throw changed();
  const matches=library.items.filter(item=>item.identity?.engine==='kotatsu-redo'&&item.identity.kind==='manga'&&
    item.identity.id===choice.id&&item.identity.id.startsWith(row.redo.identity.id+':')&&item.inLibrary===true);
  if(matches.length!==1)throw changed();
  return matches[0].identity;
}
