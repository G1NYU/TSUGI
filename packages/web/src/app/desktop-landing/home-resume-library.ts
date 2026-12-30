import React from 'react';
import { t } from '@lingui/core/macro';
import { listBooks } from '@/app/read/book-library';
import { bookCoverUrl } from '@/app/read/book-metadata';
import { loadLightNovels } from '@/app/read/light-novel-library';
import { readNovelSourceLinks } from '@/app/read/lnreader-links';
import { canFetchNovelURL, installedNovelSources, sourceCoverBlob } from '@/app/read/lnreader-actions';
import { supportsNovelSources } from '@/app/read/lnreader-native';
import { listNovelDownloads } from '@/app/read/novel-chapter-storage';
import { exactNovelResume, findNovelResumeRoute, novelResumeFingerprint } from '@/app/read/novel-resume';
import { moviesEntryArea, readStreamingDestination, useDesktopArea } from '@/lib/desktop-area';
import { peekReaderCover, readRequest } from '@/lib/hosts/shell/reading';
import { publicAddonPoster } from '@/lib/hosts/shell/stremio';
import { watchResumePresentation } from '@/lib/hosts/shell/watch-presentation';
import { currentServer } from '@/lib/jellyfin/servers';
import { readMusicSources } from '@/lib/music/connections';
import { floatingArtwork } from '@/lib/music/floating-player';
import { readRecentPlays } from '@/lib/music/history';
import { bookResumeRows, homeResumeRows, mangaResumeRows, musicResumeRows, orderedResumeRows, resumeKey, upNextRows, type ResumeRow } from '@/lib/up-next';
import { useWatchResume } from './home-continue-watching';
import { currentAioResumeAccount, useHomeAioResume } from './home-aio-resume';
import { kaiAppearanceProfile } from '@/components/shell/watch-preferences';
import { normalizeHomeResumePriority, type HomeResumePriority } from '@/lib/up-next';
import { storedMap } from '@/lib/storage';
import { useWorkspaceScope } from '@/lib/workspace-navigation-memory';
const homePriorities=storedMap<HomeResumePriority>('tsugi-home-priorities-v1',20);

type Status = 'idle' | 'loading' | 'ready' | 'error';
type MediaArt = {url?:string;cover?:Blob;load?:(signal:AbortSignal)=>Promise<Blob>};
type Result = {status:Status;rows:ResumeRow[];art?: Map<string,MediaArt>};
const empty:Result={status:'idle',rows:[]};
const initial=(available:boolean):Result=>available?{status:'loading',rows:[]}:empty;
// Dismissal is intentionally separate from progress and only lasts this session.
const dismissed=new Set<string>();

export function resumeMediaLabel(row:ResumeRow) {
  switch(row.target.kind){
    case 'book': return row.format==='pdf'?t`PDF`:t`EPUB`;
    case 'manga': return t`Manga`;
    case 'novel': return t`Light Novel`;
    case 'watch': return t`Movies & TV`;
    case 'aio': return t`AIOStreams`;
    case 'music': return t`Music`;
  }
}

