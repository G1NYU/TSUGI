import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifyWatchTasteBrowser({browser,origin,installDesktopFixture,screenshotDir}){
  const page=await browser.newPage({viewport:{width:2048,height:1124},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(15_000);
  const remote=[];
  try{
    const art=await Promise.all(['watch/watch-anime.webp','watch/watch-movies.webp','shared/hero-train.webp']
      .map(path=>readFile(new URL('../public/design/'+path,import.meta.url))));
    await page.route('**/*',route=>{
      const url=route.request().url();
      if(url.startsWith(origin+'/'))return route.continue();
      remote.push(url);
      if(url.startsWith('https://image.tmdb.org/t/p/w500/taste-'))
        return route.fulfill({contentType:'image/webp',headers:{'access-control-allow-origin':'*'},body:art[Number(/taste-(\d)/.exec(url)?.[1]??0)]});
      if(url.includes('/anime/90')||url.includes('/anime?genres=10')){
        const anime=(id,title,poster)=>({mal_id:id,type:'TV',rating:'PG-13 - Teens 13 or older',title,genres:[{name:'Fantasy'}],
          images:{webp:{large_image_url:'https://image.tmdb.org/t/p/w500/taste-'+poster+'.webp'}}});
        return route.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({
          data:url.includes('/anime/90')?anime(90,'Anime watched',0):[anime(90,'Anime watched',0),anime(91,'The Skybound Atlas',0),anime(92,'Night Market Signals',2),anime(93,'Draw the Horizon',1)]})});
      }
      return route.abort();
    });
    await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')();('+function(){
      const f=window.__stremioFixture,host=window.aiostreamsApp,send=host.send.bind(host);
      const mark=(mediaType,itemId,title,completed=true,updatedAt=Date.now())=>({updatedAt,progress:{
        itemId,mediaType,title,videoId:itemId,episodeTitle:null,positionMs:completed?120000:1000,durationMs:120000,completed}});
      f.profiles[0].collections={favorites:[],queue:[]};
      f.profiles[0].history=[
        mark('movie','tt41','Movie watched',true,1),
        mark('series','tt61','Series watched',true,2),
        mark('anime','mal:90','Anime watched',true,3),
        mark('movie','tt43','A film still in progress',false,4),
      ];
      f.tasteRequests=[];
      f.finishAnother=()=>f.profiles[0].history.unshift(mark('movie','tt42','More recent film'));
      host.send=message=>{
        const request=message.action?.action;
        if(message.type==='stremio-request'&&(request?.kind==='tmdb-title'||request?.kind==='mal-anime-list')){
          const tag=(mediaType,id,name,imdbId,poster=0)=>({id:'tmdb:'+(mediaType==='series'?'tv':'movie')+':'+id,tmdbId:id,mediaType,name,imdbId,
            poster:'https://image.tmdb.org/t/p/w500/taste-'+poster+'.webp',releaseInfo:'2025'});
          if(request.kind==='tmdb-title'&&document.querySelector('[data-ui="watch-taste"]:not([hidden])')) f.tasteRequests.push(request.itemId);
          const item=request.itemId==='tt61'?{...tag('series',61,'Series watched','tt61',2),related:[tag('series',62,'Room at the Edge','tt62',2),tag('series',63,'Found in the Static','tt63',0),tag('series',64,'The Glass Station','tt64',1)]}
            :['tt44','tmdb:movie:44'].includes(request.itemId)?tag('movie',44,'The Amber Hour','tt44',1)
            :request.itemId==='tt42'?{...tag('movie',42,'More recent film','tt42',1),related:[tag('movie',45,'Cloud Harbour','tt45',1)]}
            :{...tag('movie',41,'Movie watched','tt41',1),related:[tag('movie',43,'A film still in progress','tt43'),tag('movie',44,'The Amber Hour','tt44',1),tag('movie',46,'Another Tide','tt46',2),tag('movie',47,'Echoes Through Glass','tt47',0)]};
          queueMicrotask(()=>f.emitPlayer({type:'stremio-result',request:message.request,error:null,data:{
            profileId:message.action.profileId,...(request.kind==='mal-anime-list'?{entries:[],matches:[]}:{item}),
          }}));
          return;
        }
        return send(message);
      };
    }.toString()+')();'});
    await page.goto(origin);
    await page.getByRole('button',{name:'Movies & TV',exact:true}).first().click();
    const watch=page.locator('[data-page="direct-watch"]');
    await watch.locator('[data-ui="watch-profile-picker"]').locator('[data-profile-id="1"]').click();
    const hub=watch.locator('[data-ui="watch-hub-picker"]');
    await hub.locator('[data-watch-destination="standalone"]').click();
    await hub.getByRole('button',{name:'Continue',exact:true}).click();
    const nav=watch.getByRole('navigation',{name:'Watch navigation'});
    await nav.getByRole('button',{name:'Your Taste',exact:true}).press('Enter');
    const taste=watch.locator('[data-ui="watch-taste"]');
    await taste.getByRole('button',{name:'The Skybound Atlas',exact:true}).waitFor();
    await taste.getByRole('button',{name:'Room at the Edge',exact:true}).waitFor();
    await taste.getByRole('button',{name:'The Amber Hour',exact:true}).waitFor();
    assert.equal(await taste.getByRole('button',{name:'A film still in progress',exact:true}).count(),0);
    assert.deepEqual((await page.evaluate(()=>window.__stremioFixture.tasteRequests)).sort(),['tt41','tt61']);
    for(const width of [2048,440]){
      await page.setViewportSize({width,height:width===2048?1124:900});
      const gutters=await taste.evaluate(element=>({
        overflow:element.scrollWidth-element.clientWidth,
        inset:element.getBoundingClientRect().left-element.closest('main').getBoundingClientRect().left,
      }));
      assert.ok(gutters.overflow<=1&&gutters.inset>0,'Taste has a readable content gutter with no horizontal page overflow');
      const heading=watch.getByRole('heading',{name:'Your Taste',exact:true});
      const headingBox=await heading.boundingBox(),nativeControls=page.locator('[data-ui="desktop-window-controls"]');
      const controls=await nativeControls.count()?await nativeControls.first().boundingBox():null;
      assert.ok(headingBox?.height,'Taste title remains visible');
      if(controls)assert.ok(headingBox.y>=controls.y+controls.height-1||headingBox.x+headingBox.width<=controls.x,'Taste heading clears native controls');
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-your-taste-'+width+'.png'),animations:'disabled'});
    }
    await taste.getByRole('button',{name:'The Amber Hour',exact:true}).press('Enter');
    await watch.getByRole('button',{name:'Close title',exact:true}).click();
    await taste.getByRole('button',{name:'The Amber Hour',exact:true}).waitFor();
    await nav.getByRole('button',{name:'Queue',exact:true}).click();
    await page.evaluate(()=>window.__stremioFixture.finishAnother());
    await nav.getByRole('button',{name:'Your Taste',exact:true}).click();
    await taste.getByRole('button',{name:'Cloud Harbour',exact:true}).waitFor();
    await taste.getByText('Because you watched More recent film',{exact:true}).waitFor();
    assert.equal(await taste.getByRole('button',{name:'The Amber Hour',exact:true}).count(),0);
    assert.notEqual(await page.evaluate(()=>window.__stremioFixture.tasteRequests.indexOf('tt42')),-1);
    assert.ok(!remote.some(url=>url.includes('nvidia.com')));
    assert.ok((await page.evaluate(()=>window.__stremioFixture.profiles[0].collections.queue)).length===0,'Taste never changes Queue');
  }finally{await page.close();}
}
