// Diagnostic-only paired raster workload comparison. The executable, guard,
// catalogue metadata, image URLs and card layout are identical across arms.
import assert from 'node:assert/strict';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { deflateSync, crc32 } from 'node:zlib';
import { installStremioFixture } from './stremio-addons-browser.mjs';

const arm=process.env.TSUGI_RESTORE_PARITY_ARM;
assert.ok(['movies-guarded-full','movies-guarded-thumb'].includes(arm));
const large=arm==='movies-guarded-full';
const aio=false;
const origin='http://aiostreams.localhost';
const base=origin+'/__home_parity_fixture';
const user='1'.repeat(32);
const views=Array.from({length:6},(_,i)=>({Id:(10000+i).toString(16).padStart(32,'0'),Name:'Fixture shelf '+(i+1),CollectionType:'movies'}));
const films=views.map((view,shelf)=>Array.from({length:18},(_,index)=>({
  Id:(981000+(shelf+1)*100+index).toString(16).padStart(32,'0'),
  Name:'Movie '+(shelf+1)+' / '+(index+1),Type:'Movie',MediaType:'Video',
  Overview:'Matched synthetic catalogue title.',ProductionYear:2025,
  RunTimeTicks:54000000000,ImageTags:{Primary:'fixture'},BackdropImageTags:['fixture'],UserData:{},
})));
const settings={
  'tsugi-onboarding-complete-v1':true,
  'tsugi-startup-area-v1':aio?'video':'auto',
  'tsugi-streaming-destination-v1':aio?'server':'home',
  'tsugi-remembered-watch-profile-v1':1,
  // #209 defaults external catalogues off. Opt in only on the synthetic profile
  // so both arms guarantee exactly the same declared shelves and artwork paths.
  'tsugi-watch-appearance-v1:1':{addons:true},
  'tsugi.landscape.local-only':true,
  'aiostreams-web-interface-desktop-navigation':'sidebar',
  ...(aio?{
    'aiostreams-web-servers':[{base,name:'Synthetic AIOStreams',lastUsed:1}],
    'aiostreams-web-server':base,
    jellyfin_credentials:{Servers:[{Id:'synthetic-parity-server',ManualAddress:base,
      AccessToken:'synthetic-only',UserId:user,DateLastAccessed:1,LastConnectionMode:2}]},
    ['aiostreams-web-picked-user:'+base]:user,
    // Same cached identity the real app uses for immediate session startup.
    ['aiostreams-web-saved-user:'+base]:{Id:user,Name:'Synthetic Viewer',Policy:{},Configuration:{}},
  }:{}),
};

function boot(arm,settings,installFixture){
  const native=window.aiostreamsApp;
  if(native?.platform!=='windows')throw new Error('Expected the actual native Windows bridge');
  window.aiostreamsApp={...native};
  installFixture(false);
  const host=window.aiostreamsApp;
  const mock=host.send.bind(host);
  const motion=window.__nativeMotion={actions:[],timeline:[],guard:[]};
  const mark=event=>motion.timeline.push({event,at:Date.now(),width:innerWidth,height:innerHeight,scale:devicePixelRatio});
  host.send=message=>{
    if(message.type==='watch-home-window-frames'){
      const forwarded=arm.startsWith('movies-guarded-');
      motion.guard.push({active:message.active,overlap:message.overlapReplacement===true,forwarded});
      if(forwarded)return native.send(message);
      return;
    }
    if(message.type==='prepare-window-restore'){
      mark('ipc-prepare-window-restore');
      return native.send(message);
    }
    if(['window-state','minimize','window-maximize','fullscreen'].includes(message.type)){
      motion.actions.push(message.type);
      mark('ipc-'+message.type);
      try{return native.send(message);}finally{mark('ipc-return-'+message.type);}
    }
    return mock(message);
  };
  addEventListener('resize',()=>{
    mark('dom-resize');
    requestAnimationFrame(()=>{mark('first-raf');requestAnimationFrame(()=>mark('second-raf'));});
  });
  for(const [key,value] of Object.entries(settings))localStorage.setItem(key,JSON.stringify(value));
  if(arm==='aio-home'&&location.hash!=='#/')history.replaceState(null,'',location.pathname+location.search+'#/');
  const fixture=window.__stremioFixture;
  fixture.boardFixture=true;
  fixture.homePerfFixture=true;
  fixture.profiles[0].watchSetup={tmdbConnected:true,accountProvider:'nuvio'};
  fixture.profiles[0].posterPattern='https://posters.invalid/poster/{imdb_id}.jpg';
  fixture.profiles[0].sources=[{sourceId:103,enabled:true,manifest:{
    id:'fixture.103',name:'Performance fixture source',version:'1.0.0',resources:['meta','catalog'],
    configurable:false,configurationRequired:false,p2p:false,adult:false,
    catalogs:Array.from({length:12},(_,i)=>({id:'perf-'+(i+1),name:'Fixture shelf '+(i+1),mediaType:'movie',extras:[]})),
  }}];
  document.documentElement.dataset.restoreParity='ready';
}
if(process.argv[2]==='--prepare'){
  const file=process.argv[3],html=await readFile(file,'utf8');
  assert.ok(html.includes('<script>')&&!html.includes('dataset.restoreParity'));
  const setup='('+boot.toString()+')('+JSON.stringify(arm)+','+JSON.stringify(settings)+','+installStremioFixture.toString()+');';
  await writeFile(file,html.replace('<script>','<script>'+setup+'</script>\n<script>'));
  process.exit(0);
}

