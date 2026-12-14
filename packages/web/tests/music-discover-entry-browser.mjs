import assert from 'node:assert/strict';
import { join } from 'node:path';
import { verifyCinematicTileAndMenuMotion } from './cinematic-motion-browser.mjs';

export async function verifyMusicDiscoverEntryBrowser({browser,origin,installDesktopFixture,screenshotDir}){
  const page=await browser.newPage({viewport:{width:1440,height:940},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(13_000);
  const yt='eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
  const artRequests=[];
  const trackTitle='大きく長いタイトル — A very long song title · Live from the end of the world';
  try {
    await page.addInitScript({content:`(${installDesktopFixture.toString()})(false,${JSON.stringify(trackTitle)});localStorage.setItem('tsugi-startup-area-v1','"music"');localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('tsugi.landscape.local-only','true');localStorage.setItem('aiostreams-desktop-music-remember-v1','true');localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:'${yt}',kind:'youtube-music',url:'https://music.youtube.com/'}]));`});
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin===origin)return route.continue();
      if(url.hostname.endsWith('.ytimg.com')||url.hostname.endsWith('.googleusercontent.com')){artRequests.push(url.href);return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640"><defs><linearGradient id="a"><stop stop-color="#24174f"/><stop offset="1" stop-color="#a66750"/></linearGradient></defs><rect width="640" height="640" fill="url(#a)"/><circle cx="406" cy="275" r="155" fill="#cca17b"/><path d="M0 640V510L640 262V640Z" fill="#231c42"/></svg>'});}
      return route.abort();
    });
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    const music=page.locator('[data-page="music"]');
    const feature=music.getByRole('region',{name:'Featured music',exact:true});
    const nav=music.getByRole('navigation',{name:'Music sections'});
    await feature.getByRole('heading',{name:trackTitle,exact:true}).waitFor();
    assert.equal(await feature.getAttribute('data-spotlight'),'editorial');
    const initialRequest=await page.evaluate(()=>window.__readerFixture.nativeMessages.filter(msg=>msg.type==='music-audio-load').length);
    const entry=music.getByRole('region',{name:'Explore music',exact:true});
    const banner=feature.locator('img.oto-discover-banner-img');
    await banner.evaluate(img=>img.decode());
    assert.match(await banner.getAttribute('src'),/lh3\.googleusercontent\.com\/tsugi-fixture=/,'the hero uses the actual catalogue response art, not a local sample');
    assert.ok(artRequests.some(url=>url.includes('tsugi-fixture')),'the catalogue artwork reached the image loader');
    assert.ok(await page.evaluate(()=>window.__readerFixture.musicMetadataRequests.some(message=>message.operation==='home')),'the connected provider was called for Home');
    await verifyCinematicThemeMaterials({page,music,nav,screenshotDir});
    const header=music.locator('.oto-topbar[data-discover-available]');
    assert.equal(await header.getByRole('button',{name:/Search|Discover|Library/}).count(),0,'the sidebar owns Search, Discover and Library');
    assert.equal(await header.getByRole('button',{name:'Open saved tracks',exact:true}).count(),1);
    await verifyCinematicTileAndMenuMotion(page,{tile:entry.locator('.discover-tile').first(),
      more:entry.getByRole('button',{name:'More actions for Fixture playlist'}),menu:page.getByRole('menu',{name:'Actions for Fixture playlist'}),
      screenshotDir,tag:'discover'});

    await nav.getByRole('button',{name:'Library',exact:true}).press('Enter');
    assert.equal(await music.getAttribute('data-music-view'),'library');
    assert.equal(await nav.getByRole('button',{name:'Library',exact:true}).getAttribute('aria-current'),'page');
    await nav.getByRole('button',{name:'Discover',exact:true}).press('Enter');
    await feature.getByRole('heading',{name:trackTitle,exact:true}).waitFor();
    assert.equal(await nav.getByRole('button',{name:'Discover',exact:true}).getAttribute('aria-current'),'page');
    const catalogue=entry.getByRole('button',{name:/Browse catalogue/});
    await catalogue.press('Shift+Tab');
    await catalogue.focus();
    assert.ok(await catalogue.evaluate(button=>button.matches(':focus-visible')&&getComputedStyle(button).outlineWidth==='2px'),'the quieter rail still has a visible keyboard focus ring');
    await catalogue.press('Enter');
    assert.ok(await music.locator('.tsugi-catalog-lane').first().evaluate(node=>node===document.activeElement));
    const firstLane=music.locator('.tsugi-catalog-lane').first();
    await firstLane.getByRole('button',{name:trackTitle}).click({button:'right'});
    const trackMenu=page.getByRole('menu',{name:`Actions for ${trackTitle}`});
    await trackMenu.getByRole('menuitem',{name:'Add to queue',exact:true}).waitFor();
    await trackMenu.getByRole('menuitem',{name:'Play next',exact:true}).waitFor();
    await page.keyboard.press('Escape');
    await feature.getByRole('button',{name:'Feature Fixture playlist',exact:true}).click();
    await feature.getByRole('heading',{name:'Fixture playlist',exact:true}).waitFor();
    await feature.getByRole('button',{name:`Feature ${trackTitle}`,exact:true}).click();
    assert.equal(await page.evaluate(()=>window.__readerFixture.nativeMessages.filter(msg=>msg.type==='music-audio-load').length),initialRequest);
    if(screenshotDir) {
      await feature.evaluate(node=>window.scrollTo(0,0));await page.screenshot({path:join(screenshotDir,'TSUGI Music Discover in app.png'),animations:'disabled'});
    }
    const assertDiscoverEdges=async(gutter)=>{
      const edges=await music.evaluate(node=>{
        const area=node.querySelector('.tsugi-discovery-workspace').getBoundingClientRect();
        const rail=node.querySelector('.tsugi-desktop-rail').getBoundingClientRect();
        const hero=node.querySelector('.oto-discover-editorial').getBoundingClientRect();
        const source=node.querySelector('.oto-source-status');
        const left=selector=>node.querySelector(selector).getBoundingClientRect().left;
        const right=selector=>node.querySelector(selector).getBoundingClientRect().right;
        return {area:[area.left,area.right],railRight:rail.right,hero:[hero.left,hero.right],
          left:['.oto-breadcrumb','.oto-discover-hero-copy','.oto-discover-row-head h3','.discovery-grid[data-appearance="rail"]',
            '.oto-discover-pick-grid','.oto-source-status > span'].map(left),
          right:['.oto-discover-top-actions','.discovery-grid[data-appearance="rail"]','.oto-discover-pick-grid','.oto-source-status'].map(right),
          divider:getComputedStyle(source).borderBlockEndWidth};
      });
      assert.ok(edges.left.every(x=>Math.abs(x-edges.area[0])<1)&&edges.right.every(x=>Math.abs(x-edges.area[1])<1),
        'hero, collections and source use the same content gutter as the lower shelves: '+JSON.stringify(edges));
      assert.equal(edges.divider,'0px','no divider separates Browsing from the next shelf');
      assert.ok(Math.abs(edges.area[0]-edges.railRight-gutter)<1&&Math.abs(edges.hero[1]-edges.area[1]-gutter)<1,
        'the content frame gives the rail and far edge equal space: '+JSON.stringify(edges));
      assert.ok(Math.abs(edges.hero[0]-edges.railRight)<1,'hero art still reaches the rail');
    };
    for(const [width,gutter] of [[2048,40],[1600,40],[1599,32]]){
      await page.setViewportSize({width,height:1124});
      await assertDiscoverEdges(gutter);
    }
    await page.setViewportSize({width:1440,height:940});
    const featuredCollection=entry.locator('.oto-discover-pick-target').first();
    assert.equal(await featuredCollection.locator('.oto-discover-pick-copy small').textContent(),'Playlist');
    assert.equal(await entry.locator('.oto-discover-pick-target .oto-discover-pick-arrow, .oto-discover-pick-target > svg').count(),0,
      'featured cards are still semantic buttons but no longer show an open arrow');
    assert.ok(await entry.getByRole('button',{name:'All music'}).locator('svg').isVisible(),'the unmarked catalogue link keeps its arrow');
    await page.setViewportSize({width:768,height:900});
    await assertDiscoverEdges(22);
    const shelf=await entry.evaluate(node=>[...node.querySelectorAll('.discover-tile')].map(tile=>{
      const box=tile.getBoundingClientRect();const title=tile.querySelector('strong').getBoundingClientRect();
      return {x:box.x,y:box.y,w:box.width,h:box.height,titleInset:title.y-box.y};
    }));
    // At 768 px the rail used to leave ~112 px pills in a 4-column row.
    assert.equal(new Set(shelf.map(tile=>Math.round(tile.x))).size,2,'Discover responds to its available width beside the rail');
    assert.equal(new Set(shelf.map(tile=>Math.round(tile.y))).size,2,'four shortcuts form two rows at intermediate width');
    assert.ok(shelf.every(tile=>tile.w>=160&&Math.abs(tile.h-shelf[0].h)<1),'equal shortcut height');
    assert.ok(Math.abs(shelf[0].titleInset-shelf[1].titleInset)<1&&Math.abs(shelf[2].titleInset-shelf[3].titleInset)<1,'titles line up within each row');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'discover-aligned-shelf-768.png'),animations:'disabled'});
    await page.setViewportSize({width:390,height:900});
    await assertDiscoverEdges(12);
    assert.ok(await entry.evaluate(node=>node.scrollWidth<=node.clientWidth+1),'the entry tiles fit at 390px with the real rail');
    assert.ok(await header.evaluate(node=>{const box=node.getBoundingClientRect();return box.left>=0&&box.right<=innerWidth;}));
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'TSUGI Music Discover compact.png'),animations:'disabled'});
    await page.setViewportSize({width:1440,height:940});
    await entry.getByRole('button',{name:/Anime Music Explore openings/}).click();
    await music.getByRole('region',{name:'Anime Music',exact:true}).waitFor();
    await nav.getByRole('button',{name:'Discover',exact:true}).click();
    await feature.evaluate(node=>{window.__initialDiscoverHero=node;});
    await feature.getByRole('button',{name:'Play',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('[aria-label="Featured music"]')?.dataset.spotlight==='playing');
    const assertFrame=async(label,selection)=>{
      assert.equal(await feature.getAttribute('data-spotlight'),selection,label);
      assert.ok(await feature.evaluate(node=>node===window.__initialDiscoverHero),'playing/pausing keeps the actual redesigned hero mounted');
      assert.equal(await music.locator('.oto-feature').count(),0,'the legacy layout never returns');
      assert.equal(await music.locator('.tsugi-music-section-header').isVisible(),false,'the old Discover heading stays hidden');
      const state=await feature.evaluate(node=>{
        const art=node.querySelector('.oto-discover-hero-art');
        const css=getComputedStyle(node), artCss=art&&getComputedStyle(art);
        return {base:css.backgroundColor,mask:artCss?.maskImage,full:node.scrollWidth<=node.clientWidth+1};
      });
      assert.equal(state.base,'rgba(0, 0, 0, 0)','no opaque canvas draws a hard line over the current album atmosphere');
      assert.match(state.mask,/linear-gradient.*rgba\(0, 0, 0, 0\)/,'the active art fades into the same underlying surface');
      assert.ok(state.full,label+' fits the workspace');
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,`discover-${label}-${page.viewportSize().width}.png`),animations:'disabled'});
    };
    await assertFrame('playing','playing');
    const original=await feature.locator('.oto-discover-playing-art').evaluate(node=>getComputedStyle(node).filter);
    const projected=music.locator('.oto-workspace-backdrop .oto-workspace-art');
    await projected.waitFor();
    assert.match(original,/blur\(40px\)/,'the existing playing hero blur is unchanged');
    assert.match(await projected.evaluate(node=>getComputedStyle(node).filter),/blur\(44px\)/,'the expanded album-art projection is unchanged');
    const player=music.getByRole('region',{name:'Music player',exact:true});
    const pause=()=>player.getByRole('button',{name:'Pause',exact:true}).click();
    const resume=()=>player.getByRole('button',{name:'Play',exact:true}).click();
    await pause();
    await player.getByRole('button',{name:'Play',exact:true}).waitFor();
    await assertFrame('paused','playing');
    assert.equal(await feature.getAttribute('data-playback-paused'),'true');
    await resume();
    await player.getByRole('button',{name:'Pause',exact:true}).waitFor();
    await assertFrame('resumed','playing');
    await feature.getByRole('button',{name:'Feature Fixture playlist',exact:true}).click();
    await assertFrame('browse-during-playback','editorial');
    await pause();
    await assertFrame('browse-while-paused','editorial');
    await feature.getByRole('heading',{name:'Fixture playlist',exact:true}).waitFor();
    await resume();
    await assertFrame('browse-after-resume','editorial');
    await feature.getByRole('button',{name:'Now playing slide',exact:true}).click();
    assert.equal(await feature.getAttribute('data-spotlight'),'playing');
    assert.equal(await feature.locator('.oto-discover-playing-art').evaluate(node=>getComputedStyle(node).filter),original);
    assert.ok(await feature.locator('.oto-discover-playing-cover img').count(),'the playing hero retains its separate sharp album sleeve');
    const assertPlayingLayout=async(width,height,label)=>{
      await page.setViewportSize({width,height});
      await feature.evaluate(node=>{
        window.scrollTo(0,0);
        for(let parent=node.parentElement;parent;parent=parent.parentElement){if(parent.scrollTop)parent.scrollTop=0;}
      });
      await assertFrame(label,'playing');
      const geometry=await feature.evaluate((hero,checkAbovePlayer)=>{
        const within=(a,b)=>a.left>=b.left-.5&&a.right<=b.right+.5&&a.top>=b.top-.5&&a.bottom<=b.bottom+.5;
        const overlaps=(a,b)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
        const frame=hero.getBoundingClientRect();
        const cover=hero.querySelector('.oto-discover-playing-cover')?.getBoundingClientRect();
        const actions=[...hero.querySelectorAll('.oto-discover-hero-actions button')].map(button=>button.getBoundingClientRect());
        const dots=[...hero.querySelectorAll('.oto-discover-feature-dots button')].map(button=>button.getBoundingClientRect());
        const viewport=document.documentElement.clientWidth;
        const player=hero.closest('[data-page="music"]').querySelector('.oto-mini-player')?.getBoundingClientRect();
        const abovePlayer=!checkAbovePlayer||(!!player&&[cover,...actions,...dots].every(box=>box&&box.bottom<=player.top+.5));
        return {viewport,left:frame.left,right:frame.right,hasControls:actions.length>0&&dots.length>0,
          abovePlayer,withinFrame:!!cover&&[cover,...actions,...dots].every(box=>within(box,frame)),
          separate:!!cover&&[...actions,...dots].every(box=>!overlaps(box,cover))&&actions.every(action=>dots.every(dot=>!overlaps(action,dot)))};
      },width===768);
      assert.ok(geometry.abovePlayer&&geometry.left>=-.5&&geometry.right<=geometry.viewport+.5&&geometry.hasControls&&geometry.withinFrame&&geometry.separate,
        label+' has a full-width hero and separate usable controls: '+JSON.stringify(geometry));
    };
    await assertPlayingLayout(390,900,'compact-playing');
    await pause();
    await assertPlayingLayout(320,520,'compact-paused');
    await assertPlayingLayout(768,610,'mid-width-paused');
    await resume();
    await assertPlayingLayout(768,610,'mid-width-resumed');
    await feature.getByRole('button',{name:'Feature Fixture playlist',exact:true}).click();
    await feature.getByRole('heading',{name:'Fixture playlist',exact:true}).waitFor();
    await feature.getByRole('button',{name:'Now playing slide',exact:true}).click();
    await assertPlayingLayout(2560,1440,'wide-resumed');
    await page.setViewportSize({width:1440,height:940});
    await firstLane.getByRole('button',{name:trackTitle}).click({button:'right'});
    await trackMenu.getByRole('menuitem',{name:'Add to queue',exact:true}).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(()=>window.__readerFixture.nativeMessages.filter(msg=>msg.type==='music-audio-load').length),initialRequest+1);
    await verifyFullDiscoverCarousel({browser,origin,installDesktopFixture,screenshotDir,yt,trackTitle});
    console.log('PASS: shared Discover entry tiles, real source actions, responsive editorial feature, full compact carousel, and unchanged now-playing album projection and audio ownership.');
  }catch(error){if(screenshotDir)await page.screenshot({path:join(screenshotDir,'music-discover-entry-failure.png')}).catch(()=>{});throw error;}finally{await page.close();}
}

