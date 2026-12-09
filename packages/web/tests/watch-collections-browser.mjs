import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifyWatchCollectionsBrowser({browser,origin,installDesktopFixture,screenshotDir}){
  const page=await browser.newPage({viewport:{width:2048,height:1124},locale:'en-GB'});
  page.setDefaultTimeout(15_000);
  const localPoster='https://image.tmdb.org/t/p/w500/cached-portrait.webp';
  const uncached='https://image.tmdb.org/t/p/w500/uncached-portrait.webp';
  const savedPoster=await readFile(new URL('../public/design/shared/hero-neon.webp',import.meta.url));
  const remoteHistoryReads=[];
  try{
    await page.route('**/*',route=>{
      const url=route.request().url();
      if(url.startsWith(origin+'/'))return route.continue();
      if(url===localPoster)return route.fulfill({contentType:'image/webp',headers:{'access-control-allow-origin':'*'},body:savedPoster});
      if(url===uncached)remoteHistoryReads.push(url);
      return route.abort();
    });
    await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')();('+function(){
      const f=window.__stremioFixture,host=window.aiostreamsApp,send=host.send.bind(host);
      const poster='https://image.tmdb.org/t/p/w500/cached-portrait.webp';
      const noPoster='https://image.tmdb.org/t/p/w500/uncached-portrait.webp';
      f.profiles[0].sources=[{sourceId:7,enabled:true,manifest:{id:'fixture.watch',name:'Watch fixture',version:'1.0.0',resources:['stream'],configurable:false,configurationRequired:false,p2p:false,adult:false,catalogs:[]}}];
      const film={id:'tt123',mediaType:'movie',name:'Fixture movie',poster};
      const peer={id:'tt456',mediaType:'movie',name:'Neighbor movie',poster};
      f.profiles[0].collections={favorites:[film,peer],queue:[film]};
      const progress=(episodeTitle,videoId,positionMs,completed)=>({updatedAt:Date.now(),progress:{mediaType:'series',itemId:'tt111',videoId,title:'Fixture series',episodeTitle,positionMs,durationMs:120000,completed}});
      f.profiles[0].history=[
        progress('Second chapter','tt111:1:2',45000,false),
        progress('First chapter','tt111:1:1',120000,true),
      ];
      localStorage.setItem('tsugi-watch-artwork-v2:1',JSON.stringify({
        [JSON.stringify(['series','tt111','tt111:1:2'])]:[poster],
        [JSON.stringify(['series','tt111','tt111:1:1'])]:[noPoster],
      }));
      host.send=message=>{
        if(message.type==='stremio-request'&&message.action?.action?.kind==='watch-history'&&f.holdLocalHistory){
          f.holdLocalHistory=false;
          f.releaseLocalHistory=fail=>fail
            ?f.emitPlayer({type:'stremio-result',request:message.request,data:null,error:'profile-store'})
            :send(message);
          return;
        }
        return send(message);
      };
    }.toString()+')();' });
    await page.goto(origin);
    await page.getByRole('button',{name:'Movies & TV',exact:true}).first().click();
    const watch=page.locator('[data-page="direct-watch"]');
    await watch.locator('[data-ui="watch-profile-picker"]').getByRole('button',{name:/^Default 1 addon/}).click();
    const hub=watch.locator('[data-ui="watch-hub-picker"]');
    await hub.locator('[data-watch-destination="standalone"]').click();
    await hub.getByRole('button',{name:'Continue',exact:true}).click();
    const nav=watch.getByRole('navigation',{name:'Watch navigation'});
    const collections=watch.locator('[data-ui="watch-collection"]');
    const history=watch.locator('[data-ui="watch-history"]');
    let desktopPosterWidth;
    const verifyHeading=async name=>{
      const heading=watch.getByRole('heading',{name,exact:true});
      await heading.waitFor();
      assert.equal(await heading.count(),1);
      assert.equal(await heading.evaluate(el=>{
        const color=document.createElement('span');color.style.color='var(--tsugi-accent)';el.append(color);
        const match=getComputedStyle(el).color===getComputedStyle(color).color;color.remove();return match;
      }),true,'a single primary heading follows the active accent');
    };
    const geometry=async (section,title,removeLabel,compact=false)=>{
      const poster=section.getByRole('button',{name:title,exact:true}).locator('[data-ui="poster-card-image"]');
      const badge=section.getByRole('button',{name:removeLabel,exact:true});
      await poster.waitFor();
      const p=await poster.boundingBox(),b=await badge.boundingBox();
      assert.ok(p&&b&&b.x>p.x&&b.y>p.y&&b.x+b.width<=p.x+p.width&&b.y+b.height<=p.y+p.height);
      assert.ok(b.width>=24&&b.width<=36&&b.height>=24&&b.height<=36,'close target is a small badge inside the art');
      assert.ok(Math.abs(p.height-p.width*1.5)<=2,'retain true 2:3 portrait art');
      if(!compact){
        assert.ok(p.width>=176,'posters are larger than the previous 150px tracks');
        if(desktopPosterWidth===undefined)desktopPosterWidth=p.width;
        else assert.ok(Math.abs(p.width-desktopPosterWidth)<=1,'same poster scale in all three panes');
      }else assert.ok(await section.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'compact grid does not overflow');
    };
    await nav.getByRole('button',{name:'Favorites',exact:true}).click();
    await verifyHeading('Favorites');
    await geometry(collections,'Fixture movie','Remove Fixture movie from favorites');
    const film=collections.getByRole('button',{name:'Fixture movie',exact:true});
    await film.click();
    await watch.getByRole('button',{name:'Close title',exact:true}).click();
    await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Fixture movie');
    await page.waitForFunction(()=>{const a=document.querySelector('[data-ui="watch-collection"] [data-ui="artwork"]');return a&&(a instanceof HTMLImageElement?a.complete&&a.naturalWidth>0:a.width>0);});
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-favorites-cards.png'),animations:'disabled'});
    await collections.getByRole('button',{name:'Remove Fixture movie from favorites',exact:true}).press('Enter');
    await film.waitFor({state:'detached'});
    await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Neighbor movie');

    await nav.getByRole('button',{name:'Queue',exact:true}).click();
    await verifyHeading('Your queue');
    await geometry(collections,'Fixture movie','Remove Fixture movie from queue');
    assert.equal(await collections.getByRole('button',{name:'Neighbor movie',exact:true}).count(),0);
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-queue-cards.png'),animations:'disabled'});

    // Populate real artwork IndexedDB through the same format as the client.
    // The test route never serves an uncached history poster.
    await page.evaluate(async (data)=>{
      const blob=new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'image/webp'});
      await new Promise((resolve,reject)=>{
        const request=indexedDB.open('aiostreams-web-cache',1);
        request.onupgradeneeded=()=>{
          const entries=request.result.createObjectStore('entries',{keyPath:'id'});
          entries.createIndex('category','category');entries.createIndex('scope','scope');
          request.result.createObjectStore('bodies',{keyPath:'id'});
        };
        request.onerror=()=>reject(request.error);
        request.onsuccess=()=>{
          const db=request.result,tx=db.transaction(['entries','bodies'],'readwrite');
          const id='https://image.tmdb.org/t/p/w500/cached-portrait.webp';
          tx.objectStore('entries').put({id,category:'artwork',scope:'',size:blob.size,usedAt:Date.now()});
          tx.objectStore('bodies').put({id,type:'image/webp',blob});
          tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>{db.close();reject(tx.error);};
        };
      });
    },savedPoster.toString('base64'));

    await page.evaluate(()=>{window.__stremioFixture.holdLocalHistory=true;});
    await nav.getByRole('button',{name:'Watch history',exact:true}).click();
    await verifyHeading('Watch history');
    await history.getByRole('status').filter({hasText:'Loading your watch history…'}).waitFor();
    await page.waitForFunction(()=>window.__stremioFixture.releaseLocalHistory);
    await page.evaluate(()=>window.__stremioFixture.releaseLocalHistory(true));
    await history.getByRole('alert').filter({hasText:'Watch history couldn’t be loaded.'}).waitFor();
    await history.getByRole('button',{name:'Try again',exact:true}).click();
    const episode='Fixture series: Second chapter';
    await geometry(history,episode,'Remove '+episode+' from history');
    assert.equal(await history.getByText('00:00:45 / 00:02:00',{exact:true}).count(),1);
    assert.equal(await history.getByText('Completed',{exact:true}).count(),1);
    await page.waitForFunction(()=>document.querySelector('[data-ui="watch-history"] img[data-ui="artwork"]')?.naturalWidth>0);
    assert.ok(await history.locator('img[data-ui="artwork"]').getAttribute('src').then(src=>src.startsWith('blob:')));
    assert.equal(remoteHistoryReads.length,0,'cache misses do not contact artwork hosts');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-history-cards.png'),animations:'disabled'});
    await page.setViewportSize({width:390,height:780});
    await geometry(history,episode,'Remove '+episode+' from history',true);
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-history-cards-compact.png'),animations:'disabled'});
    const remove=history.getByRole('button',{name:'Remove '+episode+' from history',exact:true});
    await remove.press('Enter');
    await page.getByRole('menuitem',{name:'Confirm removal',exact:true}).waitFor();
    await page.keyboard.press('Escape');
    await remove.waitFor();
    assert.equal(await page.evaluate(()=>window.__stremioFixture.profiles[0].history.length),2,'dismissing the badge confirmation preserves history');
    await remove.press('Enter');
    await page.getByRole('menuitem',{name:'Confirm removal',exact:true}).click();
    await remove.waitFor({state:'detached'});
    assert.deepEqual(await page.evaluate(()=>window.__stremioFixture.profiles[0].history.map(({progress:p})=>p.videoId)),['tt111:1:1'],'removal is exact to the saved video, not the series name');
    await nav.getByRole('button',{name:'Queue',exact:true}).click();
    await collections.getByRole('button',{name:'Remove Fixture movie from queue',exact:true}).click();
    await collections.getByText('Add movies and series to watch next from their details page.',{exact:true}).waitFor();
    console.log('PASS: Watch collection headings, compact poster controls, history auto-load/error/retry, local artwork, exact removal and keyboard focus.');
  }finally{await page.close();}
}
