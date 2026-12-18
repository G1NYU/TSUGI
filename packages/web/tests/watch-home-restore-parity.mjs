// Exact #209 Windows Movies Home replay. Compare a real wheel then warm
// caption hover against an immediate physical Restore after the same wheel.
import assert from 'node:assert/strict';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { installStremioFixture } from './stremio-addons-browser.mjs';

const arm=process.env.TSUGI_RESTORE_PARITY_ARM;
assert.ok(['movies-scroll-warm','movies-scroll-immediate'].includes(arm));
const immediate=arm==='movies-scroll-immediate';
const heroOn=true;
const origin='http://aiostreams.localhost';
const layoutKey='tsugi-watch-home-layout-v1:1';
const settings={
  'tsugi-onboarding-complete-v1':true,
  'tsugi-startup-area-v1':'auto',
  'tsugi-streaming-destination-v1':'home',
  'tsugi-remembered-watch-profile-v1':1,
  'tsugi-watch-appearance-v1:1':{addons:false},
  'tsugi.landscape.local-only':true,
  'aiostreams-web-interface-desktop-navigation':'sidebar',
};

function boot(settings,installFixture){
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
      motion.guard.push({active:message.active,overlap:message.overlapReplacement===true,forwarded:true});
      return native.send(message);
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
  const fixture=window.__stremioFixture;
  fixture.boardFixture=true;
  fixture.homePerfFixture=true;
  fixture.profiles[0].watchSetup={tmdbConnected:true,accountProvider:'nuvio'};
  document.documentElement.dataset.restoreParity='ready';
}
if(process.argv[2]==='--validate-wheel'){
  const target=process.argv[3];
  const readJson=async name=>JSON.parse((await readFile(join(target,name),'utf8')).replace(/^\uFEFF/,''));
  const [inputs,timings,rawLogs]=await Promise.all([
    readJson('scroll-input-evidence.json'),readJson('resize-transition-timing.json'),
    readFile(join(target,'guard-events.log'),'utf8'),
  ]);
  const events=rawLogs.replace(/^\uFEFF/,'').split(/\r?\n/).flatMap(message=>{
    const stamp=/^([0-9-]+ [0-9:.]+)/.exec(message)?.[1];
    if(!stamp)return [];
    const at=Date.parse(stamp.replace(' ','T')+'Z');
    return Number.isFinite(at)?[{at,message}]:[];
  });
  assert.equal(inputs.length,5,'one physical wheel and click sequence per Restore lap');
  const results=inputs.map(entry=>{
    const reasons=[];
    const timing=timings.find(row=>row.phase===entry.phase);
    const ipcAt=entry.clickAt+(timing?.inputToIpcMs??0);
    const afterWheel=events.filter(e=>e.at>=entry.wheelAt&&e.at<=ipcAt+250);
    const request=afterWheel.find(e=>e.at>=ipcAt-2&&e.message.includes('Restore reason: click'));
    const invalidated=afterWheel.filter(e=>e.at<=(request?.at??ipcAt)
      &&/renderer=Some\(Scroll\); cached_age_ms=Some\(\d+\)/.test(e.message)).at(-1);
    const sequence=request?events.filter(e=>e.at>=request.at&&e.at<request.at+1200):[];
    const reuse=sequence.some(e=>e.message.includes('prepared source reused'));
    const fallback=sequence.find(e=>e.message.includes('using retained frame='));
    const cover=sequence.find(e=>e.message.includes('frame guard presented'));
    const reveal=sequence.find(e=>e.message.includes('revealed at target'));
    const nativeCache=/click cached=([^;]+); pending=([^;]+); capturing=(true|false)/.exec(request?.message??'');
    const seenWheel=entry.wheels.find(e=>e.trusted&&e.down&&e.at>=entry.wheelAt&&e.at<=entry.clickAt);
    const shifted=entry.scrolls.filter(e=>e.trusted&&e.at>=entry.wheelAt&&e.at<=entry.clickAt
      &&e.offset-entry.beforeOffset>=16&&e.offset-entry.beforeOffset<=400).at(-1);
    const fromWheel=entry.clickAt-entry.wheelAt;
    const fromLastScroll=shifted?entry.clickAt-shifted.at:null;
    const fromInvalidation=invalidated?entry.clickAt-invalidated.at:null;
    if(Math.abs(entry.beforeOffset)>2||!seenWheel||!shifted)reasons.push('No witnessed trusted wheel and native scroll displacement before physical click.');
    if(!invalidated)reasons.push('Native log did not record Scroll invalidating an existing ready cached snapshot before command.');
    if(!request||!nativeCache)reasons.push('Exact native click/cache log missing.');
    if(immediate){
      if(fromWheel<35||fromWheel>145||fromLastScroll===null||fromLastScroll>105||fromInvalidation===null
         ||fromInvalidation<0||fromInvalidation>110)reasons.push('Immediate physical click did not follow actual scroll/invalidation within the predeclared window.');
      if(nativeCache?.[1]==='ready'||reuse)reasons.push('Preview settled before the immediate click; not an invalidated-cache case.');
    }else{
      if(fromWheel<420||fromLastScroll===null||fromLastScroll<350)reasons.push('Warm control did not actually settle after the same wheel.');
      if(nativeCache?.[1]!=='ready'||!reuse)reasons.push('Warm control did not reuse a ready snapshot.');
    }
    if(!Number.isFinite(timing?.inputToLivePaintMs))reasons.push('Existing exposed live-paint witness failed.');
    if(!cover||!reveal||!timing?.guardObserved)reasons.push('Protected target cover and verified native target reveal not both observed.');
    const path=reuse?'cached':fallback?'retained-fallback':cover?'fresh-capture':'unclassified';
    return {phase:entry.phase,valid:reasons.length===0,reasons,path,cached:nativeCache?.[1]??null,
      pending:nativeCache?.[2]??null,capturing:nativeCache?.[3]??null,
      before:entry.beforeOffset,after:shifted?.offset??null,fromWheel,fromLastScroll,fromInvalidation,
      inputToIpcMs:timing?.inputToIpcMs??null,ipcToNativeRequestMs:request?request.at-ipcAt:null,
      requestToCoverMs:cover&&request?cover.at-request.at:null,
      inputToVerifiedTargetMs:reveal?reveal.at-entry.clickAt:null,
      inputToPolledGeometryMs:timing?.inputToNativeGeometryMs??null,
      inputToLivePaintMs:timing?.inputToLivePaintMs??null,paintSampleSpanMs:timing?.paintSampleSpanMs??null};
  });
  await writeFile(join(target,'scroll-restore-validation.json'),JSON.stringify(results,null,2));
  console.log('SCROLL_RESTORE_VALIDATION '+JSON.stringify(results));
  assert.ok(results.every(r=>r.valid),'Invalid comparison: missing physical, cache-invalidation, or exposed-paint evidence; see recorded cases. Do not retry or report parity.');
  process.exit(0);
}

