import { useEffect, useState } from 'react';
import { Trans } from '@lingui/react/macro';
import { loadLightNovels, type LightNovel } from './light-novel-library';
import { installedNovelSources, type InstalledNovelSource } from './lnreader-actions';
import { readNovelSourceLinks, type NovelSourceLink } from './lnreader-links';
import { supportsNovelSources } from './lnreader-native';
import { LNSourceCover } from './light-novel-extensions';
import { NovelCover } from './light-novel-cover';
import { NovelHeroArtwork } from './novel-hero-artwork';
import type { ReaderProjection } from './series-backdrop';

export type RoomNovel = { row: LightNovel; link?: NovelSourceLink; source?: InstalledNovelSource };
export function useReadingRoomNovels(active:boolean) {
  const [rows,setRows]=useState<RoomNovel[]>([]);
  useEffect(()=>{
    if(!active)return;
    let live=true;
    async function reload() {
      try {
        const {entries}=loadLightNovels(localStorage);
        const links=readNovelSourceLinks();
        const sources=supportsNovelSources()?await installedNovelSources().catch(()=>[]):[];
        if(!live)return;
        setRows([...entries].sort((a,b)=>b.updatedAt-a.updatedAt).slice(0,12).map(row=>{
          const link=links.get(row.id);
          return {row,link,source:sources.find(source=>source.sourceKey===link?.sourceKey)};
        }));
      }catch{if(live)setRows([]);}
    }
    void reload();
    window.addEventListener('storage',reload);
    return()=>{live=false;window.removeEventListener('storage',reload);};
  },[active]);
  return rows;
}
export function RoomNovelThumbnail({novel,active}: {novel:RoomNovel;active:boolean}) {
  return novel.source&&novel.link?.novel.cover
    ? <LNSourceCover source={novel.source} cover={novel.link.novel.cover} enabled={active}/>
    : <NovelCover id={novel.row.catalogue?.id}/>;
}
export function RoomNovelArtwork({novel,active}: {novel:RoomNovel;active:boolean}) {
  const canLoad=!!novel.source&&!!novel.link?.novel.cover;
  const [projection,setProjection]=useState<ReaderProjection|null>();
  return <>
    {canLoad&&novel.source&&<div className="reader-room-projection-loader">
      <LNSourceCover source={novel.source} cover={novel.link?.novel.cover} enabled={active} onProjection={setProjection}/>
    </div>}
    <NovelHeroArtwork title={novel.link?.novel.name??novel.row.title} author={novel.link?.novel.author} sourceArt={canLoad?projection:null} active={active}/>
  </>;
}
export function RoomNovelCard({novel,active,onOpen}: {novel:RoomNovel;active:boolean;onOpen():void}) {
  return <button type="button" className="tsugi-manga-card reader-room-novel-jacket" onClick={onOpen}>
    <RoomNovelThumbnail novel={novel} active={active}/>
    <span className="tsugi-manga-title"><bdi>{novel.row.title}</bdi></span><small><Trans>Light novel</Trans></small>
  </button>;
}
