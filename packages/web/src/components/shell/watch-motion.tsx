import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { WatchIcon } from './watch-icons';
export function Segments({label,choices,value,change}:{label:string;choices:string[];value:number;change:(n:number)=>void}){
  const root=React.useRef<HTMLDivElement>(null);
  const old=React.useRef(value);
  React.useLayoutEffect(()=>{
    const node=root.current!;
    const sync=()=>{
      const selected=node.querySelector<HTMLButtonElement>('[aria-pressed=true]')!;
      node.style.setProperty('--start',selected.offsetLeft+'px');
      node.style.setProperty('--end',node.clientWidth-selected.offsetLeft-selected.offsetWidth+'px');
    };
    node.classList.toggle('back',old.current>value);
    old.current=value;
    sync();
    const observer=new ResizeObserver(sync);
    observer.observe(node);
    return ()=>observer.disconnect();
  },[value]);
  return <div ref={root} className="seg" role="group" aria-label={label}><i className="glide"/>
    {choices.map((choice,i)=><button type="button" key={choice} aria-pressed={i===value} onClick={()=>change(i)}>{choice}</button>)}
  </div>;
}
export function Switch({label,value,change}:{label:string;value:boolean;change:()=>void}){
  return <button type="button" role="switch" className="switch" aria-label={label} aria-checked={value} onClick={change}/>;
}
export function LiquidHeart({selected,label,disabled,run}:{selected?:boolean;label:string;disabled?:boolean;run:()=>void}){
  const id=React.useId();
  const path='M20.8 4.7a5.5 5.5 0 0 0-7.8 0L12 5.8l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21.3l8.8-8.8a5.5 5.5 0 0 0 0-7.8Z';
  return <button className="watch-heart" type="button" aria-label={label} title={label} aria-pressed={!!selected} disabled={disabled} onClick={run}>
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
      <defs><clipPath id={id}><path d={path}/></clipPath></defs>
      <g clipPath={'url(#'+id+')'}><path className="wave" d="M-9 0Q0 -4 12 0T34 0V34H-9Z"/></g><path d={path}/>
    </svg>
  </button>;
}