if(process.argv[2]==='--prepare'){
  const file=process.argv[3],html=await readFile(file,'utf8');
  assert.ok(html.includes('<script>')&&!html.includes('dataset.restoreParity'));
  const setup='('+boot.toString()+')('+JSON.stringify(settings)+','+installStremioFixture.toString()+');';
  await writeFile(file,html.replace('<script>','<script>'+setup+'</script>\n<script>'));
  process.exit(0);
}

const webpPreflight=process.env.TSUGI_RESTORE_WEBP_PREFLIGHT==='1'
  ? await import('./watch-home-webp-feasibility.mjs') : null;
if (webpPreflight) webpPreflight.verifyQaEnvironment(process.env);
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
const artwork=await Promise.all(['hero-neon','hero-train'].map(name=>
  readFile(new URL('../public/design/shared/'+name+'.webp',import.meta.url))));
const ordinaryArt=new Set();
let protectedRequests=0;
await context.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.hostname==='tsugi-addon-art.localhost'){protectedRequests++;return route.abort();}
  if(url.origin===origin)return route.continue();
  if(url.hostname==='image.tmdb.org' && /^\/t\/p\//.test(url.pathname)) {
    ordinaryArt.add(url.pathname);
    const series=/9002[15]|9006[23]/.test(url.pathname);
    return route.fulfill({contentType:'image/webp',body:artwork[series?1:0],
      headers:{'access-control-allow-origin':'*'}});
  }
  return route.abort();
});
let page;
while(!page){
  page=context.pages().find(p=>p.url().startsWith(origin+'/'));
  assert.ok(page||Date.now()<deadline,'Windows WebView target missing');
  if(!page)await pause(150);
}
if (webpPreflight) await page.emulateMedia({reducedMotion:'reduce'});
const out=process.env.TSUGI_WINDOW_CAPTURE;
const at=name=>join(out,name);
const home=page.locator('[data-page="direct-watch"] [data-watch-pane="home"][data-window-restore-intent="true"]');
const board=home.locator('[data-ui="watch-catalogue-board"][data-watch-home]');
const startupErrors=[];
page.on('pageerror',error=>startupErrors.push(error.message.slice(0,300)));
async function recordState(name){
  const state=await page.evaluate(({layoutKey})=>({
    url:location.href,viewport:[innerWidth,innerHeight],scale:devicePixelRatio,
    fixture:document.documentElement.dataset.restoreParity,
    layout:localStorage.getItem(layoutKey),
    pages:Array.from(document.querySelectorAll('[data-page]'),node=>({name:node.getAttribute('data-page'),inert:node.inert,visible:node.checkVisibility()})),
    text:document.body.innerText.slice(0,700),
  }),{layoutKey}).catch(()=>({closed:true}));
  const details={arm,state,ordinaryArt:[...ordinaryArt],protectedRequests,startupErrors};
  await writeFile(at(name+'.json'),JSON.stringify(details,null,2));
  await page.screenshot({path:at(name+'.png')}).catch(()=>{});
  return details;
}
try{
  await page.reload({waitUntil:'domcontentloaded'});
  await board.waitFor({state:'visible',timeout:25000});
  assert.equal(await page.locator('html').getAttribute('data-restore-parity'),'ready');

  // Use the real checkbox, save through the app and then reload. The
  // bootstrap intentionally never writes the layout key on reload.
  const customize=board.getByRole('button',{name:'Customize',exact:true});
  await customize.click();
  const panel=board.locator('[data-ui="watch-home-customization"]');
  const checkbox=panel.getByRole('checkbox',{name:'Cinematic hero',exact:true});
  await checkbox.setChecked(!heroOn);
  await checkbox.setChecked(heroOn);
  await page.waitForFunction(({layoutKey,heroOn})=>JSON.parse(localStorage.getItem(layoutKey)??'null')?.hero===heroOn,{layoutKey,heroOn});
  await customize.click();
  await panel.waitFor({state:'hidden'});
  await page.reload({waitUntil:'domcontentloaded'});
  await board.waitFor({state:'visible',timeout:15000});
  assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)??'null')?.hero,layoutKey),heroOn,
    'Cinematic hero preference survives reload');
  assert.equal(await panel.count(),0,'no customization panel during timing');
  const hero=board.locator('.tsugi-home-featured');
  if(heroOn){
    await hero.getByRole('heading',{name:'Fixture franchise sequel',exact:true}).waitFor();
    const reduced=await page.evaluate(()=>matchMedia('(prefers-reduced-motion: reduce)').matches);
    if(!reduced){
      const rotate=hero.getByRole('button',{name:'Pause featured rotation',exact:true});
      await rotate.click();
      assert.equal(await rotate.getAttribute('aria-pressed'),'true','hold the same framed hero artwork for all samples');
    }
    await page.waitForFunction(()=>[...document.querySelectorAll('.tsugi-home-featured img[data-hero-frame="front"]')]
      .some(img=>img.complete&&img.naturalWidth>=500&&img.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))
       &&!document.querySelector('.tsugi-home-featured [data-hero-frame="pending"],.tsugi-home-featured [data-hero-frame="back"]'));
  }else await hero.waitFor({state:'detached'});
  const rows=[];
  for(const [kind,titles] of [
    ['movie',['Fixture franchise sequel','Spotlight movie fixture','Spotlight movie three','Spotlight movie four']],
    ['series',['Related fixture series','Spotlight series fixture','Spotlight series three','Spotlight series four']],
  ]){
    const row=board.locator('[data-home-spotlight="'+kind+'"]');
    const cards=row.locator('[data-ui="poster-card"]');
    const first=row.getByRole('button',{name:titles[0],exact:true});
    await first.scrollIntoViewIfNeeded();
    assert.equal(await cards.count(),4,kind+' includes the real, populated Popular cards');
    for(const title of titles)assert.equal(await row.getByRole('button',{name:title,exact:true}).count(),1);
    // Built-in TMDB uses ordinary visible img pixels; no protected poster
    // canvas, placeholder, alternate app page or missing decode can pass.
    const picture=first.locator('img[data-ui="artwork"]').first();
    await picture.waitFor({state:'visible'});
    await page.waitForFunction(img=>img.complete&&img.naturalWidth>=500&&img.naturalHeight>=300&&img.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}),
      await picture.elementHandle());
    rows.push({kind,titles,decoded:await picture.evaluate(img=>[img.naturalWidth,img.naturalHeight])});
  }
  assert.equal(protectedRequests,0,'unexpected protected artwork would invalidate this ordinary-TMDB fixture');
  assert.ok([...ordinaryArt].some(path=>path.includes('spotlight-')),'expected actual fixture artwork requests');
  assert.equal(await board.locator('[data-home-catalogue]').count(),0,'not measuring addon shelves');
  const guard=await page.evaluate(()=>window.__nativeMotion.guard);
  assert.ok(guard.some(message=>message.active&&message.overlap&&message.forwarded),'production Movies Home guard is enabled and forwarded on both arms');
  await board.evaluate(node=>{
    for(let p=node;p;p=p.parentElement)p.scrollTop=0;
    if(document.scrollingElement)document.scrollingElement.scrollTop=0;
    if(document.activeElement instanceof HTMLElement)document.activeElement.blur();
  });
  await page.mouse.move(24,60);
  await pause(800);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await hero.count(),heroOn?1:0);
  assert.equal(await page.locator('dialog[open], [role="dialog"][aria-modal="true"]').count(),0);
  const evidence={arm,heroOn,rows,guard,ordinaryArt:[...ordinaryArt].sort(),protectedRequests,
    viewport:await page.evaluate(()=>({width:innerWidth,height:innerHeight,scale:devicePixelRatio,visible:!document.hidden,focused:document.hasFocus(),reducedMotion:matchMedia('(prefers-reduced-motion: reduce)').matches})),
    settingPersisted:true,method:immediate?'native wheel then physical Restore after fixed 55ms predeclared interval':'same native wheel then 450ms caption hover; physical Restore'};
  assert.ok(evidence.viewport.visible&&evidence.viewport.focused,'sample only visible focused native window');
  await writeFile(at('fixture-evidence.json'),JSON.stringify(evidence,null,2));
  console.log('HERO_RESTORE_FIXTURE '+JSON.stringify(evidence));
  await page.screenshot({path:at('movie-home-ready.png')});
}catch(error){
  console.error('HERO_RESTORE_FIXTURE_FAILED '+JSON.stringify(await recordState('fixture-failure')));
  throw error;
}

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
if (webpPreflight) {
  const session=await context.newCDPSession(page);
  try{
    await webpPreflight.runCodecPreflight({page,session,output:at('webp-feasibility.json')});
  }finally{await session.detach().catch(()=>{});await browser.close();}
  process.exit(0);
}
const buttons=page.locator('[data-ui="window-controls"]:visible');
const atomic=async(name,value)=>{await writeFile(at(name+'.pending'),value);await rename(at(name+'.pending'),at(name));};
let clickId=0,phaseId=0,wheelId=0;
async function press(label,wheel){
  const control=buttons.getByRole('button',{name:label,exact:true});
  await control.waitFor();
  const result=await control.evaluate(button=>{
    const rect=button.getBoundingClientRect();
    return {hit:button.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)),before:window.__nativeMotion.actions.length};
  });
  assert.ok(result.hit,'Caption '+label+' must hit-test');
  const id=++clickId;
  await atomic('click-'+id+'.json',JSON.stringify({id,button:1,inside:false,...(wheel?{wheel}:{})}));
  let ack;
  const until=Date.now()+2500;
  while(!ack&&Date.now()<until){
    try{ack=JSON.parse(await readFile(at('click-reply-'+id+'.json'),'utf8'));}
    catch(error){if(error.code!=='ENOENT')throw error;await pause(15);}
  }
  assert.ok(ack?.id===id&&!ack.inside&&ack.button===1,'Actual physical caption click not acknowledged');
  await page.waitForFunction(before=>window.__nativeMotion.actions.slice(before).includes('window-maximize'),result.before,{timeout:2500});
  return ack;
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
const testBoard=board;
await testBoard.evaluate(node=>{
  let scroller=node;
  while(scroller&&!(scroller.scrollHeight>scroller.clientHeight+1&&/^(auto|scroll)$/.test(getComputedStyle(scroller).overflowY)))scroller=scroller.parentElement;
  scroller??=document.scrollingElement;
  if(!scroller)throw Error('No actual Movies Home scroller.');
  const sample=window.__scrollRestoreSample={wheels:[],scrolls:[],scroller};
  window.addEventListener('wheel',event=>{
    if(event.target instanceof Node&&node.contains(event.target)){
      sample.wheels.push({at:Date.now(),trusted:event.isTrusted,down:event.deltaY>0});
    }
  },{capture:true,passive:true});
  window.addEventListener('scroll',event=>{
    if(event.target===scroller||(scroller===document.scrollingElement&&event.target===document)){
      sample.scrolls.push({at:Date.now(),trusted:event.isTrusted,offset:scroller.scrollTop});
    }
  },{capture:true,passive:true});
});
async function warmWheel(point){
  const id=++wheelId;
  await atomic('wheel-'+id+'.json',JSON.stringify({id,...point}));
  const until=Date.now()+2500;
  let ack;
  while(!ack&&Date.now()<until){
    try{ack=JSON.parse(await readFile(at('wheel-reply-'+id+'.json'),'utf8'));}
    catch(error){if(error.code!=='ENOENT')throw error;await pause(15);}
  }
  assert.ok(ack?.id===id&&Number.isFinite(ack.at),'Physical wheel not acknowledged');
  return ack.at;
}
const scrollInputs=[];
await check(false);
for(let lap=1;lap<=5;lap++){
  // Position zero is setup only. The tested displacement must come from the
  // physical Windows wheel, and is verified from trusted renderer events.
  await page.evaluate(()=>{window.__scrollRestoreSample.scroller.scrollTop=0;});
  const phase=arm+'-'+lap;
  await transition(phase+'-01-maximize',()=>press('Maximise'));
  await check(true);
  const control=buttons.getByRole('button',{name:'Restore',exact:true});
  await control.hover();
  await pause(450); // create a known prepared preview before invalidation
  const start=await testBoard.evaluate(node=>{
    const sample=window.__scrollRestoreSample;
    sample.wheels=[];sample.scrolls=[];
    const hero=node.querySelector('.tsugi-home-featured');
    const r=hero?.getBoundingClientRect();
    if(!r)throw Error('Visible Movies hero required for the wheel input.');
    const midX=Math.min(r.right,innerWidth)-Math.max(r.left,0);
    const midY=Math.min(r.bottom,innerHeight)-Math.max(r.top,64);
    for(const fraction of [.56,.67,.40]){
      const x=Math.ceil(Math.max(r.left,0)+midX*fraction);
      const y=Math.ceil(Math.max(r.top,64)+midY*.34);
      const hit=document.elementFromPoint(x,y);
      if(hit&&hero.contains(hit)&&!hit.closest('button,a,input,select,textarea,[role="menuitem"]')){
        return {offset:sample.scroller.scrollTop,x:Math.round(x*devicePixelRatio),y:Math.round(y*devicePixelRatio)};
      }
    }
    throw Error('Cannot hit a safe noninteractive part of the actual Movies hero.');
  });
  const point={x:start.x,y:start.y};
  let wheelAt;
  if(!immediate){
    wheelAt=await warmWheel(point);
    await page.waitForFunction(wheelAt=>{
      const events=window.__scrollRestoreSample.scrolls.filter(e=>e.at>=wheelAt&&e.trusted);
      return events.at(-1)?.offset>=16&&Date.now()-events.at(-1).at>=180;
    },wheelAt,{timeout:2000});
    await control.hover();
    await pause(450);
  }
  const label=phase+'-04-restore-windowed';
  await transition(label,async()=>{
    const click=await press('Restore',immediate?point:undefined);
    if(immediate)wheelAt=click.wheelAt;
    assert.ok(Number.isFinite(wheelAt),'Physical wheel timestamp missing');
    const events=await page.evaluate(()=>({wheels:window.__scrollRestoreSample.wheels,scrolls:window.__scrollRestoreSample.scrolls}));
    scrollInputs.push({phase:label,beforeOffset:start.offset,wheelAt,clickAt:click.at,...events});
    await writeFile(at('scroll-input-evidence.json'),JSON.stringify(scrollInputs,null,2));
  });
  await check(false);
}
await writeFile(at('webview-timing.json'),JSON.stringify(await page.evaluate(()=>window.__nativeMotion.timeline),null,2));
await writeFile(at('done.txt'),'complete');
await browser.close();
