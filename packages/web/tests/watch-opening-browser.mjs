import assert from 'node:assert/strict';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifyWatchOpeningBrowser({browser,origin,installDesktopFixture,screenshotDir}){
  const page=await browser.newPage({viewport:{width:2048,height:1124},locale:'en-GB'});
  page.setDefaultTimeout(13_000);
  try{
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin===origin)return route.continue();
      if(url.hostname==='image.tmdb.org'&&url.pathname.endsWith('/watch-opening-logo.png')){
        return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="420" height="100" viewBox="0 0 420 100"><text x="210" y="68" text-anchor="middle" fill="#e9dcc6" font-family="serif" font-size="54">Fixture Cinema</text></svg>'});
      }
      return route.abort();
    });
    await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')();('+function(){
      const f=window.__stremioFixture,host=window.aiostreamsApp,send=host.send.bind(host);
      f.boardFixture=true;f.sequence=210;
      const addon=(sourceId,name,resources)=>({sourceId,enabled:true,manifest:{id:'fixture.'+sourceId,name,version:'1.0.0',resources,configurable:false,configurationRequired:false,p2p:false,adult:false,catalogs:[]}});
      f.profiles[0].sources=[addon(103,'Movie metadata',['meta']),addon(102,'Movie streams',['stream'])];
      f.profiles[0].history=[{progress:{mediaType:'movie',itemId:'tt90001',videoId:'tt90001',title:'Fixture cinema film',episodeTitle:null,positionMs:18000,durationMs:120000,completed:false},updatedAt:Date.now()}];
      localStorage.setItem('tsugi.landscape.local-only','true');
      host.send=message=>{
        if(message.type==='stremio-request'&&message.action?.action?.kind==='tmdb-title'){
          const {mediaType,itemId}=message.action.action;
          if(mediaType==='movie'&&['tt90001','tmdb:movie:90001'].includes(itemId)){
            queueMicrotask(()=>f.emitPlayer({type:'stremio-result',request:message.request,error:null,data:{profileId:1,item:{
              id:'tmdb:movie:90001',tmdbId:90001,mediaType:'movie',name:'Fixture cinema film',imdbId:'tt90001',
              logo:'https://image.tmdb.org/t/p/w500/watch-opening-logo.png',tmdbRating:8.1,
              certifications:[{region:'US',rating:'PG-13'},{region:'GB',rating:'12A',descriptors:['Moderate violence','Mild language']},{region:'bad',rating:'invalid'}],
            }}}));return;
          }
        }
        if(message.type==='stremio-consume-grant'&&f.mediaGrant?.id===message.grantId){
          const grant=f.mediaGrant;f.mediaGrant=null;
          f.mediaCalls.push({type:message.type,grantId:grant.id});
          queueMicrotask(()=>{
            f.emitPlayer({type:'stremio-result',request:message.request,data:{grantId:grant.id,accepted:true,subtitles:false},error:null});
            f.emitPlayer({type:'player-event',name:'start'});
          });
          f.finishOpening=ok=>{
            if(!ok){f.emitPlayer({type:'player-ended',reason:'error',error:'loading-failed'});return;}
            f.emitPlayer({type:'player-state',paused:false,positionMs:0,durationMs:120000,volume:1,maxVolume:1,speed:1});
            f.emitPlayer({type:'player-event',name:'loaded'});
          };
          return;
        }
        send(message);
      };
    }.toString()+')();'});
    await page.goto(origin);
    await page.getByRole('button',{name:'Movies & TV',exact:true}).first().click();
    const watch=page.locator('[data-page="direct-watch"]');
    await watch.locator('[data-ui="watch-profile-picker"]').getByRole('button',{name:'Default 2 addons',exact:true}).click();
    const hub=watch.locator('[data-ui="watch-hub-picker"]');
    await hub.locator('[data-watch-destination="standalone"]').click();
    await hub.getByRole('button',{name:'Continue',exact:true}).click();
    await watch.locator('[data-ui="watch-continue-shelf"] [data-ui="wide-card"]').filter({hasText:'Fixture cinema film'}).first().locator('button').first().click();
    const detail=watch.locator('[data-ui="watch-item-details"]'), groups=page.locator('[data-ui="watch-stream-groups"]');
    if(!await groups.isVisible())await detail.locator('[data-ui="watch-play-title"]').click();
    const transport=groups.getByRole('combobox',{name:'Transport filter'});
    const filter=async()=>{if(!await transport.isVisible())await groups.getByRole('button',{name:/More filters/}).click();};
    await filter();
    await transport.selectOption('direct');
    const lookupCount=()=>page.evaluate(()=>window.__stremioFixture.calls.filter(call=>call.action?.kind==='begin-stream-options').length);
    const before=await lookupCount();
    const player=watch.locator('[data-ui="direct-watch-player"]');
    const loader=player.locator('.tsugi-watch-startup');
    const rating=player.getByRole('status',{name:'Content advisory',exact:true});
    const play=async()=>groups.locator('[data-ui="version"]').filter({hasText:'HD fixture'}).first().getByRole('button',{name:/^(Play|Resume)$/}).click();
    await play();
    await loader.locator('img.tsugi-watch-startup-logo.opacity-100').waitFor();
    assert.equal(await groups.isVisible(),false,'the original selector is hidden during playback');
    assert.equal(await rating.count(),0,'no age badge before the first frame');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-title-loader-desktop.png'),animations:'disabled'});
    await page.evaluate(()=>window.__stremioFixture.finishOpening(false));
    await player.getByRole('alert').waitFor();
    await loader.waitFor({state:'hidden'});
    await player.getByRole('button',{name:'Back',exact:true}).click();
    await groups.waitFor();
    await filter();
    assert.equal(await transport.inputValue(),'direct');
    await page.waitForFunction(count=>window.__stremioFixture.calls.filter(call=>call.action?.kind==='begin-stream-options').length===count+1,before);
    assert.equal(await transport.inputValue(),'direct','the fresh native review does not reset filters');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-retained-transport-filter.png'),animations:'disabled'});
    await page.setViewportSize({width:440,height:820});
    await play();
    await loader.locator('img.tsugi-watch-startup-logo.opacity-100').waitFor();
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-title-loader-compact.png'),animations:'disabled'});
    await page.evaluate(()=>window.__stremioFixture.finishOpening(true));
    assert.equal(await rating.count(),0,'loading media is not the first frame');
    await page.clock.install();
    await page.evaluate(()=>window.__stremioFixture.emitPlayer({type:'player-event',name:'restart'}));
    await rating.waitFor();
    await rating.getByText('12A',{exact:true}).waitFor();
    assert.equal(await rating.getByText('GB',{exact:true}).count(),0,'no visible country suffix');
    const violence=rating.getByRole('listitem').filter({hasText:'Violence & Gore'});
    await violence.getByText('Moderate',{exact:true}).waitFor();
    await rating.getByRole('listitem').filter({hasText:'Profanity'}).getByText('Mild',{exact:true}).waitFor();
    assert.equal(await rating.locator('li svg').count(),2);
    await loader.waitFor({state:'hidden'});
    const captureAdvisory=async (width,height,name)=>{
      await page.setViewportSize({width,height});
      const box=await rating.evaluate(node=>{
        const rect=node.getBoundingClientRect();
        const style=getComputedStyle(node);
        return {x:rect.x,y:node.offsetTop,width:rect.width,radius:style.borderRadius,background:style.backgroundColor,padding:style.padding};
      });
      assert.deepEqual(box,{x:24,y:80,width:280,radius:'4px',background:'rgba(0, 0, 0, 0.7)',padding:'10px 12px'});
      assert.ok(box.x+box.width<=width-24);
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,name),animations:'disabled'});
    };
    await page.clock.runFor(250);
    await captureAdvisory(440,820,'watch-harbor-advisory-compact.png');
    await captureAdvisory(2560,1440,'watch-harbor-advisory-desktop.png');
    if(screenshotDir)await rating.screenshot({path:join(screenshotDir,'watch-harbor-advisory-detail.png'),animations:'disabled'});
    await rating.getByRole('button',{name:'Dismiss'}).focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await rating.getByRole('button',{name:'Dismiss'}).evaluate(el=>el.matches(':focus-visible')),true);
    await page.clock.runFor(8500);
    assert.ok(await rating.isVisible(),'does not dismiss while a keyboard user is on its controls');
    await rating.getByRole('button',{name:'Dismiss'}).press('Enter');
    await page.clock.runFor(180);
    await rating.waitFor({state:'hidden'});
    console.log('PASS: filtered failure recovery, title loader and region-certified first-frame advisory');
  } catch(error) {
    console.error(error,await page.evaluate(()=>({
      player:document.querySelector('[data-ui="direct-watch-player"]')?.innerText,
      loader:document.querySelector('.tsugi-watch-startup')?.innerHTML,
      stream:document.querySelector('.tsugi-watch-stream-page')?.hidden,
      calls:window.__stremioFixture?.mediaCalls.slice(-10),
    })).catch(()=>undefined));
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-opening-failure.png')}).catch(()=>undefined);
    throw error;
  } finally {await page.close();}
}

