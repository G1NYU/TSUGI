import React from 'react';
import { BrushBook } from '@/components/tsugi-icons';
import { storedMap } from '@/lib/storage';
import { lookupImportedMangaMetadata, lookupImportedAniListMetadata, lookupDeferredMangaMetadata, trustedLibraryCover, type ImportedMangaMetadata } from './series-artwork';
import type { ImportedLibraryTitle } from './library-items';
import { savedCatalogueCover, rememberCatalogueCover } from './catalogue-cover-store';

const cache = storedMap<ImportedMangaMetadata>('tsugi-imported-manga-artwork-v1', 250);
const misses = new Map<string, number>();
let tail: Promise<unknown> = Promise.resolve();
function cached(id: string): ImportedMangaMetadata | undefined {
  const value = cache.get(id) ?? (id.startsWith('mal:') ? cache.get(id.slice(4)) : undefined);
  if (!value || typeof value !== 'object') return;
  const cover = trustedLibraryCover(value.cover);
  const description = typeof value.description === 'string' ? value.description.slice(0, 1600) : undefined;
  const author = typeof value.author === 'string' ? value.author.slice(0, 200) : undefined;
  const aliases=Array.isArray(value.aliases)?value.aliases.filter(name=>typeof name==='string'&&name.length>0&&name.length<=200&&!/[\u0000-\u001f\u007f-\u009f]/u.test(name)).slice(0,8):undefined;
  if (cover || description || author || aliases?.length) return { cover, description, author, aliases };
}
/** A bounded visible page queues only its intersecting cards. Imported
 * progress, source identifiers and account data never enter metadata calls. */
function resolve(entry: ImportedLibraryTitle, signal: AbortSignal) {
  const known = cached(entry.key);
  if (known || signal.aborted || (misses.get(entry.key) ?? 0) > Date.now()) return Promise.resolve(known);
  const work = tail.then(async () => {
    if (signal.aborted) return;
    const saved = cached(entry.key);
    if (saved) return saved;
    const value = entry.anilist?await lookupImportedAniListMetadata(entry.anilist.anilistId,entry.title,signal,entry.anilist.malId):entry.mal?await lookupImportedMangaMetadata(entry.mal.malId,entry.title,signal):entry.deferred?await lookupDeferredMangaMetadata(entry.title,signal):undefined;
    if (signal.aborted) return;
    if (value) cache.set(entry.key, value);
    else {
      misses.set(entry.key, Date.now() + 5 * 60_000);
      while (misses.size > 250) misses.delete(misses.keys().next().value!);
    }
    return value;
  });
  tail = work.catch(() => undefined);
  return work;
}
export function useImportedMangaMetadata(entry: ImportedLibraryTitle|undefined, active: boolean, target?: React.RefObject<HTMLDivElement | null>) {
  const [metadata, setMetadata] = React.useState(() => entry?cached(entry.key):undefined);
  React.useEffect(() => {
    const known = entry?cached(entry.key):undefined;
    setMetadata(known);
    if (!entry || !active || known) return;
    const controller = new AbortController();
    const load = () => { void resolve(entry, controller.signal).then(result => {
      if (!controller.signal.aborted && result) setMetadata(result);
    }).catch(() => undefined); };
    const node = target?.current;
    if (!target) { load(); return () => controller.abort(); }
    if (!node) return;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(item => item.isIntersecting)) return;
      observer.disconnect(); load();
    }, { rootMargin: '160px' });
    observer.observe(node);
    return () => { controller.abort(); observer.disconnect(); };
  }, [entry?.key, entry?.title, entry?.anilist?.anilistId, active, target]);
  return metadata;
}
function catalogueKeys(entry:ImportedLibraryTitle){
  return [...new Set([entry.key,...(entry.mal?['mal:'+entry.mal.malId]:[]),...(entry.anilist?['anilist:'+entry.anilist.anilistId]:[])])];
}
/** Shared selection for linked and unlinked covers. The persisted decoded
 * catalogue reference wins over refreshed metadata or an extension thumbnail. */
export function useCatalogueJacket(entry:ImportedLibraryTitle|undefined,active:boolean,target:React.RefObject<HTMLDivElement|null>,metadata?:ImportedMangaMetadata){
  const key=entry?.key??'';
  const [saved,setSaved]=React.useState<{key:string;url?:string;ready:boolean}>({key:'',ready:false});
  const [broken,setBroken]=React.useState<{key:string;urls:string[]}>({key:'',urls:[]});
  const savedReady=!entry||saved.key===key&&saved.ready;
  const remembered=saved.key===key?saved.url:undefined;
  const excluded=broken.key===key?broken.urls:[];
  const usable=(value:unknown)=>{const candidate=trustedLibraryCover(value);return !!candidate&&!excluded.includes(candidate);};
  const found=useImportedMangaMetadata(entry,active&&savedReady&&!usable(remembered)&&!usable(metadata?.cover)&&!usable(entry?.anilist?.cover),target);
  React.useEffect(()=>{
    if(!entry||!active)return;
    let cancelled=false;
    const node=target.current;
    if(!node)return;
    const observer=new IntersectionObserver(rows=>{
      if(!rows.some(row=>row.isIntersecting))return;
      observer.disconnect();
      void savedCatalogueCover(catalogueKeys(entry)).then(url=>{if(!cancelled)setSaved({key,url,ready:true});});
    },{rootMargin:'160px'});
    observer.observe(node);
    return()=>{cancelled=true;observer.disconnect();};
  },[key,entry?.mal?.malId,entry?.anilist?.anilistId,active,target]);
  const candidates=[remembered,metadata?.cover,found?.cover,entry?.anilist?.cover].map(trustedLibraryCover);
  const url=entry&&savedReady?candidates.find(value=>value&&!excluded.includes(value)):undefined;
  return {url,pending:!!entry&&active&&!savedReady,
    loaded:()=>{if(entry&&url){void rememberCatalogueCover(entry.key,url,remembered&&excluded.includes(remembered)?remembered:undefined);}},
    failed:()=>{if(!entry||!url)return;setBroken(previous=>({key,urls:[...new Set([...(previous.key===key?previous.urls:[]),url])]}));}};
}
export function ImportedMangaCover({ entry, active, metadata }: { entry: ImportedLibraryTitle; active: boolean; metadata?: ImportedMangaMetadata }) {
  const target = React.useRef<HTMLDivElement>(null);
  const jacket=useCatalogueJacket(entry,active||!!metadata,target,metadata);
  return <div ref={target} className="tsugi-manga-cover">{jacket.url ? <img key={jacket.url} src={jacket.url} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" data-cover-origin="metadata" onLoad={jacket.loaded} onError={jacket.failed} /> : <span className="yomi-cover-fallback" aria-hidden="true"><BrushBook/><span>{entry.title}</span></span>}</div>;
}
