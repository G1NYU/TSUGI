import { useState } from 'react';
import musicCassette from '@/assets/design/resume/music-orange-blue-cassette.webp';
import ebookHardback from '@/assets/design/resume/ebook-hardback.webp';
import lightNovelPaperback from '@/assets/design/resume/light-novel-paperback.webp';
import mangaVolume from '@/assets/design/resume/manga-volume.webp';
import { TsugiIcon } from '@/components/tsugi-icons';
import type { ResumeTarget } from '@/lib/up-next';

const illustrations: Partial<Record<ResumeTarget['kind'], string>> = {
  music: musicCassette,
  book: ebookHardback,
  novel: lightNovelPaperback,
  manga: mangaVolume,
};

/** The shared thumbnail fallback. Real covers and hero art are handled upstream. */
export function ResumeFallbackArt({kind}:{kind:ResumeTarget['kind']}) {
  const [unavailable, setUnavailable] = useState<string>();
  const art = illustrations[kind];
  if (art && unavailable !== art) {
    return <img src={art} alt="" decoding="async" loading="lazy"
      data-ui="resume-fallback-art" data-kind={kind} onError={() => setUnavailable(art)}/>;
  }
  return <TsugiIcon name={kind==='watch'?'video':kind==='music'?'music':'book'}
    data-ui="resume-fallback-icon" data-kind={kind} aria-hidden="true"/>;
}