const {chromium}=await import(pathToFileURL(process.env.TSUGI_MOTION_PLAYWRIGHT).href);
const port='http://127.0.0.1:49173';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const deadline=Date.now()+30000;
while(true){
  try{if((await fetch(port+'/json/version')).ok)break;}catch{}
  assert.ok(Date.now()<deadline,'Exact Windows WebView2 CDP unavailable');
  await pause(200);
}
const browser=await chromium.connectOverCDP(port);
const [context]=browser.contexts();
const aioRequests=new Map();
const hero='<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="1600" height="900" fill="#426069"/><circle cx="1050" cy="240" r="160" fill="#aa8a6c"/></svg>';
// The same deterministic artwork at two different source resolutions.
const posterWidth=large?900:240,posterHeight=large?1350:360;
function chunk(type,data){
  const name=Buffer.from(type),size=Buffer.alloc(4),checksum=Buffer.alloc(4);
  size.writeUInt32BE(data.length);checksum.writeUInt32BE(crc32(Buffer.concat([name,data])));
  return Buffer.concat([size,name,data,checksum]);
}
function raster(width,height,seed){
  const stride=1+3*width,raw=Buffer.alloc(stride*height);
  const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);
  header[8]=8;header[9]=2;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const u=x/width,v=y/height,offset=y*stride+1+3*x;
    const ring=Math.hypot(u-.62,v-.30)<.23;
    raw[offset]=Math.round(45+seed*3+80*v+(ring?70:0));
    raw[offset+1]=Math.round(55+40*u+30*v+(ring?55:0));
    raw[offset+2]=Math.round(70+45*u+seed*2);
  }
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(raw,{level:3})),chunk('IEND',Buffer.alloc(0))]);
}
const posters=Array.from({length:12},(_,i)=>raster(posterWidth,posterHeight,i));
const rasterRequests=new Map();
const fulfilledRasters=new Set();
async function posterFor(route){
  const key=route.request().url();
  let hash=0;for(const letter of key)hash=(Math.imul(hash,31)+letter.charCodeAt(0))>>>0;
  rasterRequests.set(key,(rasterRequests.get(key)??0)+1);
  await route.fulfill({contentType:'image/png',body:posters[hash%posters.length],headers:{'access-control-allow-origin':'*'}});
  fulfilledRasters.add(key);
}
const image=(route,body)=>route.fulfill({contentType:'image/svg+xml',body,headers:{'access-control-allow-origin':'*'}});
await context.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.href.startsWith(base+'/')){
    const path=url.pathname.slice(new URL(base).pathname.length);
    const kind=path.includes('/Images/')?'artwork':path;
    aioRequests.set(kind,(aioRequests.get(kind)??0)+1);
    if(path.includes('/Images/'))return path.includes('/Backdrop')?image(route,hero):posterFor(route);
    if(path==='/Users/Me')return route.fulfill({json:{Id:user,Name:'Synthetic Viewer',Policy:{},Configuration:{}}});
    if(path==='/System/Info/Public')return route.fulfill({json:{ServerName:'Synthetic AIOStreams',Id:'synthetic-parity-server',aiostreams:{features:{liveTv:false,calendar:false}}}});
    if(path.startsWith('/DisplayPreferences/'))return route.fulfill({json:{CustomPrefs:{}}});
    if(path==='/Sessions')return route.fulfill({json:[]});
    const params=new Map(Array.from(url.searchParams,([key,value])=>[key.toLowerCase(),value]));
    const shelf=views.findIndex(view=>view.Id===params.get('parentid'));
    const rows=path==='/UserViews'?views:path==='/Items'&&shelf>=0?films[shelf]:[];
    const start=Number(params.get('startindex')??0);
    const limit=Number(params.get('limit')??rows.length);
    return route.fulfill({json:{Items:rows.slice(start,start+limit),TotalRecordCount:rows.length,StartIndex:start}});
  }
  if(url.origin===origin)return route.continue();
  if(url.hostname==='image.tmdb.org'||url.hostname==='tsugi-addon-art.localhost')
    return url.pathname.includes('spotlight-')?image(route,hero):posterFor(route);
  return route.abort();
});
let page;
while(!page){
  page=context.pages().find(p=>p.url().startsWith(origin+'/'));
  assert.ok(page||Date.now()<deadline,'Windows WebView target missing');
  if(!page)await pause(150);
}
const out=process.env.TSUGI_WINDOW_CAPTURE;
const at=name=>join(out,name);
const home=aio?page.locator('[data-page="home"]:not([inert]) [data-ui="home-rows"]'):
  page.locator('[data-page="direct-watch"] .tsugi-home-featured');
