import assert from 'node:assert/strict';
import {join} from 'node:path';
import {installStremioFixture} from './stremio-addons-browser.mjs';

export async function verifyAioPlaybackDiagnosticsBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  for(const [width,height] of [[2048,1124],[440,820]]) {
    const page=await browser.newPage({viewport:{width,height},locale:'en-GB',reducedMotion:'reduce'});
    page.setDefaultTimeout(20000);
    const secret='SYNTHETIC_PRIVATE_SENTINEL';
    const base=origin+'/__aio_diagnostics',userId='c0ffee00112233445566778899001122';
    const movie={Id:'a1110100000012d687ffffffff000000',Type:'Movie',Name:secret+' media title',MediaType:'Video',RunTimeTicks:1200000000,ImageTags:{},UserData:{Played:false,PlaybackPositionTicks:0}};
    const user={Id:userId,Name:secret+' account',Configuration:{},Policy:{EnableUserPreferenceAccess:true}};
    const list=Items=>({Items,TotalRecordCount:Items.length,StartIndex:0});
    try{
      await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')(false);'});
      await page.addInitScript(({base,userId,secret})=>{
        if(window.top!==window)return;
        const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value));
        put('aiostreams-web-servers',[{base,name:secret+' server',logo:null,lastUsed:1}]);
        put('aiostreams-web-server',base);
        put('jellyfin_credentials',{Servers:[{Id:'diagnostic-fixture',ManualAddress:base,AccessToken:secret,UserId:userId,DateLastAccessed:1,LastConnectionMode:2}]});
        put('aiostreams-web-picked-user:'+base,userId);
        put('aiostreams-web-failover',false);put('tsugi-onboarding-complete-v1',true);put('tsugi-startup-area-v1','video');put('tsugi-streaming-destination-v1','server');
        const host=window.aiostreamsApp,f=window.__stremioFixture,send=host.send.bind(host);
        Object.assign(host,{version:'0.28.0-'+secret,credentials:secret,endpoint:'https://private.invalid/'+secret});
        const proof=window.__playbackDiagnostics={clipboard:[],messages:[],loads:0};
        Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{proof.clipboard.push(text);}}});
        host.send=message=>{
          proof.messages.push(message.type);
          if(message.type==='player-load'&&!message.external){
            proof.loads++;
            queueMicrotask(()=>{
              f.emitPlayer({type:'player-event',name:'start'});
              f.emitPlayer({type:'player-ended',reason:'error',error:'Decoder error: https://private.invalid/?token='+secret,external:false});
            });return;
          }
          return send(message);
        };
      },{base,userId,secret});
      await page.routeWebSocket(u=>u.pathname.startsWith('/__aio_diagnostics/'),()=>{});
      await page.route('**/*',async route=>{
        const url=new URL(route.request().url());
        if(!url.href.startsWith(base+'/'))return url.origin===origin?route.continue():route.abort();
        const path=url.pathname.slice('/__aio_diagnostics'.length);
        let json;
        if(path==='/Users/Me')json=user;
        else if(path==='/System/Info/Public')json={Id:'diagnostic-fixture',ServerName:secret,aiostreams:{features:{history:1}}};
        else if(path==='/UserViews')json=list([{Id:'fixture-view',Name:'Movies',CollectionType:'movies'}]);
        else if(path.endsWith('/PlaybackInfo'))json={MediaSources:[{Id:'fixture-native',Path:'https://private.invalid/'+secret,Protocol:'Http',SupportsDirectPlay:true,SupportsTranscoding:false,RequiredHttpHeaders:{Authorization:secret},MediaStreams:[],RunTimeTicks:1200000000}],PlaySessionId:secret};
        else if(path==='/Items/'+movie.Id)json=movie;
        else if(path==='/Items'&&url.searchParams.get('Ids')===movie.Id)json=list([movie]);
        else if(path.startsWith('/Sessions/')||path==='/Users/Configuration')return route.fulfill({status:204});
        else if(path.startsWith('/DisplayPreferences'))json={CustomPrefs:{}};
        else if(path==='/Sessions')json=[];
        else json=list([]);
        return route.fulfill({json,headers:{'cache-control':'no-store'}});
      });
      await page.goto(origin+'/#/');
      await page.locator('#splash').waitFor({state:'detached'});
      await page.locator('#root:not([data-arriving])').waitFor({state:'attached'});
      await page.evaluate(id=>{location.hash='#/play/'+id+'?source=fixture-native';},movie.Id);
      const error=page.locator('[data-ui="player-error"]');
      await error.waitFor();
      await error.getByText('Playback failed: Decoder error: https://private.invalid/?token='+secret,{exact:true}).waitFor();
      const copy=error.getByRole('button',{name:'Copy playback diagnostics',exact:true});
      await copy.waitFor();
      assert.equal(await page.evaluate(()=>window.__playbackDiagnostics.clipboard.length),0,'never copies automatically');
      const geometry=await copy.boundingBox();
      assert.ok(geometry.x>=0&&geometry.y>=0&&geometry.x+geometry.width<=width&&geometry.y+geometry.height<=height&&geometry.height>=44,JSON.stringify(geometry));
      assert.ok(await error.getByRole('button',{name:'Back',exact:true}).isVisible());
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no horizontal overflow');
      await copy.focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(()=>window.__playbackDiagnostics.clipboard.length===1);
      const raw=await page.evaluate(()=>window.__playbackDiagnostics.clipboard[0]);
      const parsed=JSON.parse(raw);
      assert.equal(parsed.format,'tsugi-playback-diagnostics');
      assert.match(parsed.app.version,/^\d+\.\d+(?:\.\d+)?(?:-(?:alpha|beta|rc|dev)[.\d-]*)?$/);
      assert.equal(parsed.app.platform,'windows');
      assert.deepEqual(parsed.playback,{category:'before-load',engine:'mpv',source:'server',loaded:false,firstFrame:false,waiting:true,retryAvailable:true,converting:false,directPlaySupported:true,conversionSupported:false});
      for(const token of [secret,'private.invalid','https://','token','Authorization','headers',movie.Id,userId,'fixture-native','media title','account'])assert.ok(!raw.includes(token),'diagnostics excludes '+token);
      assert.ok(raw.length<1500);
      assert.ok(await page.evaluate(()=>!window.__playbackDiagnostics.messages.some(type=>type==='diagnostics'||type==='crash-report'||type==='app-info')),'copy never requests raw diagnostic logs or native reads');
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'aio-playback-diagnostics-'+width+'.png'),animations:'disabled'});
      console.log('PASS: '+width+'px actual player failure and keyboard copy, no automatic copy, private input excluded, exact technical fields and safe action size');
    }finally{await page.close();}
  }
}
