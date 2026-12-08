import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifyAsianDramaBrowser({browser,origin,installDesktopFixture,screenshotDir}){
  const page=await browser.newPage({viewport:{width:1440,height:900},locale:'en-GB'});
  page.setDefaultTimeout(15_000);
  try{
    await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
    const art=await readFile(new URL('../public/design/shared/hero-neon.webp',import.meta.url));
    await page.route('https://image.tmdb.org/t/p/w500/drama-fixture.webp',route=>route.fulfill({contentType:'image/webp',body:art}));
    await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')();('+function(){
      const f=window.__stremioFixture,host=window.aiostreamsApp,send=host.send.bind(host);
      f.boardFixture=true;f.dramaCalls=[];
      localStorage.setItem('tsugi.landscape.local-only','true');
      f.profiles[0].sources=[{sourceId:102,enabled:true,manifest:{id:'fixture.102',name:'Drama stream fixture',version:'1.0.0',resources:['stream'],configurable:false,configurationRequired:false,p2p:false,adult:false,catalogs:[]}}];
      host.send=message=>{
        const scoped=message.action,action=scoped?.action;
        if(message.type!=='stremio-request'||scoped?.kind!=='profile-request'||action?.kind!=='tmdb-asian-drama')return send(message);
        const {originCountry,page}=action,profileId=scoped.profileId;
        f.dramaCalls.push({profileId,originCountry,page});
        const entry=(id,name,originalName,originalLanguage,country=originCountry)=>({id:'tmdb:tv:'+id,mediaType:'series',originCountry:country,name,originalName,originalLanguage,poster:'https://image.tmdb.org/t/p/w500/drama-fixture.webp',releaseInfo:'2026'});
        const data=(items,nextPage=null)=>({profileId,originCountry,page,items,nextPage});
        const respond=(data,error=null)=>queueMicrotask(()=>f.emitPlayer({type:'stremio-result',request:message.request,data,error}));
        if(originCountry==='JP'){
          f.releaseDrama=()=>respond(data([entry(778,'Late Japanese drama','原題','ja')]));
          return;
        }
        if(originCountry==='TH')return respond(null,'tmdb-auth');
        if(originCountry==='HK')return respond(data([entry(770,'Hong Kong drama','原題','zh')]));
        if(originCountry==='KR'&&page===1)return respond(data([
          entry(90062,'Spotlight series three','드라마','ko'),
          entry(177,'Spotlight series three','原題','ja'),
          entry(788,'Wrong country','原題','ko','TW'),
        ],2));
        if(originCountry==='KR'&&page===2)return respond(data([entry(90062,'Duplicate page title','드라마','ko'),entry(179,'Second page drama','제목','ko')]));
        return respond(data([]));
      };
    }.toString()+')();'});
    await page.goto(origin);
    await page.getByRole('button',{name:'Movies & TV',exact:true}).first().click();
    const watch=page.locator('[data-page="direct-watch"]');
    await watch.locator('[data-ui="watch-profile-picker"]').getByRole('button',{name:/^Default 1 addon/}).click();
    const hub=watch.locator('[data-ui="watch-hub-picker"]');
    await hub.locator('[data-watch-destination="standalone"]').click();
    await hub.getByRole('button',{name:'Continue',exact:true}).click();
    await watch.getByRole('navigation',{name:'Watch navigation'}).getByRole('button',{name:'Asian Drama',exact:true}).click();
    const collection=watch.locator('[data-ui="watch-asian-drama"]');
    const card=collection.locator('[data-tmdb-id="tmdb:tv:90062"]').getByRole('button',{name:'Spotlight series three',exact:true});
    await card.waitFor();
    assert.equal(await collection.getByRole('button',{name:'Spotlight series three',exact:true}).count(),2,'same title may have two canonical series IDs');
    assert.equal(await collection.getByRole('button',{name:'Wrong country',exact:true}).count(),0);
    assert.ok(await collection.getByText('Original language: Japanese',{exact:true}).isVisible(),'original language stays distinct from the South Korea production filter');
    await collection.getByRole('button',{name:'Load more dramas',exact:true}).click();
    await collection.getByRole('button',{name:'Second page drama',exact:true}).waitFor();
    assert.equal(await collection.getByRole('button',{name:'Duplicate page title',exact:true}).count(),0);
    const filter=collection.getByRole('searchbox',{name:'Filter loaded titles'});
    await filter.fill('드라마');
    assert.equal(await collection.locator('[data-tmdb-id]').count(),1,'filter matches original-language titles');
    await card.click();
    const details=watch.locator('[data-ui="watch-item-details"]');
    const episode=details.locator('[data-video-id="tt90062:1:1"]');
    await episode.waitFor();
    assert.ok(await page.evaluate(()=>window.__stremioFixture.calls.some(c=>c.kind==='profile-request'&&c.profileId===1&&c.action.kind==='tmdb-identity'&&c.action.itemId==='tmdb:tv:90062')));
    assert.equal(await page.evaluate(()=>window.__stremioFixture.calls.some(c=>c.action?.kind==='begin-stream-options')),false,'opening a title never offers an invented stream');
    await episode.click();
    const streams=page.locator('[data-ui="watch-stream-groups"]');
    await streams.getByRole('button',{name:'Play',exact:true}).first().waitFor();
    assert.ok(await page.evaluate(()=>window.__stremioFixture.calls.some(c=>c.kind==='profile-request'&&c.profileId===1&&c.action.kind==='begin-stream-options'&&c.action.videoId==='tt90062:1:1')));
    await page.keyboard.press('Escape');
    await streams.waitFor({state:'detached'});
    await watch.getByRole('button',{name:'Close title',exact:true}).click();
    assert.equal(await filter.inputValue(),'드라마');
    await page.waitForFunction(()=>document.activeElement?.closest('[data-tmdb-id]')?.getAttribute('data-tmdb-id')==='tmdb:tv:90062');
    const region=collection.getByRole('group',{name:'Production region'});
    await region.getByRole('button',{name:'Japan',exact:true}).click();
    await page.waitForFunction(()=>window.__stremioFixture.releaseDrama);
    await region.getByRole('button',{name:'Hong Kong',exact:true}).click();
    await collection.getByRole('button',{name:'Hong Kong drama',exact:true}).waitFor();
    await page.evaluate(()=>window.__stremioFixture.releaseDrama());
    assert.equal(await collection.getByRole('button',{name:'Late Japanese drama',exact:true}).count(),0,'late region results cannot replace the current one');
    await page.setViewportSize({width:390,height:844});
    assert.ok(await collection.evaluate(node=>node.scrollWidth<=node.clientWidth),'region rail should wrap on compact window');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-asian-drama.png'),animations:'disabled'});
    await region.getByRole('button',{name:'Thailand',exact:true}).click();
    await collection.getByRole('button',{name:'Open TMDB settings',exact:true}).click();
    await watch.locator('[data-watch-pane="tmdb"]').waitFor();
    await watch.getByRole('button',{name:'Back to streaming hub',exact:true}).click();
    await collection.getByRole('button',{name:'Spotlight series three',exact:true}).first().waitFor();
    assert.ok((await page.evaluate(()=>window.__stremioFixture.dramaCalls)).every(call=>call.profileId===1));
    console.log('PASS: Asian Drama validates regional identity and keeps exact episode playback in the normal Watch selector.');
    const externalVideoRequests=[];
    page.on('request',req=>{if(/(^|\.)(youtube\.com|youtu\.be)$/.test(new URL(req.url()).hostname)) externalVideoRequests.push(req.url());});
    const nav=watch.getByRole('navigation',{name:'Watch navigation'});
    await nav.getByRole('button',{name:'AMVs',exact:true}).click();
    const amv=watch.locator('[data-ui="watch-amv-library"]');
    await amv.getByText('No AMVs saved yet.',{exact:true}).waitFor();
    await amv.getByRole('button',{name:'Add video',exact:true}).click();
    await amv.getByLabel('YouTube video link').fill('https://youtu.be/abcdefghijk?si=discard-this');
    await amv.getByLabel('Video title').fill('Fixture video');
    await amv.getByLabel('Creator').fill('Fixture editor');
    await amv.getByLabel('Anime (optional)').fill('Fixture Anime');
    await amv.getByRole('button',{name:'Save video',exact:true}).click();
    const link=amv.getByRole('link',{name:'Open on YouTube: Fixture video',exact:true});
    await link.waitFor();
    assert.equal(await link.getAttribute('href'),'https://www.youtube.com/watch?v=abcdefghijk');
    assert.ok(await amv.evaluate(el=>el.clientWidth+1>=el.scrollWidth),'AMV fits the compact Watch workspace');
    await nav.getByRole('button',{name:'Asian Drama',exact:true}).click();
    await collection.waitFor();
    await nav.getByRole('button',{name:'AMVs',exact:true}).click();
    await link.waitFor();
    assert.deepEqual(externalVideoRequests, [], 'browsing/saving AMVs does not contact YouTube');
    console.log('PASS: the Watch AMV destination saves and reopens an attributed canonical source without network playback.');
  }finally{await page.close();}
}