export async function verifyWatchAutoplayNextBrowser({browser,origin,installDesktopFixture}){
  for(const maxQuality of ['720p','any']){
    const page=await browser.newPage({viewport:{width:1440,height:900},locale:'en-GB',reducedMotion:'reduce'});
    page.setDefaultTimeout(13_000);
    try{
      await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
      await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')();('+function(cap){
        const f=window.__stremioFixture;
        f.boardFixture=true;f.directNextFixture='exact';f.sequence=210;
        const addon=(sourceId,name,resources)=>({sourceId,enabled:true,manifest:{id:'fixture.'+sourceId,name,version:'1.0.0',resources,configurable:false,configurationRequired:false,p2p:false,adult:false,catalogs:[]}});
        f.profiles[0].sources=[addon(103,'Episode metadata',['meta']),addon(102,'Preferred stream addon',['stream'])];
        f.profiles[0].history=[{progress:{mediaType:'series',itemId:'tt90002',videoId:'tt90002:1:1',title:'Fixture anime series',episodeTitle:'Episode one',positionMs:18000,durationMs:120000,completed:false},updatedAt:Date.now()}];
        localStorage.setItem('tsugi-watch-autoplay-max-quality',JSON.stringify(cap));
        localStorage.setItem('tsugi.landscape.local-only','true');
      }.toString()+')('+JSON.stringify(maxQuality)+');'});
      await page.goto(origin);
      await page.getByRole('button',{name:'Movies & TV',exact:true}).first().click();
      const watch=page.locator('[data-page="direct-watch"]');
      await watch.locator('[data-ui="watch-profile-picker"]').getByRole('button',{name:'Default 2 addons',exact:true}).click();
      const hub=watch.locator('[data-ui="watch-hub-picker"]');
      await hub.locator('[data-watch-destination="standalone"]').click();
      await hub.getByRole('button',{name:'Continue',exact:true}).click();
      await watch.locator('[data-ui="watch-continue-shelf"] [data-ui="wide-card"]').filter({hasText:'Fixture anime series'}).first().locator('button').first().click();
      const groups=page.locator('[data-ui="watch-stream-groups"]');
      const episode=watch.locator('[data-ui="watch-item-details"] [data-video-id="tt90002:1:1"]');
      await episode.waitFor();
      if(!await groups.isVisible())await episode.click();
      const version=groups.locator('[data-ui="version"]').filter({hasText:'Matching fixture'});
      await version.getByRole('button',{name:'Prefer format',exact:true}).click();
      await version.getByRole('button',{name:/^(Play|Resume)$/}).click();
      await watch.locator('[data-ui="player-controls"]:not([data-loading])').waitFor();
      const consumeCount=()=>page.evaluate(()=>window.__stremioFixture.mediaCalls.filter(m=>m.type==='stremio-consume-grant').length);
      assert.equal(await consumeCount(),1,'manual play stays available above the autoplay cap');
      await page.evaluate(()=>{
        const f=window.__stremioFixture;
        f.emitPlayer({type:'player-state',positionMs:119000,durationMs:120000});
        f.emitPlayer({type:'player-ended',reason:'eof',error:null});
      });
      if(maxQuality==='any'){
        await page.waitForFunction(()=>window.__stremioFixture.mediaCalls.filter(m=>m.type==='stremio-consume-grant').length===2);
        await watch.locator('[data-ui="direct-watch-player"]').getByText('Episode two',{exact:true}).waitFor();
      }else{
        const versions=page.locator('[data-ui="watch-player-versions"]');
        await versions.waitFor({timeout:7000}).catch(async error=>{
          console.error('autoplay state:',await page.evaluate(()=>({
            player:document.querySelector('[data-ui="direct-watch-player"]')?.innerText,
            body:document.body.innerText.slice(-1200),
            cap:localStorage.getItem('tsugi-watch-autoplay-max-quality'),
            calls:window.__stremioFixture.calls.filter(call=>call.action?.kind==='begin-stream-options').slice(-2),
          }))); throw error;
        });
        assert.equal(await consumeCount(),1,'the preferred 1080p stream cannot bypass a 720p cap');
        await versions.getByText('Alternate fixture',{exact:true}).waitFor();
      }
    }finally{await page.close();}
  }
  console.log('PASS: next-episode autoplay keeps its default path and respects an explicit limit.');
}
