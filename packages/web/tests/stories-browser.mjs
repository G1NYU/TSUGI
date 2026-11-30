// Full opt-in path using original deterministic native fixtures only.
import assert from 'node:assert/strict';
import { join } from 'node:path';

function installStoryFixture() {
  if (window.top !== window) return;
  localStorage.setItem('tsugi-onboarding-complete-v1','true');
  localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('read'));
  const host=window.aiostreamsApp;
  host.storyCatalogue=true;
  const send=host.send.bind(host),subscribe=host.subscribe.bind(host),listeners=new Set();
  const f=window.__storyFixture={searches:[],cancellations:[],resolutions:[],loads:[],stops:0,pending:null};
  const emit=message=>{for(const listener of listeners)listener(message);};
  host.subscribe=listener=>{listeners.add(listener);const remove=subscribe(listener);return()=>{listeners.delete(listener);remove();};};
  f.complete=(request,title='Original long story fixture')=>emit({type:'youtube-music-result',request,error:null,data:[
    {id:'abcdefghijk',title,creator:'Original fixture creator',duration:7200},
  ]});
  f.position=positionMs=>emit({type:'player-state',positionMs,durationMs:7200000,paused:false});
  host.send=message=>{
    if(message.type==='youtube-music-request'&&message.operation==='stories'){
      f.searches.push({request:message.request,category:message.value});f.pending=message.request;return;
    }
    if(message.type==='youtube-music-request'&&message.operation==='story-stop'){
      f.cancellations.push(message.request);if(f.pending===message.request)f.pending=null;return;
    }
    if(message.type==='youtube-music-request'&&message.operation==='story-play'){
      f.resolutions.push(message.value);
      queueMicrotask(()=>emit({type:'youtube-resolved',request:message.request,url:f.visualUnavailable?null:'https://tsugi-story.invalid/play/1',originalLanguage:'en'}));return;
    }
    if(message.type==='player-load'){
      f.loads.push({url:message.url,startMs:message.startMs});
      queueMicrotask(()=>{
        emit({type:'player-event',name:'start'});
        emit({type:'player-tracks',tracks:[{id:'1',type:'audio',title:'English',language:'eng',default:true,forced:false,hearingImpaired:false,visualImpaired:false,external:false}]});
        emit({type:'player-state',positionMs:message.startMs,durationMs:7200000,paused:false,volume:1,maxVolume:1,muted:false,speed:1,audio:'1',subtitle:null});
        emit({type:'player-event',name:'loaded'});emit({type:'player-event',name:'restart'});
      });return;
    }
    if(message.type==='player-stop'){f.stops++;return;}
    if(message.type==='player-seek'){queueMicrotask(()=>f.position(message.positionMs));return;}
    if(message.type==='player-set'){queueMicrotask(()=>emit({...message,type:'player-state'}));return;}
    if(message.type==='fullscreen'){queueMicrotask(()=>emit({type:'fullscreen',value:false}));return;}
    return send(message);
  };
}