async function verifyFullDiscoverCarousel({browser,origin,installDesktopFixture,screenshotDir,yt,trackTitle}) {
  const cases=[
    {touch:false,width:320,art:true},{touch:true,width:390,art:true},{touch:true,width:390,art:false},{touch:false,width:480,art:true},
    {touch:false,width:1920,art:true},{touch:false,width:2560,art:true},
  ];
  for (const {touch,width,art} of cases) {
    const wide=width>=1920,title=wide?'Short title':trackTitle;
    const page=await browser.newPage({viewport:{width,height:wide?980:640},locale:'en-GB',hasTouch:touch,reducedMotion:'reduce'});
    const label='discover-seven-slides-'+width+(art?'-art':'-no-art');
    page.setDefaultTimeout(13_000);
    try {
      await page.addInitScript({content:`(${installDesktopFixture.toString()})(false,${JSON.stringify(title)},true);localStorage.setItem('tsugi-startup-area-v1','"music"');localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('tsugi.landscape.local-only','true');localStorage.setItem('aiostreams-desktop-music-remember-v1','true');localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:'${yt}',kind:'youtube-music',url:'https://music.youtube.com/'}]));`});
      await page.route('**/*',route=>{
        const url=new URL(route.request().url());
        if(url.origin===origin)return route.continue();
        if(url.hostname==='lh3.googleusercontent.com')return art
          ?route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640"><rect width="640" height="640" fill="#40516d"/><circle cx="365" cy="320" r="220" fill="#ddb89b"/></svg>'})
          :route.fulfill({status:404});
        return route.abort();
      });
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      assert.equal(await page.evaluate(()=>matchMedia('(pointer:coarse)').matches),touch);
      const music=page.locator('[data-page="music"]');
      const hero=music.getByRole('region',{name:'Featured music',exact:true});
      const dots=hero.getByRole('group',{name:'Featured music slides',exact:true});
      const player=music.getByRole('region',{name:'Music player',exact:true});
      await hero.getByRole('heading',{name:title,exact:true}).waitFor();
      const initialHeight=await hero.evaluate(node=>node.getBoundingClientRect().height);
      if(width===480){
        const cards=music.locator('.oto-discover-pick-grid > .oto-discover-pick');
        assert.equal(await cards.count(),3);
        const dimensions=await cards.evaluateAll(tiles=>[
          tiles[0].getBoundingClientRect().width,tiles[2].getBoundingClientRect().width,
          tiles[0].parentElement.getBoundingClientRect().width,
        ]);
        assert.ok(dimensions[0]<dimensions[2]&&Math.abs(dimensions[1]-dimensions[2])<1,
          'the third collection fills the second row in the two-column layout');
      }
      assert.equal(await dots.getByRole('button').count(),6);
      await hero.getByRole('button',{name:'Play',exact:true}).click();
      const now=dots.getByRole('button',{name:'Now playing slide',exact:true});
      await now.waitFor();
      await page.waitForFunction(expected=>document.querySelector('[data-ui="discover-editorial-hero"]')?.dataset.artwork===String(expected),art);
      assert.equal(await dots.getByRole('button').count(),7);
      await player.getByRole('button',{name:'Pause',exact:true}).click();
      await player.getByRole('button',{name:'Play',exact:true}).waitFor();
      assert.equal(await hero.getAttribute('data-playback-paused'),'true');
      const checkGeometry=async()=>{
        const geometry=await hero.evaluate((node,wide)=>{
          const frame=node.getBoundingClientRect();
          const controls=[...node.querySelectorAll('.oto-discover-feature-dots button')].map(button=>button.getBoundingClientRect());
          const actions=[...node.querySelectorAll('.oto-discover-hero-actions button')].map(button=>button.getBoundingClientRect());
          const cover=node.querySelector('.oto-discover-playing-cover')?.getBoundingClientRect();
          const areas=[...controls,...actions,...(cover?[cover]:[])];
          const within=areas.every(box=>box.left>=frame.left-.5&&box.right<=frame.right+.5&&box.top>=frame.top-.5&&box.bottom<=frame.bottom+.5);
          const collision=(a,b)=>a.left<b.right-.5&&a.right>b.left+.5&&a.top<b.bottom-.5&&a.bottom>b.top+.5;
          const workspace=node.closest('[data-page="music"]');
          const headerBottom=Math.max(...[...workspace.querySelectorAll('.oto-discover-top-actions')]
            .map(control=>control.getBoundingClientRect().bottom));
          return {buttons:controls.length,viewport:frame.left>=-.5&&frame.right<=document.documentElement.clientWidth+.5,
            within,separate:areas.every((box,i)=>areas.slice(i+1).every(other=>!collision(box,other))),
            headerClear:!wide||!cover||cover.top>=headerBottom+18,
            tilesClear:!wide||workspace.querySelector('.oto-discover-entry').getBoundingClientRect().top>=frame.bottom+11.5};
        },wide);
        assert.deepEqual(geometry,{buttons:7,viewport:true,within:true,separate:true,headerClear:true,tilesClear:true},label);
      };
      await checkGeometry();
      if(wide)assert.equal(await hero.evaluate(node=>node.getBoundingClientRect().height),initialHeight,'short-title playback does not shift the shelf');
      const before=await page.evaluate(()=>window.__readerFixture.nativeMessages.filter(msg=>msg.type==='music-audio-load').length);
      await now.press('ArrowRight');
      assert.equal(await hero.getAttribute('data-spotlight'),'editorial');
      await checkGeometry();
      if(touch)await now.tap();else await now.click();
      assert.equal(await hero.getAttribute('data-spotlight'),'playing');
      await player.getByRole('button',{name:'Play',exact:true}).click();
      await player.getByRole('button',{name:'Pause',exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>window.__readerFixture.nativeMessages.filter(msg=>msg.type==='music-audio-load').length),before);
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,label+'.png'),animations:'disabled'});
    }catch(error){if(screenshotDir)await page.screenshot({path:join(screenshotDir,label+'-failure.png')}).catch(()=>{});throw error;}
    finally{await page.close();}
  }
}

