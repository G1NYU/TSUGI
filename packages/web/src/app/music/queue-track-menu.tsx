import { BrushList, BrushNext } from '@/components/tsugi-icons';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { DropdownMenu, DropdownMenuItem } from '@aiostreams/ui/dropdown-menu';
import type { QueueMode } from '@/lib/music/queue';

export function QueueTrackMenu({onQueue,disabled=false}:{onQueue:(mode:QueueMode)=>void;disabled?:boolean}){
  return <DropdownMenu align="end" trigger={<button type="button" className="tsugi-icon-action shrink-0" disabled={disabled} title={t`Queue actions`} aria-label={t`Queue actions`}><BrushList aria-hidden/></button>}>
    <DropdownMenuItem onSelect={()=>onQueue('next')}><BrushNext aria-hidden/><Trans>Play next</Trans></DropdownMenuItem>
    <DropdownMenuItem onSelect={()=>onQueue('append')}><BrushList aria-hidden/><Trans>Add to queue</Trans></DropdownMenuItem>
  </DropdownMenu>;
}