export async function verifyStoriesBrowser({browser,origin,installDesktopFixture,screenshotDir}){
  const page=await browser.newPage({viewport:{width:1440,height:900},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(20000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  try{
    await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installStoryFixture.toString()+')();'});
    await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
    const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAYCAIAAAB8wupbAAAAHUlEQVR4nGOsqF3FQApgIkn1qIZRDaMaRjWQrAEA4jkBz8UryC4AAAAASUVORK5CYII=','base64');
    await page.route('https://i.ytimg.com/vi/**',route=>route.fulfill({contentType:'image/png',body:png}));
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    const manga=page.locator('[data-page="read"]'),books=page.locator('[data-page="books"]'),stories=page.locator('[data-page="stories"]');
    const menu=scope=>scope.locator('.tsugi-reading-rail');
    const entry=scope=>menu(scope).getByRole('button',{name:'AI Slop Stories',exact:true});
    const dialog=page.locator('dialog.tsugi-global-settings');
    const toggle=dialog.locator('[data-ui="story-opt-in"]').getByRole('checkbox');
    const openSettings=async scope=>{await menu(scope).getByRole('button',{name:'App settings',exact:true}).click();await toggle.waitFor();};
    const closeSettings=()=>dialog.getByRole('button',{name:'Close',exact:true}).click();
    const searchCount=()=>page.evaluate(()=>window.__storyFixture.searches.length);
    const refresh=()=>stories.getByRole('button',{name:'Refresh',exact:true}).click();
    const request=()=>page.evaluate(()=>window.__storyFixture.searches.at(-1).request);
    const history=()=>page.evaluate(()=>localStorage.getItem('tsugi-ai-stories-history-v1'));
    await manga.waitFor({state:'visible'});
    assert.equal(await entry(manga).count(),0);
    assert.equal(await searchCount(),0);
    await menu(manga).getByRole('button',{name:'Books',exact:true}).click();
    await books.waitFor({state:'visible'});assert.equal(await entry(books).count(),0);
    await openSettings(books);assert.equal(await toggle.isChecked(),false);
    await toggle.check();await closeSettings();
    await entry(books).click();await stories.waitFor({state:'visible'});
    assert.equal(await searchCount(),0,'opening the enabled hub does not perform a request');
    await refresh();await page.waitForFunction(()=>window.__storyFixture.searches.length===1);
    const first=await request();
    await stories.getByRole('button',{name:'Stone age',exact:true}).click();
    await page.waitForFunction(()=>window.__storyFixture.searches.length===2);
    assert.ok(await page.evaluate(id=>window.__storyFixture.cancellations.includes(id),first));
    const second=await request();
    await page.evaluate(id=>window.__storyFixture.complete(id,'Stale fixture result'),first);
    await page.evaluate(id=>window.__storyFixture.complete(id),second);
    await stories.getByText('Original long story fixture',{exact:true}).waitFor();
    assert.equal(await stories.getByText('Stale fixture result',{exact:true}).count(),0);
    const themeButtons=stories.locator('.tsugi-read-subnav > button');
    const assertThemeSurfaces=async()=>{
      await page.mouse.move(0,0);
      const themes=await themeButtons.evaluateAll(buttons=>buttons.map(button=>({
        current:button.getAttribute('aria-current')==='page',
        background:getComputedStyle(button).backgroundColor
      })));
      assert.equal(themes.length,6);
      assert.equal(themes.filter(theme=>theme.current).length,1);
      assert.ok(themes.filter(theme=>!theme.current).every(theme=>theme.background==='rgba(0, 0, 0, 0)'),'inactive story themes must not inherit alternating row backgrounds');
      assert.notEqual(themes.find(theme=>theme.current).background,'rgba(0, 0, 0, 0)','selected theme retains a visible surface');
    };
    await assertThemeSurfaces();
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'reader-stories-wide.png'),animations:'disabled'});
    for(const width of [900,440]){
      await page.setViewportSize({width,height:650});
      await assertThemeSurfaces();
      assert.ok(await stories.locator('[data-ui="story-result"]').evaluateAll(rows=>rows.every(row=>row.scrollWidth<=row.clientWidth+1)),'story rows stay contained at '+width+'px');
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'reader-stories-'+width+'.png'),animations:'disabled'});
    }
    await page.setViewportSize({width:1440,height:900});
    const player=page.locator('[data-ui="story-player"]');
    const play=()=>stories.locator('[data-ui="story-result"]').getByRole('button',{name:'Play',exact:true}).click();
    await page.evaluate(()=>{window.__storyFixture.visualUnavailable=true;});
    await play();
    await stories.getByText('A playable video with picture and sound was not available.',{exact:false}).waitFor();
    assert.equal(await player.count(),0,'unavailable visual format never opens audio-only playback');
    assert.equal(await page.evaluate(()=>window.__storyFixture.loads.length),0);
    assert.equal(await page.evaluate(()=>window.__readerFixture.nativeMessages.filter(message=>message.type==='music-audio-load').length),0);
    await page.evaluate(()=>{window.__storyFixture.visualUnavailable=false;});
    await play();
    await player.locator('[data-ui="player-controls"]:not([data-loading])').waitFor();
    assert.deepEqual(await page.evaluate(()=>window.__storyFixture.resolutions),['abcdefghijk','abcdefghijk']);
    assert.equal(await page.evaluate(()=>window.__storyFixture.loads.at(-1).url),'https://tsugi-story.invalid/play/1');
    assert.equal(await page.evaluate(()=>window.__storyFixture.loads.at(-1).startMs),0);
    await page.evaluate(()=>window.__storyFixture.position(3750000));
    // The existing player Back action is shared with direct Watch.
    await player.getByRole('button',{name:'Back',exact:true}).click();
    await stories.waitFor({state:'visible'});
    await stories.locator('[data-ui="story-resume"]').waitFor();
    const saved=await history();assert.equal(JSON.parse(saved).rows[0].positionMs,3750000);
    await stories.locator('[data-ui="story-resume"]').getByRole('button',{name:'Resume',exact:true}).click();
    await player.locator('[data-ui="player-controls"]:not([data-loading])').waitFor();
    assert.equal(await page.evaluate(()=>window.__storyFixture.loads.at(-1).startMs),3750000,'long-form resume reaches the native video engine in milliseconds');
    await player.getByRole('button',{name:'Back',exact:true}).click();
    await stories.waitFor({state:'visible'});
    await menu(stories).getByRole('button',{name:'Manga',exact:true}).click();
    await entry(manga).click();await stories.waitFor({state:'visible'});
    await stories.locator('[data-ui="story-resume"]').waitFor();
    const before=await history();
    await refresh();await page.waitForFunction(()=>window.__storyFixture.searches.length===3);
    const third=await request();
    await openSettings(stories);await toggle.uncheck();
    await page.waitForFunction(()=>!document.querySelector('[data-page="stories"]'));
    await closeSettings();await books.waitFor({state:'visible'});
    assert.ok(await page.evaluate(id=>window.__storyFixture.cancellations.includes(id),third));
    await page.evaluate(id=>window.__storyFixture.complete(id,'Disabled stale fixture'),third);
    assert.equal(await entry(books).count(),0);assert.equal(await history(),before);
    await menu(books).getByRole('button',{name:'Manga',exact:true}).click();
    await manga.waitFor({state:'visible'});assert.equal(await entry(manga).count(),0);
    assert.equal(await searchCount(),3);assert.deepEqual(errors,[]);
  }finally{await page.close();}
}
