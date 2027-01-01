// Actual packaged WebView2, DOM observation and user-equivalent mouse/keyboard only.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const [portStr,phase,evidencePath,descriptorPath]=process.argv.slice(2);
const port=Number(portStr);
assert.ok(Number.isInteger(port)&&port>=1024&&port<=65535&&['add','remove','survivor'].includes(phase)&&evidencePath&&descriptorPath);
const pin=JSON.parse(await fs.readFile(descriptorPath,'utf8').then(s=>s.replace(/^\uFEFF/,'')));
assert.match(pin.revision,/^[0-9a-f]{40}$/);
assert.deepEqual(pin.sources.map(r=>r.id),['WEEBCENTRAL','MANGAGEKO']);
const expected=pin.sources.map(r=>{
 assert.equal(r.lang,'en');assert.equal(r.upstreamBroken,false);assert.equal(r.desktopReadable,true);
 assert.ok(typeof r.name==='string'&&r.name.trim()===r.name&&r.name.length>0&&typeof r.contentType==='string'&&!['BOOK','NOVEL'].includes(r.contentType));
 assert.ok(Array.isArray(r.domains)&&r.domains.length>0&&r.domains.every(d=>/^[a-z0-9.-]+$/.test(d))&&new Set(r.domains).size===r.domains.length);
 const binding=createHash('sha256').update(JSON.stringify(['kotatsu-redo',r.id,r.lang,r.contentType,[...r.domains].sort()])).digest('hex');
 return {engine:'kotatsu-redo',repository:'https://github.com/Kotatsu-Redo/kotatsu-parsers-redo',revision:pin.revision,id:r.id,binding,name:r.name,lang:r.lang};
});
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
  return await evaluate("(()=>{const el="+choose(selector,text)+";if(!el||el.disabled)return null;el.scrollIntoView({block:'center',inline:'center',behavior:'instant'});const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;const top=document.elementFromPoint(x,y);if(!top||!(el===top||el.contains(top)))return null;return{x,y};})()");
}
async function click(selector,text){
 const p=await until(()=>point(selector,text),45000,'Visible enabled real control absent: '+(text??selector));
 await call('Input.dispatchMouseEvent',{type:'mouseMoved',...p});
 await call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...p});
 await call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...p});
}



