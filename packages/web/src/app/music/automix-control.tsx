import { Trans } from '@lingui/react/macro';

export type AutoMixState = { enabled:boolean; onChange(enabled:boolean):void };
export function AutoMixControl({state}:{state:AutoMixState}){
  return <div className="flex flex-wrap items-center gap-2">
    <button type="button" className="tsugi-read-action" aria-pressed={state.enabled}
      onClick={()=>state.onChange(!state.enabled)}><Trans>Automix</Trans> · {state.enabled?<Trans>On</Trans>:<Trans>Off</Trans>}</button>
    <small className="text-[--tsugi-muted]"><Trans>Continue with radio after the queue ends.</Trans></small>
  </div>;
}
