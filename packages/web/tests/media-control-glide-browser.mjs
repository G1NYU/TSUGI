import assert from 'node:assert/strict';
import { installStremioFixture } from './stremio-addons-browser.mjs';

/** Match the active switcher/footer across unrelated workspace rails, and
 * observe the actual selection marker while it moves and comes to rest. */
export async function verifyMediaControlGlideBrowser({browser,origin,installDesktopFixture}) {
  const pages=[];
  async function open(area, reducedMotion='no-preference') {
    const page=await browser.newPage({viewport:{width:1440,height:950},locale:'en-GB',reducedMotion});
    pages.push(page);
    page.setDefaultTimeout(14_000);
    await page.addInitScript({content:
      '('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')();('+(function(destination){
        if(top!==window)return;
        localStorage.setItem('tsugi-startup-area-v1',JSON.stringify(destination));
        localStorage.setItem('tsugi-onboarding-complete-v1','true');
        localStorage.setItem('tsugi.vault.intro','seen');
        window.__readerFixture.installed=true;
        const sourceId='eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
        localStorage.setItem('aiostreams-desktop-music-remember-v1','true');
        localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:sourceId,kind:'youtube-music',url:'https://music.youtube.com/'}]));
        localStorage.setItem('tsugi-recent-music-v1',JSON.stringify([{sourceId,playedAt:Date.now(),track:{id:'abcdefghijk',title:'Glide fixture song',artist:'Fixture'}}]));
        localStorage.setItem('tsugi-remembered-watch-profile-v1','1');
        localStorage.setItem('tsugi-streaming-destination-v1','"home"');
        const fixture=window.__stremioFixture;
        fixture.profiles[0].sources=[{sourceId:102,enabled:true,manifest:{id:'fixture.102',name:'Fixture stream',version:'1.0.0',resources:['stream'],configurable:false,configurationRequired:false,p2p:false,adult:false,catalogs:[]}}];
        fixture.profiles[0].history=[{updatedAt:Date.now()-1,progress:{mediaType:'series',itemId:'tt10001',videoId:'tt10001:2:7',title:'Glide fixture series',episodeTitle:'Seventh episode',positionMs:2340000,durationMs:6720000,completed:false}}];
      }).toString()+')('+JSON.stringify(area)+');'});
    await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    return page;
  }
  async function sampleGlide(scope,selected,target){
    await scope.locator('.tsugi-selection-glide').waitFor();
    return scope.evaluate(async (group,{selected,target})=>{
      const buttons=[...group.querySelectorAll(':scope > button')];
      const edge=element=>element.getBoundingClientRect().left;
      const marker=()=>group.querySelector('.tsugi-selection-glide');
      const original=edge(marker());
      buttons[target].click();
      const samples=[];
      let changed=false;
      for(let i=0;i<30;i++){
        await new Promise(resolve=>requestAnimationFrame(resolve));
        if(buttons[target].getAttribute('aria-pressed')==='true'||buttons[target].getAttribute('aria-current')==='page')changed=true;
        const point=marker();
        if(point)samples.push(edge(point));
      }
      return {original,samples,changed,final:edge(marker()),chosen:[...group.querySelectorAll(':scope > button')].findIndex(x=>x.matches('[aria-current="page"], [aria-pressed="true"]')),selected};
    },{selected,target});
  }
  async function checkGroup(label,group) {
    for(const [from,to] of [[0,1],[1,0]]) {
      const check=await sampleGlide(group,from,to);
      assert.equal(check.changed,true,label+' selection updates alongside the graphic');
      assert.equal(check.chosen,to,label+' correct accessible selected button');
      const low=Math.min(check.original,check.final),high=Math.max(check.original,check.final);
      assert.ok(high-low>24,label+' endpoints are distinct');
      assert.ok(check.samples.some(x=>x>low+3&&x<high-3),label+' selection moves through intervening positions');
    }
  }
  // Actual input dispatch, not a React handler called in isolation. Slow the
  // document timeline to 10% and reverse without waiting for the first glide.
  async function checkKeyboardGlide(page,label,group){
    const marker=group.locator('.tsugi-selection-glide'),first=group.locator(':scope > button').first(),second=group.locator(':scope > button').nth(1);
    const x=()=>marker.evaluate(el=>el.getBoundingClientRect().x);
    const cdp=await page.context().newCDPSession(page);
    await cdp.send('Animation.enable');
    await cdp.send('Animation.setPlaybackRate',{playbackRate:.1});
    try{
      const start=await x();
      const far=await second.evaluate(el=>el.getBoundingClientRect().x);
      await first.press('ArrowRight');
      await page.waitForFunction(({name,start,far})=>{
        const group=[...document.querySelectorAll('[data-selection-glide]')].find(el=>el.getAttribute('aria-label')===name);
        const x=group?.querySelector('.tsugi-selection-glide')?.getBoundingClientRect().x;
        return typeof x==='number'&&x>start+3&&x<far-3;
      },{start,far,name:await group.getAttribute('aria-label')});
      assert.ok(await second.evaluate(el=>el===document.activeElement&&el.matches('[aria-current="page"],[aria-pressed=true]')),label+' receives real keyboard focus/selection');
      await second.press('ArrowLeft');
      assert.ok(await first.evaluate(el=>el===document.activeElement&&el.matches('[aria-current="page"],[aria-pressed=true]')));
      assert.ok(await x()<far-2,label+' reverses instead of snapping to the right endpoint');
    }finally{
      await cdp.send('Animation.setPlaybackRate',{playbackRate:1});
      await cdp.detach();
    }
  }
  const measurements=new Map();
  async function measureRail(page,area) {
    for(const width of [1440,390]) {
      await page.setViewportSize({width,height:950});
      const rail=page.locator('[data-ui="tsugi-desktop-rail"]:visible').first();
      const value=await rail.evaluate(async node=>{
        const body=node.querySelector('.tsugi-rail-body');
        body.scrollTop=body.scrollHeight;
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        const nav=node.querySelector('.tsugi-rail-media'), footer=node.querySelector('[data-ui="tsugi-shared-rail-footer"]');
        const tools=node.querySelector('.tsugi-rail-utilities');
        return {offset:innerHeight-nav.getBoundingClientRect().top,footer:Number(footer.getBoundingClientRect().bottom),
          toolsBefore:!tools||!!(tools.compareDocumentPosition(nav)&Node.DOCUMENT_POSITION_FOLLOWING)};
      });
      const measure=measurements.get(width)??[];
      measurements.set(width,[...measure,{area,...value}]);
    }
    await page.setViewportSize({width:1440,height:950});
  }
  try {
    const home=await open('welcome');
    const homeQueue=home.getByRole('group',{name:'Choose an item to feature'});
    await homeQueue.getByRole('button',{name:/Glide fixture song/}).waitFor();
    const song=homeQueue.getByRole('button',{name:/Glide fixture song/});
    await song.focus();
    await home.keyboard.press('Enter');
    assert.equal(await song.getAttribute('aria-pressed'),'true','Home Up Next retains accessible selection without the strip');
    assert.equal(await homeQueue.locator('.tsugi-selection-glide').count(),0,'no colored bar before the Home thumbnails');
    assert.equal(await song.locator('.queue-indicator').count(),1,'the active row retains its icon');
    await home.close();
    const watch=await open('video');
    const watchHub=watch.locator('[data-ui="watch-hub-tabs"]');
    await watchHub.waitFor();
    await checkGroup('Watch browse',watchHub);
    await checkKeyboardGlide(watch,'Watch browse',watchHub);
    await measureRail(watch,'watch');
    await watch.close();
    const reader=await open('read');
    const manga=reader.locator('[data-page="read"]');
    const mangaNav=manga.getByRole('navigation',{name:'Library view',exact:true});
    await checkGroup('Manga library',mangaNav);
    await checkKeyboardGlide(reader,'Manga library',mangaNav);
    await manga.getByRole('button',{name:'Books',exact:true}).click();
    const books=reader.locator('[data-page="books"]');
    await books.getByRole('button',{name:'Light Novels',exact:true}).click();
    const novelNav=reader.getByRole('navigation',{name:'Light Novels views',exact:true});
    await checkGroup('Light Novels',novelNav);
    await checkKeyboardGlide(reader,'Light Novels',novelNav);
    await measureRail(reader,'reader');
    await reader.close();
    const music=await open('music');
    const musicPage=music.locator('[data-page="music"]');
    await musicPage.getByRole('navigation',{name:'Music sections'}).getByRole('button',{name:'Library',exact:true}).click();
    await checkGroup('Music collection',musicPage.getByRole('navigation',{name:'Music collection'}));
    await checkGroup('Music source filter',musicPage.getByRole('group',{name:'Filter music source'}));
    await measureRail(music,'music');
    await music.close();
    const vault=await open('vault');
    const vaultRoot=vault.locator('[data-page="vault"]');
    await vaultRoot.getByRole('navigation',{name:'Vault tools',exact:true}).getByRole('button',{name:'Open folder',exact:true}).waitFor();
    await measureRail(vault,'vault');
    for(const [width,values] of measurements) {
      assert.equal(values.length,4);
      assert.ok(values.every(value=>value.toolsBefore));
      const offsets=values.map(value=>value.offset);
      assert.ok(Math.max(...offsets)-Math.min(...offsets)<=1,
        'Media switcher has one shared baseline at '+width+': '+JSON.stringify(values));
    }
    const filters=vaultRoot.getByRole('group',{name:'Download type',exact:true});
    await checkGroup('Vault',filters);
    await checkKeyboardGlide(vault,'Vault filters',filters);
    await vault.emulateMedia({reducedMotion:'reduce'});
    await filters.getByRole('button',{name:'Books',exact:true}).click();
    const selected=filters.getByRole('button',{name:'Books',exact:true});
    assert.equal(await selected.getAttribute('aria-pressed'),'true');
    assert.equal(await filters.locator('.tsugi-selection-glide').evaluate(node=>node.getAnimations().length),0,'reduced motion uses a static marker');
    console.log('PASS: all four media rails share a baseline at two widths; six real tab and filter groups glide in both directions and respect reduced motion; Home Up Next selects without a strip.');
  }finally{await Promise.all(pages.map(page=>page.close()));}
}
