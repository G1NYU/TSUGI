// Runs only on the separate ebook origin. No native bridge, account data,
// remote book URL or arbitrary JavaScript commands are part of this protocol.
import { createEpubNotes } from './epub-notes.mjs';

const stage = document.querySelector('#stage');
const allowedParent = location.origin === 'http://tsugi-books.localhost'
  ? 'http://aiostreams.localhost'
  : location.hostname === 'localhost' && location.protocol === 'http:'
    ? 'http://127.0.0.1:' + location.port : '';
const send = (type, data = {}) => parent.postMessage({channel:'tsugi-ebook', type, ...data}, allowedParent);
let view, ebookNotes, pdf, page = 1, rendering, sequence = 0, opened = false;
let font = 18, flow = 'paginated', tone = 'dark', family = 'serif', line = 1.65, measure = 'balanced', alignment = 'publisher', wantsCover = true;
let paragraphSpacing = null, pageMargin = null, customWidth = 640;
let pdfFit = 'width', pdfZoom = 100, pdfRotation = 0;
let ready = false, navigating = false;
const attached = new WeakSet();
function installKeys(doc) {
  if (!doc || attached.has(doc)) return;
  attached.add(doc);
  doc.addEventListener('keydown', event => {
    const element = event.target;
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        element?.closest?.('input,textarea,select,button,[contenteditable]:not([contenteditable="false"]),[role="textbox"]')) return;
    if (event.key === 'Escape') { send('exit-fullscreen'); return; }
    const direction = { ArrowLeft:'left', ArrowRight:'right', PageUp:'prev', PageDown:'next' }[event.key];
    if (!ready || typeof direction !== 'string') return;
    event.preventDefault();
    void navigate(direction).catch(()=>send('error'));
  });
}
async function navigate(direction) {
  if (!ready || navigating) return;
  navigating = true;
  try {
    if (pdf) {
      const delta = direction === 'left' || direction === 'prev' ? -1 : 1;
      const next = Math.min(pdf.numPages,Math.max(1,page+delta));
      if (next !== page) { page=next; await renderPDF(); }
    } else if (view?.renderer) {
      if (direction === 'left') await view.goLeft();
      else if (direction === 'right') await view.goRight();
      else if (direction === 'prev') await view.prev();
      else await view.next();
    }
  } finally { navigating=false; }
}
const finite = (n,min,max,fallback) => typeof n === 'number' && Number.isFinite(n) ? Math.max(min,Math.min(max,n)) : fallback;
const clean = value => typeof value === 'string' ? value.slice(0,1000) : '';
function applyStyle() {
  const colors = tone === 'paper' ? ['#f5efdc','#30291e'] : tone === 'light' ? ['#fff','#202020'] : ['#15171b','#e8e6df'];
  stage.style.background = colors[0];
  const renderer = view?.renderer;
  if (!renderer) return;
  const set = (name, value) => { if (renderer.getAttribute(name) !== value) renderer.setAttribute(name,value); };
  set('max-inline-size', (measure === 'custom' ? customWidth : {narrow:520,balanced:640,wide:760}[measure])+'px');
  set('max-column-count', '1');
  for (const edge of ['top','right','bottom','left']) {
    const name = 'margin-'+edge;
    if (pageMargin===null) { if (renderer.hasAttribute(name)) renderer.removeAttribute(name); }
    else set(name,pageMargin+'px');
  }
  set('flow', flow);
  const fontStyle = family === 'publisher' ? '' : 'font-family:'+(family === 'sans' ? 'system-ui, sans-serif' : 'Georgia, serif')+' !important;';
  const alignmentStyle = alignment === 'publisher' ? '' : 'text-align:'+alignment+' !important;';
  const paragraphStyle = paragraphSpacing === null ? '' : ' p { margin-block-start:0 !important; margin-block-end:'+paragraphSpacing+'em !important; }';
  renderer.setStyles?.('html { color-scheme: '+(tone==='dark'?'dark':'light')+'; background:'+colors[0]+' !important; color:'+colors[1]+' !important; } body, p { '+fontStyle+' font-size:'+font+'px !important; line-height:'+line+' !important; '+alignmentStyle+' }'+paragraphStyle);

}
function appearance(message) {
  font = finite(message.font,12,42,font);
  line = finite(message.line,1.35,2.15,line);
  family = ['sans','publisher'].includes(message.family) ? message.family : 'serif';
  alignment = ['start','justify'].includes(message.alignment) ? message.alignment : 'publisher';
  paragraphSpacing = finite(message.paragraphSpacing,0,1.5,null);
  pageMargin = finite(message.pageMargin,0,64,null);
  measure = ['narrow','wide','custom'].includes(message.measure) ? message.measure : 'balanced';
  customWidth = Math.round(finite(message.customWidth,320,1200,640));
  tone = ['dark','paper','light'].includes(message.tone) ? message.tone : tone;
  flow = message.flow === 'scrolled' ? 'scrolled' : 'paginated';
  const fit = ['width','page','actual','custom'].includes(message.pdfFit) ? message.pdfFit : pdfFit;
  const zoom = finite(message.pdfZoom,50,200,pdfZoom);
  const rotation = [0,90,180,270].includes(message.pdfRotation) ? message.pdfRotation : pdfRotation;
  const relayout = fit !== pdfFit || (fit === 'custom' && zoom !== pdfZoom) || rotation !== pdfRotation;
  pdfFit = fit; pdfZoom = zoom; pdfRotation = rotation;
  applyStyle();
  return relayout;
}
function flatten(items, depth=0, output=[]) {
  if (depth>8 || !Array.isArray(items)) return output;
  for (const item of items) {
    if (output.length>=500) break;
    if (typeof item?.href==='string' && typeof item?.label==='string' && item.href.length<=4000)
      output.push({label:clean(item.label),target:item.href,depth});
    flatten(item?.subitems,depth+1,output);
  }
  return output;
}
// Convert embedded raster art to a bounded PNG inside the isolated renderer.
async function thumbnail(source, width, height) {
  if (!wantsCover || !width || !height || width*height > 24_000_000) return;
  const scale=Math.min(1,320/width,480/height);
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(width*scale));
  canvas.height=Math.max(1,Math.round(height*scale));
  canvas.getContext('2d').drawImage(source,0,0,canvas.width,canvas.height);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  if(blob && blob.size<=512*1024){wantsCover=false;send('cover',{cover:blob});}
}
async function epubCover(book) {
  if(!wantsCover)return;
  const blob=await book.getCover?.();
  if(!(blob instanceof Blob)||!['image/png','image/jpeg','image/webp','image/gif'].includes(blob.type)||blob.size>8*1024*1024)return;
  const image=await createImageBitmap(blob);
  try{await thumbnail(image,image.width,image.height);}finally{image.close();}
}
function scrollFraction(scroll, size, viewport) {
  return Math.max(0, Math.min(1, scroll / Math.max(1, size-viewport)));
}
async function renderPDF(preserveScroll = false) {
  const id = ++sequence, number = page;
  rendering?.cancel();
  const current = await pdf.getPage(number);
  if (id !== sequence) return;
  const rotation = (current.rotate + pdfRotation) % 360;
  const first = current.getViewport({scale:1,rotation});
  const fitWidth = Math.min(2,Math.max(.05,(stage.clientWidth-24)/first.width));
  const fitHeight = Math.min(2,Math.max(.05,(stage.clientHeight-24)/first.height));
  const desired = pdfFit==='page' ? Math.min(fitWidth,fitHeight) :
    pdfFit==='actual' ? 1 : pdfFit==='custom' ? pdfZoom/100 : fitWidth;
  const ratio = Math.min(2,window.devicePixelRatio||1);
  const area = first.width*first.height;
  if (!Number.isFinite(area) || area<=0) throw Error('Invalid PDF page size');
  // Keep large scans/zoom bounded. The small headroom leaves room for canvas
  // integer rounding when the requested size reaches the pixel budget.
  const scale = Math.min(desired,Math.sqrt(23_900_000/area)/ratio);
  const viewport = current.getViewport({scale,rotation});
  const width = Math.ceil(viewport.width*ratio), height = Math.ceil(viewport.height*ratio);
  if (!Number.isFinite(width*height) || width*height>24_000_000) throw Error('Page too large');
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  canvas.style.width = viewport.width+'px'; canvas.style.height = viewport.height+'px';
  const task = current.render({canvasContext:canvas.getContext('2d'),viewport,transform:ratio===1?null:[ratio,0,0,ratio,0,0]});
  rendering = task;
  try { await task.promise; } catch(error) {
    if (id!==sequence || error?.name==='RenderingCancelledException') return;
    throw error;
  }
  if (id!==sequence) return;
  const samePage = preserveScroll && stage.dataset.page === String(number);
  const top = samePage ? scrollFraction(stage.scrollTop,stage.scrollHeight,stage.clientHeight) : 0;
  const left = samePage ? scrollFraction(Math.abs(stage.scrollLeft),stage.scrollWidth,stage.clientWidth) : 0;
  stage.replaceChildren(canvas);
  stage.dataset.page=String(number);
  stage.scrollTop=top*Math.max(0,stage.scrollHeight-stage.clientHeight);
  stage.scrollLeft=left*Math.max(0,stage.scrollWidth-stage.clientWidth);
  if (number===1 && wantsCover) await thumbnail(canvas,canvas.width,canvas.height).catch(()=>{});
  if (id===sequence) send('progress',{position:number,fraction:number/pdf.numPages});
}
async function open(message) {
  const file=message.file;
  if (opened || !(file instanceof File) || file.size<=0 || file.size>128*1024*1024) throw Error('Invalid local file');
  const bytes=new Uint8Array(await file.slice(0,5).arrayBuffer());
  opened=true;
  wantsCover=message.hasCover!==true;
  appearance(message);
  if (/\.pdf$/i.test(file.name) && bytes.join(',')==='37,80,68,70,45') {
    const engine=await import('./engine/vendor/pdfjs/pdf.mjs');
    engine.GlobalWorkerOptions.workerSrc=new URL('./engine/vendor/pdfjs/pdf.worker.mjs',import.meta.url).href;
    pdf=await engine.getDocument({
      data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false,enableXfa:false,cMapPacked:true,
      cMapUrl:new URL('./engine/vendor/pdfjs/cmaps/',import.meta.url).href,
      standardFontDataUrl:new URL('./engine/vendor/pdfjs/standard_fonts/',import.meta.url).href,
    }).promise;
    if(pdf.numPages<1||pdf.numPages>20000)throw Error('Unsupported page count');
    page=Math.trunc(finite(message.position,1,pdf.numPages,1)); stage.classList.add('pdf');
    await renderPDF();
    ready=true;
    send('opened',{title:file.name.replace(/\.pdf$/i,''),format:'pdf',pages:pdf.numPages,toc:[]});
  } else if (/\.epub$/i.test(file.name) && bytes[0]===80 && bytes[1]===75 && bytes[2]===3 && bytes[3]===4) {
    const engine=await import('./engine/view.js');
    // Force a normal EPUB MIME/name so other Foliate formats are never selected.
    const book=await engine.makeBook(new File([file],'local.epub',{type:'application/epub+zip'}));
    if(!book?.sections?.length||book.sections.length>5000)throw Error('Unsupported EPUB');
    view=document.createElement('foliate-view');
    view.addEventListener('external-link',event=>event.preventDefault());
    // Foliate emits each loaded chapter document; key events do not bubble
    // out of its nested, script-disabled EPUB iframe.
    view.addEventListener('load',event=>{installKeys(event.detail?.doc);requestAnimationFrame(()=>ebookNotes?.render());});
    function publishLocation(detail) {
      if (typeof detail?.cfi==='string' && detail.cfi.length<=4000) {
        const chapter = detail.tocItem?.href;
        send('progress',{position:detail.cfi,fraction:finite(detail.fraction,0,1,0),chapter:typeof chapter==='string' && chapter.length<=4000 ? chapter : ''});
      }
    }
    view.addEventListener('relocate',event=>{ if (ready) {publishLocation(event.detail);ebookNotes?.render();} });
    stage.append(view);
    await view.open(book);
    applyStyle();
    await view.init({lastLocation:typeof message.position==='string'&&message.position.startsWith('epubcfi(')?message.position:null,showTextStart:true});
    ready=true;
    ebookNotes=createEpubNotes(view,send);
    for (const {doc} of view.renderer.getContents?.()??[]) installKeys(doc);
    const raw=book.metadata?.title;
    const title=typeof raw==='string'?raw:raw&&typeof raw==='object'?Object.values(raw).find(v=>typeof v==='string'):'';
    send('opened',{title:clean(title)||file.name.replace(/\.epub$/i,''),format:'epub',toc:flatten(book.toc),reflowable:typeof view.renderer.setStyles === 'function'});
    publishLocation(view.lastLocation);
    void epubCover(book).catch(()=>{});
  } else throw Error('Unsupported book type');
}
async function handle(message) {
  switch(message.type) {
    case 'hello':send('ready');break;
    case 'open':await open(message);break;
    case 'next':case 'prev':case 'left':case 'right':await navigate(message.type);break;
    case 'go':
      if(view?.renderer && typeof message.target==='string' && message.target.length<=4000)await view.goTo(message.target);
      else if(pdf && typeof message.target==='number'){page=Math.trunc(finite(message.target,1,pdf.numPages,page));await renderPDF();}
      break;
    case 'appearance':if(appearance(message)&&pdf&&ready)await renderPDF(true);break;
    case 'notes-capture':await ebookNotes?.capture(message.request);break;
    case 'notes-highlights':ebookNotes?.update(message.rows);break;
    case 'notes-jump':await ebookNotes?.jump(message.id);break;
  }
}
if(window.parent!==window && allowedParent) {
  installKeys(document);
  window.addEventListener('message',event=>{
    if(event.origin!==allowedParent||event.source!==parent||event.data?.channel!=='tsugi-ebook')return;
    void handle(event.data).catch(()=>send('error'));
  });
  let timer;
  window.addEventListener('resize',()=>{clearTimeout(timer);timer=setTimeout(()=>{if(pdf&&ready)void renderPDF(true).catch(()=>send('error'));},180);});
  send('ready');
}
