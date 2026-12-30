// Real bundled WebView2 UI and one separately labelled read-only native Status probe.
// No bridge replacement, fixture activation, storage injection, routing or synthetic responses.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const [portStr, mode, fixturePath, evidencePath, firstEvidencePath] = process.argv.slice(2);
const port = Number(portStr);
if (!Number.isInteger(port) || port < 1024 || port > 65535 ||
    !['home-first','local','local-restart','production-empty','explicit-kotatsu'].includes(mode) || !fixturePath || !evidencePath || (['resume','local','local-restart','admission','admission-restart'].includes(mode) && !firstEvidencePath)) throw new Error('Invalid Reader RAM test inputs');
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

const fixture=JSON.parse((await fs.readFile(fixturePath,'utf8')).replace(/^\uFEFF/,''));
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
assert.equal(fixture.sourceId,'0');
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
async function readPage(index,expected=fixture) {
 const result=await until(async()=>{
   const state=await evaluate("(async()=>{const el=document.querySelector("+JSON.stringify(reader)+");if(!el)return null;const jump=el.querySelector('input.tsugi-chapter-jump');const chapter=el.querySelector('button[aria-label=\"Chapter list\"] .tsugi-reader-chapter-label');const img=Array.from(el.querySelectorAll('.tsugi-chapter-pages img')).find(i=>i.alt==="+JSON.stringify('Reading page '+(index+1))+"&&i.complete&&i.naturalWidth>0);if(!jump||!chapter||Number(jump.value)!=="+index+"||!img||!img.src.startsWith('blob:'))return null;const blob=await(await fetch(img.src)).blob();if(blob.size<1||blob.size>24*1024*1024)return null;const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');return{index:Number(jump.value),count:Number(jump.max)+1,chapter:chapter.textContent.trim(),imageLoaded:true,width:img.naturalWidth,height:img.naturalHeight,sha256:digest};})()");
   if(!state)return null;
   // Hash already-rendered local fixture Blob only, never provider URL/capability replay.
   assert.deepEqual({width:state.width,height:state.height,sha256:state.sha256},expected.pages[index],'Rendered page does not match exact original fixture');
   assert.equal(state.chapter,expected.chapter);assert.equal(state.count,expected.pages.length);
   return state;
 },90000,'Exact intended Reader page not decoded');
 return result;
}
const resumeDialog="Array.from(document.querySelectorAll('[role=dialog],dialog')).find(el=>("+visibleCode+")(el)&&((el.getAttribute('aria-label')||'')==='Up next'||Array.from(el.querySelectorAll('h1,h2,h3')).some(h=>h.textContent.trim()==='Up next')))";
const articleFor=(title,chapter)=>"Array.from(("+resumeDialog+")?.querySelectorAll('article')??[]).find(el=>("+visibleCode+")(el)&&Array.from(el.querySelectorAll('h1,h2,h3,h4')).some(h=>h.textContent.trim()==="+JSON.stringify(title)+")&&el.innerText.includes("+JSON.stringify(chapter)+"))";
const exactArticle=articleFor(fixture.title,fixture.chapter);
async function upNext(article=exactArticle){
 if(!await evaluate('Boolean('+resumeDialog+')')) await clickExpression(exactElement(landing+' .tsugi-world-toolbar button',"(el.getAttribute('aria-label')||el.textContent.trim())==='Up next'"),'Up next');
 await until(()=>evaluate("Boolean("+article+")"),90000,'Exact source title and chapter absent in real Home Up next');
}
async function closeChapter(){
 await click(reader+' .tsugi-reader-exit');
 await until(async()=>!await exists(reader)&&await exists(rail),90000,'Chapter close/progress acknowledgement failed');
}
async function hostCheckpoint(expectHost=true){
 await fs.writeFile(evidencePath+'.page-ready','ready',{flag:'wx'});
 await until(async()=>{try{return (await fs.readFile(evidencePath+'.host-verified','utf8'))==='verified';}catch{return false;}},30000,'Exact chapter process-tree proof absent');
 if(expectHost)report.phases.host_verified=true;else report.phases.offline_process_verified=true;
}
async function snap(tag){
 const png=await call('Page.captureScreenshot',{format:'png'});
 await fs.writeFile(evidencePath+'.'+tag+'.png',Buffer.from(png.data,'base64'));
}

