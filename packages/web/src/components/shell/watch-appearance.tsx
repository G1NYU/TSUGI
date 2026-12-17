import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { WatchIcon } from './watch-icons';
import { defaults, useAppearance, type Appearance } from './watch-preferences';
import { MotionShowcase, Switch, Segments } from './watch-motion';
import './watch-appearance.css';

function Preferences({profile}:{profile:number}){
  const [a,save]=useAppearance(profile);
  const [error,setError]=React.useState(false);
  const update=(patch:Partial<Appearance>)=>setError(!save(patch));
  const sizes=[t`Compact`,t`Small`,t`Standard`,t`Large`,t`Cinema`];
  function slider(label:string,key:'size'|'radius'|'heading'|'player',min:number,max:number){
    const value=key==='size'?sizes[a.size]:a[key]+' px';
    return <label className="range"><output>{value}</output>{label}<input type="range" min={min} max={max} value={a[key]} aria-label={label} aria-valuetext={value} onChange={e=>update({[key]:e.target.valueAsNumber})}/></label>;
  }
  function toggle(label:string,key:'focus'|'expand'|'dock'|'series'|'addons',help?:string){
    return <div className="setting"><span>{label}{help&&<small>{help}</small>}</span><Switch label={label} value={a[key]} change={()=>update({[key]:!a[key]})}/></div>;
  }
  function options(label:string,key:'align'|'effect'|'quality'|'tv',choices:string[]){
    return <div className="setting"><span>{label}</span><Segments label={label} choices={choices} value={Number(a[key])} change={i=>update(key==='tv'?{tv:!!i}:{[key]:i})}/></div>;
  }
  return <>
    <h2><Trans>Theme &amp; appearance</Trans></h2>
    {error&&<p role="alert"><Trans>Changes apply for this session only. Storage is unavailable.</Trans></p>}
    <h3><Trans>Poster card style</Trans></h3>
    {options(t`Row card style`,'tv',[t`Poster`,t`TV`])}
    {a.tv&&options(t`Logo position`,'align',[t`Start`,t`Center`,t`End`])}
    <div className="sample"><div key={a.effect} data-effect={a.effect} style={{width:a.tv?212+a.size*21:95+a.size*10,aspectRatio:a.tv?'16/9':'2/3',borderRadius:a.radius,justifyContent:['flex-start','center','flex-end'][a.align]}}>
      {a.tv&&<span className="watch-tv-mini" style={{background:'var(--tsugi-watch-art) center/cover',marginInlineEnd:8}}/>}
      <strong><Trans>Tsugi.</Trans></strong>
    </div></div>
    {slider(t`Poster size`,'size',0,4)}
    {slider(t`Corner radius`,'radius',0,40)}
    {options(t`Load effect`,'effect',[t`Blur up`,t`Fade`,t`Instant`])}
    {options(t`Quality`,'quality',[t`Balanced`,t`High`,t`Maximum`])}
    <p><Trans>Balanced requests smaller TMDB images. High uses the supplied size. Maximum requests originals.</Trans></p>
    <h3><Trans>Card behaviour</Trans></h3>
    {toggle(t`Focused Card`,'focus',t`Soften surrounding posters on focus.`)}
    {toggle(t`Expanding Cards`,'expand',t`Use Tab or the arrow keys to expand a poster.`)}
    {toggle(t`Poster dock magnification`,'dock',t`Magnify nearby posters as the pointer moves.`)}
    <h3><Trans>Title text</Trans></h3>
    {slider(t`Home headings`,'heading',16,32)}
    {slider(t`Player title`,'player',18,40)}
    {toggle(t`Series name first`,'series')}
    <h3><Trans>Movies Home</Trans></h3>
    {toggle(t`Show Stremio catalogues`,'addons',t`Add catalogue rows to Home. Your playback sources stay connected either way.`)}
    <button className="glass" type="button" onClick={()=>update({...defaults,addons:a.addons})}><WatchIcon name="RotateCcw"/><Trans>Reset appearance</Trans></button>
  </>;
}

export function AppearanceTools({profile}:{profile:number}){
  const [search,setSearch]=React.useState(false);
  const field=React.useRef<HTMLInputElement>(null);
  const [motion,setMotion]=React.useState(false);
  const dialog=React.useRef<HTMLDialogElement>(null);
  const [opened,setOpened]=React.useState(false);
  const tabs=(inside:boolean)=>[t`Appearance`,t`Motion`].map((label,i)=>
    <button key={label} type="button" aria-label={label} title={label} aria-pressed={inside?motion===!!i:undefined} onClick={()=>{
      setMotion(!!i);
      setOpened(true);
      if(!inside)dialog.current?.showModal();
      dialog.current?.scrollTo(0,0);
    }}><WatchIcon name={i?'AudioLines':'SlidersHorizontal'}/><span>{label}</span></button>);
  return <div className="watch-tools">
    <form className="watch-quick" data-open={search} onSubmit={event=>{
      event.preventDefault();
      const root=event.currentTarget.closest('.tsugi-watch-hub');
      root?.dispatchEvent(new CustomEvent('watch-search',{detail:field.current?.value.trim()??''}));
      setSearch(false);
    }}>
      <button type="button" aria-expanded={search} aria-label={t`Search titles`} onClick={()=>{setSearch(!search);if(!search)field.current?.focus();}}><WatchIcon name="Search"/></button>
      <input type="search" maxLength={512} tabIndex={search?0:-1} ref={field} aria-label={t`Search titles`} placeholder={t`Search titles`} onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();setSearch(false);event.currentTarget.form?.querySelector('button')?.focus();}}}/>
    </form>
    {tabs(false)}
    <dialog ref={dialog} className="watch-panel" aria-label={t`Preferences`} onClose={()=>setOpened(false)}
      onClick={e=>{if(e.target===dialog.current&&e.clientX<e.currentTarget.getBoundingClientRect().left)e.currentTarget.close();}}>
      <div className="ph">{tabs(true)}<button type="button" aria-label={t`Close settings`} onClick={()=>dialog.current?.close()}><WatchIcon name="X"/></button></div>
      {opened&&(motion?<MotionShowcase/>:<Preferences profile={profile}/>)}
    </dialog>
  </div>;
}
