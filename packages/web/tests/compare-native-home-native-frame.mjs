// Test-only on hosted Windows. The application executable and production sources are untouched.
import assert from 'node:assert/strict';
import {readFile, rename, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {installStremioFixture} from './stremio-addons-browser.mjs';

const origin = 'http://aiostreams.localhost';
const base = origin + '/__home_mask_fixture';
const id = '1'.repeat(32);
const scene = process.env.TSUGI_MASK_SCENE;
const mask = process.env.TSUGI_HOME_MASK;
assert.ok(['movies-home', 'aio-home'].includes(scene));
assert.ok(['on', 'off'].includes(mask));
const art = '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="1600" height="900" fill="#426069"/><circle cx="1050" cy="240" r="160" fill="#aa8a6c"/></svg>';
const films = Array.from({length:5}, (_,i) => ({
  Id:'home-mask-'+i, Name:'Mask comparison film '+i, Type:'Movie', MediaType:'Video',
  Overview:'Synthetic condition with matching art and catalog data.', ProductionYear:2025,
  RunTimeTicks:54000000000, ImageTags:{Primary:'fixture'}, BackdropImageTags:['fixture'], UserData:{},
}));
const settings = {
  'tsugi-onboarding-complete-v1':true,
  'tsugi-startup-area-v1':scene==='aio-home'?'video':'auto',
  'tsugi-streaming-destination-v1':scene==='aio-home'?'server':'home',
  'tsugi-remembered-watch-profile-v1':1,
  'tsugi.landscape.local-only':true,
  'aiostreams-web-interface-desktop-navigation':'sidebar',
  ...(scene==='aio-home' ? {
    'aiostreams-web-servers':[{base, name:'Synthetic AIOStreams', lastUsed:1}],
    'aiostreams-web-server':base,
    jellyfin_credentials:{Servers:[{Id:'synthetic-mask-server', ManualAddress:base,
      AccessToken:'synthetic-only', UserId:id, DateLastAccessed:1, LastConnectionMode:2}]},
    ['aiostreams-web-picked-user:'+base]:id,
  } : {}),
};

if (process.argv[2] === '--prepare') {
  const file=process.argv[3];
  const html=await readFile(file,'utf8');
  assert.ok(html.includes('<script>')&&!html.includes('home.mask.audit.ready'));
  const setup=`(() => {
    const native=window.aiostreamsApp;
    if(native?.platform!=='windows')throw new Error('Test needs the real native bridge.');
    window.aiostreamsApp={...native};
    (${installStremioFixture.toString()})(false);
    const host=window.aiostreamsApp;
    const send=host.send.bind(host);
    window.__applyHomeSurfaceAudit=active=>native.send({type:'watch-home-window-frames',active});
    window.__nativeMotion={actions:[],timeline:[]};
    host.send=m=>{
      if(m.type==='watch-home-window-frames')return native.send(m);
      if(['window-state','minimize','window-maximize','fullscreen'].includes(m.type)){
        window.__nativeMotion.actions.push(m.type);
        return native.send(m);
      }
      return send(m);
    };
    addEventListener('resize',()=>window.__nativeMotion.timeline.push({
      at:Date.now(),width:innerWidth,height:innerHeight
    }));
    for (const [k,v] of Object.entries(${JSON.stringify(settings)}))
      localStorage.setItem(k,JSON.stringify(v));
    window.__stremioFixture.boardFixture=true;
    window.__stremioFixture.profiles[0].sources=[{sourceId:102,enabled:true,
      manifest:{id:'fixture.102',name:'Synthetic catalog',version:'1.0.0',resources:['stream'],
        catalogs:[],configurable:false,configurationRequired:false,p2p:false,adult:false}}];
    document.documentElement.dataset.maskAudit='home.mask.audit.ready';
    if(${JSON.stringify(mask)}==='off'){
      const style=document.createElement('style');
      style.textContent='[data-ui="backdrop-frame"] { mask-image:none!important; -webkit-mask-image:none!important }';
      document.head.append(style);
    }
  })();`;
  await writeFile(file,html.replace('<script>',`<script>${setup}</script>\n<script>`));
  process.exit(0);
}

const {chromium}=await import(pathToFileURL(process.env.TSUGI_MOTION_PLAYWRIGHT).href);
const port='http://127.0.0.1:49173';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const deadline=Date.now()+25000;
while(true){
  try { if((await fetch(port+'/json/version')).ok)break; } catch {}
  assert.ok(Date.now()<deadline,'Exact WebView2 debug session did not appear');
  await pause(250);
}
const browser=await chromium.connectOverCDP(port);
const context=browser.contexts()[0];
await context.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.href.startsWith(base+'/')){
    const path=url.href.slice(base.length).split('?')[0];
    if(path.includes('/Images/'))return route.fulfill({contentType:'image/svg+xml',body:art});
    if(path==='/Users/Me')return route.fulfill({json:{Id:id,Name:'Synthetic Viewer',Policy:{},Configuration:{}}});
    if(path==='/System/Info/Public')return route.fulfill({json:{ServerName:'Synthetic AIOStreams',Id:'synthetic-mask-server',aiostreams:{features:{liveTv:true,calendar:true}}}});
    if(path.startsWith('/DisplayPreferences/'))return route.fulfill({json:{CustomPrefs:{}}});
    if(path==='/Sessions')return route.fulfill({json:[]});
    const rows=path==='/UserViews'?[{Id:'synthetic-movies',Name:'Synthetic catalog',CollectionType:'movies'}]:
      path==='/Items'?films:[];
    return route.fulfill({json:{Items:rows,TotalRecordCount:rows.length,StartIndex:0}});
  }
  if(url.origin===origin)return route.continue();
  if(url.hostname==='image.tmdb.org')return route.fulfill({contentType:'image/svg+xml',body:art});
  return route.abort();
});
const findUntil=Date.now()+20000;
let page;
while(!page){
  page=context.pages().find(p=>p.url().startsWith(origin+'/'));
  assert.ok(page||Date.now()<findUntil,'TSUGI WebView target missing');
  if(!page)await pause(150);
}
const out=process.env.TSUGI_WINDOW_CAPTURE;
const at=name=>join(out,name);
await page.reload({waitUntil:'domcontentloaded'});
assert.equal(await page.locator('html').getAttribute('data-mask-audit'),'home.mask.audit.ready');
const buttons=page.locator('[data-ui="window-controls"]:visible');
const home = scene==='aio-home' ? page.locator('[data-page="home"]:not([inert]) [data-ui="home-rows"]')
  : page.locator('[data-page="direct-watch"] .tsugi-home-featured');
