import assert from 'node:assert/strict';
import { join } from 'node:path';
import { assertReaderHeroSeam } from './reader-resume-browser.mjs';

export async function verifyRedoReaderBrowser({ browser, origin, installDesktopFixture, screenshotDir }) {
  for (const width of [2048, 440]) {
  const page = await browser.newPage({viewport:{width,height:width===2048?1124:844},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(30_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAYCAIAAAB8wupbAAAAHUlEQVR4nGOsqF3FQApgIkn1qIZRDaMaRjWQrAEA4jkBz8UryC4AAAAASUVORK5CYII=', 'base64');
  const avif = Buffer.from('AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAADrbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAAB5pbG9jAAAAAEQAAAEAAQAAAAEAAAETAAAAKQAAAChpaW5mAAAAAAABAAAAGmluZmUCAAAAAAEAAGF2MDFDb2xvcgAAAABqaXBycAAAAEtpcGNvAAAAFGlzcGUAAAAAAAAAEAAAABgAAAAQcGl4aQAAAAADCAgIAAAADGF2MUOBAAwAAAAAE2NvbHJuY2x4AAEADQAGgAAAABdpcG1hAAAAAAAAAAEAAQQBAoMEAAAAMW1kYXQSAAoJGA0+7RAQ0GhAMhoUx4eGZQIIIJ5QAAAAVYGS+JZsUuU7lHuysA==', 'base64');
  let avifRequests=0;
  const sourceId = 'ORIGINAL_HTML', sourceName = 'Original HTML source';
  const mangaId = sourceId + ':-9223372036854775808', chapterId = mangaId + ':71';
  try {
    await page.route('**/__tsugi_read/page/*', async route => {
      const path=new URL(route.request().url()).pathname;
      const {current,index}=await page.evaluate(path=>({
        current:window.__readerFixture.lastPath,index:window.__readerFixture.redoPagePaths?.[path]
      }),path);
      if(path===current&&index===1) avifRequests++;
      await route.fulfill(path===current
        ? {status:200,contentType:index===1?'image/avif':'image/png',body:index===1?avif:image,headers:{'cache-control':'no-store'}}
        : {status:404,body:'expired image capability'});
    });
    await page.route('**/*', route => route.request().url().startsWith(origin+'/') ? route.fallback() : route.abort());
    // Exact-title + creator public metadata, intercepted only for the original authored title.
    const headers={'access-control-allow-origin':'*','access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
    const title='Original Redo title',author='Fixture artist';
    const mal={mal_id:321,type:'Manhwa',title,authors:[{name:author,role:'Story'}],explicit_genres:[],status:'Publishing',published:{prop:{from:{year:2024}}},score:8.22,scored_by:52,chapters:120,volumes:null,titles:[{type:'Synonym',title:'Fixture Alternate'}],themes:[{name:'Martial Arts'}],serializations:[{name:'Fixture serialization'}]};
    const banner='https://s4.anilist.co/file/anilistcdn/media/manga/banner/original-fixture.jpg';
    const ani={id:654,idMal:321,type:'MANGA',format:'MANGA',isAdult:false,title:{english:title},staff:{nodes:[{name:{full:author}}],edges:[{role:'Story',node:{name:{full:author}}}]},status:'RELEASING',startDate:{year:2024},countryOfOrigin:'KR',averageScore:83,chapters:null,volumes:4,bannerImage:banner,tags:[{name:'Safe theme',isAdult:false,isMediaSpoiler:false,isGeneralSpoiler:false},{name:'Plot spoiler',isAdult:false,isMediaSpoiler:true,isGeneralSpoiler:false}],relations:{edges:[]}};
    const baka={id:1186,state:'active',content_rating:'safe',type:'manhwa',title,authors:[author],source:{anilist:{id:654},my_anime_list:{id:321}}};
    const metadataRequests=[];
    await page.route('https://api.tenrai.org/v1/manga?*',async route=>{
      const url=new URL(route.request().url());
      if(url.searchParams.get('q')!==title)return route.abort();
      metadataRequests.push('mal');
      await route.fulfill({headers,json:{data:[mal],pagination:{has_next_page:false}}});
    });
    await page.route('https://graphql.anilist.co/**',async route=>{
      if(route.request().method()==='OPTIONS')return route.fulfill({headers,status:204});
      const body=route.request().postDataJSON();
      if(body.variables?.id!==321&&body.variables?.id!==654&&body.variables?.search!==title)return route.abort();
      if(body.query.includes('averageScore'))metadataRequests.push('anilist');
      await route.fulfill({headers,json:{data:{Page:{pageInfo:{hasNextPage:false},media:[ani]}}}});
    });
    await page.route('https://api.mangabaka.org/v1/series/search?*',async route=>{
      if(new URL(route.request().url()).searchParams.get('q')!==title)return route.abort();
      metadataRequests.push('mangabaka');
      await route.fulfill({headers,json:{data:[baka],pagination:{next:null}}});
    });
    await page.route(banner,route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="600"><rect width="1600" height="600" fill="#795078"/><circle cx="1300" cy="230" r="220" fill="#df9873"/></svg>'}));

    await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+function(){
      if(window.top!==window)return;
      localStorage.setItem('tsugi-onboarding-complete-v1','true');
      localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('read'));
      localStorage.setItem('tsugi-reader-preferences',JSON.stringify({mode:'single',rtl:false,resume:true}));
      window.__readerFixture.enableChapterDiscussionFixture();
      window.__readerFixture.installed=true;
      const failedCover=sessionStorage.getItem('tsugi-fixture-failed-cover')==='yes';
      window.__readerFixture.redoFixture={binding:sessionStorage.getItem('tsugi-fixture-redo-binding')??'a'.repeat(64),revision:sessionStorage.getItem('tsugi-fixture-redo-revision')??'a'.repeat(40),saved:failedCover,progress:failedCover?{index:1,pageCount:2,finished:true}:null,active:null,sourceId:'ORIGINAL_HTML',testOrigins:'installed-recovery',alternateRelease:true,pageSupport:'conditional-images',healthRuntime:'d'.repeat(64),...(failedCover?{failCover:true,repoUrls:['https://directory.example.org/kotatsu.json']}: {})};
      // Authored positive receipt for the compatible fixture only; not live provider evidence.
      const f=window.__readerFixture.redoFixture;localStorage.setItem('tsugi.redo.local-health.v1',JSON.stringify({receipts:[{sourceId:f.sourceId,revision:f.revision,runtimeRevision:f.healthRuntime,sourceBinding:f.binding,checkedAt:Date.now(),status:'readable'}],pending:[]}));
      window.__readerFixture.stores.push({name:'Keiyoushi',indexUrl:'https://keiyoushi.example.org/index.min.json'},{name:'Reader community',indexUrl:'https://community.example.org/reader/index.min.json'});
    }.toString()+')();'});
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    await page.getByText('Tsugi Original Fixture',{exact:true}).last().waitFor();
    const rail=page.getByRole('navigation',{name:'Reading sections'});
    await rail.getByRole('button',{name:'Extensions',exact:true}).click();
    const extensions=page.locator('[data-ui="extension-browser"]');
    await extensions.getByRole('button',{name:'Mihon recovery',exact:true}).click();
    const originA=extensions.locator('[data-extension-package="org.tsugi.originfixture0"] [data-ui="reader-repository-origin"]');
    const originB=extensions.locator('[data-extension-package="org.tsugi.originfixture1"] [data-ui="reader-repository-origin"]');
    await originA.getByText('Keiyoushi',{exact:true}).waitFor();
    await originB.getByText('Reader community',{exact:true}).waitFor();
    assert.ok((await originA.innerText()).includes('keiyoushi.example.org/index.min.json'));
    assert.ok((await originB.innerText()).includes('community.example.org/reader/index.min.json'));
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,`redo-extension-origins-${width}.png`),animations:'disabled'});
    const filter=extensions.getByRole('textbox',{name:'Find a legacy extension',exact:true});
    await filter.fill('Comic source 2');await filter.press('Enter');
    await originB.waitFor();
    assert.equal(await originA.count(),0);
    await rail.getByRole('button',{name:'Browse',exact:true}).click();

    const openKotatsu=async()=>{
      await rail.getByRole('button',{name:'Extensions',exact:true}).click();
      await page.getByRole('group',{name:'Extension engine'}).locator('[data-provider="kotatsu"]').click();
      await page.locator('[data-ui="redo-source-directory"]').waitFor();
      const directories=page.locator('[data-ui="kotatsu-directory-disclosure"]').getByRole('button',{name:'Source directories'});
      if(await directories.getAttribute('aria-expanded')!=='true')await directories.click();
    };
    const openHistory=async()=>{
      await rail.getByRole('button',{name:'Browse',exact:true}).click();
      await page.locator('[data-ui="source-browser"]').getByRole('button',{name:'More source actions'}).click();
      await page.getByRole('menuitem',{name:'Kotatsu history'}).click();
    };
    assert.equal(await page.getByRole('group',{name:'Sources by engine'}).count(),0);
    await openKotatsu();
    const workspace=page.locator('[data-ui="redo-workspace"]');
    const discovery=page.locator('[data-ui="redo-source-directory"]');
    const sourceList=page.locator('[data-ui="source-browser"]');
    const selected=discovery.locator(`[data-redo-discover="${sourceId}"]`);
    await selected.waitFor();
    await selected.getByRole('button',{name:'Add source',exact:true}).click();
    await selected.getByRole('button',{name:'Remove source',exact:true}).waitFor();
    if(screenshotDir){await page.mouse.move(1,1);await selected.getByRole('button',{name:'Remove source',exact:true}).waitFor();await page.screenshot({path:join(screenshotDir,`unified-discover-${width}.png`),animations:'disabled'});}
    await rail.getByRole('button',{name:'Browse',exact:true}).click();
    const savedSource=sourceList.locator(`[data-redo-source="${sourceId}"]`);
    await savedSource.waitFor();
    await savedSource.locator('.yomi-source-directory-main').waitFor();
    assert.equal(await sourceList.locator('[data-ui="installed-source-row"]').count(),0,'legacy extensions stay in explicit recovery');
    assert.equal(await page.evaluate(()=>window.__readerFixture.requests.filter(a=>a.kind==='source-inventory').length),0,'normal Browse never starts legacy sources');
    assert.equal(await savedSource.locator('.yomi-source-directory-main').isEnabled(),true);
    const languageButton=sourceList.getByRole('button',{name:'Reader languages',exact:true});
    await languageButton.focus();await page.keyboard.press('Enter');
    await page.getByRole('dialog',{name:'Reader languages',exact:true}).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog',{name:'Reader languages',exact:true}).waitFor({state:'hidden'});
    const overflowButton=sourceList.getByRole('button',{name:'More source actions',exact:true});
    await overflowButton.focus();await page.keyboard.press('Enter');
    await page.getByRole('menuitem',{name:'Kotatsu library',exact:true}).waitFor();
    await page.getByRole('menuitem',{name:'Kotatsu history',exact:true}).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('menuitem',{name:'Kotatsu library',exact:true}).waitFor({state:'hidden'});
    assert.ok(await overflowButton.evaluate(node=>document.activeElement===node),'closing actions restores keyboard focus');
    assert.ok(await sourceList.evaluate(node=>node.scrollWidth<=node.clientWidth+1),'source list fits viewport');

    if(screenshotDir){await page.mouse.move(1,1);await page.screenshot({path:join(screenshotDir,`unified-sources-${width}.png`),animations:'disabled'});}
    await savedSource.locator('.yomi-source-directory-main').click();
    await workspace.locator('[data-ui="redo-catalogue"] .tsugi-manga-card').first().waitFor();
    await workspace.locator('[data-ui="redo-catalogue"]').getByRole('button',{name:'Sources',exact:true}).click();
    await savedSource.waitFor();
    const savedSelection=await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-kotatsu-saved-sources-v1')));
    assert.equal(savedSelection[0].id,sourceId);assert.equal(savedSelection[0].revision,'a'.repeat(40));assert.equal(savedSelection[0].binding,'a'.repeat(64));
    await savedSource.getByRole('button',{name:'Remove source',exact:true}).focus();
    await page.keyboard.press('Enter');
    await savedSource.waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-kotatsu-saved-sources-v1')).length),0);
    await openKotatsu();
    await discovery.locator(`[data-redo-discover="${sourceId}"]`).getByRole('button',{name:'Add source',exact:true}).click();
    if(process.env.TSUGI_UNIFIED_SOURCES_ONLY==='1') {
      await page.evaluate(()=>sessionStorage.setItem('tsugi-fixture-redo-revision','b'.repeat(40)));
      await page.reload({waitUntil:'domcontentloaded'});
      await page.getByText('Tsugi Original Fixture',{exact:true}).last().waitFor();
      await rail.getByRole('button',{name:'Browse',exact:true}).click();
      await savedSource.waitFor();
      await page.waitForFunction(id=>!document.querySelector(`[data-redo-source="${id}"] .yomi-source-directory-main`)?.disabled,sourceId);
      await savedSource.locator('.yomi-source-directory-main').click();
      await workspace.locator('[data-ui="redo-catalogue"] .tsugi-manga-card').first().waitFor();
      await workspace.locator('[data-ui="redo-catalogue"]').getByRole('button',{name:'Sources',exact:true}).click();
      await savedSource.waitFor();
      await page.evaluate(()=>sessionStorage.setItem('tsugi-fixture-redo-binding','b'.repeat(64)));
      await page.reload({waitUntil:'domcontentloaded'});
      await page.getByText('Tsugi Original Fixture',{exact:true}).last().waitFor();
      await rail.getByRole('button',{name:'Browse',exact:true}).click();
      await savedSource.getByText('Source changed or unavailable. Review in Extensions.').waitFor();
      assert.equal(await savedSource.locator('.yomi-source-directory-main').isDisabled(),true);
      await openKotatsu();
      await selected.getByRole('button',{name:'Replace saved source',exact:true}).click();
      await rail.getByRole('button',{name:'Browse',exact:true}).click();
      await savedSource.waitFor();
      await page.waitForFunction(id=>!document.querySelector(`[data-redo-source="${id}"] .yomi-source-directory-main`)?.disabled,sourceId);
      const filterBox=sourceList.getByRole('textbox',{name:'Filter installed sources'});
      await filterBox.fill('not the saved source');
      await savedSource.waitFor({state:'detached'});
      await filterBox.fill('');
      await savedSource.waitFor();
      assert.equal(await sourceList.locator('[data-ui="installed-source-row"]').count(),0);
      if(screenshotDir){await page.mouse.move(1,1);await page.screenshot({path:join(screenshotDir,`unified-sources-final-${width}.png`),animations:'disabled'});}
      const persisted=await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-kotatsu-saved-sources-v1')));
      assert.equal(persisted.length,1);assert.equal(persisted[0].binding,'b'.repeat(64));assert.equal(persisted[0].revision,'b'.repeat(40));
      await savedSource.getByRole('button',{name:'Remove source',exact:true}).click();
      await savedSource.waitFor({state:'detached'});
      const requests=await page.evaluate(()=>window.__readerFixture.requests);
      assert.equal(requests.filter(a=>['install-extension','uninstall-extension','set-library'].includes(a.kind)).length,0);
      assert.equal(requests.filter(a=>a.kind==='engine-read'&&a.request.kind==='set-library').length,0);
      assert.deepEqual(errors,[]);
      continue;
    }
    const settings=page.locator('[data-ui="reader-repositories"]');
    const manage=settings.locator('[data-ui="redo-repositories"]');
    const openSettings=async()=>{
      await page.locator('.tsugi-reading-rail').getByRole('button',{name:'Settings',exact:true}).click();
      await page.getByRole('button',{name:/Extension repositories Add or remove/}).click();
      await manage.waitFor();
    };
    await page.locator('[data-ui="redo-repositories"]').getByText('No Kotatsu repositories added.',{exact:true}).waitFor();
    await page.locator('[data-ui="redo-repositories"]').getByRole('button',{name:'Manage repositories',exact:true}).click();
    await manage.getByText('No Kotatsu repositories added.',{exact:true}).waitFor();
    const wotaku=settings.getByRole('link',{name:'Wotaku directory',exact:true});
    assert.equal(await wotaku.getAttribute('href'),'https://wotaku.wiki/ext/');
    assert.equal(await wotaku.getAttribute('target'),'_blank');
    assert.equal(await wotaku.getAttribute('rel'),'noopener noreferrer');
    const url='https://directory.example.org/kotatsu.json';
    const replacement='https://replacement.example.org/redo.json';
    const field=manage.getByRole('textbox',{name:'Kotatsu repository URL'});
    await field.fill(url);
    await field.press('Enter');
    await manage.getByText(url,{exact:true}).waitFor();
    assert.equal(await field.inputValue(),'');
    await page.mouse.move(1,1);
    await field.blur();
    const images = settings.locator('.yomi-repository-family-title img');
    assert.equal(await images.count(),2,'one mark per current Aidoku/Kotatsu family');
    await page.waitForFunction(()=>[...document.querySelectorAll('.yomi-repository-family-title img')].every(i=>i.complete&&i.naturalWidth>0));
    const metrics=await settings.locator('.yomi-repository-family').evaluateAll(nodes=>nodes.map(el=>{
      const r=el.getBoundingClientRect();
      return {x:r.x,y:r.y,right:r.right,controlY:el.querySelector('input,button').getBoundingClientRect().y,overflow:el.scrollWidth>el.clientWidth+1};
    }));
    assert.equal(metrics.length,2);
    assert.ok(metrics.every(m=>!m.overflow&&m.right<=width));
    if(width===2048) {
      assert.ok(Math.abs(metrics[0].y-metrics[1].y)<1);
      assert.ok(metrics.every(m=>m.controlY>m.y), JSON.stringify(metrics));
      const columnGap=metrics[1].x-metrics[0].right;
      assert.ok(columnGap>=20, `repository families need at least a 20px gutter, got ${columnGap}px: ${JSON.stringify(metrics)}`);
    } else assert.ok(metrics[0].y<metrics[1].y);
    if(screenshotDir) {
      await page.screenshot({path:join(screenshotDir,`redo-repositories-settings-${width}.png`),animations:'disabled'});
      if(width===440) {
        await manage.getByRole('button',{name:'Remove',exact:true}).scrollIntoViewIfNeeded();
        await page.screenshot({path:join(screenshotDir,'redo-repositories-settings-440-kotatsu.png'),animations:'disabled'});
      }
    }
    await page.evaluate(()=>{window.__readerFixture.redoFixture.failRepoRefresh=true;});
    await manage.getByRole('button',{name:'Refresh',exact:true}).click();
    await manage.getByRole('alert').filter({hasText:'Original repository refresh failure'}).waitFor();
    await manage.getByText(url,{exact:true}).waitFor();
    await page.evaluate(()=>{window.__readerFixture.redoFixture.failRepoRefresh=false;});
    await manage.getByRole('button',{name:'Refresh',exact:true}).click();
    await manage.getByRole('alert').waitFor({state:'detached'});
    await field.fill(replacement);
    await manage.getByRole('button',{name:'Add repository',exact:true}).click();
    await manage.getByText(replacement,{exact:true}).waitFor();
    assert.equal(await manage.getByText(url,{exact:true}).count(),1,'both directories can list the same source');
    await settings.getByRole('button',{name:'Return to Browse',exact:true}).click();
    await openKotatsu();
    const repos=page.locator('[data-ui="redo-repositories"]');
    const repoSources=repos.locator('[data-ui="redo-repository-sources"]');
    await repos.getByRole('button',{name:/replacement\.example\.org/}).click();
    await repoSources.locator('[data-ui="reader-repository-origin"]').getByText('replacement.example.org/redo.json',{exact:true}).waitFor();
    assert.equal(await repoSources.locator('[data-repository-source="'+sourceName+'"]').count(),1);
    await repos.getByRole('button',{name:/https:\/\/directory\.example\.org\/kotatsu\.json/}).click();
    const repoMangaDex=repoSources.locator('[data-repository-source="'+sourceName+'"]');
    await repoMangaDex.waitFor();
    await repoSources.locator('[data-ui="reader-repository-origin"]').getByText('directory.example.org/kotatsu.json',{exact:true}).waitFor();
    assert.ok(await repoMangaDex.isEnabled());
    // The compact source list can be below the fold. Witness the actual badge
    // geometry before and after a user-equivalent scroll, not a hidden DOM match.
    const repositoryPageSupport=repoMangaDex.locator('[data-page-support="conditional-images"]');
    const badgeGeometry=()=>repositoryPageSupport.evaluate(el=>{const style=getComputedStyle(el),r=el.getBoundingClientRect();return {display:style.display,visibility:style.visibility,width:r.width,height:r.height,top:r.top,bottom:r.bottom,viewport:innerHeight};});
    console.log('Kotatsu repository page badge before scroll',width,await badgeGeometry());
    await repositoryPageSupport.getByText('Some chapter images may not be supported',{exact:true}).waitFor();
    await repositoryPageSupport.evaluate(el=>el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'}));
    const visibleBadge=await badgeGeometry();
    console.log('Kotatsu repository page badge after scroll',width,visibleBadge);
    assert.ok(visibleBadge.width>0&&visibleBadge.height>0&&visibleBadge.top>=0&&visibleBadge.bottom<=visibleBadge.viewport,'known page limitation is visible inside the viewport');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,`redo-page-support-${width}.png`),animations:'disabled'});
    assert.equal(await repoMangaDex.locator('[data-source-language]').getAttribute('data-source-language'),'all');
    const french=repoSources.locator('[data-repository-source="Original French"]');
    assert.ok(await french.isDisabled());
    assert.equal(await french.locator('[data-page-support]').count(),0,'unknown page support has no warning');
    const matched=repoSources.getByRole('checkbox',{name:'Only sources with a matching parser'});
    await matched.check();
    assert.equal(await french.count(),0);
    assert.ok(await repoMangaDex.isEnabled());
    await repoSources.getByText('Parser matched · Live status unknown').first().waitFor();
    await matched.uncheck();
    assert.ok(await french.isDisabled());
    await repoSources.getByRole('combobox',{name:'Repository source language'}).selectOption('pt-BR');
    assert.equal(await repoMangaDex.count(),0);
    assert.ok(await repoSources.locator('[data-repository-source="Original Portuguese"]').isDisabled());
    await repoSources.getByRole('combobox',{name:'Repository source language'}).selectOption('*');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,`redo-source-directory-${width}.png`),animations:'disabled'});
    await repoMangaDex.click();
    const catalogue=workspace.locator('[data-ui="redo-catalogue"]');
    const card=catalogue.locator('.tsugi-manga-card').filter({hasText:'Original Redo title'});
    await card.waitFor();
    await catalogue.locator('[data-page-support="conditional-images"]').getByText('Some chapter images may not be supported',{exact:true}).waitFor();
    await catalogue.locator('[data-ui="reader-repository-origin"]').getByText('directory.example.org/kotatsu.json',{exact:true}).waitFor();
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,`redo-catalogue-origin-${width}.png`),animations:'disabled'});
    await catalogue.getByRole('button',{name:'More results',exact:true}).click();
    await catalogue.getByRole('button',{name:'More results',exact:true}).waitFor({state:'detached'});
    await catalogue.getByRole('textbox',{name:'Search manga',exact:true}).fill('Original');
    await page.evaluate(()=>{window.__readerFixture.redoFixture.failCatalogue=true;});
    await catalogue.getByRole('button',{name:'Search',exact:true}).click();
    await workspace.getByRole('alert').filter({hasText:'Fixture catalogue failure'}).waitFor();
    await card.waitFor();
    await catalogue.getByText('Showing the last successful results. Retry to refresh them.',{exact:true}).waitFor();
    await page.evaluate(()=>{window.__readerFixture.redoFixture.failCatalogue=false;});
    await catalogue.getByRole('button',{name:'Retry',exact:true}).click();
    await catalogue.getByRole('button',{name:'More results',exact:true}).waitFor();
    await card.locator('img').waitFor();
    assert.ok(await card.locator('img').evaluate(img=>img.complete&&img.naturalWidth>0));
    assert.deepEqual(metadataRequests,[],'no Kotatsu metadata lookup from catalogue');
    await page.evaluate(()=>{window.__readerFixture.redoFixture.failDetails=true;});
    await card.click();
    await workspace.getByRole('alert').filter({hasText:'Fixture details unavailable'}).waitFor();
    await card.waitFor();
    await page.evaluate(()=>{window.__readerFixture.redoFixture.failDetails=false;});
    await workspace.getByRole('button',{name:'Retry opening title',exact:true}).click();
    const details=workspace.locator('[data-ui="redo-details"]');
    const hero=details.locator('[data-ui="manga-detail-panel"]');
    await hero.getByRole('heading',{name:'Series',exact:true}).waitFor();
    const edges=await hero.evaluate(el=>{
      const art=el.querySelector('[data-ui="series-backdrop"]').getBoundingClientRect();
      const port=el.closest('.tsugi-reading-content');
      return {left:art.left,top:art.top,right:innerWidth-art.right,overflow:port.scrollWidth-port.clientWidth};
    });
    assert.ok(Object.values(edges).every(value=>Math.abs(value)<=1),'Kotatsu artwork fills the window behind the rail and header '+JSON.stringify(edges));
    const inspector=details.locator('.reader-series-inspector');
    await hero.locator('[data-page-support="conditional-images"]').getByText('Some chapter images may not be supported',{exact:true}).waitFor();
    await hero.locator('.reader-series-ratings strong').filter({hasText:'8.22/10'}).waitFor();
    await hero.locator('.reader-series-ratings strong').filter({hasText:'83/100'}).waitFor();
    assert.ok(await hero.locator('[data-provider-mark="kotatsu"]').evaluate(img=>img.complete&&img.naturalWidth>0));
    assert.equal(await hero.locator('.reader-series-ratings [data-provider-mark="mal"]').count(),1);
    assert.equal(await hero.locator('.reader-series-ratings [data-provider-mark="anilist"]').count(),1);
    assert.equal(await inspector.locator('.reader-series-fact-count').filter({hasText:'Source chapters'}).locator('dd').textContent(),'2');
    assert.equal(await inspector.locator('.reader-series-fact-count').filter({hasText:'MAL published chapters'}).locator('dd').textContent(),'120');
    await inspector.getByText('Safe theme',{exact:true}).waitFor();
    assert.equal(await inspector.getByText('Plot spoiler',{exact:true}).count(),0);
    assert.deepEqual(metadataRequests,['mal','anilist','mangabaka']);
    assert.ok(await details.locator('.reader-series-inspector :is(.reader-series-progress,.reader-series-details,.reader-series-provider,.yomi-facts,.reader-series-score-grid>div,.reader-series-related), .tsugi-series-chapters :is(.tsugi-chapter-list-item,.reader-chapter-jump-disclosure)').evaluateAll(rows=>rows.every(el=>getComputedStyle(el).borderBottomWidth==='0px'&&getComputedStyle(el).borderTopWidth==='0px')));
    await assertReaderHeroSeam(page,hero);
    if(screenshotDir) {
      await page.screenshot({path:join(screenshotDir,`kotatsu-hero-${width}.png`),animations:'disabled'});
      await inspector.locator('.reader-series-progress').evaluate(el=>el.scrollIntoView({block:'start'}));
      await page.screenshot({path:join(screenshotDir,`kotatsu-inspector-${width}.png`),animations:'disabled'});
      await hero.evaluate(el=>el.closest('.tsugi-reading-content').scrollTo({top:0,behavior:'instant'}));
    }
    await details.getByRole('button',{name:'Add to library',exact:true}).click();
    await details.getByRole('button',{name:'Remove from library',exact:true}).waitFor();
    await details.getByText('Kotatsu Redo · ' + sourceName).waitFor();
    assert.equal(await details.locator('[data-count-badge="heading"]').innerText(),'2');
    const chapterFilter=details.getByLabel('Find a chapter',{exact:true});
    await chapterFilter.fill('Other group');
    assert.equal(await details.locator('.reader-chapter-release').innerText(),'Other group');
    await details.locator('.reader-chapter-jump-disclosure > summary').click();
    const choice=details.locator('[data-ui="manga-chapter-jump"] [data-chapter-jump-id]').filter({hasText:'2'});
    await choice.waitFor();assert.match(await choice.getAttribute('aria-label'),/Choose a release for/);await choice.click();
    const versions=details.locator('.tsugi-chapter-versions[open]');
    await versions.waitFor();
    assert.equal(await chapterFilter.inputValue(),'');
    assert.deepEqual(await versions.locator('[data-engine-chapter]').evaluateAll(rows=>rows.map(row=>row.dataset.engineChapter)),[mangaId+':72',mangaId+':73']);
    await details.locator('.reader-chapter-jump-disclosure > summary').click();
    const chapter=details.locator('[data-engine-chapter="'+chapterId+'"]');
    await page.mouse.move(1,1);
    await page.evaluate(()=>document.activeElement?.blur());
    const rowPaint = () => details.locator('.tsugi-chapter-list-item').evaluateAll(rows => {
      const ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
      return rows.map(row => {
        const style=getComputedStyle(row);
        ctx.clearRect(0,0,1,1);
        ctx.fillStyle=style.backgroundColor;
        ctx.fillRect(0,0,1,1);
        return {alpha:ctx.getImageData(0,0,1,1).data[3],image:style.backgroundImage,width:row.getBoundingClientRect().width};
      });
    });
    const solidHover=await page.evaluate(()=>matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more)').matches);
    const hoverTint=alpha=>solidHover ? alpha===255 : alpha>=25&&alpha<=40;
    const [base, alternate] = await rowPaint();
    assert.ok(base.alpha===0&&alternate.alpha===0&&base.image==='none'&&alternate.image==='none','idle chapter rows share the ambient material without stripes');
    assert.ok(Math.abs(base.width-alternate.width)<1);
    await chapter.hover();
    const [hovered, sibling] = await rowPaint();
    assert.ok(hoverTint(hovered.alpha)&&sibling.alpha===0,'hover tints only the target row: '+JSON.stringify([hovered,sibling]));
    await page.mouse.move(1,1);
    await chapter.focus();
    const [focused, idle] = await rowPaint();
    assert.ok(hoverTint(focused.alpha)&&idle.alpha===0,'keyboard focus matches the hover preference');
    await page.keyboard.press('Tab');
    assert.equal(await page.locator(':focus-visible').count(),1);
    await page.mouse.move(1,1);
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,`redo-details-${width}.png`),animations:'disabled'});
    await page.evaluate(()=>{window.__readerFixture.redoFixture.failChapter=true;});
    await chapter.click();
    await workspace.getByRole('alert').filter({hasText:'Fixture chapter unavailable'}).waitFor();
    assert.equal(await page.evaluate(()=>window.__readerFixture.redoFixture.active),null);
    await page.evaluate(()=>{window.__readerFixture.redoFixture.failChapter=false;});
    await workspace.getByRole('button',{name:'Retry chapter',exact:true}).click();
    const reader=page.locator('.tsugi-chapter-reader');
    await reader.waitFor();
    assert.equal(await reader.getAttribute('data-mode'),'single');
    await page.waitForFunction(()=>{const img=document.querySelector('[data-reader-page="0"] img');return img?.complete&&img.naturalWidth===16&&img.naturalHeight===24;});
    const firstSession=await page.evaluate(()=>window.__readerFixture.redoFixture.active);
    const comments=reader.locator('header').getByRole('button',{name:'Chapter comments',exact:true});
    const commentsBox=await comments.boundingBox();
    assert.ok(commentsBox && commentsBox.width>=44 && commentsBox.height>=44 && commentsBox.x+commentsBox.width<=width);
    await comments.press('Enter');
    const record = await page.evaluate(()=>window.__readerFixture.chapterDiscussions[0]);
    assert.match(record.key,/^source-chapter:[a-f0-9]{64}$/,'Kotatsu opens a source-specific thread without a link');
    assert.equal(await reader.getByRole('textbox',{name:'Manga catalogue URL'}).count(),0);
    await comments.press('Enter');
    const legacyAt=await page.evaluate(()=>window.__readerFixture.requests.filter(a=>['chapter','page','progress','close-chapter'].includes(a.kind)).length);
    await reader.getByRole('button',{name:'Next page',exact:true}).click();
    await page.waitForFunction(()=>{const img=document.querySelector('[data-reader-page="1"] img');return img?.complete&&img.naturalWidth===16&&img.naturalHeight===24;});
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,`redo-shared-reader-${width}.png`),animations:'disabled'});
    await reader.getByRole('button',{name:'Chapters',exact:true}).first().click();
    await details.waitFor();
    await page.waitForFunction(()=>window.__readerFixture.redoFixture.active===null&&window.__readerFixture.redoFixture.progress?.index===1);
    assert.ok(avifRequests>0,"AVIF capability served for the decoded page");
    const avifBeforeReopen=avifRequests;
    // Reopen from catalogue, not a saved-row projection. Exact per-chapter
    // native progress must remain visible and no automatic write occurs.
    const writesBefore=await page.evaluate(()=>window.__readerFixture.requests.filter(a=>a.kind==='engine-read'&&a.request.kind==='progress').length);
    await hero.getByRole('button',{name:'Back',exact:true}).click();
    await card.click();
    await details.locator('.tsugi-chapter-list-item[data-read-state="resume"]').filter({has:page.locator('[data-engine-chapter="'+chapterId+'"]')}).waitFor();
    assert.equal(await page.evaluate(()=>window.__readerFixture.requests.filter(a=>a.kind==='engine-read'&&a.request.kind==='progress').length),writesBefore);
    await details.locator('.tsugi-chapter-list-item[data-read-state="resume"]').filter({has:page.locator('[data-engine-chapter="'+chapterId+'"]')}).waitFor();
    await page.mouse.move(1,1);
    await page.evaluate(()=>document.activeElement?.blur());
    const [resumed, untouched] = await rowPaint();
    assert.ok(resumed.alpha>=40&&resumed.alpha<=53&&untouched.alpha===0,'exact saved chapter retains its own translucent resume state: '+JSON.stringify([resumed,untouched]));
    await hero.getByRole('button',{name:'Back',exact:true}).click();
    await openHistory();
    const saved=workspace.locator('[data-ui="redo-saved"] .tsugi-manga-card').filter({hasText:'Original Redo title'});
    await saved.click();
    await hero.getByRole('button',{name:'Start or resume reading',exact:true}).click();
    await reader.waitFor();
    await page.waitForFunction(()=>{const img=document.querySelector('[data-reader-page="1"] img');return img?.complete&&img.naturalWidth===16&&img.naturalHeight===24;});
    assert.ok(avifRequests>avifBeforeReopen,"AVIF capability served again after reopening");
    assert.notEqual(await page.evaluate(()=>window.__readerFixture.redoFixture.active),firstSession);
    await comments.press('Enter');
    assert.equal(await page.evaluate(()=>window.__readerFixture.chapterDiscussions.at(-1)?.key),record.key,'the same Kotatsu chapter keeps its thread after reopening');
    await reader.getByRole('button',{name:'Chapters',exact:true}).first().click();
    await details.waitFor();
    // Two distinct volumes both start at chapter one, and neither next release
    // matches the completed chapter. The CTA must focus the actual next group
    // without opening an arbitrary edition or jumping back to volume one.
    await page.evaluate(()=>{const f=window.__readerFixture.redoFixture;f.progress={index:1,pageCount:2,finished:true};f.volumeReset=true;f.ambiguousNext=true;});
    await hero.getByRole('button',{name:'Back',exact:true}).click();
    await openHistory();
    await workspace.locator('[data-ui="redo-saved"] .tsugi-manga-card').filter({hasText:'Original Redo title'}).click();
    await hero.getByRole('heading',{name:title,exact:true}).waitFor();
    assert.equal(await details.locator('.reader-chapter-count').textContent(),'3');
    const reset=details.locator('[data-engine-chapter="'+mangaId+':74"]');
    assert.ok(await reset.isVisible(),'same chapter number in a different volume remains distinct');
    const beforeOpen=await page.evaluate(()=>window.__readerFixture.requests.filter(a=>a.kind==='engine-read'&&a.request.kind==='chapter').length);
    await hero.getByRole('button',{name:'Start or resume reading',exact:true}).click();
    await page.waitForFunction(id=>document.activeElement?.getAttribute('data-engine-chapter')===id,mangaId+':72');
    assert.deepEqual(await versions.locator('[data-engine-chapter]').evaluateAll(rows=>rows.map(row=>row.dataset.engineChapter)),[mangaId+':72',mangaId+':73']);
    assert.equal(await page.evaluate(()=>window.__readerFixture.requests.filter(a=>a.kind==='engine-read'&&a.request.kind==='chapter').length),beforeOpen);
    assert.equal(await inspector.locator('progress').getAttribute('value'),'1');
    assert.equal(await inspector.locator('progress').getAttribute('max'),'3');
    // Seed two already-persisted exact groups independently; the duplicate
    // alternative must not inherit another release's progress, nor a volume
    // reset inherit chapter one of the previous volume.
    await page.evaluate(id=>{const f=window.__readerFixture.redoFixture;f.otherProgress={[id+':73']:{index:0,pageCount:2,finished:false},[id+':74']:{index:1,pageCount:2,finished:true}};},mangaId);
    await hero.getByRole('button',{name:'Back',exact:true}).click();
    await workspace.locator('[data-ui="redo-saved"] .tsugi-manga-card').filter({hasText:title}).click();
    await details.waitFor();
    const rowState=id=>details.locator('.tsugi-chapter-list-item').filter({has:page.locator('[data-engine-chapter="'+id+'"]')}).getAttribute('data-read-state');
    assert.equal(await rowState(mangaId+':72'),'unread');
    assert.equal(await rowState(mangaId+':73'),'resume');
    assert.equal(await rowState(mangaId+':74'),'read');
    assert.equal(await inspector.locator('progress').getAttribute('value'),'2');
    // A malformed bridge result cannot silently count an unrelated chapter.
    await page.evaluate(()=>{window.__readerFixture.redoFixture.badProgress=true;});
    await hero.getByRole('button',{name:'Back',exact:true}).click();
    await workspace.locator('[data-ui="redo-saved"] .tsugi-manga-card').filter({hasText:title}).click();
    await workspace.getByRole('alert').filter({hasText:'Could not verify the Reader engine response.'}).waitFor();
    await page.evaluate(()=>{window.__readerFixture.redoFixture.badProgress=false;});
    await workspace.getByRole('button',{name:'Retry opening title',exact:true}).click();
    await details.waitFor();
    // Exact deterministic native failure blocks further reading; the prior
    // transient error continued to offer Retry. No website route or progress write.
    await page.evaluate(()=>{window.__readerFixture.redoFixture.unsupportedChapter=true;});
    await details.locator('[data-engine-chapter="'+chapterId+'"]').click();
    const unsupported=workspace.getByRole('alert').filter({hasText:'This source requires a feature Kotatsu Reader does not support.'});
    await details.getByText('Native reading unavailable',{exact:false}).first().waitFor();
    assert.equal(await details.locator('[data-engine-chapter="'+chapterId+'"]').isDisabled(),true);
    assert.equal(await unsupported.getByRole('button',{name:'Retry chapter',exact:true}).count(),0);
    const nativeWritesBefore=await page.evaluate(()=>window.__readerFixture.requests.filter(a=>a.kind==='engine-read'&&a.request.kind==='progress').length);
    const websiteOpensBefore=await page.evaluate(()=>(window.__readerFixture.redoWebSourceRequests??[]).filter(a=>a.kind==='open').length);
    assert.equal(await unsupported.getByRole('button',{name:'Open Web Sources',exact:true}).count(),0);
    assert.equal(await page.evaluate(()=>(window.__readerFixture.redoWebSourceRequests??[]).filter(a=>a.kind==='open').length),websiteOpensBefore);
    assert.equal(await page.evaluate(()=>window.__readerFixture.requests.filter(a=>a.kind==='engine-read'&&a.request.kind==='progress').length),nativeWritesBefore);
    await page.evaluate(()=>{window.__readerFixture.redoFixture.unsupportedChapter=false;});
    await rail.getByRole('button',{name:'Browse',exact:true}).click();
    await openHistory();
    await workspace.locator('[data-ui="redo-saved"] .tsugi-manga-card').filter({hasText:title}).click();
    await details.waitFor();
    await openSettings();
    const remove=(index)=>manage.locator('.yomi-redo-repository-row').filter({hasText:index}).getByRole('button',{name:'Remove',exact:true}).click();
    await remove(url);
    await manage.getByText(url,{exact:true}).waitFor({state:'detached'});
    await manage.getByText(replacement,{exact:true}).waitFor();
    await remove(replacement);
    await manage.getByText('No Kotatsu repositories added.',{exact:true}).waitFor();
    await settings.getByRole('button',{name:'Return to Browse',exact:true}).click();
    await openKotatsu();
    await page.locator('[data-ui="redo-repositories"]').getByText('No Kotatsu repositories added.',{exact:true}).waitFor();
    assert.equal(await page.locator('[data-ui="redo-repositories"]').locator('[data-repository-source],[data-engine-source]').count(),0);
    await openHistory();
    await workspace.locator('[data-ui="redo-saved"] .tsugi-manga-card').filter({hasText:'Original Redo title'}).waitFor();
    await openSettings();
    await field.fill(replacement);
    await manage.getByRole('button',{name:'Add repository',exact:true}).click();
    await manage.getByText(replacement,{exact:true}).waitFor();
    assert.equal(await manage.getByText(url,{exact:true}).count(),0);
    await rail.getByRole('button',{name:'Library',exact:true}).click();
    await page.getByText('Tsugi Original Fixture',{exact:true}).last().waitFor();
    const requests=await page.evaluate(()=>window.__readerFixture.requests);
    const engineRequests=requests.filter(a=>a.kind==='engine-read').map(a=>a.request);
    for(const kind of ['add-repository','refresh-repository','repository-sources','remove-repository']) {
      assert.ok(engineRequests.some(q=>q.kind===kind&&q.engine==='kotatsu-redo'&&q.url==='https://directory.example.org/kotatsu.json'));
    }
    assert.ok(engineRequests.some(q=>q.kind==='catalogue'&&q.page===2));
    assert.ok(engineRequests.some(q=>q.kind==='catalogue'&&q.mode==='search'&&q.query==='Original'));
    assert.ok(engineRequests.some(q=>q.kind==='cover'&&q.manga.id===mangaId));
    assert.ok(engineRequests.some(q=>q.kind==='progress'&&q.index===1&&q.session===firstSession));
    assert.ok(engineRequests.some(q=>q.kind==='close-chapter'&&q.session===firstSession));
    for(const q of engineRequests.filter(q=>['chapter','session-page','progress','close-chapter'].includes(q.kind))) {
      assert.deepEqual(q.chapter,{kind:'chapter',engine:'kotatsu-redo',id:chapterId});
    }
    assert.equal(requests.filter(a=>['chapter','page','progress','close-chapter'].includes(a.kind)).length,legacyAt);
    // A valid source cover remains cached across title visits. Test an actual
    // failed cover from a fresh renderer session, not a synthetic backend flag
    // which never reaches the native image queue after a successful cache hit.
    await page.evaluate(()=>sessionStorage.setItem('tsugi-fixture-failed-cover','yes'));
    await page.reload({waitUntil:'domcontentloaded'});
    await page.getByText('Tsugi Original Fixture',{exact:true}).last().waitFor();
    await rail.getByRole('button',{name:'Browse',exact:true}).click();
    await sourceList.locator(`[data-redo-source="${sourceId}"] .yomi-source-directory-main`).waitFor();
    await page.waitForFunction(id=>!document.querySelector(`[data-redo-source="${id}"] button`).disabled,sourceId);
    await openHistory();
    await workspace.locator('[data-ui="redo-saved"] .tsugi-manga-card').filter({hasText:title}).click();
    await hero.getByRole('heading',{name:title,exact:true}).waitFor();
    await hero.evaluate(el=>el.closest('.tsugi-reading-content').scrollTo({top:0,behavior:'instant'}));
    await hero.locator('.tsugi-manga-cover').scrollIntoViewIfNeeded();
    await page.waitForFunction(id=>window.__readerFixture.requests.some(a=>a.kind==='engine-read'&&a.request.kind==='cover'&&a.request.manga.id===id),mangaId);
    const artwork=hero.locator('[data-ui="series-backdrop"][data-artwork-provider="anilist"][data-artwork-kind="banner"]');
    await artwork.waitFor();
    assert.equal(await artwork.locator('img').getAttribute('src'),banner);
    assert.ok(await artwork.locator('img').evaluate(img=>img.complete&&img.naturalWidth===1600));
    assert.equal(await hero.locator('.tsugi-manga-cover img').count(),0,'failed cover did not impersonate a source image');
    await hero.locator('[data-page-support="conditional-images"]').getByText('Some chapter images may not be supported',{exact:true}).waitFor();
    const placeholder=hero.getByRole('img',{name:title,exact:true});
    await placeholder.waitFor();
    assert.equal(await placeholder.locator('span').isVisible(),width>560,'compact fallback portrait is icon-only; full heading and accessible name remain');
    assert.ok(await hero.getByRole('heading',{name:title,exact:true}).isVisible());
    if(screenshotDir) {
      await hero.evaluate(el=>el.closest('.tsugi-reading-content').scrollTo({top:0,behavior:'instant'}));
      await page.screenshot({path:join(screenshotDir,`kotatsu-fallback-${width}.png`),animations:'disabled'});
    }
    assert.deepEqual(errors,[]);
  } catch (error) {
    if (screenshotDir) await page.screenshot({path:join(screenshotDir,`redo-failure-${width}.png`)}).catch(()=>{});
    if (errors.length) console.error('Redo browser page errors:', errors);
    throw error;
  } finally {await page.unrouteAll({behavior:'ignoreErrors'}); await page.close();}
  }
  console.log(process.env.TSUGI_UNIFIED_SOURCES_ONLY==='1'?'PASS: Unified saved Kotatsu/Mihon list, Add/remove, catalogue return, compatible revision restart, changed-domain replacement review, shared filter, no library/install mutations (2048/440).':'PASS: Redo pasted repository, language/compatibility filtering, failed refresh recovery, catalogue, cover, shared Reader, save/close/resume, repository removal preserves history and Suwayomi library.');
}
