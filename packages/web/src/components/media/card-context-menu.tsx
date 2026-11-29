import React from 'react';
import { ContextMenu,ContextMenuTrigger,ContextMenuContent,ContextMenuItem,ContextMenuLabel } from '@aiostreams/ui/context-menu';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';

// Native modal dialogs live above body portals. The owning search dialog
// supplies a container so menu items remain inside its top layer.
export const CardContextMenuPortal=React.createContext<HTMLElement|null>(null);

export type CardContextAction={id:string;label:string;disabled?:boolean;selected?:boolean;confirmLabel?:string;run():void};

/** Radix owns placement, focus and dismissal. The trigger is the existing
 * native card button, so no new DOM wrapper changes carousel sizing. */
export function CardContextMenu({title,actions,disabled,children}:{title:string;actions?:CardContextAction[];disabled?:boolean;children:React.ReactElement}){
  const [confirm,setConfirm]=React.useState<string|null>(null);
  const portalContainer=React.useContext(CardContextMenuPortal);
  if(!actions?.length)return children;
  return <ContextMenu modal={!portalContainer} onOpenChange={()=>setConfirm(null)}>
    <ContextMenuTrigger asChild disabled={disabled}>{children}</ContextMenuTrigger>
    <ContextMenuContent portalContainer={portalContainer} className="tsugi-watch-card-menu" data-ui="watch-card-menu" aria-label={t`Actions for ${title}`}>
      <ContextMenuLabel className="tsugi-watch-card-menu-label">{title}</ContextMenuLabel>
      {actions.map(action=><ContextMenuItem key={action.id} disabled={disabled||action.disabled} onSelect={event=>{
        if(action.confirmLabel&&confirm!==action.id){event.preventDefault();setConfirm(action.id);return;}
        action.run();
      }}>{confirm===action.id?action.confirmLabel:action.label}</ContextMenuItem>)}
      {confirm&&<ContextMenuItem onSelect={event=>{event.preventDefault();setConfirm(null);}}><Trans>Cancel</Trans></ContextMenuItem>}
    </ContextMenuContent>
  </ContextMenu>;
}
