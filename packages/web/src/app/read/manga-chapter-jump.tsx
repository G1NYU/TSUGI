import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { chapterGroups, readerResumeChapter, type ReadingChapter } from './reader-utils';

const WINDOW_SIZE = 48;

export function MangaChapterJump<T extends ReadingChapter>({ chapters, lastChapterId, disabled, onOpen, onVersions }: {
  chapters: T[]; lastChapterId?: number; disabled: boolean; onOpen(chapter: T): void; onVersions(chapters: T[]): void;
}) {
  const groups = React.useMemo(() => chapterGroups(chapters), [chapters]);
  const saved = chapters.find(chapter => chapter.id === lastChapterId);
  const target = readerResumeChapter(chapters, lastChapterId);
  const current = target ?? saved;
  const anchor = Math.max(0, groups.findIndex(group => group.some(chapter => chapter.id === current?.id)));
  const suggested = Math.max(0, Math.min(groups.length - WINDOW_SIZE, anchor - 12));
  const [offset, setOffset] = React.useState<number | null>(null);
  const start = Math.max(0, Math.min(groups.length - WINDOW_SIZE, offset ?? suggested));
  const displayed = groups.slice(start, start + WINDOW_SIZE);
  if (!groups.length) return null;
  return <section className="manga-chapter-jump" data-ui="manga-chapter-jump" aria-label={t({ id: 'Jump to chapter', message: 'Jump to chapter' })}>
    <div className="manga-chapter-jump-heading">
      <h3><Trans id="Jump to chapter">Jump to chapter</Trans></h3>
      {groups.length > WINDOW_SIZE && <div className="manga-jump-pager">
        <button type="button" disabled={disabled || start===0} onClick={()=>setOffset(Math.max(0,start-WINDOW_SIZE))} aria-label={t({ id: 'Earlier chapters', message: 'Earlier chapters' })}>‹</button>
        <span>{start+1}–{start+displayed.length} / {groups.length}</span>
        <button type="button" disabled={disabled || start+displayed.length===groups.length} onClick={()=>setOffset(Math.min(groups.length-WINDOW_SIZE,start+WINDOW_SIZE))} aria-label={t({ id: 'Later chapters', message: 'Later chapters' })}>›</button>
      </div>}
    </div>
    <div className="manga-chapter-jump-grid">
      {displayed.map(group => {
        const first=group[0], selected=group.some(chapter=>chapter.id===current?.id);
        const exact=group.length===1 ? first : undefined;
        const label=Number.isFinite(first.chapterNumber)&&first.chapterNumber!>0 ? String(first.chapterNumber) : first.name;
        const name=first.name;
        return <button key={first.id} type="button" disabled={disabled} data-current={selected||undefined} data-read={group.some(chapter=>chapter.isRead)||undefined}
          data-chapter-jump-id={first.id} aria-current={selected?'location':undefined}
          aria-label={exact?t({id:'Jump to {name}',message:`Jump to ${name}`}):t({id:'Choose a release for {name}',message:`Choose a release for ${name}`})}
          title={name} onClick={()=>exact?onOpen(exact):onVersions(group)}>{label}{group.length>1&&<span className="manga-jump-versions" aria-hidden>·</span>}</button>;
      })}
    </div>
  </section>;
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
