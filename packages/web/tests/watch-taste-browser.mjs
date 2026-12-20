import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifyWatchTasteBrowser({browser,origin,installDesktopFixture,screenshotDir}){
  const page=await browser.newPage({viewport:{width:1440,height:900},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(15_000);
  const remote=[];
  try{
    const art=await Promise.all(['watch/watch-anime.webp','watch/watch-movies.webp','shared/hero-train.webp']
      .map(path=>readFile(new URL('../public/design/'+path,import.meta.url))));
    await page.clock.setFixedTime(new Date('2026-12-19T20:32:00Z'));
    await page.route('**/*',route=>{
      const url=route.request().url();
      if(url.startsWith(origin+'/'))return route.continue();
      remote.push(url);
      if(url.startsWith('https://image.tmdb.org/t/p/w500/taste-'))
        return route.fulfill({contentType:'image/webp',headers:{'access-control-allow-origin':'*'},body:art[Number(/taste-(\d)/.exec(url)?.[1]??0)]});
      if(url==='https://api.mangadex.org/statistics/chapter/12345678-1234-4234-8234-123456789012')
        return route.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({result:'ok',statistics:{
          '12345678-1234-4234-8234-123456789012':{comments:{threadId:1069290,repliesCount:12}},
        }})});
      if(url.includes('/anime/90')||url.includes('/anime?genres=10')){
        const anime=(id,title,poster)=>({mal_id:id,type:'TV',rating:'PG-13 - Teens 13 or older',title,genres:[{name:'Fantasy'}],
          images:{webp:{large_image_url:'https://image.tmdb.org/t/p/w500/taste-'+poster+'.webp'}}});
        return route.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({
          data:url.includes('/anime/90')?anime(90,'Anime watched',0):[anime(90,'Anime watched',0),anime(91,'The Skybound Atlas',0),anime(92,'Night Market Signals',2),anime(93,'Draw the Horizon',1)]})});
      }
      return route.abort();
    });
    await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')();('+function(){
      const f=window.__stremioFixture,host=window.aiostreamsApp,send=host.send.bind(host);
      const mark=(mediaType,itemId,title,completed=true,updatedAt=Date.now())=>({updatedAt,progress:{
        itemId,mediaType,title,videoId:itemId,episodeTitle:null,positionMs:completed?120000:1000,durationMs:120000,completed}});
      host.mediaPlanner=true;
      host.communityThreads=['welcome'];
      host.communityMediaThreads=true;
      host.traktHype=true;
      host.traktTracking=false;
      f.traktAccount={connected:false,enabled:false,busy:false,name:null,queued:0,needsReview:false,problem:null,device:null};
      f.traktCommands=[];
      f.traktApprove=false;
      f.traktRequests=[];
      f.communityRequests=[];f.githubExportRequests=[];
      localStorage.setItem('aiostreams-desktop-music-remember-v1','true');
      localStorage.setItem('tsugi-recent-music-v1',JSON.stringify([{sourceId:'test-source',playedAt:Date.now()-65*60000,track:{id:'track-1',title:'Night Platform',artist:'Signal Drift'}}]));
      localStorage.setItem('tsugi-watch-artwork-v2:1',JSON.stringify(Object.fromEntries([
        ['movie','tt41',1],['series','tt61',2],['anime','mal:90',0],['movie','tt43',2],
      ].map(([kind,id,art])=>[JSON.stringify([kind,id,id]),['https://image.tmdb.org/t/p/w500/taste-'+art+'.webp']]))));
      f.profiles[0].collections={favorites:[],queue:[]};
      f.profiles[0].history=[
        mark('movie','tt41','Dusk on the Coast',true,Date.now()-135*60000),
        mark('series','tt61','The City After Dark',true,Date.now()-28*3600000),
        mark('anime','mal:90','The Last Train Home',true,Date.now()-80*60000),
        mark('movie','tt43','A film still in progress',false,Date.now()-28*60000),
      ];
      for (const [i,hours] of [74,79,98,110,129,137,142].entries()) {
        f.profiles[0].history.push(mark(i%2?'movie':'series','tt1'+i,'Earlier watch '+i,true,Date.now()-hours*3600000));
      }
      f.tasteRequests=[]; f.plannerRequests=0; f.hypeRequests=[];
      f.finishAnother=()=>f.profiles[0].history.unshift(mark('movie','tt42','More recent film'));
      host.send=message=>{
        if(message.type==='github-progress-export'){
          const {repository,payload}=message.export;
          f.githubExportRequests.push({repository,backup:JSON.parse(payload)});
          const opened=f.githubExportRequests.length>1;
          return queueMicrotask(()=>f.emitPlayer({type:'github-progress-export-result',request:message.request,
            file:opened?'tsugi-manga-progress-fixture.json':null,error:opened?null:'github-backup-not-private'}));
        }
        if(message.type==='open-community'){
          f.communityRequests.push(message.key);
          return queueMicrotask(()=>f.emitPlayer({type:'open-community-result',request:message.request,opened:f.communityRequests.length>1}));
        }
        if(message.type==='media-planner-request') f.plannerRequests++;
        if(message.type==='read-request'&&message.action?.kind==='history') {
          return queueMicrotask(()=>f.emitPlayer({type:'read-result',request:message.request,error:null,data:{
            nodes:[{manga:{title:'To the Night Market'},name:'Chapter 8',isRead:true,mangaDexChapterId:'12345678-1234-4234-8234-123456789012',lastReadAt:Date.now()-115*60000}],
          }}));
        }
        const request=message.action?.action;
        if(message.type==='stremio-request'&&request?.kind==='trakt'){
          const {command,enabled}=request.action;
          const state=f.traktAccount;
          f.traktCommands.push(command);
          if(command==='begin')state.device={userCode:'ABCD-123',verificationUrl:'https://auth.trakt.tv/activate',secondsRemaining:600,pollAfterSeconds:1};
          if(command==='poll'&&f.traktApprove){state.connected=true;state.name='Fixture viewer';state.device=null;}
          if(command==='cancel')state.device=null;
          if(command==='enable')state.enabled=enabled;
          if(command==='disconnect'){state.connected=false;state.enabled=false;state.name=null;}
          return queueMicrotask(()=>f.emitPlayer({type:'stremio-result',request:message.request,error:null,data:{...state,profileId:message.action.profileId}}));
        }
        if(message.type==='stremio-request'&&request?.kind==='trakt-themes'){
          f.traktRequests.push(request.itemId);
          return queueMicrotask(()=>f.emitPlayer({type:'stremio-result',request:message.request,error:null,data:{
            profileId:message.action.profileId,itemId:request.itemId,mediaType:request.mediaType,
            themes:request.itemId==='tt41'?{good:['The cast makes the quiet scenes work.'],bad:['The opening stretches the setup.'],commentCount:24}:null,
          }}));
        }
        if(message.type==='stremio-request'&&request?.kind==='tmdb-reviews'){
          f.hypeRequests.push(request.itemId);
          const failure=request.itemId==='tt61'&&f.hypeRequests.filter(id=>id==='tt61').length===1;
          return queueMicrotask(()=>f.emitPlayer({type:'stremio-result',request:message.request,error:failure?'tmdb-network':null,data:{
            profileId:message.action.profileId,itemId:request.itemId,mediaType:request.mediaType,reviews:request.itemId==='tt41'
              ?[{id:'511111111111111111111111',author:'CinemaFan',rating:8,createdAt:'2026-12-19T13:00:00Z',content:'SPOILER BODY'}]:[],
          }}));
        }
        if(message.type==='stremio-request'&&(request?.kind==='tmdb-title'||request?.kind==='mal-anime-list')){
          const tag=(mediaType,id,name,imdbId,poster=0)=>({id:'tmdb:'+(mediaType==='series'?'tv':'movie')+':'+id,tmdbId:id,mediaType,name,imdbId,description:'A night train leaves the coast and a traveler tries to find their way home.',
            poster:'https://image.tmdb.org/t/p/w500/taste-'+poster+'.webp',releaseInfo:'2025'});
          if(request.kind==='tmdb-title'&&document.querySelector('[data-ui="watch-taste"]:not([hidden])')) f.tasteRequests.push(request.itemId);
          const item=request.itemId==='tt61'?{...tag('series',61,'Series watched','tt61',2),related:[tag('series',62,'Room at the Edge','tt62',2),tag('series',63,'Found in the Static','tt63',0),tag('series',64,'The Glass Station','tt64',1)]}
            :['tt44','tmdb:movie:44'].includes(request.itemId)?tag('movie',44,'The Amber Hour','tt44',1)
            :request.itemId==='tt42'?{...tag('movie',42,'More recent film','tt42',1),related:[tag('movie',45,'Cloud Harbour','tt45',1)]}
            :{...tag('movie',41,'Movie watched','tt41',1),related:[tag('movie',43,'A film still in progress','tt43'),tag('movie',44,'The Amber Hour','tt44',1),tag('movie',46,'Another Tide','tt46',2),tag('movie',47,'Echoes Through Glass','tt47',0)]};
          queueMicrotask(()=>f.emitPlayer({type:'stremio-result',request:message.request,error:null,data:{
            profileId:message.action.profileId,...(request.kind==='mal-anime-list'?{entries:[],matches:[]}:{item}),
          }}));
          return;
        }
        return send(message);
      };
    }.toString()+')();'});
    await page.goto(origin);
    if (await page.locator('[data-page="direct-watch"] [data-ui="watch-profile-picker"]').count()===0) {
      await page.getByRole('button',{name:'Movies & TV',exact:true}).first().click();
    }
    const watch=page.locator('[data-page="direct-watch"]');
    await watch.locator('[data-ui="watch-profile-picker"]').locator('[data-profile-id="1"]').click();
    const hub=watch.locator('[data-ui="watch-hub-picker"]');
    await hub.locator('[data-watch-destination="standalone"]').click();
    await hub.getByRole('button',{name:'Continue',exact:true}).click();
    const nav=watch.getByRole('navigation',{name:'Watch navigation'});
    await nav.getByRole('button',{name:'Your Taste',exact:true}).press('Enter');
    const taste=watch.locator('[data-ui="watch-taste"]');
    const journal = taste.getByRole('navigation',{name:'Journal sections'});
    const journalLink=nav.getByRole('button',{name:'Your Taste',exact:true});
    assert.equal(await journalLink.locator('svg[data-tsugi-icon="Journal"]').count(),1);
    assert.equal(await watch.locator('.tsugi-watch-heading-copy > p').count(),0);

    const builder = taste.getByRole('region',{name:'Taste Builder',exact:true});
    const activity = taste.getByRole('region',{name:'Activity',exact:true});
    const filter = name => builder.getByRole('group',{name:'Filter suggestions'}).getByRole('button',{name,exact:true});
    await builder.getByRole('button',{name:'The Skybound Atlas',exact:true}).waitFor();
    const settings = taste.locator('[data-ui="media-planner-key-menu"]');
    const keyToggle = settings.locator('summary');
    await keyToggle.press('Enter');
    const provider = settings.getByLabel('AI provider');
    assert.equal(await provider.inputValue(),'none');
    await provider.selectOption('gemini');
    const input = settings.getByLabel('API key',{exact:true});
    await input.fill('AQ.fake-browser-credential');
    await settings.getByRole('button',{name:'Use for this session'}).press('Enter');
    await settings.getByText('Key ready for this session on this device. It isn’t saved or synced.').waitFor();
    assert.equal(await input.inputValue(),'');
    assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('AQ.fake-browser-credential')),false);
    assert.equal(await page.evaluate(()=>window.__stremioFixture.plannerRequests),0);
    await settings.getByRole('button',{name:'Clear key',exact:true}).click();
    await provider.selectOption('nvidia');
    await input.waitFor();
    await provider.selectOption('none');
    await keyToggle.press('Enter');
    assert.equal(await activity.getByText('Night Platform',{exact:true}).count(),0,'Device history is initially private');
    await activity.getByRole('button',{name:'Include Read & Listen'}).press('Enter');
    await activity.getByText('Night Platform',{exact:true}).waitFor();
    await activity.getByText('To the Night Market',{exact:true}).waitFor();
    await activity.getByRole('button',{name:'Listen',exact:true}).click();
    assert.equal(await activity.getByText('The Last Train Home',{exact:true}).count(),0);
    await activity.getByRole('button',{name:'Read',exact:true}).click();
    assert.equal(await activity.getByText('To the Night Market',{exact:true}).count(),1);
    assert.equal(await activity.getByText('Night Platform',{exact:true}).count(),0);
    await activity.getByRole('button',{name:'All',exact:true}).click();
    await taste.getByRole('complementary',{name:'This week'}).getByRole('button').nth(5).press('Enter');
    await activity.getByText('The City After Dark',{exact:true}).waitFor();
    await taste.getByRole('button',{name:'Back to today'}).press('Enter');
    await activity.getByText('The Last Train Home',{exact:true}).waitFor();
    await journal.getByRole('button',{name:'Taste Builder'}).click();
    assert.equal(await builder.evaluate(node=>document.activeElement===node),true);
    await filter('Series').click();
    await builder.getByRole('button',{name:'Room at the Edge',exact:true}).waitFor();
    await filter('Movies').click();
    await builder.getByRole('button',{name:'The Amber Hour',exact:true}).waitFor();
    await builder.getByRole('button',{name:'Next pick'}).press('Enter');
    await builder.getByRole('button',{name:'Another Tide',exact:true}).waitFor();
    await builder.getByRole('button',{name:'Dismiss',exact:true}).press('Enter');
    assert.equal(await builder.getByRole('button',{name:'Another Tide',exact:true}).count(),0);
    await builder.getByRole('button',{name:'Restore dismissed',exact:true}).press('Enter');
    await builder.getByRole('button',{name:'Another Tide',exact:true}).waitFor();
    await builder.getByRole('button',{name:'Next pick'}).press('Enter');
    await builder.getByRole('button',{name:'Echoes Through Glass',exact:true}).waitFor();
    await builder.getByRole('button',{name:'Next pick'}).press('Enter');
    await builder.getByRole('button',{name:'The Amber Hour',exact:true}).waitFor();
    await builder.getByRole('button',{name:'Save',exact:true}).press('Enter');
    await builder.getByRole('button',{name:'Saved',exact:true}).waitFor();
    await builder.getByRole('button',{name:'Saved',exact:true}).press('Enter');
    await builder.getByRole('button',{name:'Save',exact:true}).waitFor();

    await filter('Series').click();
    await filter('Movies').click();
    assert.equal(await builder.getByRole('button',{name:'A film still in progress',exact:true}).count(),0);
    assert.deepEqual((await page.evaluate(()=>window.__stremioFixture.tasteRequests)).sort(),['tt41','tt61']);
    for(const width of [2048,1440,440]){
      await page.setViewportSize({width,height:900});
      const gutters=await taste.evaluate(element=>{
        const hero=element.querySelector('.tsugi-taste-hero'), summary=element.querySelector('.tsugi-taste-summary');
        const activity=element.querySelector('.tsugi-taste-columns'), builder=element.querySelector('.tsugi-taste-builder');
        const gutter=(outer,inner)=>inner.getBoundingClientRect().left-outer.getBoundingClientRect().left;
        return {overflow:element.scrollWidth-element.clientWidth,
          inset:gutter(element.closest('main'),element), summary:gutter(hero,summary),
          activity:gutter(activity,activity.firstElementChild), builder:gutter(builder,builder.firstElementChild)};
      });
      assert.ok(gutters.overflow<=1&&gutters.inset>0,'Taste has a readable content gutter with no horizontal page overflow');
      assert.ok(gutters.inset>=16&&Math.abs(gutters.summary-gutters.activity)<=1&&Math.abs(gutters.summary-gutters.builder)<=1);
      const heading=watch.getByRole('heading',{name:'Your Taste',exact:true});
      const pane=watch.locator('[data-watch-layout="rail"]');
      const [content,header,journalBox]=await Promise.all([
        pane.locator(':scope > .tsugi-watch-content').boundingBox(),
        pane.locator(':scope > header').boundingBox(),
        taste.boundingBox(),
      ]);
      assert.ok(content&&header&&journalBox,'Taste and Watch content are visible');
      for(const [part,box] of [['heading',header],['content',journalBox]]){
        assert.ok(Math.abs(box.x-content.x)<=1&&Math.abs(box.width-content.width)<=1,
          'Taste '+part+' fills the Watch workspace at '+width+': '+JSON.stringify({content,box}));
      }
      const heroArt=taste.locator('.tsugi-taste-hero-art img').first();
      await heroArt.evaluate(img=>img.decode());
      assert.equal(await heroArt.evaluate(el=>getComputedStyle(el).filter),'none');
      const banner = await heroArt.evaluate(img=>{
        const art=img.getBoundingClientRect();
        const summary=img.closest('section').querySelector('.tsugi-taste-summary').getBoundingClientRect();
        return {source:new URL(img.currentSrc).pathname,width:img.naturalWidth,height:img.naturalHeight,
          clearsSummary:art.left>=summary.right-1 || art.top>=summary.bottom-8};
      });
      assert.deepEqual(banner,{source:'/design/watch/watch-taste-waterfront.webp',width:2172,height:724,clearsSummary:true});
      assert.equal(await builder.locator('header').first().evaluate(el=>getComputedStyle(el).borderBottomWidth),'0px');
      assert.equal(await builder.locator('.tsugi-taste-planner').evaluate(el=>getComputedStyle(el).borderTopWidth),'0px');
      assert.equal(await builder.getByRole('button',{name:'Open title',exact:true}).locator('svg').count(),0);
      assert.equal(await activity.locator('.tsugi-taste-row > svg').count(),0);
      const headingBox=await heading.boundingBox(), dailyBox=await taste.getByRole('heading',{name:'Today',exact:true}).boundingBox(), nativeControls=page.locator('[data-ui="desktop-window-controls"]');
      const controls=await nativeControls.count()?await nativeControls.first().boundingBox():null;
      assert.ok(headingBox?.height,'Taste title remains visible');
      const type=await heading.evaluate(el=>({font:getComputedStyle(el).fontFamily,size:parseFloat(getComputedStyle(el).fontSize),loaded:document.fonts.check('700 36px Inter')}));
      assert.ok(type.font.startsWith('Inter')&&type.loaded&&type.size>=(width>=1440?56:34),'Taste uses the larger, loaded Inter display type');
      assert.ok(dailyBox&&Math.abs(headingBox.x-dailyBox.x)<=1,'Journal and shell share a text edge');
      if(controls)assert.ok(headingBox.y>=controls.y+controls.height-1||headingBox.x+headingBox.width<=controls.x,'Taste heading clears native controls');
      await taste.evaluate(el=>el.closest('main').scrollTo(0,0));
      await taste.locator('.tsugi-taste-hero').evaluate(el=>el.scrollIntoView({block:'nearest'}));
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-your-taste-'+width+'.png'),animations:'disabled'});
      await keyToggle.click();
      await provider.selectOption('gemini');
      await input.scrollIntoViewIfNeeded();
      const bounds=await input.boundingBox();
      assert.ok(bounds && bounds.height>=44 && Math.abs(bounds.x-headingBox.x)<=1 && bounds.x+bounds.width<=width+1,'settings field shares the title gutter and has a usable target');
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-taste-ai-settings-'+width+'.png'),animations:'disabled'});
      await provider.selectOption('none');
      await keyToggle.click();
      await journal.getByRole('button',{name:'Taste Builder'}).click();
      const art=builder.locator('.tsugi-taste-pick-art img').first();
      await art.evaluate(img=>img.decode());
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-taste-builder-'+width+'.png'),animations:'disabled'});
    }
    await taste.getByRole('button',{name:'The Amber Hour',exact:true}).press('Enter');
    await watch.getByRole('button',{name:'Close title',exact:true}).click();
    await taste.getByRole('button',{name:'The Amber Hour',exact:true}).waitFor();
    await nav.getByRole('button',{name:'Queue',exact:true}).click();
    await page.evaluate(()=>window.__stremioFixture.finishAnother());
    await nav.getByRole('button',{name:'Your Taste',exact:true}).click();
    await filter('Movies').click();
    await taste.getByRole('button',{name:'Cloud Harbour',exact:true}).waitFor();
    await taste.getByText('Because you watched More recent film',{exact:true}).waitFor();
    assert.equal(await taste.getByRole('button',{name:'The Amber Hour',exact:true}).count(),0);
    assert.notEqual(await page.evaluate(()=>window.__stremioFixture.tasteRequests.indexOf('tt42')),-1);
    assert.ok(!remote.some(url=>url.includes('nvidia.com')||url.includes('googleapis.com')));
    await page.setViewportSize({width:1440,height:900});
    await journal.getByRole('button',{name:'Hype',exact:true}).press('Enter');
    const hype=taste.getByRole('region',{name:'Hype',exact:true});
    const community=hype.getByRole('region',{name:'Community',exact:true});
    await page.waitForFunction(()=>document.activeElement?.classList.contains('tsugi-hype'));
    assert.equal(await hype.getByText('A film still in progress',{exact:true}).count(),0);
    assert.deepEqual(await page.evaluate(()=>window.__stremioFixture.hypeRequests),[]);
    assert.ok(!remote.some(url=>url.includes('api.mangadex.org')));
    await hype.getByRole('button',{name:/Dusk on the Coast/}).click();
    assert.equal(await community.getByRole('button',{name:'TSUGI Community',exact:true}).count(),1);
    assert.deepEqual(await page.evaluate(()=>window.__stremioFixture.communityRequests),[]);
    assert.deepEqual(await page.evaluate(()=>window.__stremioFixture.traktRequests),[]);
    const brief=community.getByRole('region',{name:'Trakt community brief',exact:true});
    await brief.getByRole('button',{name:'Show Trakt brief',exact:true}).press('Enter');
    await brief.getByText('Based on 24 Trakt comments',{exact:true}).waitFor();
    await brief.getByText('The cast makes the quiet scenes work.',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.__stremioFixture.traktRequests),['tt41']);
    assert.deepEqual(await page.evaluate(()=>window.__stremioFixture.traktCommands),[],'public Hype works without account tracking');
    await community.getByRole('button',{name:'Show community reviews'}).press('Enter');
    await page.mouse.move(190,25);
    const review=community.getByText('Review by CinemaFan',{exact:true});
    await review.waitFor();
    assert.equal(await community.getByRole('link').count(),0,'No out-of-app discussion links');
    assert.equal(await community.getByText('SPOILER BODY').count(),0);
    for(const width of [1440,440]){
      await page.setViewportSize({width,height:900});
      await taste.evaluate(el=>el.closest('main').scrollTo(0,0));
      const heading=watch.locator('.tsugi-watch-heading-copy h3').first(), title=hype.getByRole('heading',{name:'Dusk on the Coast',exact:true});
      const headingBounds=await heading.boundingBox(), titleBounds=await title.boundingBox();
      assert.ok(headingBounds&&titleBounds&&Math.abs(headingBounds.x-titleBounds.x)<=1,'Hype shares the title gutter');
      assert.ok(await hype.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Hype has no horizontal clipping');
      assert.ok(await hype.locator('.tsugi-hype-hero').evaluate(el=>{
        const art=el.querySelector('.tsugi-hype-scene')?.getBoundingClientRect();
        const lineup=el.querySelector('section')?.getBoundingClientRect();
        return art && lineup && art.bottom>lineup.bottom;
      }),'Artwork extends beyond title lineup');
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-hype-'+width+'.png'),animations:'disabled'});
    }
    const chooseRecent=hype.getByRole('combobox',{name:'Recently finished title'});
    await chooseRecent.selectOption({label:'The City After Dark · Series'});
    await community.getByText(/cover the entire series/).waitFor();
    assert.equal(await community.getByText('Review by CinemaFan',{exact:true}).count(),0);
    await community.getByRole('button',{name:'Show community reviews'}).click();
    await community.getByRole('button',{name:'Try again'}).click();
    await community.getByText('No community reviews for this title on TMDB.').waitFor();
    await chooseRecent.selectOption({label:'To the Night Market · Chapter 8'});
    await community.getByRole('button',{name:'Check chapter reply count'}).click();
    assert.equal(await community.getByRole('link').count(),0);
    await community.getByText('12 replies on MangaDex').waitFor();
    const inApp=community.getByRole('button',{name:'TSUGI Community',exact:true});
    await inApp.press('Enter');
    await community.getByRole('status').getByText(/Couldn’t open the discussion/).waitFor();
    await inApp.press('Enter');
    await community.getByRole('status').getByText(/Couldn’t open the discussion/).waitFor({state:'hidden'});
    await page.waitForFunction(()=>window.__stremioFixture.communityRequests.length===2);
    assert.deepEqual(await page.evaluate(()=>window.__stremioFixture.communityRequests),Array(2).fill('manga:12345678-1234-4234-8234-123456789012'));
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-hype-chapter-440.png'),animations:'disabled'});
    assert.equal(await page.evaluate(()=>window.__stremioFixture.plannerRequests),0,'Hype never sends community or history data to AI');
    await journal.getByRole('button',{name:'Daily',exact:true}).press('Enter');
    await activity.getByRole('heading',{name:'Activity'}).waitFor();
    await watch.getByRole('button',{name:'App settings',exact:true}).click();
    const app=page.getByRole('dialog',{name:'App settings',exact:true});
    const github=app.getByRole('region',{name:'GitHub',exact:true});
    await github.getByRole('button',{name:'Open GitHub sign-in',exact:true}).press('Enter');
    await page.waitForFunction(()=>window.__stremioFixture.communityRequests.includes('welcome'));
    await github.getByText('Export manga progress to a private repository',{exact:true}).click();
    const send=github.getByRole('button',{name:'Export manga progress',exact:true});
    const tokenField=github.getByLabel('Fine-grained GitHub token',{exact:true});
    assert.equal(await send.isDisabled(),true);
    await github.getByLabel('Private repository (owner/name)',{exact:true}).fill('example/backup');
    for(let i=0;i<2;i++){
      await tokenField.fill('github_pat_only_a_browser_fixture_never_a_live_token');
      await github.getByRole('checkbox').check();
      await send.press('Enter');
      if(i===0)await github.getByRole('alert').getByText(/eligible private repository/).waitFor();
      else await github.getByRole('status').getByText(/Saved tsugi-manga-progress-fixture.json/).waitFor();
      assert.equal(await tokenField.inputValue(),'');
      assert.equal(await send.isDisabled(),true);
    }
    const sends=await page.evaluate(()=>window.__stremioFixture.githubExportRequests);
    assert.equal(sends.length,2);
    assert.equal(sends[1].repository,'example/backup');
    assert.equal(sends[1].backup.format,'tsugi-manga-progress');
    assert.equal(sends[1].backup.version,2);
    assert.deepEqual(sends[1].backup.categories,[]);
    assert.ok(!JSON.stringify(sends).includes('github_pat_'));
    for(const width of [1440,440]){
      await page.setViewportSize({width,height:900});
      const box=await tokenField.boundingBox();
      assert.ok(box && box.width>100 && box.x>=0 && box.x+box.width<=width,'GitHub fields fit both widths');
    }
    await page.keyboard.press('Escape');
    await app.waitFor({state:'hidden'});
    const palette = await taste.evaluate(el=>{
      const root=document.documentElement, previous=root.dataset.tsugiTone;
      const read=el.querySelector('.tsugi-taste-summary [data-kind="read"]');
      const color=read=>getComputedStyle(read).getPropertyValue('--taste-blue').trim();
      const dark=color(read);
      root.dataset.tsugiTone='light';
      const light=color(read);
      if(previous===undefined)delete root.dataset.tsugiTone;
      else root.dataset.tsugiTone=previous;
      return [dark,light];
    });
    assert.deepEqual(palette,['#9eb4dc','#355484'],'journal category text has separate light and dark accents');
    assert.ok((await page.evaluate(()=>window.__stremioFixture.profiles[0].collections.queue)).length===0,'Taste never changes Queue');
    await page.setViewportSize({width:1440,height:900});
    await page.evaluate(()=>{window.aiostreamsApp.traktTracking=true;});
    await watch.getByRole('button',{name:'Open workspace settings',exact:true}).click();
    const watchSettings=watch.getByRole('navigation',{name:'Watch settings',exact:true});
    await watchSettings.getByRole('button',{name:'Trakt',exact:true}).press('Enter');
    const tracker=watch.locator('[data-ui="watch-trakt"]');
    await tracker.getByRole('button',{name:'Connect Trakt',exact:true}).press('Enter');
    await tracker.getByText('ABCD-123',{exact:true}).waitFor();
    assert.equal(await tracker.getByRole('link',{name:'Open Trakt authorization'}).getAttribute('href'),'https://auth.trakt.tv/activate');
    const code=tracker.getByLabel('Trakt activation code',{exact:true});
    assert.ok(await code.evaluate(el=>Number.parseFloat(getComputedStyle(el).fontSize)>=24));

    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-trakt-sign-in-1440.png'),animations:'disabled'});
    await page.evaluate(()=>{window.__stremioFixture.traktApprove=true;});
    await tracker.getByText('Fixture viewer',{exact:true}).waitFor();
    const enable=tracker.getByRole('checkbox',{name:'Track future completions',exact:true});
    assert.equal(await enable.isChecked(),false);
    await enable.check();
    await page.waitForFunction(()=>window.__stremioFixture.traktAccount.enabled);
    await page.setViewportSize({width:440,height:900});
    const toggle=await enable.boundingBox();
    assert.ok(toggle&&toggle.x>=0&&toggle.x+toggle.width<=440);
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-trakt-connected-440.png'),animations:'disabled'});
    await page.evaluate(()=>{window.__stremioFixture.traktAccount.problem='reconnect';});
    await tracker.getByRole('alert').getByText('Trakt needs a new authorization. Disconnect and connect again.').waitFor();
    await tracker.getByRole('button',{name:'Disconnect',exact:true}).click();
    assert.equal((await page.evaluate(()=>window.__stremioFixture.traktCommands)).includes('disconnect'),false);
    await tracker.getByRole('button',{name:'Confirm disconnect',exact:true}).click();
    await tracker.getByRole('button',{name:'Connect Trakt',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__stremioFixture.traktAccount.enabled),false);

  }catch(error){
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-hype-verifier-failure.png')}).catch(()=>{});
    console.log('Watch Taste verifier state:',(await page.locator('body').innerText()).slice(0,1000));
    throw error;
  }finally{await page.close();}
}
