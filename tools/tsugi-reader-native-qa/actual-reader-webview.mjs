// Real bundled WebView2 UI only. No renderer bridge invocation, network routing,
// storage writes, release interception or synthetic release metadata.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const [portStr, mode, fixturePath, evidencePath, firstEvidencePath] = process.argv.slice(2);
const port = Number(portStr);
if (!Number.isInteger(port) || port < 1024 || port > 65535 ||
    !['first','resume','home-first','home-restart'].includes(mode) || !fixturePath || !evidencePath || (mode === 'resume' && !firstEvidencePath)) throw new Error('Invalid Reader RAM test inputs');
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

const fixture=JSON.parse(await fs.readFile(fixturePath,'utf8'));
assert.equal(fixture.version,1);
assert.ok(typeof fixture.sourceId==='string' && /^-?(0|[1-9]\d{0,18})$/.test(fixture.sourceId) && BigInt(fixture.sourceId)>=-(1n<<63n) && BigInt(fixture.sourceId)<(1n<<63n));
for (const k of ['title','chapter']) assert.ok(typeof fixture[k]==='string' && fixture[k].trim()===fixture[k] && fixture[k].length>0 && fixture[k].length<=120);
if (fixture.scanlator != null) assert.ok(typeof fixture.scanlator==='string' && fixture.scanlator.length>0 && fixture.scanlator.length<=120);
assert.ok(Array.isArray(fixture.pages) && fixture.pages.length>=3 && fixture.pages.length<=10);
for (const page of fixture.pages) {
 assert.match(page.sha256,/^[a-f0-9]{64}$/); assert.ok(Number.isInteger(page.width)&&page.width>0&&page.width<=4096);
 assert.ok(Number.isInteger(page.height)&&page.height>0&&page.height<=4096);
}
assert.equal(new Set(fixture.pages.map(p=>p.sha256)).size,fixture.pages.length,'Fixture must contain independently distinct authored pages');
assert.match(fixture.cover.sha256,/^[a-f0-9]{64}$/);assert.equal(fixture.cover.width,12);assert.equal(fixture.cover.height,18);
const fixtureSha=createHash('sha256').update(await fs.readFile(fixturePath)).digest('hex');
const landing='[data-page="desktop-landing"]';
const home=landing+'[data-view="home"]';
const rail='.tsugi-reading-rail';
const root='[data-page="read"]';
const reader='.tsugi-chapter-reader';
const report={mode,actual_ui:true,fixture_sha256:fixtureSha,source_id:fixture.sourceId,title:fixture.title,chapter:fixture.chapter,phases:{}};
const start=Date.now();
function exactElement(selector, condition) {
 return "(()=>{const matches=Array.from(document.querySelectorAll("+JSON.stringify(selector)+")).filter(el=>("+visibleCode+")(el)&&("+condition+"));return matches.length===1?matches[0]:null;})()";
}
async function clickExpression(expr,description){
 const p=await until(()=>evaluate("(()=>{const el="+expr+";if(!el||el.disabled)return null;el.scrollIntoView({block:'center',inline:'center'});const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;const top=document.elementFromPoint(x,y);if(!top||!(el===top||el.contains(top)))return null;return{x,y};})()"),45000,'Exact real control absent: '+description);
 await call('Input.dispatchMouseEvent',{type:'mouseMoved',...p});
 await call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...p});
 await call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...p});
}
async function detectHome(){
 await until(()=>exists(landing),45000,'Actual desktop landing not visible');
 if(!await exists(home)) await click(landing+' button','Explore first');
 await until(()=>exists(home),45000,'Actual Home view not visible');
}
const titleButton=(scope)=>exactElement(scope+' button.tsugi-manga-card',"el.querySelector('.tsugi-manga-title')?.textContent.trim()==="+JSON.stringify(fixture.title));
const detailTitle=exactElement(root+' [data-ui="manga-detail-panel"] h2',"el.textContent.trim()==="+JSON.stringify(fixture.title));
const chapterCondition="el.querySelector('.reader-chapter-main .font-medium')?.textContent.trim()==="+JSON.stringify(fixture.chapter)+(fixture.scanlator==null?"":"&&el.querySelector('.reader-chapter-main .text-xs')?.textContent.trim()==="+JSON.stringify(fixture.scanlator));
const exactChapter=exactElement(root+' button[data-reader-chapter-id]',chapterCondition);
async function chapterId(){
 // Expand a closed translation group through genuine input if needed.
 if(!await evaluate('Boolean('+exactChapter+')')){
   const summary=exactElement(root+' details.tsugi-chapter-versions:not([open]) summary',"Array.from(el.parentElement.querySelectorAll('button[data-reader-chapter-id]')).some(el=>("+chapterCondition+"))");
   if(await evaluate('Boolean('+summary+')')) await clickExpression(summary,'Exact chapter translation group');
 }
 const id=await until(()=>evaluate("("+exactChapter+")?.dataset.readerChapterId??null"),45000,'Exact chapter row absent');
 assert.match(id,/^[1-9]\d{0,9}$/);
 assert.ok(Number(id)<=2147483647);
 return id;
}
async function readPage(index) {
 const result=await until(async()=>{
   const state=await evaluate("(async()=>{const el=document.querySelector("+JSON.stringify(reader)+");if(!el)return null;const jump=el.querySelector('input.tsugi-chapter-jump');const chapter=el.querySelector('button[aria-label=\"Chapter list\"] .tsugi-reader-chapter-label');const img=Array.from(el.querySelectorAll('.tsugi-chapter-pages img')).find(i=>i.alt==="+JSON.stringify('Reading page '+(index+1))+"&&i.complete&&i.naturalWidth>0);if(!jump||!chapter||Number(jump.value)!=="+index+"||!img||!img.src.startsWith('blob:'))return null;const blob=await(await fetch(img.src)).blob();if(blob.size<1||blob.size>24*1024*1024)return null;const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');return{index:Number(jump.value),count:Number(jump.max)+1,chapter:chapter.textContent.trim(),imageLoaded:true,width:img.naturalWidth,height:img.naturalHeight,sha256:digest};})()");
   if(!state)return null;
   // Hash already-rendered local fixture Blob only, never provider URL/capability replay.
   assert.deepEqual({width:state.width,height:state.height,sha256:state.sha256},fixture.pages[index],'Rendered page does not match exact original fixture');
   assert.equal(state.chapter,fixture.chapter);assert.equal(state.count,fixture.pages.length);
   return state;
 },90000,'Exact intended Reader page not decoded');
 return result;
}
const resumeDialog="Array.from(document.querySelectorAll('[role=dialog],dialog')).find(el=>("+visibleCode+")(el)&&((el.getAttribute('aria-label')||'')==='Up next'||Array.from(el.querySelectorAll('h1,h2,h3')).some(h=>h.textContent.trim()==='Up next')))";
const exactArticle="Array.from(("+resumeDialog+")?.querySelectorAll('article')??[]).find(el=>("+visibleCode+")(el)&&Array.from(el.querySelectorAll('h1,h2,h3,h4')).some(h=>h.textContent.trim()==="+JSON.stringify(fixture.title)+")&&el.innerText.includes("+JSON.stringify(fixture.chapter)+"))";
async function upNext(){
 if(!await evaluate('Boolean('+resumeDialog+')')) await clickExpression(exactElement(landing+' .tsugi-world-toolbar button',"(el.getAttribute('aria-label')||el.textContent.trim())==='Up next'"),'Up next');
 await until(()=>evaluate("Boolean("+exactArticle+")"),90000,'Exact source title and chapter absent in real Home Up next');
}
async function closeChapter(){
 await click(reader+' .tsugi-reader-exit');
 await until(async()=>!await exists(reader)&&await exists(rail),90000,'Chapter close/progress acknowledgement failed');
}
async function hostCheckpoint(){
 await fs.writeFile(evidencePath+'.page-ready','ready',{flag:'wx'});
 await until(async()=>{try{return (await fs.readFile(evidencePath+'.host-verified','utf8'))==='verified';}catch{return false;}},30000,'Exact chapter process-tree proof absent');
 report.phases.host_verified=true;
}
async function snap(tag){
 const png=await call('Page.captureScreenshot',{format:'png'});
 await fs.writeFile(evidencePath+'.'+tag+'.png',Buffer.from(png.data,'base64'));
}
try{
 await detectHome();
 if(mode==='home-first'||mode==='home-restart'){
   if(mode==='home-restart'){await upNext();report.phases.home_resume_visible=true;}
   report.phases.home_only=true;await snap(mode);
 }else if(mode==='first'){
   await click(landing+' .tsugi-world-card[data-world="read"]');
   await until(()=>exists(rail),90000,'Actual Reader rail not visible');
   await click(root+' .tsugi-reading-empty button','Browse sources');
   await click('[data-ui="source-browser"] button[data-source-id='+JSON.stringify(fixture.sourceId)+']');
   await clickExpression(titleButton(root),'Exact catalogue title');
   await until(()=>evaluate('Boolean('+detailTitle+')'),90000,'Exact manga title missing in actual details');
   report.phases.catalogue_details=true;
   const cover=await until(()=>evaluate("(async()=>{const img=document.querySelector('[data-ui=manga-detail-panel] .tsugi-manga-cover img[data-cover-origin=source]');if(!img||!img.complete||img.naturalWidth===0||!img.src.startsWith('blob:'))return null;const blob=await(await fetch(img.src)).blob();if(blob.size<1||blob.size>1024*1024)return null;const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');return{width:img.naturalWidth,height:img.naturalHeight,sha256:digest};})()"),90000,'Exact source cover not decoded');
   assert.deepEqual(cover,fixture.cover,'Actual cover differs from authored fixture');report.phases.cover_verified=true;
   report.chapter_id=await chapterId();
   await click(root+' [data-ui="manga-detail-panel"] button','Add to library');
   await until(()=>exists(root+' [data-ui="manga-detail-panel"] button','Remove from library'),45000,'Native add-to-library confirmation absent');
   report.phases.library_saved=true;
   await click(root+' button[data-reader-chapter-id='+JSON.stringify(report.chapter_id)+']');
   report.phases.first_page=await readPage(0);
   await click(reader+' button[aria-label="Next page"]');
   report.phases.partial=await readPage(1);
   await hostCheckpoint();
   await snap('partial');
   await closeChapter();
   const state=await until(()=>evaluate("document.querySelector("+JSON.stringify(root+' button[data-reader-chapter-id='+JSON.stringify(report.chapter_id)+']')+")?.closest('[data-read-state]')?.dataset.readState==='resume'"),45000,'Closed chapter did not show confirmed partial state');
   assert.equal(state,true);
   await click(rail+' button[aria-label="Library"]');
   await until(()=>evaluate("Boolean("+titleButton(root+' [data-ui="unified-manga-library"]')+")"),45000,'Saved actual title missing from Library');
   await click(rail+' button[aria-label="All media"], '+rail+' button[title="All media"]');
   await until(()=>exists(home),45000,'Home not visible after leaving Reader');
   await upNext(); await snap('home-resume');
   report.phases.home_resume_visible=true;
 }else{
   const first=JSON.parse(await fs.readFile(firstEvidencePath,'utf8'));
   assert.equal(first.mode,'first'); assert.equal(first.fixture_sha256,fixtureSha);
   assert.equal(first.phases.home_resume_visible,true);
   assert.equal(first.phases.partial.index,1);
   await upNext();
   await clickExpression("Array.from(("+exactArticle+")?.querySelectorAll('button')??[]).find(el=>("+visibleCode+")(el)&&((el.getAttribute('aria-label')||'')==='Resume'||el.textContent.trim()==='Resume'))",'Resume exact native title');
   report.phases.restarted_partial=await readPage(1);
   await hostCheckpoint();
   await snap('restarted-partial');
   await closeChapter();
   report.chapter_id=await chapterId();
   assert.equal(report.chapter_id,first.chapter_id,'Persistent chapter surrogate changed on app restart');
 }
 report.elapsed_ms=Date.now()-start;
 await fs.writeFile(evidencePath,JSON.stringify(report,null,2));
 console.log('NATIVE_READER_UI '+JSON.stringify(report));
}catch(e){
 const state=await evaluate("(()=>({alerts:Array.from(document.querySelectorAll('[role=alert]')).map(x=>x.textContent.trim()).slice(0,8),headings:Array.from(document.querySelectorAll('h1,h2,h3')).map(x=>x.textContent.trim()).slice(0,20),buttons:Array.from(document.querySelectorAll('button')).filter(x=>x.getBoundingClientRect().width>0).map(x=>x.getAttribute('aria-label')||x.textContent.trim()).filter(Boolean).slice(0,40)}))()").catch(()=>null);
 console.error('Disposable actual UI witness: '+JSON.stringify(state));
 await snap('failed').catch(()=>{});
 throw e;
}finally{ws.close()}
