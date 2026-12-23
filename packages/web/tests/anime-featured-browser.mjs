import { chooseAnimeSection, assertAnimeMoreMenu } from './anime-navigation-browser.mjs';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';
import { verifyWatchBrowseHero } from './watch-browse-hero-check.mjs';

export async function verifyAnimeFeaturedBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  const page=await browser.newPage({viewport:{width:1440,height:940},locale:'en-GB',reducedMotion:'no-preference'});
  page.setDefaultTimeout(18000);
  const seasonRequests=[];
  let hasSeason=true;
  const titles=Array.from({length:15},(_,index)=>({mal_id:56000+index,title:`Seasonal fixture ${index+1}`,type:'TV',year:2026,season:'fall',
    rating:'PG-13 - Teens 13 or older',airing:true,score:8.5,genres:[{name:'Fantasy'}],synopsis:'Reference catalogue synopsis.',
    images:{jpg:{image_url:`https://cdn.myanimelist.net/images/anime/7/${56000+index}.jpg`}}}));
  const base=titles[0];
  try{
    await page.clock.install();
    await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${installStremioFixture.toString()})();
      localStorage.setItem('tsugi-onboarding-complete-v1','true');
      localStorage.setItem('tsugi-startup-area-v1','"video"');
      localStorage.setItem('tsugi-remembered-watch-profile-v1','1');
      localStorage.setItem('tsugi-streaming-destination-v1','"anime"');
      localStorage.setItem('tsugi.landscape.local-only','true');
      window.__animeFixtureHidden=false;
      window.__animeSeasonStarts=0;
      window.__animeRotationSchedules=0;
      const schedule=window.setTimeout.bind(window);
      window.setTimeout=(task,delay,...args)=>{
        if(delay===6000)window.__animeRotationSchedules++;
        return schedule(task,delay,...args);
      };
      const fetchFixture=window.fetch.bind(window);
      window.fetch=(input,init)=>{
        const url=new URL(input instanceof Request?input.url:input,location.href);
        if(url.hostname==='api.tenrai.org'&&url.pathname.endsWith('/seasons/now'))window.__animeSeasonStarts++;
        return fetchFixture(input,init);
      };
      Object.defineProperty(document,'hidden',{configurable:true,get:()=>window.__animeFixtureHidden});
    `});
    await page.route('**/*',route=>{
      const url=new URL(route.request().url()),headers={'access-control-allow-origin':'*'};
      if(url.origin===origin)return route.continue();
      if(url.hostname==='api.tenrai.org'){
        const seasonal=url.pathname.endsWith('/seasons/now');
        if(seasonal)seasonRequests.push(url.search);
        const fillers=[{...base,mal_id:56900,title:'Completed fixture',airing:false},{...base,mal_id:56901,title:'Unknown status fixture',airing:undefined},{...base,mal_id:56902,title:'Out of scope fixture',rating:'Rx - Hentai'}];
        return route.fulfill({headers,json:{data:seasonal&&hasSeason?[...titles,base,...fillers]:[],pagination:{has_next_page:seasonal&&hasSeason}}});
      }
      if(url.hostname==='cdn.myanimelist.net'){
        const color=Number(url.pathname.match(/(\d+)\.jpg$/)?.[1]??0)%360;
        return route.fulfill({headers,contentType:'image/svg+xml',body:`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600"><rect width="400" height="600" fill="hsl(${color},38%,33%)"/><circle cx="300" cy="150" r="120" fill="#dfb38c"/><path d="M0 500 190 190 400 420V600H0Z" fill="#16171c"/></svg>`});
      }
      return route.abort();
    });
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    const hero=page.locator('.tsugi-anime-hero[data-feature-id]');
    const current=()=>hero.getAttribute('data-feature-id');
    const rotationGeneration=()=>page.evaluate(()=>window.__animeRotationSchedules);
    const finishRotation=async(generation,id)=>{
      // Wait for React to register its new timer before advancing fake time.
      // In a busy Chromium run, dispatching an event doesn't flush effects.
      await page.waitForFunction(previous=>window.__animeRotationSchedules>previous,generation,{timeout:3500});
      await page.clock.runFor(6100);
      await page.waitForFunction(expected=>document.querySelector('.tsugi-anime-hero')?.getAttribute('data-feature-id')===expected,id,{timeout:2000});
    };
    const currentHeading=()=>hero.getByRole('heading');
    const next=hero.getByRole('button',{name:'Next featured title',exact:true});
    const previous=hero.getByRole('button',{name:'Previous featured title',exact:true});
    await currentHeading().filter({hasText:/^Seasonal fixture \d+$/}).waitFor();
    const blurTrigger=hero.getByRole('button',{name:'Background blur',exact:true});
    const blurStrip=page.getByRole('dialog',{name:'Background blur',exact:true});
    const openBlur=async()=>{await blurTrigger.click();await blurStrip.waitFor();};
    const closeBlur=async()=>{await heroBlur.press('Escape');await blurStrip.waitFor({state:'hidden'});};
    const heroBlur=blurStrip.getByRole('slider',{name:'Background blur',exact:true});
    const auto=blurStrip.getByRole('button',{name:'Auto background blur',exact:true});
    const artworkFilter=()=>hero.locator('.tsugi-anime-title-art').evaluate(el=>getComputedStyle(el).filter);
    const poster=hero.locator('.tsugi-anime-feature-poster img[src]');
    await poster.waitFor();
    await verifyWatchBrowseHero({page,artSelector:'.tsugi-anime-hero',screenshotDir,tag:'anime'});
    for(const [width,height] of [[2048,1152],[390,850]]){
      await page.setViewportSize({width,height});
      const geometry=await hero.evaluate(el=>{
        const nav=el.parentElement.querySelector('.tsugi-anime-nav'),tabs=nav.querySelector('.tsugi-beui-track');
        const controls=[...el.querySelectorAll('.tsugi-anime-hero-tools button')].map(button=>{const b=button.getBoundingClientRect();return {w:b.width,h:b.height,y:b.y+b.height/2,hit:button.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))};});
        return {nav:getComputedStyle(nav).backgroundColor,track:getComputedStyle(tabs).backgroundColor,controls};
      });
      const expected=width<=760?44:34;
      assert.ok(geometry.nav==='rgba(0, 0, 0, 0)'&&geometry.track==='rgba(0, 0, 0, 0)'&&geometry.controls.length>=3&&geometry.controls.every(b=>Math.abs(b.w-expected)<=1&&Math.abs(b.h-expected)<=1&&Math.abs(b.y-geometry.controls[0].y)<=1&&b.hit),'annotated featured hero geometry '+width+': '+JSON.stringify(geometry));
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-featured-controls-'+width+'.png'),animations:'disabled'});
    }
    await page.setViewportSize({width:1440,height:940});
    // Geometry captures can take longer than the carousel's rotation timer.
    // Return to the first slide through the real keyboard control before
    // testing the full wraparound sequence.
    await previous.focus();
    const counter=hero.locator('.tsugi-anime-hero-controls > span');
    const start=Number((await counter.textContent())?.split('/')[0]);
    assert.ok(start>=1&&start<=15);
    for(let i=1;i<start;i++)await previous.press('Enter');
    assert.match(await counter.textContent(),/^1\s*\/\s*15$/);
    const posterBefore=await poster.getAttribute('src');
    await blurTrigger.waitFor();
    assert.equal(await heroBlur.count(),0,'the slider is closed at rest');
    const heroSize=()=>hero.evaluate(el=>[el.offsetWidth,el.offsetHeight]);
    const initialHero=await heroSize();
    await blurTrigger.press('Enter');
    await heroBlur.waitFor();
    await heroBlur.focus();
    // A dialog can lock the window scrollbar. Compare slider changes within
    // the same open state rather than treating that change as a resize by blur.
    const openHero=await heroSize();
    assert.equal(await auto.getAttribute('aria-pressed'),'true');
    assert.equal(await heroBlur.inputValue(),'12');
    assert.match(await artworkFilter(),/blur\(12px\)/,'automatic preserves the portrait fallback');
    await heroBlur.press('Home');
    assert.match(await artworkFilter(),/blur\(0px\)/,'the banner updates without leaving Overview');
    await heroBlur.press('ArrowRight');
    assert.equal(await heroBlur.inputValue(),'1','the native range advances in one-pixel steps');
    assert.match(await artworkFilter(),/blur\(1px\)/);
    await heroBlur.press('End');
    assert.match(await artworkFilter(),/blur\(20px\)/);
    assert.equal(await auto.getAttribute('aria-pressed'),'false');
    assert.equal(await poster.getAttribute('src'),posterBefore,'custom blur does not replace the poster');
    assert.equal(await poster.evaluate(el=>getComputedStyle(el).filter),'none','the poster stays sharp');
    assert.equal(await currentHeading().evaluate(el=>getComputedStyle(el).filter),'none','the title text stays sharp');
    await page.clock.runFor(6200);
    assert.equal(await poster.getAttribute('src'),posterBefore,'focused slider holds the title while adjusting the artwork');
    await auto.click();
    assert.match(await artworkFilter(),/blur\(12px\)/,'Auto restores the default immediately');
    const adjustedHero=await heroSize();
    assert.equal(adjustedHero[0],openHero[0],'adjusting blur does not change the open hero width');
    assert.ok(Math.abs(adjustedHero[1]-openHero[1])<=1,'adjusting blur preserves hero height within rounding');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-featured-blur-desktop.png'),animations:'disabled'});
    await closeBlur();
    // Radix restores focus on a deferred task after its focus scope unmounts.
    await page.clock.runFor(32);
    await page.waitForFunction(()=>document.activeElement?.classList.contains('tsugi-anime-blur-trigger'));
    assert.equal(await blurTrigger.evaluate(node=>document.activeElement===node),true,'Escape returns keyboard focus to the blur icon');
    const closedHero=await heroSize();
    assert.ok(Math.abs(closedHero[1]-initialHero[1])<=1,'closing the dialog preserves hero height within rounding');
    assert.ok(Math.abs(closedHero[0]-initialHero[0])<=8,'closing the dialog changes hero width by at most the 8px scrollbar');
    assert.match(await hero.locator('.tsugi-anime-hero-controls').textContent(),/1\s*\/\s*15/,'the bounded season feed contributes all 15 confirmed titles, not four');
    const nav=hero.getByRole('group',{name:'Featured titles',exact:true});
    const first=await current();
    await previous.press('Enter');
    assert.match(await nav.textContent(),/15\s*\/\s*15/,'previous wraps to the last shuffled entry');
    await next.press('Enter');
    assert.equal(await current(),first,'next wraps back to the first shuffled entry');
    const visited=[first];
    for(let i=1;i<titles.length;i++){
      await next.press('Enter');
      visited.push(await current());
    }
    assert.deepEqual([...visited].sort(),titles.map(item=>`mal:${item.mal_id}`).sort(),'the complete deck visits each eligible title once');
    await next.press('Enter');
    assert.equal(await current(),first,'finishing the loop returns to the first tile');
    await page.clock.runFor(6200);
    assert.equal(await current(),first,'keyboard focus holds the selected title');
    const idleGeneration=await rotationGeneration();
    await page.mouse.move(2,2);
    await page.evaluate(()=>document.activeElement?.blur());
    await finishRotation(idleGeneration,visited[1]);
    assert.equal(await current(),visited[1],`a visible idle banner advances without input (first: ${first})`);
    await currentHeading().hover();
    await page.clock.runFor(6200);
    assert.equal(await current(),visited[1],'hovering the copy pauses the banner');
    const pause=hero.getByRole('button',{name:'Pause featured rotation',exact:true});
    await pause.click();
    const resume=hero.getByRole('button',{name:'Resume featured rotation',exact:true});
    await resume.waitFor();
    await page.mouse.move(2,2);
    await page.evaluate(()=>document.activeElement?.blur());
    await page.clock.runFor(6200);
    assert.equal(await current(),visited[1],'explicit pause survives pointer and focus leaving');
    const resumedGeneration=await rotationGeneration();
    // Keep the pointer outside the hero when testing keyboard resume. A
    // pointer click introduces a second hover transition while this fixture
    // is trying to isolate window visibility and focus.
    await resume.press('Enter');
    await pause.waitFor();
    await page.getByRole('navigation',{name:'Anime Hub sections'}).getByRole('button',{name:'Overview',exact:true})
      .evaluate(node=>node.focus({preventScroll:true}));
    assert.ok(await hero.evaluate(node=>!node.contains(document.activeElement)),'focus has left the player controls');
    await page.clock.runFor(64);
    await page.waitForFunction(previous=>window.__animeRotationSchedules>previous,resumedGeneration,{timeout:3500});
    await page.evaluate(()=>{window.__animeFixtureHidden=true;document.dispatchEvent(new Event('visibilitychange'));});
    await page.clock.runFor(6200);
    assert.equal(await current(),visited[1],'rotation suspends while the window is hidden');
    const visibleGeneration=await rotationGeneration();
    await page.evaluate(()=>{window.__animeFixtureHidden=false;document.dispatchEvent(new Event('visibilitychange'));});
    await finishRotation(visibleGeneration,visited[2]);
    assert.equal(await current(),visited[2],`returning to the visible window resumes with a fresh interval (previous: ${visited[1]})`);
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-featured-carousel-desktop.png'),animations:'disabled'});
    await page.setViewportSize({width:390,height:900});
    await page.waitForFunction(()=>{
      const nav=document.querySelector('[data-anime-overview]>.tsugi-anime-nav');
      const copy=document.querySelector('[data-anime-overview] .tsugi-anime-hero-copy');
      if(!nav||!copy)return false;
      const bottom=nav.getBoundingClientRect().bottom;
      return [...nav.querySelectorAll('button')].every(button=>button.getBoundingClientRect().bottom<=bottom+1)
        &&copy.getBoundingClientRect().top>=bottom;
    },undefined,{timeout:5000});
    assert.ok(await hero.locator('.tsugi-anime-hero-tools button').evaluateAll(nodes=>nodes.length===4&&nodes.every(node=>{
      const r=node.getBoundingClientRect();return r.width>=44&&r.height>=44&&r.left>=0&&r.right<=innerWidth;
    })),'all carousel controls stay reachable in a narrow window');
    const assertBlurGeometry=()=>hero.evaluate(el=>{
      const copy=el.querySelector('.tsugi-anime-hero-copy').getBoundingClientRect();
      const blur=el.querySelector('.tsugi-anime-blur-trigger').getBoundingClientRect();
      const carousel=el.querySelector('.tsugi-anime-hero-controls').getBoundingClientRect();
      const poster=el.querySelector('.tsugi-anime-feature-poster').getBoundingClientRect();
      const sameRow=Math.abs(blur.top+blur.height/2-carousel.top-carousel.height/2)<2;
      return blur.top>=copy.bottom&&blur.top>=poster.bottom&&blur.right<=innerWidth&&blur.left>=0
        &&Math.abs(blur.width-(innerWidth<=760?44:34))<=1&&Math.abs(blur.height-blur.width)<=1&&carousel.right<=innerWidth
        &&(!sameRow||carousel.right<=blur.left+1)&&(innerWidth<761||sameRow);
    });
    assert.ok(await assertBlurGeometry(),'the blur icon is clear of copy, carousel and poster at 390px');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-featured-carousel-compact.png'),animations:'disabled'});
    await openBlur();
    const cardBox=await blurStrip.boundingBox();
    assert.ok(cardBox&&cardBox.x>=0&&cardBox.x+cardBox.width<=390&&cardBox.y>=0&&cardBox.y+cardBox.height<=900,'the restored popover stays within the compact viewport');
    const rangeBox=await heroBlur.boundingBox();
    await page.mouse.click(rangeBox.x+rangeBox.width*0.23,rangeBox.y+rangeBox.height/2);
    const pointerBlur=Number(await heroBlur.inputValue());
    assert.ok(pointerBlur<12&&pointerBlur>0,'pointer interaction also changes blur on the banner');
    assert.match(await artworkFilter(),new RegExp(`blur\\(${pointerBlur}px\\)`));
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-featured-blur-compact.png'),animations:'disabled'});
    const tabs=page.getByRole('navigation',{name:'Anime Hub sections',exact:true});
    await chooseAnimeSection(tabs,'Seasonal');
    await hero.waitFor({state:'detached'});
    await blurStrip.waitFor({state:'detached'});
    await tabs.getByRole('button',{name:'Overview',exact:true}).click();
    await hero.waitFor();
    assert.notEqual(await current(),visited[2],'a fresh Overview visit avoids reopening on the title just shown');
    assert.equal(seasonRequests.length,1,'expanding, rotating and revisiting the hero reuse the cached season');
    assert.equal(await page.evaluate(()=>window.__animeSeasonStarts),1,'a discarded effect must not start a seasonal fetch even if the request aborts before routing');
    const settings=()=>chooseAnimeSection(tabs,'Settings');
    await page.setViewportSize({width:1440,height:940});
    assert.ok(await assertBlurGeometry(),'the blur icon sits on the existing rotation row below the copy and poster at 1440px');
    await settings();
    const blur=page.getByRole('slider',{name:'Featured background blur',exact:true});
    assert.equal(await blur.inputValue(),String(pointerBlur),'Artwork settings reflect the value set on the banner');
    await blur.press('Home');
    await tabs.getByRole('button',{name:'Overview',exact:true}).click();
    await openBlur();
    assert.equal(await heroBlur.inputValue(),'0','the hero reflects changes made in Artwork settings');
    await closeBlur();
    assert.match(await artworkFilter(),/blur\(0px\)/,'the settings slider can turn off featured artwork blur');
    await settings();
    await blur.press('End');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-featured-blur-setting.png'),animations:'disabled'});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.reload({waitUntil:'domcontentloaded'});
    await currentHeading().filter({hasText:/^Seasonal fixture \d+$/}).waitFor();
    const still=await current();
    assert.match(await artworkFilter(),/blur\(20px\)/,'the Art settings choice survives reload');
    await openBlur();
    assert.equal(await heroBlur.inputValue(),'20');
    await closeBlur();
    assert.equal(await pause.count(),0,'reduced motion disables autoplay, not manual controls');
    await page.clock.runFor(6200);
    assert.equal(await current(),still);
    await next.press('Enter');
    assert.notEqual(await current(),still,'manual navigation remains available in reduced motion');
    await page.evaluate(()=>localStorage.setItem('tsugi-anime-feature-blur-v1',JSON.stringify('frosted')));
    await page.reload({waitUntil:'domcontentloaded'});
    await currentHeading().filter({hasText:/^Seasonal fixture \d+$/}).waitFor();
    await openBlur();
    assert.equal(await heroBlur.inputValue(),'12','the old Frosted preset migrates to the matching slider position');
    assert.equal(await auto.getAttribute('aria-pressed'),'false','a legacy manual preset does not turn into Auto');
    await closeBlur();
    hasSeason=false;
    await page.setViewportSize({width:390,height:900});
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.__animeSeasonStarts>0);
    const fallback=page.locator('.tsugi-anime-hero:not([data-feature-id])');
    const fallbackBlur=blurStrip.getByRole('slider',{name:'Background blur',exact:true});
    await fallback.getByRole('heading',{name:'Anime Hub',exact:true}).waitFor();
    await fallback.getByRole('button',{name:'Background blur',exact:true}).click();
    await fallbackBlur.waitFor();
    assert.equal(await fallbackBlur.inputValue(),'12','the slider remains available when the seasonal feed returns no featured title');
    await fallbackBlur.press('End');
    assert.match(await fallback.locator('.tsugi-anime-backdrop').evaluate(el=>getComputedStyle(el).filter),/blur\(20px\)/);
    await auto.click();
    assert.equal(await fallbackBlur.inputValue(),'0','Auto does not blur the bundled landscape');
    hasSeason=true;
    await page.evaluate(()=>localStorage.setItem('tsugi-global-accent-v1',JSON.stringify('graphite')));
    await page.setViewportSize({width:1440,height:940});
    await page.reload({waitUntil:'domcontentloaded'});
    await currentHeading().filter({hasText:/^Seasonal fixture \d+$/}).waitFor();
    const graphiteButton=hero.getByRole('button',{name:'Anime details',exact:true});
    const graphiteFace=await graphiteButton.evaluate(node=>{
      const style=getComputedStyle(node);
      return [style.backgroundColor,style.color];
    });
    assert.deepEqual(graphiteFace,['rgb(40, 41, 46)','rgb(241, 241, 244)'],'Graphite applies a near-black silver fill with legible text');
    await openBlur();
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-featured-graphite.png'),animations:'disabled'});
    await page.evaluate(()=>localStorage.setItem('tsugi-global-accent-v1',JSON.stringify('crimson')));
    await page.reload({waitUntil:'domcontentloaded'});
    await currentHeading().filter({hasText:/^Seasonal fixture \d+$/}).waitFor();
    const crimsonFace=await graphiteButton.evaluate(node=>{
      const style=getComputedStyle(node);
      return [style.backgroundColor,style.color];
    });
    assert.deepEqual(crimsonFace,['rgb(174, 22, 39)','rgb(255, 243, 240)'],'Crimson uses deep red, not the old pink fill');
    await openBlur();
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-featured-crimson.png'),animations:'disabled'});
    console.log('PASS: Anime featured blur, compact layout, saved and legacy settings, no-repeat carousel, reduced motion, and graphite and crimson fills.');
  }finally{await page.close();}
}
