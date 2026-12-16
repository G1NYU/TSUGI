import React from 'react';
import { Trans } from '@lingui/react/macro';
import type { AudioBadge } from '@/lib/music/audio-format';
import { type AudioBadgePack, type AudioBadgeTone } from '@/lib/music/audio-badge-pack';
import { AudioBadgeMark, audioBadgeTone } from './audio-badge-mark';
import './audio-badge-packs.css';

export function AudioBadgeRow({pack,badges,sourceName,quality,ui,lightSurface=false,preview=false,originLabel='inline'}:{
  pack:AudioBadgePack;
  badges?:readonly AudioBadge[];
  sourceName?:string;
  quality?:string;
  ui?:string;
  lightSurface?:boolean;
  preview?:boolean;
  originLabel?:'inline'|'screen-reader';
}){
  const original=pack.style==='original';
  return <div className="oto-audio-badges" data-ui={ui} data-audio-badges={preview?undefined:'true'}
    data-audio-pack={pack.id} data-audio-pack-style={original?undefined:pack.style} data-audio-light={lightSurface?'true':undefined}>
    {sourceName&&<span className="oto-audio-source">{sourceName}</span>}
    {badges?.length ? <>
      {badges.map(badge=>{
        const tone=audioBadgeTone(badge.label) as AudioBadgeTone;
        const colors=pack.colors[badge.kind==='detail'?'detail':tone];
        const style=original?undefined:{'--c':colors.accent,'--dark':colors.dark,'--light':colors.light,'--ink':colors.ink} as React.CSSProperties;
        return <span key={badge.label} className={original?undefined:'audio-pack-badge'} style={style} data-kind={badge.kind} data-origin={badge.origin} data-tone={tone}>
          {badge.kind!=='detail'&&(original?<AudioBadgeMark label={badge.label}/>:<span className="audio-pack-mark"><AudioBadgeMark label={badge.label}/></span>)}{badge.label}
        </span>;
      })}
      {badges.some(badge=>badge.origin==='provider')&&<span className={originLabel==='screen-reader'?'sr-only':'oto-audio-origin'}><Trans>Provider-reported</Trans></span>}
    </>:quality&&quality!==sourceName&&<span>{quality}</span>}
  </div>;
}
