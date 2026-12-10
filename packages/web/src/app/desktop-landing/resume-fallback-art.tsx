import { useState } from 'react';
import { TsugiMediaIcon } from '@/components/tsugi-brand';
import type { ResumeTarget } from '@/lib/up-next';

/** Local illustrations for resume shortcuts, never a title's stored artwork. */
export function ResumeFallbackArt({kind}:{kind:ResumeTarget['kind']}) {
  const [unavailable, setUnavailable] = useState<ResumeTarget['kind']>();
  if(kind==='watch')return <TsugiMediaIcon area="video" aria-hidden/>;
  return unavailable===kind ? <TsugiMediaIcon area={kind==='music'?'music':'read'} aria-hidden/> : (
    <img key={kind} src={'/design/launch/'+kind+'-resume.webp'} alt="" decoding="async" loading="lazy"
      data-ui="resume-fallback-art" data-kind={kind} onError={() => setUnavailable(kind)}/>
  );
}
