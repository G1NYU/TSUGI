// Real bundled WebView2 UI only. No renderer bridge invocation, network routing,
// storage writes, release interception or synthetic release metadata.
import fs from 'node:fs/promises';
const [portStr, mode, evidencePath, currentVersion, currentCommit, latestVersion, latestCommit, latestSetupSha] = process.argv.slice(2);
const port = Number(portStr);
if (!Number.isInteger(port) || port < 1024 || port > 65535 ||
    !['preflight','prepare','prepare-setup','machine-offer','install','after','disable-background'].includes(mode) ||
    !/^\d+\.\d+\.\d+$/.test(currentVersion) || !/^[a-f0-9]{40}$/.test(currentCommit) ||
    !/^\d+\.\d+\.\d+$/.test(latestVersion) || !/^[a-f0-9]{40}$/.test(latestCommit) ||
    !/^[a-f0-9]{64}$/.test(latestSetupSha)) throw new Error('Invalid pinned UI test inputs');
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
const settings='[data-ui="tsugi-release-settings"]';
const shortcut='[data-ui="tsugi-release-shortcut"]';
const dialog='[data-ui="tsugi-update-dialog"]';
const primary=settings+' button.tsugi-update-primary';
async function openSettings(){
  if(!await exists(settings)){
    await until(()=>exists(shortcut),45000,'Real TSUGI update shortcut absent');
    await click(shortcut);
  }
  await until(()=>exists(settings),20000,'Real TSUGI updates settings absent');
}
async function snapshot(){
  return await evaluate("(()=>{const sec=document.querySelector("+JSON.stringify(settings)+");if(!sec)return null;const result=sec.querySelector('.tsugi-release-result');const dl=sec.querySelector('.tsugi-release-metadata');const d=document.querySelector("+JSON.stringify(dialog)+");const p=sec.querySelector('button.tsugi-update-primary');return{section:sec.innerText,status:result?.innerText??'',metadata:dl?.textContent??'',primary:p?.textContent.trim()??'',dialog:d?.open?d.querySelector('h3')?.textContent.trim()??'':'',verified:d?.open?d.querySelector('.tsugi-release-verified')?.textContent.trim()??'':'',alert:d?.open?d.querySelector('[role=alert]')?.textContent.trim()??'':'',href:sec.querySelector('a[href*=\"github.com/G1NYU/TSUGI/releases/tag/\"]')?.getAttribute('href')??''}})()");
}
function validateBuild(s,offered){
  if(!s||!s.status.includes('Installed v'+currentVersion)||!s.metadata.includes(currentCommit)||!s.metadata.includes(latestCommit)||!s.metadata.includes(latestSetupSha))return false;
  if(offered)return s.status.includes('Update available')&&s.status.includes('v'+latestVersion)&&s.href==='https://github.com/G1NYU/TSUGI/releases/tag/v'+latestVersion;
  return s.status.includes('You’re up to date.')&&s.href==='https://github.com/G1NYU/TSUGI/releases/tag/v'+latestVersion;
}
async function check(offered){
  await openSettings();
  await click(settings+' button','Check for updates');
  return await until(async()=>{const s=await snapshot();return validateBuild(s,offered)?s:null;},45000,'Real GitHub release UI did not report exact pinned source/build/digest');
}
async function toggleBackground(desired=true){
  const label=await until(()=>evaluate("(()=>{const labels=[...document.querySelectorAll("+JSON.stringify(settings+" label")+")];const row=labels.find(x=>x.querySelector('strong')?.textContent.trim()==='Download updates in the background');if(!row)return null;const input=row.querySelector('input[type=checkbox]');return {checked:!!input?.checked,disabled:!!input?.disabled}})()"),15000,'Background preference not present');
  if(label.disabled)throw new Error('Fresh standard profile startup checking disabled unexpectedly');
  if(label.checked!==desired){
    // Scope to the exact second preference using its visible row. Native
    // app gets a genuine mouse click and React handles the preference.
    const selector=settings+' label:has(strong) input.tsugi-settings-switch';
    const p=await evaluate("(()=>{const row=[...document.querySelectorAll("+JSON.stringify(settings+" label")+")].find(x=>x.querySelector('strong')?.textContent.trim()==='Download updates in the background');const el=row?.querySelector('input[type=checkbox]');if(!el||el.disabled)return null;el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;return{x,y};})()");
    if(!p)throw new Error('Exact background preference unavailable');
    await call('Input.dispatchMouseEvent',{type:'mouseMoved',...p});
    await call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...p});
    await call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...p});
  }
}
try {
  if(mode==='preflight'||mode==='after'){
    const s=await check(false);
    if(s.primary)throw new Error('Same-build view unexpectedly offered installation');
    await fs.writeFile(evidencePath,JSON.stringify({mode,actual_ui:true,status:s.status,installed_commit:currentCommit,latest_commit:latestCommit,published_setup_sha256:latestSetupSha,href:s.href}));
    console.log('PASS actual bundled UI same-build release status and exact pinned metadata');
  } else if(mode==='machine-offer'){
    const s=await check(true);
    if(s.primary!=='Download and install'||!s.section.includes('Fast update · approve Windows administrator access before restart')||s.dialog||s.alert||s.section.includes('Windows installer required'))throw new Error('Actual protected all-users installation not offered normal fast update before admin approval');
    await fs.writeFile(evidencePath,JSON.stringify({mode,actual_ui:true,machine_fast_offer:true,authorization_started:false,installed_commit:currentCommit,latest_commit:latestCommit,published_setup_sha256:latestSetupSha,href:s.href}));
    console.log('PASS actual protected machine fast offer and exact public metadata; no UAC or update click');
  } else if(mode==='prepare'||mode==='prepare-setup'){
    const checked=await check(true),start=Date.now(),phases=[];
    if(checked.primary!=='Download and install')throw new Error('Expected actual downloadable offer before background preparation');
    await toggleBackground();
    let opened=false,seenStage=false;
    const ready=await until(async()=>{
      const s=await snapshot(); if(!s)return null;
      if(s.alert||s.dialog==='Update couldn’t finish'){const error=new Error('Actual updater UI reported error: '+(s.alert||s.dialog));error.fatal=true;throw error;}
      if(!opened&&s.primary==='View update progress'){
        await click(primary,'View update progress');opened=true;return null;
      }
      const phase=s.dialog||s.primary;
      if(phase&&phases.at(-1)?.phase!==phase){phases.push({phase,elapsed_ms:Date.now()-start});console.log('OTA_UI_PHASE '+phase);}
      if(s.dialog==='Preparing update')seenStage=true;
      if(s.dialog==='Ready to install'&&s.verified.includes('v'+latestVersion)&&s.verified.includes('SHA-256 verified')&&s.primary==='Install update'&&!s.alert)return s;
      return null;
    },10*60*1000,'Actual production update did not reach explicit READY');
    if(mode==='prepare-setup'){
      if(!phases.some(x=>x.phase==='Downloading update')||!phases.some(x=>x.phase==='Verifying download')||seenStage)throw new Error('Expected actual conventional Setup download and verification, not staged fast path');
    } else if(!seenStage)throw new Error('Did not observe actual preparation stage before explicit READY');
    await fs.writeFile(evidencePath,JSON.stringify({mode,actual_ui:true,prepared_elapsed_ms:Date.now()-start,phases,verified:ready.verified,installed_commit:currentCommit,latest_commit:latestCommit,published_setup_sha256:latestSetupSha}));
    console.log('PASS actual UI production release download and prepare reached READY without restart');
  } else if(mode==='disable-background'){
    await openSettings();
    const s=await snapshot();
    if(!s||s.dialog!=='Ready to install'||s.primary!=='Install update')throw new Error('Cancel proof requires actual READY before disabling future background checks');
    await click(dialog+' button.tsugi-update-close');
    await toggleBackground(false);
    await fs.writeFile(evidencePath,JSON.stringify({mode,actual_ui:true,ready_was_visible:true,background_disabled:true}));
    console.log('PASS actual UI disables future background preparation without giving install permit');
  } else {
    await openSettings();
    const s=await snapshot();
    if(!s||s.primary!=='Install update'||s.dialog!=='Ready to install'||!s.verified.includes('v'+latestVersion)||!s.verified.includes('SHA-256 verified')||s.alert)throw new Error('Refusing to click install without exact real READY UI witness');
    await click(dialog+' button.tsugi-update-primary','Install update',true);
    console.log('PASS actual UI Install update mouse release dispatched');
  }
} finally { ws.close(); }
