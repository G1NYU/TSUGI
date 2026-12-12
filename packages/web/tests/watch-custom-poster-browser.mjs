import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifyWatchCustomPosterBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  const page=await browser.newPage({viewport:{width:1440,height:940},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(13_000);
  const art=await readFile(new URL('../public/design/shared/hero-train.webp',import.meta.url));
  const config='https://postersplus.cc/trending/cfg-'+Buffer.from('tg=low&mdblist_key=fixture-private-poster','ascii').toString('base64url')+'/manifest.json';
  const anime={mal_id:56000,title:'Custom poster anime fixture',type:'TV',year:2026,season:'fall',rating:'PG-13 - Teens 13 or older',
    airing:true,score:8.5,genres:[{name:'Fantasy'}],synopsis:'Synthetic anime entry.',images:{jpg:{image_url:'https://cdn.myanimelist.net/images/anime/7/56000.jpg'}}};
  const missing=[];
  let failLandscape=false;
  try{
    await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${installStremioFixture.toString()})(false);
      localStorage.setItem('tsugi-onboarding-complete-v1','true');
      localStorage.setItem('tsugi-startup-area-v1','"auto"');
      localStorage.setItem('tsugi-remembered-watch-profile-v1','1');
      localStorage.setItem('tsugi-streaming-destination-v1','"home"');
      localStorage.setItem('tsugi.landscape.local-only','true');
      const f=window.__stremioFixture,host=window.aiostreamsApp,send=host.send.bind(host);
      f.boardFixture=true;
      f.profiles[0].sources=[{sourceId:102,enabled:true,manifest:{id:'fixture.102',name:'Fixture streaming source',version:'1.0.0',resources:['stream'],catalogs:[],configurable:false,configurationRequired:false,p2p:false,adult:false}}];
      host.send=message=>{
        const scope=message.action,action=scope?.action;
        if(message.type==='stremio-request'&&scope?.kind==='profile-request'){
          const sendResult=(data,error=null)=>queueMicrotask(()=>f.emitPlayer({type:'stremio-result',request:message.request,data:data===null?null:{...data,profileId:scope.profileId},error}));
          if(action?.kind==='poster-pattern-save'&&action.pattern===${JSON.stringify(config)}){
            f.profiles[0].posterPattern='fixture';f.profiles[0].posterRevision=(f.profiles[0].posterRevision??0)+1;
            f.posterImport=action.pattern===${JSON.stringify(config)};return sendResult({configured:true});
          }
          if(action?.kind==='tmdb-asian-drama'){
            const {originCountry,page}=action;
            return sendResult({profileId:scope.profileId,originCountry,page,nextPage:null,items:[{id:'tmdb:tv:'+ (originCountry==='KR'?90062:90021),mediaType:'series',originCountry,name:originCountry==='KR'?'Korean poster fixture':'Drama fixture '+originCountry,originalLanguage:'ko',genreIds:[18],poster:'https://image.tmdb.org/t/p/w500/drama-fixture.webp',background:'https://image.tmdb.org/t/p/w1280/drama-fixture.webp',releaseInfo:'2026-03-15'}]});
          }
        }
        return send(message);
      };`});
    await page.route('**/*',route=>{
      const url=new URL(route.request().url()),headers={'access-control-allow-origin':'*'};
      if(url.origin===origin)return route.continue();
      if(url.hostname==='tsugi-addon-art.localhost'){
        assert.ok(/^\/poster\/[a-f0-9]{32}\//.test(url.pathname));
        assert.equal(url.search,'','capability requests contain no private configuration');
        if(failLandscape&&url.pathname.endsWith('/landscape')){missing.push(url.pathname);return route.fulfill({status:404});}
        return route.fulfill({contentType:'image/webp',headers,body:art});
      }
      if(url.hostname==='api.tenrai.org')return route.fulfill({headers,json:{data:[anime],pagination:{has_next_page:false}}});
      if(url.hostname==='api.tvmaze.com'){
        const show={id:1,name:'Series poster fixture',url:'https://www.tvmaze.com/shows/1',type:'Scripted',language:'English',genres:['Drama'],status:'Running',premiered:'2026-01-01',rating:{average:8},externals:{imdb:'tt0167260'},image:{medium:'https://image.tmdb.org/t/p/w500/series-fixture.webp',original:'https://image.tmdb.org/t/p/w1280/series-fixture.webp'}};
        return route.fulfill({headers,json:url.pathname.includes('/schedule')?[{id:2,show,_embedded:{show}}]:[show]});
      }
      if(['image.tmdb.org','cdn.myanimelist.net','images.metahub.space'].includes(url.hostname))
        return route.fulfill({contentType:'image/webp',headers,body:art});
      return route.abort();
    });
    await page.goto(origin);
    const watch=page.locator('[data-page="direct-watch"]'),rail=watch.locator('[data-ui="watch-hub-navigation"]');
    const select=label=>rail.getByRole('button',{name:label,exact:true}).click();
    const settings=async()=>{
      await watch.locator('[data-ui="watch-rail-actions"]').getByRole('button',{name:'Settings',exact:true}).click();
      await watch.locator('[data-ui="watch-settings-navigation"]').getByRole('button',{name:'Artwork',exact:true}).click();
      return watch.locator('[data-ui="watch-poster-settings"]');
    };
    const artwork=await settings();
    const input=artwork.getByLabel('Custom poster URL pattern',{exact:true});
    await input.fill('https://fixture.invalid/catalog/manifest.json');
    await artwork.getByRole('button',{name:'Save poster preference'}).click();
    await artwork.getByRole('alert').getByText(/Other addon manifests belong in Add-ons/).waitFor();
    await input.fill(config);
    await artwork.getByRole('button',{name:'Save poster preference'}).click();
    await artwork.getByText('Custom posters enabled for this profile.',{exact:true}).waitFor();
    assert.equal(await input.inputValue(),'');
    assert.ok(await page.evaluate(()=>window.__stremioFixture.posterImport===true));
    assert.ok(await page.evaluate(value=>!JSON.stringify(localStorage).includes(value),config));
    const check=artwork.getByRole('checkbox',{name:'Show MAL rating badges on posters'});
    assert.ok(await check.isChecked());
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-artwork-provider-and-rating.png'),animations:'disabled'});
    await page.setViewportSize({width:480,height:550});
    await check.scrollIntoViewIfNeeded();
    assert.ok(await artwork.evaluate(node=>node.scrollWidth<=node.clientWidth+1),'artwork form fits the minimum desktop width');
    await check.focus();
    await page.keyboard.press('Space');
    assert.equal(await check.isChecked(),false,'MAL badge switch works with the keyboard');
    await page.keyboard.press('Space');
    assert.ok(await check.isChecked());
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-artwork-compact.png'),animations:'disabled'});
    await page.setViewportSize({width:1440,height:940});

    const assertCustom=async(card,identity,landscape=false)=>{
      await card.scrollIntoViewIfNeeded();
      const image=card.locator('img[src*="tsugi-addon-art.localhost/poster/"]').first();
      await image.waitFor();
      await image.evaluate(img=>img.decode());
      const src=await image.getAttribute('src');
      assert.ok(src.includes(identity),src);
      assert.equal(src.endsWith('/landscape'),landscape);
    };
    await select('Home');
    const home=watch.locator('[data-home-spotlight="movie"] [data-ui="poster-card"]').filter({hasText:'Fixture franchise sequel'}).first();
    await assertCustom(home,'tmdb:movie:90008',true);
    assert.equal(await watch.locator('.tsugi-home-featured img[src*="tsugi-addon-art"]').count(),0,'full-bleed Home hero is not replaced');
    await select('Discover');
    const discover=watch.locator('.tsugi-discover-tile').filter({hasText:'Series poster fixture'}).first();
    await assertCustom(discover,'tt0167260',true);
    await select('Anime Hub');
    const rank=watch.locator('[data-ui="anime-ranked"] .tsugi-anime-rank-card').first();
    await rank.locator('.tsugi-anime-rank-score').waitFor();
    await assertCustom(rank,'mal:56000');
    await (await settings()).getByRole('checkbox',{name:'Show MAL rating badges on posters'}).uncheck();
    await select('Anime Hub');
    await rank.waitFor();
    assert.equal(await rank.locator('.tsugi-anime-rank-score').count(),0);
    assert.ok(await watch.locator('.tsugi-anime-hero-meta [data-provider="mal"], .tsugi-anime-hero-meta .tsugi-anime-stats').count()>0,'hero rating is separate');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-custom-poster-no-mal-badge.png'),animations:'disabled'});
    await select('Asian Drama');
    const drama=watch.locator('[data-ui="watch-asian-drama-grid"] [data-ui="poster-card"]').filter({hasText:'Korean poster fixture'}).first();
    await assertCustom(drama,'tmdb:tv:90062');
    failLandscape=true;
    await settings();
    await input.fill(config);
    await artwork.getByRole('button',{name:'Save poster preference'}).click();
    await artwork.getByText('Custom posters enabled for this profile.',{exact:true}).waitFor();
    await page.waitForFunction(()=>window.__stremioFixture.profiles[0].posterRevision===2);
    assert.equal(await check.isChecked(),false,'MAL setting stays off when saving another poster preset');
    await select('Home');
    await home.scrollIntoViewIfNeeded();
    await page.waitForFunction(()=>{
      const card=document.querySelector('[data-home-spotlight="movie"] [aria-label="Fixture franchise sequel"]');
      const image=card?.querySelector('[data-ui="artwork"]');
      return image&&getComputedStyle(image).opacity==='1'&&!image.getAttribute('src')?.includes('tsugi-addon-art')&&
        (image instanceof HTMLImageElement?image.complete&&image.naturalWidth>0:image instanceof HTMLCanvasElement&&image.width>0);
    });
    assert.ok(missing.some(path=>path.includes('/tmdb:movie:90008/')&&path.endsWith('/landscape')));
    await settings();
    await input.fill('https://btttr.cc/poster/imdb/poster-default/{imdb_id}.jpg');
    await artwork.getByRole('button',{name:'Save poster preference'}).click();
    await page.waitForFunction(()=>window.__stremioFixture.profiles[0].posterRevision===3);
    await page.waitForFunction(()=>document.querySelector('[aria-label="Custom poster URL pattern"]')?.value==='');
    await select('Discover');
    await watch.getByRole('group',{name:'Catalogue layout',exact:true}).getByRole('button',{name:'Posters',exact:true}).click();
    const discoverCard=watch.locator('[data-layout="poster"] [data-ui="poster-card"]').filter({hasText:'Series poster fixture'}).first();
    await assertCustom(discoverCard,'tt0167260');
    console.log('PASS: protected manifest and image template, custom art in Home/Discover/Anime/Drama, fallback and optional MAL badges.');
  }catch(error){
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'poster-test-failure.png'),animations:'disabled'}).catch(()=>{});
    throw error;
  }finally{await page.close();}
}
