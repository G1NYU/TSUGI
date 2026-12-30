import assert from 'node:assert/strict';
import { assertReaderHeroSeam } from './reader-resume-browser.mjs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Authored public-catalogue response fixtures; do not make real provider
// requests, guess chapter counts, or use protected chapter/cover content.
const title='Tsugi Original Fixture',author='Tsugi';
const mal={mal_id:321,type:'Manhwa',title,authors:[{name:author,role:'Story'}],explicit_genres:[],status:'Publishing',published:{prop:{from:{year:2024}}},score:8.22,scored_by:52,chapters:120,volumes:null,titles:[{type:'Synonym',title:'Fixture Alternate'}],themes:[{name:'Martial Arts'}],serializations:[{name:'Fixture serialization'}]};
const ani={id:654,idMal:321,type:'MANGA',format:'MANGA',isAdult:false,title:{english:title},staff:{nodes:[{name:{full:author}}],edges:[{role:'Story',node:{name:{full:author}}}]},status:'RELEASING',startDate:{year:2024},countryOfOrigin:'KR',averageScore:83,chapters:null,volumes:4,tags:[{name:'Safe theme',isAdult:false,isMediaSpoiler:false,isGeneralSpoiler:false},{name:'Plot spoiler',isAdult:false,isMediaSpoiler:true,isGeneralSpoiler:false}],relations:{edges:[{relationType:'SEQUEL',node:{id:345,type:'MANGA',format:'MANGA',isAdult:false,title:{userPreferred:'Fixture related'}}}]}};
const baka={id:1186,state:'active',content_rating:'safe',type:'manhwa',title,authors:[author],source:{anilist:{id:654},my_anime_list:{id:321}}};
const headers={'access-control-allow-origin':'*','access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
export async function verifySeriesMetadataBrowser({browser,origin,installDesktopFixture,screenshotDir}){
  const jacket=await readFile(fileURLToPath(new URL('../public/design/yomi/hero-torii.webp',import.meta.url)));
  for(const mode of ['success','ambiguous','offline']){
    const page=await browser.newPage({viewport:{width:2048,height:1124},locale:'en-GB',reducedMotion:'reduce'});
    page.setDefaultTimeout(25000);
    const errors=[],queries=[];page.on('pageerror',error=>errors.push(error.message));
    let release; const gate=new Promise(resolve=>{release=resolve;});
    try{
      await page.addInitScript({content:`(${installDesktopFixture.toString()})();localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('read'));localStorage.setItem('tsugi-onboarding-complete-v1','true');`});
      await page.route('**/*',async route=>{
        const url=new URL(route.request().url());
        if(url.href.startsWith(origin+'/__tsugi_read/page/'))return route.fulfill({contentType:'image/webp',body:jacket});
        if(url.href.startsWith(origin+'/'))return route.continue();
        if(route.request().method()==='OPTIONS')return route.fulfill({headers,status:204});
        if(url.hostname==='api.tenrai.org'&&url.pathname==='/v1/manga'){
          queries.push('mal');assert.equal(url.searchParams.get('q'),title);
          if(mode==='success')await gate;
          if(mode==='offline')return route.fulfill({headers,status:403,body:''});
          return route.fulfill({headers,json:{data:mode==='ambiguous'?[mal,{...mal,mal_id:322}]:[mal],pagination:{has_next_page:false}}});
        }
        if(url.hostname==='graphql.anilist.co'){
          const body=route.request().postDataJSON();queries.push('anilist');assert.ok(body.query.includes('averageScore'));
          if(mode==='offline')return route.fulfill({headers,status:403,body:''});
          if(mode==='success')assert.deepEqual(body.variables,{id:321});
          return route.fulfill({headers,json:{data:{Page:{pageInfo:{hasNextPage:false},media:mode==='success'?[ani]:[]}}}});
        }
        if(url.hostname==='api.mangabaka.org'&&url.pathname==='/v1/series/search'){
          queries.push('mangabaka');assert.equal(url.searchParams.get('q'),title);
          if(mode==='offline')return route.fulfill({headers,status:403,body:''});
          return route.fulfill({headers,json:{data:mode==='success'?[baka]:[],pagination:{next:null}}});
        }
        return route.abort();
      });
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      const read=page.locator('[data-page="read"]');
      const card=read.locator('[data-ui="unified-manga-library"] .tsugi-manga-card').filter({hasText:title}).first();
      await card.click();
      const hero=read.locator('[data-ui="manga-detail-panel"]'),table=read.locator('.tsugi-series-chapters'),rail=read.locator('.reader-series-inspector');
      await hero.getByRole('heading',{name:title,exact:true}).waitFor();await hero.getByRole('button',{name:'Start or resume reading',exact:true}).waitFor();
      assert.equal(await table.locator('.reader-chapter-count').textContent(),'2','native source chapter count independent of provider');
      if(mode==='success'){
        await rail.getByText('Finding catalogue details…',{exact:true}).waitFor();
        assert.equal(await hero.locator('.reader-series-ratings').count(),0,'no guessed scores while loading');
        release();
        await hero.locator('.reader-series-ratings strong').filter({hasText:'8.22/10'}).waitFor().catch(async error=>{throw new Error('Verified metadata not rendered: '+JSON.stringify({queries,errors,rail:await rail.innerText()}),{cause:error})});
        assert.ok(await hero.locator('.reader-series-ratings strong').filter({hasText:'83/100'}).isVisible());
        assert.ok(await hero.locator('.reader-series-status').getByText('Releasing',{exact:true}).isVisible());
        assert.equal(await hero.locator('.reader-series-ratings [data-provider-mark="mal"]').count(),1);
        assert.equal(await hero.locator('.reader-series-ratings [data-provider-mark="anilist"]').count(),1);
        await rail.getByText('MAL published chapters',{exact:true}).waitFor();
        assert.equal(await rail.locator('.reader-series-fact-count').filter({hasText:'MAL published chapters'}).locator('dd').textContent(),'120');
        assert.equal(await rail.locator('.reader-series-fact-count').filter({hasText:'AniList volumes'}).locator('dd').textContent(),'4');
        assert.ok(await rail.getByText('Fixture Alternate',{exact:true}).isVisible());
        assert.ok(await rail.getByText('Safe theme',{exact:true}).isVisible());
        assert.equal(await rail.getByText('Plot spoiler',{exact:true}).count(),0);
        const related=rail.getByRole('link',{name:/Fixture related/});assert.equal(await related.getAttribute('href'),'https://anilist.co/manga/345');
        assert.deepEqual(queries,['mal','anilist','mangabaka']);
        const noLines=await read.locator('.reader-series-inspector :is(.reader-series-progress,.reader-series-details,.reader-series-provider,.yomi-facts,.reader-series-score-grid>div,.reader-series-related), .tsugi-series-chapters :is(.tsugi-chapter-list-item,.tsugi-chapter-selection,.reader-chapter-jump-disclosure)').evaluateAll(rows=>rows.every(el=>getComputedStyle(el).borderBottomWidth==='0px'&&getComputedStyle(el).borderTopWidth==='0px'));
        assert.ok(noLines,'horizontal dividers stay removed in actual metadata layout');
        for(const [width,height] of [[2048,1124],[440,920]]){
          await page.setViewportSize({width,height});
          const port=read.locator('.tsugi-reading-content');
          await port.evaluate(el=>el.scrollTo({top:0,behavior:'instant'}));
          assert.ok(await hero.evaluate(el=>el.getBoundingClientRect().height>=580),'signature cinematic hero remains tall');
          assert.ok(await port.evaluate(el=>el.scrollWidth<=el.clientWidth+2),'no compact overflow');
          await assertReaderHeroSeam(page,hero);
          if(screenshotDir)await page.screenshot({path:join(screenshotDir,'series-real-metadata-hero-'+width+'.png')});
          await table.locator('.tsugi-reading-list-header').evaluate(el=>el.scrollIntoView({block:'start'}));
          await port.evaluate(el=>el.scrollBy({top:-86,behavior:'instant'}));
          if(screenshotDir)await page.screenshot({path:join(screenshotDir,'series-real-metadata-chapters-'+width+'.png')});
        }
        await page.setViewportSize({width:2048,height:1124});
        await read.getByRole('button',{name:'Back',exact:true}).click();
        await card.click();
        await hero.locator('.reader-series-ratings strong').filter({hasText:'8.22/10'}).waitFor();
        assert.deepEqual(queries,['mal','anilist','mangabaka'],'same exact public metadata reused from session cache');
      }else{
        await rail.getByText('No verified catalogue details',{exact:true}).waitFor();
        assert.equal(await hero.locator('.reader-series-ratings').count(),0);
        assert.equal(await rail.locator('[data-ui="series-catalogue-details"]').count(),0);
        assert.ok(await hero.getByRole('button',{name:'Start or resume reading',exact:true}).isVisible());
        assert.equal(await table.locator('.reader-chapter-count').textContent(),'2');
      }
      assert.deepEqual(errors,[]);
    }finally{release();await page.close();}
  }
  console.log('PASS actual Series metadata from authored provider responses: loading usable, exact source counts vs provider, native score scales, provider marks, spoilers omitted, session cache, ambiguous/offline omitted, 2048/440 no overflow or rules.');
}
