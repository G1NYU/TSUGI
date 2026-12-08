import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

export async function verifyReadingRoomBrowser({ browser, origin, installDesktopFixture, screenshotDir }) {
  const page=await browser.newPage({viewport:{width:1440,height:900},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(30_000);
  const errors=[],lookups=[];
  page.on('pageerror',error=>errors.push(error.message));
  const artworkImage=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAYCAIAAAB8wupbAAAAHUlEQVR4nGOsqF3FQApgIkn1qIZRDaMaRjWQrAEA4jkBz8UryC4AAAAASUVORK5CYII=','base64');
  const catalogueArt='https://s4.anilist.co/file/anilistcdn/media/manga/banner/reader-room-fixture.jpg';
  const novelArt='https://cdn.mangabaka.org/plain/w960/FixtureMoonGate.jpg';
  try {
    await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${function(){
      if(window.top!==window)return;
      localStorage.setItem('tsugi-onboarding-complete-v1','true');
      localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('read'));
      window.__readerFixture.heroFeatured=true;
      window.__readerFixture.installed=true;
      localStorage.setItem('tsugi-light-novels-v1',JSON.stringify({version:1,entries:[
        {id:'e'.repeat(32),title:'Moon Gate Fixture Novel',edition:'Original novel',status:'reading',volume:1,chapter:3,bookId:null,updatedAt:123456}
      ]}));
    }.toString()})();`});
    await page.route('**/*',route=>{
      const url=route.request().url();
      if(url.startsWith(origin+'/__tsugi_read/page/'))return route.fulfill({contentType:'image/png',body:artworkImage});
      if(url.startsWith(origin+'/'))return route.continue();
      const headers={'access-control-allow-origin':'*'};
      if(url.startsWith('https://api.mangabaka.org/v1/series/search?')) {
        lookups.push(new URL(url).searchParams.get('q'));
        return route.fulfill({headers,json:{data:[]}});
      }
      if(url.startsWith('https://graphql.anilist.co')){
        const term=route.request().postDataJSON()?.variables?.search;
        lookups.push(term);
        return route.fulfill({headers,json:{data:{Page:{media:term==='ZZ Missing Fixture'?[{id:142,type:'MANGA',format:'MANGA',isAdult:false,title:{english:'ZZ Missing Fixture'},staff:{nodes:[{name:{full:'Tsugi'}}]},bannerImage:catalogueArt}]:[]}}}});
      }
      if(url.startsWith('https://api.mangabaka.org/v2/series/search?'))return route.fulfill({headers,json:{status:200,data:[
        {id:314,type:'novel',state:'active',merged_with:null,content_rating:'safe',original_language:'en',authors:['Novel writer'],titles:[{title:'Moon Gate Fixture Novel',language:'en',is_primary:true}],cover:{url_template:'https://cdn.mangabaka.org/plain/w{width}/FixtureMoonGate.{format}'}}
      ]}});
      if(url===novelArt)return route.fulfill({headers,contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="600" height="900" fill="#222b3c"/><circle cx="265" cy="275" r="155" fill="#e39372"/></svg>'});
      if(url===catalogueArt)return route.fulfill({headers,contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="600"><rect width="1600" height="600" fill="#263849"/><circle cx="1050" cy="210" r="130" fill="#d9b685"/><path d="M780 600L1220 230L1600 600" fill="#18232d"/></svg>'});
      return route.abort();
    });
    const read=page.locator('[data-page="read"]'),room=read.locator('[data-ui="reader-room"]'),rail=read.locator('.tsugi-reading-rail');
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    await room.getByRole('heading',{name:'Tsugi Original Fixture',exact:true}).waitFor();
    await room.locator('[data-ui="series-backdrop"][data-artwork-provider="source"]').waitFor();
    assert.equal(lookups.filter(name=>name==='Tsugi Original Fixture').length,0,'provided art wins without metadata search');
    assert.equal(await room.locator('.tsugi-design-illustration').count(),0,'no prototype art on the selected title');
    await room.getByRole('button',{name:'Feature ZZ Missing Fixture',exact:true}).click();
    await room.getByRole('heading',{name:'ZZ Missing Fixture',exact:true}).waitFor();
    await room.locator('[data-ui="series-backdrop"][data-artwork-provider="anilist"][data-artwork-kind="banner"]').waitFor();
    assert.equal(await room.locator('.yomi-series-matched-art').getAttribute('src'),catalogueArt);
    assert.ok(lookups.includes('ZZ Missing Fixture'),'fallback lookup is tied to the selected title only');
    if(screenshotDir)await mkdir(screenshotDir,{recursive:true});
    for(const width of [1440,1024,768,390]){
      await page.setViewportSize({width,height:900});
      const geometry=await room.evaluate(node=>{
        const hero=node.querySelector('.reader-room-feature'),title=node.querySelector('.reader-room-copy h2');
        const heroBox=hero.getBoundingClientRect(),titleBox=title.getBoundingClientRect();
        const artwork=hero.querySelector('.yomi-series-matched-art'),r=artwork.getBoundingClientRect();
        return {overflow:node.scrollWidth>node.clientWidth+1,titleWithin:titleBox.left>=heroBox.left-1&&titleBox.right<=heroBox.right+1,picture:r.width>180&&r.height>180};
      });
      assert.deepEqual(geometry,{overflow:false,titleWithin:true,picture:true},'Reader layout and projection at '+width);
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'reader-room-'+width+'.png')});
    }
    await page.setViewportSize({width:1440,height:900});
    await room.getByRole('button',{name:'Feature Moon Gate Fixture Novel',exact:true}).click();
    await room.getByRole('heading',{name:'Moon Gate Fixture Novel',exact:true}).waitFor();
    await room.locator('[data-ui="novel-hero-artwork"][data-artwork-provider="mangabaka"]').waitFor();
    assert.equal(await room.locator('.reader-room-novel-projected').getAttribute('src'),novelArt);
    assert.equal(await room.locator('img[src="'+catalogueArt+'"]').count(),0,'no manga artwork is reused for the selected novel');
    await room.getByRole('button',{name:'Open title',exact:true}).click();
    const books=page.locator('[data-page="books"]');
    await books.getByRole('form',{name:'Edit light novel',exact:true}).getByLabel('Novel title',{exact:true}).waitFor();
    assert.equal(await books.getByRole('form',{name:'Edit light novel',exact:true}).getByLabel('Novel title',{exact:true}).inputValue(),'Moon Gate Fixture Novel','opening a hero routes the exact saved novel');
    await books.getByRole('button',{name:'Manga',exact:true}).click();
    await room.getByRole('button',{name:'Feature Tsugi Original Fixture',exact:true}).click();
    await room.locator('[data-ui="series-backdrop"][data-artwork-provider="source"]').waitFor();
    assert.equal(await room.locator('img[src="'+catalogueArt+'"]').count(),0,'previous projected art does not follow the newly selected title');
    await room.getByRole('button',{name:'Open title',exact:true}).click();
    const edition=read.locator('.reader-room-edition');
    await edition.locator('[data-ui="series-backdrop"][data-artwork-provider="source"]').waitFor();
    const chapter=edition.locator('[data-chapter-download-action="11"]');
    assert.ok(await chapter.evaluate(el=>el.previousElementSibling?.hasAttribute('aria-pressed')));
    await edition.getByRole('button',{name:'Back',exact:true}).click();
    await room.waitFor();
    assert.ok(await room.getByRole('button',{name:'Browse all',exact:true}).count()>0);
    for(const [label,view] of [['History','history'],['Chapter updates','updates'],['Downloads','downloads'],['Categories','categories'],['Feed','feed'],['Migrate','migrate'],['Batch Add','batch'],['Browse all','sources']]){
      await rail.getByRole('button',{name:label,exact:true}).click();
      await page.waitForFunction(value=>document.querySelector('[data-page="read"]')?.getAttribute('data-read-view')===value,view);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS: approved Reader landing and responsive edition; source artwork, exact catalogue fallback, title switching and retained tools.');
  }finally{await page.close();}
}
