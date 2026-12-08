import { useEffect, useState } from 'react';
import { Trans } from '@lingui/react/macro';
import { useExternalArtworkEnabled } from '@/components/landscape-decoration';
import { novelCatalogueUrl, searchNovelCatalogue, type NovelCatalogueResult } from './light-novel-catalogue';
import { lookupOpenLibraryArtwork } from './series-artwork';
import type { ReaderProjection } from './series-backdrop';

type Identity={title:string;author?:string};
type Art={url:string;page:string;provider:'mangabaka'|'open-library'};
const normal=(value:string)=>value.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu,'');
const authorKeys=(value:string)=>new Set(value.split(/[,;、]/u).map(normal).filter(Boolean));
export function matchNovelHeroArtwork(rows:NovelCatalogueResult[], identity:Identity, partial:boolean):Art|undefined {
  const title=normal(identity.title);
  if(!title||partial)return;
  const exact=rows.filter(row=>[row.title,row.alternate].some(name=>normal(name)===title));
  const expected=authorKeys(identity.author??'');
  const corroborated=exact.filter(row=>[...authorKeys(row.author)].some(name=>expected.has(name)));
  const match=corroborated.length===1 ? corroborated[0] : corroborated.length===0&&exact.length===1&&(!expected.size||!exact[0].author) ? exact[0] : undefined;
  if(match?.cover)return {url:match.cover.replace(/^https:\/\/cdn\.mangabaka\.org\/plain\/w240\//u,'https://cdn.mangabaka.org/plain/w960/'),page:novelCatalogueUrl(match.identity),provider:'mangabaka'};
}
const recent=new Map<string,{art?:Art;expires:number}>();
async function lookup(identity:Identity,signal:AbortSignal):Promise<Art|undefined>{
  const key=JSON.stringify([normal(identity.title),[...authorKeys(identity.author??'')].sort()]);
  const known=recent.get(key);
  if(known&&known.expires>Date.now())return known.art;
  let art:Art|undefined;
  try{
    const rows=await searchNovelCatalogue(identity.title,signal);
    art=matchNovelHeroArtwork(rows.results,identity,rows.hasMore);
  }catch{ /* Try the independent catalogue, not a random cover. */ }
  if(!art&&!signal.aborted&&identity.author){
    const row=await lookupOpenLibraryArtwork(identity,signal);
    if(row?.provider==='open-library')art={url:row.url,page:row.page,provider:row.provider};
  }
  signal.throwIfAborted();
  if(recent.size>=64)recent.delete(recent.keys().next().value!);
  recent.set(key,{art,expires:Date.now()+(art?10*60_000:90_000)});
  return art;
}

export function NovelHeroArtwork({title,author,sourceArt,active}:{title:string;author?:string;sourceArt:ReaderProjection|null|undefined;active:boolean}) {
  const enabled=useExternalArtworkEnabled();
  const [remote,setRemote]=useState<Art>();
  const [loaded,setLoaded]=useState('');
  useEffect(()=>{
    if(!active||!enabled||sourceArt!==null)return;
    const task=new AbortController();
    void lookup({title,author},task.signal).then(result=>{if(!task.signal.aborted)setRemote(result);},()=>undefined);
    return()=>task.abort();
  },[active,enabled,title,author,sourceArt]);
  const art=sourceArt || (sourceArt===null&&enabled?remote:undefined);
  const kind=sourceArt?.kind??'cover';
  const visible=!!art&&art.url===loaded;
  return <>
    <div className="reader-room-novel-projection" data-ui="novel-hero-artwork" aria-hidden="true"
      data-artwork-kind={visible?kind:'fallback'} data-artwork-provider={visible?art.provider:'neutral'}>
      {art&&<img key={art.url} className="reader-room-novel-projected" data-artwork-kind={kind}
        src={art.url} alt="" referrerPolicy="no-referrer" style={{opacity:visible?1:0}}
        onLoad={event=>{const el=event.currentTarget;if(el.naturalWidth>1&&el.naturalHeight>1)setLoaded(art.url);}}/>}
    </div>
    {visible&&(!sourceArt&&remote?<a className="tsugi-landscape-credit" href={remote.page} target="_blank" rel="noopener noreferrer">{remote.provider==='mangabaka'?<Trans>MangaBaka</Trans>:<Trans>Open Library</Trans>}</a>:<span className="tsugi-landscape-credit"><Trans>Source cover</Trans></span>)}
  </>;
}
