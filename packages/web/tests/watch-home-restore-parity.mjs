// Diagnostic fixture only. Compare the same portable Windows executable and
// six catalogue shelves with the production guard, without it, and on AIO Home.
import assert from 'node:assert/strict';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { installStremioFixture } from './stremio-addons-browser.mjs';

const arm=process.env.TSUGI_RESTORE_PARITY_ARM;
assert.ok(['movies-guarded','movies-unguarded','aio-home'].includes(arm));
const aio=arm==='aio-home';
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
      const forwarded=arm==='movies-guarded';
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
  fixture.profiles[0].posterPattern='https://posters.invalid/poster/{imdb_id}.jpg';
  fixture.profiles[0].sources=[{sourceId:103,enabled:true,manifest:{
    id:'fixture.103',name:'Performance fixture source',version:'1.0.0',resources:['meta','catalog'],
    configurable:false,configurationRequired:false,p2p:false,adult:false,
    catalogs:Array.from({length:6},(_,i)=>({id:'perf-'+(i+1),name:'Fixture shelf '+(i+1),mediaType:'movie',extras:[]})),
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
const poster='<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="600" height="900" fill="#426069"/><circle cx="350" cy="240" r="160" fill="#aa8a6c"/></svg>';
const image=(route,body)=>route.fulfill({contentType:'image/svg+xml',body,headers:{'access-control-allow-origin':'*'}});
await context.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.href.startsWith(base+'/')){
    const path=url.pathname.slice(new URL(base).pathname.length);
    const kind=path.includes('/Images/')?'artwork':path;
    aioRequests.set(kind,(aioRequests.get(kind)??0)+1);
    if(path.includes('/Images/'))return image(route,path.includes('/Backdrop')?hero:poster);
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
    return image(route,url.pathname.includes('spotlight-')?hero:poster);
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
const rows=[];
for(let i=0;i<6;i++){
  const row=aio?page.locator('[data-page="home"]:not([inert]) [data-row="view:'+views[i].Id+'"]'):
    page.locator('[data-page="direct-watch"] [data-ui="watch-catalogue-shelf"]').filter({hasText:'Fixture shelf '+(i+1)}).first();
  await row.scrollIntoViewIfNeeded({timeout:15000});
  const first=row.locator('[data-ui="poster-card"]').first();
  await first.waitFor({state:'visible',timeout:12000});
  await first.scrollIntoViewIfNeeded();
  const until=Date.now()+10000;
  let loaded=false;
  while(!loaded&&Date.now()<until){
    loaded=await first.evaluate(node=>Array.from(node.querySelectorAll('[data-ui="artwork"]')).some(art=>
      (art instanceof HTMLImageElement?art.complete&&art.naturalWidth>0:art instanceof HTMLCanvasElement&&art.width>0&&art.height>0)
      &&Number(getComputedStyle(art).opacity)>.5));
    if(!loaded)await pause(100);
  }
  assert.ok(loaded,'Shelf '+(i+1)+' must have actual decoded artwork');
  rows.push({shelf:i+1,mountedCards:await row.locator('[data-ui="poster-card"]').count()});
}
await page.locator(aio?'[data-page="home"]:not([inert]) [data-ui="home-rows"]':'[data-page="direct-watch"] .tsugi-home-featured')
  .evaluate(node=>{for(let p=node;p;p=p.parentElement)p.scrollTop=0;if(document.scrollingElement)document.scrollingElement.scrollTop=0;});
await pause(800);
const guard=await page.evaluate(()=>window.__nativeMotion.guard);
if(!aio)assert.ok(guard.some(message=>message.active&&message.overlap),'Direct Home must request production overlap guard');
else assert.ok(!guard.some(message=>message.active),'AIO control must not request the Direct Home guard');
assert.equal(guard.some(message=>message.active&&message.forwarded),arm==='movies-guarded');
await writeFile(at('fixture-evidence.json'),JSON.stringify({arm,declaredShelves:6,declaredTitles:108,warmedRows:rows,guard},null,2));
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
