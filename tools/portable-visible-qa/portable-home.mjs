// Actual packaged portable WebView2, read-only DOM/bridge witness except visible Explore first onboarding.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const [portStr,evidencePath]=process.argv.slice(2);
const port=Number(portStr);
if(!Number.isInteger(port)||port<1024||port>65535||!evidencePath)throw new Error('Invalid portable QA inputs');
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
async function click(selector,text){
 const p=await until(()=>point(selector,text),45000,'Visible enabled real control absent: '+(text??selector));
 await call('Input.dispatchMouseEvent',{type:'mouseMoved',...p});
 await call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...p});
 await call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...p});
}


const started=Date.now();
const landing='[data-page="desktop-landing"]';
const home=landing+'[data-view="home"]';
try{
 await until(()=>exists(landing),45000,'Actual packaged desktop landing not visible');
 if(!await exists(home))await click(landing+' button','Explore first');
 await until(()=>exists(home),45000,'Actual packaged Home renderer not committed');
 await until(()=>exists(home+' .tsugi-world-card[data-world="read"]'),45000,'Actual Home Reader entry not visible');
 const flags=await evaluate("(()=>{const h=window.aiostreamsApp;return {origin:location.origin,ready:document.readyState,platform:h?.platform,backupStore:h?.backupStore,reader:h?.nativeReaderRegistry,readingSetup:h?.readingSetup,legacyViewer:h?.readingWebview};})()");
 assert.deepEqual(flags,{origin:'http://aiostreams.localhost',ready:'complete',platform:'windows',backupStore:true,reader:true,readingSetup:true,legacyViewer:false});
 // Actual rendered landing persists across several independent observations.
 for(let i=0;i<5;i++){assert.ok(await exists(home));assert.ok(await exists(home+' .tsugi-world-card[data-world="read"]'));await sleep(150);}
 const shot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false},10000);
 assert.ok(typeof shot.data==='string'&&shot.data.length>10000,'Actual WebView capture empty');
 await fs.writeFile(evidencePath+'.png',Buffer.from(shot.data,'base64'));
 await fs.writeFile(evidencePath,JSON.stringify({actualHome:true,rendererCommittedReady:true,flags,observedMs:Date.now()-started,stableSamples:5,source:target.url},null,2));
 console.log('PASS actual packaged Home WebView renderer committed and stable.');
}finally{ws.close();}