function lean(button:HTMLButtonElement,x:number,y:number){
  button.style.transform='translate('+x+'px,'+y+'px)';
  const inner=button.querySelector('span');
  if(inner)inner.style.transform='translate('+x*.48+'px,'+y*.48+'px)';
}
export const magnetic={
  onPointerMove(e:React.PointerEvent<HTMLButtonElement>){
    if(e.pointerType!=='mouse'||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const r=e.currentTarget.getBoundingClientRect();
    lean(e.currentTarget,(e.clientX-r.left-r.width/2)*.13,(e.clientY-r.top-r.height/2)*.24);
  },
  onPointerLeave(e:React.PointerEvent<HTMLButtonElement>){lean(e.currentTarget,0,0);},
};

const durations=[1900,2700,2150,2400,2200,3700,2050,2300,2600,2100];
export function MotionShowcase(){
  const [step,setStep]=React.useState(-1);
  const [run,setRun]=React.useState(0);
  const rows=React.useRef<HTMLDivElement>(null);
  const playing=step>=0;
  React.useEffect(()=>{
    if(!playing)return;
    const row=rows.current?.children[step];
    row?.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
    const timer=window.setTimeout(()=>setStep(step===9?-1:step+1),durations[step]);
    return ()=>window.clearTimeout(timer);
  },[playing,step]);
  const position=step+1;
  return <>
    <h2><Trans>Motion</Trans></h2>
    <button className="primary tour" type="button" onClick={()=>{setRun(n=>n+1);setStep(playing?-1:0);}}>
      {playing?<Trans>Stop · {position} / 10</Trans>:run?<Trans>Replay showcase</Trans>:<Trans>Play showcase</Trans>}
    </button>
    <p><Trans>Try each control. The examples use sample data.</Trans></p>
    <div ref={rows} inert={playing} className={playing?'touring':''}><Examples key={run} step={step}/></div>
  </>;
}

function Examples({step}:{step:number}){
  const [on,setOn]=React.useState(false),[period,setPeriod]=React.useState(0);
  const [hold,setHold]=React.useState(0),[progress,setProgress]=React.useState(-1);
  const [loading,setLoading]=React.useState(false),[menu,setMenu]=React.useState(false);
  const [search,setSearch]=React.useState(false),[query,setQuery]=React.useState('');
  const [liked,setLiked]=React.useState(false),[value,setValue]=React.useState(42);
  const [angle,setAngle]=React.useState(0);
  const last=React.useRef({time:0,value:42});
  const play=React.useRef<HTMLButtonElement>(null);
  const input=React.useRef<HTMLInputElement>(null);
  const move=React.useCallback((next:number)=>{
    const now=performance.now();
    const velocity=(next-last.current.value)/Math.max(now-last.current.time,8);
    last.current={time:now,value:next};
    setAngle(matchMedia('(prefers-reduced-motion: reduce)').matches?0:Math.min(26,Math.max(-26,85*velocity)));
    setValue(next);
  },[]);
  React.useEffect(()=>{
    const timer=window.setTimeout(()=>setAngle(0),105);
    return ()=>window.clearTimeout(timer);
  },[value]);
  React.useEffect(()=>{
    if(!hold)return;
    const cancel=()=>setHold(0);
    const timer=window.setTimeout(()=>setHold(hold===1?2:0),hold===1?1250:1050);
    window.addEventListener('blur',cancel);
    return ()=>{window.clearTimeout(timer);window.removeEventListener('blur',cancel);};
  },[hold]);
  React.useEffect(()=>{
    if(progress<0)return;
    const timer=window.setTimeout(()=>setProgress(progress===100?-1:progress+2),progress===100?950:42);
    return ()=>window.clearTimeout(timer);
  },[progress]);
  React.useEffect(()=>{
    if(!loading)return;
    const timer=window.setTimeout(()=>setLoading(false),950);
    return ()=>window.clearTimeout(timer);
  },[loading]);
  React.useEffect(()=>{
    if(step<0)return;
    const timers:number[]=[];
    const after=(ms:number,action:()=>void)=>timers.push(window.setTimeout(action,550+ms));
    switch(step){
      case 0: after(0,()=>setOn(true));break;
      case 1: after(0,()=>setHold(1));break;
      case 2:
        if(!matchMedia('(prefers-reduced-motion: reduce)').matches)
          for(let n=0;n<45;n++)after(n*25,()=>{if(play.current)lean(play.current,9*Math.sin(n/7),5*Math.cos(n/7));});
        after(1200,()=>{if(play.current)lean(play.current,0,0);});break;
      case 3: [1,2,3].forEach(i=>after((i-1)*450,()=>setPeriod(i)));break;
      case 4: after(0,()=>setLoading(true));break;
      case 5: after(0,()=>setProgress(0));break;
      case 6: after(0,()=>setMenu(true));after(1390,()=>setMenu(false));break;
      case 7: after(0,()=>setSearch(true));for(let n=1;n<=6;n++)after(140*n,()=>setQuery(t`Signal`.slice(0,n)));break;
      case 8: for(let n=0;n<65;n++)after(23*n,()=>move(Math.round(50+38*Math.sin(n/10))));break;
      case 9: after(0,()=>setLiked(true));break;
    }
    return ()=>timers.forEach(timer=>window.clearTimeout(timer));
  },[step,move]);
  const demo=(i:number,label:string,control:React.ReactNode)=><div className={step===i?'demo current':'demo'}><b>{label}</b>{control}</div>;
  const cancel=()=>setHold(h=>h===1?0:h);
  return <>
    {demo(0,t`Toggle squash`,<Switch label={t`Toggle squash`} value={on} change={()=>setOn(!on)}/>)}
    {demo(1,t`Hold to confirm`,<button type="button" className={'action hold'+(hold===1?' running':'')} onPointerDown={e=>{if(e.button===0){e.currentTarget.setPointerCapture(e.pointerId);setHold(1);}}} onPointerUp={cancel} onPointerCancel={cancel} onBlur={cancel} onKeyDown={e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();if(!e.repeat)setHold(1);}}} onKeyUp={cancel} disabled={hold===2}>{hold===2?<Trans>Confirmed</Trans>:<><WatchIcon name="Trash2"/><Trans>Hold to delete</Trans></>}</button>)}
    {demo(2,t`Magnetic button`,<button type="button" ref={play} className="primary" {...magnetic} onClick={()=>play.current?.animate([{scale:1},{scale:.95},{scale:1}],{duration:160})}><span><WatchIcon name="Play"/><Trans>Play preview</Trans></span></button>)}
    {demo(3,t`Tap pill glide`,<Segments label={t`Period`} value={period} choices={[t`Day`,t`Week`,t`Month`,t`Year`]} change={setPeriod}/>)}
    {demo(4,t`Skeleton handoff`,<button type="button" className={loading?'mock waiting':'mock'} onClick={()=>setLoading(true)}><span><Trans>Reload</Trans></span></button>)}
    {demo(5,t`Button to progress`,<button type="button" className={progress>=0&&progress<100?'action working':'action'} disabled={progress>=0} style={{'--fill':Math.max(progress,0)/100} as React.CSSProperties} onClick={()=>setProgress(0)}>{progress<0?<><WatchIcon name="Download"/><Trans>Download</Trans></>:progress===100?<Trans>Complete</Trans>:progress+'%'}</button>)}
    {demo(6,t`Origin-aware menu`,<div className="example-menu"><button type="button" aria-label={t`More options`} aria-expanded={menu} onClick={()=>setMenu(!menu)}><WatchIcon name="Ellipsis"/></button>{menu&&<div><button type="button" onClick={()=>{setLiked(!liked);setMenu(false);}}><WatchIcon name="Heart"/>{liked?t`Remove favorite`:t`Add favorite`}</button></div>}</div>)}
    {demo(7,t`Search expand`,<div className={search?'miniSearch open':'miniSearch'}><button type="button" aria-label={t`Search`} onClick={()=>{setSearch(!search);if(!search)input.current?.focus();}}><WatchIcon name="Search"/></button><input ref={input} tabIndex={search?0:-1} type="search" aria-label={t`Demo search`} placeholder={t`Search titles`} value={query} onChange={e=>setQuery(e.target.value)}/></div>)}
    {demo(8,t`Velocity tilt`,<div className="scrub"><output style={{left:value+'%',transform:'translateX(-50%) rotate('+angle+'deg)'}}>{value}</output><input type="range" aria-label={t`Velocity tilt`} value={value} onChange={e=>move(e.target.valueAsNumber)}/></div>)}
    {demo(9,t`Liquid heart`,<LiquidHeart selected={liked} label={t`Favorite`} run={()=>setLiked(!liked)}/>)}
  </>;
}
