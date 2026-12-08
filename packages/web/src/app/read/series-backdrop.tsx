import React from 'react';
import { Trans } from '@lingui/react/macro';
import { useExternalArtworkEnabled, setExternalArtworkEnabled } from '@/components/landscape-decoration';
import { lookupSeriesArtwork, type SeriesArtwork, type SeriesArtworkIdentity } from './series-artwork';

export type ReaderProjection = {url:string;kind:'banner'|'cover';provider:'source'|'custom'|'catalogue';page?:undefined};
type DisplayArtwork=SeriesArtwork|ReaderProjection;
const FALLBACK='/design/yomi/hero-torii.webp';

export function SeriesBackdrop({identity,sourceCover,active,featured=false,titleProjection=false,selectedCover}:{
  identity:SeriesArtworkIdentity;sourceCover:string;active:boolean;featured?:boolean;
  titleProjection?:boolean;selectedCover?:ReaderProjection|null;
}){
  const external=useExternalArtworkEnabled();
  const [images,setImages]=React.useState<SeriesArtwork[]>([]);
  const [ready,setReady]=React.useState('');
  const [failed,setFailed]=React.useState<string[]>([]);
  const title=identity.title,author=identity.author,artist=identity.artist;
  React.useEffect(()=>{
    if(!active||!external||(titleProjection&&selectedCover!==null))return;
    const controller=new AbortController();
    void lookupSeriesArtwork({title,author,artist},controller.signal).then(result=>{
      if(!controller.signal.aborted)setImages(result);
    });
    return ()=>controller.abort();
  },[active,external,title,author,artist,titleProjection,selectedCover]);
  const candidates:DisplayArtwork[]=titleProjection
    ? selectedCover?[selectedCover]:external&&selectedCover===null?images:[]
    : [...(external?images:[]),...(sourceCover.startsWith('blob:')?[{url:sourceCover,kind:'cover' as const,provider:'source' as const}]:[])];
  const selected=candidates.find(item=>!failed.includes(item.url));
  const selectedUrl=selected?.url??'';
  const loaded=!!selectedUrl&&ready===selectedUrl;
  React.useEffect(()=>{
    if(!active||!selectedUrl||loaded)return;
    const timeout=setTimeout(()=>setFailed(previous=>previous.includes(selectedUrl)?previous:[...previous,selectedUrl]),6000);
    return ()=>clearTimeout(timeout);
  },[active,selectedUrl,loaded]);
  function reject(){if(selectedUrl)setFailed(previous=>previous.includes(selectedUrl)?previous:[...previous,selectedUrl]);}
  const providerName=selected?.provider==='mangabaka'?<Trans id="MangaBaka">MangaBaka</Trans>:selected?.provider==='anilist'?<Trans>AniList</Trans>:selected?.provider==='kitsu'?<Trans>Kitsu</Trans>:selected?.provider==='jikan'?<Trans>MyAnimeList</Trans>:selected?.provider==='open-library'?<Trans>Open Library</Trans>:selected?.provider==='custom'?<Trans>Custom cover</Trans>:selected?.provider==='catalogue'?<Trans>Library cover</Trans>:<Trans>Source cover</Trans>;
  return <>
    <div className={'tsugi-hero-artwork yomi-series-backdrop'+(featured?' tsugi-spotlight-backdrop':'')} aria-hidden="true" data-ui="series-backdrop"
      data-artwork-provider={loaded?selected?.provider:'local'} data-artwork-kind={loaded?selected?.kind:'fallback'}>
      {!titleProjection&&<img className="tsugi-design-illustration" src={FALLBACK} alt=""/>}
      {selected&&<img key={selected.url} className="yomi-series-matched-art" src={selected.url} alt="" referrerPolicy="no-referrer"
        data-artwork-kind={selected.kind} style={{opacity:loaded?1:0}} onError={reject} onLoad={event=>{
          const {naturalWidth:w,naturalHeight:h}=event.currentTarget;
          if(w<2||h<2||(selected.kind==='banner'&&(w<400||h<150||w/h<1.2))){reject();return;}
          setReady(selected.url);
        }}/>}
    </div>
    <div className="tsugi-landscape-credit" data-ui="series-artwork-controls">
      {loaded?selected?.page?<a href={selected.page} target="_blank" rel="noopener noreferrer">{providerName}</a>:<span>{providerName}</span>:!titleProjection&&<span><Trans>Local fallback</Trans></span>}
      {external?<button type="button" onClick={()=>setExternalArtworkEnabled(false)}><Trans>Use source or local artwork</Trans></button>:<button type="button" onClick={()=>setExternalArtworkEnabled(true)}><Trans>Find title artwork</Trans></button>}
    </div>
  </>;
}
