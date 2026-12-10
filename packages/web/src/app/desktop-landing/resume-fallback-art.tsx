import { TsugiIcon } from '@/components/tsugi-icons';
import type { ResumeTarget } from '@/lib/up-next';

/** Identify the media type without substituting artwork for a missing cover. */
export function ResumeFallbackArt({kind}:{kind:ResumeTarget['kind']}) {
  return <TsugiIcon name={kind==='watch'?'video':kind==='music'?'music':'book'}
    data-ui="resume-fallback-icon" data-kind={kind} aria-hidden="true"/>;
}