let ready=false;
for(let attempt=0;attempt<3&&!ready;attempt++){
  if(attempt)await page.reload({waitUntil:'domcontentloaded'});
  ready=await home.waitFor({timeout:12000}).then(()=>true,()=>false);
}
assert.ok(ready,'Expected visible Home route did not mount');
const inspect = () => page.evaluate(() => Array.from(
  document.querySelectorAll('[data-ui="backdrop-frame"]')
).filter(el => el.checkVisibility() && el.getBoundingClientRect().width > innerWidth * .5)
 .map(el => ({mask:getComputedStyle(el).maskImage,width:el.getBoundingClientRect().width})));
let artLayers=[];
for(let i=0;i<32&&!artLayers.length;i++){artLayers=await inspect();if(!artLayers.length)await pause(200);}
assert.ok(artLayers.length,'The intended large Home artwork is not visible');
assert.ok(artLayers.every(x=>mask==='off'?x.mask==='none':x.mask.includes('gradient')), 'Mask setting differs from test arm');
const scopedTrial=process.env.TSUGI_TEST_SCOPED_OPACITY==='1';
const opaqueTrial=process.env.TSUGI_TEST_BROWSE_OPAQUE==='1';
if (scopedTrial && opaqueTrial) {
  await page.evaluate(()=>window.__applyHomeSurfaceAudit(true));
  await page.waitForFunction(()=>document.documentElement.dataset.tsugiQaNativeOpaque==='true',{},{timeout:4000});
}
await writeFile(at('actual-mask-setting.json'),JSON.stringify({
  scene,mask,artLayers,runtimeMode: process.env.COREWEBVIEW2_FORCED_HOSTING_MODE||'default',
  surfaceMode: process.env.TSUGI_TEST_BROWSE_OPAQUE==='1'?'opaque-during-browse':'transparent',
  verifiedScopedOpaque: (scopedTrial && opaqueTrial),
  nativeDragPrefit: process.env.TSUGI_TEST_PREFIT_HOME_DRAG==='1',
},null,2));

