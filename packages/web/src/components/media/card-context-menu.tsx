import React from 'react';
import { ContextMenu,ContextMenuTrigger,ContextMenuContent,ContextMenuItem,ContextMenuLabel,ContextMenuSeparator } from '@aiostreams/ui/context-menu';
import { DropdownMenu,DropdownMenuItem,DropdownMenuLabel,DropdownMenuSeparator } from '@aiostreams/ui/dropdown-menu';
import { FiMoreHorizontal } from 'react-icons/fi';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';

// Native modal dialogs live above body portals. The owning search dialog
// supplies a container so menu items remain inside its top layer.
export const CardContextMenuPortal=React.createContext<HTMLElement|null>(null);

export type CardContextAction={id:string;label:string;group?:string;disabled?:boolean;selected?:boolean;confirmLabel?:string;run():void};

function useActionConfirmation(){
  const [confirm,setConfirm]=React.useState<string|null>(null);
  function select(action:CardContextAction,event:Event){
    if(action.confirmLabel&&confirm!==action.id){event.preventDefault();setConfirm(action.id);return;}
    setConfirm(null);action.run();
  }
  return {confirm,select,reset:()=>setConfirm(null)};
}

/** Radix owns placement, focus and dismissal. The trigger is the existing
 * native card button, so no new DOM wrapper changes carousel sizing. */
export function CardContextMenu({title,actions,disabled,children}:{title:string;actions?:CardContextAction[];disabled?:boolean;children:React.ReactElement}){
  const {confirm,select,reset}=useActionConfirmation();
  const portalContainer=React.useContext(CardContextMenuPortal);
  if(!actions?.length)return children;
  return <ContextMenu modal={!portalContainer} onOpenChange={reset}>
    <ContextMenuTrigger asChild disabled={disabled}>{children}</ContextMenuTrigger>
    <ContextMenuContent portalContainer={portalContainer} className="tsugi-watch-card-menu" data-ui="watch-card-menu" aria-label={t`Actions for ${title}`}>
      <ContextMenuLabel className="tsugi-watch-card-menu-label">{title}</ContextMenuLabel>
      {actions.map((action,index)=><React.Fragment key={action.id}>
        {action.group&&action.group!==actions[index-1]?.group&&<><ContextMenuSeparator/><ContextMenuLabel className="tsugi-watch-card-menu-label">{action.group}</ContextMenuLabel></>}
        <ContextMenuItem disabled={disabled||action.disabled} data-action-id={action.id} onSelect={event=>select(action,event)}>{confirm===action.id?action.confirmLabel:action.label}</ContextMenuItem>
      </React.Fragment>)}
      {confirm&&<ContextMenuItem onSelect={event=>{event.preventDefault();reset();}}><Trans>Cancel</Trans></ContextMenuItem>}
    </ContextMenuContent>
  </ContextMenu>;
}

/** Visible keyboard-accessible entry point for the same title action list. */
export function TitleActionMenu({title,actions,disabled}:{title:string;actions:CardContextAction[];disabled?:boolean}){
  const {confirm,select,reset}=useActionConfirmation();
  if(!actions.length)return null;
  return <DropdownMenu align="start" onOpenChange={reset} className="tsugi-watch-card-menu" data-ui="watch-title-menu" aria-label={t`Actions for ${title}`} trigger={<button type="button" className="tsugi-read-action tsugi-watch-title-secondary tsugi-watch-title-menu-trigger" disabled={disabled} aria-label={t`More title actions`} title={t`More title actions`}><FiMoreHorizontal aria-hidden/></button>}>
    <DropdownMenuLabel className="tsugi-watch-card-menu-label">{title}</DropdownMenuLabel>
    {actions.map((action,index)=><React.Fragment key={action.id}>
      {action.group&&action.group!==actions[index-1]?.group&&<><DropdownMenuSeparator/><DropdownMenuLabel className="tsugi-watch-card-menu-label">{action.group}</DropdownMenuLabel></>}
      <DropdownMenuItem disabled={disabled||action.disabled} data-action-id={action.id} onSelect={event=>select(action,event)}>{confirm===action.id?action.confirmLabel:action.label}</DropdownMenuItem>
    </React.Fragment>)}
    {confirm&&<DropdownMenuItem onSelect={event=>{event.preventDefault();reset();}}><Trans>Cancel</Trans></DropdownMenuItem>}
  </DropdownMenu>;
}
