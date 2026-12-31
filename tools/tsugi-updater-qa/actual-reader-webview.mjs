// Real bundled WebView2 UI and one separately labelled read-only native Status probe.
// No bridge replacement, fixture activation, storage injection, routing or synthetic responses.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
const [portStr,fixtureLog,evidencePath,pidRaw,consentScript,pwshExe] = process.argv.slice(2);
const appPid=Number(pidRaw);
if(!Number.isSafeInteger(appPid)||appPid<1||!consentScript||!pwshExe)throw Error('Missing exact fixture app and consent helper');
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
 const capabilities=await evaluate("(()=>{const h=window.aiostreamsApp;return {platform:h.platform,backupStore:h.backupStore,readingWebview:h.readingWebview,nativeReaderRegistry:h.nativeReaderRegistry,webReaderPages:h.webReaderPages};})()");
 assert.deepEqual(capabilities,{platform:'windows',backupStore:true,readingWebview:false,nativeReaderRegistry:true,webReaderPages:true});
 report.phases.bridge=capabilities;
 await click(landing+' .tsugi-world-card[data-world="read"]');
 await until(()=>exists(rail),45000,'Actual Reader rail absent');
 await click(rail+' button[title="Browse"], '+rail+' button[aria-label="Browse"]');
 await click('[aria-label="Browse sections"] button','Web sources');
 await until(()=>exists(source+' h2','Your web shelf is empty'),45000,'Actual independent Web Sources shelf empty state absent');
 await evaluate("(()=>{globalThis.__tsugiWebCapture=null;globalThis.__tsugiWebEvents=[];globalThis.__tsugiWebCaptureStop=window.aiostreamsApp.subscribe(m=>{if(m?.type==='web-source-result'){globalThis.__tsugiWebEvents.push({request:m.request,error:m.error,data:m.data});if(m.error==null&&Array.isArray(m.data?.items))globalThis.__tsugiWebCapture=m.data;}});return true;})()");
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
 // Capture the exact chapter list from the selected saved title.
 await click(source+' .tsugi-web-source-grid button:first-child');
 await hit('/title/amber',2); await hit('/probe?bridge=0&page=%2Ftitle%2Famber',2);
 await click(viewer+' button','Capture chapters');
 await until(()=>exists('.tsugi-web-chapters h2','Authored Amber Atlas'),45000,'Exact chapter list was not captured');
 assert.ok(await exists('.tsugi-web-chapters button span','Chapter 1'));
 assert.ok(await exists('.tsugi-web-chapters button span','Chapter 2'));
 const chapterCapture=await evaluate('globalThis.__tsugiWebCapture');
 assert.equal(chapterCapture.url,'https://fixture.example.com/title/amber');
 assert.deepEqual(chapterCapture.items.map(x=>({title:x.title,path:new URL(x.url).pathname})),[{title:'Chapter 1',path:'/chapter/amber'},{title:'Chapter 2',path:'/chapter/redirect'}]);
 report.phases.captured_selected_chapters=true;
 // The authored second chapter navigates same-origin to a different exact URL.
 // The selected chapter must be rejected before native consent or net fetch.
 await click('.tsugi-web-chapters button span','Chapter 2');
 await hit('/chapter/redirect');await hit('/chapter/changed');await hit('/probe?bridge=0&page=%2Fchapter%2Fchanged');
 const countBefore=await evaluate('globalThis.__tsugiWebEvents.length');
 await click(viewer+' button','Read captured pages');
 await until(()=>exists(viewer+' [role="alert"]','Open the exact public chapter first, or read it in the website viewer.'),45000,'Changed selected chapter did not fail closed');
 assert.ok(!(await evaluate('globalThis.__tsugiWebEvents.slice('+countBefore+').some(x=>x.data?.capturedOnly)')));
 assert.ok(!await exists('.tsugi-chapter-reader'));
 report.phases.changed_selected_chapter_refused=true;
 await click(viewer+' button','Back to chapters');
 await until(async()=>!await exists(viewer),10000,'Changed chapter viewer did not close');
 // The first chapter has two loaded authored image occurrences, same URL.
 await click('.tsugi-web-chapters button span','Chapter 1');
 await hit('/chapter/amber');await hit('/page/amber.png');await hit('/probe?bridge=0&page=%2Fchapter%2Famber');
 const beforeReview=await evaluate('globalThis.__tsugiWebEvents.length');
 function answerNativeConsent(choice){
   return new Promise((resolve,reject)=>{
     const p=spawn(pwshExe,['-NoLogo','-NoProfile','-File',consentScript,'-AppPid',String(appPid),'-Answer',choice],{stdio:['ignore','pipe','pipe'],windowsHide:true});
     let out='',err=''; p.stdout.on('data',v=>out+=String(v));p.stderr.on('data',v=>err+=String(v));
     p.on('error',reject);p.on('close',code=>{if(code!==0||!out.includes('PASS exact native chapter consent '+choice+'.'))reject(Error('Native consent witness failed: '+err));else resolve(out);});
   });
 }
 async function reviewCapture(choice) {
   const helper=answerNativeConsent(choice);
   // UI press, exact owned OS-native Yes/No, then return to actual app DOM.
   await Promise.all([click(viewer+' button','Read captured pages'),helper]);
 }
 await reviewCapture('no');
 await until(()=>exists(viewer+' [role="alert"]','Captured page reading cancelled.'),45000,'Native declined consent not reflected in viewer');
 assert.ok(!await exists('.tsugi-chapter-reader'));
 assert.ok(!(await evaluate('globalThis.__tsugiWebEvents.slice('+beforeReview+').some(x=>x.data?.capturedOnly)')));
 report.phases.native_decline_preserves_viewer=true;
 const imagesBefore=(await logs()).filter(r=>r.path==='/page/amber.png').length;
 await reviewCapture('yes');
 await until(()=>exists('.tsugi-chapter-reader .tsugi-reader-title h2','Authored Amber Atlas'),45000,'Actual captured-only reader absent');
 await until(async()=>!await exists(viewer),10000,'Original site child survived accepted reader capture');
 const summary=await until(()=>evaluate("globalThis.__tsugiWebEvents.filter(x=>x.data?.capturedOnly===true).at(-1)?.data"),10000,'Native captured slots summary missing');
 assert.equal(summary.count,2);assert.equal(summary.capturedOnly,true);
 assert.match(summary.session,/^[a-f0-9]{32}$/);assert.match(summary.manifestDigest,/^[a-f0-9]{64}$/);
 assert.deepEqual(Object.keys(summary).sort(),['capturedOnly','count','manifestDigest','session']);
 await until(()=>exists('.tsugi-chapter-reader .tsugi-chapter-placeholder p','Could not load this captured page. Open the isolated website viewer if needed.'),45000,'Native selected captured-page refusal absent');
 // Native and child resolver both expose only this authored disposable loopback.
 // Actual native read must refuse instead of contacting the local fixture.
 // Core TLS tests independently exercise and identify the public-address gate.
 assert.equal((await logs()).filter(r=>r.path==='/page/amber.png').length,imagesBefore,'Native captured read unexpectedly reached isolated child fixture');
 assert.ok(!(await evaluate('globalThis.__tsugiWebEvents.some(x=>x.data?.session==='+JSON.stringify(summary.session)+'&&x.data.path)')));
 assert.ok(!await exists('.tsugi-chapter-reader button','Finish chapter'));
 assert.ok(!await exists('.tsugi-chapter-reader button','Finish and continue'));
 assert.ok(await exists('.tsugi-chapter-reader button','Open website viewer'));
 report.phases.native_accept_capture_refusal_no_finish=true;
 await snap('captured-refusal');
 await click('.tsugi-chapter-reader button','Open website viewer');
 await hit('/chapter/amber',2);
 await hit('/probe?bridge=0&page=%2Fchapter%2Famber',2);
 await until(()=>exists(viewer+' button','Read captured pages'),45000,'Actual website fallback absent');
 assert.ok(!await exists('.tsugi-chapter-reader'));
 const oldCaptureCount=(await evaluate('globalThis.__tsugiWebEvents.filter(x=>x.data?.capturedOnly===true).length'));
 await reviewCapture('yes');
 await until(()=>exists('.tsugi-chapter-reader .tsugi-reader-title h2','Authored Amber Atlas'),45000,'Fresh reader after fallback absent');
 const newer=await until(()=>evaluate("globalThis.__tsugiWebEvents.filter(x=>x.data?.capturedOnly===true).at(-1)?.data"),10000,'Fresh native captured slots summary missing');
 assert.notEqual(newer.session,summary.session);
 assert.equal(newer.manifestDigest,summary.manifestDigest);
 assert.equal(await evaluate('globalThis.__tsugiWebEvents.filter(x=>x.data?.capturedOnly===true).length'),oldCaptureCount+1);
 await until(()=>exists('.tsugi-chapter-reader .tsugi-chapter-placeholder p','Could not load this captured page. Open the isolated website viewer if needed.'),45000,'Fresh selected captured-page refusal absent');
 // UI exit releases opaque session. No direct synthetic host request.
 await click('.tsugi-chapter-reader .tsugi-reader-exit');
 await until(()=>exists('.tsugi-web-chapters h2','Authored Amber Atlas'),45000,'Captured reader did not return to selected chapters');
 const storage=await evaluate("JSON.parse(localStorage.getItem('tsugi-web-sources-v1:read')||'[]')");
 const actualSaved=storage.flatMap(s=>s.cards).find(c=>c.title==='Authored Amber Atlas');
 assert.equal(actualSaved.progress,'Chapter 2 / 10');
 assert.ok(actualSaved.resume?.finished!==true);
 assert.ok(!actualSaved.capturedResume?.finished);
 report.phases.fallback_fresh_session_exact_manifest_and_no_false_finish=true;
 report.phases.native_success_bytes=false;
 report.phases.native_refusal_reason='standard worker DNS resolves fixture.example.com solely to 127.0.0.1; selected native read refused with zero authored image HTTP hits; no production exception' ;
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
