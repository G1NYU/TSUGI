import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import {installStremioFixture} from './stremio-addons-browser.mjs';

export async function verifyAioEpisodeRangeBrowser({browser,origin,installDesktopFixture,screenshotDir,engine=false}){
  const prefix='/__episode_ranges',base=origin+prefix,userId='range-fixture-user',seriesId='a11101000000123456ffffffff000000';
  const series={Id:seriesId,Name:'Original series fixture',Type:'Series',MediaType:'Video',ImageTags:{},ChildCount:2,UserData:{Played:false}};
  const seasons=[1,2].map(n=>({Id:'season-'+n,Name:'Season '+n,IndexNumber:n,Type:'Season',SeriesId:seriesId,ImageTags:{}}));
  const episodes=Array.from({length:6},(_,i)=>({Id:'episode-'+i,Name:'Original episode '+(i+1),Type:'Episode',SeriesId:seriesId,SeriesName:series.Name,SeasonId:seasons[Math.floor(i/3)].Id,SeasonName:seasons[Math.floor(i/3)].Name,ParentIndexNumber:Math.floor(i/3)+1,IndexNumber:i%3+1,RunTimeTicks:1000000000,MediaType:'Video',ImageTags:{},UserData:{Played:false},...(i===3&&{LocationType:'Virtual',PremiereDate:'2099-01-01T00:00:00Z'})}));
  const sources=[{Id:'picked-version',Name:'Original fixture release',Type:'Default',Protocol:'Http',Container:'mkv',SupportsDirectPlay:true,MediaStreams:[],RunTimeTicks:1000000000,aiostreams:{name:'Original fixture release',id:'picked-version',...(engine?{filename:'original.mkv',usenet:{nzbUrl:'https://example.test/fixture.nzb?token=PRIVATE_ENGINE_FIXTURE',servers:['nntps://fixture:PRIVATE_ENGINE_FIXTURE@example.test:563/2']}}:{})}}];
  for(const [width,height] of engine?[[1440,900]]:[[1440,900],[440,850]]){
    const page=await browser.newPage({viewport:{width,height},locale:'en-GB',reducedMotion:'reduce'});page.setDefaultTimeout(22000);
    const pages=[],requests=[],errors=[];page.on('pageerror',e=>errors.push(e.message));
    try{
      await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${installStremioFixture.toString()})(false);`});
      await page.addInitScript(({base,userId,engine})=>{
        const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value));
        put('tsugi-onboarding-complete-v1',true);put('tsugi-startup-area-v1','video');put('tsugi-streaming-destination-v1','server');put('aiostreams-web-servers',[{base,name:'Range fixture',lastUsed:1}]);put('aiostreams-web-server',base);
        put('jellyfin_credentials',{Servers:[{Id:'range-fixture',ManualAddress:base,AccessToken:'fixture-token',UserId:userId,DateLastAccessed:1,LastConnectionMode:2}]});
        put('aiostreams-web-picked-user:'+base,userId);
        if(engine){put('tsugi-stream-engine-usenet-v1',true);window.aiostreamsApp.streamEngine=true;}
      },{base,userId,engine});
      await page.routeWebSocket(u=>u.pathname.startsWith(prefix+'/'),()=>{});
      await page.route('**/*',async route=>{
        const u=new URL(route.request().url());if(!u.href.startsWith(base+'/'))return u.origin===origin?route.continue():route.abort();
        const path=u.pathname.slice(prefix.length),list=(Items,start=0,total=Items.length)=>({Items,StartIndex:start,TotalRecordCount:total});
        const item=[series,...seasons,...episodes].find(i=>path==='/Items/'+i.Id||u.searchParams.get('Ids')===i.Id);
        let json;
        if(path==='/System/Info/Public')json={Id:'range-fixture',ServerName:'Range fixture',aiostreams:{features:{versions:1}}};
        else if(path==='/Users/Me')json={Id:userId,Name:'Fixture',Configuration:{},Policy:{EnableContentDownloading:true,EnableUserPreferenceAccess:true}};
        else if(path==='/UserViews')json=list([{Id:'tv',Name:'Shows',CollectionType:'tvshows'}]);
        else if(path===`/Shows/${seriesId}/Seasons`)json=list(seasons);
        else if(path===`/Shows/${seriesId}/Episodes`){
          if(u.searchParams.has('StartIndex')){const start=Number(u.searchParams.get('StartIndex'));pages.push(start);json=list(episodes.slice(start,start+2),start,episodes.length);}
          else json=list(episodes.filter(e=>!u.searchParams.get('SeasonId')||e.SeasonId===u.searchParams.get('SeasonId')));
        }
        else if(path.endsWith('/PlaybackInfo')){requests.push({path,body:route.request().postDataJSON()});json={MediaSources:sources,PlaySessionId:'fixture'};}
        else if(item)json=path==='/Items'?list([item]):item;
        else if(path.startsWith('/DisplayPreferences'))json={CustomPrefs:{}};
        else if(path.startsWith('/Sessions/')||path==='/Users/Configuration')return route.fulfill({status:204});
        else json=list([]);
        return route.fulfill({json,headers:{'cache-control':'no-store'}});
      });
      await page.goto(origin+'/#/item/'+seriesId);
      const detail=page.locator('[data-page="item"]:not([inert])');
      await detail.locator('[data-ui=item-title]').waitFor();
      const more=detail.locator('[data-ui=item-action][data-name=more]:visible').first();
      await more.click();
      const button=page.locator('[data-ui=item-actions-menu]:visible [data-ui=item-action][data-name=download], [data-name=item-more]:visible [data-ui=item-action][data-name=download]').first();
      await button.waitFor();await button.click();
      await page.getByText('Choose episodes',{exact:true}).filter({visible:true}).first().click();
      const modal=page.locator('[data-ui=dialog][data-name=episode-range]');await modal.waitFor();
      const from=modal.getByRole('combobox',{name:'First episode',exact:true}),to=modal.getByRole('combobox',{name:'Last episode',exact:true});
      await from.waitFor();assert.equal(await modal.getByText('First episode',{exact:true}).count(),1);assert.equal(await modal.getByText('Last episode',{exact:true}).count(),1);assert.deepEqual(pages,[0,2,4]);assert.equal(await modal.getByRole('button',{name:'Continue to download'}).isEnabled(),false);
      await from.click();await page.getByRole('option',{name:'S02E02 · Original episode 5',exact:true}).click();
      await to.click();await page.getByRole('option',{name:'S01E02 · Original episode 2',exact:true}).click();
      await modal.getByRole('status').getByText('3 episodes selected',{exact:true}).waitFor();
      const glass=await modal.evaluate(el=>{const box=el.getBoundingClientRect(),style=getComputedStyle(el);return {left:box.left,right:box.right,width:innerWidth,blur:style.backdropFilter,reduced:matchMedia('(prefers-reduced-transparency:reduce)').matches,forced:matchMedia('(forced-colors:active)').matches,background:style.background,classes:el.className,root:document.documentElement.dataset.host,heights:[...el.querySelectorAll('button[role=combobox]')].map(b=>b.getBoundingClientRect().height)}});
      assert.ok(glass.left>=12&&glass.right<=glass.width-12&&glass.blur.includes('blur(24px)')&&glass.heights.every(h=>h>=44),'dense glass dialog '+JSON.stringify(glass));

      if(screenshotDir){await mkdir(screenshotDir,{recursive:true});await page.screenshot({path:join(screenshotDir,'aio-range-'+width+'.png'),animations:'disabled'});}
      await modal.getByRole('button',{name:'Continue to download'}).click();
      const versions=page.locator('[data-ui=dialog][data-name=versions]:visible');
      await versions.locator('[data-ui=versions-download-hint]').getByText(/other 2 episodes/).waitFor();
      await versions.locator('[data-ui=version-play]').first().click();
      await page.waitForFunction(()=>window.__readerFixture.vaultRequests.flatMap(r=>r.jobs).length>=3);
      // Actual series episode IDs sent to the server, not guessed ordinal labels.
      const named=requests.filter(r=>r.body?.MediaSourceId).map(r=>r.path.split('/')[2]);
      assert.deepEqual([...new Set(named)].sort(),['episode-1','episode-2','episode-4']);
      if(engine){
        assert.ok(requests.every(r=>r.body.EnableUsenet===true));
        const jobs=await page.evaluate(()=>window.__readerFixture.vaultRequests.flatMap(r=>r.jobs));
        assert.ok(jobs.every(j=>j.files[0].url===''&&j.files[0].engine.usenet.filename==='original.mkv'&&j.files[0].engine.usenet.servers[0].includes('PRIVATE_ENGINE_FIXTURE')));
        const saved=await page.evaluate(()=>new Promise((resolve,reject)=>{
          const request=indexedDB.open('aiostreams-web-downloads',1);
          request.onsuccess=()=>{const db=request.result;const read=db.transaction('jobs').objectStore('jobs').getAll();read.onsuccess=()=>{resolve(read.result);db.close();};read.onerror=reject;};request.onerror=reject;
        }));
        assert.equal(saved.filter(j=>j.engineOwned).length,3);
        assert.ok(!JSON.stringify(saved).includes('PRIVATE_ENGINE_FIXTURE'),'credentials never enter renderer database');
      }
      assert.deepEqual(errors,[]);
      console.log('PASS actual episode range',width,pages,named);
    }catch(error){console.error('Episode range fixture',width,await page.locator('body').innerText().then(s=>s.slice(0,2000)),pages,requests,errors);throw error;}
    finally{await page.close();}
  }
}
