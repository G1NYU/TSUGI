import assert from 'node:assert/strict';
import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {installStremioFixture} from './stremio-addons-browser.mjs';

// The reference's moving outline must be one real, non-intercepting frame,
// not separate fading borders. Test the actual overview shelf, including the
// shared carousel's keyboard-driven scroll at compact width.
export async function assertFeaturedPosterGlide(page,screenshotDir){
  const shelf=page.locator('[data-ui="anime-featured-shelf"]');
  const posters=shelf.getByRole('button',{name:/^Kai anime fixture(?: \d+| two)?$/});
  const marker=shelf.locator('.tsugi-anime-glide-marker');
  const measure=()=>shelf.evaluate(el=>{
    const rect=node=>{const r=node.getBoundingClientRect();return [r.x,r.y,r.width,r.height];};
    const selected=el.querySelector('[data-anime-selected] [data-ui="poster-card"]');
    const active=el.querySelector('[data-anime-glide-current]');
    const ring=el.querySelector('.tsugi-anime-glide-marker');
    const viewport=el.querySelector('.tsugi-anime-glide-clip');
    return {selected:selected?.getAttribute('aria-label'),active:active?.getAttribute('aria-label'),
      hero:document.querySelector('.tsugi-anime-hero')?.getAttribute('data-feature-id'),
      ring:rect(ring),art:active?rect(active.querySelector('[data-ui="poster-card-image"]')):null,
      card:active?[active.offsetWidth,active.offsetHeight]:null,clip:rect(viewport),pointer:getComputedStyle(viewport).pointerEvents,
      animation:ring.getAnimations().length,visible:!viewport.hidden};
  });
  const aligned=async()=>{
    await page.waitForFunction(()=>{const shelf=document.querySelector('[data-ui="anime-featured-shelf"]');
      const art=shelf?.querySelector('[data-anime-glide-current] [data-ui="poster-card-image"]'),ring=shelf?.querySelector('.tsugi-anime-glide-marker');
      if(!art||!ring)return false;
      const a=art.getBoundingClientRect(),b=ring.getBoundingClientRect();
      return Math.abs(a.x-b.x)<1.5&&Math.abs(a.y-b.y)<1.5&&Math.abs(a.width-b.width)<1.5&&Math.abs(a.height-b.height)<1.5&&!ring.getAnimations().length;
    });
  };
  for(const [width,height] of [[1861,1096],[440,900]]){
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.setViewportSize({width,height});
    await page.mouse.move(2,2);
    await page.evaluate(()=>document.activeElement?.blur());
    // Inspect the true page top separately from focused-card motion. The
    // renderer intentionally feathers content scrolled under the native strip.
    await shelf.evaluate(el=>{
      for(let node=el;node;node=node.parentElement)if(node.scrollTop!==0)node.scrollTo({top:0,behavior:'instant'});
      window.scrollTo({top:0,behavior:'instant'});
    });
    await page.waitForFunction(()=>{const h=document.querySelector('.tsugi-anime-hero'),nav=document.querySelector('.tsugi-anime-nav');
      return h&&nav&&Math.abs(h.getBoundingClientRect().top)<2&&nav.getBoundingClientRect().top>=36;
    });
    await page.waitForFunction(()=>{
      const view=document.querySelector('[data-ui="anime-featured-shelf"] .UI-Carousel__content')?.getBoundingClientRect();
      if(!view)return false;
      const visible=[...document.querySelectorAll('[data-ui="anime-featured-shelf"] [data-ui="poster-card-image"]')].filter(el=>{const box=el.getBoundingClientRect();return box.right>view.left+4&&box.left<view.right-4&&box.top<innerHeight;});
      return visible.length>1&&visible.every(el=>{const art=el.querySelector('[data-ui="artwork"]');
        return art instanceof HTMLImageElement?art.complete&&art.naturalWidth>0:art instanceof HTMLCanvasElement&&art.width>0&&art.height>0;});
    });
    const top=await shelf.evaluate(async el=>{
      await document.fonts.ready;
      await new Promise(resolve=>requestAnimationFrame(resolve));
      const rect=node=>node.getBoundingClientRect();
      const hero=document.querySelector('.tsugi-anime-hero');
      const nav=rect(document.querySelector('.tsugi-anime-nav'));
      const copy=rect(hero.querySelector('.tsugi-anime-hero-copy'));
      const controls=rect(hero.querySelector('.tsugi-anime-hero-tools'));
      const heading=rect(el.querySelector('[data-ui="media-row-title"]'));
      const first=rect(el.querySelector('[data-ui="poster-card-image"]'));
      const heroBox=rect(hero);
      return {hero:[heroBox.x,heroBox.y,heroBox.width,heroBox.height],nav:[nav.top,nav.bottom],copy:[copy.x,copy.top,copy.bottom],tools:[controls.top,controls.bottom],
        heading:[heading.x,heading.y],first:[first.x,first.y],standard:getComputedStyle(hero).getPropertyValue('--hero-height')};
    });
    assert.ok(Math.abs(top.hero[0])<2&&Math.abs(top.hero[1])<2&&Math.abs(top.hero[2]-width)<2,'hero still meets the AIO window edges '+JSON.stringify(top));
    assert.ok(top.nav[0]>=36&&top.copy[1]>=top.nav[1]-1&&top.tools[0]>=top.copy[2]-1,'native caption/nav/copy/tools remain separate '+JSON.stringify(top));
    assert.ok(Math.abs(top.copy[0]-top.first[0])<=2&&Math.abs(top.heading[0]-top.first[0])<=5,'first artwork and heading share the AIO content keyline '+JSON.stringify(top));
    assert.ok(top.heading[1]-top.tools[1]<100,'featured deck follows the tools without an empty screen '+JSON.stringify(top));
    if(width>760)assert.ok(top.hero[3]<=Math.max(576,height*.53)+4,'hero follows AIO Home height for this fixture '+JSON.stringify(top));
    if(width>760){
      const animeIcon=page.locator('[data-ui="tsugi-desktop-rail"]:visible [data-tsugi-icon="ToriiGate"]').first();
      const bounds=await animeIcon.evaluate(svg=>{const b=svg.getBBox();return {x:b.x+b.width/2,y:b.y+b.height/2,stroke:svg.getAttribute('stroke-width'),path:svg.querySelector('path').getAttribute('d')};});
      assert.equal(bounds.path,'M3 4.5q9 2 18 0M5 8h14M4 13h16M8 8l-1 13m9-13 1 13M12 8v5','approved refined torii');
      assert.ok(Math.abs(bounds.x-12)<=1&&Math.abs(bounds.y-12)<=1&&bounds.stroke==='1.75','anime icon shares centered outline geometry');
    }
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-poster-glide-top-'+width+'.png')});
    await posters.first().scrollIntoViewIfNeeded();
    await page.keyboard.press('Tab');
    await posters.first().focus();
    await aligned();
    const before=await measure();
    assert.equal(before.selected,await posters.first().getAttribute('aria-label'));
    assert.equal(before.pointer,'none','outline never intercepts the existing poster button');
    assert.equal(before.visible,true);
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-poster-glide-before-'+width+'.png')});
    // Observe real animation on the next key, freeze at mid-flight to capture
    // the frame reliably even when screenshot readback is slow.
    await marker.evaluate(ring=>{window.__animePosterMotion=new Promise(resolve=>{
      let n=0;
      const sample=()=>{
        const animation=ring.getAnimations()[0];
        if(animation){animation.pause();animation.currentTime=85;requestAnimationFrame(()=>resolve(true));}
        else if(++n<90)requestAnimationFrame(sample);else resolve(false);
      };requestAnimationFrame(sample);
    });});
    await page.keyboard.press('ArrowRight');
    await posters.nth(1).waitFor();
    assert.ok(await page.evaluate(()=>window.__animePosterMotion),'one marker animates between actual poster targets');
    const mid=await measure();
    assert.equal(mid.selected,await posters.nth(1).getAttribute('aria-label'),'keyboard preview changes exact featured identity');
    assert.equal(mid.active,mid.selected,'highlight and selected hero agree');
    assert.ok(Math.abs(mid.ring[0]-mid.art[0])>3,'mid-flight outline is visibly between the artwork edges: '+JSON.stringify(mid));
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-poster-glide-mid-'+width+'.png')});
    await marker.evaluate(el=>el.getAnimations().forEach(animation=>animation.finish()));
    await aligned();
    const after=await measure();
    assert.equal(after.hero,await posters.nth(1).evaluate(el=>el.closest('[data-anime-feature-id]').dataset.animeFeatureId));
    assert.ok(after.art[0]>=after.clip[0]-2&&after.art[0]+after.art[2]<=after.clip[0]+after.clip[2]+2,'shared carousel glides the keyboard target into its scroll viewport: '+JSON.stringify(after));
    assert.deepEqual(after.card,before.card,'glide does not resize card hit targets');
    if(width>760){
      // A real mouse move must override a previous keyboard preview without
      // stealing its focus, and the marker must survive a quick reversal.
      const third=posters.nth(2),second=posters.nth(1);
      const point=await third.evaluate(el=>{const r=el.querySelector('[data-ui="poster-card-image"]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};});
      await page.mouse.move(point.x,point.y);
      await page.waitForFunction(()=>document.querySelector('[data-ui="anime-featured-shelf"] [data-anime-selected] [data-ui="poster-card"]')===document.querySelectorAll('[data-ui="anime-featured-shelf"] [data-ui="poster-card"]')[2]);
      assert.equal(await third.evaluate(el=>el.matches(':hover')),true);
      assert.equal(await second.evaluate(el=>document.activeElement===el),true,'hover preview never steals keyboard focus');
      const reverse=await second.evaluate(el=>{const r=el.querySelector('[data-ui="poster-card-image"]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};});
      await page.mouse.move(reverse.x,reverse.y);
      await aligned();
      assert.equal((await measure()).selected,await second.getAttribute('aria-label'),'rapid reversal lands on the latest real artwork');
      await page.mouse.move(2,2);
    }

    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-poster-glide-after-'+width+'.png')});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.keyboard.press('ArrowLeft');
    await aligned();
    const reduced=await measure();
    assert.equal(reduced.selected,before.selected,'reduced-motion keyboard selection still changes the featured title');
    assert.equal(reduced.animation,0,'reduced motion does not animate the outline');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-poster-glide-reduced-'+width+'.png')});
    // Explicit hero controls can wrap to an offscreen title. Reveal that item
    // without stealing focus or changing the poster's click target.
    const hero=page.locator('.tsugi-anime-hero');
    const previous=hero.getByRole('button',{name:'Previous featured title'});
    const next=hero.getByRole('button',{name:'Next featured title'});
    await previous.focus();
    await previous.press('Enter');
    const last=posters.last();
    await page.waitForFunction(()=>{const shelf=document.querySelector('[data-ui="anime-featured-shelf"]');
      const selected=shelf?.querySelector('[data-anime-selected] [data-ui="poster-card-image"]');
      const clip=shelf?.querySelector('.UI-Carousel__content');
      if(!selected||!clip)return false;
      const a=selected.getBoundingClientRect(),b=clip.getBoundingClientRect();
      return a.left>=b.left-1&&a.right<=b.right+1;
    });
    assert.equal((await measure()).selected,await last.getAttribute('aria-label'),'hero previous wraps to and reveals the last actual poster');
    assert.equal(await previous.evaluate(el=>document.activeElement===el),true,'hero reveal does not steal focus');
    await next.press('Enter');
    await page.waitForFunction(()=>{const shelf=document.querySelector('[data-ui="anime-featured-shelf"]');
      const first=shelf?.querySelector('[data-ui="poster-card-image"]'),clip=shelf?.querySelector('.UI-Carousel__content');
      return first&&clip&&first.getBoundingClientRect().left>=clip.getBoundingClientRect().left-1;
    });

  }
  await page.evaluate(()=>document.activeElement?.blur());
  await page.mouse.move(2,2);
  await page.emulateMedia({reducedMotion:'no-preference'});
  console.log('PASS real Anime poster outline and shared carousel glide at desktop and compact widths, including reduced motion');
}

export async function verifyAnimePosterGlideBrowser({browser,origin,installDesktopFixture,screenshotDir}){
  const page=await browser.newPage({viewport:{width:1861,height:1096},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(18000);
  const art=await Promise.all(['art-train.webp','art-neon.webp','art-torii.webp','hero-kagezora.webp'].map(name=>readFile(new URL('../public/design/anime/'+name,import.meta.url))));
  const titles=Array.from({length:12},(_,i)=>({mal_id:57000+i,title:'Kai anime fixture '+(i+1),type:'TV',year:2026,season:'fall',rating:'PG-13 - Teens 13 or older',airing:true,score:8.5,genres:[{name:'Fantasy'}],synopsis:'Synthetic anime catalogue synopsis.',images:{jpg:{image_url:`https://cdn.myanimelist.net/images/anime/7/${57000+i}.jpg`}}}));
  let seasonRequests=0;
  const airingRequests=[],seasonalRequests=[];
  let failSecondPage=true,failSeasonPage=true;
  const lineupRequests=[],upcomingRequests=[];
  const lineup=Array.from({length:43},(_,i)=>({...titles[0],mal_id:60000+i,title:'Season lineup fixture '+(i+1),airing:i<4||i>=25}));
  const upcoming=Array.from({length:30},(_,i)=>({...titles[0],mal_id:61000+i,title:'Upcoming lineup fixture '+(i+1),year:2027,season:'winter',airing:false}));
  const airing=Array.from({length:120},(_,i)=>({...titles[0],mal_id:58000+i,title:`Airing catalogue fixture ${i+1}`,year:i>=90?2025:2026,season:i<60?'fall':'winter',genres:[{name:i%2?'Action':'Fantasy'}],images:{jpg:{image_url:`https://cdn.myanimelist.net/images/anime/7/${58000+i}.jpg`}}}));
  try{
    await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')(false);('+function(){
      const base=location.origin+'/fixture-api';
      localStorage.setItem('tsugi-onboarding-complete-v1','true');
      localStorage.setItem('tsugi-startup-area-v1','"auto"');
      localStorage.setItem('tsugi-streaming-destination-v1','"home"');
      localStorage.setItem('tsugi-sidebar-v1','expanded');
      localStorage.setItem('aiostreams-web-servers',JSON.stringify([{base,name:'Fixture AIO',logo:null,lastUsed:Date.now()}]));
      localStorage.setItem('aiostreams-web-server',JSON.stringify(base));
      localStorage.setItem('jellyfin_credentials',JSON.stringify({Servers:[{Id:'fixture',ManualAddress:base,AccessToken:'fixture-token',UserId:'fixture-user',DateLastAccessed:Date.now(),LastConnectionMode:2}]}));
      localStorage.setItem('aiostreams-web-picked-user:'+base,JSON.stringify('fixture-user'));
    }.toString()+')();'});
    await page.route('**/*',route=>{
      const url=new URL(route.request().url()),path=url.pathname,headers={'access-control-allow-origin':'*'};
      const json=data=>route.fulfill({json:data,headers});
      if(url.origin===origin&&!path.startsWith('/fixture-api'))return route.continue();
      if(path.includes('/fixture-api')){
        if(path.endsWith('/Users/Me'))return json({Id:'fixture-user',Name:'Fixture',Policy:{IsAdministrator:true},Configuration:{}});
        if(path.endsWith('/System/Info/Public'))return json({Id:'fixture',ServerName:'Fixture AIO',aiostreams:{features:{}}});
        if(path.includes('/Images/'))return route.fulfill({contentType:'image/webp',body:art[0],headers});
        if(path.includes('/Items')||path.includes('/Views')||path.includes('/NextUp'))return json({Items:[],TotalRecordCount:0});
        return json({});
      }
      if(url.hostname==='api.tenrai.org'){
        if(path==='/v1/anime'&&url.searchParams.has('season_year')){
          const year=Number(url.searchParams.get('season_year')),selectedSeason=url.searchParams.get('season');
          const selectedStatus=url.searchParams.get('status');
          seasonalRequests.push({year,season:selectedSeason,status:selectedStatus});
          const completed={...airing[60],mal_id:59001,title:'Completed winter catalogue fixture',airing:false};
          const rows=selectedStatus==='airing'?airing:[...airing,completed];
          return json({data:rows.filter(item=>item.year===year&&(!selectedSeason||item.season===selectedSeason)),pagination:{has_next_page:false}});
        }
        if(path==='/v1/anime'&&url.searchParams.get('status')==='airing'){
          const number=Number(url.searchParams.get('page'));
          airingRequests.push(number);
          assert.equal(url.searchParams.get('limit'),'100');
          assert.equal(url.searchParams.get('sfw'),'true');
          if(number===2&&failSecondPage){failSecondPage=false;return route.fulfill({status:503,headers,json:{error:'fixture outage'}});}
          const data=number===1?airing.slice(0,100):[...airing.slice(100),airing[0],{...airing[0],mal_id:58999,airing:false},{...airing[0],mal_id:58998,rating:'Rx - Hentai'}];
          return json({data,pagination:{has_next_page:number===1}});
        }
        if(path.endsWith('/seasons/now')&&url.searchParams.get('limit')==='100'){
          const number=Number(url.searchParams.get('page'));lineupRequests.push(number);
          if(number===2&&failSeasonPage){failSeasonPage=false;return route.fulfill({status:503,headers,json:{error:'fixture outage'}});}
          return json({data:number===1?lineup.slice(0,25):[...lineup.slice(25),lineup[0]],pagination:{has_next_page:number===1}});
        }
        if(path.endsWith('/seasons/upcoming')&&url.searchParams.get('limit')==='100'){
          const number=Number(url.searchParams.get('page'));upcomingRequests.push(number);
          return json({data:number===1?upcoming.slice(0,25):upcoming.slice(25),pagination:{has_next_page:number===1}});
        }
        const season=path.endsWith('/seasons/now');
        if(season)seasonRequests++;
        return json({data:season?titles:[],pagination:{has_next_page:false}});
      }
      if(url.hostname==='cdn.myanimelist.net'){
        const id=Number(path.match(/(\d+)\.jpg$/)?.[1]??0);
        return route.fulfill({contentType:'image/webp',body:art[id%art.length],headers});
      }
      return route.abort();
    });
    await page.goto(origin);
    await page.locator('[data-ui="tsugi-desktop-rail"]:visible').getByRole('button',{name:'Anime',exact:true}).click();
    await page.locator('[data-kai-pane="anime"] [data-ui="anime-featured-shelf"]').waitFor({timeout:20000});
    assert.equal(await page.locator('[data-ui="anime-featured-shelf"] [data-ui="poster-card"]').count(),titles.length);
    await assertFeaturedPosterGlide(page,screenshotDir);
    assert.equal(seasonRequests,1,'previewing titles in the shared season shelf does not fetch another season');
    assert.ok(await page.evaluate(()=>!window.__stremioFixture.calls.some(c=>['stream','catalog','watch-history','prepare-playback'].includes(c.action?.kind))), 'selection only previews metadata, never starts retired Watch playback');
    // Real Discover must query all airing entries, not filter the 12-item
    // overview sample. A transient page failure leaves the first 100 usable.
    await page.setViewportSize({width:1861,height:1096});
    await page.locator('[data-kai-pane="anime"] .tsugi-anime-nav').getByRole('button',{name:'Discover',exact:true}).click();
    const catalogue=page.locator('[data-ui="anime-catalogue"]');
    const status=catalogue.getByRole('combobox',{name:'Anime status',exact:true});
    await status.selectOption('airing');
    await catalogue.getByText('100 titles loaded',{exact:true}).waitFor();
    const error=page.getByText('Could not load the complete anime catalogue. Showing any loaded titles.',{exact:false});
    await error.waitFor();
    assert.deepEqual(airingRequests,[1,2]);
    assert.equal(await catalogue.locator('.tsugi-discover-tile').count(),24);
    await catalogue.getByRole('button',{name:'Load more anime',exact:true}).click();
    assert.equal(await catalogue.locator('.tsugi-discover-tile').count(),48,'partial data is usable');
    await page.locator('[data-ui="anime-public-discovery"] button').filter({hasText:/^Retry$/}).click();
    await catalogue.getByText('120 titles',{exact:true}).waitFor();
    assert.deepEqual(airingRequests,[1,2,1,2]);
    await catalogue.getByRole('navigation',{name:'Anime genres',exact:true}).getByRole('button',{name:'Action',exact:true}).click();
    await catalogue.getByText('60 titles',{exact:true}).waitFor();
    assert.equal(await catalogue.getByRole('button',{name:'Airing catalogue fixture 2',exact:true}).count(),1);
    assert.equal(await catalogue.getByRole('button',{name:'Airing catalogue fixture 1',exact:true}).count(),0);
    await catalogue.getByRole('navigation',{name:'Anime genres',exact:true}).getByRole('button',{name:'All genres',exact:true}).click();
    await catalogue.getByText('120 titles',{exact:true}).waitFor();
    await catalogue.getByRole('button',{name:'Posters',exact:true}).click();
    assert.equal(await catalogue.locator('[data-ui="poster-card"]').count(),24);
    await catalogue.getByRole('button',{name:'Load more anime',exact:true}).click();
    await catalogue.getByRole('button',{name:'Airing catalogue fixture 48',exact:true}).waitFor();
    await catalogue.getByRole('button',{name:'Clear filters',exact:true}).click();
    await status.selectOption('airing');
    await catalogue.getByText('120 titles',{exact:true}).waitFor();
    assert.deepEqual(airingRequests,[1,2,1,2],'completed catalogue cached; view and filter changes do not refetch it');
    const yearFilter=catalogue.getByRole('combobox',{name:'Anime year',exact:true});
    const seasonFilter=catalogue.getByRole('combobox',{name:'Anime season',exact:true});
    await yearFilter.selectOption('2026');
    await seasonFilter.selectOption('winter');
    await catalogue.getByText('30 titles',{exact:true}).waitFor();
    assert.deepEqual(seasonalRequests.at(-1),{year:2026,season:'winter',status:'airing'});
    await catalogue.getByRole('button',{name:'Airing catalogue fixture 61',exact:true}).waitFor();
    assert.equal(await catalogue.getByRole('button',{name:'Airing catalogue fixture 1',exact:true}).count(),0);
    await status.selectOption('all');
    await catalogue.getByText('31 titles',{exact:true}).waitFor();
    assert.deepEqual(seasonalRequests.at(-1),{year:2026,season:'winter',status:null});
    await catalogue.getByRole('button',{name:'Load more anime',exact:true}).click();
    await catalogue.getByRole('button',{name:'Completed winter catalogue fixture',exact:true}).waitFor();
    await status.selectOption('airing');
    await yearFilter.selectOption('2025');
    await catalogue.getByText('30 titles',{exact:true}).waitFor();
    assert.deepEqual(seasonalRequests.at(-1),{year:2025,season:'winter',status:'airing'});
    await catalogue.getByRole('button',{name:'Airing catalogue fixture 91',exact:true}).waitFor();
    await seasonFilter.selectOption('fall');
    await catalogue.getByText('0 titles',{exact:true}).waitFor();
    await catalogue.getByText('No anime in this selection.',{exact:true}).waitFor();
    await yearFilter.selectOption('');
    assert.equal(await seasonFilter.inputValue(),'');
    await catalogue.getByText('120 titles',{exact:true}).waitFor();
    assert.deepEqual(airingRequests,[1,2,1,2],'year and season filters keep the general airing cache intact');
    await yearFilter.selectOption('2026');
    await seasonFilter.selectOption('fall');
    await catalogue.getByText('60 titles',{exact:true}).waitFor();
    await page.setViewportSize({width:440,height:850});
    assert.ok(await catalogue.locator('[data-ui="anime-catalogue-controls"]').evaluate(node=>node.scrollWidth<=node.clientWidth+1&&[...node.querySelectorAll('select')].every(el=>el.getBoundingClientRect().right<=innerWidth+1)),'season and year controls fit compact Discover');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-season-filter-440.png'),animations:'disabled'});
    await page.setViewportSize({width:1861,height:1096});
    await catalogue.evaluate(node=>node.scrollIntoView({block:'start'}));
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-airing-catalogue-1861.png'),animations:'disabled'});
    console.log('PASS: full Airing catalogue paginates, retains partial results, retries, deduplicates, filters, and reuses the successful cache.');
    // Seasonal is a different provider lineup, not the Discover debut-season filter.
    await page.locator('[data-kai-pane="anime"] .tsugi-anime-nav').getByRole('button',{name:'Overview',exact:true}).click();
    await page.locator('[data-ui="anime-featured-shelf"]').getByRole('button',{name:'View all',exact:true}).click();
    const stats=page.locator('.tsugi-anime-stat-grid');
    await catalogue.getByText('25 titles loaded',{exact:true}).waitFor();
    await error.waitFor();
    assert.deepEqual(await stats.locator('strong').allTextContents(),['25','4']);
    await stats.getByText('Anime in lineup (loaded)',{exact:true}).waitFor();
    await stats.getByText('Confirmed airing (loaded)',{exact:true}).waitFor();
    assert.deepEqual(upcomingRequests,[],'unopened upcoming lineup is not fetched');
    await page.locator('[data-ui="anime-public-discovery"] button').filter({hasText:/^Retry$/}).click();
    await catalogue.getByText('43 titles',{exact:true}).waitFor();
    assert.deepEqual(await stats.locator('strong').allTextContents(),['43','22']);
    await stats.getByText('Anime in lineup',{exact:true}).waitFor();
    assert.deepEqual(lineupRequests,[1,2,1,2]);
    await catalogue.getByRole('button',{name:'Load more anime',exact:true}).click();
    await catalogue.getByRole('button',{name:'Season lineup fixture 43',exact:true}).waitFor();
    const seasonTabs=page.getByRole('group',{name:'Anime season',exact:true});
    await seasonTabs.getByRole('button',{name:'Upcoming season',exact:true}).click();
    await catalogue.getByText('30 titles',{exact:true}).waitFor();
    assert.deepEqual(await stats.locator('strong').allTextContents(),['30','0']);
    assert.deepEqual(upcomingRequests,[1,2]);
    await seasonTabs.getByRole('button',{name:'Current season',exact:true}).click();
    await catalogue.getByText('43 titles',{exact:true}).waitFor();
    assert.deepEqual(lineupRequests,[1,2,1,2],'completed seasonal lineup is cached independently');
    console.log('PASS: Seasonal current and upcoming lineups page separately, preserve partial counts and retry, and leave the Overview preview bounded.');
  }catch(error){
    console.log('Anime poster glide failure',await page.evaluate(()=>({hash:location.hash,body:document.body.innerText.slice(0,2000)})));
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-poster-glide-failed.png')});
    throw error;
  }finally{await page.close();}
}
