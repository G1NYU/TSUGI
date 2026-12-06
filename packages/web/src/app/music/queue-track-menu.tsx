import { BrushList } from '@/components/tsugi-icons';
import { t } from '@lingui/core/macro';
import type { QueueMode } from '@/lib/music/queue';
import type React from 'react';
import { CardContextMenu, CardActionDropdown } from '@/components/media/card-context-menu';

export function QueueTrackMenu({onQueue,disabled=false,className=''}:{onQueue:(mode:QueueMode)=>void;disabled?:boolean;className?:string}){
  return <CardActionDropdown title={t`Queue actions`} ui="music-queue-menu" align="end" disabled={disabled} trigger={<button type="button" className={'tsugi-icon-action shrink-0 '+className} disabled={disabled} title={t`Queue actions`} aria-label={t`Queue actions`}><BrushList aria-hidden/></button>} actions={[
    {id:'next',label:t`Play next`,icon:'next',run:()=>onQueue('next')},
    {id:'queue',label:t`Add to queue`,icon:'list',run:()=>onQueue('append')},
  ]}/>;
}

/** Same source-owned actions as the visible dropdown; native row remains the trigger. */
export function QueueTrackContext({title,onQueue,disabled=false,children}:{
  title:string;onQueue?:(mode:QueueMode)=>void;disabled?:boolean;children:React.ReactElement;
}){
  if(!onQueue||disabled)return children;
  return <CardContextMenu title={title} actions={[
    {id:'next',label:t`Play next`,run:()=>onQueue('next')},
    {id:'queue',label:t`Add to queue`,run:()=>onQueue('append')},
  ]}>{children}</CardContextMenu>;
}
