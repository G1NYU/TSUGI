import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { validatePosterPattern } from '@/lib/watch-poster-pattern';

export function WatchPosterSettings({pattern,onSave}:{pattern?:string;onSave(pattern?:string):void}){
  const [draft,setDraft]=React.useState(pattern??'');
  const [error,setError]=React.useState(false);
  function save(value:string){
    if(!value.trim()){onSave(undefined);setDraft('');setError(false);return;}
    const valid=validatePosterPattern(value);
    if(!valid){setError(true);return;}
    onSave(valid);setDraft(valid);setError(false);
  }
  return <section className="tsugi-watch-section" data-ui="watch-poster-settings">
    <h4><Trans>Poster artwork</Trans></h4>
    <p className="tsugi-watch-muted"><Trans>Use your own configured PostersPlus or BetterPosters URL to personalize posters in this Watch profile. Without an override, Tsugi uses the original addon artwork.</Trans></p>
    <div className="tsugi-watch-poster-links">
      <a href="https://postersplus.cc/" target="_blank" rel="noreferrer"><Trans>Configure PostersPlus</Trans></a>
      <a href="https://btttr.cc/configure" target="_blank" rel="noreferrer"><Trans>Configure BetterPosters</Trans></a>
    </div>
    <form className="grid gap-3" onSubmit={event=>{event.preventDefault();save(draft);}}>
      <label className="grid gap-2"><span><Trans>Custom poster URL pattern</Trans></span><input type="text" autoComplete="off" spellCheck={false} className="tsugi-read-input w-full min-w-0" aria-label={t`Custom poster URL pattern`} value={draft} maxLength={8192} onChange={event=>{setDraft(event.target.value);setError(false);}}/></label>
      <p className="tsugi-watch-muted"><Trans>Paste your personalized public URL template, including its title placeholders. For PostersPlus, use Share settings to copy a configuration without keys. Do not paste a URL containing API keys or account tokens. Only portrait posters are replaced.</Trans></p>
      {error&&<p role="alert"><Trans>Unsupported public poster URL pattern. Check the provider, placeholders and public options.</Trans></p>}
      <div className="flex flex-wrap items-center gap-3"><button type="submit" className="tsugi-read-action tsugi-series-primary"><Trans>Save poster preference</Trans></button><button type="button" className="tsugi-read-action" disabled={!pattern&&!draft} onClick={()=>save('')}><Trans>Original artwork</Trans></button></div>
    </form>
    <p role="status" className="tsugi-watch-muted">{pattern?<Trans>Custom posters enabled for this profile.</Trans>:<Trans>Using original catalogue artwork.</Trans>}</p>
  </section>;
}