const landing='[data-page="desktop-landing"]',home=landing+'[data-view="home"]',rail='.tsugi-reading-rail';
const list='[data-ui="source-browser"]',dir='[data-ui="redo-source-directory"]';
const providerHosts=new Set(pin.sources.flatMap(r=>r.domains));
const providerRequests=[];let externalRequestCount=0;
ws.addEventListener('message',ev=>{
 try{const x=JSON.parse(String(ev.data));if(x.method!=='Network.requestWillBeSent')return;
  const u=new URL(x.params.request.url);
  if(!['http:','https:'].includes(u.protocol)||u.origin==='http://aiostreams.localhost'||['localhost','127.0.0.1','[::1]'].includes(u.hostname))return;
  externalRequestCount++;
  if([...providerHosts].some(h=>u.hostname===h||u.hostname.endsWith('.'+h)))providerRequests.push(u.hostname);
 }catch{}
});
const report={actual_ui:true,phase,exact_compiled_revision:pin.revision,externalRequestCount:0,providerRequests:[],result:'pending'};
async function snap(tag){const shot=await call('Page.captureScreenshot',{format:'png'});await fs.writeFile(evidencePath+'.'+tag+'.png',Buffer.from(shot.data,'base64'));}
async function browse(){
 if(!await exists(rail)){
  await until(()=>exists(landing),45000,'Actual Home or Reader absent');
  if(!await exists(home))await click(landing+' button','Explore first');
  await until(()=>exists(home),45000,'Actual Home view absent');
  await click(landing+' .tsugi-world-card[data-world="read"]');
  await until(()=>exists(rail),45000,'Actual Reader rail absent');
 }
 await click(rail+' button[title="Browse"], '+rail+' button[aria-label="Browse"]');
 await until(()=>exists(list),45000,'Actual unified Sources absent');
}
async function saved(){
 return await evaluate("JSON.parse(localStorage.getItem('tsugi-kotatsu-saved-sources-v1')??'[]')");
}
async function assertList(rows){
 const ids=rows.map(r=>r.id);
 await until(async()=>{
  const actual=await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(list+' [data-ui="saved-redo-source-row"]')})).map(el=>({id:el.getAttribute('data-redo-source'),name:el.getAttribute('aria-label'),enabled:!el.querySelector('.yomi-source-directory-main')?.disabled,remove:!!el.querySelector('button[aria-label="Remove source"]:not(:disabled)')}))`);
  return JSON.stringify(actual)===JSON.stringify(rows.map(r=>({id:r.id,name:r.name,enabled:true,remove:true})));
 },90000,'Exact enabled saved source list absent: '+ids.join(','));
 assert.equal(await evaluate('document.querySelectorAll('+JSON.stringify(list+' [data-ui="installed-source-row"]')+').length'),0);
 assert.deepEqual(await saved(),rows);
 assert.ok(!await exists('[data-ui="redo-catalogue"]'));
 assert.ok(!await exists('.tsugi-chapter-reader'));
}
async function fill(selector,value){
 await click(selector);
 await call('Input.dispatchKeyEvent',{type:'keyDown',key:'a',code:'KeyA',modifiers:2,windowsVirtualKeyCode:65});
 await call('Input.dispatchKeyEvent',{type:'keyUp',key:'a',code:'KeyA',modifiers:2,windowsVirtualKeyCode:65});
 await call('Input.insertText',{text:value});
 assert.equal(await evaluate('document.querySelector('+JSON.stringify(selector)+')?.value'),value);
}
try {
 await call('Network.enable');
 await browse();
 const caps=await evaluate("(()=>{const h=window.aiostreamsApp;return {platform:h.platform,nativeReaderRegistry:h.nativeReaderRegistry};})()");
 assert.deepEqual(caps,{platform:'windows',nativeReaderRegistry:true});
 if(phase==='add'){
  await until(()=>exists(list+' p','No sources yet. Add a Kotatsu source or install a Mihon extension.'),45000,'Fresh exact empty state absent');
  await assertList([]);
  await snap('empty');
  await click(list+' button','Add sources');
  await click('[aria-label="Extension engine"] button','Kotatsu');
  await until(()=>exists(dir),90000,'Actual compiled Kotatsu discovery absent');
  const filter=dir+' input[aria-label="Search Kotatsu sources"]';
  for(let i=0;i<expected.length;i++){
   const row=expected[i],selector=dir+' [data-redo-discover="'+row.id+'"]';
   await fill(filter,row.name);
   await until(()=>exists(selector+' .yomi-source-directory-name',row.name),90000,'Exact compiled source descriptor absent '+row.id);
   assert.ok(await exists(selector+' .yomi-source-directory-meta span','English'));
   assert.ok(await exists(selector+' .yomi-source-directory-meta span',pin.sources[i].contentType));
   assert.equal(await evaluate('document.querySelectorAll('+JSON.stringify(selector)+').length'),1);
   // Deliberately never click the source row or catalogue.
   await click(selector+' > button','Add source');
   await until(()=>exists(selector+' > button','Remove source'),45000,'Add action did not change exact row '+row.id);
   assert.deepEqual(await saved(),expected.slice(0,i+1));
  }
  await snap('discovery-added');
  await click(rail+' button[title="Browse"], '+rail+' button[aria-label="Browse"]');
  await until(()=>exists(list),45000,'Unified list absent after Add');
  await assertList(expected);
 }else if(phase==='remove'){
  await assertList(expected);
  await snap('restart-both');
  await click(list+' [data-redo-source="WEEBCENTRAL"] button[aria-label="Remove source"]');
  await assertList(expected.slice(1));
 }else{
  await assertList(expected.slice(1));
 }
 await snap('final');
 assert.deepEqual(providerRequests,[],'No source-host WebView request allowed while saving/removing');
 report.rows=await saved();report.result='pass';report.providerRequests=providerRequests;report.externalRequestCount=externalRequestCount;
 console.log('PASS actual installed source-selection phase '+phase+' '+report.rows.map(r=>r.id).join(','));
}catch(e){report.result='failed';report.error=e.message;report.providerRequests=providerRequests;report.externalRequestCount=externalRequestCount;throw e;}
finally{await fs.writeFile(evidencePath,JSON.stringify(report,null,2));await call('Network.disable').catch(()=>{});ws.close();}
