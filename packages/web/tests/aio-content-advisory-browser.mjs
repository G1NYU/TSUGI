import assert from 'node:assert/strict';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

// Real AIO player route with controlled native first-frame events and real
// renderer CSS. Only the server's supplied rating is shown.
export async function verifyAioContentAdvisoryBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  for (const [width,height] of [[2048,1124],[440,820]]) {
    const compact=width===440;
    const page=await browser.newPage({viewport:{width,height},locale:'en-GB',reducedMotion:compact?'reduce':'no-preference'});
    page.setDefaultTimeout(20000);
    const base=origin+'/__aio_advisory',userId='c0ffee00112233445566778899001122';
    const movie={Id:'a1110100000012d687ffffffff000000',Type:'Movie',Name:'Advisory fixture',MediaType:'Video',OfficialRating:'12A',RunTimeTicks:1200000000,ImageTags:{},UserData:{Played:false,PlaybackPositionTicks:0}};
    const ratedOnly={...movie,Id:'a1110100000012d688ffffffff000000',Name:'Rating-only fixture'};
    const unrated={...movie,Id:'a1110100000012d689ffffffff000000',Name:'Unrated fixture',OfficialRating:undefined};
    const user={Id:userId,Name:'Fixture viewer',Configuration:{},Policy:{EnableUserPreferenceAccess:true}};
    const list=Items=>({Items,TotalRecordCount:Items.length,StartIndex:0});
    try {
      await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')(false);'});
      await page.addInitScript(({base,userId})=>{
        if(window.top!==window)return;
        const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value));
        put('aiostreams-web-servers',[{base,name:'AIO advisory fixture',logo:null,lastUsed:1}]);
        put('aiostreams-web-server',base);
        put('jellyfin_credentials',{Servers:[{Id:'advisory-fixture',ManualAddress:base,AccessToken:'fixture-only',UserId:userId,DateLastAccessed:1,LastConnectionMode:2}]});
        put('aiostreams-web-picked-user:'+base,userId);
        put('tsugi-watch-home-layout-v1:1',{region:'US'});
        put('tsugi-onboarding-complete-v1',true);put('tsugi-startup-area-v1','video');put('tsugi-streaming-destination-v1','server');
        const host=window.aiostreamsApp,f=window.__stremioFixture,send=host.send.bind(host);
        f.advisoryLoads=0; f.advisoryMetadata=[];
        host.send=message=>{
          if(message.type==='stremio-request'&&message.action?.action?.kind==='tmdb-title'){
            const {itemId,mediaType}=message.action.action;
            f.advisoryMetadata.push({itemId,mediaType});
            const reply=(data,error=null)=>f.emitPlayer({type:'stremio-result',request:message.request,error,data});
            if(itemId==='tt1234567'){
              queueMicrotask(()=>reply({profileId:1,item:{id:'tmdb:movie:42',tmdbId:42,mediaType:'movie',name:'Advisory fixture',imdbId:itemId,
                certifications:[{region:'US',rating:'TV-MA',descriptors:['Adult Content','Adult Language','Nudity','Violence']},{region:'GB',rating:'12A',descriptors:['Unselected region']}]}}));
            }else if(itemId==='tt1234568'){
              // Valid but late data may not reset an already shown fallback.
              f.releaseAdvisoryMetadata=()=>reply({profileId:1,item:{id:'tmdb:movie:43',tmdbId:43,mediaType:'movie',name:'Rating-only fixture',imdbId:itemId,
                certifications:[{region:'US',rating:'R',descriptors:['Violence']}]}});
            }else queueMicrotask(()=>reply(null,'tmdb-not-found'));
            return;
          }
          if(message.type==='player-load'&&!message.external){
            f.advisoryLoads++;
            queueMicrotask(()=>{
              f.emitPlayer({type:'player-event',name:'start'});
              f.emitPlayer({type:'player-state',positionMs:0,durationMs:120000,paused:false,volume:1,maxVolume:1,speed:1});
              f.emitPlayer({type:'player-event',name:'loaded'});
            });return;
          }
          return send(message);
        };
      },{base,userId});
      await page.routeWebSocket(u=>u.pathname.startsWith('/__aio_advisory/'),()=>{});
      await page.route('**/*',async route=>{
        const url=new URL(route.request().url());
        if(!url.href.startsWith(base+'/'))return url.origin===origin?route.continue():route.abort();
        const path=url.pathname.slice('/__aio_advisory'.length);
        const item=[movie,ratedOnly,unrated].find(row=>path==='/Items/'+row.Id||url.searchParams.get('Ids')===row.Id);
        let json;
        if(path==='/Users/Me')json=user;
        else if(path==='/System/Info/Public')json={Id:'advisory-fixture',ServerName:'AIO advisory fixture',aiostreams:{features:{history:1}}};
        else if(path==='/UserViews')json=list([{Id:'fixture-view',Name:'Movies',CollectionType:'movies'}]);
        else if(path.endsWith('/PlaybackInfo'))json={MediaSources:[{Id:'fixture-native',Path:base+'/fixture.mp4',Protocol:'Http',SupportsDirectPlay:true,MediaStreams:[],RunTimeTicks:1200000000}],PlaySessionId:'fixture-session'};
        else if(item)json=path==='/Items'?list([item]):item;
        else if(path.startsWith('/Sessions/')||path==='/Users/Configuration')return route.fulfill({status:204});
        else if(path.startsWith('/DisplayPreferences'))json={CustomPrefs:{}};
        else if(path==='/Sessions')json=[];
        else json=list([]);
        return route.fulfill({json,headers:{'cache-control':'no-store'}});
      });
      await page.goto(origin+'/#/');
      await page.locator('#splash').waitFor({state:'detached'});
      await page.locator('#root:not([data-arriving])').waitFor({state:'attached'});
      const advisory=page.getByRole('status',{name:'Content advisory',exact:true});
      const start=async (item,count)=>{
        await page.evaluate(id=>{location.hash='#/play/'+id+'?source=fixture-native';},item.Id);
        await page.waitForFunction(count=>window.__stremioFixture.advisoryLoads===count,count);
        await page.locator('[data-page="player"]').waitFor();
        assert.equal(await advisory.count(),0,'no advisory until actual first frame');
        await page.evaluate(()=>window.__stremioFixture.emitPlayer({type:'player-event',name:'restart'}));
      };
      await start(movie,1);
      await advisory.getByText('TV-MA',{exact:true}).waitFor();
      assert.deepEqual(await advisory.locator('.tsugi-watch-advisory-code').allTextContents(),['AC','AL','N','V']);
      assert.deepEqual(await advisory.locator('.tsugi-watch-advisory-copy').allTextContents(),['Adult Content','Adult Language','Nudity','Violence']);
      assert.equal(await advisory.locator('svg,button').count(),0,'no decorative controls');
      const reference=await advisory.evaluate(node=>{
        const title=node.querySelector('.tsugi-watch-advisory-title').getBoundingClientRect(),divider=node.querySelector('.tsugi-watch-advisory-divider').getBoundingClientRect(),list=node.querySelector('ul').getBoundingClientRect();
        const chips=[...node.querySelectorAll('.tsugi-watch-advisory-code')].map(n=>({r:n.getBoundingClientRect(),color:getComputedStyle(n).backgroundColor}));
        return {titleHeight:title.height,titleLineHeight:Number.parseFloat(getComputedStyle(node.querySelector('.tsugi-watch-advisory-title strong')).lineHeight),titleCenter:(title.top+title.bottom)/2,listCenter:(list.top+list.bottom)/2,titleRight:title.right,lineLeft:divider.left,lineWidth:divider.width,lineTop:divider.top,lineBottom:divider.bottom,listLeft:list.left,listTop:list.top,listBottom:list.bottom,chips:chips.map(({r,color})=>({width:r.width,height:r.height,color}))};
      });
      assert.ok(reference.titleHeight<=reference.titleLineHeight+1,'short rating must stay on one line: '+JSON.stringify(reference));
      assert.ok(Math.abs(reference.titleCenter-reference.listCenter)<=1&&reference.lineWidth===1&&reference.lineLeft-reference.titleRight>=12&&reference.listLeft-reference.lineLeft>=12&&reference.lineTop<=reference.listTop&&reference.lineBottom>=reference.listBottom,JSON.stringify(reference));
      assert.ok(reference.chips.every(c=>Math.abs(c.width-c.height)<=1&&c.width>=(compact?22:30)&&c.color==='rgb(247, 248, 246)'),JSON.stringify(reference));
      const box=await advisory.evaluate(node=>{
        const r=node.getBoundingClientRect(),style=getComputedStyle(node),title=node.querySelector('.tsugi-watch-advisory-title');
        return {x:r.x,y:r.y,right:r.right,background:style.backgroundColor,image:style.backgroundImage,shadow:style.textShadow,pointer:style.pointerEvents,motion:getComputedStyle(title).animationName,ratingFont:Number.parseFloat(getComputedStyle(title.querySelector('strong')).fontSize)};
      });
      assert.equal(box.x,24);assert.equal(box.y,80);assert.ok(box.right<=width-24);
      assert.equal(box.background,'rgba(0, 0, 0, 0)');assert.equal(box.image,'none');assert.notEqual(box.shadow,'none');assert.equal(box.pointer,'none');
      assert.equal(box.motion,compact?'none':'tsugi-watch-advisory-line-in');
      assert.ok(box.ratingFont>=(compact?28:40)&&box.ratingFont<=48,'large left rating typography');
      if(!compact){
        const motion=await advisory.evaluate(node=>{
          const anim=node.querySelector('.tsugi-watch-advisory-title').getAnimations()[0];
          anim.pause();
          const inspect=time=>{anim.currentTime=time;const style=getComputedStyle(node.querySelector('.tsugi-watch-advisory-title'));return {opacity:Number(style.opacity),offset:style.transform==='none'?0:new DOMMatrixReadOnly(style.transform).m41};};
          return {first:inspect(0),bounce:inspect(266),end:inspect(350)};
        });
        assert.ok(motion.first.offset<0&&motion.first.opacity===0&&motion.bounce.offset>0&&motion.end.offset===0&&motion.end.opacity===1,JSON.stringify(motion));
      }
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'aio-text-advisory-'+width+'.png'),animations:'disabled'});
      await advisory.waitFor({state:'detached',timeout:11000});
      assert.equal(await advisory.count(),0,'advisory expires after hold and exit');
      await page.evaluate(()=>{location.hash='#/';});
      await page.locator('[data-page="player"]').waitFor({state:'detached'});
      await start(ratedOnly,2);
      await advisory.getByText('12A',{exact:true}).waitFor();
      assert.equal(await advisory.locator('li,.tsugi-watch-advisory-divider,.tsugi-watch-advisory-code').count(),0,'rating alone has no divider or invented rows');
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'aio-rating-only-'+width+'.png'),animations:'disabled'});
      await page.waitForFunction(()=>typeof window.__stremioFixture.releaseAdvisoryMetadata==='function');
      await page.evaluate(()=>window.__stremioFixture.releaseAdvisoryMetadata());
      await page.waitForTimeout(300);
      assert.equal(await advisory.getByText('12A',{exact:true}).count(),1,'late metadata cannot replace or replay the selected advisory');
      assert.equal(await advisory.locator('li').count(),0);
      await page.evaluate(()=>{location.hash='#/';});
      await page.locator('[data-page="player"]').waitFor({state:'detached'});
      await start(unrated,3);
      await page.waitForTimeout(1600);
      assert.equal(await advisory.count(),0,'missing rating never creates an advisory');
      console.log('PASS: '+width+'px AIO first-frame authentic rating, transparent overlay, '+(compact?'reduced motion':'slide/bounce')+', eight-second exit and missing-rating suppression');
    } finally {await page.close();}
  }
}
