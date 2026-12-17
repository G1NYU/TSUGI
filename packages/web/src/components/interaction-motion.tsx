import React from 'react';
import { t } from '@lingui/core/macro';

export function setMagneticOffset(button:HTMLButtonElement,x:number,y:number){
  button.style.translate=x+'px '+y+'px';
  const label=Array.from(button.children).reverse().find(child=>child instanceof HTMLSpanElement && !!child.textContent?.trim());
  if(label instanceof HTMLElement)label.style.translate=x*.48+'px '+y*.48+'px';
}

/** Apply only to primary actions, never to small transport or window controls. */
export const magneticAction={
  'data-magnetic':'',
  onPointerMove(e:React.PointerEvent<HTMLButtonElement>){
    if(e.pointerType!=='mouse'||e.currentTarget.disabled||matchMedia('(prefers-reduced-motion: reduce)').matches){setMagneticOffset(e.currentTarget,0,0);return;}
    const rect=e.currentTarget.getBoundingClientRect();
    setMagneticOffset(e.currentTarget,(e.clientX-rect.left-rect.width/2)*.13,(e.clientY-rect.top-rect.height/2)*.24);
  },
  onPointerLeave(e:React.PointerEvent<HTMLButtonElement>){setMagneticOffset(e.currentTarget,0,0);},
  onPointerCancel(e:React.PointerEvent<HTMLButtonElement>){setMagneticOffset(e.currentTarget,0,0);},
};

/** Use only at the final, already confirmed step. Commit on release so moving
 * away, switching windows, or losing capture can still abort a full hold. */
export function HoldConfirm({disabled,label,onConfirm}:{
  disabled:boolean;label:string;onConfirm:()=>void;
}){
  const gesture=React.useRef<{id:number;start:number}|null>(null);
  const [holding,setHolding]=React.useState(false);
  const cancel=React.useCallback(()=>{gesture.current=null;setHolding(false);},[]);
  React.useEffect(()=>{
    if(disabled)cancel();
    window.addEventListener('blur',cancel);
    document.addEventListener('visibilitychange',cancel);
    return ()=>{
      window.removeEventListener('blur',cancel);
      document.removeEventListener('visibilitychange',cancel);
    };
  },[disabled,cancel]);
  const outside=(e:React.PointerEvent<HTMLButtonElement>)=>{
    const rect=e.currentTarget.getBoundingClientRect();
    return e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom;
  };
  return <button type="button" className="tsugi-read-action tsugi-hold" disabled={disabled}
    aria-label={label} aria-description={t({ id: 'Hold for 1.25 seconds and release, or use Enter to confirm.', message: 'Hold for 1.25 seconds and release, or use Enter to confirm.' })}
    data-holding={holding}
    onPointerDown={e=>{
      if(!e.isPrimary||e.button!==0||disabled)return;
      e.currentTarget.setPointerCapture(e.pointerId);
      gesture.current={id:e.pointerId,start:performance.now()};
      setHolding(true);
    }}
    onPointerMove={e=>{if(gesture.current?.id===e.pointerId&&outside(e))cancel();}}
    onPointerUp={e=>{
      const current=gesture.current;
      if(!current||current.id!==e.pointerId)return;
      cancel();
      if(!disabled&&!outside(e)&&performance.now()-current.start>=1250)onConfirm();
    }}
    onPointerCancel={cancel} onLostPointerCapture={cancel} onBlur={cancel}
    onKeyDown={e=>{
      if(e.key==='Escape')cancel();
      if((e.key==='Enter'||e.key===' ')&&(e.repeat||gesture.current))e.preventDefault();
    }}
    onClick={e=>{if(!disabled&&e.detail===0&&!gesture.current)onConfirm();}}>
    {t({ id: 'Hold to confirm', message: 'Hold to confirm' })}
  </button>;
}

/** Update only the painted time label. Moving the seek target would alter hit testing. */
export function useSeekTilt(){
  const label=React.useRef<HTMLSpanElement>(null);
  const previous=React.useRef<{x:number;time:number}|null>(null);
  const timer=React.useRef<number|undefined>(undefined);
  const reset=React.useCallback(()=>{
    window.clearTimeout(timer.current);
    previous.current=null;
    if(label.current)label.current.style.rotate='';
  },[]);
  React.useEffect(()=>()=>window.clearTimeout(timer.current),[]);
  function move(x:number,time:number){
    const sample=previous.current;
    previous.current={x,time};
    if(!sample||!label.current||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const v=(x-sample.x)/Math.max(8,time-sample.time);
    label.current.style.rotate=Math.max(-26,Math.min(26,v*10))+'deg';
    window.clearTimeout(timer.current);
    timer.current=window.setTimeout(reset,105);
  }
  const range = {
    onPointerDown(event:React.PointerEvent<HTMLInputElement>) {
      if(event.isPrimary&&event.button===0)move(event.clientX,event.timeStamp);
    },
    onPointerMove(event:React.PointerEvent<HTMLInputElement>) {
      if(event.isPrimary&&(event.buttons&1))move(event.clientX,event.timeStamp);
    },
    onPointerUp:reset,
    onPointerCancel:reset,
    onPointerLeave:reset,
    onLostPointerCapture:reset,
  };
  return {label,move,reset,range};
}
