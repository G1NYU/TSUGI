import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { AddonError } from '@/lib/hosts/shell/stremio';

export function WatchPosterSettings({configured,unavailable=false,onSave,showMalBadges,onMalBadgesChange}:{configured:boolean;unavailable?:boolean;onSave(pattern?:string):Promise<void>;showMalBadges:boolean;onMalBadgesChange(value:boolean):void}){
  const [draft,setDraft]=React.useState('');
  const [error,setError]=React.useState('');
  const [saving,setSaving]=React.useState(false);
  const [show,setShow]=React.useState(false);
  const pending=React.useRef(false);
  async function save(value:string|undefined){
    if(pending.current)return;
    pending.current=true;setSaving(true);setError('');
    try{
      await onSave(value);setDraft('');setShow(false);
    }catch(reason){
      setError(reason instanceof AddonError&&reason.code==='invalid-poster-pattern'?
        t`Use a Posters+ Trending or BetterPosters manifest, or an HTTPS image template with a title placeholder. Other addon manifests belong in Add-ons.`:
        t`Could not save the poster preference. Please retry.`);
    }finally{pending.current=false;setSaving(false);}
  }
  return <section className="tsugi-watch-section" data-ui="watch-poster-settings">
    <h4><Trans>Poster artwork</Trans></h4>
    <p className="tsugi-watch-muted"><Trans>Paste a Posters+ Trending or BetterPosters manifest, or a direct image template from your provider. This setting stays in your protected Windows profile.</Trans></p>
    <form className="grid gap-3" onSubmit={event=>{event.preventDefault();if(draft.trim())void save(draft.trim());}}>
      <label className="grid gap-2"><span><Trans>Custom poster URL pattern</Trans></span><input type={show?'text':'password'} autoComplete="off" spellCheck={false} className="tsugi-read-input w-full min-w-0" aria-label={t`Custom poster URL pattern`} value={draft} maxLength={16384} disabled={saving} placeholder={t`Paste your configured URL`} onChange={event=>{setDraft(event.target.value);setError('');}}/></label>
      <p className="tsugi-watch-muted"><Trans>Custom art appears where the provider supports the title and card shape. Otherwise, TSUGI keeps the original art.</Trans></p>
      {error&&<p role="alert">{error}</p>}
      <div className="flex flex-wrap items-center gap-3"><button type="submit" className="tsugi-read-action tsugi-series-primary" disabled={saving||!draft.trim()}>{saving?<Trans>Saving…</Trans>:<Trans>Save poster preference</Trans>}</button><button type="button" className="tsugi-read-action" disabled={saving||!configured&&!draft} onClick={()=>void save(undefined)}><Trans>Original artwork</Trans></button>{!!draft&&<button type="button" className="tsugi-read-action" aria-pressed={show} disabled={saving} onClick={()=>setShow(value=>!value)}>{show?<Trans>Hide URL</Trans>:<Trans>Show URL</Trans>}</button>}</div>
    </form>
    <p role="status" className="tsugi-watch-muted">{unavailable?<Trans>Could not load the saved poster preference.</Trans>:configured?<Trans>Custom posters enabled for this profile.</Trans>:<Trans>Using original catalogue artwork.</Trans>}</p>
    <div className="grid gap-1">
      <label className="flex min-h-11 items-center gap-3"><input type="checkbox" checked={showMalBadges} onChange={event=>onMalBadgesChange(event.target.checked)}/><Trans>Show MAL rating badges on posters</Trans></label>
      <p className="tsugi-watch-muted"><Trans>This only affects badges TSUGI adds. Ratings printed into provider artwork are controlled by that provider.</Trans></p>
    </div>
  </section>;
}
