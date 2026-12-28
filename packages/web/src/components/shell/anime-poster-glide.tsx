import React from 'react';
import { GLIDE_MS } from '@/lib/input/glide';

// The outline follows the artwork, never the interactive hit box. The existing
// MediaRow/Embla remains responsible for drag, focus scrolling and restoration.
const cards = 'button:is([data-ui="poster-card"],.tsugi-anime-rank-card,.tsugi-discover-tile-main):not(:disabled)';
const artOf = (card: HTMLElement) => card.querySelector<HTMLElement>('[data-ui="poster-card-image"],.tsugi-discover-tile-art') ?? card;
const easing = 'cubic-bezier(.2,0,0,1)';

export function AnimePosterGlide({children,selected,onPreview,...props}:React.ComponentPropsWithoutRef<'div'>&{
  selected?:string; onPreview?(id:string):void;
}){
  const host=React.useRef<HTMLDivElement>(null);
  const clip=React.useRef<HTMLSpanElement>(null);
  const marker=React.useRef<HTMLSpanElement>(null);
  const update=React.useRef(()=>{});
  const latest=React.useRef({selected,onPreview});
  latest.current={selected,onPreview};
  React.useLayoutEffect(()=>{
    const root=host.current,viewport=clip.current,ring=marker.current;
    if(!root||!viewport||!ring)return;
    const reduced=matchMedia('(prefers-reduced-motion: reduce)');
    const forced=matchMedia('(forced-colors: active)');
    let hovered:HTMLElement|undefined,active:HTMLElement|undefined;
    let lastInput:'pointer'|'keyboard'='keyboard';
    let animation:Animation|undefined,frame=0,until=0;
    function cardOf(node:EventTarget|null){
      const card=node instanceof Element?node.closest<HTMLElement>(cards):null;
      return card&&root?.contains(card)?card:undefined;
    }
    function selectedCard(){
      const id=latest.current.selected;
      if(!id)return;
      return [...(root?.querySelectorAll<HTMLElement>('[data-anime-feature-id]')??[])].find(el=>el.dataset.animeFeatureId===id)
        ?.querySelector<HTMLElement>(cards)??undefined;
    }
    function current(){
      const focus=cardOf(document.activeElement);
      const pointer=hovered?.isConnected&&!hovered.hasAttribute('disabled')?hovered:undefined;
      if(lastInput==='pointer'&&pointer)return pointer;
      return focus?.matches(':focus-visible')?focus:pointer??selectedCard();
    }
    function clear(){
      active?.removeAttribute('data-anime-glide-current');
      active=undefined;
      animation?.cancel();
      viewport!.hidden=true;
    }
    const resize=new ResizeObserver(()=>wake());
    const changes=new MutationObserver(()=>wake());
    function paint(){
      if(!root||!viewport||!ring)return;
      const next=current();
      if(forced.matches||!next?.isConnected||!root.contains(next)){clear();return;}
      const changed=next!==active;
      const artwork=artOf(next);
      const old=changed&&!viewport.hidden?ring.getBoundingClientRect():null;
      if(changed){
        active?.removeAttribute('data-anime-glide-current');
        active=next;
        next.setAttribute('data-anime-glide-current','');
        changes.disconnect();
        const track=next.closest('.UI-Carousel__innerContent,[data-nav-row]');
        if(track)changes.observe(track,{attributes:true,attributeFilter:['style']});
        resize.disconnect();resize.observe(root);resize.observe(artwork);
      }
      const rootBox=root.getBoundingClientRect();
      const bounds=artwork.getBoundingClientRect();
      const row=next.closest('.UI-Carousel__content,[data-nav-self-scroll]');
      const box=(row&&root.contains(row)?row:root).getBoundingClientRect();
      if(!bounds.width||!bounds.height){clear();return;}
      const localX=box.left-rootBox.left-root.clientLeft;
      const localY=box.top-rootBox.top-root.clientTop;
      viewport.style.transform=`translate3d(${localX}px,${localY}px,0)`;
      viewport.style.width=box.width+'px';viewport.style.height=box.height+'px';
      ring.style.left=(bounds.left-box.left)+'px';ring.style.top=(bounds.top-box.top)+'px';
      ring.style.width=bounds.width+'px';ring.style.height=bounds.height+'px';
      ring.style.borderRadius=getComputedStyle(artwork).borderRadius;
      viewport.hidden=false;
      if(changed){
        animation?.cancel();
        if(old&&!reduced.matches&&old.width>0&&old.height>0){
          animation=ring.animate([
            {transform:`translate(${old.left-bounds.left}px,${old.top-bounds.top}px) scale(${old.width/bounds.width},${old.height/bounds.height})`},
            {transform:'none'},
          ],{duration:GLIDE_MS,easing});
        }
      }
      if(reduced.matches)animation?.cancel();
    }
    function tick(now:number){
      frame=0;paint();
      if(active&&now<until)frame=requestAnimationFrame(tick);
    }
    function wake(){
      // A bounded burst follows the shared carousel's 300 ms transform and
      // card hover lift; after settling no per-frame work is left running.
      until=performance.now()+360;
      frame ||= requestAnimationFrame(tick);
    }
    function preview(card:HTMLElement|undefined){
      const id=card?.closest<HTMLElement>('[data-anime-feature-id]')?.dataset.animeFeatureId;
      if(id&&id!==latest.current.selected)latest.current.onPreview?.(id);
    }
    function pointer(event:PointerEvent){
      if(event.pointerType!=='mouse'||event.buttons)return;
      const next=cardOf(event.target);
      if(next===hovered&&lastInput==='pointer')return;
      lastInput='pointer';hovered=next;preview(next);wake();
    }
    function leave(){hovered=undefined;wake();}
    function focus(event:FocusEvent){const card=cardOf(event.target);if(card?.matches(':focus-visible')){lastInput='keyboard';preview(card);}wake();}
    root.addEventListener('pointermove',pointer);
    root.addEventListener('pointerleave',leave);
    root.addEventListener('focusin',focus);
    root.addEventListener('focusout',wake);
    root.addEventListener('scroll',wake,true);
    window.addEventListener('resize',wake);
    reduced.addEventListener('change',wake);forced.addEventListener('change',wake);
    resize.observe(root);
    update.current=wake;wake();
    return()=>{
      cancelAnimationFrame(frame);clear();resize.disconnect();changes.disconnect();
      root.removeEventListener('pointermove',pointer);root.removeEventListener('pointerleave',leave);
      root.removeEventListener('focusin',focus);root.removeEventListener('focusout',wake);
      root.removeEventListener('scroll',wake,true);window.removeEventListener('resize',wake);
      reduced.removeEventListener('change',wake);forced.removeEventListener('change',wake);
      update.current=()=>{};
    };
  },[]);
  React.useLayoutEffect(()=>{update.current();},[selected,children]);
  return <div {...props} ref={host} className={['tsugi-anime-glide-region',props.className].filter(Boolean).join(' ')}>
    {children}<span ref={clip} className="tsugi-anime-glide-clip" aria-hidden="true" hidden>
      <span ref={marker} className="tsugi-anime-glide-marker"/>
    </span>
  </div>;
}
