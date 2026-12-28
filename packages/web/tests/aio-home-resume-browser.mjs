import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';
import { installPad } from './watch-controller-browser.mjs';

export async function verifyAioHomeResumeBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  if(process.env.TSUGI_EDITION!=='kai')return;
  const measures=[];
  for(const [width,height] of [[2560,1440],[440,840]]) {
    const page=await browser.newPage({viewport:{width,height},locale:'en-GB',reducedMotion:'reduce'});
    page.setDefaultTimeout(25000);
    const base=origin+'/__aio_home_resume', userId='c0ffee00112233445566778899001122', alternate='a1112233445566778899001122334455';
    const episode={Id:'a1410200000012345600010002000000',Type:'Episode',Name:'The paused episode',SeriesId:'a12102000000123456ffffffff000000',SeasonId:'a131020000001234560001ffff000000',SeriesName:'Exact AIO series',ParentIndexNumber:1,IndexNumber:2,MediaType:'Video',RunTimeTicks:1200000000,ImageTags:{Primary:'episode-art'},BackdropImageTags:['hero-art'],UserData:{Played:false,PlaybackPositionTicks:0}};
    const next={...episode,Id:'a1410200000012345600010003000000',Name:'Next in same series',IndexNumber:3};
    const unrelated={...episode,Id:'a1410200000012345700010001000000',SeriesId:'a12102000000123457ffffffff000000',SeasonId:'a131020000001234570001ffff000000',SeriesName:'Another AIO series',Name:'Upcoming first episode',IndexNumber:1};
    const alternateMovie={Id:'a11101000000123458ffffffff000000',Type:'Movie',Name:'Alternate profile film',RunTimeTicks:1000000000,MediaType:'Video',ImageTags:{Primary:'art'},UserData:{Played:false,PlaybackPositionTicks:270000000,LastPlayedDate:'2026-12-25T18:00:00Z'}};
    const series={Id:episode.SeriesId,Type:'Series',Name:episode.SeriesName,Overview:'A synthetic series profile for the exact saved episode.',ImageTags:{Primary:'series-art'},UserData:{Played:false}};
    const season={Id:episode.SeasonId,Type:'Season',Name:'Season 1',SeriesId:series.Id,IndexNumber:1,UserData:{Played:false}};
    let mediaSources=[{Id:'fixture-native',Name:'AIO fixture stream',Type:'Default',Path:base+'/fixture.mp4',Protocol:'Http',SupportsDirectPlay:true,MediaStreams:[],RunTimeTicks:1200000000}];
    const list=Items=>({Items,TotalRecordCount:Items.length,StartIndex:0});
    const requests=[],errors=[];
    let drops=[];
    let userChecks=0, testConnectionFailure=false, resumeHistoryFailure=false, exactSourceFailure=false, searchFailure=false;
    let prefs={saved:'1'};
    let positionTicks=0,stops=0,paused=0,loaded=false;
    const viewed=()=>({...episode,UserData:{Played:false,PlaybackPositionTicks:positionTicks,LastPlayedDate:positionTicks?new Date().toISOString():undefined}});
    page.on('pageerror',error=>errors.push(error.message));
    try {
      await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')(false);('+installPad.toString()+')();'});
      await page.addInitScript(({base,userId})=>{
        if(window.top!==window)return;
        const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value));
        put('aiostreams-web-servers',[{base,name:'AIO Home resume fixture',logo:null,lastUsed:1}]);put('aiostreams-web-server',base);
        put('jellyfin_credentials',{Servers:[{Id:'resume-fixture',ManualAddress:base,AccessToken:'fixture-primary-only',UserId:userId,DateLastAccessed:1,LastConnectionMode:2}]});
        put('aiostreams-web-picked-user:'+base,userId);put('tsugi-onboarding-complete-v1',true);put('tsugi-startup-area-v1','video');
        put('tsugi-streaming-destination-v1','server');put('aiostreams-web-interface-desktop-navigation','sidebar');
        put('tsugi-watch-first-version-mode','on');
        const sourceId='eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
        put('aiostreams-desktop-music-remember-v1',true);put('aiostreams-desktop-music-sources-v1',[{id:sourceId,kind:'youtube-music',url:'https://music.youtube.com/'}]);
        put('tsugi-recent-music-v1',Array.from({length:5},(_,i)=>({sourceId,playedAt:Date.now()+1000-i,track:{id:'music'+i,title:'Fixture recent music '+i,artist:'Fixture artist'}})));
        const host=window.aiostreamsApp,f=window.__stremioFixture,send=host.send.bind(host);
        host.miniPlayer=true;f.resumeLoads=[];
        host.send=message=>{
          if(message.type==='player-load'&&!message.external){
            f.resumeLoads.push(message);
            queueMicrotask(()=>{
              f.emitPlayer({type:'player-event',name:'start'});
              f.emitPlayer({type:'player-state',positionMs:42000,durationMs:120000,paused:false,volume:1,maxVolume:1,speed:1});
              f.emitPlayer({type:'player-event',name:'loaded'});f.emitPlayer({type:'player-event',name:'restart'});
            });return;
          }
          return send(message);
        };
      },{base,userId});
      await page.routeWebSocket(u=>u.pathname.startsWith('/__aio_home_resume/'),()=>{});
      await page.route('**/*',async route=>{
        const url=new URL(route.request().url());if(!url.href.startsWith(base+'/'))return url.origin===origin?route.continue():route.abort();
        const path=url.pathname.slice('/__aio_home_resume'.length);
        const account=route.request().headers().authorization?.includes('fixture-alternate-only')?alternate:userId;
        if(path==='/UserItems/Resume'||path==='/Shows/NextUp'){
          requests.push({path,account,query:userId===url.searchParams.get('userId')?userId:alternate});
          assert.equal(url.searchParams.get('userId'),account,'query belongs to authenticated profile');
          if(resumeHistoryFailure)return route.fulfill({status:503,json:{Message:'private-provider-fixture'}});
        }
        let json;
        if(path==='/Users/Me'){
          userChecks++;
          if(testConnectionFailure)return route.fulfill({status:401,body:'Fixture login required'});
          json={Id:account,Name:'Fixture viewer',Configuration:{},Policy:{EnableUserPreferenceAccess:true}};
        }
        else if(path==='/System/Info/Public')json={Id:'resume-fixture',ServerName:'AIO Home resume fixture',aiostreams:{features:{versions:1,history:1,dropped:1}}};
        else if(path==='/UserViews')json=list([{Id:'fixture-view',Name:'Cinema',CollectionType:'tvshows'}]);
        else if(path==='/UserItems/Resume')json=list(account===alternate?[alternateMovie]:positionTicks?[viewed()]:[]);
        else if(path==='/Shows/NextUp')json=list(account===alternate?[]:[next,unrelated]);
        else if(path==='/UserItems/'+unrelated.SeriesId+'/Rating'){drops.push({account,likes:url.searchParams.get('Likes'),user:url.searchParams.get('userId')});return route.fulfill({status:204});}
        else if(path==='/Shows/Upcoming')json=list(account===alternate?[]:[{...unrelated,PremiereDate:'2027-01-15T00:00:00Z'}]);
        else if(path.includes('/Images/'))return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="563"><defs><linearGradient id="a"><stop stop-color="#183a65"/><stop offset="1" stop-color="#825b38"/></linearGradient></defs><rect width="1000" height="563" fill="url(#a)"/><circle cx="690" cy="170" r="115" fill="#b9a286" opacity=".4"/></svg>'});
        else if(path.endsWith('/PlaybackInfo')){
          if(exactSourceFailure&&route.request().postDataJSON()?.MediaSourceId==='fixture-native')return route.fulfill({status:408,json:{Message:'private-provider-fixture'}});
          loaded=true;json={MediaSources:mediaSources,PlaySessionId:'fixture-session'};
        }
        else if(path==='/Items'&&['Fixture query','AB'].includes(url.searchParams.get('SearchTerm'))){
          if(url.searchParams.get('SearchTerm')==='AB')requests.push({path:'/controller-search',account});
          if(searchFailure)return route.fulfill({status:503,json:{Message:'private-provider-fixture'}});
          json=list(url.searchParams.get('IncludeItemTypes')==='Person'?[]:[alternateMovie]);
        }
        else if(path==='/Sessions/Playing/Progress'){
          const body=route.request().postDataJSON();
          if(body?.EventName==='Pause'&&body?.ItemId===episode.Id&&body.PositionTicks>0){paused++;assert.equal(body.PositionTicks,420000000);}
          return route.fulfill({status:204});
        }else if(path==='/Sessions/Playing/Stopped'){
          const body=route.request().postDataJSON();
          if(body?.ItemId===episode.Id&&body.PositionTicks>0){
            stops++;await new Promise(r=>setTimeout(r,700));positionTicks=body.PositionTicks;
          }
          return route.fulfill({status:204});
        }else if(path.startsWith('/Sessions/')||path==='/Users/Configuration')return route.fulfill({status:204});
        else if(path.startsWith('/DisplayPreferences')){
          if(route.request().method()==='POST'){
            prefs=route.request().postDataJSON().CustomPrefs??{};
            return route.fulfill({status:204});
          }
          json={CustomPrefs:account===alternate?{}:prefs};
        }
        else if(path.endsWith('/Seasons'))json=list([season]);
        else if(path.endsWith('/Episodes'))json=list([viewed(),next]);
        else if(path==='/Sessions')json=[];
        else {
          const item=[viewed(),next,unrelated,alternateMovie,series,season].find(i=>path==='/Items/'+i.Id||url.searchParams.get('Ids')===i.Id);
          json=item?(path==='/Items'?list([item]):item):list([]);
        }
        return route.fulfill({json,headers:{'cache-control':'no-store'}});
      });
      const home=page.locator('[data-page="desktop-landing"]:visible');
      const queue=home.locator('.queue-list');
      const featured=home.locator('[data-ui="home-continue-watching"]');
      const player=page.locator('[data-page="player"]:visible');
      const controls=player.locator('[data-ui="player-controls"]');
      const dialog=page.getByRole('dialog',{name:'Up next',exact:true});
      const picker=page.locator('[data-ui="dialog"][data-name="versions"]:visible');
      const openHome=async()=>{
        const brand=page.locator('[data-ui="tsugi-desktop-rail"] .tsugi-rail-brand:visible');
        if(await brand.count())await brand.first().click();
        else {
          const account=page.locator('[data-ui="mobile-nav"]:visible').getByRole('button',{name:'Account',exact:true});
          await account.focus(); // real keyboard focus reveals the scroll-away navigation
          await page.locator('[data-ui="mobile-nav"]:not([data-away])').waitFor();
          await account.click();
          await page.locator('[data-ui="account-menu"]').getByRole('menuitem',{name:'All media',exact:true}).click();
        }
        await home.waitFor();
      };
      await page.goto(origin+'/#/');
      await page.bringToFront();
      const pad=index=>page.evaluate(index=>window.__testPads.press(index),index);
      const aioHome=page.locator('[data-page="home"]:visible');
      const upcomingRow=aioHome.locator('[data-row="upcoming"]');
      const nextRow=aioHome.locator('[data-row="next-up"]');
      await upcomingRow.waitFor();await nextRow.waitFor();
      await upcomingRow.getByText('Upcoming first episode',{exact:false}).first().waitFor();
      if(width>=600){
        await nextRow.getByText('Another AIO series',{exact:true}).first().click({button:'right'});
        const menu=page.locator('[data-ui="item-menu"]:visible');
        await menu.getByRole('menuitem',{name:'Drop show',exact:true}).click();
        for(let i=0;i<30&&!drops.length;i++)await page.waitForTimeout(100);
        assert.deepEqual(drops,[{account:userId,likes:'false',user:userId}],'Drop uses exact series and current account');
        // Record a real synthetic-Gamepad API direction instead of a keyboard event.
        await page.evaluate(()=>location.hash='/settings?tab=shortcuts');
        const shortcuts=page.locator('[data-ui="settings-panel"][data-name="shortcuts"]:visible');
        const upRow=shortcuts.locator('[data-ui="settings-card-item"]').filter({has:page.getByRole('button',{name:'Add a key for Up',exact:true})});
        await upRow.getByRole('button',{name:'Remove ↑',exact:true}).click();
        await shortcuts.getByRole('button',{name:'Add a key for Home',exact:true}).click();
        await shortcuts.getByRole('button',{name:'Press a key',exact:true}).waitFor();
        await pad(12);
        await shortcuts.getByRole('button',{name:'Press a key',exact:true}).waitFor({state:'hidden',timeout:3000});
        assert.ok(await page.evaluate(()=>JSON.parse(localStorage.getItem('aiostreams-web-controls-shortcuts'))['home'].includes('ArrowUp')),'D-pad Up records its actual shared key');
        await shortcuts.getByRole('button',{name:'Reset all',exact:true}).click();
        console.log('PASS AIO gamepad direction captured by shortcut recorder and reset');
        const remap=shortcuts.getByRole('button',{name:'Add a key for Open controller search in Movies & TV',exact:true});
        await remap.click();await shortcuts.getByRole('button',{name:'Press a key',exact:true}).waitFor();await pad(6);
        await shortcuts.getByRole('button',{name:'Remove Pad LT',exact:true}).waitFor();
        await shortcuts.getByRole('button',{name:'Remove Pad Menu',exact:true}).click();
        await page.evaluate(()=>location.hash='/');await aioHome.waitFor();

        const openSettings=page.locator('[data-ui="tsugi-desktop-rail"][data-area="video"]').getByRole('button',{name:'App settings',exact:true});
        const appSettings=page.getByRole('dialog',{name:'App settings',exact:true});
        const guide=page.getByRole('dialog',{name:'Controller settings',exact:true});
        const guideTrigger=appSettings.getByRole('button',{name:'Controller settings',exact:true});
        const binding=input=>guide.locator(`[data-controller-binding="${input}"] dd`);
        await openSettings.focus();await pad(0);await appSettings.waitFor();
        await guideTrigger.focus();await pad(0);await guide.waitFor();
        const diagram=guide.locator('.tsugi-controller-figure img');
        await diagram.evaluate(img=>img.decode());
        assert.equal(await diagram.evaluate(img=>img.naturalWidth),760);
        assert.equal(await diagram.evaluate(img=>img.naturalHeight),543);
        await binding('GamepadA').getByText(/Select/).waitFor();
        assert.match(await binding('GamepadA').innerText(),/Hold: Options/);
        assert.match(await binding('GamepadMenu').innerText(),/Not assigned/);
        assert.match(await binding('GamepadLT').innerText(),/Open controller search in Movies & TV/);
        await guide.locator('[data-controller-callout="GamepadMenu"]').getByText('Not assigned',{exact:true}).waitFor();
        await guide.locator('[data-controller-shoulder="GamepadLT"]').getByText('Open controller search in Movies & TV',{exact:true}).waitFor();
        assert.ok(await guide.locator('[data-controller-shoulder="GamepadLT"] kbd').evaluate(el=>getComputedStyle(el).whiteSpace==='nowrap'&&el.getBoundingClientRect().height<=34),'trigger capsule never wraps its letters');
        await pad(6);assert.equal(await page.locator('dialog[data-aio-search][open]').count(),0,'search binding cannot navigate behind unrelated controller settings dialog');
        assert.equal(await guide.evaluate(el=>el.open),true);
        if(screenshotDir)await page.screenshot({path:join(screenshotDir,'aio-controller-remapped-wide.png'),animations:'disabled'});
        await page.setViewportSize({width:440,height:840});
        await page.waitForFunction(()=>getComputedStyle(document.querySelector('[data-controller-callout="GamepadMenu"]')).display==='none');
        assert.ok(await guide.locator('[data-ui="controller-settings"]').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'mapping list fits compact width');
        assert.match(await binding('GamepadLT').innerText(),/Open controller search in Movies & TV/);
        if(screenshotDir)await page.screenshot({path:join(screenshotDir,'aio-controller-remapped-compact.png'),animations:'disabled'});
        await page.setViewportSize({width,height});
        await pad(1);await appSettings.waitFor();
        await page.waitForFunction(el=>document.activeElement===el,await guideTrigger.elementHandle());
        await pad(1);await appSettings.waitFor({state:'hidden'});
        await pad(9);assert.equal(await page.locator('dialog[data-aio-search][open]').count(),0,'old Menu binding no longer opens Spotlight');
        await pad(6);await page.locator('dialog[data-aio-search][open] [data-ui="watch-controller-keyboard"]').waitFor();
        await pad(1);await page.locator('[data-ui="watch-controller-keyboard"]').waitFor({state:'hidden'});
        await pad(1);await page.locator('dialog[data-aio-search][open]').waitFor({state:'hidden'});
        await page.evaluate(()=>location.hash='/settings?tab=shortcuts');
        await shortcuts.getByRole('button',{name:'Reset all',exact:true}).click();
        await page.evaluate(()=>location.hash='/');await aioHome.waitFor();
        await openSettings.click();await appSettings.waitFor();
        await guideTrigger.click();await guide.waitFor();
        assert.match(await binding('GamepadMenu').innerText(),/Open controller search in Movies & TV/);
        assert.match(await binding('GamepadLT').innerText(),/Not assigned/);
        if(screenshotDir)await page.screenshot({path:join(screenshotDir,'aio-controller-default-wide.png'),animations:'disabled'});
        await guide.getByRole('button',{name:'Back to app settings',exact:true}).click();await appSettings.waitFor();
        console.log('PASS AIO live shortcut mapping, precise visual callout, compact legend, actual remapped button and reset');
        const checkBefore=userChecks;
        await appSettings.getByRole('button',{name:'Source Health',exact:true}).click();
        const health=appSettings.locator('[data-ui="aio-connection-check"]');
        await health.getByText('Not checked in this panel.',{exact:true}).waitFor();
        assert.equal(userChecks,checkBefore,'opening source health never tests the provider');
        await health.getByRole('button',{name:'Test connection',exact:true}).click();
        await health.getByText('Connected. Your profile was verified.',{exact:true}).waitFor();
        assert.equal(userChecks,checkBefore+1,'explicit test checks exactly one active account');
        testConnectionFailure=true;
        await health.getByRole('button',{name:'Test connection',exact:true}).click();
        await health.getByText('Sign in again or unlock the correct profile.',{exact:true}).waitFor();
        testConnectionFailure=false;
        if(screenshotDir)await page.screenshot({path:join(screenshotDir,'aio-app-settings-source-health-'+width+'.png'),animations:'disabled'});
        await appSettings.getByRole('button',{name:'Close',exact:true}).click();
        await appSettings.waitFor({state:'hidden'});
      }
      // Actual AIO Spotlight accepts both gamepad and a physical keyboard,
      // and the on-screen draft must not fetch before Done.
      const controllerDialog=page.locator('dialog[data-aio-search][open]');
      const keyboard=controllerDialog.locator('[data-ui="watch-controller-keyboard"]');
      const keyboardField=controllerDialog.locator('[data-ui="search-input"]');
      const key=value=>keyboard.locator(`[data-controller-key="${value}"]`);
      const searchRequestsBefore=requests.filter(r=>r.path==='/controller-search').length;
      await page.evaluate(()=>{window.__focusBeforeUnknown=document.activeElement;});
      await page.evaluate(()=>window.__testPads.nonstandard());
      assert.equal(await controllerDialog.count(),0,'non-standard gamepad does not open Search');
      assert.equal(await page.evaluate(()=>document.activeElement===window.__focusBeforeUnknown),true,'non-standard idle axes do not move focus');
      await pad(9);await keyboard.waitFor();
      await pad(9);await keyboard.waitFor({state:'hidden'});
      await pad(9);await keyboard.waitFor();
      await page.waitForFunction(el=>document.activeElement===el,await key('A').elementHandle());
      await pad(15);assert.equal(await key('B').evaluate(el=>document.activeElement===el),true);
      await page.evaluate(()=>window.__testPads.stick(-0.9,0));
      assert.equal(await key('A').evaluate(el=>document.activeElement===el),true);
      await page.evaluate(()=>window.__testPads.disconnectWhileHeld(0));
      await page.evaluate(()=>window.__testPads.blurWhileHeld(0));
      assert.equal(await keyboardField.inputValue(),'','held A disconnect and blur do not submit');
      await pad(0);await pad(15);await pad(0);
      assert.equal(await keyboardField.inputValue(),'AB');
      await page.waitForTimeout(500);
      assert.equal(requests.filter(r=>r.path==='/controller-search').length,searchRequestsBefore,'unsubmitted draft performs no search');
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'aio-controller-keyboard-'+width+'.png'),animations:'disabled'});
      await pad(1);await keyboard.waitFor({state:'hidden'});
      assert.equal(await keyboardField.inputValue(),'','B drops only the draft');
      await pad(1);await controllerDialog.waitFor({state:'hidden'});
      const railSearch=page.locator('[data-rail-primary="search"]:visible,[data-ui="mobile-nav-item"][data-name="search"]:visible').first();
      await railSearch.focus();await pad(0);await keyboard.waitFor();
      await keyboardField.focus();await page.keyboard.type('AB'); // keyboard input remains available in controller mode.
      await keyboard.getByRole('button',{name:'Done',exact:true}).focus();await pad(0);
      await keyboard.waitFor({state:'hidden'});
      await controllerDialog.getByText('Alternate profile film',{exact:true}).first().waitFor();
      assert.equal(await keyboardField.inputValue(),'AB');
      await pad(13);
      const first=controllerDialog.locator('[data-aio-result]').first();
      assert.equal(await first.evaluate(el=>document.activeElement===el),true,'D-pad enters actual AIO results');
      await page.keyboard.press('Escape');
      await controllerDialog.waitFor({state:'hidden'});
      assert.equal(await page.evaluate(()=>document.documentElement.hasAttribute('data-gamepad-input')),false,'real keyboard relinquishes gamepad focus modality');
      console.log('PASS AIO Spotlight: controller draft, B, disconnect/blur, confirm, results and keyboard coexistence',width);
      // An unavailable search is not an empty success. The exact search term
      // remains intact and only failed query kinds are retried.
      searchFailure=true;
      await page.evaluate(()=>location.hash='/search?q=Fixture%20query');
      const searchDialog=page.locator('dialog[data-aio-search][open]');
      assert.equal(await searchDialog.locator('[data-ui="watch-controller-keyboard"]').count(),0,'existing pointer/keyboard search behavior stays unchanged');
      const searchRecovery=searchDialog.locator('[data-ui="aio-recovery"]');
      await searchRecovery.getByText('Some search results could not load',{exact:true}).waitFor();
      assert.equal(await searchDialog.getByText(/Nothing found/).count(),0);
      assert.equal(await searchDialog.getByText('private-provider-fixture').count(),0,'provider bodies are never exposed');
      searchFailure=false;
      await searchRecovery.getByRole('button',{name:'Try again',exact:true}).click();
      await searchDialog.getByText('Alternate profile film',{exact:true}).first().waitFor();
      await searchRecovery.waitFor({state:'detached'});
      assert.equal(await searchDialog.locator('[data-ui="search-input"]').inputValue(),'Fixture query');
      await searchDialog.getByRole('button',{name:'Close search',exact:true}).click();
      await searchDialog.waitFor({state:'hidden'});
      const settingsHome=page.locator('[data-ui="settings-panel"][data-name="browsing"]:visible [data-name="home"]');
      const upcomingToggle=settingsHome.getByRole('switch',{name:'Show Upcoming row',exact:true});
      const nextToggle=settingsHome.getByRole('switch',{name:'Show separate Next up row',exact:true});
      const mergeToggle=settingsHome.getByRole('switch',{name:'Merge continue watching and next up',exact:true});
      const openRowSettings=async()=>{
        await page.evaluate(()=>location.hash='/settings?tab=browsing');
        await upcomingToggle.waitFor();await nextToggle.waitFor();
      };
      const waitPrefs=async predicate=>{
        for(let i=0;i<60&&!predicate(prefs);i++)await new Promise(r=>setTimeout(r,100));
        assert.ok(predicate(prefs),'profile preferences reached the server');
      };
      await openRowSettings();
      assert.equal(await upcomingToggle.getAttribute('aria-checked'),'true');
      assert.equal(await nextToggle.getAttribute('aria-checked'),'true');
      await upcomingToggle.scrollIntoViewIfNeeded();
      const bounds=await upcomingToggle.evaluate(el=>{
        const r=el.getBoundingClientRect(),f=el.closest('.UI-BasicField__field').getBoundingClientRect();
        return {left:r.left,right:r.right,fieldLeft:f.left,fieldRight:f.right,fieldHeight:f.height,width:innerWidth};
      });
      assert.ok(bounds.left>=bounds.fieldLeft-1&&bounds.right<=bounds.fieldRight+1&&bounds.right<=width&&bounds.fieldHeight>=44);
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'aio-home-row-settings-'+width+'.png'),animations:'disabled'});
      await upcomingToggle.focus();await upcomingToggle.press('Space');
      await nextToggle.click();
      await waitPrefs(p=>p.tsugiShowUpcomingRow==='0'&&p.tsugiShowNextUpRow==='0');
      await page.evaluate(()=>location.hash='/');await aioHome.waitFor();
      await upcomingRow.waitFor({state:'detached'});await nextRow.waitFor({state:'detached'});
      await page.reload();await aioHome.waitFor();
      await upcomingRow.waitFor({state:'detached'});await nextRow.waitFor({state:'detached'});
      await openRowSettings();
      assert.equal(await upcomingToggle.getAttribute('aria-checked'),'false');
      assert.equal(await nextToggle.getAttribute('aria-checked'),'false');
      await mergeToggle.click();await waitPrefs(p=>p.mergeNextUp==='1');
      await page.evaluate(()=>location.hash='/');
      await aioHome.locator('[data-row="resume"]').waitFor();
      assert.equal(await nextRow.count(),0,'merge works even if the separate row is hidden');
      await openRowSettings();await mergeToggle.click();
      await upcomingToggle.click();await nextToggle.click();
      await waitPrefs(p=>p.mergeNextUp===undefined&&p.tsugiShowUpcomingRow===undefined&&p.tsugiShowNextUpRow===undefined);
      await page.evaluate(()=>location.hash='/');await upcomingRow.waitFor();await nextRow.waitFor();
      await page.evaluate(id=>location.hash='#/play/'+id+'?source=fixture-native',episode.Id);
      await controls.waitFor();await page.mouse.move(width/2,height/2);
      const seekCount=await page.evaluate(()=>window.__stremioFixture.mediaCalls.length);
      await pad(5);await page.waitForFunction(begin=>window.__stremioFixture.mediaCalls.slice(begin).some(call=>call.type==='player-seek'&&call.positionMs===52000),seekCount);
      await pad(4);await page.waitForFunction(begin=>window.__stremioFixture.mediaCalls.slice(begin).some(call=>call.type==='player-seek'&&call.positionMs===42000),seekCount);
      await pad(2); // X toggles pause through the actual AIO player dispatcher.

      await controls.and(page.locator('[data-paused="true"]')).waitFor();
      await page.waitForTimeout(300);
      assert.ok(paused>0&&loaded,'actual native pause reached AIO, no test-seeded partial state');
      // Stop's server write deliberately lags navigation; shared key invalidation
      // must still refresh the independent desktop Home.
      await pad(1);
      await player.waitFor({state:'detached'});
      await page.locator('[data-page="home"]:visible').waitFor();
      await openHome();
      const entry=queue.getByRole('button',{name:/Exact AIO series/}).filter({hasText:'S01E02'});
      await entry.waitFor();
      assert.equal(positionTicks,420000000);assert.ok(stops>0);
      assert.equal(await queue.locator('.queue-item').count(),3,'Home retains three-slot layout');
      assert.equal(await queue.locator('.queue-item').first().getByText('Exact AIO series',{exact:true}).count(),1,'a partially viewed episode outranks inactive songs');
      const priority=home.getByRole('combobox',{name:'Prioritize on Home',exact:true});
      await priority.selectOption('music');
      await queue.locator('.queue-item').first().getByText('Fixture recent music 0',{exact:true}).waitFor();
      await priority.selectOption('vault');
      await page.waitForFunction(()=>{const vault=document.querySelector('#home-vault-title'),desk=document.querySelector('[data-ui="home-continue-watching"]');return vault&&desk&&vault.getBoundingClientRect().top<desk.getBoundingClientRect().top;});
      await priority.selectOption('automatic');
      await queue.locator('.queue-item').first().getByText('Exact AIO series',{exact:true}).waitFor();
      assert.match(await entry.innerText(),/S01E02 · The paused episode/);
      assert.equal(await queue.getByText('Next in same series',{exact:false}).count(),0);
      await entry.click();
      await featured.getByRole('heading',{name:'Exact AIO series',exact:true}).waitFor();
      assert.equal(await featured.locator('progress').evaluate(el=>el.value),35,'server-reported 42/120s exactly');
      assert.match(await featured.innerText(),/2 min left/);
      const geometry=await featured.evaluate(el=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,feature:el.getBoundingClientRect().toJSON()}));
      assert.ok(geometry.scrollWidth<=width+1&&geometry.feature.left>=0&&geometry.feature.right<=width+1);
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'aio-home-resume-'+width+'.png'),animations:'disabled'});
      const detailsTrigger=featured.getByRole('button',{name:'Details',exact:true});
      await detailsTrigger.focus();await pad(0);
      const homeDetails=home.locator('dialog.home-detail[open]');await homeDetails.waitFor();
      const paint=await homeDetails.evaluate(node=>{const style=getComputedStyle(node);const c=document.createElement('canvas');c.width=c.height=1;const ctx=c.getContext('2d');ctx.fillStyle=style.backgroundColor;ctx.fillRect(0,0,1,1);return {alpha:ctx.getImageData(0,0,1,1).data[3]/255,filter:style.backdropFilter};});
      assert.ok(Math.abs(paint.alpha-.62)<.025&&paint.filter==='blur(24px) saturate(1.35)','Home details share the overlay frost: '+JSON.stringify(paint));
      await pad(1);await homeDetails.waitFor({state:'hidden'});
      assert.equal(await detailsTrigger.evaluate(el=>document.activeElement===el),true,'B closes Home details and restores its opener');
      resumeHistoryFailure=true;
      await home.getByRole('button',{name:'Open Up next',exact:true}).click();await dialog.waitFor();
      await dialog.getByText('AIOStreams watch history could not be loaded. Refresh to try again.',{exact:true}).waitFor();
      await dialog.getByRole('heading',{name:'Exact AIO series',exact:true}).waitFor();
      assert.equal(await dialog.getByText('private-provider-fixture',{exact:true}).count(),0);
      await dialog.getByRole('button',{name:'Close',exact:true}).click();await dialog.waitFor({state:'hidden'});
      const retry=home.getByRole('button',{name:'Retry',exact:true});await retry.waitFor();
      await entry.waitFor();
      resumeHistoryFailure=false;
      await retry.click();
      await home.getByRole('button',{name:'Open Up next',exact:true}).click();await dialog.waitFor();
      await dialog.getByText('AIOStreams watch history could not be loaded. Refresh to try again.',{exact:true}).waitFor({state:'hidden'});
      const row=dialog.locator('article').filter({has:page.getByRole('heading',{name:'Exact AIO series',exact:true})});
      await row.waitFor();assert.equal(await row.locator('progress').evaluate(el=>el.value),.35);
      assert.equal(await dialog.getByText('Next in same series',{exact:false}).count(),0,'partial episode displaces its duplicate next');
      await dialog.getByRole('region',{name:'Next episodes',exact:true}).getByRole('heading',{name:'Another AIO series',exact:true}).waitFor();
      await dialog.getByRole('region',{name:'Recently played',exact:true}).getByRole('heading',{name:'Fixture recent music 0',exact:true}).waitFor();
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'aio-up-next-'+width+'.png'),animations:'disabled'});
      exactSourceFailure=true;
      await row.getByRole('button',{name:'Continue watching',exact:true}).click();
      const resumeFailure=page.locator('[data-ui="player-error"]');
      await resumeFailure.getByText('The server took too long to respond. Try again.',{exact:true}).waitFor();
      assert.equal(await picker.count(),0,'a transient timeout is not a missing version');
      assert.equal(await page.evaluate(()=>window.__stremioFixture.resumeLoads.length),1,'no playback before the retry');
      assert.equal(await resumeFailure.getByText('private-provider-fixture').count(),0);
      exactSourceFailure=false;
      await resumeFailure.getByRole('button',{name:'Retry this version',exact:true}).click();
      // No picker for an exact, previously started source; the native bridge receives the fresh position.
      await page.waitForFunction(()=>window.__stremioFixture.resumeLoads.length>1);
      const handoff=await page.evaluate(()=>window.__stremioFixture.resumeLoads.at(-1));
      assert.equal(handoff.startMs,42000,'actual native launch receives the saved seek');
      assert.equal(await picker.count(),0,'exact resume skips version picker');
      await controls.waitFor();await page.mouse.move(width/2,height/2);
      const loadsBeforeFallback=await page.evaluate(()=>window.__stremioFixture.resumeLoads.length);
      await controls.getByRole('button',{name:'Back',exact:true}).click();
      await player.waitFor({state:'detached'});
      // When the exact source disappears, even an automatic-play preference must not substitute a different version.
      mediaSources=[{...mediaSources[0],Id:'fixture-replacement',Name:'Different fixture stream'}];
      await openHome();await entry.waitFor();
      await entry.click();await featured.getByRole('button',{name:'Resume episode',exact:true}).click();
      await picker.getByRole('button',{name:'Resume from 0:42',exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>window.__stremioFixture.resumeLoads.length),loadsBeforeFallback,'missing version opens picker, never silently plays replacement');
      await picker.locator('[data-ui="version-play"]').first().click();
      await page.waitForFunction(n=>window.__stremioFixture.resumeLoads.length>n,loadsBeforeFallback);
      await controls.waitFor();await page.mouse.move(width/2,height/2);
      const sleep=controls.getByRole('button',{name:'Sleep timer',exact:true});
      await sleep.click();
      await page.getByRole('menuitem',{name:'Stop after this episode',exact:true}).click();
      await controls.getByRole('button',{name:'Sleep timer · End of episode',exact:true}).waitFor();
      await controls.getByRole('button',{name:'Sleep timer · End of episode',exact:true}).click();
      await page.getByRole('menuitem',{name:'Cancel sleep timer',exact:true}).click();
      await sleep.click();
      await page.getByRole('menuitem',{name:'Stop after this episode',exact:true}).click();
      const loadsBeforeEnd=await page.evaluate(()=>window.__stremioFixture.resumeLoads.length);
      await page.evaluate(()=>window.__stremioFixture.emitPlayer({type:'player-state',positionMs:119000,durationMs:120000,paused:false,volume:1,maxVolume:1,speed:1}));
      await page.waitForTimeout(200);
      await page.evaluate(()=>window.__stremioFixture.emitPlayer({type:'player-ended',reason:'eof',error:null}));
      await player.waitFor({state:'detached'});
      assert.equal(await page.evaluate(()=>window.__stremioFixture.resumeLoads.length),loadsBeforeEnd,'armed episode ends without loading next episode');
      // Open the episode again and verify this session has no inherited timer.
      await page.evaluate(id=>location.hash='#/play/'+id+'?source=fixture-replacement',episode.Id);
      await controls.waitFor();await page.mouse.move(width/2,height/2);
      await controls.getByRole('button',{name:'Sleep timer',exact:true}).click();
      await page.getByRole('menuitem',{name:'Stop after this episode',exact:true}).click();
      const nextBefore=await page.evaluate(()=>window.__stremioFixture.resumeLoads.length);
      await controls.getByRole('button',{name:'Next episode',exact:true}).filter({visible:true}).first().click();
      await page.waitForFunction(n=>window.__stremioFixture.resumeLoads.length>n,nextBefore);
      await player.getByText('S01E03 · Next in same series',{exact:true}).waitFor();
      // A new native playback hides controls until actual pointer input. Wake
      // the new controller before interacting with the now-reset sleep menu.
      await page.mouse.move(width/2+12,height/2+12);
      await controls.getByRole('button',{name:'Sleep timer',exact:true}).waitFor();
      await controls.getByRole('button',{name:'Back',exact:true}).click();await player.waitFor({state:'detached'});
      await page.evaluate(()=>location.hash='#/');
      await page.locator('[data-page="home"]:visible').waitFor();
      await openHome();await entry.waitFor();
      // Actual open Home stays mounted during a credential event. Old profile
      // content must disappear and only the new account's exact item can show.
      await page.evaluate(({base,alternate})=>{
        localStorage.setItem('jellyfin_credentials',JSON.stringify({Servers:[{Id:'resume-fixture',ManualAddress:base,AccessToken:'fixture-alternate-only',UserId:alternate,DateLastAccessed:1,LastConnectionMode:2}]}));
        window.dispatchEvent(new StorageEvent('storage',{key:'jellyfin_credentials'}));
      },{base,alternate});
      await queue.getByRole('button',{name:/Alternate profile film/}).waitFor();
      assert.equal(await entry.count(),0,'prior profile cannot leak into new Home');
      const before=requests.length;
      await page.evaluate(({base,alternate})=>{
        localStorage.setItem('aiostreams-web-left-user:'+base,JSON.stringify(alternate));
        window.dispatchEvent(new StorageEvent('storage',{key:'aiostreams-web-left-user:'+base}));
      },{base,alternate});
      await queue.getByRole('button',{name:/Alternate profile film/}).waitFor({state:'detached'});
      await page.waitForTimeout(450);
      assert.equal(requests.length,before,'locked profile triggers no history reads');
      assert.deepEqual(errors,[]);
      measures.push({width,height,positionTicks,paused,stops,geometry,queries:requests.map(({path,account})=>({path,profile:account===userId?'primary':'alternate'}))});
      console.log('PASS AIO Main Home and Up Next exact paused episode, current profile and locked profile',width);
    }catch(error){console.error('AIO Home fixture diagnostic',await page.locator('body').innerText().then(x=>x.slice(0,2000)));throw error;}
    finally{await page.close();}
  }
  if(screenshotDir){await mkdir(screenshotDir,{recursive:true});await writeFile(join(screenshotDir,'aio-home-resume-measures.json'),JSON.stringify(measures,null,2));}
}
