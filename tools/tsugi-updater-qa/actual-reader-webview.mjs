// Real bundled WebView2 UI and one separately labelled read-only native Status probe.
// No bridge replacement, fixture activation, storage injection, routing or synthetic responses.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const [portStr,fixtureLog,evidencePath] = process.argv.slice(2);
const port=Number(portStr);
if(!Number.isInteger(port)||port<1024||port>65535||!fixtureLog||!evidencePath)throw Error('Invalid authored website QA inputs');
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


const source='[data-ui="web-sources"]',viewer='dialog.tsugi-web-source-viewer',review='[data-ui="web-source-review"]';
const landing='[data-page="desktop-landing"]',home=landing+'[data-view="home"]',rail='.tsugi-reading-rail';
const start=Date.now(),report={actual_ui:true,authored_https_fixture:true,phases:{}};
const expected=[
 {title:'Authored Amber Atlas',path:'/title/amber',progress:'Chapter 2 / 10'},
 {title:'Authored Blue Garden',path:'/title/blue',progress:'Chapter 3 / 12'},
 {title:'Authored Copper Story',path:'/title/copper',progress:'Chapter 4 / 14'}
];
async function logs(){return (await fs.readFile(fixtureLog,'utf8')).trim().split('\n').filter(Boolean).map(x=>JSON.parse(x));}
async function hit(path,count=1){return until(async()=>{const rows=await logs();return rows.filter(r=>r.path===path&&r.method==='GET').length>=count;},30000,'Exact authored HTTPS request absent: '+path);}
async function snap(tag){const shot=await call('Page.captureScreenshot',{format:'png'});await fs.writeFile(evidencePath+'.'+tag+'.png',Buffer.from(shot.data,'base64'));}
async function fill(selector,value){await click(selector);await call('Input.insertText',{text:value});assert.equal(await evaluate('document.querySelector('+JSON.stringify(selector)+')?.value'),value);}
async function capture(count){
 await click(source+' button','Open website');
 await hit('/library',count);
 await hit('/probe?bridge=0&page=%2Flibrary',count);
 await until(()=>point(viewer+' button','Capture current page'),45000,'Actual child capture action not ready');
 // The document script only requests /probe after load; this is a real
 // child-WebView network witness, not a parent DOM or synthetic bridge.
 await click(viewer+' button','Capture current page');
 await until(()=>exists(review+' h2','Review captured titles'),45000,'Native captured review absent');
 await until(async()=>!await exists(viewer),10000,'Viewer remained open after native capture');
 const rows=await evaluate("Array.from(document.querySelectorAll("+JSON.stringify(review+' .tsugi-web-source-review-list label')+")).map(el=>({title:el.querySelector('.tsugi-web-source-review-title')?.textContent.trim(),progress:el.querySelector('small')?.textContent.trim(),checked:el.querySelector('input')?.checked}))");
 assert.deepEqual(rows,expected.map(x=>({title:x.title,progress:x.progress,checked:true})));
 const captureData=await until(()=>evaluate("globalThis.__tsugiWebCapture"),10000,'Actual native WebSourceResult capture not observed');
 assert.equal(captureData.url,'https://fixture.example.com/library');
 assert.equal(captureData.truncated,false);
 assert.deepEqual(captureData.items.map(x=>({title:x.title,path:new URL(x.url).pathname,progress:x.progress})),expected);
 return rows;
}
async function shelf(){
 return evaluate("Array.from(document.querySelectorAll("+JSON.stringify(source+' .tsugi-web-source-grid button')+")).map(el=>({title:el.querySelector('strong')?.textContent.trim(),progress:el.querySelector('small')?.textContent.trim()}))");
}
try{
 await until(()=>exists(landing),45000,'Actual Home not visible');
 if(!await exists(home))await click(landing+' button','Explore first');
 await until(()=>exists(home),45000,'Actual Home view absent');
 const capabilities=await evaluate("(()=>{const h=window.aiostreamsApp;return {platform:h.platform,backupStore:h.backupStore,readingWebview:h.readingWebview,nativeReaderRegistry:h.nativeReaderRegistry};})()");
 assert.deepEqual(capabilities,{platform:'windows',backupStore:true,readingWebview:false,nativeReaderRegistry:true});
 report.phases.bridge=capabilities;
 await click(landing+' .tsugi-world-card[data-world="read"]');
 await until(()=>exists(rail),45000,'Actual Reader rail absent');
 await click(rail+' button[title="Browse"], '+rail+' button[aria-label="Browse"]');
 await click('[aria-label="Browse sections"] button','Web sources');
 await until(()=>exists(source+' h2','Your web shelf is empty'),45000,'Actual independent Web Sources shelf empty state absent');
 await evaluate("(()=>{globalThis.__tsugiWebCapture=null;globalThis.__tsugiWebCaptureStop=window.aiostreamsApp.subscribe(m=>{if(m?.type==='web-source-result'&&m.error==null&&Array.isArray(m.data?.items))globalThis.__tsugiWebCapture=m.data;});return true;})()");
 await click(source+' button','Add website');
 await fill(source+' input[maxlength="100"]','Authored local website fixture');
 await fill(source+' input[type="url"]','https://fixture.example.com/library');
 await click(source+' form button[type="submit"]','Add website');
 await until(()=>exists(source+' h2','Authored local website fixture'),45000,'Actual website source not registered');
 report.phases.capture=await capture(1);
 await snap('review-all');
 await click(review+' .tsugi-web-source-review-list label:nth-child(3) input');
 const checked=await evaluate("Array.from(document.querySelectorAll("+JSON.stringify(review+' .tsugi-web-source-review-list input')+")).map(el=>el.checked)");
 assert.deepEqual(checked,[true,true,false]);
 await click(review+' button','Save selected titles');
 await until(()=>exists(source+' p','Website library saved. Existing titles not present in the capture were kept.'),45000,'Native reviewed shelf save absent');
 const wanted=expected.slice(0,2).map(x=>({title:x.title,progress:x.progress}));
 assert.deepEqual(await shelf(),wanted);
 report.phases.saved=wanted;
 await snap('saved-two');
 // Actual click on the saved card opens its authored same-origin page.
 await click(source+' .tsugi-web-source-grid button:first-child');
 await hit('/title/amber'); await hit('/probe?bridge=0&page=%2Ftitle%2Famber');
 await click(viewer+' button','Back to shelf');
 await until(async()=>!await exists(viewer),10000,'Saved title viewer did not close');
 report.phases.opened_saved_title=true;
 await evaluate('globalThis.__tsugiWebCapture=null');
 report.phases.second_capture=await capture(2);
 await click(review+' button','Cancel');
 await until(async()=>!await exists(review),10000,'Capture Cancel did not close review');
 assert.deepEqual(await shelf(),wanted,'Cancel must preserve previously saved two cards');
 await evaluate("(()=>{globalThis.__tsugiWebCaptureStop?.();return true;})()");
 const requestRows=await logs();
 assert.ok(requestRows.every(r=>r.host==='fixture.example.com'&&r.remote==='127.0.0.1'&&r.method==='GET'));
 assert.ok(!requestRows.some(r=>r.path.startsWith('/probe?bridge=1')));
 report.phases.cancel_preserves_shelf=true;report.phases.authored_child_https_requests=requestRows;
 report.elapsed_ms=Date.now()-start;
 await fs.writeFile(evidencePath,JSON.stringify(report,null,2));
 console.log('WEB_SOURCE_ACTUAL '+JSON.stringify(report));
}catch(e){
 const state=await evaluate("(()=>({alerts:[...document.querySelectorAll('[role=alert]')].map(e=>e.textContent.trim()).slice(0,5),headings:[...document.querySelectorAll('h1,h2,h3')].map(e=>e.textContent.trim()).slice(0,15)}))()").catch(()=>null);
 console.error('Authored Web Sources witness: '+JSON.stringify(state));
 await snap('failure').catch(()=>{});throw e;
}finally{ws.close()}