const atomic=async (name,value)=>{
  await writeFile(at(name+'.pending'),value);
  await rename(at(name+'.pending'),at(name));
};
let clickId=0, stepId=0, restoreId=0, dragId=0;
async function click(label,type){
  const result=await buttons.getByRole('button',{name:label,exact:true}).evaluate(button=>{
    const r=button.getBoundingClientRect(), actions=window.__nativeMotion.actions;
    return {hit:button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),before:actions.length};
  });
  assert.ok(result.hit,`Actual app button ${label} must hit-test`);
  const id=++clickId,button=label==='Minimise'?0:1;
  await atomic(`click-${id}.json`,JSON.stringify({id,button,inside:false}));
  const end=Date.now()+2500;
  let ack;
  while(!ack&&Date.now()<end){
    try { ack=JSON.parse(await readFile(at(`click-reply-${id}.json`),'utf8')); }
    catch(error) { if(error?.code!=='ENOENT')throw error; await pause(12); }
  }
  assert.deepEqual(ack,{id,inside:false,button},'The native pointer must reach the intended window');
  await page.waitForFunction(({before,type})=>window.__nativeMotion.actions.slice(before).includes(type),
    {before:result.before,type},{timeout:2000}).catch(error=>{if(type!=='minimize')throw error;});
}
async function size(label,wide) {
  await buttons.getByRole('button',{name:wide?'Restore':'Maximise',exact:true}).waitFor();
  const state=await buttons.locator('button').evaluateAll(nodes=>({
    width:innerWidth,height:innerHeight,work:screen.availWidth,
    controls:nodes.map(n=>{const r=n.getBoundingClientRect();return r.right<=innerWidth&&r.top>=0&&n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),
  }));
  assert.deepEqual(state.controls,[true,true,true],label);
  if(wide)assert.ok(Math.abs(state.width-state.work)<=(process.env.TSUGI_QA_SYSTEM_FRAME==='1'?24:3),`${label}: unexpected maximized geometry`);
  else assert.ok(state.width < state.work,`${label}: expected restored geometry`);
  return state;
}
async function change(label,action){
  await atomic(`phase-${++stepId}.txt`,`${Date.now()} ${label}`);
  await action();
  await pause(label.includes("-drag-") ? 1900 : 1500);
}
const phaseResults=[];
async function realDrag(direction,delta,pane=scene) {
  const label=pane+'-drag-'+direction;
  const before=await size(label+' before',false);
  phaseResults.push([label,'before',before]);
  await writeFile(at('phase-results.json'),JSON.stringify(phaseResults,null,2));
  const useHeldSignal = pane===scene && process.env.TSUGI_VERIFY_HELD_QUEUE==='1';
  await change(label, async () => {
    if(useHeldSignal)await page.evaluate(()=>document.documentElement.dataset.tsugiNativeResizeHeld='true');
    const id=++dragId;
    await atomic(`drag-${id}.json`, JSON.stringify({id,delta}));
    const end=Date.now()+3200;
    let reply;
    while(!reply&&Date.now()<end) {
      try { reply=JSON.parse(await readFile(at(`drag-reply-${id}.json`),'utf8')); }
      catch(error) { if(error?.code!=='ENOENT')throw error; await pause(15); }
    }
    if(useHeldSignal)await page.evaluate(()=>delete document.documentElement.dataset.tsugiNativeResizeHeld);
    assert.ok(reply?.id===id && reply.success,`Native TSUGI right-edge drag ${direction}`);
    assert.ok(reply.plateauMs>=320, 'The same intermediate native width must be held still');
    assert.ok(reply.liveSamples>=2,`Windows must resize during ${direction}, not just after mouse-up`);
    await writeFile(at(label+'-input.json'),JSON.stringify(reply));
  });
  const after=await size(label+' after',false);
  assert.ok(Math.sign(after.width-before.width)===Math.sign(delta)&&Math.abs(after.width-before.width)>=120,
    `The renderer really resized during ${direction}`);
  phaseResults.push([label,'after',after]);
  await writeFile(at('phase-results.json'),JSON.stringify(phaseResults,null,2));
}
async function test(pane, laps){
  for(let i=1;i<=laps;i++){
    const n=pane+'-'+i;
    phaseResults.push([n,'before',await size(n+' before',false)]);
    await change(n+'-01-maximize',()=>click('Maximise','window-maximize'));
    phaseResults.push([n,'maximized',await size(n+' maximized',true)]);
    await change(n+'-02-minimize-maximized',()=>click('Minimise','minimize'));
    await change(n+'-03-restore-maximized',()=>atomic(`restore-${++restoreId}.txt`,n+'-03-restore-maximized'));
    await size(n+' returned',true);
    await change(n+'-04-restore-windowed',()=>click('Restore','window-maximize'));
    phaseResults.push([n,'restored',await size(n+' restored',false)]);
  }
}
async function captureChromiumSurface(action) {
  // Captures Chrome's surface independently of the physical pixels captured by
  // CopyFromScreen. Passive on the tested page: no DOM measurement in this loop.
  const session=await context.newCDPSession(page);
  const frames=[];
  const maxFrames=400;
  let received=0, ackErrors=0;
  session.on('Page.screencastFrame', ({sessionId,data,metadata})=>{
    void session.send('Page.screencastFrameAck',{sessionId}).catch(()=>{ackErrors++;});
    received++;
    if(frames.length<maxFrames && metadata?.timestamp>0 && data?.length<350000) {
      frames.push({metadata,receivedAt:Date.now(),data});
    }
  });
  const start=Date.now();
  await session.send('Page.startScreencast',{
    format:'jpeg',quality:68,maxWidth:960,maxHeight:700,everyNthFrame:1
  });
  try {
    await action();
  } finally {
    const stop=Date.now();
    await session.send('Page.stopScreencast');
    await session.detach();
    await writeFile(at('surface-clock.json'),JSON.stringify({
      start,stop,received,retained:frames.length,ackErrors,
      firstTimestamp:frames[0]?.metadata.timestamp??null,
      lastTimestamp:frames.at(-1)?.metadata.timestamp??null,
    },null,2));
    await writeFile(at('surface-frames.json'),JSON.stringify(frames));
    assert.ok(frames.length >= 8,'Insufficient independent Chromium surface frames');
  }
}
await pause(800);
await captureChromiumSurface(async()=>{
  await test(scene,1);
  if(process.env.TSUGI_TEST_MANUAL_DRAG==='1'){
    await realDrag('outward',240);
    await realDrag('inward',-240);
  }
});
if (scopedTrial && opaqueTrial) {
  await page.evaluate(()=>window.__applyHomeSurfaceAudit(false));
  await page.waitForFunction(()=>!document.documentElement.dataset.tsugiQaNativeOpaque,{},{timeout:4000});
}
if(scene==='aio-home' && process.env.TSUGI_QA_HOME_ONLY!=='1'){
  for(const tab of ['live','calendar']){
    await page.evaluate(tab=>{location.hash='/'+tab;},tab);
    await page.locator(`[data-page="${tab}"]:not([inert])`).waitFor();
    assert.deepEqual(await inspect(),[],`${tab} must not contain large masked Home art`);
    if(scopedTrial)assert.equal(await page.locator('html').getAttribute('data-tsugi-qa-native-opaque'),null);
    await realDrag('outward',240,tab);
    await realDrag('inward',-240,tab);
  }
}
await writeFile(at('phase-results.json'),JSON.stringify(phaseResults,null,2));
await writeFile(at('webview-timing.json'),JSON.stringify(await page.evaluate(()=>window.__nativeMotion.timeline),null,2));
await writeFile(at('done.txt'),'complete');
await browser.close();
