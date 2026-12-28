import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

// Real router, shell picker, native player failure and nested Other versions
// drawer. All server rows/player events are synthetic; no actual media access.
export async function verifyAioVersionFilterMemoryBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  for(const [width,height] of [[2048,1124],[440,850]]) {
    const page=await browser.newPage({viewport:{width,height},locale:'en-GB',reducedMotion:'reduce'});
    page.setDefaultTimeout(22000);
    const base=origin+'/__aio_filter_memory', userId='c0ffee00112233445566778899001122', alternate='a1112233445566778899001122334455';
    const movie={Id:'a11101000000123456ffffffff000000',Type:'Movie',Name:'Original film',MediaType:'Video',RunTimeTicks:1200000000,ImageTags:{},UserData:{Played:false,PlaybackPositionTicks:0}};
    const second={...movie,Id:'a11101000000123457ffffffff000000',Name:'Another film'};
    const items=[movie,second];
    const sources=['4K Remux English A','1080p Remux English','4K Remux English B','4K Remux French','4K Encode English','1080p Encode English','720p Encode English','1080p Encode French'].map((Name,index)=>({
      Id:'fixture-version-'+index,Type:'Default',Name,Path:base+'/fixture-'+index+'.mp4',Protocol:'Http',SupportsDirectPlay:true,MediaStreams:[],RunTimeTicks:1200000000,
      aiostreams:{id:'fixture-version-'+index,name:Name,resolution:Name.includes('4K')?'2160p':Name.includes('1080p')?'1080p':'720p',index}
    }));
    const list=Items=>({Items,TotalRecordCount:Items.length,StartIndex:0});
    let activeUser=userId;
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    try {
      await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')(false);'});
      await page.addInitScript(({base,userId,alternate})=>{
        if(window.top!==window)return;
        const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value));
        const active=sessionStorage.getItem('test-filter-profile')==='alternate'?alternate:userId;
        put('aiostreams-web-servers',[{base,name:'AIO filter fixture',logo:null,lastUsed:1}]);put('aiostreams-web-server',base);
        put('jellyfin_credentials',{Servers:[{Id:'filter-fixture',ManualAddress:base,AccessToken:'fixture-only',UserId:active,DateLastAccessed:1,LastConnectionMode:2}]});
        put('aiostreams-web-picked-user:'+base,active);put('tsugi-onboarding-complete-v1',true);put('tsugi-startup-area-v1','video');put('tsugi-streaming-destination-v1','server');
        const host=window.aiostreamsApp,f=window.__stremioFixture,send=host.send.bind(host);
        f.filterLoads=[];host.miniPlayer=true;
        host.send=message=>{
          if(message.type==='player-load'&&!message.external){
            f.filterLoads.push(message.url);
            queueMicrotask(()=>{
              f.emitPlayer({type:'player-event',name:'start'});
              f.emitPlayer({type:'player-ended',reason:'error',error:'fixture playback failure',external:false});
            });return;
          }
          return send(message);
        };
      },{base,userId,alternate});
      await page.routeWebSocket(u=>u.pathname.startsWith('/__aio_filter_memory/'),()=>{});
      await page.route('**/*',async route=>{
        const url=new URL(route.request().url());if(!url.href.startsWith(base+'/'))return url.origin===origin?route.continue():route.abort();
        const path=url.pathname.slice('/__aio_filter_memory'.length);
        const item=items.find(i=>path==='/Items/'+i.Id||url.searchParams.get('Ids')===i.Id);
        const current={Id:userId,Name:'Fixture viewer',Configuration:{},Policy:{EnableUserPreferenceAccess:true}};
        let json;
        if(path==='/Users/Me')json={...current,Id:activeUser};
        else if(path==='/System/Info/Public')json={Id:'filter-fixture',ServerName:'AIO filter fixture',aiostreams:{features:{versions:1}}};
        else if(path==='/UserViews')json=list([{Id:'fixture-view',Name:'Movies',CollectionType:'movies'}]);
        else if(path.endsWith('/PlaybackInfo')) json={MediaSources:sources,PlaySessionId:'fixture-session'};
        else if(item)json=path==='/Items'?list([item]):item;
        else if(path.startsWith('/DisplayPreferences'))json={CustomPrefs:{saved:'1',versionFilters:JSON.stringify([{name:'English only',query:'English'}])}};
        else if(path.startsWith('/Sessions/')||path==='/Users/Configuration')return route.fulfill({status:204});
        else if(path==='/Sessions')json=[];
        else json=list([]);
        return route.fulfill({json,headers:{'cache-control':'no-store'}});
      });
      const picker=page.locator('[data-ui="dialog"][data-name="versions"]:visible');
      const field=picker.getByRole('searchbox',{name:'Filter versions',exact:true});
      const resolution=picker.getByRole('group',{name:'Resolution',exact:true});
      const quick=picker.getByRole('tab',{name:/English only/});
      const rows=picker.locator('[data-ui="version-play"]');
      const names=picker.locator('[data-ui="version-name"]');
      const failure=page.locator('[data-ui="player-error"]');
      const open=async item=>{
        await page.evaluate(id=>location.hash='#/item/'+id,item.Id);
        await page.locator('[data-page="item"]:not([inert]) [data-ui="item-action"][data-name="play"]').click();
        await field.waitFor();await rows.first().waitFor();await quick.waitFor();
      };
      const unchanged=async()=>{
        assert.equal(await field.inputValue(),'Remux');
        assert.equal(await resolution.getByRole('button',{name:'4K',exact:true}).getAttribute('aria-pressed'),'true');
        assert.equal(await quick.getAttribute('aria-selected'),'true');
        assert.deepEqual(await names.allTextContents(),['4K Remux English A','4K Remux English B'],'keeps provider order and combines all selected filters');
      };
      const clean=async()=>{
        assert.equal(await field.inputValue(),'');
        assert.equal(await resolution.getByRole('button',{name:'All',exact:true}).getAttribute('aria-pressed'),'true');
        assert.equal(await quick.getAttribute('aria-selected'),'false');
        assert.equal(await rows.count(),sources.length);
      };
      await page.goto(origin+'/#/');
      await page.locator('#splash').waitFor({state:'detached'});
      await open(movie);await clean();
      await field.fill('Remux');await resolution.getByRole('button',{name:'4K',exact:true}).click();
      await quick.click();await unchanged();
      await rows.first().click();
      await failure.waitFor();
      // Automatic recovery may attempt the other matching version, never a
      // lower resolution, another encode or a different language outside the chosen filters.
      assert.deepEqual((await page.evaluate(()=>window.__stremioFixture.filterLoads)).map(url=>url.match(/fixture-(\d+)\.mp4/)?.[1]),['0','2']);
      await failure.getByRole('button',{name:'Other versions',exact:true}).click();
      await picker.waitFor();await field.waitFor();await unchanged();
      if(screenshotDir){await mkdir(screenshotDir,{recursive:true});await page.screenshot({path:join(screenshotDir,'aio-filter-recovered-'+width+'.png'),animations:'disabled'});}
      await page.keyboard.press('Escape');await picker.waitFor({state:'hidden'});
      await failure.getByRole('button',{name:'Back',exact:true}).click();await failure.waitFor({state:'detached'});
      // The shell picker is a separate provider from the nested player drawer.
      await open(movie);await unchanged();
      await page.keyboard.press('Escape');await picker.waitFor({state:'hidden'});
      await open(second);await clean();
      await page.keyboard.press('Escape');await picker.waitFor({state:'hidden'});
      // Start a different authenticated profile in a new renderer session;
      // even an identical item id and shared server quick filters start clean.
      activeUser=alternate;
      await page.evaluate(()=>sessionStorage.setItem('test-filter-profile','alternate'));
      await page.reload();await page.locator('#splash').waitFor({state:'detached'});
      await open(movie);await clean();
      assert.deepEqual(errors,[]);
      console.log('PASS AIO same-item filter retry/back + scope isolation',width);
    }catch(error){console.error('AIO filter recovery fixture:',await page.locator('body').innerText().then(x=>x.slice(0,2000)));throw error;}
    finally{await page.close();}
  }
}
