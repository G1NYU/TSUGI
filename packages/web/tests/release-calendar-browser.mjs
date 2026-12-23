import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

// A labelled, deterministic TVmaze-shaped fixture. This checks calendar layout
// and interactions without claiming a particular title airs on the test date.
export async function verifyReleaseCalendarBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  const page=await browser.newPage({viewport:{width:2560,height:1440},deviceScaleFactor:1,locale:'en-BE'});
  page.setDefaultTimeout(18000);
  page.on('pageerror',error=>console.log('CALENDAR_PAGE_ERROR',error.message));
  try{
    const pictures=await Promise.all(['watch/desk-movies','watch/desk-aio','watch/desk-anime','shared/hero-train','shared/hero-neon','launch/world-video','stories/night-train','launch/personalization-autumn','launch/personalization-room','watch/watch-taste-waterfront']
      .map(asset=>readFile(new URL('../public/design/'+asset+'.webp',import.meta.url))));
    const codes=['US','GB','CA','AU','web'];
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin===origin)return route.continue();
      if(url.hostname==='static.tvmaze.com'||url.hostname==='image.tmdb.org'){
        const hash=[...url.pathname].reduce((sum,c)=>sum+c.charCodeAt(0),0);
        return route.fulfill({contentType:'image/webp',body:pictures[hash%pictures.length],headers:{'access-control-allow-origin':'*'}});
      }
      if(url.hostname==='api.tvmaze.com'){
        const date=url.searchParams.get('date')||'2026-12-23';
        const code=url.searchParams.get('country')||'web', idx=codes.indexOf(code);
        if(idx<0||!url.pathname.startsWith('/schedule'))return route.fulfill({json:[],headers:{'access-control-allow-origin':'*'}});
        const names=[
          ['After the rain','The night shift','An open door','Beyond the station','Signal fire','The winding road','The good hour','City lights'],
          ['Westward','House on the coast','The long weekend','Silver street','Northern skies','Winter garden','Open waters','Crossing'],
          ['First light','Lakeside','Lost and found','The second mile','Paper planes','Quiet harbor','The outpost','The northern line'],
          ['The last train','Salt and stone','Blue coastline','Southern horizon','Starlight road','The good neighbor','Edge of summer','Night watch'],
          ['Distant signal','Waves','The midnight diner','Neon city','The lighthouse','The bridge','Echo chamber','Between worlds'],
        ][idx];
        const region={US:'America/New_York',GB:'Europe/London',CA:'America/Toronto',AU:'Australia/Sydney',web:'UTC'}[code];
        const rows=names.map((name,i)=>{
          const id=71000+idx*100+i;
          const show={id,name,type:'Scripted',genres:['Drama'],externals:{imdb:'tt'+id},image:{medium:'https://static.tvmaze.com/uploads/images/medium_portrait/1/'+id+'.jpg'},premiered:'2025-01-01',
            ...(code==='web'?{webChannel:{name:'Demo streaming',country:{timezone:region}}}:{network:{name:'Demo '+code,country:{code,timezone:region}}})};
          return {id:id+100000,name:'Fixture episode '+String(i+1),season:2,number:i+1,airdate:date,airtime:'20:00',airstamp:date+'T20:00:00+00:00',runtime:48,...(code==='web'?{_embedded:{show}}:{show})};
        });
        if(code==='US'){const original=rows[0];rows.push({...original,id:original.id+700000,number:12,name:'Fixture encore'});}
        return route.fulfill({json:rows,headers:{'access-control-allow-origin':'*'}});
      }
      return route.abort();
    });
    await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')(false);('+function(){
      const f=window.__stremioFixture;
      localStorage.setItem('tsugi-onboarding-complete-v1','true');
      localStorage.setItem('tsugi-startup-area-v1','"welcome"');
      f.boardFixture=true; f.homeProviderFixture=true;
      f.profiles[0].watchSetup={tmdbConnected:true,accountProvider:null};
      f.profiles[0].sources=[{sourceId:102,enabled:true,manifest:{
        id:'fixture.combined',name:'Connected movie and series addon',version:'1.0.0',resources:['catalog','stream'],
        configurable:false,configurationRequired:false,p2p:false,adult:false,
        catalogs:[{id:'films',name:'Addon catalogue',mediaType:'movie',extras:[]}],
      }}];
    }.toString()+')();'});
    await page.goto(origin);
    await page.getByRole('button',{name:'Movies & TV',exact:true}).first().click();
    const watch=page.locator('[data-page="direct-watch"]');
    await watch.locator('[data-ui="watch-profile-picker"] button[data-profile-id="1"]').click();
    const picker=watch.locator('[data-ui="watch-hub-picker"]');
    await picker.locator('[data-watch-destination="standalone"]').click();
    await picker.getByRole('button',{name:'Continue',exact:true}).click();
    await watch.getByRole('navigation',{name:'Watch navigation',exact:true}).getByRole('button',{name:'Release calendar',exact:true}).click();
    const cal=watch.locator('[data-ui="series-discovery"][data-calendar]');
    const usa=cal.locator('[data-feed="broadcast-us"]');
    const gb=cal.locator('[data-feed="broadcast-gb"]');
    await cal.locator('[data-feed="streaming-tomorrow"] [data-ui="release-calendar-card"]').first().waitFor({state:'attached'});
    assert.deepEqual(await cal.locator('[data-feed]').evaluateAll(nodes=>nodes.map(el=>el.dataset.feed)),['broadcast-us','broadcast-gb','broadcast-ca','broadcast-au','streaming-today','streaming-tomorrow']);
    assert.equal(await cal.locator('.tsugi-release-region img').count(),4,'only genuine regional feeds show flags');
    const calendarSearch=watch.locator('.tsugi-release-toolbar').getByRole('button',{name:'Search TVmaze series',exact:true});
    await calendarSearch.click();
    const dialog=page.getByRole('dialog',{name:'Search titles',exact:true});
    await dialog.waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    assert.ok(await calendarSearch.evaluate(el=>el===document.activeElement),'calendar search reuses the shared, focus-restoring dialog');
    const first=usa.locator('[data-ui="release-calendar-card"]').first();
    assert.match(await first.innerText(),/Demo US/);
    assert.match(await first.innerText(),/S02E01/);
    assert.match(await first.innerText(),/48 min/);
    assert.match(await first.innerText(),/Fixture episode 1/);
    assert.equal(await first.locator('.tsugi-release-clock time').count(),1);
    const encore=usa.locator('[data-ui="release-calendar-card"]').last();
    assert.match(await encore.innerText(),/S02E12/,'another scheduled episode of the same mapped series remains visible');
    assert.match(await encore.innerText(),/Fixture encore/);
    const queue=first.getByRole('button',{name:'Add After the rain to queue'});
    await queue.press('Enter');
    await first.getByRole('button',{name:'Remove After the rain from queue'}).waitFor();
    await encore.getByRole('button',{name:'Remove After the rain from queue'}).waitFor({state:'attached'});
    await first.getByRole('button',{name:'Remove After the rain from queue'}).click();
    await queue.waitFor();
    const next=usa.locator('[data-ui="media-row-nav"]').getByRole('button',{name:'Next',exact:true});
    const slide=usa.locator('[data-ui="media-row-item"]').first();
    const prior=(await slide.boundingBox()).x, gbPrior=(await gb.locator('[data-ui="media-row-item"]').first().boundingBox()).x;
    await next.click();
    await page.waitForFunction(x=>document.querySelector('[data-feed="broadcast-us"] [data-ui="media-row-item"]').getBoundingClientRect().x<x-50,prior);
    assert.ok(Math.abs((await gb.locator('[data-ui="media-row-item"]').first().boundingBox()).x-gbPrior)<2,'each regional carousel moves independently');
    await usa.locator('[data-ui="media-row-nav"]').getByRole('button',{name:'Previous',exact:true}).click();
    await page.waitForFunction(x=>Math.abs(document.querySelector('[data-feed="broadcast-us"] [data-ui="media-row-item"]').getBoundingClientRect().x-x)<2,prior);
    for(const width of [2560,2048,1341,390]){
      await page.setViewportSize({width,height:width===2560?1440:width===2048?1124:width===1341?736:850});
      if(width===390){const collapse=watch.getByRole('button',{name:'Collapse sidebar',exact:true});if(await collapse.isVisible())await collapse.click();}
      await cal.evaluate(el=>{
        for(let node=el;node;node=node.parentElement){if(node.scrollHeight>node.clientHeight)node.scrollTop=0;}
      });
      await page.mouse.move(0,0);
      await page.evaluate(()=>document.activeElement?.blur());
      await page.evaluate(()=>document.fonts.ready);
      const geometry=await cal.evaluate(node=>{
        const bounds=el=>el.getBoundingClientRect();
        const card=node.querySelector('[data-ui="release-calendar-card"]');
        const c=bounds(card),art=bounds(card.querySelector('.tsugi-watch-calendar-art'));
        const header=bounds(node.closest('.tsugi-watch-hub').querySelector(':scope > header'));
        const board=bounds(node), row=bounds(node.querySelector('[data-feed="broadcast-us"]'));
        return {screen:innerWidth,overflow:document.documentElement.scrollWidth-innerWidth,headerLeft:header.left,boardLeft:board.left,boardRight:board.right,width:board.width,cardWidth:c.width,cardHeight:c.height,posterRatio:art.width/art.height,cardRatio:c.width/c.height,count:row.width/c.width,cardLeft:c.left};
      });
      assert.ok(geometry.overflow<=1&&geometry.cardRatio>1&&Math.abs(geometry.posterRatio-2/3)<0.02,'landscape cards fit viewport with portrait artwork: '+JSON.stringify(geometry));
      assert.ok(Math.abs(geometry.headerLeft-geometry.boardLeft)<=4,'calendar aligns to Watch gutter: '+JSON.stringify(geometry));
      if(width>=2048)assert.ok(geometry.count>=4.5&&geometry.count<=6.5&&geometry.width>1500&&geometry.cardWidth<=416,'desktop fits more compact cards in the normal content width: '+JSON.stringify(geometry));
      if(width===1341)assert.ok(geometry.count>=3.9&&geometry.count<=4.6&&geometry.cardHeight<=112,'reference-size shelf fits four compact cards: '+JSON.stringify(geometry));
      if(width===390)assert.ok(await queue.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),'compact arrow must not obscure queue button');
      console.log('RELEASE_CALENDAR',JSON.stringify(geometry));
      if(screenshotDir){
        await page.locator('img:visible').evaluateAll(imgs=>Promise.allSettled(imgs.filter(img=>{const r=img.getBoundingClientRect();return r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth}).map(img=>img.decode())));
        await page.screenshot({path:join(screenshotDir,'release-calendar-fixture-'+width+'.png'),animations:'disabled'});
      }
    }
  }catch(error){console.log('CALENDAR_PAGE',await page.locator('body').innerText().catch(()=>''));if(screenshotDir)await page.screenshot({path:join(screenshotDir,'calendar-debug.png')}).catch(()=>{});throw error;}finally{await page.close();}
}