const startupErrors=[];
page.on('pageerror',error=>startupErrors.push(error.message.slice(0,300)));
let ready=false;
for(let attempt=0;attempt<3&&!ready;attempt++){
  await page.reload({waitUntil:'domcontentloaded'});
  ready=await home.waitFor({timeout:15000}).then(()=>true,()=>false);
}
if(!ready){
  const state=await page.evaluate(()=>({
    url:location.href,viewport:[innerWidth,innerHeight],fixture:document.documentElement.dataset.restoreParity,
    pages:Array.from(document.querySelectorAll('[data-page]'),node=>({name:node.getAttribute('data-page'),inert:node.inert,visible:node.checkVisibility()})),
    text:document.body.innerText.slice(0,500),
  })).catch(()=>({closed:true}));
  const diagnostics={arm,state,aioRequests:Object.fromEntries(aioRequests),startupErrors};
  await writeFile(at('startup-diagnostics.json'),JSON.stringify(diagnostics,null,2));
  await page.screenshot({path:at('startup-failure.png')}).catch(()=>{});
  console.error('RESTORE_PARITY_STARTUP '+JSON.stringify(diagnostics));
}
assert.ok(ready,'Expected actual Home route did not mount');
assert.equal(await page.locator('html').getAttribute('data-restore-parity'),'ready');
function isProtectedPosterWitness(art,width,height,fulfilled){
  return art.tag==='IMG'&&art.complete&&art.opacity>.5&&art.visibility==='visible'
    &&art.width===width&&art.height===height
    &&art.src.startsWith('http://tsugi-addon-art.localhost/poster/')&&fulfilled.has(art.src);
}
const rows=[];
for(let i=0;i<12;i++){
  if(i===6){
    const showMore=page.locator('[data-page="direct-watch"]').getByRole('button',{name:'Show more titles',exact:true});
    // #209 already prefetches the next batch near the end. Use its explicit
    // fallback if still shown; the count and decode assertions below are mandatory.
    if(await showMore.isVisible())await showMore.click();
  }
  const row=aio?page.locator('[data-page="home"]:not([inert]) [data-row="view:'+views[i].Id+'"]'):
    page.locator('[data-page="direct-watch"] [data-ui="watch-catalogue-shelf"]').filter({hasText:new RegExp('Fixture shelf '+(i+1)+'(?:\\D|$)')}).first();
  await row.scrollIntoViewIfNeeded({timeout:15000});
  const first=row.locator('[data-ui="poster-card"]').first();
  await first.waitFor({state:'visible',timeout:12000});
  await first.scrollIntoViewIfNeeded();
  const until=Date.now()+10000;
  let witness,observed=[];
  // The card can paint a temporary (possibly canvas-backed) TMDB image
  // before the profile's async protected-poster capability switches the source.
  // Do not let that intermediate image end the polling window.
  do {
    observed=await first.evaluate(node=>Array.from(node.querySelectorAll('[data-ui="artwork"]'),art=>{
      const image=art instanceof HTMLImageElement;
      const style=getComputedStyle(art);
      return {tag:art.tagName,src:image?art.currentSrc:'',complete:image&&art.complete,
        width:image?art.naturalWidth:art.width,height:image?art.naturalHeight:art.height,
        opacity:Number(style.opacity),visibility:style.visibility};
    }));
    witness=observed.find(art=>isProtectedPosterWitness(art,posterWidth,posterHeight,fulfilledRasters));
    if(!witness&&Date.now()<until)await pause(100);
  } while(!witness&&Date.now()<until);
  if(!witness){
    const diagnostic={arm,shelf:i+1,expected:{width:posterWidth,height:posterHeight},
      candidates:observed.map(art=>({...art,src:art.src.startsWith('blob:')?'blob:':art.src.slice(0,200)})),
      nativePosterRequests:[...fulfilledRasters].filter(url=>url.startsWith('http://tsugi-addon-art.localhost/poster/')).length};
    await writeFile(at('poster-witness-failure.json'),JSON.stringify(diagnostic,null,2));
    console.error('RESTORE_PARITY_POSTER_WITNESS '+JSON.stringify(diagnostic));
  }
  assert.ok(witness,'Shelf '+(i+1)+' must have actual decoded protected native raster artwork');
  const decoded={width:witness.width,height:witness.height};
  assert.deepEqual(decoded,{width:posterWidth,height:posterHeight},'Measure actual protected native poster dimensions, not SVG/canvas or a fallback');
  const mountedCards=await row.locator('[data-ui="poster-card"]').count();
  assert.equal(mountedCards,18);
  rows.push({shelf:i+1,mountedCards,decoded});
}
await page.locator(aio?'[data-page="home"]:not([inert]) [data-ui="home-rows"]':'[data-page="direct-watch"] .tsugi-home-featured')
  .evaluate(node=>{for(let p=node;p;p=p.parentElement)p.scrollTop=0;if(document.scrollingElement)document.scrollingElement.scrollTop=0;});
