import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { chapterGroups, readerResumeChapter, type ReadingChapter } from './reader-utils';

import './reader-chapter-design.css';

const WINDOW_SIZE = 48;
type JumpEntry={key:string;label:string;name:string;current?:boolean;read?:boolean;locked?:boolean;versions?:boolean;open():void};

export function ChapterJumpGrid({entries,disabled,kind='manga'}:{entries:JumpEntry[];disabled:boolean;kind?:'manga'|'novel'}) {
  const anchor=Math.max(0,entries.findIndex(entry=>entry.current));
  const suggested=Math.max(0,Math.min(entries.length-WINDOW_SIZE,anchor-12));
  const [offset,setOffset]=React.useState<number|null>(null);
  const start=Math.max(0,Math.min(entries.length-WINDOW_SIZE,offset??suggested));
  const displayed=entries.slice(start,start+WINDOW_SIZE);
  if(!entries.length)return null;
  return <section className="manga-chapter-jump" data-ui={kind==='manga'?'manga-chapter-jump':'novel-chapter-jump'} aria-label={t({id:'Jump to chapter',message:'Jump to chapter'})}>
    <div className="manga-chapter-jump-heading">
      <h3><Trans id="Jump to chapter">Jump to chapter</Trans></h3>
      {entries.length>WINDOW_SIZE&&<div className="manga-jump-pager">
        <button type="button" disabled={disabled||start===0} onClick={()=>setOffset(Math.max(0,start-WINDOW_SIZE))} aria-label={t({id:'Earlier chapters',message:'Earlier chapters'})}>‹</button>
        <span>{start+1}–{start+displayed.length} / {entries.length}</span>
        <button type="button" disabled={disabled||start+displayed.length===entries.length} onClick={()=>setOffset(Math.min(entries.length-WINDOW_SIZE,start+WINDOW_SIZE))} aria-label={t({id:'Later chapters',message:'Later chapters'})}>›</button>
      </div>}
    </div>
    <div className="manga-chapter-jump-grid">
      {displayed.map(({key,label,name,current,read,locked,versions,open})=><button key={key} type="button" disabled={disabled||locked} data-current={current||undefined} data-read={read||undefined}
        data-chapter-jump-id={key} aria-current={current?'location':undefined}
        aria-label={locked?t({id:'Jump to {name}, locked by source',message:`Jump to ${name}, locked by source`}):versions?t({id:'Choose a release for {name}',message:`Choose a release for ${name}`}):t({id:'Jump to {name}',message:`Jump to ${name}`})}
        title={name} onClick={open}>{label}{versions&&<span className="manga-jump-versions" aria-hidden>·</span>}</button>)}
    </div>
  </section>;
}

export function MangaChapterJump<T extends ReadingChapter>({ chapters,lastChapterId,disabled,onOpen,onVersions }:{
  chapters:T[];lastChapterId?:number;disabled:boolean;onOpen(chapter:T):void;onVersions(chapters:T[]):void;
}) {
  const groups=React.useMemo(()=>chapterGroups(chapters),[chapters]);
  const saved=chapters.find(chapter=>chapter.id===lastChapterId);
  const current=readerResumeChapter(chapters,lastChapterId)??saved;
  const occurrences=new Map<number,number>();
  for (const [first] of groups) if (first.chapterNumber!==undefined)
    occurrences.set(first.chapterNumber,(occurrences.get(first.chapterNumber)??0)+1);
  const entries=groups.map(group=>{
    const first=group[0],exact=group.length===1;
    const number=Number.isFinite(first.chapterNumber)&&first.chapterNumber!>0?String(first.chapterNumber):undefined;
    const repeated=number!==undefined&&first.volumeNumber!==undefined&&(occurrences.get(first.chapterNumber!)??0)>1;
    return {key:String(first.id),name:first.name,label:number!==undefined?(repeated?'V'+first.volumeNumber+':'+number:number):first.name,
      current:group.some(chapter=>chapter.id===current?.id),read:group.some(chapter=>chapter.isRead),versions:!exact,
      open:()=>exact?onOpen(first):onVersions(group)};
  });
  return <ChapterJumpGrid entries={entries} disabled={disabled}/>;
}

export function MangaReadingPosition<T extends ReadingChapter>({chapters,lastChapterId}:{chapters:T[];lastChapterId?:number}) {
  const current=readerResumeChapter(chapters,lastChapterId)??chapters.find(chapter=>chapter.id===lastChapterId);
  if(!current)return null;
  const totalPages=current.pageCount;
  const position=!current.isRead&&totalPages>0?Math.max(1,Math.min(totalPages,current.lastPageRead+1)):null;
  return <div className="manga-detail-progress">
    <strong>{current.name}{position!==null&&<> · {t({id:'Page {position} of {totalPages}',message:`Page ${position} of ${totalPages}`})}</>}</strong>
    {position!==null&&<progress max={totalPages} value={position} aria-label={t({id:'Chapter progress',message:'Chapter progress'})}/>}
  </div>;
}
