// Real bundled WebView2 UI only. No renderer bridge invocation, network routing,
// storage writes, release interception or synthetic release metadata.
import fs from 'node:fs/promises';
const [portStr, mode, evidencePath] = process.argv.slice(2);
const port = Number(portStr);
if (!Number.isInteger(port) || port < 1024 || port > 65535 ||
    !['onboard','home','browse','return-home','home-resume','resume','leave-reader-home'].includes(mode)) throw new Error('Invalid Reader RAM test inputs');
const sleep = n => new Promise(resolve => setTimeout(resolve, n));
const deadline = (ms) => Date.now()+ms;
async function until(fn, ms, desc) { const end=deadline(ms); let last; do {
  try { const v=await fn(); if(v) return v; } catch(e){if(e.fatal)throw e;last=e;}
  await sleep(100);
} while(Date.now()<end); throw new Error(desc+(last?': '+last.message:'')); }
function localTarget(row) {
  try {
    const page=new URL(row.url);
    const ws=new URL(row.webSocketDebuggerUrl);
    return row.type==='page' && page.origin==='http://aiostreams.localhost' &&
      ws.protocol==='ws:' && ['127.0.0.1','localhost','[::1]'].includes(ws.hostname) &&
      Number(ws.port)===port && ws.pathname.startsWith('/devtools/page/');
  } catch{return false}
}
const target=await until(async()=>{
  const r=await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(1500)});
  if(!r.ok)return null;
  const rows=(await r.json()).filter(localTarget);
  if(rows.length!==1)return null;
  return rows[0];
},45000,'Exact single bundled WebView2 CDP target not found');
const ws=new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve,reject)=>{
  const t=setTimeout(()=>reject(new Error('WebView2 websocket timeout')),10000);
  ws.addEventListener('open',()=>{clearTimeout(t);resolve();},{once:true});
  ws.addEventListener('error',()=>{clearTimeout(t);reject(new Error('WebView2 websocket error'));},{once:true});
});
let seq=0; const pending=new Map();
ws.addEventListener('message',ev=>{
  try{const x=JSON.parse(String(ev.data)),p=pending.get(x.id);if(!p)return;
    pending.delete(x.id);clearTimeout(p.timer);x.error?p.reject(new Error('CDP '+x.error.message)):p.resolve(x.result);
  }catch{}
});
ws.addEventListener('close',()=>{for(const p of pending.values()){clearTimeout(p.timer);p.reject(new Error('CDP closed'));}pending.clear()});
function call(method,params={},timeout=8000){
  return new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(new Error('CDP timeout '+method));},timeout);
    pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));});
}
async function evaluate(expression){
  const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  if(r.exceptionDetails)throw new Error('Read-only DOM expression failed');
  return r.result.value;
}
const visibleCode="el=>{const r=el.getBoundingClientRect();const s=getComputedStyle(el);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'&&!!el.closest('body')}";
const choose=(selector,text)=>"Array.from(document.querySelectorAll("+JSON.stringify(selector)+")).find(el=>("+visibleCode+")(el)"+(text===undefined?"":"&&el.textContent.trim()==="+JSON.stringify(text))+")";
async function exists(selector,text){return Boolean(await evaluate("Boolean("+choose(selector,text)+")"));}
async function point(selector,text){
  return await evaluate("(()=>{const el="+choose(selector,text)+";if(!el||el.disabled)return null;el.scrollIntoView({block:'center',inline:'center'});const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;const top=document.elementFromPoint(x,y);if(!top||!(el===top||el.contains(top)))return null;return{x,y};})()");
}
async function click(selector,text,last=false){
  const p=await until(()=>point(selector,text),15000,'Visible enabled real control absent: '+(text??selector));
  await call('Input.dispatchMouseEvent',{type:'mouseMoved',...p});
  await call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...p});
  if(last){
    // Persist the dispatch witness just before the real mouse release. The
    // old WebView may close before acknowledging the CDP request.
    const msg={id:++seq,method:'Input.dispatchMouseEvent',params:{type:'mouseReleased',button:'left',clickCount:1,...p}};
    ws.send(JSON.stringify(msg));
    await fs.writeFile(evidencePath,JSON.stringify({mode:'install',actual_mouse_release_dispatched:true,utc:new Date().toISOString()}));
    return;
  }
  await call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...p});
}

const landing='[data-page="desktop-landing"]';
const home=landing+'[data-view="home"]';
const rail='.tsugi-reading-rail';
const start=Date.now();
async function witnessHome(){
  await until(()=>exists(home),45000,'Actual Home view not visible');
}

async function clickExpression(expr,description){
  const p=await until(()=>evaluate("(()=>{const el="+expr+";if(!el||el.disabled)return null;el.scrollIntoView({block:'center',inline:'center'});const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;const top=document.elementFromPoint(x,y);if(!top||!(el===top||el.contains(top)))return null;return{x,y};})()"),30000,'Exact real control absent: '+description);
  await call('Input.dispatchMouseEvent',{type:'mouseMoved',...p});
  await call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...p});
  await call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...p});
}
const resumeDialog="Array.from(document.querySelectorAll('[role=dialog],dialog')).find(el=>("+visibleCode+")(el)&&((el.getAttribute('aria-label')||'')==='Up next'||Array.from(el.querySelectorAll('h1,h2,h3')).some(h=>h.textContent.trim()==='Up next')))";
const exactArticle="Array.from(("+resumeDialog+")?.querySelectorAll('article')??[]).find(el=>("+visibleCode+")(el)&&Array.from(el.querySelectorAll('h1,h2,h3,h4')).some(h=>h.textContent.trim()==='TSUGI Local QA')&&el.innerText.includes('Chapter 01'))";
async function upNext(){
  await witnessHome();
  await clickExpression("Array.from(document.querySelectorAll('[data-page=desktop-landing] .tsugi-world-toolbar button')).find(el=>("+visibleCode+")(el)&&((el.getAttribute('aria-label')||'')==='Up next'||el.textContent.trim()==='Up next'))","Up next");
  await until(()=>evaluate("Boolean("+exactArticle+")"),120000,"Exact original local title and chapter absent in real Home Up next");
}

