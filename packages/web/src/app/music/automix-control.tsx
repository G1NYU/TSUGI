import { Trans } from '@lingui/react/macro';

export type AutoMixState = { enabled:boolean; onChange(enabled:boolean):void; addon?:boolean; relatedMetadata?:boolean };
export function AutoMixControl({state}:{state:AutoMixState}){
  return <div className="flex flex-wrap items-center gap-2">
    <button type="button" className="tsugi-read-action" aria-pressed={state.enabled}
      onClick={()=>state.onChange(!state.enabled)}><Trans>Automix</Trans> · {state.enabled?<Trans>On</Trans>:<Trans>Off</Trans>}</button>
    <small className="text-[--tsugi-muted]">{state.addon
      ? state.relatedMetadata
        ? <Trans>Continue after the queue ends using YouTube Music metadata for related tracks, or more from the same artist. Playback stays on this addon.</Trans>
        : <Trans>Continue after the queue ends with more from this artist on this addon.</Trans>
      : <Trans>Continue with radio after the queue ends.</Trans>}</small>
  </div>;
}