async function verifyPassiveRegistry(retry=false) {
   await click(landing+' .tsugi-world-card[data-world="read"]');
   await until(()=>exists(rail),90000,'Actual Reader rail not visible for registry');
   await click(rail+' button[title="Extensions"], '+rail+' button[aria-label="Extensions"]');
   const ext=root+' [data-ui="extension-browser"]';
   await until(()=>exists(ext+' p','No matching extensions.'),45000,'Passive empty extension catalogue did not load');
   let counts=await evaluate("(()=>{const el=document.querySelector("+JSON.stringify(ext)+");return {rows:el.querySelectorAll('[data-extension-package]').length,install:[...el.querySelectorAll('button')].filter(x=>['Install','Update','Uninstall'].includes(x.textContent.trim())).length,stores:[...el.querySelector('select[aria-label=Repository]').options].map(x=>x.value)};})()");
   assert.deepEqual(counts,{rows:0,install:0,stores:['']},'No unadmitted publisher or install action may be projected into actual UI');
   report.phases.passive_extension_catalogue=counts;
   await snap('empty-extension-catalogue');
   await click(ext+' button','Manage repositories');
   await until(()=>exists(root+' p','No repositories added yet.'),45000,'Passive repository view not ready');
   assert.equal(await evaluate("document.querySelectorAll("+JSON.stringify(root+' .yomi-repository-list > li')+").length"),0,'No repository registered without verified consent');
   if(!retry){
     // This exact private actor has no acquisition/activation dispatcher.
     // Use only an RFC-reserved .invalid synthetic URL; the native error must
     // arrive before network acquisition/registration. Never test a real repo.
     const field=root+' input[aria-label="Repository index URL"]';
     await click(field);
     const proposed='https://registry-fixture.invalid/index.json';
     await call('Input.insertText',{text:proposed});
     assert.equal(await evaluate("document.querySelector("+JSON.stringify(field)+").value"),proposed);
     await click(root+' button','Add repository');
     await until(()=>evaluate("Array.from(document.querySelectorAll('[data-page=read] [role=alert]')).some(el=>el.textContent.includes('This action is outside the private native Reader fixture scope.'))"),45000,'Explicit unadmitted repository action was not refused by native fixture');
     assert.equal(await evaluate("document.querySelectorAll("+JSON.stringify(root+' .yomi-repository-list > li')+").length"),0,'Refused repository must not register');
     report.phases.synthetic_add_refused=true;
     report.phases.repository_url_retained=await evaluate("document.querySelector("+JSON.stringify(field)+").value=== "+JSON.stringify(proposed));
     assert.equal(report.phases.repository_url_retained,true,'Refusal must not masquerade as successful submission');
     await snap('unadmitted-repository-refused');
   }else{
     report.phases.refusal_persisted=await evaluate("document.querySelectorAll("+JSON.stringify(root+' .yomi-repository-list > li')+").length===0");
     assert.equal(report.phases.refusal_persisted,true);
     await snap('registry-restarted-empty');
   }
   await hostCheckpoint(false);
   report.phases.passive_no_host_verified=true;
   await click(rail+' button[aria-label="Library"]');
   await until(async()=>await exists(root+' [data-ui="unified-manga-library"]')||await exists(root+' h2','Your library is empty'),45000,'Return to real library after registry');
   await click(rail+' button[aria-label="All media"], '+rail+' button[title="All media"]');
   await until(()=>exists(home),45000,'Actual Home not visible after registry');
}