await pause(800);
const guard=await page.evaluate(()=>window.__nativeMotion.guard);
if(!aio)assert.ok(guard.some(message=>message.active&&message.overlap),'Direct Home must request production overlap guard');
else assert.ok(!guard.some(message=>message.active),'AIO control must not request the Direct Home guard');
assert.ok(guard.some(message=>message.active&&message.forwarded),'Keep native production guard identical in both arms');
const cdp=await context.newCDPSession(page);
await cdp.send('Performance.enable');
const metrics=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(({name,value})=>[name,value]));
const before=await metrics();
const scroll=await page.evaluate(async()=>{
  const shelves=[...document.querySelectorAll('[data-ui="watch-catalogue-shelf"]')];
  const first=shelves.find(node=>/^Fixture shelf 1(?:\D|$)/.test(node.textContent.trim()));
  const last=shelves.find(node=>/^Fixture shelf 12(?:\D|$)/.test(node.textContent.trim()));
  if(!first||!last)throw Error('Missing stress catalogue range');
  let root=first.parentElement;
  while(root&&!(root.scrollHeight>root.clientHeight+1&&/^(auto|scroll)$/.test(getComputedStyle(root).overflowY)))root=root.parentElement;
  root??=document.scrollingElement;
  if(!root)throw Error('Missing actual Home scroll root');
  first.scrollIntoView({block:'start'});
  const start=root.scrollTop;
  const end=Math.min(root.scrollHeight-root.clientHeight,start+last.getBoundingClientRect().top-first.getBoundingClientRect().top);
  if(end-start<500)throw Error('Stress scroll did not cover catalogue distance');
  const loops=[];
  for(let lap=0;lap<3;lap++){
    const from=lap%2?end:start,to=lap%2?start:end;
    root.scrollTop=from;
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const gaps=[];
    await new Promise(resolve=>{
      let began,previous;
      function frame(now){
        began??=now;
        if(previous!==undefined)gaps.push(now-previous);
        previous=now;
        const progress=Math.min(1,(now-began)/2500);
        root.scrollTop=from+(to-from)*progress;
        if(progress<1)requestAnimationFrame(frame);else resolve();
      }
      requestAnimationFrame(frame);
    });
    if(Math.abs(root.scrollTop-to)>4)throw Error('Scroll failed to reach target');
    const sorted=[...gaps].sort((a,b)=>a-b);
    loops.push({samples:gaps.length,p95:sorted[Math.floor((sorted.length-1)*.95)],max:Math.max(...gaps),over32ms:gaps.filter(g=>g>32).length});
    await new Promise(resolve=>setTimeout(resolve,200));
  }
  root.scrollTop=0;
  return {distance:Math.round(end-start),loops};
});
await pause(800);
const after=await metrics();
await cdp.detach();
const selected=['Nodes','JSHeapUsedSize','LayoutCount','LayoutDuration','RecalcStyleCount','RecalcStyleDuration','ScriptDuration','TaskDuration'];
const stats=Object.fromEntries(selected.filter(key=>Number.isFinite(before[key])&&Number.isFinite(after[key])).map(key=>[key,{start:before[key],end:after[key],delta:after[key]-before[key]}]));
const artwork=await page.evaluate(()=>Array.from(document.querySelectorAll('[data-ui="watch-catalogue-shelf"] img[data-ui="artwork"]')).filter(img=>img.complete&&img.naturalWidth>0).reduce((result,img)=>{
  result.decoded++;result.sourcePixels+=img.naturalWidth*img.naturalHeight;return result;
},{decoded:0,sourcePixels:0}));
const fixtureEvidence={arm,declaredShelves:12,declaredTitles:216,warmedRows:rows,guard,posterWidth,posterHeight,artwork,distinctPosterRequests:rasterRequests.size,scroll,stats};
await writeFile(at('fixture-evidence.json'),JSON.stringify(fixtureEvidence,null,2));
console.log('POSTER_WORKLOAD_ABLATION '+JSON.stringify(fixtureEvidence));
await page.evaluate(()=>{
  // Identical inert paint witnesses on each arm; never count a retained cover.
  for(const [top,bottom,color] of [['8px','auto','#00e8ff'],['auto','8px','#f955d3']]){
    const dot=document.createElement('span');
    dot.setAttribute('aria-hidden','true');
    Object.assign(dot.style,{position:'fixed',right:'4px',top,bottom,width:'7px',height:'12px',
      background:color,pointerEvents:'none',zIndex:'2147483647'});
    document.body.append(dot);
  }
});
const buttons=page.locator('[data-ui="window-controls"]:visible');
const atomic=async(name,value)=>{await writeFile(at(name+'.pending'),value);await rename(at(name+'.pending'),at(name));};
let clickId=0,phaseId=0;
async function press(label){
  const control=buttons.getByRole('button',{name:label,exact:true});
  await control.waitFor();
  const result=await control.evaluate(button=>{
    const rect=button.getBoundingClientRect();
    return {hit:button.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)),before:window.__nativeMotion.actions.length};
  });
  assert.ok(result.hit,'Caption '+label+' must hit-test');
  const id=++clickId;
  await atomic('click-'+id+'.json',JSON.stringify({id,button:1,inside:false}));
  let ack;
  const until=Date.now()+2500;
  while(!ack&&Date.now()<until){
    try{ack=JSON.parse(await readFile(at('click-reply-'+id+'.json'),'utf8'));}
    catch(error){if(error.code!=='ENOENT')throw error;await pause(15);}
  }
  assert.ok(ack?.id===id&&!ack.inside&&ack.button===1,'Actual physical caption click not acknowledged');
  await page.waitForFunction(before=>window.__nativeMotion.actions.slice(before).includes('window-maximize'),result.before,{timeout:2500});
}
async function check(maximized){
  await buttons.getByRole('button',{name:maximized?'Restore':'Maximise',exact:true}).waitFor();
  const state=await buttons.locator('button').evaluateAll(nodes=>({
    width:innerWidth,height:innerHeight,workWidth:screen.availWidth,workHeight:screen.availHeight,
    controls:nodes.map(n=>{const r=n.getBoundingClientRect();return r.right<=innerWidth&&r.top>=0&&n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),
  }));
  assert.deepEqual(state.controls,[true,true,true]);
  assert.ok(maximized?Math.abs(state.width-state.workWidth)<=3&&Math.abs(state.height-state.workHeight)<=3:
    state.width<state.workWidth&&state.height<state.workHeight,'Actual renderer geometry mismatch');
}
async function transition(label,action){
  await atomic('phase-'+(++phaseId)+'.txt',Date.now()+' '+label);
  await action();
  await pause(1500);
}
await check(false);
for(let lap=1;lap<=5;lap++){
  const phase=arm+'-'+lap;
  await transition(phase+'-01-maximize',()=>press('Maximise'));
  await check(true);
  if(lap%2){await buttons.getByRole('button',{name:'Restore',exact:true}).hover();await pause(450);}
  else await page.mouse.move(30,100);
  await transition(phase+'-04-restore-windowed',()=>press('Restore'));
  await check(false);
}
await writeFile(at('webview-timing.json'),JSON.stringify(await page.evaluate(()=>window.__nativeMotion.timeline),null,2));
await writeFile(at('done.txt'),'complete');
await browser.close();
