import assert from 'node:assert/strict';
import { readFile,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { deflateSync, crc32 } from 'node:zlib';
import { performance } from 'node:perf_hooks';
import { installStremioFixture } from './stremio-addons-browser.mjs';

const origin='http://aiostreams.localhost', loopback='http://127.0.0.1:49173';
const branch='refs/heads/research/watch-home-211-native-soak';
const board='[data-ui="watch-catalogue-board"][data-watch-home]';
const spotlight='[data-ui="watch-tmdb-spotlight"][data-home-spotlight="movie"]';
const shelf='[data-ui="watch-catalogue-shelf"][data-home-catalogue]';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const q95=xs=>xs.toSorted((a,b)=>a-b)[Math.ceil(xs.length*.95)-1];
function guard(env=process.env){
  assert.ok(process.platform==='win32'&&env.GITHUB_ACTIONS==='true'&&env.RUNNER_OS==='Windows'
    &&env.GITHUB_EVENT_NAME==='push'&&env.GITHUB_REPOSITORY==='G1NYU/TSUGI'&&env.GITHUB_REF===branch
    &&['wide','compact'].includes(env.REPLAY_DISPLAY),'Requires isolated official Windows QA branch and runner.');
}
export function fixturePoster(r,g,b){
  const chunk=(type,bytes)=>{
    const payload=Buffer.concat([Buffer.from(type),bytes]);
    const size=Buffer.alloc(4),crc=Buffer.alloc(4);
    size.writeUInt32BE(bytes.length);crc.writeUInt32BE(crc32(payload));
    return Buffer.concat([size,payload,crc]);
  };
  const ihdr=Buffer.alloc(13),w=720,h=1080;
  ihdr.writeUInt32BE(w);ihdr.writeUInt32BE(h,4);ihdr[8]=8;ihdr[9]=2;
  const pixels=Buffer.alloc((w*3+1)*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*(w*3+1)+1+x*3,delta=((x%37)*3+y%29)%20-10;
    pixels[i]=r+delta;pixels[i+1]=g+delta;pixels[i+2]=b+delta;
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',ihdr),
    chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}
function boot(install){
  const native=window.aiostreamsApp;
  if(native?.platform!=='windows')throw Error('Stock native Windows bridge required');
  window.aiostreamsApp={...native};
  install(false);
  const f=window.__stremioFixture;
  f.boardFixture=true;f.homePerfFixture=true;
  const p=f.profiles[0];
  p.watchSetup={tmdbConnected:true,accountProvider:null};
  p.posterPattern='https://posters.invalid/poster/{imdb_id}.jpg';
  p.sources=[{sourceId:103,enabled:true,manifest:{id:'fixture.103',name:'Performance fixture',
    version:'1.0.0',resources:['meta','catalog'],configurable:false,configurationRequired:false,adult:false,p2p:false,
    catalogs:Array.from({length:12},(_,i)=>({id:'perf-'+(i+1),name:'Fixture shelf '+(i+1),mediaType:'movie',extras:[]}))}}];
  for(const [key,value] of [
    ['tsugi-onboarding-complete-v1',true],['tsugi-startup-area-v1','auto'],
    ['tsugi-remembered-watch-profile-v1',1],['tsugi-streaming-destination-v1','home'],
    ['tsugi.landscape.local-only',true],['tsugi-watch-home-layout-v1:1',{hero:true,controlsVisible:true}],
    ['tsugi-watch-appearance-v1:1',{addons:true}],
  ])localStorage.setItem(key,JSON.stringify(value));
  for(const provider of ['tmdb','tvmaze','imdb','simkl','mdblist'])
    localStorage.setItem('tsugi-watch-rating-v1:1:'+provider,JSON.stringify(provider==='tmdb'));
  window.__nativeSoak={stamp:performance.timeOrigin,hidden:0,blur:0,changes:0,longCount:0,longMs:0};
  addEventListener('visibilitychange',()=>{if(document.hidden)window.__nativeSoak.hidden++;});
  addEventListener('blur',()=>window.__nativeSoak.blur++);
  if(PerformanceObserver.supportedEntryTypes.includes('longtask')){
    new PerformanceObserver(entries=>{
      for(const row of entries.getEntries()){window.__nativeSoak.longCount++;window.__nativeSoak.longMs+=row.duration;}
    }).observe({type:'longtask'});
  }
}

async function nativeSoak(){
  guard();
  const out=process.env.TSUGI_SOAK_OUT,index=process.env.TSUGI_SOAK_INDEX,source=process.env.TSUGI_SOAK_ORIGINAL_INDEX;
  assert.ok(out&&index&&source&&source!==index);
  const {chromium}=await import(pathToFileURL(process.env.TSUGI_MOTION_PLAYWRIGHT).href);
  const b=await chromium.connectOverCDP(loopback,{timeout:15000});
  const [ctx]=b.contexts();
  assert.ok(ctx);
  const startup=performance.now()+12000;
  let page;
  while(!page&&performance.now()<startup){
    page=ctx.pages().find(p=>p.url().startsWith(origin+'/'));
    if(!page)await delay(150);
  }
  assert.ok(page,'the stock native runner must expose its exact local app page');
  const art=await readFile(new URL('../public/design/shared/hero-neon.webp',import.meta.url));
  const other=await readFile(new URL('../public/design/shared/hero-train.webp',import.meta.url));
  const plain=fixturePoster(36,77,215),custom=fixturePoster(21,204,170);
  const requests={ordinary:0,protected:0,blocked:0};
  const json=async(name,value)=>{await writeFile(join(out,name+'.json'),JSON.stringify(value,null,2));};
  const clip=async(name,region)=>page.screenshot({path:join(out,name+'.png'),animations:'allow',...region});
  await ctx.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin===origin)return route.continue();
    if(url.origin==='http://tsugi-addon-art.localhost'&&url.pathname.startsWith('/poster/')){
      requests.protected++;
      return route.fulfill({contentType:'image/png',body:custom,headers:{'access-control-allow-origin':'*'}});
    }
    if(url.origin==='https://image.tmdb.org'&&url.pathname.startsWith('/t/p/')){
      requests.ordinary++;
      if(url.pathname.includes('perf-')||url.pathname.includes('spotlight-')&&!url.pathname.includes('/w1280/'))
        return route.fulfill({contentType:'image/png',body:plain});
      return route.fulfill({contentType:'image/webp',body:/[24680]\.jpg$/.test(url.pathname)?other:art});
    }
    requests.blocked++;
    return route.abort();
  });
  const html=await readFile(source,'utf8');
  assert.ok(html.includes('<script>')&&html.split('<script>').length>=2&&!html.includes('window.__nativeSoak'));
  const addon=installStremioFixture.toString();
  const anchor="name:'Movie '+shelf+' / '+(index+1),poster:";
  assert.ok(addon.includes(anchor),'exact fixture scoring anchor is required');
  await writeFile(index,html.replace('<script>','<script>('+boot.toString()+')('+addon.replace(anchor,
    "name:'Movie '+shelf+' / '+(index+1),tmdbRating:7.8,poster:")+');</script>\n<script>'));
  const cdp=await ctx.newCDPSession(page);
  try{
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.reload({waitUntil:'domcontentloaded'});
    await page.bringToFront();
    await page.locator(board).waitFor({state:'visible',timeout:25000});
    const first=page.locator(shelf).filter({hasText:/Fixture shelf 1(?:\D|$)/}).first();
    await first.locator('[data-ui="poster-card"]').first().waitFor({state:'attached',timeout:20000});
    const scrollRoot='[data-native-soak-scroll-root]';
    await page.locator(board).evaluate(node=>{
      let root=node;
      // Same qualification as the #211 Linux harness: choose the actual
      // vertical scroller containing Home, not an assumed wrapper tag.
      while(root&&!(root.scrollHeight>root.clientHeight+1&&/^(auto|scroll)$/.test(getComputedStyle(root).overflowY)))root=root.parentElement;
      if(!root)throw Error('Missing actual Movies Home overflow scroller');
      root.setAttribute('data-native-soak-scroll-root','');
    });
    const scroller=page.locator(scrollRoot);
    const hero=page.locator(board+' [data-ui="hero"]');
    await hero.waitFor({state:'visible'});
    assert.equal(await page.locator(spotlight+' [data-ui="watch-rating-badges"][data-placement="artwork"]').count(),4,'real TMDB score overlays required');
    const verifyPaintedPoster=async(name)=>{
      const card=first.locator('[data-ui="poster-card-image"]').first();
      // The card placeholder already exists; the custom IMG/canvas is not
      // assigned at all until the shelf intersects and passes the idle gate.
      // Scrolling to a nonexistent canvas cannot activate that gate.
      const move=await card.evaluate((box,scrollRoot)=>{
        const root=box.closest(scrollRoot);
        if(!root)throw Error('Placeholder is not inside the measured Home scroller');
        const b=box.getBoundingClientRect(),r=root.getBoundingClientRect();
        const target=Math.max(0,Math.min(root.scrollHeight-root.clientHeight,
          root.scrollTop+b.top-r.top-(r.height-b.height)/2));
        root.scrollTo({top:target,behavior:'instant'});
        return {wantedOffset:target};
      },scrollRoot);
      let witness;
      try{
        await first.and(page.locator('[data-home-artwork-ready="true"]')).waitFor({state:'attached',timeout:8500});
        const handle=await card.elementHandle();
        witness=await page.waitForFunction(({box,scrollRoot})=>{
          if(!box?.isConnected)return null;
          const root=box.closest(scrollRoot);
          if(!root)return null;
          const displayed=el=>!!el&&getComputedStyle(el).display!=='none'&&getComputedStyle(el).visibility==='visible'
            &&Number(getComputedStyle(el).opacity)>.98;
          const img=[...box.querySelectorAll('img')].find(el=>el.complete&&el.naturalWidth===720&&el.naturalHeight===1080
            &&el.currentSrc.startsWith('http://tsugi-addon-art.localhost/poster/'));
          if(!img)return null;
          const canvas=box.querySelector('canvas[data-catalogue-preview]');
          const preview=displayed(canvas)&&canvas.width>0&&canvas.height>0;
          const draw=preview?canvas:displayed(img)?img:null;
          if(!draw)return null;
          const r=draw.getBoundingClientRect(),clip=root.getBoundingClientRect();
          if(r.width<80||r.height<100)return null;
          const x=Math.floor(r.left+r.width*.5-12),y=Math.floor(r.top+r.height*.33-12);
          if(x<Math.max(0,clip.left)||y<Math.max(0,clip.top)
            ||x+24>Math.min(innerWidth,clip.right)||y+24>Math.min(innerHeight,clip.bottom))return null;
          return {clip:{x,y,width:24,height:24},kind:preview?'visible-canvas':'visible-protected-img',
            source:[img.naturalWidth,img.naturalHeight],rendered:[r.width,r.height],scrollerOffset:root.scrollTop};
        },{box:handle,scrollRoot},{timeout:12500}).then(result=>result.jsonValue());
      }catch(error){
        const observed=await card.evaluate((box,scrollRoot)=>{
          const root=box.closest(scrollRoot);
          const art=el=>({w:el.getBoundingClientRect().width,h:el.getBoundingClientRect().height,
            opacity:getComputedStyle(el).opacity,visibility:getComputedStyle(el).visibility,display:getComputedStyle(el).display});
          return {ready:box.closest('[data-home-artwork-ready]')?.getAttribute('data-home-artwork-ready'),
            scroll:root?.scrollTop,images:[...box.querySelectorAll('img')].map(img=>({
              ...art(img),complete:img.complete,size:[img.naturalWidth,img.naturalHeight],
              kind:img.currentSrc.startsWith('http://tsugi-addon-art.localhost/poster/')?'protected':img.currentSrc?'other':'empty'
            })),canvases:[...box.querySelectorAll('canvas')].map(canvas=>({...art(canvas),size:[canvas.width,canvas.height]}))};
        },scrollRoot).catch(()=>null);
        await json(name+'-qualification-failure',{...move,observed,requests:{...requests}});
        await clip(name+'-qualification-failure').catch(()=>{});
        throw error;
      }
      const pixels=await clip(name,{clip:witness.clip});
      const proof=await page.evaluate(async base64=>{
        const bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
        const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
        try{
          const ctx=new OffscreenCanvas(bitmap.width,bitmap.height).getContext('2d',{alpha:false});
          ctx.drawImage(bitmap,0,0);
          const data=ctx.getImageData(0,0,bitmap.width,bitmap.height).data;
          let matched=0;
          for(let i=0;i<data.length;i+=4)if(data[i]<60&&data[i+1]>148&&data[i+2]>105&&data[i+2]<219)matched++;
          return {matched,pixels:bitmap.width*bitmap.height};
        }finally{bitmap.close();}
      },pixels.toString('base64'));
      assert.ok(proof.matched/proof.pixels>.9&&requests.protected>0,
        'real protected canvas/IMG must show our cyan fixture rather than normal art/fallback: '+JSON.stringify({witness,proof,requests}));
      return {...proof,...witness};
    };
    const protectedProof=await verifyPaintedPoster('protected-early-actual-pixels');
    const layout=await scroller.evaluate((root,{board,spotlight})=>{
      const home=root.querySelector(board);
      const groups=[...home.querySelectorAll('[data-collection-group]')].map(n=>n.getAttribute('data-collection-group'));
      const popular=home.querySelector(spotlight),h=home.querySelector('[data-ui="hero"]');
      if(!popular||!h)throw Error('missing expanded Home hero or spotlight');
      const rect=root.getBoundingClientRect();
      const depth=Math.round(popular.getBoundingClientRect().top-rect.top+root.scrollTop);
      let title;
      const probe=()=>{
        const next=h.querySelector('[data-hero-title-state]')?.getAttribute('aria-label');
        if(title&&next&&title!==next)window.__nativeSoak.changes++;
        if(next)title=next;
      };
      new MutationObserver(probe).observe(h,{subtree:true,childList:true,attributes:true,attributeFilter:['aria-label','data-hero-title-state']});
      probe();
      return {depth,groups,width:innerWidth,height:innerHeight,scale:devicePixelRatio,heroHeight:h.getBoundingClientRect().height};
    },{board,spotlight});
    assert.deepEqual(layout.groups,['discover-collections','streaming-services','genre-collections']);
    assert.ok(layout.depth>650&&layout.heroHeight>250);
    await json('fixture-qualified',{layout,protectedProof,requests});
    await cdp.send('Performance.enable');
    const metrics=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(row=>[row.name,row.value]));
    const move=async top=>{
      await scroller.evaluate((el,y)=>el.scrollTo({top:y,behavior:'instant'}),top);
      await delay(215);
    };
    const sweep=async (label,top)=>{
      await move(top);
      const rect=await scroller.boundingBox();
      await page.mouse.move(rect.x+rect.width-28,rect.y+Math.min(295,rect.height/2));
      const opening=await metrics();
      await scroller.evaluate(root=>{
        if(document.hidden||!document.hasFocus())throw Error('sample must stay in the foreground');
        let frame,prev,last=root.scrollTop;
        const initial=last,frames=[],moves=[],wheel=[];
        function stamp(event){if(event.isTrusted&&event.composedPath().includes(root))wheel.push(event.deltaY);}
        document.addEventListener('wheel',stamp,{capture:true,passive:true});
        function tick(now){
          if(prev!==undefined)frames.push(now-prev);
          const y=root.scrollTop;if(y!==last){moves.push(y);last=y;}
          prev=now;frame=requestAnimationFrame(tick);
        }
        frame=requestAnimationFrame(tick);
        window.__finishNativeSweep=()=>{
          cancelAnimationFrame(frame);document.removeEventListener('wheel',stamp,true);
          return {initial,end:root.scrollTop,frames,moves,wheel,foreground:!document.hidden&&document.hasFocus()};
        };
      });
      const time=performance.now(),pending=[];
      for(let i=0;i<26;i++){
        const next=time+i*42-performance.now();
        if(next>0)await delay(next);
        pending.push(page.mouse.wheel(0,20));
      }
      await Promise.all(pending);
      await page.waitForFunction(({scrollRoot,target})=>Math.abs(document.querySelector(scrollRoot).scrollTop-target)<=4,
        {scrollRoot,target:top+520},{timeout:5000});
      await delay(100);
      const raw=await page.evaluate(()=>window.__finishNativeSweep()),ending=await metrics();
      assert.ok(raw.foreground&&Math.abs(raw.initial-top)<=3&&Math.abs(raw.end-raw.initial-520)<=4
        &&raw.wheel.length>=8&&Math.abs(raw.wheel.reduce((a,b)=>a+b,0)-520)<=2&&raw.moves.length>=6&&raw.frames.length>=20,
        label+' qualified real scroll movement and timing samples: '+JSON.stringify({initial:raw.initial,end:raw.end,wheel:raw.wheel.length,frames:raw.frames.length}));
      return {label,initial:raw.initial,end:raw.end,frames:raw.frames,samples:raw.frames.length,wheel:raw.wheel.length,moves:raw.moves.length,
        p95:q95(raw.frames),max:Math.max(...raw.frames),over25:raw.frames.filter(t=>t>25).length,over40:raw.frames.filter(t=>t>40).length,
        main:Object.fromEntries(['LayoutDuration','RecalcStyleDuration','ScriptDuration','TaskDuration'].map(k=>[k,(ending[k]-opening[k])*1000]))};
    };
    const firstRun=[await sweep('early-hero',0),await sweep('early-genres-to-popular',layout.depth-540)];
    await json('early-input',firstRun);
    await move(0);
    await page.mouse.move(9,54);
    const samples=[],idleStart=performance.now();
    const sample=async()=>{
      const [m,dom,seen]=await Promise.all([metrics(),cdp.send('Memory.getDOMCounters'),page.evaluate(({board,scrollRoot})=>{
        const node=document.querySelector(board),imgs=[...node.querySelectorAll('img')],canvases=[...node.querySelectorAll('canvas')];
        return {...window.__nativeSoak,focused:document.hasFocus(),visible:!document.hidden,scroll:document.querySelector(scrollRoot).scrollTop,
          width:innerWidth,height:innerHeight,images:imgs.length,canvases:canvases.length,
          canvasArea:canvases.reduce((count,n)=>count+n.width*n.height,0)};
      },{board,scrollRoot})]);
      return {elapsed:Math.round(performance.now()-idleStart),main:m,dom,seen,requests:{...requests}};
    };
    const begin=await sample();samples.push(begin);
    assert.ok(begin.seen.focused&&begin.seen.visible&&begin.seen.scroll<=2);
    for(let i=1;i<=10;i++){
      await delay(Math.max(0,30000*i-(performance.now()-idleStart)));
      const seen=await sample();samples.push(seen);
      await json('same-window-idle',samples);
      assert.ok(seen.seen.focused&&seen.seen.visible&&seen.seen.scroll<=2&&seen.seen.stamp===begin.seen.stamp
        &&seen.seen.hidden===begin.seen.hidden&&seen.seen.blur===begin.seen.blur
        &&seen.seen.width===begin.seen.width&&seen.seen.height===begin.seen.height,'same foreground window and scroll origin required for every idle sample');
    }
    assert.ok(performance.now()-idleStart>=300000&&samples.at(-1).seen.changes-begin.seen.changes>=25,'300 real idle seconds with a rotating expanded hero required');
    const late=[await sweep('late-hero',0),await sweep('late-genres-to-popular',layout.depth-540)];
    await json('late-input',late);
    await clip('late-actual');
    assert.equal(await page.locator(spotlight+' [data-ui="watch-rating-badges"][data-placement="artwork"]').count(),4,'scores must still render after soak');
    const lateProtectedProof=await verifyPaintedPoster('protected-late-actual-pixels');
    const version=await cdp.send('Browser.getVersion');
    await json('summary',{display:process.env.REPLAY_DISPLAY,version:version.product,
      layout,protectedProof,lateProtectedProof,foregroundMs:samples.at(-1).elapsed,early:firstRun,late,requests,
      limits:'Stock Windows WebView2, synthetic media/providers, trusted browser wheel not physical hardware. JS/main thread and rAF, not native frame-present/GPU memory or Restore.'});
    console.log('PASS stock #211 same-window five-minute scroll soak: '+process.env.REPLAY_DISPLAY);
  }finally{await cdp.detach().catch(()=>{});await b.close().catch(()=>{});}
}

if(process.argv[2]==='--run')await nativeSoak();
