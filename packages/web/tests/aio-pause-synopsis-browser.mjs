// Actual AIO settings and player routes. Synthetic server DTO/native bridge, no media downloads.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifyAioPauseSynopsisBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  const measures=[];
  for(const [width,height] of [[2560,1440],[440,840]]) {
    const page=await browser.newPage({viewport:{width,height},locale:'en-GB',reducedMotion:width===440?'reduce':'no-preference'});
    page.setDefaultTimeout(22000);
    const base=origin+'/__aio_pause';
    const userId='c0ffee00112233445566778899001122';
    const movie={Id:'a11101000000123456ffffffff000000',Type:'Movie',Name:'The quiet horizon',Overview:'After a storm changes the shoreline, a young cartographer returns to a remote coastal town to find the people she left behind. Her journey reveals why an old map matters to the community and how small acts of courage can change the course of a life.',MediaType:'Video',RunTimeTicks:1200000000,ImageTags:{},UserData:{Played:false,PlaybackPositionTicks:0}};
    const episode={...movie,Id:'a1410200000012345600010002000000',Type:'Episode',Name:'A lantern in the rain',SeriesId:'a12102000000123456ffffffff000000',SeriesName:'The distant shore',ParentIndexNumber:1,IndexNumber:2,Overview:'When a forgotten lantern appears at the harbour, two friends set out to uncover its history. This is the synopsis for the selected episode, not the series.'};
    const missing={...movie,Id:'a11101000000123457ffffffff000000',Name:'No published synopsis',Overview:undefined};
    const item=width===440?episode:movie;
    const items=[movie,episode,missing];
    const user={Id:userId,Name:'Fixture viewer',Configuration:{},Policy:{EnableUserPreferenceAccess:true}};
    const list=Items=>({Items,TotalRecordCount:Items.length,StartIndex:0});
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    try {
      await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${installStremioFixture.toString()})(false);`});
      await page.addInitScript(({base,userId})=>{
        if(window.top!==window)return;
        const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value));
        put('aiostreams-web-servers',[{base,name:'AIO cinema fixture',logo:null,lastUsed:1}]);put('aiostreams-web-server',base);
        put('jellyfin_credentials',{Servers:[{Id:'pause-fixture',ManualAddress:base,AccessToken:'fixture-only',UserId:userId,DateLastAccessed:1,LastConnectionMode:2}]});
        put(`aiostreams-web-picked-user:${base}`,userId);put('tsugi-onboarding-complete-v1',true);put('tsugi-startup-area-v1','video');put('tsugi-streaming-destination-v1','server');put('aiostreams-web-interface-desktop-navigation','sidebar');
        const host=window.aiostreamsApp,f=window.__stremioFixture,send=host.send.bind(host);host.miniPlayer=true;
        f.pauseProof={loads:0};
        host.send=message=>{
          if(message.type==='player-load'&&!message.external){
            f.pauseProof.loads++;
            queueMicrotask(()=>{
              f.emitPlayer({type:'player-event',name:'start'});
              f.emitPlayer({type:'player-state',positionMs:18000,durationMs:120000,paused:false,volume:1,maxVolume:1,speed:1});
              f.emitPlayer({type:'player-event',name:'loaded'});f.emitPlayer({type:'player-event',name:'restart'});
            });return;
          }
          return send(message);
        };
      },{base,userId});
      await page.routeWebSocket(u=>u.pathname.startsWith('/__aio_pause/'),()=>{});
      await page.route('**/*',async route=>{
        const url=new URL(route.request().url());if(!url.href.startsWith(base+'/'))return url.origin===origin?route.continue():route.abort();
        const path=url.pathname.slice('/__aio_pause'.length);let json;
        const one=items.find(i=>path==='/Items/'+i.Id||url.searchParams.get('Ids')===i.Id);
        if(path==='/Users/Me')json=user;
        else if(path==='/System/Info/Public')json={Id:'pause-fixture',ServerName:'AIO cinema fixture',aiostreams:{features:{history:1}}};
        else if(path==='/UserViews')json=list([{Id:'fixture-view',Name:'Cinema',CollectionType:'movies'}]);
        else if(one)json=path==='/Items'?list([one]):one;
        else if(items.some(i=>path==='/Items/'+i.Id+'/PlaybackInfo'))json={MediaSources:[{Id:'fixture-native',Path:base+'/fixture.mp4',Protocol:'Http',SupportsDirectPlay:true,MediaStreams:[],RunTimeTicks:1200000000}],PlaySessionId:'fixture-session'};
        else if(path==='/Items/'+episode.SeriesId||url.searchParams.get('Ids')===episode.SeriesId){const series={Id:episode.SeriesId,Type:'Series',Name:episode.SeriesName,Overview:'The series overview must never replace the episode overview.',ImageTags:{}};json=path==='/Items'?list([series]):series;}
        else if(path.startsWith('/Sessions/')||path==='/Users/Configuration')return route.fulfill({status:204});
        else if(path.startsWith('/DisplayPreferences'))json={CustomPrefs:{}};
        else if(path==='/Sessions')json=[];
        else json=list([]);
        return route.fulfill({json,headers:{'cache-control':'no-store'}});
      });
      const player=page.locator('[data-page="player"]:visible');
      const controls=player.locator('[data-ui="player-controls"]');
      const setting=page.locator('[data-ui="settings-panel"][data-name="player"]:visible').getByRole('switch',{name:'Show synopsis while paused',exact:true});
      const openSettings=async()=>{await page.evaluate(()=>location.hash='#/settings?tab=player');await setting.waitFor();};
      const startPause=async selected=>{
        const before=await page.evaluate(()=>window.__stremioFixture.pauseProof.loads);
        await page.evaluate(id=>location.hash=`#/play/${id}?source=fixture-native`,selected.Id);
        await page.waitForFunction(count=>window.__stremioFixture.pauseProof.loads>count,before);
        await controls.waitFor();await page.mouse.move(width/2,height/2);
        await controls.getByRole('button',{name:'Pause',exact:true}).filter({visible:true}).first().click();
        await controls.and(page.locator('[data-paused="true"]')).waitFor();
      };
      const resumeLeave=async()=>{
        await page.mouse.move(width/2,height-10);
        await controls.getByRole('button',{name:'Play',exact:true}).filter({visible:true}).first().click();
        await controls.and(page.locator(':not([data-paused])')).waitFor();
        await controls.getByRole('button',{name:'Back',exact:true}).click();await player.waitFor({state:'detached'});
      };
      await page.goto(origin+'/#/');
      if(width===440){
        await page.locator('[data-ui="mobile-nav"]:visible').getByRole('button',{name:'Account',exact:true}).click();
        await page.locator('[data-ui="account-menu"]').getByRole('menuitem',{name:'Settings',exact:true}).click();
      }else await page.locator('[data-ui="tsugi-desktop-rail"] button[data-name="settings"]:visible').click();
      await page.locator('[data-ui="settings-tab"][data-name="player"]:visible').click();
      await setting.waitFor();
      assert.equal(await setting.getAttribute('aria-checked'),'false','new device defaults to off');
      await startPause(item);await page.waitForTimeout(5400);
      assert.equal(await player.locator('[data-ui="pause-screen"][data-visible="true"]').count(),0,'default off leaves picture visible');
      assert.equal(await controls.getAttribute('data-visible'),'true','controls remain available on ordinary pause');
      if(screenshotDir){await mkdir(screenshotDir,{recursive:true});await page.screenshot({path:join(screenshotDir,`aio-pause-default-${width}.png`),animations:'disabled'});}
      await resumeLeave();await openSettings();await setting.click();
      assert.equal(await setting.getAttribute('aria-checked'),'true');
      assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('aiostreams-web-controls-pause-synopsis'))),true);
      await setting.scrollIntoViewIfNeeded();
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,`aio-pause-setting-${width}.png`),animations:'disabled'});
      await page.reload();await setting.waitFor();assert.equal(await setting.getAttribute('aria-checked'),'true','setting persists through reload');
      await startPause(item);
      const overlay=player.locator('[data-ui="pause-screen"][data-visible="true"]');await overlay.waitFor();
      assert.equal(await overlay.locator('[data-ui="pause-overview"]').innerText(),item.Overview,'actual selected-item synopsis');
      if(item.Type==='Episode'){
        assert.equal(await overlay.locator('[data-ui="pause-title"]').innerText(),item.SeriesName);
        assert.equal(await overlay.locator('[data-ui="pause-episode-title"]').innerText(),item.Name);
      }else assert.equal(await overlay.locator('[data-ui="pause-title"]').innerText(),item.Name);
      const layout=await overlay.evaluate(node=>{
        const box=s=>node.querySelector(s).getBoundingClientRect();const r=node.getBoundingClientRect(),title=box('[data-ui="pause-title"]'),desc=box('[data-ui="pause-overview"]');
        return {width:r.width,height:r.height,titleLeft:title.left,titleRight:title.right,descLeft:desc.left,descRight:desc.right,descBottom:desc.bottom,background:getComputedStyle(node).backgroundColor,overflow:document.documentElement.scrollWidth>innerWidth};
      });
      assert.equal(layout.background,'rgb(0, 0, 0)');assert.equal(layout.width,width);assert.equal(layout.height,height);
      assert.ok(layout.titleLeft>=20&&layout.descLeft>=20&&layout.titleRight<=width-12&&layout.descRight<=width-12&&layout.descBottom<=height-12&&!layout.overflow,JSON.stringify(layout));
      measures.push({width,height,layout});
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,`aio-pause-synopsis-${width}.png`),animations:'disabled'});
      await page.mouse.move(width/2,height-10);await overlay.waitFor({state:'detached'});
      assert.equal(await controls.getAttribute('data-visible'),'true','pointer restores paused controls');
      await overlay.waitFor(); // rest again, then exercise the real keyboard shortcut with overlay up
      await page.keyboard.press('Space');
      await controls.and(page.locator(':not([data-paused])')).waitFor();
      await player.locator('[data-ui="pause-screen"]').waitFor({state:'detached'});
      await page.mouse.move(width/2,height/2);
      await controls.getByRole('button',{name:'Back',exact:true}).click();await player.waitFor({state:'detached'});
      if(width===2560){await startPause(missing);await page.waitForTimeout(5400);
        if(process.env.TSUGI_PAUSE_SYNOPSIS_BASELINE==='1'){
          assert.equal(await player.locator('[data-ui="pause-screen"][data-visible="true"]').count(),1,'old renderer covers video without actual synopsis');console.log('REPRODUCED: old opt-in covers paused video even with no synopsis.');
        }else{
          assert.equal(await player.locator('[data-ui="pause-screen"][data-visible="true"]').count(),0,'missing synopsis preserves paused picture');assert.equal(await controls.getAttribute('data-visible'),'true');
        }
        await resumeLeave();
      }
      assert.deepEqual(errors,[]);console.log(`PASS AIO optional pause synopsis ${width}px: default off, actual settings, persistence, real selected item, black overlay, input recovery.`);
    } catch(error){console.error('AIO pause fixture diagnostic',await page.locator('body').innerText().then(x=>x.slice(0,1800)));throw error;}
    finally{await page.close();}
  }
  if(screenshotDir)await writeFile(join(screenshotDir,'aio-pause-synopsis-layout.json'),JSON.stringify(measures,null,2));
}
