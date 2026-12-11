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

export type CardContextAction={id:string;label:string;group?:string;disabled?:boolean;selected?:boolean;confirmLabel?:string;icon?:TsugiIconName;destructive?:boolean;run():void;runWithOpener?(opener?:HTMLElement):void;focusAfterClose?():HTMLElement|null|undefined};

function useActionConfirmation(){
  const [confirm,setConfirm]=React.useState<string|null>(null);
  const focusTarget=React.useRef<CardContextAction['focusAfterClose']>(undefined);
  const [handoff,setHandoff]=React.useState(false);
  function restoreFocus(event:Event){
    const target=focusTarget.current?.();
    focusTarget.current=undefined;
    if(target?.isConnected){event.preventDefault();target.focus();}
  }
  function select(action:CardContextAction,event:Event,opener?:HTMLElement){
    if(action.confirmLabel&&confirm!==action.id){event.preventDefault();setConfirm(action.id);return;}
    focusTarget.current=action.focusAfterClose;
    // A replacement surface must not share a live Radix dismiss layer with
    // the departing menu while the exit animation holds its portal open.
    setHandoff(!!action.focusAfterClose);
    setConfirm(null);if(action.runWithOpener)action.runWithOpener(opener);else action.run();
  }
  return {confirm,select,restoreFocus,handoff,reset:(opened?:boolean)=>{setConfirm(null);if(opened)setHandoff(false);}};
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

function dropdownOpener(event:Event):HTMLElement|undefined {
  const menu=event.target instanceof Element?event.target.closest('[data-card-menu="dropdown"]'):null;
  const ids=menu?.getAttribute('aria-labelledby')?.split(/\s+/)??[];
  for(const id of ids){
    const target=document.getElementById(id);
    if(target instanceof HTMLElement)return target;
  }
  if(menu?.id){
    const target=document.querySelector('[aria-controls="'+CSS.escape(menu.id)+'"]');
    if(target instanceof HTMLElement)return target;
  }
}
function contextOpener(event:React.MouseEvent|React.KeyboardEvent):HTMLElement|undefined {
  const controls='button:not(:disabled),a[href],input:not(:disabled),[tabindex]:not([tabindex="-1"])';
  const base=event.currentTarget;
  const direct=event.target instanceof Element?event.target.closest(controls):null;
  const target=direct&&base.contains(direct)?direct:base.matches(controls)?base:base.querySelector(controls);
  return target instanceof HTMLElement?target:undefined;
}


/** Radix owns placement, focus and dismissal. The trigger is the existing
 * native card button, so no new DOM wrapper changes carousel sizing. */
export function CardContextMenu({title,actions,disabled,children,cinematic}:{title:string;actions?:CardContextAction[];disabled?:boolean;children:React.ReactElement;cinematic?:boolean}){
  const {confirm,select,restoreFocus,handoff,reset}=useActionConfirmation();
  const portalContainer=React.useContext(CardContextMenuPortal);
  const opener=React.useRef<HTMLElement|undefined>(undefined);
  if(!actions?.length)return children;
  return <ContextMenu modal={!portalContainer} onOpenChange={reset}>
    <ContextMenuTrigger asChild disabled={disabled} onContextMenu={event=>{opener.current=contextOpener(event);}}
      onKeyDown={event=>{if(event.key==='ContextMenu'||(event.shiftKey&&event.key==='F10'))opener.current=contextOpener(event);}}>{children}</ContextMenuTrigger>
    <ContextMenuContent onCloseAutoFocus={restoreFocus} portalContainer={portalContainer} className="tsugi-card-menu" data-ui="watch-card-menu" data-card-menu="context" data-focus-handoff={handoff||undefined} data-cinematic-motion={cinematic||undefined} aria-label={t`Actions for ${title}`}>
      <ContextMenuLabel className="tsugi-card-menu-title">{title}</ContextMenuLabel>
      {actions.map((action,index)=><React.Fragment key={action.id}>
        {action.group&&action.group!==actions[index-1]?.group&&<>{index>0&&<ContextMenuSeparator/>}<ContextMenuLabel className="tsugi-card-menu-group">{action.group}</ContextMenuLabel></>}
        <ContextMenuItem disabled={disabled||action.disabled} data-action-id={action.id} data-tone={actionTone(action)} data-selected={action.selected||undefined} onSelect={event=>select(action,event,opener.current)}><ActionBody action={action} confirm={confirm}/></ContextMenuItem>
      </React.Fragment>)}
      {confirm&&<ContextMenuItem onSelect={event=>{event.preventDefault();reset();}}><TsugiIcon name="close" className="tsugi-card-menu-icon" aria-hidden="true"/><Trans>Cancel</Trans></ContextMenuItem>}
    </ContextMenuContent>
  </ContextMenu>;
}

/** Same action hierarchy for explicit buttons and right-click entry points. */
export function CardActionDropdown({title,actions,disabled,trigger,align='start',ui='watch-title-menu',cinematic}:{title:string;actions:CardContextAction[];disabled?:boolean;trigger:React.ReactElement;align?:'start'|'end';ui?:string;cinematic?:boolean}){
  const {confirm,select,restoreFocus,handoff,reset}=useActionConfirmation();
  if(!actions.length)return null;
  return <DropdownMenu align={align} onOpenChange={reset} onCloseAutoFocus={restoreFocus} className="tsugi-card-menu" data-ui={ui} data-card-menu="dropdown" data-focus-handoff={handoff||undefined} data-cinematic-motion={cinematic||undefined} aria-label={t`Actions for ${title}`} trigger={trigger}>
    <DropdownMenuLabel className="tsugi-card-menu-title">{title}</DropdownMenuLabel>
    {actions.map((action,index)=><React.Fragment key={action.id}>
      {action.group&&action.group!==actions[index-1]?.group&&<>{index>0&&<DropdownMenuSeparator/>}<DropdownMenuLabel className="tsugi-card-menu-group">{action.group}</DropdownMenuLabel></>}
      <DropdownMenuItem disabled={disabled||action.disabled} data-action-id={action.id} data-tone={actionTone(action)} data-selected={action.selected||undefined} onSelect={event=>select(action,event,dropdownOpener(event))}><ActionBody action={action} confirm={confirm}/></DropdownMenuItem>
    </React.Fragment>)}
    {confirm&&<DropdownMenuItem onSelect={event=>{event.preventDefault();reset();}}><TsugiIcon name="close" className="tsugi-card-menu-icon" aria-hidden="true"/><Trans>Cancel</Trans></DropdownMenuItem>}
  </DropdownMenu>;
}

export function TitleActionMenu({title,actions,disabled}:{title:string;actions:CardContextAction[];disabled?:boolean}){
  return <CardActionDropdown title={title} actions={actions} disabled={disabled} trigger={<button type="button" className="tsugi-read-action tsugi-watch-title-secondary tsugi-watch-title-menu-trigger" disabled={disabled} aria-label={t`More title actions`} title={t`More title actions`}><FiMoreHorizontal aria-hidden/></button>}/>;
}
