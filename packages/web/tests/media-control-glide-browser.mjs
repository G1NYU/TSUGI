import assert from 'node:assert/strict';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

/** Match the active switcher/footer across unrelated workspace rails, and
 * observe the actual selection marker while it moves and comes to rest. */
export async function verifyMediaControlGlideBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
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
  async function checkGroup(label,group) {
    const page=group.page();
    const marker=group.locator('.tsugi-selection-glide[data-ready]:not([hidden])');
    const cdp=await page.context().newCDPSession(page);
    await cdp.send('Animation.enable');
    try {
      for(const to of [1,0]) {
        await marker.waitFor();
        await marker.evaluate(async point=>{
          await Promise.allSettled(point.getAnimations().map(animation=>animation.finished));
        });
        // Sample the browser's real transform transition at known times rather
        // than relying on 30 frames having elapsed on a busy CI runner.
        await cdp.send('Animation.setPlaybackRate',{playbackRate:0});
        try {
          const button=group.locator(':scope > button').nth(to);
          await button.click();
          assert.ok(await button.evaluate(el=>el.matches('[aria-current="page"],[aria-pressed="true"]')),
            label+' selects the correct accessible button');
          const check=await marker.evaluate(point=>{
            const move=point.getAnimations().find(animation=>animation.transitionProperty==='transform');
            if(!move)return null;
            const duration=move.effect.getComputedTiming().activeDuration;
            const at=fraction=>{
              move.currentTime=duration*fraction;
              return new DOMMatrixReadOnly(getComputedStyle(point).transform).m41;
            };
            const start=at(0), middle=at(.35), end=at(1);
            move.finish();
            return {start,middle,end};
          });
          assert.ok(check,label+' creates an actual transform transition');
          const low=Math.min(check.start,check.end),high=Math.max(check.start,check.end);
          assert.ok(high-low>24,label+' endpoints are distinct: '+JSON.stringify(check));
          assert.ok(check.middle>low+3&&check.middle<high-3,label+' selection moves through intervening positions');
        }finally{
          await cdp.send('Animation.setPlaybackRate',{playbackRate:1});
        }
      }
    }finally{await cdp.detach();}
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
      const brand=rail.getByRole('button',{name:'All media',exact:true});
      const mark=brand.locator('[data-ui="tsugi-pictorial-mark"]');
      await mark.waitFor();
      await mark.evaluate(image=>image.decode());
      const brandBounds=await brand.boundingBox(),markBounds=await mark.boundingBox();
      assert.ok(brandBounds&&markBounds&&Math.abs(markBounds.width-24)<=.5&&Math.abs(markBounds.height-24)<=.5&&
        markBounds.x>=brandBounds.x+4&&markBounds.y>=brandBounds.y+4,area+' gives the original mark room inside its existing hit target: '+JSON.stringify({width,brandBounds,markBounds}));
      const compact=width===390||area==='watch';
      assert.equal(await brand.locator('.tsugi-brand-wordmark').isVisible(),!compact,area+' uses the mark alone on icon-only rails');
      if(compact)assert.ok(Math.abs((brandBounds.x+brandBounds.width/2)-(markBounds.x+12))<=1,area+' centers the pictorial mark');
      await brand.focus();
      assert.ok(await brand.evaluate(node=>document.activeElement===node),area+' keeps the branded Home button keyboard reachable');
      await brand.evaluate(node=>node.blur());
      await rail.locator('.tsugi-rail-body').evaluate(node=>node.scrollTop=0);
      if(screenshotDir)await rail.screenshot({path:join(screenshotDir,'sidebar-'+area+'-'+width+'.png'),animations:'disabled'});
      if(area==='watch'&&width===1440){
        const toggle=rail.getByRole('button',{name:'Expand sidebar',exact:true});
        await toggle.press('Enter');
        const collapse=rail.getByRole('button',{name:'Collapse sidebar',exact:true});
        await page.waitForFunction(()=>Math.abs(document.querySelector('.tsugi-watch-shared-rail').getBoundingClientRect().width-221)<1);
        assert.ok(await brand.locator('.tsugi-brand-wordmark').isVisible());
        const [logo,button]=await Promise.all([mark.boundingBox(),collapse.boundingBox()]);
        assert.ok(logo&&button&&Math.abs(logo.y+logo.height/2-button.y-button.height/2)<1,'Watch puts the emblem and frameless toggle on one baseline');
        assert.ok(await collapse.evaluate(node=>node===document.activeElement&&getComputedStyle(node).borderStyle==='none'),'keyboard collapse keeps focus and no square frame');
        await collapse.evaluate(node=>node.blur());
        if(screenshotDir)await rail.screenshot({path:join(screenshotDir,'sidebar-watch-expanded.png'),animations:'disabled'});
        await collapse.press('Enter');
        await page.waitForFunction(()=>Math.abs(document.querySelector('.tsugi-watch-shared-rail').getBoundingClientRect().width-72)<1);
      }
      const mediaIcons=await rail.locator('.tsugi-rail-media button svg').evaluateAll(nodes=>
        nodes.map(svg=>[svg.closest('button').dataset.name,svg.dataset.tsugiIcon,svg.getAttribute('stroke-width')]));
      assert.deepEqual(mediaIcons,[['video','Clapperboard','1.75'],['music','AudioLines','1.75'],
        ['read','BookOpen','1.75'],['vault','Vault','1.75']],area+' uses the shared media icons');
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
    await measureRail(reader,'reader');
    await manga.getByRole('button',{name:'Books',exact:true}).click();
    const books=reader.locator('[data-page="books"]');
    await books.getByRole('button',{name:'Light Novels',exact:true}).click();
    const novelNav=reader.getByRole('navigation',{name:'Light Novels views',exact:true});
    await checkGroup('Light Novels',novelNav);
    await checkKeyboardGlide(reader,'Light Novels',novelNav);
    await reader.close();
    const music=await open('music');
    const musicPage=music.locator('[data-page="music"]');
    await musicPage.getByRole('navigation',{name:'Music sections'}).getByRole('button',{name:'Library',exact:true}).click();
    await checkGroup('Music collection',musicPage.getByRole('navigation',{name:'Music collection'}));
    await musicPage.getByRole('navigation',{name:'Music sections'}).getByRole('button',{name:'Songs',exact:true}).click();
    const sourceFilter=musicPage.getByRole('combobox',{name:'Filter music source',exact:true});
    await sourceFilter.focus();
    await music.keyboard.press('Enter');
    const sourcePopup=music.locator('.tsugi-library-source-popup[role="listbox"]');
    await sourcePopup.waitFor();
    assert.equal(await sourcePopup.evaluate(node=>getComputedStyle(node).animationName),'tsugi-player-choice-in',
      'the source combobox uses the shared short frosted-menu entrance instead of a tab underline');
    await music.keyboard.press('Escape');
    await sourcePopup.waitFor({state:'hidden'});
    assert.equal(await sourceFilter.textContent(),'All sources','escape does not select a source');
    await music.waitForFunction(()=>document.activeElement?.dataset.musicNavKey==='library-source-filter');
    await measureRail(music,'music');
    await music.close();
    const vault=await open('vault');
    const vaultRoot=vault.locator('[data-page="vault"]');
    await vaultRoot.getByRole('navigation',{name:'Vault tools',exact:true}).getByRole('button',{name:'Open folder',exact:true}).waitFor();
    await measureRail(vault,'vault');
    for(const [width,values] of measurements) {
      assert.equal(values.length,4);
      assert.ok(values.every(value=>value.toolsBefore));
      const compact=values.find(value=>value.area==='watch');
      assert.ok(compact.offset>0&&compact.footer<=951,'Watch vertical media switcher and footer remain reachable');
      const offsets=values.filter(value=>value.area!=='watch').map(value=>value.offset);
      assert.ok(Math.max(...offsets)-Math.min(...offsets)<=1,
        'Standard media switchers share one baseline at '+width+': '+JSON.stringify(values));
    }
    const dock=page=>page.locator('.tsugi-rail-media:visible').last();
    const current=(page,name)=>dock(page).locator('[aria-current="page"]').filter({has:page.locator('svg')}).and(dock(page).getByRole('button',{name,exact:true}));
    const marker=page=>dock(page).locator('.tsugi-selection-glide');
    // The width sweep above includes the vertical dock. First let the effect
    // finish aligning to the restored desktop layout.
    await vault.waitForFunction(()=>{
      const current=document.querySelector('[data-page="vault"] .tsugi-rail-media > [data-name="vault"][aria-current="page"]');
      const marker=current?.parentElement.querySelector('.tsugi-selection-glide[data-ready]:not([hidden])');
      if(!marker||marker.getAnimations().length) return false;
      const button=current.getBoundingClientRect(),pill=marker.getBoundingClientRect();
      return Math.abs(pill.x-button.x-1)<1&&Math.abs(pill.y-button.y-1)<1;
    });
    const beforeX=await marker(vault).evaluate(node=>node.getBoundingClientRect().x);
    const musicTargetX=await dock(vault).getByRole('button',{name:'Music',exact:true}).evaluate(node=>node.getBoundingClientRect().x+1);
    const cdp=await vault.context().newCDPSession(vault);
    await cdp.send('Animation.enable');
    // Freeze the document clock before dispatching real input. A busy runner
    // can miss every frame of a 220ms animation even at 10% speed. Sample the
    // actual rendered effect at known times instead of racing its completion.
    await cdp.send('Animation.setPlaybackRate',{playbackRate:0});
    async function workspacePill(){
      const effect=await marker(vault).evaluateHandle(node=>node.getAnimations().find(animation=>
        animation.effect?.getKeyframes().some(frame=>frame.translate&&frame.translate!=='0px 0px')));
      assert.equal(await effect.evaluate(animation=>animation instanceof Animation),true,'workspace navigation created a real pill animation');
      return effect;
    }
    const paintAt=(effect,fraction)=>effect.evaluate((animation,point)=>{
      const element=animation.effect.target;
      animation.currentTime=animation.effect.getComputedTiming().activeDuration*point;
      return element.getBoundingClientRect().x;
    },fraction);
    try{
      const currentVault=await current(vault,'Vault').elementHandle();
      await dock(vault).getByRole('button',{name:'Movies & TV',exact:true}).press('ArrowRight');
      await vault.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Music');
      assert.equal(await currentVault.getAttribute('aria-current'),'page','arrow keys move focus without leaving the current workspace');
      await vault.keyboard.press('Enter');
      await current(vault,'Music').waitFor();
      await vault.waitForFunction(()=>document.activeElement?.matches('.tsugi-rail-media > [data-name="music"][aria-current="page"]'));
      const outbound=await workspacePill();
      const departed=await paintAt(outbound,0);
      assert.ok(Math.abs(departed-beforeX)<2,'the pill departs exactly from the previous workspace: '+JSON.stringify({departed,beforeX,musicTargetX}));
      const middle=await paintAt(outbound,.24);
      assert.ok(middle<beforeX-3&&middle>musicTargetX+3,'the rendered pill crosses intermediate pixels');
      // Reverse while the first animation is still crossing the rail.
      await dock(vault).getByRole('button',{name:'Vault',exact:true}).click();
      await current(vault,'Vault').waitFor();
      const inbound=await workspacePill();
      const reversed=await paintAt(inbound,0);
      const returning=await paintAt(inbound,.24);
      assert.ok(Math.abs(reversed-middle)<2,'on rapid reversal the new pill starts at the old pill’s painted location: '+JSON.stringify({middle,reversed}));
      assert.ok(returning>reversed+3&&returning<beforeX,'the pill glides back instead of snapping to Vault');
      assert.ok(Math.abs((await paintAt(inbound,1))-beforeX)<2,'the pill settles on the selected Vault button');
      await Promise.all([outbound.dispose(),inbound.dispose()]);
    }finally{
      await cdp.send('Animation.setPlaybackRate',{playbackRate:1});
      await cdp.detach();
    }
    await dock(vault).getByRole('button',{name:'Music',exact:true}).click();
    await current(vault,'Music').waitFor();
    await vault.setViewportSize({width:480,height:480});
    await vault.emulateMedia({reducedMotion:'reduce'});
    await current(vault,'Music').press('ArrowDown');
    await vault.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Read');
    await vault.keyboard.press('Enter');
    await current(vault,'Read').waitFor();
    assert.equal(await marker(vault).evaluate(node=>node.getAnimations().length),0,'reduced motion never animates a workspace change');
    const rows=await dock(vault).getByRole('button').evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().toJSON()));
    assert.ok(rows.every((row,i)=>i===0||(row.y>=rows[i-1].bottom&&Math.abs(row.x-rows[0].x)<1)),'compact dock keeps four separate vertical targets');
    await dock(vault).getByRole('button',{name:'Movies & TV',exact:true}).click();
    await vault.locator('[data-ui="watch-hub-tabs"]').waitFor();
    await current(vault,'Movies & TV').waitFor();
    await dock(vault).getByRole('button',{name:'Vault',exact:true}).click();
    await current(vault,'Vault').waitFor();
    await vault.setViewportSize({width:1440,height:950});
    await vault.emulateMedia({reducedMotion:'no-preference'});
    const filters=vaultRoot.getByRole('group',{name:'Download type',exact:true});
    await checkGroup('Vault',filters);
    await checkKeyboardGlide(vault,'Vault filters',filters);
    await vault.emulateMedia({reducedMotion:'reduce'});
    await filters.getByRole('button',{name:'Books',exact:true}).click();
    const selected=filters.getByRole('button',{name:'Books',exact:true});
    assert.equal(await selected.getAttribute('aria-pressed'),'true');
    assert.equal(await filters.locator('.tsugi-selection-glide').evaluate(node=>node.getAnimations().length),0,'reduced motion uses a static marker');
    console.log('PASS: standard media rails align and compact Watch stays reachable at two widths; five tab/filter groups retain directional glide, and the Library source dropdown uses the shared short entrance with keyboard focus restoration. Home Up Next selects without a strip. The dock respects reduced motion and keeps all four routes reachable.');
  }finally{await Promise.all(pages.map(page=>page.close()));}
}
