/** Publication metadata only. Keep the provider's claims and score scale
 * attached: these are never source chapter counts or personal tracker scores. */
export type ReaderMetadataProvider='anilist'|'mal'|'mangabaka';
export type ReaderSeriesMetadata={
  provider:ReaderMetadataProvider; id:string; page:string; format?:string;
  status?:string; year?:number; origin?:string; publicationChapters?:number; publicationVolumes?:number;
  rating?:{value:number;scale:10|100;votes?:number}; aliases:string[];
  staff:{name:string;role?:string}[]; themes:string[]; serializations:string[];
  related:{title:string;relation:string;page:string}[];
};
const object=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
const array=(value:unknown):unknown[]=>Array.isArray(value)?value:[];
const label=(v:unknown):string|undefined=>typeof v==='string'&&v.trim().length>0&&v.length<=250&&!/[\u0000-\u001f\u007f-\u009f]/u.test(v)?v.trim():undefined;
const labels=(v:unknown[])=>[...new Set(v.map(label).filter((x):x is string=>!!x))].slice(0,30);
const number=(v:unknown,max:number):number|undefined=>typeof v==='number'&&Number.isFinite(v)&&v>0&&v<=max?v:undefined;
const year=(v:unknown)=>typeof v==='number'&&Number.isInteger(v)&&v>=1800&&v<=2100?v:undefined;
const status=(v:unknown,allowed:readonly string[])=>typeof v==='string'&&allowed.includes(v)?v:undefined;
const id=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0&&v<=2147483647?String(v):undefined;
const staff=(raw:unknown[],parse:(row:Record<string,unknown>)=>{name:unknown;role?:unknown})=>raw.slice(0,30).flatMap(value=>{const x=parse(object(value)),name=label(x.name);return name?[{name,role:label(x.role)}]:[]});

/** The caller validates the catalogue match. Never accept arbitrary URLs or
 * infer publication fields from another provider or the local library. */
export function parseReaderSeriesMetadata(provider:ReaderMetadataProvider,row:Record<string,unknown>,candidateId:string,aliases:string[]):ReaderSeriesMetadata|undefined{
  const common={provider,id:candidateId,aliases:labels(aliases),staff:[],themes:[],serializations:[],related:[]};
  if(provider==='mal'){
    const format=status(row.type,['Manga','Manhwa','Manhua','One-shot','Doujinshi']);
    if(!format||id(row.mal_id)!==candidateId||!Array.isArray(row.explicit_genres)||row.explicit_genres.length)return;
    const rating=number(row.score,10);
    return {...common,page:'https://myanimelist.net/manga/'+candidateId,format,status:status(row.status,['Finished','Publishing','Not yet published','On Hiatus','Discontinued']),
      year:year(object(object(object(row.published).prop).from).year),publicationChapters:number(row.chapters,100000),publicationVolumes:number(row.volumes,100000),
      rating:rating===undefined?undefined:{value:rating,scale:10,votes:number(row.scored_by,100_000_000)},
      staff:staff(array(row.authors),v=>({name:v.name,role:v.role})),themes:labels([...array(row.genres),...array(row.themes),...array(row.demographics)].map(v=>object(v).name)),
      serializations:labels(array(row.serializations).map(v=>object(v).name))};
  }
  if(provider==='anilist'){
    const format=status(row.format,['MANGA','ONE_SHOT']);
    if(!format||id(row.id)!==candidateId||row.type!=='MANGA'||row.isAdult!==false)return;
    const rating=number(row.averageScore,100);
    const related=array(object(row.relations).edges).slice(0,20).flatMap(raw=>{
      const edge=object(raw),node=object(edge.node),title=label(object(node.title).userPreferred),relation=label(edge.relationType),key=id(node.id);
      if(!key||!title||!relation||node.isAdult!==false||node.type!=='MANGA'||!['MANGA','ONE_SHOT','NOVEL'].includes(String(node.format)))return [];
      return [{title,relation,page:'https://anilist.co/manga/'+key}];
    });
    return {...common,page:'https://anilist.co/manga/'+candidateId,format,status:status(row.status,['FINISHED','RELEASING','NOT_YET_RELEASED','CANCELLED','HIATUS']),year:year(object(row.startDate).year),
      origin:typeof row.countryOfOrigin==='string'&&/^[A-Z]{2}$/.test(row.countryOfOrigin)?row.countryOfOrigin:undefined,
      publicationChapters:number(row.chapters,100000),publicationVolumes:number(row.volumes,100000),rating:rating===undefined?undefined:{value:rating,scale:100},
      staff:staff(array(object(row.staff).edges),v=>({name:object(object(v.node).name).full,role:v.role})),
      themes:labels([...array(row.genres),...array(row.tags).map(object).filter(tag=>tag.isAdult===false&&tag.isMediaSpoiler===false&&tag.isGeneralSpoiler===false).map(tag=>tag.name)]),related};
  }
  // Existing v1 search, not unverified beta v2 fields or a guessed score scale.
  const format=status(row.type,['manga','manhwa','manhua','oel']);
  if(!format||row.state!=='active'||row.content_rating!=='safe'||String(row.id)!==candidateId)return;
  return {...common,page:'https://mangabaka.org/'+format+'/'+candidateId,format,
    staff:[...labels(array(row.authors)).map(name=>({name,role:'Author'})),...labels(array(row.artists)).map(name=>({name,role:'Art'}))]};
}
