import assert from 'node:assert/strict';
import { join } from 'node:path';
import { choosePlayerSetting } from './player-setting-choice-browser.mjs';
import { installStremioFixture } from './stremio-addons-browser.mjs';

function testSignal() {
  const size=8000*180;
  const wav=Buffer.alloc(44+size,128);
  wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);
  wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(8000,24);wav.writeUInt32LE(8000,28);
  wav.writeUInt16LE(1,32);wav.writeUInt16LE(8,34);
  wav.write('data',36);wav.writeUInt32LE(size,40);
  for(let i=44;i<wav.length;i++)wav[i]=128+Math.round(10*Math.sin(i/9));
  return wav;
}

/** Exact renderer: real local audio, synthetic native status and synthetic AIO / Jellyfin. */
export async function verifyAioMusicContinuityBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  if(process.env.TSUGI_EDITION!=='kai')return;
  const base=origin+'/__aio_music_continuity',userId='c0ffee00112233445566778899001122';
  const movie={Id:'a1110100000012d687ffffffff000000',Type:'Movie',Name:'Original video fixture',RunTimeTicks:1200000000,MediaType:'Video',UserData:{Played:false},ImageTags:{Primary:'fixture-art'},BackdropImageTags:['fixture-backdrop'],Overview:'A synthetic video used only to verify media handoff.',RemoteTrailers:[{Name:'Original trailer fixture',Url:base+'/trailer.mp4'}]};
  const source={Id:'fixture-video',Name:'Original version fixture',Type:'Default',Path:base+'/fixture.mp4',Protocol:'Http',SupportsDirectPlay:true,SupportsTranscoding:false,MediaStreams:[],RunTimeTicks:1200000000};
  const page=await browser.newPage({viewport:{width:2048,height:1124},locale:'en-GB',reducedMotion:'no-preference'});
  page.setDefaultTimeout(25000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  try {
    await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')(false);'});
    await page.addInitScript(({base,userId})=>{
      const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value));
      put('aiostreams-web-servers',[{base,name:'AIO music continuity fixture',logo:null,lastUsed:1}]);put('aiostreams-web-server',base);
      put('jellyfin_credentials',{Servers:[{Id:'continuity-fixture',ManualAddress:base,AccessToken:'synthetic-fixture',UserId:userId,DateLastAccessed:1,LastConnectionMode:2}]});
      put('aiostreams-web-picked-user:'+base,userId);put('tsugi-onboarding-complete-v1',true);put('tsugi-startup-area-v1','music');
      put('tsugi-streaming-destination-v1','server');put('aiostreams-web-interface-desktop-navigation','sidebar');
      put('aiostreams-web-interface-trailers-item',true);put('tsugi-watch-first-version-mode','off');
      const sourceId='eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
      put('aiostreams-desktop-music-remember-v1',true);
      put('aiostreams-desktop-music-sources-v1',[{id:sourceId,kind:'youtube-music',url:'https://music.youtube.com/'}]);
      put('tsugi-independent-playlists-v1',[{id:'audio-fixture',name:'Continuity queue',tracks:[
        {id:'abcdefghijk',sourceId,title:'Native opener',artist:'Fixture artist',duration:180},
        {id:'lmnopqrstuv',sourceId,title:'Native next track',artist:'Fixture artist',duration:180},
      ]}]);
      const host=window.aiostreamsApp,f=window.__stremioFixture,send=host.send.bind(host);
      host.miniPlayer=true;host.musicTaskbar=true;host.musicFloating=true;host.nativeMusicOutputs=true;
      const proof=window.__mediaProof={events:[],deferNative:false};
      host.send=m=>{
        if(m.type==='music-audio-load'||m.type==='music-audio-control')proof.events.push(m);
        if(m.type==='music-audio-outputs'){queueMicrotask(()=>f.emitPlayer({type:m.type,request:m.request,devices:[{id:'wasapi/{12345678-9abc-4def-8123-456789abcdef}',label:'Fixture Bluetooth output'}],error:null}));return;}
        if(m.type==='music-audio-load'&&proof.deferNative){
          proof.pendingNative=m;
          window.__readerFixture.nativeRequest=m.request;
          queueMicrotask(()=>f.emitPlayer({type:'music-audio-state',request:m.request,status:'loading',position:0,duration:0,error:null}));
          return;
        }
        if(m.type==='music-taskbar-state'){proof.taskbar=m.state;return;}
        if(m.type==='player-load'&&!m.external){
          const audio=document.querySelector('[data-ui="tsugi-audio-engine"]');
          proof.events.push({type:'video-load',browserPaused:!audio||audio.paused,nativeStopped:!window.__readerFixture.nativeRequest});
          queueMicrotask(()=>{
            f.emitPlayer({type:'player-event',name:'start'});
            f.emitPlayer({type:'player-state',positionMs:12000,durationMs:120000,paused:false,buffering:false,volume:1,maxVolume:1,speed:1});
            f.emitPlayer({type:'player-event',name:'loaded'});f.emitPlayer({type:'player-event',name:'restart'});
          });return;
        }
        if(m.type==='player-stop'){proof.events.push({type:'video-stop'});return;}
        send(m);
      };
    },{base,userId});
    await page.routeWebSocket(u=>u.pathname.startsWith('/__aio_music_continuity/'),()=>{});
    await page.route('**/*',async route=>{
      const u=new URL(route.request().url());if(!u.href.startsWith(base+'/'))return u.origin===origin?route.continue():route.abort();
      const path=u.pathname.slice('/__aio_music_continuity'.length);
      const list=Items=>({Items,StartIndex:0,TotalRecordCount:Items.length});let json;
      if(path==='/Users/Me')json={Id:userId,Name:'Fixture',Configuration:{},Policy:{EnableUserPreferenceAccess:true}};
      else if(path==='/System/Info/Public')json={Id:'continuity-fixture',ServerName:'Fixture',aiostreams:{features:{versions:1,history:1}}};
      else if(path==='/UserViews')json=list([{Id:'m',Name:'Movies',CollectionType:'movies'}]);
      else if(path.includes('/Images/'))return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="563"><defs><linearGradient id="a"><stop stop-color="#183a65"/><stop offset="1" stop-color="#825b38"/></linearGradient></defs><rect width="1000" height="563" fill="url(#a)"/><circle cx="690" cy="170" r="115" fill="#b9a286" opacity=".4"/></svg>'});
      else if(path.endsWith('/PlaybackInfo'))json={MediaSources:[source],PlaySessionId:'fixture'};
      else if(path==='/Items'&&u.searchParams.get('Ids')===movie.Id)json=list([movie]);
      else if(path==='/Items/'+movie.Id)json=movie;
      else if(path.startsWith('/Sessions/'))return route.fulfill({status:204});
      else if(path.startsWith('/DisplayPreferences'))json={CustomPrefs:{}};
      else if(path==='/Sessions')json=[];
      else json=list([]);
      return route.fulfill({json,headers:{'cache-control':'no-store'}});
    });
    await page.goto(origin+'/#/',{waitUntil:'domcontentloaded'});
    const music=page.locator('[data-page="music"]');
    const transport=()=>music.locator('[data-transport-action="toggle"]').first();
    const dock=page.locator('[data-ui="reading-music-controls"]');
    const aio=page.locator('.tsugi-video-shell');
    const rail=()=>page.locator('[data-ui="tsugi-desktop-rail"]:visible').first();
    const audio=page.locator('[data-ui="tsugi-audio-engine"]');
    const events=()=>page.evaluate(()=>window.__mediaProof.events);
    const videoCount=async()=> (await events()).filter(m=>m.type==='video-load').length;
    const goAio=async()=>{await rail().locator('.tsugi-rail-media button[data-name="video"]').click();await aio.waitFor();};
    const goMusic=async()=>{await rail().locator('.tsugi-rail-media button[data-name="music"]').click();await music.waitFor({state:'visible'});};
    const goVideo=async()=>{
      const count=await videoCount();
      if(await page.locator('[data-ui="item-page"]').isVisible()){
        await page.locator('[data-ui="item-page"] [data-ui="item-action"][data-name="play"]').click();
        const versions=page.locator('[data-ui="dialog"][data-name="versions"]:visible');
        const version=versions.locator('[data-ui="version-play"]').first();
        await version.waitFor();
        assert.equal(await videoCount(),count,'opening the version picker does not claim playback');
        if(await audio.count())assert.equal(await audio.evaluate(a=>a.paused),false,'audio continues until a real version is chosen');
        await version.click();
      }else await page.evaluate(({id,source})=>{location.hash='/play/'+id+'?source='+source;},{id:movie.Id,source:source.Id});
      await page.waitForFunction(count=>window.__mediaProof.events.filter(m=>m.type==='video-load').length>count,count);
      await page.locator('[data-ui="player-controls"]').waitFor();
      await dock.waitFor({state:'hidden'});
      const load=(await events()).filter(m=>m.type==='video-load').at(-1);
      assert.ok(load.browserPaused&&load.nativeStopped,'music is stopped synchronously before actual player-load');
    };
    const closeVideo=async()=>{
      const before=(await events()).filter(m=>m.type==='video-stop').length;
      await page.evaluate(()=>location.hash='/');
      await page.waitForFunction(()=>!location.hash.startsWith('#/play/'));
      // A minimized video still owns the engine. Close the mini player explicitly.
      const closeMini=page.locator('[data-ui="mini-player"]:visible').getByRole('button',{name:'Close',exact:true});
      await dock.or(closeMini).waitFor();
      if(await closeMini.isVisible()){
        assert.equal(await dock.isVisible(),false,'minimized video keeps music blocked');
        await closeMini.click();
      }
      await page.waitForFunction(before=>window.__mediaProof.events.filter(m=>m.type==='video-stop').length>before,before);
      await dock.waitFor();
    };
    await music.waitFor({state:'visible'});
    await music.getByRole("navigation",{name:"Music sections"}).getByRole("button",{name:"Library",exact:true}).click();
    await music.getByRole('navigation',{name:'Music collection'}).getByRole('button',{name:/Local music/}).click();
    await music.locator('input[aria-label="Open local audio"]').setInputFiles([
      {name:'Local signal one.wav',mimeType:'audio/wav',buffer:testSignal()},
      {name:'Local signal two.wav',mimeType:'audio/wav',buffer:testSignal()},
    ]);
    await music.getByRole('button',{name:/Local signal one/}).first().click();
    await page.waitForFunction(()=>{const a=document.querySelector('[data-ui="tsugi-audio-engine"]');return a&&!a.paused&&a.currentTime>.1;});
    const initialRequest=await audio.getAttribute('data-audio-request');
    await audio.evaluate(a=>a.currentTime=41);
    await page.waitForFunction(()=>document.querySelector('[data-ui="tsugi-audio-engine"]').currentTime>41);
    await goAio();
    await dock.getByRole('button',{name:'Pause',exact:true}).waitFor();
    const afterEntry=await audio.evaluate(a=>a.currentTime);
    await page.waitForFunction(position=>{const a=document.querySelector('[data-ui="tsugi-audio-engine"]');return a&&!a.paused&&a.currentTime>position+.15;},afterEntry);
    assert.equal(await audio.getAttribute('data-audio-request'),initialRequest);
    assert.ok(afterEntry>=41);
    // The enabled automatic item trailer must not seize the native engine while
    // the user is listening and only opens details, even after its idle delay.
    await page.evaluate(id=>location.hash='/item/'+id,movie.Id);
    await page.locator('[data-ui="item-page"]').waitFor();
    await page.waitForTimeout(4600);
    assert.equal(await videoCount(),0,'automatic trailer never interrupts music in a title detail page');
    assert.equal(await audio.getAttribute('data-audio-request'),initialRequest);
    await page.setViewportSize({width:440,height:850});
    await dock.getByRole('button',{name:'Pause',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('[data-ui="tsugi-audio-engine"]').paused);
    const pausedAt=await audio.evaluate(a=>a.currentTime);
    const compactDock=await dock.boundingBox();
    const mobileNav=await page.locator('[data-ui="mobile-nav"]:visible').boundingBox();
    assert.ok(compactDock.x>=0&&compactDock.x+compactDock.width<=440&&compactDock.y+compactDock.height<=mobileNav.y-6,'AIO music dock fits above compact navigation');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'aio-music-dock-440.png'),animations:'disabled'});
    await page.setViewportSize({width:2048,height:1124});
    await page.evaluate(()=>location.hash='/');
    await goMusic();
    assert.equal(await audio.getAttribute('data-audio-request'),initialRequest);
    assert.equal(await audio.evaluate(a=>a.paused),true);
    assert.equal(await audio.evaluate(a=>a.currentTime),pausedAt);
    await transport().click();await page.waitForFunction(()=>!document.querySelector('[data-ui="tsugi-audio-engine"]').paused);
    await goAio();
    await page.evaluate(id=>location.hash='/item/'+id,movie.Id);
    await page.locator('[data-ui="item-page"]').waitFor();
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'aio-music-dock-2048.png'),animations:'disabled'});
    await goVideo();
    await audio.waitFor({state:'detached'});
    await closeVideo();
    await dock.getByRole('button',{name:'Play',exact:true}).waitFor();
    await goMusic();
    assert.equal(await audio.count(),0,'no automatic music restart after movie');
    await transport().click();
    await page.waitForFunction(({prior,at})=>{const a=document.querySelector('[data-ui="tsugi-audio-engine"]');return a&&!a.paused&&a.dataset.audioRequest!==prior&&a.currentTime>=at&&a.currentTime<at+20;},{prior:initialRequest,at:pausedAt});
    console.log('PASS real browser audio continues through AIO browsing, preserves paused state and seeks to retained timestamp after explicit video handoff.');

    await music.getByRole('navigation',{name:'Music tools'}).getByRole('button',{name:'Music settings',exact:true}).click();
    const settings=music.getByRole('dialog',{name:'Music settings',exact:true});
    await choosePlayerSetting(settings.getByRole('combobox',{name:'Windows output device',exact:true}),'wasapi/{12345678-9abc-4def-8123-456789abcdef}');
    await settings.getByRole('button',{name:'Close',exact:true}).click();
    await music.getByRole('navigation',{name:'Music sections'}).getByRole('button',{name:'Library',exact:true}).click();
    await music.locator('.tsugi-library-overview').getByRole('button',{name:/Continuity queue/}).first().click();
    await music.getByRole('button',{name:'Play all',exact:true}).click();
    await page.waitForFunction(()=>window.__readerFixture.nativeMessages.some(m=>m.type==='music-audio-load'));
    const native=await page.evaluate(()=>window.__readerFixture.nativeRequest);
    await page.evaluate(()=>window.__readerFixture.emitNativeMusicPosition(72));
    await page.waitForFunction(()=>window.__mediaProof.taskbar?.progress===4000);
    await goAio();
    await dock.getByRole('button',{name:'Pause',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__readerFixture.nativeRequest),native);
    assert.equal((await events()).filter(m=>m.type==='music-audio-control'&&m.action==='stop').length,0);
    await goMusic();
    assert.equal((await events()).filter(m=>m.type==='music-audio-load').length,1);
    await goAio();
    await goVideo();
    assert.equal((await events()).filter(m=>m.request===native&&m.action==='stop').length,1);
    await closeVideo();
    await goMusic();
    assert.equal((await events()).filter(m=>m.type==='music-audio-load').length,1);
    await transport().click();
    await page.waitForFunction(old=>{const f=window.__readerFixture,request=f.nativeRequest;return !!request&&request!==old&&f.nativeMessages.some(m=>m.request===request&&m.action==='seek'&&m.value===72);},native);
    const resumed=(await events()).filter(m=>m.type==='music-audio-load');
    assert.equal(resumed.length,2);
    assert.equal(resumed[0].url,resumed[1].url);
    assert.deepEqual(resumed[0].output,{mode:'wasapi-shared',device:'wasapi/{12345678-9abc-4def-8123-456789abcdef}'});
    assert.deepEqual(resumed[0].output,resumed[1].output);
    await page.evaluate(()=>window.__mediaProof.deferNative=true);
    await music.getByRole('region',{name:'Music player',exact:true}).getByRole('button',{name:'Next track',exact:true}).click();
    await page.waitForFunction(()=>window.__mediaProof.pendingNative);
    const pending=await page.evaluate(()=>window.__mediaProof.pendingNative);
    assert.match(pending.url,/lmnopqrstuv/);
    await goAio();await goVideo();
    assert.ok((await events()).some(m=>m.request===pending.request&&m.action==='stop'));
    await page.evaluate(request=>{
      window.__stremioFixture.emitPlayer({type:'music-audio-state',request,status:'playing',position:0,duration:180,error:null});
      window.__stremioFixture.emitPlayer({type:'music-audio-state',request,status:'ended',position:180,duration:180,error:null});
      window.__mediaProof.deferNative=false;
    },pending.request);
    assert.equal(await dock.isVisible(),false);
    assert.equal((await events()).filter(m=>m.type==='music-audio-load').length,3,'late start or end cannot reclaim the video engine');
    await closeVideo();await goMusic();
    await transport().click();
    await page.waitForFunction(()=>window.__readerFixture.nativeMessages.filter(m=>m.type==='music-audio-load').length===3);
    assert.equal((await events()).filter(m=>m.type==='music-audio-load').at(-1).url,pending.url,'interrupted loading track retains its own queue identity');
    assert.deepEqual(errors,[]);
    console.log('PASS native music retains one request through AIO browsing; explicit video stops it before load, resumes exact track/time/output and keeps next track.');
  } catch(error) {
    console.error('AIO continuity diagnostic',await page.evaluate(()=>({hash:location.hash,text:document.body.innerText.slice(0,1600),events:window.__mediaProof?.events?.slice(-10)})),errors);
    throw error;
  } finally {await page.close();}
}