async function verifyCinematicThemeMaterials({page,music,nav,screenshotDir}) {
  const settings=page.getByRole('dialog',{name:'App settings',exact:true});
  const choose=async(themeName,accentName,theme,accent)=>{
    await music.getByRole('button',{name:'App settings',exact:true}).click();
    await settings.locator('.tsugi-global-palettes').getByRole('button',{name:themeName,exact:true}).click();
    await settings.locator('.tsugi-accent-options').getByRole('button',{name:accentName,exact:true}).click();
    await page.waitForFunction(([theme,accent])=>document.documentElement.dataset.tsugiTheme===theme && document.documentElement.dataset.tsugiAccent===accent,[theme,accent]);
    await settings.getByRole('button',{name:'Close',exact:true}).click();
    await settings.waitFor({state:'hidden'});
  };
  const homePill=async(palette)=>{
    await music.getByRole('button',{name:'All media',exact:true}).click();
    const home=page.locator('[data-page="desktop-landing"]');
    const button=home.getByRole('button',{name:'Open Up next',exact:true});
    await button.waitFor();
    await page.mouse.move(1,1);
    const material=await button.evaluate(node=>{
      const css=getComputedStyle(node);
      return [css.backgroundImage,css.backgroundColor,css.borderTopColor,css.boxShadow,css.backdropFilter,css.borderRadius];
    });
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,`reference-home-pill-${palette}-${page.viewportSize().width}.png`),animations:'disabled'});
    await home.getByRole('navigation',{name:'Media sections',exact:true}).getByRole('button',{name:'Music',exact:true}).click();
    await music.getByRole('region',{name:'Explore music',exact:true}).waitFor();
    await page.mouse.move(1,1);
    return material;
  };
  const check=async(mode,palette,reference)=>{
    const anime=mode==='anime';
    const entry=music.locator(anime?'.oto-anime-music .discovery':'.oto-discover-entry');
    await entry.locator('.discover-tile').last().waitFor();
    const animeSearch=music.locator('#oto-anime-search');
    if(anime){
      assert.equal(await animeSearch.isVisible(),false,'Anime search is tucked away until needed');
      await music.getByRole('button',{name:'Find anime themes',exact:true}).click();
      await animeSearch.waitFor();
    }
    const state=await music.evaluate((root,anime)=>{
      const get=selector=>getComputedStyle(root.querySelector(selector));
      const scope=anime?'.oto-anime-music':'.oto-discover-entry';
      const probe=document.createElement('span');root.append(probe);
      const resolve=(property,value)=>{probe.style.setProperty(property,value);return getComputedStyle(probe).getPropertyValue(property);};
      const finish=css=>[css.backgroundImage,css.backgroundColor,css.borderTopColor,css.boxShadow,css.backdropFilter,css.borderRadius];
      const box=selector=>root.querySelector(selector).getBoundingClientRect();
      const hub=anime?box(scope):null;
      const values={
        rail:anime?null:get('.oto-discover-entry > .discovery-grid').borderBlockStartWidth,
        tiles:[...root.querySelectorAll(`${scope} .discover-tile`)].map(node=>{
          const surface=getComputedStyle(node),icon=getComputedStyle(node.querySelector('.tile-icon'));
          return {tone:node.dataset.tone,finish:finish(surface),material:surface.backgroundImage,frost:surface.backdropFilter,
            label:getComputedStyle(node.querySelector('strong')).color,icon:icon.color,iconFill:icon.backgroundColor,
            iconBorder:icon.borderInlineStartWidth,divider:surface.borderInlineStartWidth,caption:getComputedStyle(node.querySelector('small')).color};
        }),
        shortcuts:anime?[]:[...root.querySelectorAll('.oto-discover-top-actions button,.oto-discover-hero-actions .oto-discover-secondary')]
          .map(node=>finish(getComputedStyle(node))),
        ink:resolve('color','var(--tsugi-ink)'),muted:resolve('color','var(--tsugi-muted)'),
        panel:resolve('background-color','var(--tsugi-panel)'),
        glass:resolve('background-color','color-mix(in srgb,var(--tsugi-panel) 84%,transparent)'),
        actualGlass:anime?get('.oto-anime-music .tabs').backgroundColor:null,
        primary:get(anime?'.oto-anime-music .feature-primary':'.oto-discover-primary').backgroundColor,
        desk:anime?get('.oto-anime-music .deck').backgroundColor:null,
        gutters:anime?['.feature-inner .feature-copy','.discovery .discovery-grid','#oto-anime-workspace .searchbar']
          .map(selector=>box(`${scope} ${selector}`).left-hub.left):null,
        rightGutter:anime?hub.right-box(`${scope} .discovery .discovery-grid`).right:null,
        divider:anime?getComputedStyle(root.querySelector(`${scope} .searchbar`),'::after').backgroundImage:null,
        underline:anime?(()=>{
          const line=get('.ledger .tsugi-selection-glide');
          return [line.height,line.backgroundImage,line.backgroundColor];
        })():null,
        accent:resolve('color','var(--tsugi-accent)'),
      };
      probe.remove();return values;
    },anime);
    assert.equal(state.tiles.length,4,`${mode}: four shortcut tiles`);
    if(anime){
      assert.deepEqual(state.tiles.map(tile=>tile.tone),['violet','coral','gold','teal']);
      assert.deepEqual(state.tiles.map(tile=>tile.material),[
        'linear-gradient(117deg, rgb(34, 33, 73), rgb(76, 54, 90))',
        'linear-gradient(117deg, rgb(62, 37, 36), rgb(113, 60, 54))',
        'linear-gradient(117deg, rgb(51, 40, 33), rgb(106, 75, 41))',
        'linear-gradient(117deg, rgb(23, 41, 55), rgb(39, 77, 81))',
      ],'Anime Music retains its four approved category fills');
      assert.deepEqual(state.tiles.map(tile=>tile.icon),['rgb(213, 185, 244)','rgb(255, 210, 189)','rgb(250, 220, 158)','rgb(178, 226, 233)']);
      assert.ok(state.tiles.every(tile=>tile.label==='rgb(255, 251, 246)'&&tile.frost==='none'));
    }else {
      assert.equal(state.rail,'1px','Explore music has a continuous hairline rail');
      assert.ok(state.tiles.every(tile=>tile.tone===undefined&&tile.frost==='none'&&tile.material==='none'),
        'Discover shortcuts are neutral and leave the underlying album atmosphere visible');
      assert.equal(state.tiles[0].divider,'0px');
      assert.equal(state.tiles[1].divider,'1px');
      for(const tile of state.tiles){
        assert.equal(tile.label,state.ink,'shortcut label follows palette ink');
        assert.equal(tile.caption,state.muted,'shortcut caption follows the selected palette');
        assert.equal(tile.icon,state.muted,'shortcut glyph is neutral');
        assert.equal(tile.iconBorder,'0px','shortcut glyph has no surrounding box');
        assert.equal(tile.iconFill,'rgba(0, 0, 0, 0)','shortcut glyph has no tile fill');
      }
    }
    if(!anime){
      assert.equal(state.shortcuts.length,2);
      for(const finish of state.shortcuts)assert.deepEqual(finish,reference,'Saved and the secondary hero action match the Home pill');
    }
    if(anime)assert.equal(state.actualGlass,state.glass,`${mode}: sliding pill uses palette glass`);
    assert.equal(state.primary,state.ink,`${mode}: hero action keeps the high-contrast palette ink fill`);
    if(anime){
      assert.equal(state.desk,state.panel,'Anime Music Listening Desk uses the active panel, not prototype brown');
      assert.ok(state.gutters.every(gutter=>gutter>=14&&gutter<=61),'Anime Music spans the workspace with only the normal inset, including at 2560px');
      assert.ok(Math.abs(state.gutters[0]-state.rightGutter)<1,'anime hero and discovery share aligned left and right insets');
      assert.match(state.divider,/^linear-gradient\(90deg, rgba\(0, 0, 0, 0\).*rgba\(0, 0, 0, 0\)\)$/,'catalogue divider fades to transparent at both ends');
      assert.deepEqual(state.underline,['2px','none',state.accent],'filter selection uses the same solid theme accent rail as Light Novels');
    }
    if(anime)await animeSearch.getByRole('searchbox').press('Escape');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,`music-${mode}-${palette}-${(page.viewportSize()).width}.png`),animations:'disabled'});
    return anime?state.tiles[0].material:JSON.stringify(state.shortcuts[0]);
  };
  const initial=await check('discover','default',await homePill('default'));
  let animeMaterial;
  for(const [themeName,accentName,theme,accent,width] of [['Deep Tide','Mint','deep-tide','mint',2560],['Ink','Royal blue','aio-dark','blue',760]]) {
    await choose(themeName,accentName,theme,accent);
    await page.setViewportSize({width,height:940});
    const tinted=await check('discover',theme,await homePill(theme));
    assert.notEqual(tinted,initial,`${theme}: changing palette changes the shared shortcuts`);
    await nav.getByRole('button',{name:'Anime Music',exact:true}).click();
    const categoryMaterial=await check('anime',theme);
    if(animeMaterial)assert.equal(categoryMaterial,animeMaterial,'changing the palette does not strip category colors');
    animeMaterial=categoryMaterial;
    await nav.getByRole('button',{name:'Discover',exact:true}).click();
    await page.setViewportSize({width:1440,height:940});
  }
  await choose('Default','Coral','sumi','coral');
}
