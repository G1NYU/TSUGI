// Exact #209 Windows comparison: Cinematic Movies Home, idle Music Library,
// and populated Reader Library. All three keep the identical native ruler.
import assert from 'node:assert/strict';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { installStremioFixture } from './stremio-addons-browser.mjs';

const arm=process.env.TSUGI_RESTORE_PARITY_ARM;
assert.ok(['movies-hero-on','music-library','reader-library'].includes(arm));
const movies=arm==='movies-hero-on';
const heroOn=movies;
const origin='http://aiostreams.localhost';
const layoutKey='tsugi-watch-home-layout-v1:1';
const settings={
  'tsugi-onboarding-complete-v1':true,
  'tsugi-startup-area-v1':movies?'auto':arm==='music-library'?'music':'read',
  'tsugi-streaming-destination-v1':'home',
  'tsugi-remembered-watch-profile-v1':1,
  'tsugi-watch-appearance-v1:1':{addons:false},
  'tsugi.landscape.local-only':true,
  'aiostreams-web-interface-desktop-navigation':'sidebar',
};

function boot(settings,installFixture,arm){
  const native=window.aiostreamsApp;
  if(native?.platform!=='windows')throw new Error('Expected the actual native Windows bridge');
  window.aiostreamsApp={...native};
  installFixture(false);
  const host=window.aiostreamsApp;
  if(arm==='reader-library')host.reading=true; // fixture data; do not launch or prepare a runtime
  const readerTitles=Array.from({length:8},(_,index)=>({
    id:String(600+index),title:index===0?'Fixture reader collection title':'Fixture reader volume '+(index+1),
    author:'Fixture artist',inLibrary:true,unreadCount:0,sourceId:'12345',
    readerIdentity:(600+index).toString(16).padStart(64,'0'),
    thumbnailUrl:'/design/shared/'+(index%2?'hero-train':'hero-neon')+'.webp',categories:{nodes:[]}
  }));
  const nodes=items=>({nodes:items,totalCount:items.length});
  const mock=host.send.bind(host);
  const motion=window.__nativeMotion={actions:[],timeline:[],guard:[]};
  const mark=event=>motion.timeline.push({event,at:Date.now(),width:innerWidth,height:innerHeight,scale:devicePixelRatio});
  host.send=message=>{
    if(arm==='reader-library'&&message.type==='read-request'){
      const kind=message.action.kind;
      let data=null;
      if(kind==='library')data=nodes(readerTitles);
      else if(['categories','history','updates','stores','trackers'].includes(kind))data=nodes([]);
      else if(kind==='engine-read'&&message.action.request.kind==='capabilities')
        data=[{engine:'suwayomi',implemented:true,inventory:true,browse:true,read:true,library:true}];
      else if(kind==='library-update-status')data={jobsInfo:{isRunning:false,totalJobs:0,finishedJobs:0,skippedCategoriesCount:0,skippedMangasCount:0}};
      queueMicrotask(()=>window.__stremioFixture.emitPlayer({type:'read-result',request:message.request,data,
        error:data===null?'Reader comparator does not use this request.':null}));
      return;
    }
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
if(process.argv[2]==='--prepare'){
  const file=process.argv[3],html=await readFile(file,'utf8');
  assert.ok(html.includes('<script>')&&!html.includes('dataset.restoreParity'));
  const setup='('+boot.toString()+')('+JSON.stringify(settings)+','+installStremioFixture.toString()+','+JSON.stringify(arm)+');';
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
const out=process.env.TSUGI_WINDOW_CAPTURE;
const at=name=>join(out,name);
const home=page.locator('[data-page="direct-watch"] [data-watch-pane="home"][data-window-restore-intent="true"]');
const board=home.locator('[data-ui="watch-catalogue-board"][data-watch-home]');
const surface=movies?board:page.locator(arm==='music-library'?'[data-page="music"]':'[data-page="read"][data-read-view="library"]');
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
  let ready=false;
  for(let attempt=0;attempt<3&&!ready;attempt++){
    await page.reload({waitUntil:'domcontentloaded'});
    ready=await surface.waitFor({state:'visible',timeout:15000}).then(()=>true,()=>false);
  }
  assert.ok(ready,'Expected actual visible '+arm+' surface, not setup or fallback');
  assert.equal(await page.locator('html').getAttribute('data-restore-parity'),'ready');

  let hero;
  const rows=[];
  let scene;
  if(movies){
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
    hero=board.locator('.tsugi-home-featured');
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
    scene='Movies Home, Cinematic hero visible';
  } else if(arm==='music-library'){
    await surface.getByRole('navigation',{name:'Music sections'}).getByRole('button',{name:'Library',exact:true}).click();
    await surface.getByRole('heading',{name:'Collection overview',exact:true}).waitFor();
    assert.equal(await surface.getAttribute('data-music-view'),'library');
    assert.equal(await surface.getByRole('region',{name:'Music player',exact:true}).count(),0,'no playback in the idle Music control');
    scene='Music Library overview (idle, no playback)';
  } else {
    await surface.getByRole('heading',{name:'Your collection',exact:true}).waitFor();
    const title=surface.getByText('Fixture reader collection title',{exact:true}).first();
    await title.waitFor({state:'visible'});
    assert.match(await surface.locator('.tsugi-library-grid-heading').innerText(),/8/);
    assert.equal(await page.locator('[data-page="read-setup"]:visible').count(),0);
    scene='Reader Library with eight local fixture titles';
  }
  const guard=await page.evaluate(()=>window.__nativeMotion.guard);
  if(movies)assert.ok(guard.some(message=>message.active&&message.overlap&&message.forwarded),'production Movies Home guard is enabled and forwarded');
  else assert.ok(!guard.some(message=>message.active),'normal hub is not eligible for a Movies guard');
  await surface.evaluate(node=>{
    for(let p=node;p;p=p.parentElement)p.scrollTop=0;
    if(document.scrollingElement)document.scrollingElement.scrollTop=0;
    if(document.activeElement instanceof HTMLElement)document.activeElement.blur();
  });
  await page.mouse.move(24,60);
  await pause(800);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  if(movies)assert.equal(await hero.count(),heroOn?1:0);
  else assert.equal(await home.count(),0,'not measuring a hidden Movies route');
  assert.equal(await page.locator('dialog[open], [role="dialog"][aria-modal="true"]').count(),0);
  const evidence={arm,scene,heroOn,rows,guard,ordinaryArt:[...ordinaryArt].sort(),protectedRequests,
    viewport:await page.evaluate(()=>({width:innerWidth,height:innerHeight,scale:devicePixelRatio,visible:!document.hidden,focused:document.hasFocus(),reducedMotion:matchMedia('(prefers-reduced-motion: reduce)').matches})),
    settingPersisted:movies,method:'warm 450ms caption hover; production guard unchanged; actual Windows click-to-exposed live paint'};
  assert.ok(evidence.viewport.visible&&evidence.viewport.focused,'sample only visible focused native window');
  await writeFile(at('fixture-evidence.json'),JSON.stringify(evidence,null,2));
  console.log('HUB_RESTORE_FIXTURE '+JSON.stringify(evidence));
  await page.screenshot({path:at('hub-ready.png')});
}catch(error){
  console.error('HUB_RESTORE_FIXTURE_FAILED '+JSON.stringify(await recordState('fixture-failure')));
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
  await buttons.getByRole('button',{name:'Restore',exact:true}).hover();
  await pause(450);
  await transition(phase+'-04-restore-windowed',()=>press('Restore'));
  await check(false);
}
await writeFile(at('webview-timing.json'),JSON.stringify(await page.evaluate(()=>window.__nativeMotion.timeline),null,2));
await writeFile(at('done.txt'),'complete');
await browser.close();
