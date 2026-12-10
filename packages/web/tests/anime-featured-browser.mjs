import assert from 'node:assert/strict';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifyAnimeFeaturedBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  const page=await browser.newPage({viewport:{width:1440,height:940},locale:'en-GB',reducedMotion:'no-preference'});
  page.setDefaultTimeout(18000);
  const seasonRequests=[];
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
        return route.fulfill({headers,json:{data:seasonal?[...titles,base,...fillers]:[],pagination:{has_next_page:seasonal}}});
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
    const currentHeading=()=>hero.getByRole('heading');
    const next=hero.getByRole('button',{name:'Next featured title',exact:true});
    const previous=hero.getByRole('button',{name:'Previous featured title',exact:true});
    await currentHeading().filter({hasText:/^Seasonal fixture \d+$/}).waitFor();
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
    await page.mouse.move(2,2);
    await page.evaluate(()=>document.activeElement?.blur());
    await page.clock.runFor(6200);
    assert.equal(await current(),visited[1],'a visible idle banner advances without input');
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
    await resume.click();
    await page.mouse.move(2,2);
    await page.evaluate(()=>{document.activeElement?.blur();window.__animeFixtureHidden=true;document.dispatchEvent(new Event('visibilitychange'));});
    await page.clock.runFor(6200);
    assert.equal(await current(),visited[1],'rotation suspends while the window is hidden');
    await page.evaluate(()=>{window.__animeFixtureHidden=false;document.dispatchEvent(new Event('visibilitychange'));});
    await page.clock.runFor(6200);
    assert.equal(await current(),visited[2],'returning to the visible window resumes with a fresh interval');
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
    assert.ok(await nav.locator('button').evaluateAll(nodes=>nodes.length===3&&nodes.every(node=>{
      const r=node.getBoundingClientRect();return r.width>=44&&r.height>=44&&r.left>=0&&r.right<=innerWidth;
    })),'all carousel controls stay reachable in a narrow window');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-featured-carousel-compact.png'),animations:'disabled'});
    const tabs=page.getByRole('navigation',{name:'Anime Hub sections',exact:true});
    await tabs.getByRole('button',{name:'Seasonal',exact:true}).click();
    await hero.waitFor({state:'detached'});
    await tabs.getByRole('button',{name:'Overview',exact:true}).click();
    await hero.waitFor();
    assert.notEqual(await current(),visited[2],'a fresh Overview visit avoids reopening on the title just shown');
    assert.equal(seasonRequests.length,1,'expanding, rotating and revisiting the hero reuse the cached season');
    assert.equal(await page.evaluate(()=>window.__animeSeasonStarts),1,'a discarded effect must not start a seasonal fetch even if the request aborts before routing');
    const settings=tabs.getByRole('button',{name:'Settings',exact:true});
    const artworkFilter=()=>hero.locator('.tsugi-anime-title-art').evaluate(el=>getComputedStyle(el).filter);
    assert.match(await artworkFilter(),/blur\(12px\)/,'automatic preserves the portrait fallback');
    await page.setViewportSize({width:1440,height:940});
    await settings.click();
    const blur=page.getByRole('combobox',{name:'Featured background blur',exact:true});
    assert.equal(await blur.inputValue(),'automatic');
    await blur.selectOption('sharp');
    await tabs.getByRole('button',{name:'Overview',exact:true}).click();
    assert.match(await artworkFilter(),/blur\(0px\)/,'the existing setting can turn off featured artwork blur');
    assert.equal(await hero.locator('.tsugi-anime-feature-poster img').evaluate(el=>getComputedStyle(el).filter),'none','the poster stays sharp');
    await settings.click();
    await blur.selectOption('strong');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-featured-blur-setting.png'),animations:'disabled'});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.reload({waitUntil:'domcontentloaded'});
    await currentHeading().filter({hasText:/^Seasonal fixture \d+$/}).waitFor();
    const still=await current();
    assert.match(await artworkFilter(),/blur\(20px\)/,'the Art settings choice survives reload');
    assert.equal(await pause.count(),0,'reduced motion disables autoplay, not manual controls');
    await page.clock.runFor(6200);
    assert.equal(await current(),still);
    await next.press('Enter');
    assert.notEqual(await current(),still,'manual navigation remains available in reduced motion');
    console.log('PASS: Anime featured season capacity, no-repeat shuffled deck, exact wrapped navigation, auto-advance, hold/resume, hidden window, reduced motion and compact controls.');
  }finally{await page.close();}
}
