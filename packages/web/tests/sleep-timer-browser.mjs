import assert from 'node:assert/strict';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

async function elapse(page, minutes) {
  await page.evaluate(minutes => {
    const realNow = Date.now;
    Date.now = () => realNow() + minutes * 60_000;
    try { document.dispatchEvent(new Event('visibilitychange')); }
    finally { Date.now = realNow; }
  }, minutes);
}

async function startTimer(page, trigger, minutes) {
  await trigger.click();
  await page.getByRole('menuitem', {name: minutes + ' minutes', exact:true}).click();
  await page.getByRole('button',{name:'Sleep timer · '+minutes+' min',exact:true}).first().waitFor();
}

export async function verifySleepTimerBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  for (const width of [1440,440]) {
    const page=await browser.newPage({viewport:{width,height:900},locale:'en-GB',reducedMotion:'reduce'});
    page.setDefaultTimeout(16000);
    try {
      await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
      await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+function(){
        localStorage.setItem('tsugi-onboarding-complete-v1','true');
        localStorage.setItem('tsugi-startup-area-v1','"music"');
        localStorage.setItem('aiostreams-desktop-music-remember-v1','true');
        localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9',kind:'youtube-music',url:'https://music.youtube.com/'}]));
      }.toString()+')();'});
      await page.goto(origin);
      const music=page.locator('[data-page="music"]');
      await music.getByRole('navigation',{name:'Music sections'}).getByRole('button',{name:'Search',exact:true}).click();
      await music.getByRole('textbox',{name:'Search music',exact:true}).fill('Native fixture track');
      await music.getByRole('button',{name:'Search',exact:true}).last().click();
      await music.locator('[data-ui="music-track-row"]').filter({hasText:'Native fixture track'}).click();
      await page.waitForFunction(()=>window.__readerFixture.nativeMessages.some(m=>m.type==='music-audio-load'));
      const queue=music.locator('[data-ui="mini-queue"]');
      await queue.locator('summary').click();
      const sleep=queue.getByRole('button',{name:/^Sleep timer/});
      await sleep.click();
      const menu=page.getByRole('menu').filter({hasText:'Pause playback after'});
      await menu.waitFor();
      assert.ok(await menu.evaluate(node=>{const r=node.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight;}));
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'sleep-music-'+width+'.png')});
      await page.getByRole('menuitem',{name:'15 minutes',exact:true}).click();
      await sleep.click();
      await page.getByRole('menuitem',{name:'Cancel sleep timer',exact:true}).click();
      await elapse(page,16);
      const pauses=()=>page.evaluate(()=>window.__readerFixture.nativeMessages.filter(m=>['pause','pause-fade'].includes(m.action)&&m.value===1).length);
      assert.equal(await pauses(),0,'cancel does not pause music');
      const before=await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-music-queue-v1')).queue);
      await startTimer(page,sleep,15);
      await elapse(page,16);
      await page.waitForFunction(()=>window.__readerFixture.nativeMessages.some(m=>['pause','pause-fade'].includes(m.action)&&m.value===1));
      assert.equal(await pauses(),1,'expiry explicitly pauses music');
      assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-music-queue-v1')).queue),before);
      await sleep.and(page.getByRole('button',{name:'Sleep timer',exact:true})).waitFor();
      await elapse(page,90);
      assert.equal(await pauses(),1,'one shot');
    } finally {await page.close();}
    const video=await browser.newPage({viewport:{width,height:900},locale:'en-GB',reducedMotion:'reduce'});
    video.setDefaultTimeout(16000);
    try {
      await video.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
      const base=origin+'/__aio_sleep_fixture',userId='c0ffee00112233445566778899001122';
      const movie={Id:'a1110100000012d687ffffffff000000',Type:'Movie',Name:'Fixture sleep timer film',MediaType:'Video',RunTimeTicks:1200000000,ImageTags:{},UserData:{Played:false,PlaybackPositionTicks:0}};
      const user={Id:userId,Name:'Fixture account',Configuration:{},Policy:{EnableUserPreferenceAccess:true}};
      const list=Items=>({Items,TotalRecordCount:Items.length,StartIndex:0});
      await video.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')(false);'});
      await video.addInitScript(({base,userId})=>{
        if(window.top!==window)return;
        const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value));
        put('aiostreams-web-servers',[{base,name:'Fixture server',logo:null,lastUsed:1}]);
        put('aiostreams-web-server',base);
        put('jellyfin_credentials',{Servers:[{Id:'sleep-fixture',ManualAddress:base,AccessToken:'synthetic-fixture-token',UserId:userId,DateLastAccessed:1,LastConnectionMode:2}]});
        put('aiostreams-web-picked-user:'+base,userId);
        put('tsugi-onboarding-complete-v1',true);put('tsugi-startup-area-v1','video');put('tsugi-streaming-destination-v1','server');
        const host=window.aiostreamsApp,f=window.__stremioFixture,send=host.send.bind(host);
        host.send=message=>{
          if(message.type==='player-load'&&!message.external){
            f.mediaCalls.push(structuredClone(message));
            queueMicrotask(()=>{
              f.emitPlayer({type:'player-event',name:'start'});
              f.emitPlayer({type:'player-state',paused:false,positionMs:1000,durationMs:120000,volume:1,maxVolume:1,speed:1});
              f.emitPlayer({type:'player-event',name:'loaded'});
              f.emitPlayer({type:'player-event',name:'restart'});
            });return;
          }
          return send(message);
        };
      },{base,userId});
      await video.routeWebSocket(u=>u.pathname.startsWith('/__aio_sleep_fixture/'),()=>{});
      await video.route('**/*',async route=>{
        const url=new URL(route.request().url());
        if(!url.href.startsWith(base+'/'))return url.origin===origin?route.continue():route.abort();
        const path=url.pathname.slice('/__aio_sleep_fixture'.length);
        let json;
        if(path==='/Users/Me')json=user;
        else if(path==='/System/Info/Public')json={Id:'sleep-fixture',ServerName:'Fixture server',aiostreams:{features:{history:1}}};
        else if(path==='/UserViews')json=list([{Id:'fixture-view',Name:'Movies',CollectionType:'movies'}]);
        else if(path.endsWith('/PlaybackInfo'))json={MediaSources:[{Id:'fixture-native',Path:'https://synthetic.invalid/fixture.mp4',Protocol:'Http',SupportsDirectPlay:true,SupportsTranscoding:false,MediaStreams:[],RunTimeTicks:1200000000}],PlaySessionId:'sleep-fixture'};
        else if(path==='/Items/'+movie.Id)json=movie;
        else if(path==='/Items'&&url.searchParams.get('Ids')===movie.Id)json=list([movie]);
        else if(path.startsWith('/Sessions/')||path==='/Users/Configuration')return route.fulfill({status:204});
        else if(path.startsWith('/DisplayPreferences'))json={CustomPrefs:{}};
        else if(path==='/Sessions')json=[];
        else json=list([]);
        return route.fulfill({json,headers:{'cache-control':'no-store'}});
      });
      await video.goto(origin+'/#/');
      await video.locator('#splash').waitFor({state:'detached'});
      await video.locator('#root:not([data-arriving])').waitFor({state:'attached'});
      await video.evaluate(id=>{location.hash='#/play/'+id+'?source=fixture-native';},movie.Id);
      const controls=video.locator('[data-ui="player-controls"]:not([data-loading])');
      await controls.waitFor({state:'attached'});
      await video.mouse.move(width/2,850);
      await controls.getByRole('button',{name:'Pause',exact:true}).first().waitFor();
      const sleep=controls.getByRole('button',{name:/^Sleep timer/});
      await startTimer(video,sleep,30);
      if(screenshotDir)await video.screenshot({path:join(screenshotDir,'sleep-video-'+width+'.png')});
      await elapse(video,31);
      await controls.and(video.locator('[data-paused="true"]')).waitFor();
      await controls.getByRole('button',{name:'Sleep timer',exact:true}).waitFor();
      await controls.getByRole('button',{name:'Play',exact:true}).first().click();
      await controls.getByRole('button',{name:'Pause',exact:true}).first().waitFor();
      await elapse(video,90);
      assert.equal(await controls.getAttribute('data-paused'),null,'expired timer does not pause resumed video again');
      assert.equal(await video.evaluate(()=>window.__stremioFixture.mediaCalls.filter(m=>m.type==='player-set'&&m.paused===true).length),1,'exactly one native pause command');
    } finally {await video.close();}
  }
}
