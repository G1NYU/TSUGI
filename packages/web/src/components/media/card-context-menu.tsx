import { FaDiscord } from 'react-icons/fa';
import React from 'react';
import { ContextMenu,ContextMenuTrigger,ContextMenuContent,ContextMenuItem,ContextMenuLabel,ContextMenuSeparator } from '@aiostreams/ui/context-menu';
import { DropdownMenu,DropdownMenuItem,DropdownMenuLabel,DropdownMenuSeparator } from '@aiostreams/ui/dropdown-menu';
import { FiMoreHorizontal } from 'react-icons/fi';
import { TsugiIcon, type TsugiIconName } from '@/components/tsugi-icons';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import './card-context-menu.css';

// Native modal dialogs live above body portals. The owning search dialog
// supplies a container so menu items remain inside its top layer.
export const CardContextMenuPortal=React.createContext<HTMLElement|null>(null);

export type CardContextAction={id:string;label:string;group?:string;disabled?:boolean;selected?:boolean;confirmLabel?:string;icon?:TsugiIconName;destructive?:boolean;run():void};

function useActionConfirmation(){
  const [confirm,setConfirm]=React.useState<string|null>(null);
  function select(action:CardContextAction,event:Event){
    if(action.confirmLabel&&confirm!==action.id){event.preventDefault();setConfirm(action.id);return;}
    setConfirm(null);action.run();
  }
  return {confirm,select,reset:()=>setConfirm(null)};
}

function actionIcon(action:CardContextAction):TsugiIconName{
  if(action.icon)return action.icon;
  const id=action.id;
  if(action.destructive||/^(remove|delete|clear)/.test(id))return 'trash';
  if(/^(play|resume|watch|start)$/.test(id))return 'play';
  if(id==='next')return 'next';
  if(/^(queue|playlist)/.test(id))return 'list';
  if(/^(restart|refresh)/.test(id))return 'refresh';
  if(/^(favorite|favourite|save)/.test(id))return 'heart';
  if(/^(mark|watched|unwatched)/.test(id))return 'check';
  if(/^(open|details|info|youtube)/.test(id))return 'expand';
  if(/^(track|refract|simkl|mal|anilist)/.test(id))return 'bookmark';
  return 'file';
}
function ActionBody({action,confirm}:{action:CardContextAction;confirm:string|null}){
  return <>{action.id==='discord-share'?<FaDiscord aria-hidden="true" className="tsugi-card-menu-icon"/>:<TsugiIcon name={actionIcon(action)} aria-hidden="true" className="tsugi-card-menu-icon"/>}<span className="tsugi-card-menu-copy">{confirm===action.id?action.confirmLabel:action.label}</span>{action.selected&&<TsugiIcon name="check" aria-hidden="true" className="tsugi-card-menu-check"/>}</>;
}
const actionTone=(action:CardContextAction)=>action.destructive||!!action.confirmLabel&&/^(remove|delete|clear)/.test(action.id)?'danger':undefined;

/** Radix owns placement, focus and dismissal. The trigger is the existing
 * native card button, so no new DOM wrapper changes carousel sizing. */
export function CardContextMenu({title,actions,disabled,children}:{title:string;actions?:CardContextAction[];disabled?:boolean;children:React.ReactElement}){
  const {confirm,select,reset}=useActionConfirmation();
  const portalContainer=React.useContext(CardContextMenuPortal);
  if(!actions?.length)return children;
  return <ContextMenu modal={!portalContainer} onOpenChange={reset}>
    <ContextMenuTrigger asChild disabled={disabled}>{children}</ContextMenuTrigger>
    <ContextMenuContent portalContainer={portalContainer} className="tsugi-card-menu" data-ui="watch-card-menu" data-card-menu="context" aria-label={t`Actions for ${title}`}>
      <ContextMenuLabel className="tsugi-card-menu-title">{title}</ContextMenuLabel>
      {actions.map((action,index)=><React.Fragment key={action.id}>
        {action.group&&action.group!==actions[index-1]?.group&&<><ContextMenuSeparator/><ContextMenuLabel className="tsugi-card-menu-group">{action.group}</ContextMenuLabel></>}
        <ContextMenuItem disabled={disabled||action.disabled} data-action-id={action.id} data-tone={actionTone(action)} data-selected={action.selected||undefined} onSelect={event=>select(action,event)}><ActionBody action={action} confirm={confirm}/></ContextMenuItem>
      </React.Fragment>)}
      {confirm&&<ContextMenuItem onSelect={event=>{event.preventDefault();reset();}}><TsugiIcon name="close" className="tsugi-card-menu-icon" aria-hidden="true"/><Trans>Cancel</Trans></ContextMenuItem>}
    </ContextMenuContent>
  </ContextMenu>;
}

/** Same action hierarchy for explicit buttons and right-click entry points. */
export function CardActionDropdown({title,actions,disabled,trigger,align='start',ui='watch-title-menu'}:{title:string;actions:CardContextAction[];disabled?:boolean;trigger:React.ReactElement;align?:'start'|'end';ui?:string}){
  const {confirm,select,reset}=useActionConfirmation();
  if(!actions.length)return null;
  return <DropdownMenu align={align} onOpenChange={reset} className="tsugi-card-menu" data-ui={ui} data-card-menu="dropdown" aria-label={t`Actions for ${title}`} trigger={trigger}>
    <DropdownMenuLabel className="tsugi-card-menu-title">{title}</DropdownMenuLabel>
    {actions.map((action,index)=><React.Fragment key={action.id}>
      {action.group&&action.group!==actions[index-1]?.group&&<><DropdownMenuSeparator/><DropdownMenuLabel className="tsugi-card-menu-group">{action.group}</DropdownMenuLabel></>}
      <DropdownMenuItem disabled={disabled||action.disabled} data-action-id={action.id} data-tone={actionTone(action)} data-selected={action.selected||undefined} onSelect={event=>select(action,event)}><ActionBody action={action} confirm={confirm}/></DropdownMenuItem>
    </React.Fragment>)}
    {confirm&&<DropdownMenuItem onSelect={event=>{event.preventDefault();reset();}}><TsugiIcon name="close" className="tsugi-card-menu-icon" aria-hidden="true"/><Trans>Cancel</Trans></DropdownMenuItem>}
  </DropdownMenu>;
}

export function TitleActionMenu({title,actions,disabled}:{title:string;actions:CardContextAction[];disabled?:boolean}){
  return <CardActionDropdown title={title} actions={actions} disabled={disabled} trigger={<button type="button" className="tsugi-read-action tsugi-watch-title-secondary tsugi-watch-title-menu-trigger" disabled={disabled} aria-label={t`More title actions`} title={t`More title actions`}><FiMoreHorizontal aria-hidden/></button>}/>;
}
