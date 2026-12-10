import { useState } from 'react';
import musicCassette from '@/assets/design/resume/music-orange-blue-cassette.webp';
import { TsugiIcon } from '@/components/tsugi-icons';
import type { ResumeTarget } from '@/lib/up-next';

/** Only music has an illustrated fallback; leave other missing covers as media icons. */
export function ResumeFallbackArt({kind}:{kind:ResumeTarget['kind']}) {
  const [unavailable, setUnavailable] = useState(false);
  if (kind === 'music' && !unavailable) {
    return <img src={musicCassette} alt="" decoding="async" loading="lazy"
      data-ui="resume-fallback-art" data-kind="music" onError={() => setUnavailable(true)}/>;
  }
  return <TsugiIcon name={kind==='watch'?'video':kind==='music'?'music':'book'}
    data-ui="resume-fallback-icon" data-kind={kind} aria-hidden="true"/>;
}