export function useHomeResumeLibrary(enabled:boolean,profileId?:number){
  const actions=useDesktopArea();
  const [books,setBooks]=React.useState<Result>(empty);
  const [manga,setManga]=React.useState<Result>(empty);
  const [novels,setNovels]=React.useState<Result>(empty);
  const [revision,setRevision]=React.useState(0);
  const browseScope=useWorkspaceScope(),previousScope=React.useRef(browseScope);
  const [hidden,setHidden]=React.useState(()=>new Set(dismissed));
  const destination=readStreamingDestination();
  const watchPreferred=moviesEntryArea(!!currentServer(),!!actions?.openWatchPane,destination)==='watch';
  const {confirmed:watchProfile,row:watchRow}=useWatchResume(profileId,enabled&&watchPreferred,revision);
  const aio=useHomeAioResume(enabled,revision);
  const canBooks=!!actions?.openBooks,canManga=!!actions?.readerReady&&!!actions.openManga,canNovels=!!actions?.openLightNovels&&supportsNovelSources();
  const music=actions?.musicResumeRows;
  const recent=React.useMemo(()=>enabled?readRecentPlays():[],[enabled,music,revision]);
  const musicRows=React.useMemo(()=>orderedResumeRows([...(music??[]),...musicResumeRows(recent,readMusicSources().map(source=>source.id))]),[music,recent]);
  React.useEffect(()=>{
    if(!enabled)return;
    let active=true;
    const retain=browseScope!==null&&browseScope===previousScope.current;
    previousScope.current=browseScope;
    const loading=(old:Result,available:boolean):Result=>retain&&available?{...old,status:'loading'}:initial(available);
    const failed=(old:Result):Result=>retain?{...old,status:'error'}:{status:'error',rows:[]};
    setBooks(old=>loading(old,canBooks));setManga(old=>loading(old,canManga));setNovels(old=>loading(old,canNovels));
    if(canBooks)void listBooks().then(value=>{
      if(!active)return;
      const rows=bookResumeRows(value),art=new Map<string,MediaArt>();
      for(const row of rows){
        if(row.target.kind!=='book')continue;
        const id=row.target.id,book=value.find(item=>item.id===id);
        if(book)art.set(resumeKey(row.target),book.customCover instanceof Blob?{cover:book.customCover}:{url:bookCoverUrl(book.metadata),cover:book.cover instanceof Blob?book.cover:undefined});
      }
      setBooks({status:'ready',rows,art});
    }).catch(()=>{if(active)setBooks(failed);});
    if(canManga)void readRequest<unknown>({kind:'history',home:true}).then(value=>{
      if(active)setManga({status:'ready',rows:mangaResumeRows(value)});
    }).catch(()=>{if(active)setManga(failed);});
    if(canNovels)void (async()=>{
      const entries=loadLightNovels(localStorage).entries,links=readNovelSourceLinks();
      if(!entries.some(entry=>exactNovelResume(entry,links.get(entry.id)))){if(active)setNovels({status:'ready',rows:[]});return;}
      const [sourceResult,downloadResult]=await Promise.allSettled([installedNovelSources(),listNovelDownloads()]);
      const sources=sourceResult.status==='fulfilled'?sourceResult.value:[],copies=downloadResult.status==='fulfilled'?downloadResult.value:[];
      const art=new Map<string,MediaArt>();
      const rows=entries.flatMap((entry):ResumeRow[]=>{
        const link=links.get(entry.id);
        if(!link||!exactNovelResume(entry,link))return [];
        const {source,offline}=findNovelResumeRoute(link,sources,copies,canFetchNovelURL);
        const row:ResumeRow={target:{kind:'novel',id:entry.id,fingerprint:novelResumeFingerprint(link),offline:!!offline},title:entry.title,
          subtitle:link.chapterName??'',at:entry.updatedAt,available:!!(source||offline)};
        const url=publicAddonPoster(link.novel.cover);
        const cover=link.novel.cover;
        if(url||source&&cover)art.set(resumeKey(row.target),{url,load:source&&cover?(signal)=>sourceCoverBlob(source,cover,signal):undefined});
        return [row];
      });
      if(active)setNovels({status:'ready',rows,art});
    })().catch(()=>{if(active)setNovels(failed);});
    return()=>{active=false;};
  },[enabled,revision,canBooks,canManga,canNovels,browseScope]);
  const rows=upNextRows([...aio.rows,...books.rows,...manga.rows,...novels.rows,...musicRows].filter(row=>!hidden.has(resumeKey(row.target))));
  const progress=watchRow?.progress;
  const watchEntry:ResumeRow|undefined=watchRow&&progress&&watchProfile!==undefined?{
    target:{kind:'watch',profileId:watchProfile,mediaType:progress.mediaType,itemId:progress.itemId,videoId:progress.videoId},
    title:progress.title,subtitle:progress.episodeTitle??'',at:watchRow.updatedAt,available:true,
    progress:(watchResumePresentation(progress).percent??0)/100,
  }:undefined;
  // Only persist a local default or a confirmed unlocked account's preference.
  // The key is a digest, never the server URL, profile name or token.
  const account=currentAioResumeAccount();
  const scope=account&&aio.accountVerified?kaiAppearanceProfile(account.base,account.userId):watchProfile!==undefined?'watch:'+watchProfile:!currentServer()?'local':null;
  const [priorityChoice,setPriorityChoice]=React.useState<{scope:string;value:HomeResumePriority}>();
  const priority=scope?(priorityChoice?.scope===scope?priorityChoice.value:normalizeHomeResumePriority(homePriorities.get(scope))):'automatic';
  const setPriority=(value:HomeResumePriority)=>{
    const current=currentAioResumeAccount();
    if(!scope||account&&(current?.base!==account.base||current.userId!==account.userId||current.token!==account.token))return;
    const next=normalizeHomeResumePriority(value);
    homePriorities.set(scope,next==='automatic'?undefined:next);
    setPriorityChoice({scope,value:next});
  };
  const home=homeResumeRows([...rows,...(watchEntry?[watchEntry]:[])],priority);
  const artFor=(row:ResumeRow):MediaArt|undefined=>{
    if(row.target.kind==='aio')return aio.art.get(resumeKey(row.target));
    if(row.target.kind==='music'){
      const {sourceId,trackId}=row.target,play=recent.find(item=>item.sourceId===sourceId&&item.track.id===trackId);
      const url=floatingArtwork(play?.albumCover)??floatingArtwork(play?.track.artworkURL);
      return url?{url}:undefined;
    }
    if(row.target.kind==='manga'){
      const cover=peekReaderCover(row.target.mangaId);
      return cover?{cover}:undefined;
    }
    const key=resumeKey(row.target);
    return books.art?.get(key)??novels.art?.get(key);
  };
  return {rows,home,priority,setPriority,priorityAvailable:scope!==null,watchRow,watchProfile,canManga,artFor,booksStatus:books.status,mangaStatus:manga.status,novelsStatus:novels.status,aioStatus:aio.status,hiddenCount:hidden.size,
    refresh:()=>setRevision(value=>value+1),
    hide:(row:ResumeRow)=>{
      const key=resumeKey(row.target);
      if(dismissed.size>=100)dismissed.delete(dismissed.values().next().value!);
      dismissed.add(key);setHidden(new Set(dismissed));
    },
    resetHidden:()=>{dismissed.clear();setHidden(new Set());},
  };
}
