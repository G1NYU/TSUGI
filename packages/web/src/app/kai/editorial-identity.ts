import type { BaseItemDto, BaseItemDtoQueryResult } from '@/lib/jellyfin/types';
import type { CatalogPage } from '@/lib/hosts/shell/stremio';

export type EditorialItem = CatalogPage['items'][number];
type Identity = Pick<EditorialItem,'id'|'imdbId'|'identities'|'mediaType'>;

// Only exact, public provider identifiers can select a server item. A title
// string is a search suggestion, never a playable identity.
export function editorialProviderIds(item:Identity):Map<string,string> | null {
  const identities=new Map<string,string>();
  const providers:Record<string,string>={mal:'myanimelist',kitsu:'kitsu',anilist:'anilist',anidb:'anidb',tmdb:'tmdb',tvdb:'tvdb',simkl:'simkl'};
  const expected=editorialType(item);
  for(const id of [item.id,item.imdbId,...(item.identities??[])]){
    if(!id)continue;
    let key:string|undefined,value:string|undefined;
    if(/^tt\d{1,12}$/.test(id)){key='imdb';value=id;}
    else{
      const match=/^(mal|kitsu|anilist|anidb|tmdb|tvdb|simkl):(?:(movie|tv):)?([1-9]\d{0,11})$/.exec(id);
      // eslint-disable-next-line lingui/no-unlocalized-strings -- Exact Jellyfin item-type enums.
      if(!match||match[2]&&(match[1]!=='tmdb'||(match[2]==='movie'?'Movie':'Series')!==expected))continue;
      key=providers[match[1]];value=match[3];
    }
    if(!key||!value)continue;
    const previous=identities.get(key);
    if(previous&&previous!==value)return null;
    identities.set(key,value);
  }
  return identities;
}
export function editorialType(item:Pick<EditorialItem,'mediaType'>):'Movie'|'Series' {
  return item.mediaType==='movie'||item.mediaType==='anime.movie'?'Movie':'Series';
}

export function exactEditorialMatch(item:Identity,candidates:readonly BaseItemDto[]):BaseItemDto|undefined {
  const wanted=editorialProviderIds(item);
  if(!wanted?.size)return;
  const matches=new Map<string,BaseItemDto>();
  for(const candidate of candidates){
    if(candidate.Type!==editorialType(item)||!candidate.Id||!/^[a-zA-Z0-9_-]{1,128}$/.test(candidate.Id))continue;
    const ids=new Map(Object.entries(candidate.ProviderIds??{}).map(([key,value])=>[key.toLowerCase(),value]));
    let exact=false,conflict=false;
    for(const [key,value] of wanted){
      const seen=ids.get(key);
      if(seen===undefined)continue;
      if(seen!==value){conflict=true;break;}
      exact=true;
    }
    if(exact&&!conflict)matches.set(candidate.Id,candidate);
  }
  return matches.size===1?[...matches.values()][0]:undefined;
}

export type EditorialDetailPane = 'anime'|'drama';

interface DetailIdentity {
  itemId:string;
  provider:string;
  value:string;
}

/**
 * Use the canonical provider carried by each editorial catalogue, never an
 * inferred alias or title. This is the server's portable root-item ID wire
 * format (core/src/jellyfin/ids.ts: tryPack): a1, kind/provider, media type,
 * six-byte numeric ID, absent season and episode, three reserved zero bytes.
 */
export function editorialDetailIdentity(item:Identity,pane:EditorialDetailPane):DetailIdentity|undefined {
  const identities=editorialProviderIds(item);
  if(!identities?.size)return;
  const movie=item.mediaType==='movie'||item.mediaType==='anime.movie';
  if(!movie&&item.mediaType!=='series'&&item.mediaType!=='anime.series')return;
  const primary=pane==='anime'
    ? /^mal:([1-9]\d{0,9})$/.exec(item.id)
    : /^tmdb:(movie|tv):([1-9]\d{0,9})$/.exec(item.id);
  if(!primary)return;
  if(pane==='drama'&&(primary[1]==='movie')!==movie)return;
  const provider=pane==='anime'?'myanimelist':'tmdb';
  const value=primary[pane==='anime'?1:2];
  const numeric=Number(value);
  if(numeric>(pane==='anime'?2147483647:0xffffffff)||identities.get(provider)!==value)return;
  const kind=movie?'1':'2';
  const providerCode=pane==='anime'?'5':'2';
  const media=pane==='anime'?'03':movie?'01':'02';
  return {itemId:'a1'+kind+providerCode+media+numeric.toString(16).padStart(12,'0')+'ffffffff000000',provider,value};
}

/** Refuse absent/ambiguous/wrong metadata even if a server echoes the ID. */
export function exactEditorialDetail(item:Identity,target:DetailIdentity,result:BaseItemDtoQueryResult):BaseItemDto|undefined {
  const candidates=result.Items??[];
  if(candidates.length!==1||(result.TotalRecordCount??1)!==1)return;
  const candidate=candidates[0];
  if(candidate.Id!==target.itemId||(candidate as {aiostreams?:{noMeta?:boolean}}).aiostreams?.noMeta)return;
  const providerIds=Object.entries(candidate.ProviderIds??{});
  const expected=editorialProviderIds(item);
  if(!expected||providerIds.some(([key,value])=>expected.has(key.toLowerCase())&&expected.get(key.toLowerCase())!==value))return;
  const directIds=providerIds.filter(([key])=>key.toLowerCase()===target.provider);
  if(directIds.length!==1||directIds[0][1]!==target.value)return;
  return exactEditorialMatch(item,[candidate]);
}