try{
 if(mode==='onboard'){
   await until(()=>exists(landing),45000,'Actual desktop landing not visible');
   if(!await exists(home)){
     // Public 1.1.10 uses the welcome card's genuine Explore first action;
     // Make it yours opens App settings, not the old onboarding modal.
     await click(landing+' button','Explore first');
   }
   await witnessHome();
 } else if(mode==='home'){
   await witnessHome();
 } else if(mode==='home-resume'||mode==='resume'){
   await upNext();
   if(mode==='home-resume'){
     await clickExpression("Array.from(("+resumeDialog+")?.querySelectorAll('button')??[]).find(el=>("+visibleCode+")(el)&&((el.getAttribute('aria-label')||'')==='Close'||el.textContent.trim()==='Close'))","Close Up next");
   }else{
     await clickExpression("Array.from(("+exactArticle+")?.querySelectorAll('button')??[]).find(el=>("+visibleCode+")(el)&&((el.getAttribute('aria-label')||'')==='Resume'||el.textContent.trim()==='Resume'))","Resume exact local title and chapter");
     const state=await until(async()=>{
       const v=await evaluate("(()=>{const el=document.querySelector('.tsugi-chapter-reader');if(!el)return null;const jump=el.querySelector('input.tsugi-chapter-jump');const chapter=el.querySelector('button[aria-label=\"Chapter list\"] .tsugi-reader-chapter-label');const loaded=Array.from(el.querySelectorAll('.tsugi-chapter-pages img')).some(i=>i.complete&&i.naturalWidth>0);return jump&&chapter?{index:Number(jump.value),count:Number(jump.max)+1,chapter:chapter.textContent.trim(),imageLoaded:loaded}:null;})()");
       return v&&v.index===1&&v.count===3&&v.chapter==='Chapter 01'&&v.imageLoaded?v:null;
     },120000,'Actual local Reader exact page 2 of 3 did not render');
     await fs.writeFile(evidencePath,JSON.stringify({mode,actual_ui:true,...state,elapsed_ms:Date.now()-start}));
     console.log('RAM_UI_PHASE resume exact local chapter/page '+JSON.stringify(state));
   }
 } else if(mode==='browse'){
   await witnessHome();
   const clicked=Date.now();
   await click(landing+' .tsugi-world-card[data-world="read"]');
   await until(()=>exists(rail),90000,'Actual Reader rail not visible');
   // Empty-library source browse is the visible explicit primary action.
   // Wait for real library load instead of trying an obscured compact rail.
   const emptyBrowse='[data-page="read"] .tsugi-reading-empty button';
   await until(()=>exists(emptyBrowse,'Browse sources'),90000,'Actual empty-library Browse sources action absent');
   await click(emptyBrowse,'Browse sources');
   const result=await until(async()=>{
     const state=await evaluate("(()=>{const root=document.querySelector('[data-page=read]');if(!root)return null;const header=Array.from(root.querySelectorAll('h2')).find(x=>x.textContent.trim()==='Installed sources');if(!header)return null;const status=header.parentElement?.querySelector('[role=status]')?.textContent.trim()??'';const empty=root.innerText.includes('No installed sources. Install an extension to start browsing.');return {status,empty};})()");
     return state&&(state.empty||state.status.includes('sources shown'))?state:null;
   },120000,'Actual Reader installed source list did not finish loading');
   await fs.writeFile(evidencePath,JSON.stringify({mode,actual_ui:true,elapsed_ms:Date.now()-clicked,source_list:result}));
   console.log('RAM_UI_PHASE browse source list ready '+JSON.stringify(result));
 } else {
   if(mode==='leave-reader-home'){
     await click('.tsugi-chapter-reader .tsugi-reader-exit');
     await until(()=>exists(rail),90000,'Reader rail did not reappear after exact chapter close');
   }
   await until(()=>exists(rail),15000,'Reader rail absent before leaving');
   await click(rail+' button[aria-label="All media"], '+rail+' button[title="All media"]');
   await witnessHome();
 }
 if(mode!=='browse'&&mode!=='resume'){
   await fs.writeFile(evidencePath,JSON.stringify({mode,actual_ui:true,elapsed_ms:Date.now()-start}));
   console.log('RAM_UI_PHASE '+mode+' ready');
 }
}catch(e){
 const state=await evaluate("(()=>({headings:Array.from(document.querySelectorAll('h1,h2')).map(x=>x.textContent.trim()).slice(0,12),buttons:Array.from(document.querySelectorAll('button')).filter(x=>x.getBoundingClientRect().width>0).map(x=>x.getAttribute('aria-label')||x.textContent.trim()).filter(Boolean).slice(0,24)}))()").catch(()=>null);
 console.error('Disposable UI witness: '+JSON.stringify(state));throw e;
}finally{ws.close()}
