import { flushSync } from 'react-dom';

const DURATION=360;

/** Shared-element expansion uses the decoded jacket already on screen.
 * Animate its clipping frame rather than stretching text or poster pixels. */
export async function morphMangaPanel(from: HTMLElement | null, update: () => void, destination: () => HTMLElement | null) {
  const box=from?.getBoundingClientRect();
  if (!from || !box?.width || !box.height || document.hidden ||
      matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.hasAttribute('data-manga-morph')) {
    update();
    return;
  }
  const image=from.querySelector<HTMLImageElement>('.tsugi-manga-cover img,.tsugi-novel-cover img')??from.querySelector<HTMLImageElement>('img');
  const overlay=document.createElement('div');
  overlay.dataset.ui='manga-morph-overlay';
  overlay.setAttribute('aria-hidden','true');
  Object.assign(overlay.style,{left:box.left+'px',top:box.top+'px',width:box.width+'px',height:box.height+'px'});
  if(image?.naturalWidth&&image.naturalHeight){
    // Draw the already decoded image without reading its pixels or issuing
    // another provider request. Canvas keeps its aspect ratio during resize.
    const canvas=document.createElement('canvas');
    const ratio=Math.min(1,1024/Math.max(image.naturalWidth,image.naturalHeight));
    canvas.width=Math.max(1,Math.round(image.naturalWidth*ratio));
    canvas.height=Math.max(1,Math.round(image.naturalHeight*ratio));
    try{canvas.getContext('2d')?.drawImage(image,0,0,canvas.width,canvas.height);}catch{ /* fall back to the existing surface */ }
    overlay.append(canvas);
  }
  const root=document.documentElement;
  root.setAttribute('data-manga-morph','');
  document.body.append(overlay);
  let target: HTMLElement | null = null;
  try {
    flushSync(update);
    target=destination();
    if(!target) return;
    const final=target.getBoundingClientRect();
    if(!final.width||!final.height) return;
    target.setAttribute('data-manga-morph-target','');
    // Keep the frame aspect-correct as it expands. Fade the actual panel in
    // near the end so chapter numbers never stretch with the artwork.
    const frame=(rect:DOMRect,opacity:number)=>({left:rect.left+'px',top:rect.top+'px',width:rect.width+'px',height:rect.height+'px',opacity});
    const motion=overlay.animate([frame(box,1),{...frame(final,.95),offset:.76},frame(final,0)],{duration:DURATION,easing:'cubic-bezier(.22,1,.36,1)'});
    const reveal=target.animate([{opacity:0},{opacity:0,offset:.55},{opacity:1}],{duration:DURATION,easing:'linear'});
    await Promise.all([motion.finished.catch(()=>{}),reveal.finished.catch(()=>{})]);
  } finally {
    overlay.remove();
    target?.removeAttribute('data-manga-morph-target');
    root.removeAttribute('data-manga-morph');
  }
}
