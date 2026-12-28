import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import {installStremioFixture} from './stremio-addons-browser.mjs';

// Native bridge stub and authenticated synthetic server. No actual media is fetched.
export async function verifyAioVideoFailoverBrowser({browser,origin,installDesktopFixture,screenshotDir,modes=['before-start','auto','mid-play','stall','never-started','short','exhausted','exact','disabled','leave-during-lookup']}) {
  const itemId='a1110100000012d687ffffffff000000', userId='c0ffee00112233445566778899001122';
  const base=origin+'/__aio_failover';
  const movie={Id:itemId,Type:'Movie',Name:'Original failover fixture',RunTimeTicks:1200000000,MediaType:'Video',UserData:{Played:false},ImageTags:{}};
  const source=id=>({Id:id,Path:base+'/fixture-'+id+'.mp4',Protocol:'Http',SupportsDirectPlay:true,SupportsTranscoding:false,MediaStreams:[],RunTimeTicks:1200000000,aiostreams:{releaseGroup:'FixtureGroup',filename:'Fixture original.mkv'}});
  for(const mode of modes){
    const page=await browser.newPage({viewport:{width:1440,height:900},locale:'en-GB',reducedMotion:'reduce'});
    page.setDefaultTimeout(40000);
    const requests=[], reports=[], errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    try {
      await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${installStremioFixture.toString()})(false);`});
      await page.addInitScript(({base,userId,mode})=>{
        const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value));
        put('aiostreams-web-servers',[{base,name:'Failover fixture',logo:null,lastUsed:1}]);
        put('aiostreams-web-server',base);
        put('jellyfin_credentials',{Servers:[{Id:'VOD fixture',ManualAddress:base,AccessToken:'fixture-token',UserId:userId,DateLastAccessed:1,LastConnectionMode:2}]});
        put('aiostreams-web-picked-user:'+base,userId);put('tsugi-onboarding-complete-v1',true);put('tsugi-startup-area-v1','video');put('tsugi-streaming-destination-v1','server');
        if(mode==='disabled') put('aiostreams-web-failover',false);
        const host=window.aiostreamsApp,f=window.__stremioFixture,send=host.send.bind(host);
        const p=window.__failoverProof={loads:[]};
        host.send=message=>{
          if(message.type==='player-load'&&!message.external){
            const id=message.url.match(/fixture-(a|b|c)\.mp4/)?.[1]??message.url;
            p.loads.push({id,startMs:message.startMs});
            const n=p.loads.length;
            queueMicrotask(()=>{
              if(id==='a'&&(mode==='mid-play'||mode==='stall')&&n===1||id==='a'&&mode==='short'){
                f.emitPlayer({type:'player-event',name:'start'});
                f.emitPlayer({type:'player-state',positionMs:mode==='short'?0:46000,durationMs:mode==='short'?8000:120000,paused:false,buffering:false,volume:1,maxVolume:1,speed:1});
                f.emitPlayer({type:'player-event',name:'loaded'});
                f.emitPlayer({type:'player-event',name:'restart'});
                if(mode==='mid-play')setTimeout(()=>f.emitPlayer({type:'player-ended',reason:'error',error:'fixture dropped',external:false}),200);
                if(mode==='stall')setTimeout(()=>f.emitPlayer({type:'player-state',positionMs:46000,buffering:true,paused:false}),200);
                return;
              }
              if(mode==='subtitle-grouping'){
                const track=(id,type,title,language,external=false)=>({id,type,title,language,codec:type==='audio'?'aac':'subrip',default:id==='1',forced:false,hearingImpaired:false,visualImpaired:false,external});
                f.emitPlayer({type:'player-event',name:'start'});
                f.emitPlayer({type:'player-tracks',tracks:[track('1','audio','English','eng'),track('2','subtitle','Other release','eng'),track('3','subtitle','FixtureGroup matching release','eng'),track('4','subtitle','French fixture','fre'),track('5','subtitle','User file','eng',true)]});
                f.emitPlayer({type:'player-state',positionMs:12000,durationMs:120000,paused:false,buffering:false,volume:1,maxVolume:1,speed:1,audio:'1'});
                f.emitPlayer({type:'player-event',name:'loaded'});f.emitPlayer({type:'player-event',name:'restart'});return;
              }
              if(id==='a'&&mode==='never-started')return;
              if(id==='a'||mode==='exhausted')return f.emitPlayer({type:'player-ended',reason:'error',error:'fixture refused',external:false});
              f.emitPlayer({type:'player-event',name:'start'});
              f.emitPlayer({type:'player-state',positionMs:message.startMs??0,durationMs:120000,paused:false,buffering:false,volume:1,maxVolume:1,speed:1});
              f.emitPlayer({type:'player-event',name:'loaded'});
              f.emitPlayer({type:'player-event',name:'restart'});
            });return;
          }
          if(message.type==='player-stop')return;
          return send(message);
        };
      },{base,userId,mode});
      await page.routeWebSocket(u=>u.pathname.startsWith('/__aio_failover/'),()=>{});
      await page.route('**/*',async route=>{
        const u=new URL(route.request().url());
        if(!u.href.startsWith(base+'/'))return u.origin===origin?route.continue():route.abort();
        const path=u.pathname.slice('/__aio_failover'.length), body=route.request().method()==='POST'?route.request().postDataJSON():null;
        const list=Items=>({Items,StartIndex:0,TotalRecordCount:Items.length});
        let json;
        if(path==='/Users/Me')json={Id:userId,Name:'Fixture',Configuration:{},Policy:{EnableUserPreferenceAccess:true}};
        else if(path==='/System/Info/Public')json={Id:'fixture',ServerName:'Fixture',aiostreams:{features:{history:1,versions:1}}};
        else if(path==='/UserViews')json=list([{Id:'m',Name:'Movies',CollectionType:'movies'}]);
        else if(path.endsWith('/PlaybackInfo')){requests.push(body?.MediaSourceId??'list');if(mode==='leave-during-lookup'&&!body?.MediaSourceId)await new Promise(r=>setTimeout(r,1500));json={MediaSources:[source('a'),{Id:'notice',Type:'Placeholder'},source('b')],PlaySessionId:'fixture'};}
        else if(path==='/Items'&&u.searchParams.get('Ids')===itemId)json=list([movie]);
        else if(path==='/Items/'+itemId)json=movie;
        else if(path.startsWith('/Sessions/')){reports.push({path,body});return route.fulfill({status:204});}
        else if(path==='/Users/Configuration')return route.fulfill({status:204});
        else if(path.startsWith('/DisplayPreferences'))json={CustomPrefs:{}};
        else if(path==='/Sessions')json=[];
        else json=list([]);
        return route.fulfill({json,headers:{'cache-control':'no-store'}});
      });
      await page.goto(origin+'/#/play/'+itemId+'?source='+ (mode==='auto'?'':'a') +'&start=12000'+(mode==='exact'?'&exact=1':''));
      if(mode==='subtitle-grouping'){
        const controls=page.locator('[data-ui=player-controls]:not([data-loading])');await controls.waitFor();
        await controls.hover();await controls.getByRole('button',{name:'Subtitles',exact:true}).click();
        const selector=page.locator('[data-ui=subtitle-selector-modal]');await selector.waitFor();
        await selector.getByLabel('Sort by',{exact:true}).selectOption('language');
        assert.deepEqual(await selector.locator('[data-ui=subtitle-language-heading]').allTextContents(),['English','French']);
        assert.ok((await selector.locator('[data-ui=subtitle-origin-heading]').allTextContents()).includes('Added'));
        assert.ok(await selector.locator('.tsugi-subtitle-group-heading').first().evaluate(h=>{
          const language=h.querySelector('[data-ui=subtitle-language-heading]'),origin=h.querySelector('[data-ui=subtitle-origin-heading]');
          return language&&origin&&h.getBoundingClientRect().height<=30&&Math.abs(language.getBoundingClientRect().y-origin.getBoundingClientRect().y)<4&&getComputedStyle(h).backgroundColor==='rgba(0, 0, 0, 0)';
        }),'language and origin headings occupy one compact transparent line');
        const rows=await selector.locator('[data-ui=subtitle-result-row]').allTextContents();
        assert.equal(rows.length,4);const match=rows.findIndex(row=>row.includes('FixtureGroup')),other=rows.findIndex(row=>row.includes('Other release'));assert.ok(match>=0&&other>=0&&match<other);
        if(screenshotDir){await mkdir(screenshotDir,{recursive:true});await page.screenshot({path:join(screenshotDir,'aio-subtitles-grouped.png'),animations:'disabled'});}
        for(const width of [2048,440]){
          await page.setViewportSize({width,height:width===2048?1124:840});
          assert.ok(await selector.locator('.tsugi-subtitle-group-heading').first().evaluate(h=>{
            const language=h.querySelector('[data-ui=subtitle-language-heading]'),origin=h.querySelector('[data-ui=subtitle-origin-heading]');
            return Math.abs(language.getBoundingClientRect().y-origin.getBoundingClientRect().y)<4&&h.getBoundingClientRect().height<=30;
          }),'compact group heading at '+width);
          if(screenshotDir)await page.screenshot({path:join(screenshotDir,'aio-subtitles-grouped-'+width+'.png'),animations:'disabled'});
        }
        await selector.getByRole('button',{name:'Close',exact:true}).click();
        await page.setViewportSize({width:1440,height:900});
        await controls.hover();
        const remembered=controls.getByRole('button',{name:'Subtitles',exact:true});
        await remembered.focus();
        await remembered.evaluate(el=>el.blur());
        await page.mouse.move(700,300);
        await page.keyboard.press('Enter');
        await page.waitForFunction(el=>document.activeElement===el,await remembered.elementHandle());

      }else if(mode==='leave-during-lookup'){
        await page.waitForFunction(()=>window.__failoverProof.loads.length===1);
        await page.evaluate(()=>location.hash='/');
        await page.waitForURL(/#\/$/);
        await page.waitForTimeout(1800);
        assert.deepEqual((await page.evaluate(()=>window.__failoverProof.loads)).map(r=>r.id),['a']);
        assert.match(page.url(),/#\/$/);
      }else if(mode==='exact'||mode==='disabled'||mode==='exhausted'){
        await page.locator('[data-ui=player-error]').waitFor();
        const loads=await page.evaluate(()=>window.__failoverProof.loads);
        assert.deepEqual(loads.map(r=>r.id),mode==='exhausted'?['a','b']:['a']);
        if(mode==='exhausted')assert.ok(await page.locator('[data-ui=player-error]').getByRole('button',{name:'Try again'}).isVisible());
      }else{
        await page.waitForURL(/source=b/);
        await page.waitForFunction(()=>window.__failoverProof.loads.some(r=>r.id==='b'));
        const loads=await page.evaluate(()=>window.__failoverProof.loads);
        assert.deepEqual(loads.map(r=>r.id),(mode==='mid-play'||mode==='stall')?['a','a','b']:['a','b']);
        assert.equal(loads.at(-1).startMs,(mode==='mid-play'||mode==='stall')?46000:12000);
        if(mode==='short')assert.ok(!reports.some(r=>r.body?.MediaSourceId==='a'),'short clip never reported as a watch');
      }
      assert.deepEqual(errors,[]);
      console.log('PASS video failover',mode,requests);
    }finally{await page.close();}
  }
}

export async function verifyAioSubtitleGroupingBrowser(opts){return verifyAioVideoFailoverBrowser({...opts,modes:['subtitle-grouping']});}
