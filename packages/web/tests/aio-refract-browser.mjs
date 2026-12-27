// Actual AIO account and playback routes; original local fixture; no real media or Refract credentials.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifyAioRefractBrowser({ browser, origin, installDesktopFixture, screenshotDir, autoNext = false, anime = null }) {
  const page = await browser.newPage({ viewport: { width: 2048, height: 1124 }, locale: 'en-GB', reducedMotion: 'reduce' });
  page.setDefaultTimeout(22000);
  const base = origin + '/__aio_refract';
  const userId = 'c0ffee00112233445566778899001122';
  const bindingId = 'a0aa0000-0000-4000-8000-000000000001';
  const appearanceKey='tsugi-watch-appearance-v1:kai:'+createHash('sha256').update(JSON.stringify([base,userId])).digest('hex');
  const baseline = process.env.TSUGI_AIO_REFRACT_BASELINE==='1';
  const packed = (kind, provider, media, id, season=65535, episode=65535) => `a1${kind}${provider}0${media}${id.toString(16).padStart(12,'0')}${season.toString(16).padStart(4,'0')}${episode.toString(16).padStart(4,'0')}000000`;
  const sharedEpisode = 'b2'+'1'.repeat(30);
  const episode = {Id: sharedEpisode, Type:'Episode', Name:'Original mapped episode', MediaType:'Video', SeriesId:autoNext?'b2'+'2'.repeat(30):packed(2,2,2,42), SeriesName:'Original series', ParentIndexNumber:3, IndexNumber:9, RunTimeTicks:1200000000, aiostreams:{sharedId:packed(4,1,2,1234567,1,2)}, ImageTags:{}, UserData:{Played:false,PlaybackPositionTicks:0}};
  if (anime === 'entry') Object.assign(episode, {
    Id:packed(4,6,3,42,65535,4), SeriesId:packed(2,6,3,42), aiostreams:undefined,
  });
  if (anime === 'hashed') Object.assign(episode, {
    SeriesId:packed(2,5,3,42), aiostreams:undefined, ProviderIds:{Tvdb:'882',Imdb:'tt9876543'},
  });
  const expectedItemId=anime==='entry'?'anilist:42':anime==='hashed'?'tvdb-episode:882':'tt1234567';
  const expectedVideoId=anime==='entry'?'anilist:42:4':anime==='hashed'?'tvdb-episode:882':'tt1234567:1:2';
  const parent={Id:episode.SeriesId,Type:'Series',Name:episode.SeriesName,ProviderIds:{Imdb:'tt1234567'},ImageTags:{}};
  const season={Id:'fixture-season',Type:'Season',Name:'Season 3',SeriesId:episode.SeriesId,IndexNumber:3,UserData:{}};
  episode.SeasonId=season.Id;
  const nextEpisode={...episode,Id:anime==='hashed'?packed(4,5,3,42,3,10):packed(4,2,2,42,3,10),Name:'Following episode',IndexNumber:10,aiostreams:undefined,ProviderIds:undefined};
  const user = {Id:userId,Name:'Fixture viewer',Configuration:{},Policy:{EnableUserPreferenceAccess:true}};
  const list = Items => ({Items,TotalRecordCount:Items.length,StartIndex:0});
  const errors = [], requests=[];
  let supportsHistory=true;
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${installStremioFixture.toString()})(false);`});
    await page.addInitScript(({base,userId,bindingId,baseline,appearanceKey,autoNext})=>{
      if(window.top!==window)return;
      const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value));
      put('aiostreams-web-servers',[{base,name:'AIO Refract fixture',logo:null,lastUsed:1}]);
      put('aiostreams-web-server',base);
      put(appearanceKey,{player:40,series:false});
      put('jellyfin_credentials',{Servers:[{Id:'refract-fixture',ManualAddress:base,AccessToken:'fixture-only',UserId:userId,DateLastAccessed:1,LastConnectionMode:2}]});
      put(`aiostreams-web-picked-user:${base}`,userId);
      put('tsugi-onboarding-complete-v1',true);put('tsugi-startup-area-v1','video');put('tsugi-streaming-destination-v1','server');put('aiostreams-web-interface-desktop-navigation','sidebar');
      const host=window.aiostreamsApp, f=window.__stremioFixture, send=host.send.bind(host);
      host.miniPlayer=true;
      f.refractProof={link:null,status:[],records:[],loads:[],failStatus:false,failProfile:false,profileRetries:0,failRecord:true,receipts:[],outcomes:{},itemReceipts:[],diagnostics:[]};
      f.profiles[0].refract={connected:baseline,username:baseline?'Original fixture':null,enabled:baseline,threshold:baseline?70:null,pending:0,sent:0,skipped:0,retryAt:0,lastError:null};
      host.send=message=>{
        const p=f.refractProof;
        const action=message.action?.action;
        if(message.type==='log'&&message.message?.startsWith('Refract:'))p.diagnostics.push(message.message);
        if(message.type==='stremio-request'&&message.action?.kind==='profile-list'&&p.failProfile){
          p.failProfile=false;p.profileRetries++;
          queueMicrotask(()=>f.emitPlayer({type:'stremio-result',request:message.request,data:null,error:'busy'}));return;
        }
        if(message.type==='player-load' && !message.external){
          p.loads.push({startMs:message.startMs});
          queueMicrotask(()=>{
            f.emitPlayer({type:'player-event',name:'start'});
            f.emitPlayer({type:'player-state',positionMs:autoNext&&p.loads.length>1?0:90000,durationMs:120000,paused:false,volume:1,maxVolume:1,speed:1});
            f.emitPlayer({type:'player-event',name:'loaded'});
            f.emitPlayer({type:'player-event',name:'restart'});
          });return;
        }
        if(message.type!=='stremio-request'||!action?.kind.startsWith('refract-server-'))return send(message);
        const reply=(data,error=null)=>queueMicrotask(()=>f.emitPlayer({type:'stremio-result',request:message.request,data,error}));
        const profile=f.profiles.find(row=>row.profileId===message.action.profileId);
        if(!profile||f.active!==profile.profileId)return reply(null,'profile-changed');
        if(action.kind==='refract-server-link')p.link=action.enabled?{scope:action.scope,bindingId}:null;
        if(action.kind==='refract-server-status'){
          p.status.push({profileId:profile.profileId,scope:action.scope});
          if(p.failStatus){p.failStatus=false;return reply(null,'busy');}
        }
        if(action.kind==='refract-server-item-receipt'){
          if(p.link?.scope!==action.scope||p.link?.bindingId!==action.bindingId)return reply(null,'refract-conflict');
          p.itemReceipts.push(structuredClone(action));
          const row=p.records.findLast(record=>record.progress.mediaType===action.mediaType&&record.progress.itemId===action.itemId&&record.progress.videoId===action.videoId);
          return reply({profileId:profile.profileId,...(p.outcomes[row?.viewingId]??{state:'unknown',reason:null})});
        }
        if(action.kind==='refract-server-receipt'){
          if(p.link?.scope!==action.scope||p.link?.bindingId!==action.bindingId)return reply(null,'refract-conflict');
          return reply({profileId:profile.profileId,...(p.outcomes[action.viewingId]??{state:'unknown',reason:null})});
        }
        if(action.kind==='refract-server-record'){
          p.records.push(structuredClone(action));
          if(p.link?.scope!==action.scope||p.link?.bindingId!==action.bindingId)return reply(null,'refract-conflict');
          // Simulate a lost first acknowledgement AFTER the native receipt.
          if(!p.receipts.includes(action.viewingId)){
            p.receipts.push(action.viewingId);
            p.outcomes[action.viewingId]={state:'queued',reason:null};
          }
          if(p.failRecord){p.failRecord=false;return reply(null,'network');}
          return reply({profileId:profile.profileId,recorded:true});
        }
        return reply({...profile.refract,bindingId:p.link?.scope===action.scope?p.link.bindingId:null,profileId:profile.profileId});
      };
    },{base,userId,bindingId,baseline,appearanceKey,autoNext});
    await page.routeWebSocket(u=>u.pathname.startsWith('/__aio_refract/'),()=>{});
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(!url.href.startsWith(base+'/'))return url.origin===origin?route.continue():route.abort();
      const path=url.pathname.slice('/__aio_refract'.length);
      requests.push({path,search:url.search});
      let json;
      if(path==='/Users/Me')json=user;
      else if(path==='/System/Info/Public')json={Id:'refract-fixture',ServerName:'AIO Refract fixture',aiostreams:{features:supportsHistory?{history:1}:{}}};
      else if(path==='/UserViews')json=list([{Id:'fixture-view',Name:'Original series',CollectionType:'tvshows'}]);
      else if(path===`/Shows/${episode.SeriesId}/Episodes`)json=list([episode,nextEpisode]);
      else if(path==='/Items/'+episode.SeriesId)json=parent;
      else if(path==='/Items'&&url.searchParams.get('Ids')===episode.SeriesId)json=list([parent]);
      else if(path===`/Shows/${episode.SeriesId}/Seasons`)json=list([season]);
      else if(path==='/Items'&&url.searchParams.get('Ids')===nextEpisode.Id)json=list([nextEpisode]);
      else if(path==='/Items/'+nextEpisode.Id)json=nextEpisode;
      else if(path==='/Items'&&url.searchParams.get('Ids')===episode.Id)json=list([episode]);
      else if(path==='/Items/'+episode.Id)json=episode;
      else if(path==='/Items/'+episode.Id+'/PlaybackInfo'||path==='/Items/'+nextEpisode.Id+'/PlaybackInfo')json={MediaSources:[{Id:'fixture-native',Path:base+'/fixture.mp4',Protocol:'Http',SupportsDirectPlay:true,MediaStreams:[],RunTimeTicks:1200000000}],PlaySessionId:'fixture-session'};
      else if(path.startsWith('/Sessions/')||path==='/Users/Configuration')return route.fulfill({status:204});
      else if(path.startsWith('/DisplayPreferences'))json={CustomPrefs:{}};
      else if(path==='/Sessions')json=[];
      else json=list([]);
      return route.fulfill({json,headers:{'cache-control':'no-store'}});
    });
    await page.goto(origin+'/#/');
    const account=page.locator('[data-ui="tsugi-desktop-rail"][data-area="video"] button[data-name="account"]:visible');
    await account.click();
    const card=page.locator('[data-ui="settings-panel"][data-name="account"]:visible [data-name="refract-server"]');
    if(!baseline){
      await card.getByRole('button',{name:'Connect Refract',exact:true}).click();
      const settings=card.locator('[data-ui="watch-refract"]');
      const key=settings.getByLabel('Refract API key',{exact:true});
      await key.fill('rfk_fixture-rejected');
      await settings.getByRole('button',{name:'Verify and connect',exact:true}).click();
      await settings.getByRole('alert').getByText(/Refract rejected this key/).waitFor();
      assert.equal(await key.inputValue(),'','failed personal credentials are cleared');
      await key.fill('rfk_fixture-only');
      await settings.getByRole('button',{name:'Verify and connect',exact:true}).click();
      await settings.getByText('Fixture member',{exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>window.__stremioFixture.refractProof.link),null,'connecting alone does not link the AIO account');
      await settings.getByRole('switch',{name:'Track completed movies and episodes'}).click();
      await page.waitForFunction(()=>window.__stremioFixture.profiles[0].refract.enabled);
      if(!autoNext){
        await settings.getByRole('combobox',{name:'Log a watch at'}).click();
        await page.getByRole('option',{name:'70%',exact:true}).click();
        await page.waitForFunction(()=>window.__stremioFixture.profiles[0].refract.threshold===70);
      }
      if(screenshotDir){await mkdir(screenshotDir,{recursive:true});await settings.getByRole('switch').scrollIntoViewIfNeeded();await page.screenshot({path:join(screenshotDir,'aio-refract-management-2048.png'),animations:'disabled'});}
      await page.setViewportSize({width:440,height:800});
      await card.getByRole('button',{name:'Manage Refract'}).click();
      await settings.getByRole('switch').scrollIntoViewIfNeeded();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'compact management has no horizontal overflow');
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'aio-refract-management-440.png'),animations:'disabled'});
      await page.setViewportSize({width:2048,height:1124});
      await card.getByRole('button',{name:'Manage Refract'}).waitFor();
    }
    await card.getByRole('button',{name:'Link this server account'}).click();
    await card.getByRole('button',{name:'Unlink server account'}).waitFor();
    const expectedScope=createHash('sha256').update(JSON.stringify(['tsugi-refract-server-v1',base,userId])).digest('hex');
    assert.deepEqual(await page.evaluate(()=>window.__stremioFixture.refractProof.link),{scope:expectedScope,bindingId});
    if(screenshotDir){await mkdir(screenshotDir,{recursive:true});await page.screenshot({path:join(screenshotDir,'aio-refract-linked-2048.png'),animations:'disabled'});}
    await page.setViewportSize({width:440,height:800});
    await card.getByRole('button',{name:'Unlink server account'}).waitFor();
    await card.scrollIntoViewIfNeeded();
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'aio-refract-linked-440.png'),animations:'disabled'});
    await page.setViewportSize({width:2048,height:1124});
    await page.evaluate(id=>{window.__stremioFixture.refractProof.failStatus=true;window.__stremioFixture.refractProof.failProfile=true;location.hash=`#/play/${id}?source=fixture-native`;},episode.Id);
    await page.waitForFunction(()=>window.__stremioFixture.refractProof.loads.length>=1);
    if(baseline){
      await page.waitForTimeout(1000);
      const before=await page.evaluate(()=>window.__stremioFixture.refractProof);
      assert.deepEqual(before.records,[],'old renderer drops the alternate-provider episode despite a linked account and started playback');
      if(screenshotDir)await writeFile(join(screenshotDir,'aio-refract-baseline-native-fixture.json'),JSON.stringify(before,null,2));
      console.log('REPRODUCED: linked AIO account and real player load, but old renderer sent zero record requests for exact shared episode ID.');
      return;
    }
    if(autoNext){
      await page.waitForTimeout(1000);
      assert.equal(await page.evaluate(()=>window.__stremioFixture.refractProof.records.length),0,'completion-only does not log partial position before auto countdown');
      await page.waitForFunction(()=>window.__stremioFixture.refractProof.loads.length===2);
      assert.equal(await page.evaluate(()=>location.hash.includes('/play/')),true);
    }
    await page.waitForFunction(()=>{const proof=window.__stremioFixture.refractProof;return proof.records.length===2&&proof.diagnostics.includes('Refract: local receipt confirmed; remote delivery not assumed');});
    if(!autoNext&&await page.evaluate(()=>document.documentElement.dataset.edition==='kai')){
      await page.mouse.move(400,200);
      const title=page.locator('[data-ui="player-title"]').first();await title.waitFor();
      assert.equal(await title.locator('[data-name="name"]').innerText(),episode.Name);
      assert.match(await title.locator('[data-name="detail"]').innerText(),/Original series/);
      assert.equal(await title.evaluate(el=>getComputedStyle(el).fontSize),'40px');
      console.log('PASS Kai appearance player title size and episode-first order');
    }
    if(!autoNext){
      await page.mouse.move(401,201);
      const status=page.locator('[data-ui="refract-viewing-status"]');
      await status.getByText('Refract: Queued',{exact:true}).waitFor();
      const outcome=async(state,reason)=>page.evaluate(({state,reason})=>{
        const f=window.__stremioFixture,p=f.refractProof;
        p.outcomes[p.receipts[0]]={state,reason};
        f.emitPlayer({type:'refract-status-changed',profileId:f.active,data:f.profiles[0].refract,error:null});
      },{state,reason});
      await outcome('queued','refract-network');
      await status.getByText('Refract: Queued · retry pending',{exact:true}).waitFor();
      await outcome('needs-attention','refract-auth');
      await status.getByText('Refract: Needs attention · check key',{exact:true}).waitFor();
      await outcome('sent',null);
      await status.getByText('Refract: Sent',{exact:true}).waitFor();
    }
    const evidence = await page.evaluate(()=>window.__stremioFixture.refractProof);
    assert.equal(evidence.records.length,2);
    assert.equal(evidence.profileRetries,1,'transient initial profile-list error is retried once before account binding');
    assert.ok(evidence.diagnostics.includes('Refract: local receipt confirmed; remote delivery not assumed'),'diagnostic distinguishes queued from delivered');
    assert.deepEqual(evidence.records[0],evidence.records[1],'retry uses identical scope, binding and viewing id');
    assert.equal(evidence.receipts.length,1);
    assert.equal(evidence.records[0].progress.itemId,expectedItemId);
    assert.equal(evidence.records[0].progress.videoId,expectedVideoId);
    assert.equal(evidence.records[0].scope,expectedScope);
    assert.equal(evidence.records[0].bindingId,bindingId);
    assert.equal(evidence.records[0].progress.positionMs,autoNext?120000:90000);
    assert.equal(evidence.records[0].progress.completed,autoNext);
    assert.ok(evidence.status.length>=3,'link settings status and playback transient status retry');
    assert.ok(evidence.loads.length>=1,'real AIO player requested local fixture playback');
    assert.deepEqual(errors,[]);
    if(screenshotDir)await writeFile(join(screenshotDir,autoNext?'aio-refract-auto-next-fixture.json':'aio-refract-native-fixture.json'),JSON.stringify(evidence,null,2));
    console.log(`PASS: AIO explicit account link, ${anime?'anime '+anime:'hashed alternate-provider'} episode, single native receipt across transient status and record retries. Synthetic player/bridge only; no provider credentials or real media.`);
    if(autoNext){
      if(!anime) assert.ok(requests.some(r=>r.path==='/Items/'+episode.SeriesId||(r.path==='/Items'&&r.search.includes(episode.SeriesId))),'exact opaque parent DTO was fetched');
      console.log('PASS completion-only Refract records the original episode when countdown opens the next episode, not partial progress.');return;}
    if(!anime&&await page.evaluate(()=>document.documentElement.dataset.edition==='kai')){
      // Closing playback cannot lose the recorded delivery status. An explicit
      // request on the exact episode (not the whole series) reveals it without
      // sending another watch or performing a provider request.
      await page.mouse.move(400,200);
      await page.locator('[data-ui="player-controls"]').getByRole('button',{name:'Back',exact:true}).click();
      await page.locator('[data-page="player"]:visible').waitFor({state:'detached'});
      await page.evaluate(id=>location.hash='/item/'+id,episode.SeriesId);
      const episodeCard=page.locator('[data-page="item"]:not([inert])').locator('[data-ui="episode-card"],[data-ui="episode-list-item"]').filter({hasText:episode.Name});
      await episodeCard.first().click({button:'right'});
      const receiptMenu=page.getByRole('menuitem',{name:'Refract delivery status',exact:true});
      await receiptMenu.click();
      await page.getByText('Refract: Sent. The latest local viewing receipt confirms delivery.',{exact:true}).waitFor();
      const afterReceipt=await page.evaluate(()=>window.__stremioFixture.refractProof);
      assert.equal(afterReceipt.records.length,2,'reading an episode receipt never records another viewing');
      assert.equal(afterReceipt.itemReceipts.length,1);
      assert.deepEqual(afterReceipt.itemReceipts[0],{kind:'refract-server-item-receipt',scope:expectedScope,bindingId,mediaType:'series',itemId:expectedItemId,videoId:expectedVideoId});
      supportsHistory=false;
      await page.goto(origin+'/#/');await page.reload();
      await account.click();
      await card.getByText(/This connected server does not advertise playback-history support/).waitFor();
      assert.equal(await card.getByRole('button',{name:'Connect Refract',exact:true}).count(),0);
      assert.equal(await card.getByRole('button',{name:'Link this server account',exact:true}).count(),0);
      assert.equal(await page.evaluate(()=>window.__stremioFixture.refractProof.status.length),0,'unsupported server never starts native linking');
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'kai-aio-refract-unsupported.png'),animations:'disabled'});
      console.log('PASS Kai Refract remains discoverable with explicit unsupported-server explanation');
    }

  } catch(error){
    console.error('AIO Refract fixture diagnostic',JSON.stringify({requests:requests.slice(-25),errors,proof:await page.evaluate(()=>window.__stremioFixture?.refractProof),page:await page.locator('body').innerText().then(x=>x.slice(0,1000))}));
    throw error;
  } finally {await page.close();}
}
