import assert from 'node:assert/strict';
import {installStremioFixture} from './stremio-addons-browser.mjs';

// Exact synthetic media identities; the desktop fixture never fetches a media stream.
export async function verifyAioContinuationBrowser({browser,origin,installDesktopFixture}) {
  const base=origin+'/__aio_continuation', userId='c0ffee00112233445566778899001122';
  const id=n=>'b2'+String(n).padStart(30,'0');
  const playlist=id(9), now=Date.now();
  const movie=n=>({Id:id(n),Type:'Movie',Name:'Original fixture '+n,RunTimeTicks:1200000000,MediaType:'Video',UserData:{Played:false},ImageTags:{},PlaylistItemId:'fixture-entry-'+n});
  for(const mode of ['skip-empty','network-error','notice','catch-up-live','catch-up-expired']){
    const catchup=mode.startsWith('catch-up');
    const page=await browser.newPage({viewport:{width:1440,height:900},locale:'en-GB',reducedMotion:'reduce'});
    page.setDefaultTimeout(25000);
    const first=catchup?{...movie(1),Type:'Program',Name:'Fixture programme',ChannelId:id(2),StartDate:new Date(now-60000).toISOString(),EndDate:new Date(now+(mode==='catch-up-live'?600000:-1000)).toISOString()}:movie(1);
    const second=catchup?{...movie(2),Type:'TvChannel',Name:'Fixture channel'}:movie(2);
    const third=movie(3), entries=[first,second,third];
    const reports=[], requests=[], errors=[], loads=[];
    page.on('pageerror',e=>errors.push(e.message));
    try{
      await page.exposeFunction('recordContinuationLoad',url=>loads.push(url));
      await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${installStremioFixture.toString()})(false);`});
      await page.addInitScript(({base,userId,catchup})=>{
        const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value));
        put('aiostreams-web-servers',[{base,name:'Continuation fixture',logo:null,lastUsed:1}]);
        put('aiostreams-web-server',base);
        put('jellyfin_credentials',{Servers:[{Id:'continuation-fixture',ManualAddress:base,AccessToken:'fixture-token',UserId:userId,DateLastAccessed:1,LastConnectionMode:2}]});
        put('aiostreams-web-picked-user:'+base,userId);put('tsugi-onboarding-complete-v1',true);put('tsugi-startup-area-v1','video');put('tsugi-streaming-destination-v1','server');
        const host=window.aiostreamsApp,f=window.__stremioFixture,send=host.send.bind(host);
        window.__continuationLoads=[];
        host.send=message=>{
          if(message.type==='player-load'&&!message.external){
            window.__continuationLoads.push(message.url);void window.recordContinuationLoad(message.url);
            queueMicrotask(()=>{
              f.emitPlayer({type:'player-event',name:'start'});
              f.emitPlayer({type:'player-state',positionMs:window.__continuationLoads.length===1?(catchup?120000:100000):0,durationMs:120000,paused:false,buffering:false,volume:1,maxVolume:1,speed:1});
              f.emitPlayer({type:'player-event',name:'loaded'});f.emitPlayer({type:'player-event',name:'restart'});
            });return;
          }
          if(message.type==='player-stop'||message.type==='player-queue')return;
          return send(message);
        };
        window.__continuationEof=()=>f.emitPlayer({type:'player-ended',reason:'eof',external:false});
      },{base,userId,catchup});
      await page.routeWebSocket(u=>u.pathname.startsWith('/__aio_continuation/'),()=>{});
      await page.route('**/*',async route=>{
        const u=new URL(route.request().url());if(!u.href.startsWith(base+'/'))return u.origin===origin?route.continue():route.abort();
        const path=u.pathname.slice('/__aio_continuation'.length), body=route.request().method()==='POST'?route.request().postDataJSON():null;
        const list=Items=>({Items,StartIndex:0,TotalRecordCount:Items.length});
        let json;
        if(path==='/Users/Me')json={Id:userId,Name:'Fixture',Configuration:{EnableNextEpisodeAutoPlay:false},Policy:{EnableUserPreferenceAccess:true}};
        else if(path==='/System/Info/Public')json={Id:'fixture',ServerName:'Fixture',aiostreams:{features:{history:1,versions:1}}};
        else if(path==='/UserViews')json=list([{Id:'m',Name:'Movies',CollectionType:'movies'}]);
        else if(path===`/Playlists/${playlist}/Items`)json=list(entries);
        else if(path.endsWith('/PlaybackInfo')){
          const key=path.split('/')[2];requests.push(key);
          if(!catchup&&key===second.Id){
            if(mode==='network-error')return route.fulfill({status:503,json:{message:'fixture unavailable'}});
            json={MediaSources:mode==='notice'?[{Id:'notice',Type:'Placeholder',Name:'Provider unavailable'}]:[],PlaySessionId:'fixture'};
          }else json={MediaSources:[{Id:'fixture-source',Path:base+'/fixture-'+key+'.mp4',Protocol:'Http',SupportsDirectPlay:true,SupportsTranscoding:false,MediaStreams:[],RunTimeTicks:1200000000,IsInfiniteStream:catchup&&key===second.Id}],PlaySessionId:'fixture'};
        }else if(path==='/Items'&&u.searchParams.get('Ids'))json=list(entries.filter(e=>u.searchParams.get('Ids').split(',').includes(e.Id)));
        else if(path==='/Items')json=list(u.searchParams.get('IncludeItemTypes')==='Playlist'?[{Id:playlist,Type:'Playlist',Name:'Fixture playlist'}]:[]);
        else if(path.startsWith('/Items/')&&entries.some(e=>path==='/Items/'+e.Id))json=entries.find(e=>path==='/Items/'+e.Id);
        else if(path.startsWith('/Sessions/')){reports.push({path,body});return route.fulfill({status:204});}
        else if(path==='/Users/Configuration')return route.fulfill({status:204});
        else if(path.startsWith('/DisplayPreferences'))json={CustomPrefs:{}};
        else if(path==='/Sessions')json=[];
        else json=list([]);
        return route.fulfill({json,headers:{'cache-control':'no-store'}});
      });
      await page.goto(origin+'/#/');
      await page.goto(origin+'/#/play/'+first.Id+'?source=fixture-source'+(catchup?'':'&playlist='+playlist));
      await page.waitForFunction(()=>window.__continuationLoads.length===1);
      await page.locator('[data-ui=player-controls]:not([data-loading])').waitFor();
      if(catchup){
        await page.evaluate(()=>window.__continuationEof());
        if(mode==='catch-up-live'){
          await page.waitForFunction(id=>window.__continuationLoads.some(url=>url.includes(id)),second.Id);
          assert.equal(loads.length,2);
        }else{
          await page.waitForFunction(id=>!location.hash.includes('/play/'+id),first.Id);
          assert.equal(loads.length,1);
        }
      }else{
        await page.locator('[data-ui=next-episode-action][data-name=play]').click();
        if(mode==='skip-empty'){
          await page.waitForFunction(id=>window.__continuationLoads.some(url=>url.includes(id)),third.Id);
          assert.ok(requests.includes(second.Id)&&requests.includes(third.Id));
          const stop=()=>reports.find(r=>r.path==='/Sessions/Playing/Stopped'&&r.body.ItemId===first.Id);
          for(let n=0;n<100&&!stop();n++)await new Promise(r=>setTimeout(r,50));
          assert.equal(stop()?.body.PositionTicks,1200000000,'successful next past prompt reports completion');
          assert.ok(!(await page.evaluate(()=>window.__continuationLoads)).some(url=>url.includes(second.Id)));
        }else{
          await page.waitForTimeout(3000);
          assert.ok(requests.includes(second.Id));
          assert.ok(!requests.includes(third.Id),'never skip a failed request or provider notice');
          assert.equal(loads.length,1);
          assert.ok(!reports.some(r=>r.path==='/Sessions/Playing/Stopped'&&r.body.ItemId===first.Id&&r.body.PositionTicks===1200000000));
        }
      }
      assert.deepEqual(errors,[]);console.log('AIO continuation',mode,'passed');
    }finally{await page.close();}
  }
}
