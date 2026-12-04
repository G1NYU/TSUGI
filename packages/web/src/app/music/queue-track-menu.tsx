import { BrushList, BrushNext } from '@/components/tsugi-icons';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { DropdownMenu, DropdownMenuItem } from '@aiostreams/ui/dropdown-menu';
import type { QueueMode } from '@/lib/music/queue';
import type React from 'react';
import { CardContextMenu } from '@/components/media/card-context-menu';

export function QueueTrackMenu({onQueue,disabled=false,className=''}:{onQueue:(mode:QueueMode)=>void;disabled?:boolean;className?:string}){
  return <DropdownMenu align="end" trigger={<button type="button" className={'tsugi-icon-action shrink-0 '+className} disabled={disabled} title={t`Queue actions`} aria-label={t`Queue actions`}><BrushList aria-hidden/></button>}>
    <DropdownMenuItem onSelect={()=>onQueue('next')}><BrushNext aria-hidden/><Trans>Play next</Trans></DropdownMenuItem>
    <DropdownMenuItem onSelect={()=>onQueue('append')}><BrushList aria-hidden/><Trans>Add to queue</Trans></DropdownMenuItem>
  </DropdownMenu>;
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
