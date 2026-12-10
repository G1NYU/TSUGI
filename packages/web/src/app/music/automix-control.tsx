import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';

export type AutoMixState = { enabled:boolean; onChange(enabled:boolean):void; addon?:boolean; relatedMetadata?:boolean; suspended?:boolean };

/** The native listening header owns the visible toggle. Its queue retains the
 * explanation, while compact, discovery and imported layouts keep their own. */
export function AutoMixControl({state, variant='standard'}:{
  state:AutoMixState; variant?:'standard'|'header'|'description';
}){
  const standby=state.enabled&&state.suspended;
  const description=standby
    ? t`Automix is on standby while shuffle or repeat is enabled.`
    : state.addon
      ? state.relatedMetadata
        ? t`Continue after the queue ends using YouTube Music metadata for related tracks, or more from the same artist. Playback stays on this addon.`
        : t`Continue after the queue ends with more from this artist on this addon.`
      : t`Continue with radio after the queue ends.`;
  const status=standby?t`Standby`:state.enabled?t`On`:t`Off`;
  const toggle=<button type="button" className={variant==='header'?'oto-reference-automix':'tsugi-read-action'}
    aria-pressed={state.enabled} aria-label={t`Automix`} aria-description={description} title={description}
    onClick={()=>state.onChange(!state.enabled)}><span className="oto-automix-caption"><Trans>Automix</Trans><span className="oto-automix-state" aria-hidden="true"> · {status}</span></span></button>;
  if(variant==='header')return toggle;
  if(variant==='description')return <small className="text-[--tsugi-muted]">{description}</small>;
  return <div className="flex flex-wrap items-center gap-2">
    {toggle}<small className="text-[--tsugi-muted]">{description}</small>
  </div>;
}