// Passive observer of the genuine UI-triggered native source-inventory reply.
// No readRequest/send call, response modification or application data write.
async function actualSourceInventory(expected) {
 const section='[data-ui="source-browser"]';
 await until(()=>exists(section+' button[aria-label="Reload installed sources"]'),45000,'Actual Sources page absent');
 await evaluate("(()=>{globalThis.__tsugiQaInventory=null;globalThis.__tsugiQaUnsubscribe?.();globalThis.__tsugiQaUnsubscribe=window.aiostreamsApp.subscribe(m=>{if(m?.type==='read-result'&&m.error==null&&m.data?.complete===true&&Array.isArray(m.data.nodes)&&m.data.nodes.length<=8&&m.data.nodes.every(n=>typeof n.id==='string'&&/^-?[0-9]+$/.test(n.id)&&(typeof n.lang==='string'||n.lang==null)))globalThis.__tsugiQaInventory=m.data.nodes.map(n=>({id:n.id,lang:n.lang}));});return true;})()");
 try{
   await click(section+' button[aria-label="Reload installed sources"]');
   const native=await until(()=>evaluate("globalThis.__tsugiQaInventory"),45000,'No actual complete native inventory response to user reload');
   assert.deepEqual(native.map(n=>n.id).sort(),expected,'Native authoritative inventory exact ID mismatch');
   const visibleExpected=expected.filter(id=>id!=='0');
   const visible=await until(async()=>{
    const probe=await evaluate("(()=>{const section=document.querySelector('[data-ui=source-browser]');return {ids:[...section.querySelectorAll('button[data-source-id]')].map(e=>e.dataset.sourceId).sort(),status:section.querySelector('[role=status]')?.innerText,empty:section.innerText.includes('No installed sources. Install an extension to start browsing.'),grouped:section.innerText.includes('2 languages')};})()");
    if(visibleExpected.length===0)return probe.ids.length===0&&probe.empty&&probe.status?.includes('0 / 0')?probe:null;
    return probe.ids.length>0&&probe.ids.every(id=>visibleExpected.includes(id))&&(probe.ids.length===visibleExpected.length||probe.ids.length===1&&probe.grouped)?probe:null;
   },45000,'Visible installed source inventory differs from actual native entitlement (local0 intentionally excluded)');
   return {native,visible:visible.ids,grouped:visible.grouped};
 }finally{await evaluate("(()=>{globalThis.__tsugiQaUnsubscribe?.();delete globalThis.__tsugiQaUnsubscribe;delete globalThis.__tsugiQaInventory;return true;})()");}
}
async function selectActualEnglishSource() {
 const section='[data-ui="source-browser"]';
 const idSelector=section+' button[data-source-id='+JSON.stringify(fixture.sourceId)+']';
 if(!await exists(idSelector)){
   const select=section+' select[aria-label="Source language"]';
   await until(()=>exists(select),45000,'Grouped source language filter missing');
   assert.ok(await evaluate("Array.from(document.querySelector("+JSON.stringify(select)+").options).some(o=>o.value==='en')"),'Exact English source option missing');
   await click(select);
   for(const [key,code,vk] of [['Home','Home',36],['ArrowDown','ArrowDown',40],['Enter','Enter',13]]){
    await call('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk});
    await call('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk});
   }
   assert.equal(await evaluate("document.querySelector("+JSON.stringify(select)+").value"),'en','Native select English filter was not applied');
 }
 await click(idSelector);
}
async function verifyActualAdmission(restarted=false){
   // The contract is independently supplied from the exact authored
   // signed-receipt actor build; it never comes from registry renderer data.
   const contract=JSON.parse(await fs.readFile(firstEvidencePath,'utf8'));
   assert.equal(contract.schema,1);assert.equal(contract.fixtureOnly,true);
   assert.equal(contract.packageName,'eu.kanade.tachiyomi.extension.en.tsugilab');assert.equal(contract.versionCode,106001);assert.equal(contract.versionName,'1.6.1');
   assert.equal(contract.jarSha256,'d9574e745662eb3fa464db345bdc37ce4f67f7ca3de6c6d4c853ffc1158868ea');assert.equal(contract.jarBytes,9467);assert.equal(contract.signerSha256,'81accee7474871db64c9beac7e5c6f82ba0f223e90c32a6a97f1b796db35150e');assert.equal(contract.hostManifestSha256,'f6aa80cabc79b2612c8a1f0c351df633cd4cb48d0f1ed071fd9fea02b30a7a4e');
   assert.deepEqual(contract.sourceIds,['-922337203685477000','0','922337203685477000']);
   assert.equal(contract.repositoryMode,'explicit-add');assert.equal(contract.repositoryIndex,'https://fixture.invalid/index.pb');assert.equal(contract.repositoryName,'TSUGI Authored Fixture Repository');
   const repo=new URL(contract.repositoryIndex);
   assert.equal(repo.protocol,'https:');assert.ok(!repo.username&&!repo.password&&!repo.hash);
   assert.ok(typeof contract.repositoryName==='string'&&contract.repositoryName.length>0&&contract.repositoryName.length<120);
   for(const label of [contract.reviewAction,contract.installedAction])assert.ok(typeof label==='string'&&label.trim()===label&&label.length>0&&label.length<80);
   assert.ok(Array.isArray(contract.requiredRowText)&&contract.requiredRowText.length>=2&&contract.requiredRowText.length<=12&&contract.requiredRowText.every(x=>typeof x==='string'&&x.length>0&&x.length<180));
   assert.equal(contract.admissionConfirmation?.title,'Tsugi extension installation');assert.equal(contract.repositoryConfirmation?.title,'Tsugi reading repository');
   assert.ok(contract.admissionConfirmation.message.includes(contract.packageName),'Review identifies exact signed package');
   // The UI review message is fixed from the accepted actor source and exact
   // fixture receipt. No arbitrary renderer command or consent token is sent.
   await click(landing+' .tsugi-world-card[data-world="read"]');
   await until(()=>exists(rail),90000,'Actual Reader rail not visible for admission');
   const ext=root+' [data-ui="extension-browser"]';
   const row=ext+' [data-extension-package='+JSON.stringify(contract.packageName)+']';
   const browseButtons=root+' nav[aria-label="Browse sections"] button';
   async function openExtensions(){await click(rail+' button[title="Extensions"], '+rail+' button[aria-label="Extensions"]');await until(()=>exists(ext),45000,'Actual Extension browser absent');}
   async function checkStore(){
     const repoRow=exactElement(root+' .yomi-repository-list > li',"el.textContent.includes("+JSON.stringify(contract.repositoryName)+")&&el.textContent.includes("+JSON.stringify(contract.repositoryIndex)+")");
     await until(()=>evaluate('Boolean('+repoRow+')'),45000,'Exact native repository metadata absent');
     assert.equal(await evaluate("document.querySelectorAll("+JSON.stringify(root+' .yomi-repository-list > li')+").length"),1,'Unexpected repository projection');
   }
   async function checkExtension(label){
     await until(()=>exists(row+' button',label),45000,'Exact extension row state not reflected: '+label);
     const proof=await evaluate("(()=>{const el=document.querySelector("+JSON.stringify(row)+");return {text:el.innerText,packages:[...document.querySelectorAll("+JSON.stringify(ext+' [data-extension-package]')+")].map(e=>e.dataset.extensionPackage)};})()");
     assert.deepEqual(proof.packages,[contract.packageName],'Unexpected publisher metadata projection');
     for(const fragment of contract.requiredRowText)assert.ok(proof.text.includes(fragment),'Exact signed catalogue metadata missing: '+fragment);
   }
   async function sources(expected){
     await click(browseButtons,'Sources');
     return actualSourceInventory(expected);
   }
   async function returnHome(){
     await click(rail+' button[aria-label="Library"]');
     await until(async()=>await exists(root+' [data-ui="unified-manga-library"]')||await exists(root+' h2','Your library is empty'),45000,'Actual library not restored');
     await click(rail+' button[aria-label="All media"], '+rail+' button[title="All media"]');
     await until(()=>exists(home),45000,'Actual Home not visible after admission');
   }
   async function consent(step,scope,label,wanted){
     await fs.writeFile(evidencePath+'.consent-'+step+'.request','ready',{flag:'wx'});
     await click(scope,label);
     await until(async()=>{try{return (await fs.readFile(evidencePath+'.consent-'+step+'.verified','utf8'))===wanted;}catch{return false;}},90000,'Exact owned native review decision not witnessed: '+step);
   }
   await openExtensions();
   if(restarted){
     await checkExtension(contract.installedAction);
     await snap('installed-restarted');
     await click(ext+' button','Manage repositories');await checkStore();
     await hostCheckpoint(false);
     report.phases.passive_installed_metadata_no_host=true;
     await openExtensions();
     report.phases.persisted_source_ids=await sources(contract.sourceIds);
     await snap('admitted-sources-restarted');
     report.phases.durable_admission=true;
     await returnHome();return;
   }
   report.phases.pre_consent_source_ids=await sources(['0']);
   await snap('unadmitted-sources');
   await openExtensions();
   await click(ext+' button','Manage repositories');
   if(contract.repositoryMode==='explicit-add'){
     await until(()=>exists(root+' p','No repositories added yet.'),45000,'Fresh registry already populated unexpectedly');
     const field=root+' input[aria-label="Repository index URL"]';
     await click(field);
     await call('Input.insertText',{text:contract.repositoryIndex});
     assert.equal(await evaluate("document.querySelector("+JSON.stringify(field)+").value"),contract.repositoryIndex);
     if(contract.repositoryConfirmation)await consent('register',root+' button','Add repository','accepted');
     else await click(root+' button','Add repository');
   }
   await checkStore();report.phases.repository_metadata_verified=true;await snap('authored-repository');
   await openExtensions();await checkExtension(contract.reviewAction);
   await snap('reviewable-extension');
   // This is the real native review. Explicit No must leave the signed
   // metadata available for review without installing or exposing sources.
   await consent('decline',row+' button',contract.reviewAction,'declined');
   await checkExtension(contract.reviewAction);
   report.phases.declined_source_ids=await sources(['0']);
   report.phases.decline_no_activation=true;
   await snap('declined-source-inventory');
   await hostCheckpoint(false);
   report.phases.decline_no_host_verified=true;
   await openExtensions();await checkExtension(contract.reviewAction);
   await consent('accept',row+' button',contract.reviewAction,'accepted');
   await checkExtension(contract.installedAction);
   report.phases.accepted_exact_review=true;
   await snap('installed-signed-extension');
   report.phases.admitted_source_ids=await sources(contract.sourceIds);
   await snap('admitted-sources');
   report.phases.actual_admission=true;
   await returnHome();
}


async function observeNativeParity(){
  // Passive subscribe only: never replace bridge methods or issue a direct native action.
  return evaluate(`(()=>{globalThis.__tsugiParity={jobs:null,trackers:null,auto:null,sync:null};globalThis.__tsugiParityStop?.();globalThis.__tsugiParityStop=window.aiostreamsApp.subscribe(m=>{
    if(m?.type!=='read-result'||m.error!=null||!m.data)return;const d=m.data,p=globalThis.__tsugiParity;
    if(d.jobsInfo&&typeof d.jobsInfo.isRunning==='boolean'&&typeof d.jobsInfo.totalJobs==='number')p.jobs={running:d.jobsInfo.isRunning,total:d.jobsInfo.totalJobs,finished:d.jobsInfo.finishedJobs,skippedCategories:d.jobsInfo.skippedCategoriesCount,skippedMangas:d.jobsInfo.skippedMangasCount};
    if(Array.isArray(d.nodes)&&d.nodes.length===2&&d.nodes.every(n=>typeof n.nativeAccessTokenRequired==='boolean'))p.trackers=d.nodes.map(n=>({id:n.id,loggedIn:n.isLoggedIn,needsToken:n.nativeAccessTokenRequired,dates:n.supportsReadingDates,privateTracking:n.supportsPrivateTracking})).sort((a,b)=>a.id-b.id);
    if(Array.isArray(d.accounts)&&Array.isArray(d.links)&&typeof d.storageError==='boolean')p.auto={accounts:d.accounts.length,links:d.links.length,storageError:d.storageError,pending:d.pending,busy:d.busy};
    if(typeof d.connected==='boolean'&&d.nativeChapterSync===true)p.sync={connected:d.connected,server:d.server===null,lastSync:d.lastSync===null,unverifiedPageOffsets:d.unverifiedPageOffsets,nativeChapterSync:d.nativeChapterSync};
  });return true;})()`);
}
async function nativeParityState(key,accept){return until(async()=>{const v=await evaluate('globalThis.__tsugiParity?.'+key);return accept(v)?v:null;},45000,'Actual native '+key+' response absent');}
async function checkUpdates(expectedSkipped){
  await click(rail+' button[title="Chapter updates"], '+rail+' button[aria-label="Chapter updates"]');
  await until(()=>exists(root+' h2','No unread updates'),45000,'Actual empty updates feed absent');
  await nativeParityState('jobs',v=>v&&v.running===false);
  await evaluate('globalThis.__tsugiParity.jobs=null');
  await click(root+' button','Check for chapters');
  const jobs=await nativeParityState('jobs',v=>v&&v.running===false&&v.skippedMangas===expectedSkipped);
  await until(()=>exists(root+' .tsugi-reader-update-status span','Library update idle'),45000,'Actual update never returned to idle');
  assert.equal(jobs.skippedCategories,0);
  assert.equal(jobs.finished,jobs.total);
  assert.equal(await evaluate("document.querySelectorAll('.tsugi-reader-activity-row').length"),0);
  if(expectedSkipped)await until(()=>exists(root+' .tsugi-reader-update-status small','1 titles skipped or unavailable'),45000,'Native local-only skip not reflected');
  return jobs;
}
async function verifyDisconnectedParity(){
  const flags=await evaluate("(()=>{const h=window.aiostreamsApp;return {registry:h.nativeReaderRegistry,tracking:h.nativeReaderTracking,deviceSync:h.nativeReaderDeviceSync,libraryUpdates:h.nativeReaderLibraryUpdates,readingSync:h.readingSync};})()");
  assert.deepEqual(flags,{registry:true,tracking:true,deviceSync:true,libraryUpdates:true,readingSync:true});
  report.phases.bridge_capabilities=flags;
  // Actual read-only Status is not reachable from a visible control in the current UI.
  // Distinguish this native bridge probe from the genuine visible flows below.
  const nativeStatus=await evaluate(`new Promise((resolve,reject)=>{const h=window.aiostreamsApp,request='qa-native-status-'+Date.now();let unsub;const timer=setTimeout(()=>{unsub?.();reject(Error('Native status timeout'));},12000);unsub=h.subscribe(m=>{if(m?.type==='read-result'&&m.request===request){clearTimeout(timer);unsub?.();m.error?reject(Error('Native status refused')):resolve(m.data);}});h.send({type:'read-request',request,action:{kind:'status'}});})`);
  assert.deepEqual(nativeStatus,{version:'native-reader',nativeReaderRegistry:true,nativeReaderDeviceSync:true,nativeReaderTracking:true,nativeReaderLibraryUpdates:true});
  report.phases.read_only_native_status_probe=nativeStatus;
  await observeNativeParity();
  report.phases.empty_update=await checkUpdates(0);await snap('canonical-no-updates');
  await click(rail+' button[title="Settings"], '+rail+' button[aria-label="Settings"]');
  const trackerControl=exactElement(root+' button',"el.textContent.includes('Trackers')&&el.textContent.includes('Connect a tracker token')");
  await clickExpression(trackerControl,'Native tracker settings');
  const trackers=await nativeParityState('trackers',x=>Array.isArray(x)&&x.length===2);
  assert.deepEqual(trackers,[{id:1,loggedIn:false,needsToken:true,dates:false,privateTracking:false},{id:2,loggedIn:false,needsToken:true,dates:false,privateTracking:false}]);
  await click('[data-ui="automatic-tracker-accounts"] button','Manage tracker accounts');
  const accounts=await nativeParityState('auto',x=>x&&x.busy===false);
  assert.deepEqual(accounts,{accounts:0,links:0,storageError:false,pending:0,busy:false});
  assert.equal(await exists(root+' button','Connect'),false);
  report.phases.native_tracker_status={trackers,accounts};await snap('canonical-trackers-disconnected');
  // Opening Device sync is passive; do not enter a host/key or click Connect.
  await click('nav[aria-label="Reader settings sections"] button','Device sync');
  await until(()=>exists('[data-ui="reader-device-sync"] button','Connect device sync'),45000,'Disconnected native Device sync absent');
  const sync=await nativeParityState('sync',x=>x&&x.nativeChapterSync===true);
  assert.deepEqual(sync,{connected:false,server:true,lastSync:true,unverifiedPageOffsets:0,nativeChapterSync:true});
  assert.equal(await exists('[data-ui="reader-device-sync"] button','Sync now'),false);
  report.phases.native_sync_status=sync;await snap('canonical-sync-disconnected');
  await click(rail+' button[title="Browse"], '+rail+' button[aria-label="Browse"]');
  await until(()=>exists('[data-ui="source-browser"]'),45000,'Sources not restored after passive checks');
  await evaluate("(()=>{globalThis.__tsugiParityStop?.();return true;})()");
}
try{
 if(mode!=='local'&&mode!=='explicit-kotatsu')await detectHome();
 if(mode==='home-first'||mode==='home-restart'){
   if(mode==='home-restart'){await upNext();report.phases.home_resume_visible=true;}
   report.phases.home_only=true;await snap(mode);
 }else if(mode==='production-empty'){
   await click(landing+' .tsugi-world-card[data-world="read"]');
   await until(()=>exists(rail),90000,'Actual Reader rail absent');
   await click(rail+' button[title="Extensions"], '+rail+' button[aria-label="Extensions"]');
   const ext=root+' [data-ui="extension-browser"]';
   await until(()=>exists(ext+' p','No matching extensions.'),45000,'Passive empty extension catalogue did not load');
   assert.equal(await evaluate("document.querySelectorAll('[data-extension-package]').length"),0);
   await snap('production-empty-extensions');
   await click(ext+' button','Manage repositories');
   await until(()=>exists(root+' p','No repositories added yet.'),45000,'Passive repository view not ready');
   await click(rail+' button[aria-label="Browse"], '+rail+' button[title="Browse"]');
   report.phases.registry_source_ids=await actualSourceInventory(['0']);
   await snap('production-empty-sources');
   report.phases.empty=true;
   await verifyDisconnectedParity();
 }else if(mode==='explicit-kotatsu'){
   await until(()=>exists(rail),45000,'Actual Reader rail absent for explicit Kotatsu activation');
   await click(rail+' button[title="Browse"], '+rail+' button[aria-label="Browse"]');
   await evaluate(`(()=>{globalThis.__tsugiActualRedoInventory=null;globalThis.__tsugiActualRedoStop?.();globalThis.__tsugiActualRedoStop=window.aiostreamsApp.subscribe(m=>{const d=m?.data;if(m?.type==='read-result'&&m.error==null&&d?.engine==='kotatsu-redo'&&d.complete===true&&Array.isArray(d.nodes)&&d.totalCount===d.nodes.length)globalThis.__tsugiActualRedoInventory={engine:d.engine,count:d.totalCount,identitiesValid:d.nodes.every(n=>n.identity?.engine==='kotatsu-redo'&&n.identity.kind==='source'&&typeof n.identity.id==='string')};});return true;})()`);
   await click('[role="group"][aria-label="Sources by engine"] button','Kotatsu sources');
   const actual=await until(()=>evaluate("globalThis.__tsugiActualRedoInventory"),60000,'Actual explicitly activated native Kotatsu inventory absent');
   assert.equal(actual.engine,'kotatsu-redo');assert.ok(actual.count>0&&actual.count<=10000);assert.equal(actual.identitiesValid,true);
   const workspace=root+' [data-ui="redo-workspace"]';
   await until(()=>exists(workspace+' p','No Kotatsu repositories added.'),45000,'Actual Kotatsu directory surface not ready');
   report.phases.local_engine_inventory=actual;
   await snap('canonical-explicit-kotatsu-inventory');
   // Do not open a publisher, remote catalogue, chapter, or any media.
   await click('[role="group"][aria-label="Sources by engine"] button','Installed extensions');
   await until(()=>exists('[data-ui="source-browser"]'),45000,'Explicit Kotatsu did not return to native extension sources');
   await evaluate("(()=>{globalThis.__tsugiActualRedoStop?.();return true;})()");
 }else if(mode==='admission'||mode==='admission-restart'){
   await verifyActualAdmission(mode==='admission-restart');
 }else if(mode==='registry'||mode==='registry-restart'){
   await verifyPassiveRegistry(mode==='registry-restart');
 }else if(mode==='first'){
   await click(landing+' .tsugi-world-card[data-world="read"]');
   await until(()=>exists(rail),90000,'Actual Reader rail not visible');
   await click(root+' .tsugi-reading-empty button','Browse sources');
   report.phases.registry_source_ids=await actualSourceInventory(['-922337203685477000','0','922337203685477000']);
   await snap('admitted-source-inventory');
   await selectActualEnglishSource();
   await clickExpression(titleButton(root),'Exact catalogue title');
   await until(()=>evaluate('Boolean('+detailTitle+')'),90000,'Exact manga title missing in actual details');
   report.phases.catalogue_details=true;
   // This is the exact production combined renderer, not the older public
   // renderer or the private static visual mockup. Actual native chapter
   // count and absent ratings must not be replaced by preview-only facts.
   const visual=await evaluate("(()=>{const el=document.querySelector('[data-ui=manga-detail-panel]'),rail=document.querySelector('.reader-manga-edition .reader-series-inspector');return {signature:!!el?.querySelector('.reader-series-meta')&&!!rail,chapterCount:document.querySelector('.reader-manga-edition .reader-chapter-count')?.textContent.trim(),previewFacts:!!el?.innerText.includes('Absolute Regression')||!!rail?.innerText.includes('Absolute Regression'),ratings:el?.querySelectorAll('.reader-series-ratings a').length??0};})()");
   // Exact authored producer Synthetic.java getMangaUpdate returns List.of(chapter(second)); one chapter per title.
   assert.deepEqual(visual,{signature:true,chapterCount:'1',previewFacts:false,ratings:0},'Actual combined Series uses real native source count and no static preview metadata');
   report.phases.combined_renderer_visual=visual;
   const cover=await until(()=>evaluate("(async()=>{const img=document.querySelector('[data-ui=manga-detail-panel] .tsugi-manga-cover img[data-cover-origin=source]');if(!img||!img.complete||img.naturalWidth===0||!img.src.startsWith('blob:'))return null;const blob=await(await fetch(img.src)).blob();if(blob.size<1||blob.size>1024*1024)return null;const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');return{width:img.naturalWidth,height:img.naturalHeight,sha256:digest};})()"),90000,'Exact source cover not decoded');
   assert.deepEqual(cover,fixture.cover,'Actual cover differs from authored fixture');report.phases.cover_verified=true;
   report.chapter_id=await chapterId();
   await click(root+' [data-ui="manga-detail-panel"] button','Add to library');
   await until(()=>exists(root+' [data-ui="manga-detail-panel"] button','Remove from library'),45000,'Native add-to-library confirmation absent');
   report.phases.library_saved=true;
   await snap('combined-series-detail');
   await click(root+' button[data-reader-chapter-id='+JSON.stringify(report.chapter_id)+']');
   report.phases.first_page=await readPage(0);
   await click(reader+' button[aria-label="Next page"]');
   report.phases.partial=await readPage(1);
   await hostCheckpoint();
   await snap('partial');
   await closeChapter();
   const state=await until(()=>evaluate("document.querySelector("+JSON.stringify(root+' button[data-reader-chapter-id='+JSON.stringify(report.chapter_id)+']')+")?.closest('[data-read-state]')?.dataset.readState==='resume'"),45000,'Closed chapter did not show confirmed partial state');
   assert.equal(state,true);
   const chapterRow=root+' [data-read-state]:has(button[data-reader-chapter-id='+JSON.stringify(report.chapter_id)+'])';
   await click(chapterRow+' button[aria-label='+JSON.stringify('Download chapter '+fixture.chapter)+']');
   await click(root+' button','View Downloads');
   const resumeControl=exactElement(root+' button', "el.textContent.trim()==='Resume downloads'&&!el.disabled");
   const queueRow=root+' [data-download-id='+JSON.stringify(report.chapter_id)+']';
   // An authored three-page download may finish immediately; never require an
   // artificial race. If paused, perform the real Resume control.
   const observed=await until(async()=>{
     if(await evaluate('Boolean('+resumeControl+')'))return 'stopped';
     if(await exists(queueRow))return 'queued';
     if(await exists(root+' h2','No queued chapters'))return 'empty';
     return null;
   },45000,'Actual download queue did not load');
   if(observed==='stopped')await clickExpression(resumeControl,'Resume exact download queue');
   await until(async()=>{
     const state=await evaluate("document.querySelector("+JSON.stringify(queueRow)+")?.dataset.downloadState??null");
     if(state==='ERROR'){const e=new Error('Exact download queue row failed');e.fatal=true;throw e}
     if(state==='FINISHED'||await exists(root+' h2','No queued chapters'))return true;
     if(await evaluate('Boolean('+resumeControl+')'))await clickExpression(resumeControl,'Resume paused exact download queue');
     return false;
   },90000,'Exact chapter did not finish in actual download queue');
   await click(rail+' button[aria-label="Library"]');
   await clickExpression(titleButton(root+' [data-ui="unified-manga-library"]'),'Exact saved title after download');
   await until(()=>evaluate('Boolean('+detailTitle+')'),45000,'Exact title details after download absent');
   await click(root+' button','Refresh download status');
   await until(()=>exists(root+' [data-chapter-downloaded='+JSON.stringify(report.chapter_id)+']','Downloaded'),90000,'Native downloaded marker absent for exact chapter');
   report.phases.queue_completed=true;
   await snap('downloaded');
   await click(rail+' button[aria-label="Library"]');
   await until(()=>evaluate("Boolean("+titleButton(root+' [data-ui="unified-manga-library"]')+")"),45000,'Saved actual title missing from Library');
   await click(rail+' button[aria-label="All media"], '+rail+' button[title="All media"]');
   await until(()=>exists(home),45000,'Home not visible after leaving Reader');
   await upNext(); await snap('home-resume');
   report.phases.home_resume_visible=true;
 }else if(mode==='local'){
   const local=JSON.parse(await fs.readFile(firstEvidencePath,'utf8'));
   assert.equal(local.title,'TSUGI Local UI Fixture');assert.equal(local.chapter,'Chapter 1');assert.equal(local.pages.length,3);
   await until(()=>exists(rail),45000,'Actual Reader rail not visible for local import');
   await click(rail+' button[aria-label="Import local comic"]');
   const dialog='[data-ui="local-comic-import"]';
   const review=dialog+' [data-local-comic-review]';
   await until(()=>exists(review+' h3',local.title),90000,'Exact local CBZ native review absent');
   const details=await evaluate("(()=>{const el=document.querySelector("+JSON.stringify(review)+");return {pages:el.querySelector('dl dd')?.textContent.trim(),duplicate:el.querySelector('[data-local-comic-duplicate]')?.dataset.localComicDuplicate};})()");
   assert.deepEqual(details,{pages:'3',duplicate:'false'});
   await snap('local-reviewed');
   await click(review+' button','Add to Read');
   await until(()=>exists(dialog+' [data-local-comic-result="imported"] p',local.title),90000,'Native local comic confirmation/registration absent');
   report.phases.local_imported=true;
   await click(dialog+' [data-local-comic-result="imported"] button','Open in Reader');
   report.phases.local_first=await readPage(0,local);
   await click(reader+' button[aria-label="Next page"]');
   report.phases.local_partial=await readPage(1,local);
   await hostCheckpoint(false);
   await snap('local-partial');
   await closeChapter();
   report.chapter_id=await chapterId();
   report.local=local;
   await observeNativeParity();
   report.phases.local_only_update=await checkUpdates(1);
   await evaluate("(()=>{globalThis.__tsugiParityStop?.();return true;})()");
   await click(rail+' button[aria-label="Library"]');
   const localCard=exactElement(root+' [data-ui="unified-manga-library"] button.tsugi-manga-card',"el.querySelector('.tsugi-manga-title')?.textContent.trim()==="+JSON.stringify(local.title));
   await until(()=>evaluate('Boolean('+localCard+')'),45000,'Imported exact local title missing from Library');
   await click(rail+' button[aria-label="All media"], '+rail+' button[title="All media"]');
   await until(()=>exists(home),45000,'Home not visible after local Reader');
   await upNext(articleFor(local.title,local.chapter));
   report.phases.home_resume_visible=true;
 }else if(mode==='local-restart'){
   const prior=JSON.parse(await fs.readFile(firstEvidencePath,'utf8'));
   assert.equal(prior.mode,'local');assert.equal(prior.phases.local_imported,true);
   const local=prior.local, article=articleFor(local.title,local.chapter);
   await upNext(article);
   await clickExpression("Array.from(("+article+")?.querySelectorAll('button')??[]).find(el=>("+visibleCode+")(el)&&((el.getAttribute('aria-label')||'')==='Resume'||el.textContent.trim()==='Resume'))",'Resume exact imported local title');
   report.phases.restarted_local=await readPage(1,local);
   await hostCheckpoint(false);await snap('local-restarted');
   await closeChapter();report.chapter_id=await chapterId();
   assert.equal(report.chapter_id,prior.chapter_id,'Persistent local chapter ID changed on restart');
 }else{
   const first=JSON.parse(await fs.readFile(firstEvidencePath,'utf8'));
   assert.equal(first.mode,'first'); assert.equal(first.fixture_sha256,fixtureSha);
   assert.equal(first.phases.home_resume_visible,true);assert.equal(first.phases.queue_completed,true);
   assert.equal(first.phases.partial.index,1);
   await upNext();
   await clickExpression("Array.from(("+exactArticle+")?.querySelectorAll('button')??[]).find(el=>("+visibleCode+")(el)&&((el.getAttribute('aria-label')||'')==='Resume'||el.textContent.trim()==='Resume'))",'Resume exact native title');
   report.phases.restarted_partial=await readPage(1);
   await hostCheckpoint(false);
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
