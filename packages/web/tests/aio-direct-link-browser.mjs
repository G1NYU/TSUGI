import assert from 'node:assert/strict';
import { installStremioFixture } from './stremio-addons-browser.mjs';

// Native bridge and catalogue are isolated: the test never fetches any audio or video.
export async function verifyAioDirectLinkBrowser({browser,origin,installDesktopFixture}) {
  const base=origin+'/__direct_link';
  const userId='c0ffee00112233445566778899001122';
  const marker='sample_PRIVATE_SIGNED_LINK';
  const video=`https://media.example.test/original.mp4?token=${marker}`;
  for(const width of [1440,440]){
    const page=await browser.newPage({viewport:{width,height:900},locale:'en-GB',reducedMotion:'reduce'});
    page.setDefaultTimeout(20000);
    const requests=[],errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    try{
      await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${installStremioFixture.toString()})(false);`});
      await page.addInitScript(({base,userId})=>{
        const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value));
        put('aiostreams-web-servers',[{base,name:'Direct link fixture',logo:null,lastUsed:1}]);put('aiostreams-web-server',base);
        put('jellyfin_credentials',{Servers:[{Id:'VOD fixture',ManualAddress:base,AccessToken:'fixture-token',UserId:userId,DateLastAccessed:1,LastConnectionMode:2}]});
        put('aiostreams-web-picked-user:'+base,userId);put('tsugi-onboarding-complete-v1',true);put('tsugi-startup-area-v1','video');put('tsugi-streaming-destination-v1','server');
        const host=window.aiostreamsApp,f=window.__stremioFixture,send=host.send.bind(host);
        host.miniPlayer=true;host.pip=true;let pip=false;
        const proof=window.__directProof={loads:[],stops:0,picks:[],opens:[],youtube:[],cancel:true};let grant=null;
        host.send=message=>{
          if(message.type==='youtube-resolve'){proof.youtube.push(message.id);queueMicrotask(()=>f.emitPlayer({type:'youtube-resolved',request:message.request,url:'https://media.example.test/fixture-youtube-video.mp4'}));return;}
          if(message.type==='player-load'&&!message.external){
            proof.loads.push(message.url);
            queueMicrotask(()=>{
              f.emitPlayer({type:'player-event',name:'start'});
              f.emitPlayer({type:'player-state',positionMs:15000,durationMs:120000,paused:false,buffering:false,volume:1,maxVolume:1,speed:1});
              f.emitPlayer({type:'player-event',name:'loaded'});f.emitPlayer({type:'player-event',name:'restart'});
            });return;
          }
          if(message.type==='local-video-pick'){
            proof.picks.push(message.hint);grant=proof.cancel?null:message.request;
            queueMicrotask(()=>f.emitPlayer({type:'local-video-picked',request:message.request,name:grant?'original.mp4':null}));return;
          }
          if(message.type==='local-video-open'){
            const accepted=grant!==null&&grant===message.grant;grant=null;proof.opens.push({accepted,grant:message.grant});
            queueMicrotask(()=>{
              f.emitPlayer({type:'local-video-opened',request:message.request,accepted});
              if(accepted){f.emitPlayer({type:'player-event',name:'start'});f.emitPlayer({type:'player-state',positionMs:0,durationMs:120000,paused:false,buffering:false,volume:1,maxVolume:1,speed:1});f.emitPlayer({type:'player-event',name:'loaded'});f.emitPlayer({type:'player-event',name:'restart'});}
            });return;
          }
          if(message.type==='player-stop'){proof.stops++;return;}
          if(message.type==='pip'){pip=message.value??!pip;queueMicrotask(()=>f.emitPlayer({type:'pip',value:pip}));return;}
          return send(message);
        };
      },{base,userId});
      await page.routeWebSocket(u=>u.pathname.startsWith('/__direct_link/'),()=>{});
      await page.route('**/*',async route=>{
        const u=new URL(route.request().url());
        if(!u.href.startsWith(base+'/'))return u.origin===origin?route.continue():route.abort();
        const path=u.pathname.slice('/__direct_link'.length);requests.push({path,url:u.href,body:route.request().postData()});
        const list=Items=>({Items,StartIndex:0,TotalRecordCount:Items.length});
        let json;
        if(path==='/Users/Me')json={Id:userId,Name:'Fixture',Configuration:{},Policy:{EnableUserPreferenceAccess:true}};
        else if(path==='/System/Info/Public')json={Id:'fixture',ServerName:'Fixture',aiostreams:{features:{history:1,versions:1}}};
        else if(path==='/UserViews')json=list([{Id:'m',Name:'Movies',CollectionType:'movies'}]);
        else if(path.startsWith('/DisplayPreferences'))json={CustomPrefs:{}};
        else if(path.startsWith('/Sessions'))json=[];
        else json=list([]);
        return route.fulfill({json,headers:{'cache-control':'no-store'}});
      });
      await page.goto(origin+'/#/search');await page.bringToFront();
      const search=page.locator('dialog[data-aio-search][open]');const input=search.locator('[data-ui="search-input"]');
      await input.waitFor();await input.fill('https://user:PRIVATE_CREDENTIAL@example.test/video');
      await search.getByText('Enter a direct HTTP or HTTPS video address without URL credentials, or a local video file path.',{exact:true}).waitFor();
      await page.waitForTimeout(500);assert.ok(!JSON.stringify(requests).includes('PRIVATE_CREDENTIAL'));
      await input.fill(video);
      const action=search.locator('[data-ui="direct-link-play"]');await action.waitFor();
      await page.waitForTimeout(1200);assert.equal(await page.evaluate(()=>window.__directProof.loads.length),0,'no playback until explicit action');
      assert.ok(!JSON.stringify(requests).includes(marker),'no signed address in any catalogue request');
      assert.ok(!page.url().includes(marker),'no signed address in route');
      await action.click();
      const screen=page.locator('[data-ui="direct-link-player"]');const controls=screen.locator('[data-ui="player-controls"]:not([data-loading])');
      await controls.waitFor();assert.deepEqual(await page.evaluate(()=>window.__directProof.loads),[video]);
      assert.ok(!await page.evaluate(m=>location.href.includes(m)||Object.values(localStorage).some(x=>x.includes(m)),marker),'address is not persisted in URL or local storage');
      await page.evaluate(()=>window.aiostreamsApp.send({type:'pip',value:true}));
      const pip=page.locator('[data-ui="picture-in-picture"]');await pip.waitFor();
      await pip.hover();await pip.getByRole('button',{name:'Exit picture-in-picture',exact:true}).click();await controls.waitFor();
      assert.deepEqual(await page.evaluate(()=>window.__directProof.loads),[video],'PiP returns without reloading');
      await controls.hover();await controls.getByRole('button',{name:'Mini player',exact:true}).click();
      const mini=page.locator('[data-ui="mini-player"]');await mini.waitFor();
      await mini.locator('[data-ui="mini-player-title"]').click();await controls.waitFor();
      assert.deepEqual(await page.evaluate(()=>window.__directProof.loads),[video],'mini player expands without reloading');
      const ephemeral=page.url();const stops=await page.evaluate(()=>window.__directProof.stops);
      await controls.hover();await controls.getByRole('button',{name:'Back',exact:true}).click();await screen.waitFor({state:'hidden'});
      await page.waitForFunction(n=>window.__directProof.stops>n,stops);
      assert.ok(!requests.some(r=>r.path.startsWith('/Sessions/Playing')||r.path.endsWith('/PlaybackInfo')),'no catalogue tracking or source resolution for direct link');
      await page.goto(ephemeral);await page.getByText('This video link is no longer open.',{exact:true}).waitFor();
      await page.reload();await page.getByText('This video link is no longer open.',{exact:true}).waitFor();
      assert.deepEqual(await page.evaluate(()=>window.__directProof.loads),[],'refresh never reopens a private URL');
      await page.getByRole('button',{name:'Back to search',exact:true}).click();await input.waitFor();
      const privatePath='C:\\PRIVATE_LOCAL_PATH\\original.mp4';await input.fill(privatePath);
      await action.getByText('Open local video',{exact:true}).waitFor();await action.click();
      await page.waitForFunction(()=>window.__directProof.picks.length===1);await action.waitFor();
      assert.equal(await page.evaluate(()=>window.__directProof.opens.length),0,'picker cancellation does not open video');
      await page.evaluate(()=>{window.__directProof.cancel=false;});await action.click();await controls.waitFor();
      assert.deepEqual(await page.evaluate(()=>window.__directProof.picks),[privatePath,privatePath]);
      assert.equal(await page.evaluate(()=>window.__directProof.opens.filter(x=>x.accepted).length),1);
      assert.equal(await page.evaluate(()=>window.__directProof.loads.length),0,'local file never reaches generic native player-load');
      assert.ok(!JSON.stringify(requests).includes('PRIVATE_LOCAL_PATH')&&!page.url().includes('PRIVATE_LOCAL_PATH'));
      await controls.hover();await controls.getByRole('button',{name:'Back',exact:true}).click();await screen.waitFor({state:'hidden'});
      await page.goto(origin+'/#/search');await input.waitFor();
      const ytId='Fixture1234', yt='https://www.youtube.com/watch?v='+ytId+'&si=PRIVATE_YOUTUBE_LINK';
      await input.fill(yt);await action.waitFor();await page.waitForTimeout(500);
      assert.equal(await page.evaluate(()=>window.__directProof.youtube.length),0);
      await action.click();await controls.waitFor();
      assert.deepEqual(await page.evaluate(()=>window.__directProof.youtube),[ytId]);
      assert.deepEqual(await page.evaluate(()=>window.__directProof.loads),['https://media.example.test/fixture-youtube-video.mp4']);
      assert.ok(!JSON.stringify(requests).includes('PRIVATE_YOUTUBE_LINK')&&!page.url().includes(ytId));
      assert.ok(!await page.evaluate(m=>Object.values(localStorage).some(x=>x.includes(m)),'PRIVATE_YOUTUBE_LINK'));
      assert.deepEqual(errors,[]);
      console.log('PASS direct link privacy, native playback, mini continuity, close, expired route',width);
    }finally{await page.close();}
  }
}
