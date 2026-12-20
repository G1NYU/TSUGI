import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifyWatchTasteBrowser({browser,origin,installDesktopFixture,screenshotDir}){
  const page=await browser.newPage({viewport:{width:1440,height:900},locale:'en-GB',timezoneId:'Europe/Brussels',reducedMotion:'reduce'});
  page.setDefaultTimeout(15_000);
  const remote=[];
  try{
    const art=await Promise.all(['watch/watch-anime.webp','watch/watch-movies.webp','shared/hero-train.webp','watch/desk-aio.webp','watch/chooser-anime.webp','watch/desk-movies.webp','watch/chooser-hero.webp','watch/watch-hero.webp']
      .map(path=>readFile(new URL('../public/design/'+path,import.meta.url))));
    await page.clock.install({time:new Date('2026-12-19T20:32:00Z')});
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
        ['series','tt10',3],['movie','tt11',4],['series','tt12',5],['movie','tt13',6],['series','tt14',7],
      ].map(([kind,id,art])=>[JSON.stringify([kind,id,id]),['https://image.tmdb.org/t/p/w500/taste-'+art+'.webp']]))));
      f.profiles[0].name='Alex';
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
      f.tasteRequests=[]; f.plannerRequests=0; f.mediaQuestions=[]; f.hypeRequests=[];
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
        if(message.type==='media-planner-request' && message.query.kind==='media-question') {
          const {key,...data}=message.query;
          f.mediaQuestions.push(data);
          f.finishQuestion=(answer)=>f.emitPlayer({type:'media-planner-result',request:message.request,data:{status:'answered',answer:answer ?? (message.query.prompt==='Who directed Inception?'?'Christopher Nolan directed Inception.':'An original score is composed for the film.')}});
          return;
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
    const greeting=watch.locator('.tsugi-watch-heading-copy > h3');
    await watch.getByRole('heading',{name:'Good evening, Alex',exact:true}).waitFor();
    assert.equal(await taste.locator('.tsugi-taste-topline').getByRole('button',{name:/^(Daily|Hype)$/}).count(),0);
    assert.equal(await taste.getByRole('navigation',{name:'Journal sections'}).count(),0);
    const clock=taste.locator('.tsugi-taste-clock');
    const clockTime=clock.locator('.sr-only');
    assert.match(await clock.innerText(),/Saturday,? 19 December/);
    assert.equal(await clockTime.textContent(),'21:32');
    const stats=taste.getByRole('region',{name:'Technical stats'});
    const statsCounts=stats.locator('.tsugi-taste-technical-counts dd');
    const statsBreakdown=stats.locator('.tsugi-taste-technical-breakdown dd');
    const journalLink=nav.getByRole('button',{name:'Your Taste',exact:true});
    assert.equal(await journalLink.locator('svg[data-tsugi-icon="Journal"]').count(),1);
    assert.equal(await watch.locator('.tsugi-watch-heading-copy > p').count(),0);

    const mediaLibrary=taste.getByRole('region',{name:'Media library',exact:true});
    const tabs=mediaLibrary.getByRole('group',{name:'Library views'});
    const watchFilters=mediaLibrary.getByRole('group',{name:'Filter media'});
    const feature=taste.getByRole('region',{name:'Daily watch journal'});
    const command=taste.getByRole('region',{name:'TSUGI Command'});
    const query=command.getByRole('searchbox',{name:'Search or ask'});
    const wave=taste.getByRole('button',{name:'Open TSUGI Command',exact:true});
    assert.equal(await wave.getAttribute('data-signal-state'),'standby');
    await feature.getByRole('heading',{name:'A film still in progress',exact:true}).waitFor();
    assert.deepEqual(await statsCounts.allTextContents(),['11','10','1']);
    assert.deepEqual(await statsBreakdown.allTextContents(),['5','5','1']);
    const featuredPanel=feature.locator('.tsugi-taste-stream');
    assert.match(await featuredPanel.evaluate(el=>getComputedStyle(el).backdropFilter),/blur\(20px\)/);
    assert.match(await featuredPanel.evaluate(el=>getComputedStyle(el).backgroundImage),/rgba\(/);
    await page.emulateMedia({forcedColors:'active'});
    assert.equal(await featuredPanel.evaluate(el=>getComputedStyle(el).backdropFilter),'none');
    await page.emulateMedia({forcedColors:'none'});
    for(const panel of [command,taste.getByRole('region',{name:'Library and activity'}),taste.getByRole('region',{name:'Activity',exact:true})]){
      const style=await panel.getByRole('heading',{level:2}).evaluate(el=>({font:getComputedStyle(el).fontFamily,size:parseFloat(getComputedStyle(el).fontSize)}));
      assert.ok(style.font.startsWith('ui-monospace')&&style.size<=16,'instrument headings have consistent compact monospace '+JSON.stringify(style));
    }
    const progress=await feature.getByRole('progressbar',{name:'Watch progress'}).evaluate(el=>({value:el.value,max:el.max}));
    assert.ok(progress.value>0&&progress.value<progress.max,'featured progress comes from the actual saved playback record');
    assert.equal(await feature.getByRole('heading',{name:'Featured activity'}).count(),1);
    assert.equal(await feature.getByText('Bitrate',{exact:true}).count(),0,'no inert diagnostics are advertised');
    const mission=taste.getByRole('region',{name:'Mission Brief',exact:true});
    const missionTitle=mission.getByLabel('Briefing title');
    assert.equal(await mission.getByRole('button',{name:/Run debrief/}).isDisabled(),true);
    assert.deepEqual(await page.evaluate(()=>window.__stremioFixture.mediaQuestions),[],'opening Mission Brief sends nothing');
    await command.getByRole('searchbox').fill('What are the critics saying?');
    await query.press('Enter');
    await command.getByRole('status').getByText(/Add an AI key in AI settings/).waitFor();
    assert.equal(await page.evaluate(()=>window.__stremioFixture.plannerRequests),0);
    await query.fill('');
    await feature.getByRole('button',{name:'Dusk on the Coast',exact:true}).press('Enter');
    await feature.getByRole('heading',{name:'Dusk on the Coast',exact:true}).waitFor();
    const libraryMedia=mediaLibrary.locator('.tsugi-taste-library-grid button');
    await watchFilters.getByRole('button',{name:'Series',exact:true}).focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await watchFilters.getByRole('button',{name:'Anime',exact:true}).getAttribute('aria-pressed'),'true');
    assert.deepEqual(await libraryMedia.locator('strong').allTextContents(),['The Last Train Home']);
    await watchFilters.getByRole('button',{name:'All',exact:true}).click();
    await tabs.getByRole('button',{name:'Taste Builder',exact:true}).click();
    const builder = taste.getByRole('region',{name:'Taste Builder',exact:true});
    const activity = taste.getByRole('region',{name:'Activity',exact:true});
    const filter = name => mediaLibrary.getByRole('group',{name:'Filter suggestions'}).getByRole('button',{name,exact:true});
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
    await keyToggle.press('Enter');
    const scope=command.getByRole('combobox',{name:'Search in'});
    await query.fill('Inception');
    await query.press('Enter');
    const titleSearch=page.getByRole('dialog',{name:'My Library',exact:true});
    await titleSearch.waitFor();
    assert.equal(await titleSearch.getByRole('searchbox',{name:'Search My Library'}).inputValue(),'Inception');
    assert.deepEqual(await page.evaluate(()=>window.__stremioFixture.mediaQuestions),[],'a plain title is never sent to AI');
    await page.keyboard.press('Escape');
    await titleSearch.waitFor({state:'hidden'});
    await query.fill('Who directed Inception?');
    await command.getByRole('button',{name:'Ask AI',exact:true}).waitFor();
    await query.press('Enter');
    await wave.getByText('Processing',{exact:true}).waitFor({state:'attached'});
    await page.evaluate(()=>window.__stremioFixture.finishQuestion());
    await command.getByRole('status').getByText('Christopher Nolan directed Inception.',{exact:true}).waitFor();
    assert.equal(await command.getByRole('button',{name:'Expand answer'}).count(),0,'a short answer has no disclosure');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'taste-enter-inception.png'),animations:'disabled'});
    await scope.selectOption('movie');
    await query.fill('What is an original score?');
    await query.press('Enter');
    await wave.getByText('Processing',{exact:true}).waitFor({state:'attached'});
    await page.evaluate(()=>window.__stremioFixture.finishQuestion());
    await command.getByRole('status').getByText('An original score is composed for the film.').waitFor();
    assert.equal(await wave.getAttribute('data-signal-state'),'answer');
    assert.deepEqual(await page.evaluate(()=>window.__stremioFixture.mediaQuestions),[
      {provider:'gemini',kind:'media-question',domain:'media',prompt:'Who directed Inception?'},
      {provider:'gemini',kind:'media-question',domain:'movies',prompt:'What is an original score?'},
    ]);
    const summary='The ending is deliberately ambiguous.';
    const longAnswer=summary+'\n\nThe final shot withholds the one detail that could settle the question. The cut matters because the character no longer waits for proof.';
    const disclosure=command.getByRole('button',{name:/^(Expand|Collapse) answer$/});
    const answerBody=command.getByRole('status').locator('p');
    for(const [index,category] of ['library','movie','series','anime','music','manga','books','light-novels'].entries()){
      const width=index%2===0?2048:440;
      await page.setViewportSize({width,height:width===2560?1440:width===1707?960:width===2048?1124:900});
      await scope.selectOption(category);
      await query.fill('Can you explain the ending?');
      await query.press('Enter');
      await wave.getByText('Processing',{exact:true}).waitFor({state:'attached'});
      await page.evaluate(answer=>window.__stremioFixture.finishQuestion(answer),longAnswer);
      await disclosure.waitFor();
      assert.equal(await answerBody.textContent(),summary,category+' starts with the short preview');
      assert.equal(await disclosure.getAttribute('aria-expanded'),'false');
      assert.equal(await disclosure.getAttribute('aria-controls'),await answerBody.getAttribute('id'));
      const measured=await disclosure.boundingBox();
      assert.ok(measured&&measured.height>=44&&measured.x>=0&&measured.x+measured.width<=width);
      const requests=await page.evaluate(()=>window.__stremioFixture.mediaQuestions.length);
      const panelTop=await command.boundingBox();
      if(index===0||index===1){
        await command.scrollIntoViewIfNeeded();
        if(screenshotDir)await page.screenshot({path:join(screenshotDir,'taste-answer-collapsed-'+width+'.png'),animations:'disabled'});
        await disclosure.press('Enter');
      }else await disclosure.click();
      assert.equal(await disclosure.getAttribute('aria-expanded'),'true');
      assert.equal(await answerBody.textContent(),longAnswer,'expand reveals the original answer without reformatting');
      assert.equal(await page.evaluate(()=>window.__stremioFixture.mediaQuestions.length),requests,'expand does not ask the provider again');
      if(index===0||index===1){
        assert.ok(await disclosure.evaluate(el=>el.matches(':focus-visible')),'keyboard focus stays visible on the disclosure');
        assert.ok(await disclosure.evaluate(el=>{
          const style=getComputedStyle(el);
          return style.outlineStyle!=='none'&&style.outlineColor===style.color;
        }),'the focus indicator uses the answer accent');
        await command.scrollIntoViewIfNeeded();
        assert.equal(await disclosure.evaluate(el=>el.getBoundingClientRect().bottom<=window.innerHeight),true,'the expanded control remains reachable in the normal scroll area');
        if(screenshotDir)await page.screenshot({path:join(screenshotDir,'taste-answer-expanded-'+width+'.png'),animations:'disabled'});
        await disclosure.press('Space');
        assert.equal(await answerBody.textContent(),summary);
        assert.equal(await disclosure.getAttribute('aria-expanded'),'false');
      }
      assert.equal((await command.boundingBox()).x,panelTop.x,'the result does not shift command gutters');
    }
    const grapheme='e\u0301';
    const unbroken=grapheme.repeat(90);
    await query.fill('Can you explain this title?');
    await query.press('Enter');
    await wave.getByText('Processing',{exact:true}).waitFor({state:'attached'});
    await page.evaluate(answer=>window.__stremioFixture.finishQuestion(answer),unbroken);
    await disclosure.waitFor();
    assert.equal(await answerBody.textContent(),grapheme.repeat(60)+'…','a long unbroken answer is not split inside a grapheme');
    assert.equal(await disclosure.getAttribute('aria-expanded'),'false','a new answer resets the disclosure');
    await page.setViewportSize({width:1440,height:900});
    await scope.selectOption('books');
    await query.fill('The Night Market');
    await command.getByRole('button',{name:'Search',exact:true}).press('Enter');
    const library=page.getByRole('dialog',{name:'My Library',exact:true});
    assert.equal(await library.getByRole('combobox',{name:'Library section'}).inputValue(),'book');
    assert.equal(await library.getByRole('searchbox',{name:'Search My Library'}).inputValue(),'The Night Market');
    await page.keyboard.press('Escape');
    await library.waitFor({state:'hidden'});
    await query.fill('');
    await scope.selectOption('library');
    await keyToggle.press('Enter');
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
    const metrics=taste.getByRole('region',{name:'Library and activity'});
    const metric=metrics.locator('.tsugi-taste-flap').first();
    const todayMetric=await metric.locator('.sr-only').textContent();
    await page.emulateMedia({reducedMotion:'no-preference'});
    await taste.getByRole('complementary',{name:'This week'}).getByRole('button').nth(5).press('Enter');
    await activity.getByText('The City After Dark',{exact:true}).waitFor();
    assert.match(await clock.innerText(),/Saturday,? 19 December/,'chart selection does not change the live date');
    assert.notEqual(await metric.locator('.sr-only').textContent(),todayMetric,'the displayed final number comes from the chosen day');
    const flapSample=async time=>metric.evaluate((element,at)=>{
      const part=element.querySelector('[data-flap="old-top"]');
      const tracks=element.getAnimations({subtree:true});
      if(!part||!tracks.length)return null;
      for(const animation of tracks){animation.pause();animation.currentTime=at;}
      const box=element.getBoundingClientRect();
      return {pose:getComputedStyle(part).transform,w:box.width,h:box.height};
    },time);
    const flapStart=await flapSample(0), flapMid=await flapSample(100), flapEnd=await flapSample(500);
    assert.ok(flapStart&&flapMid&&flapEnd&&flapStart.pose!==flapMid.pose,'only the changed digit visibly flips');
    assert.deepEqual([flapStart.w,flapStart.h],[flapEnd.w,flapEnd.h]);
    if(screenshotDir){
      await flapSample(100);
      await metrics.screenshot({path:join(screenshotDir,'watch-taste-count-flip-mid.png'),animations:'allow'});
      await flapSample(500);
      await metrics.screenshot({path:join(screenshotDir,'watch-taste-count-flip-final.png'),animations:'allow'});
    }
    await page.emulateMedia({reducedMotion:'reduce'});
    await taste.getByRole('button',{name:'Back to today'}).press('Enter');
    await activity.getByText('The Last Train Home',{exact:true}).waitFor();
    await page.waitForFunction(()=>document.activeElement?.matches('.tsugi-taste-chart button[aria-pressed="true"]'));

    await tabs.getByRole('button',{name:'Taste Builder',exact:true}).click();
    assert.equal(await tabs.getByRole('button',{name:'Taste Builder',exact:true}).evaluate(node=>document.activeElement===node),true);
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
    await page.emulateMedia({reducedMotion:'no-preference'});
    const morph=builder.locator('.tsugi-taste-morph'), originalWidth=(await morph.boundingBox()).width;
    await builder.getByRole('button',{name:'Save',exact:true}).press('Enter');
    await builder.getByRole('button',{name:'Saved',exact:true}).waitFor();
    assert.ok(Math.abs((await morph.boundingBox()).width-originalWidth)<=1,'Save morph does not move adjacent actions');
    assert.equal(await morph.getAttribute('aria-pressed'),'true');
    if(screenshotDir)await morph.screenshot({path:join(screenshotDir,'watch-taste-save-morph.png'),animations:'disabled'});
    await page.emulateMedia({reducedMotion:'reduce'});
    await builder.getByRole('button',{name:'Saved',exact:true}).press('Enter');
    await builder.getByRole('button',{name:'Save',exact:true}).waitFor();

    await filter('Series').click();
    await filter('Movies').click();
    assert.equal(await builder.getByRole('button',{name:'A film still in progress',exact:true}).count(),0);
    assert.deepEqual((await page.evaluate(()=>window.__stremioFixture.tasteRequests)).sort(),['tt41','tt61']);
    for(const width of [2560,2048,1707,1440,440]){
      await page.setViewportSize({width,height:width===2560?1440:width===1707?960:width===2048?1124:900});
      await tabs.getByRole('button',{name:'Library',exact:true}).click();
      const boundsForRails=await mediaLibrary.locator('.tsugi-taste-library-controls').evaluate(rail=>{
        const [left,right]=[...rail.querySelectorAll('[data-selection-glide]')];
        const stats=el=>{const box=el.getBoundingClientRect(),css=getComputedStyle(el);return {left:box.left,right:box.right,y:box.y,
          radius:css.borderRadius,bg:css.backgroundColor,max:el.scrollWidth-el.clientWidth};};
        const box=rail.getBoundingClientRect();
        return {left:stats(left),right:stats(right),leftEdge:box.left,rightEdge:box.right};
      });
      assert.equal(boundsForRails.left.radius,boundsForRails.right.radius,'both groups use the same inset enclosure');
      assert.equal(boundsForRails.left.bg,boundsForRails.right.bg);
      assert.ok(boundsForRails.left.max<=1&&boundsForRails.right.max<=1);
      if(width>=1440)assert.ok(Math.abs(boundsForRails.left.y-boundsForRails.right.y)<2 && boundsForRails.right.left>=boundsForRails.left.right
        && Math.abs(boundsForRails.right.right-boundsForRails.rightEdge)<2 && Math.abs(boundsForRails.left.left-boundsForRails.leftEdge)<2);
      assert.ok(await taste.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'whole dashboard has no horizontal clipping');
      const shelf=await mediaLibrary.boundingBox();
      const week=await taste.getByRole('complementary',{name:'This week',exact:true}).boundingBox();
      const technical=await stats.boundingBox();
      const digits=await metric.evaluate(el=>{
        const css=getComputedStyle(el), title=getComputedStyle(el.closest('section').querySelector('h2'));
        return {size:parseFloat(css.fontSize),title:parseFloat(title.fontSize),radius:parseFloat(css.borderRadius),mono:css.fontFamily.startsWith('ui-monospace')};
      });
      assert.ok(digits.mono && digits.radius===0 && digits.size>=24 && digits.title<=14);
      assert.ok(technical.y>=week.y+week.height+10 && Math.abs(technical.x-week.x)<=1 && Math.abs(technical.width-week.width)<=1);
      const clockBox=await clock.boundingBox();
      assert.ok(clockBox.x>=0 && clockBox.x+clockBox.width<=width,'clock fits above the hero');
      assert.equal(await mediaLibrary.locator('.tsugi-taste-library-card:visible').count(),width===440?6:9);
      if(width>=1440){
        assert.ok(technical.y+technical.height>=shelf.y+shelf.height-1,'Technical stats cover the right rail down to the library baseline');
        const lastCard=await mediaLibrary.locator('.tsugi-taste-library-card:visible').last().boundingBox();
        assert.ok(shelf.y+shelf.height-lastCard.y-lastCard.height<=27,'library panel stops after its cards, not the taller activity rail');
      }
      else assert.ok(shelf.y+shelf.height<week.y,'Compact layout keeps the library in normal reading order');
      assert.equal(await taste.evaluate(el=>parseFloat(getComputedStyle(el).paddingBottom)),12,'no music dock means no reserved footer strip');
      const heading=greeting;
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
      assert.equal(await heroArt.evaluate(img=>new URL(img.currentSrc).pathname),'/design/watch/watch-taste-waterfront.webp');
      assert.ok(await taste.locator('.tsugi-taste-featured-backdrop').evaluate(async el=>{if(!(el instanceof HTMLImageElement))return false;await el.decode();return el.naturalWidth>0;}));
      assert.equal(await taste.getByRole('region',{name:'TSUGI Community',exact:true}).count(),0);
      assert.equal(await taste.getByRole('button',{name:'Open community welcome',exact:true}).count(),0);
      assert.equal(await activity.locator('.tsugi-taste-row > svg').count(),0);
      await taste.evaluate(el=>el.closest('main').scrollTo({top:0,behavior:'instant'}));
      const headingBox=await heading.boundingBox(), nativeControls=page.locator('button[data-name="close"]:visible');
      const controls=await nativeControls.count()?await nativeControls.first().boundingBox():null;
      assert.ok(headingBox?.height,'Taste title remains visible');
      const type=await heading.evaluate(el=>({font:getComputedStyle(el).fontFamily,size:parseFloat(getComputedStyle(el).fontSize),loaded:document.fonts.check('700 36px Inter')}));
      assert.ok(type.font.startsWith('Inter')&&type.loaded&&type.size>=(width>=1440?56:34),'Taste uses the larger, loaded Inter display type');
      assert.ok(controls&&controls.x>=0&&controls.x+controls.width<=width&&headingBox.y>=controls.y+controls.height,JSON.stringify({headingBox,closeButton:controls,width}));
      const spacing = await command.evaluate(el=>{
        const title=el.querySelector('h2').getBoundingClientRect(), search=el.querySelector('input').getBoundingClientRect();
        const panel=el.getBoundingClientRect(), header=el.querySelector('header').getBoundingClientRect();
        return { titleToSearch:Math.round(search.top-title.bottom), panelTitleInset:Math.round(title.left-panel.left),
          headerInset:Math.round(header.left-panel.left), controlGap:Math.round(el.querySelector('form').getBoundingClientRect().top-header.bottom) };
      });
      assert.ok(spacing.panelTitleInset>=12&&spacing.panelTitleInset<=28&&spacing.panelTitleInset===spacing.headerInset);
      assert.ok(spacing.controlGap>=5&&spacing.controlGap<=12&&spacing.titleToSearch>=spacing.controlGap&&spacing.titleToSearch<=(width<=440?120:32),JSON.stringify(spacing));
      console.log('Taste layout',width,{workspaceLeft:content.x,workspaceRight:width-content.x-content.width,closeClearance:controls ? Math.round(headingBox.y-controls.y-controls.height) : null,...spacing});
      await taste.evaluate(el=>el.closest('main').scrollTo(0,0));
      await taste.locator('.tsugi-taste-hero').evaluate(el=>el.scrollIntoView({block:'nearest'}));
      if(screenshotDir){
        await page.screenshot({path:join(screenshotDir,'watch-your-taste-'+width+'.png'),animations:'disabled'});
        if([2560,2048,1707,440].includes(width)){
          await stats.scrollIntoViewIfNeeded();
          await page.screenshot({path:join(screenshotDir,'watch-taste-technical-'+width+'.png'),animations:'disabled'});
        }
        if([2560,2048,1707,440].includes(width)){
          const fullHeight=await taste.evaluate(el=>{
            const main=el.closest('main');
            return Math.ceil(main.scrollHeight+innerHeight-main.clientHeight+1);
          });
          await page.setViewportSize({width,height:fullHeight});
          await taste.evaluate(el=>el.closest('main').scrollTo(0,0));
          await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
          const tail=await wave.boundingBox();
          assert.ok(tail&&tail.y+tail.height<=fullHeight,'full-view capture includes the footer wave below Community');
          assert.ok(fullHeight-tail.y-tail.height<=30,'no trailing blank gutter below the footer wave');
          await page.screenshot({path:join(screenshotDir,'watch-your-taste-full-'+width+'.png'),fullPage:true,animations:'disabled'});
          await page.setViewportSize({width,height:width===2560?1440:width===1707?960:width===2048?1124:900});
        }
      }
      if(width===2560 || width===440){
        const filters=mediaLibrary.getByRole('group',{name:'Filter media'});
        await filters.getByRole('button',{name:'Anime',exact:true}).press('Enter');
        assert.equal(await libraryMedia.count(),1,'anime fixture leaves an incomplete shelf row');
        const grid=await mediaLibrary.locator('.tsugi-taste-library-grid').boundingBox();
        const card=await libraryMedia.first().boundingBox();
        assert.ok(grid&&card&&Math.abs(grid.x-card.x)<=1&&Math.abs(grid.width-card.width)<=1,
          'the partial artwork row fills the shelf at '+width);
        await filters.getByRole('button',{name:'All',exact:true}).press('Enter');
      }
      if(width===2048){
        await page.emulateMedia({reducedMotion:'no-preference'});
        await wave.scrollIntoViewIfNeeded();
        await page.waitForFunction(()=>document.querySelector('.tsugi-taste-wave')?.hasAttribute('data-signal-visible'));
        await wave.evaluate(el=>el.querySelector('path').getAnimations()[0].pause());
        if(screenshotDir) {
          for (let frame=0; frame<10; frame++) {
            await wave.evaluate((el,time)=>el.querySelectorAll('path').forEach(path=>{
              const a=path.getAnimations()[0]; a.pause(); a.currentTime=time;
            }),frame*240);
            await wave.screenshot({path:join(screenshotDir,`taste-wave-frame-${frame}.png`)});
          }
        }
        await wave.press('Enter');
        assert.equal(await query.evaluate(input=>document.activeElement===input),true,'the footer signal opens the real command field');
        const a=feature.getByRole('button',{name:'A film still in progress',exact:true});
        await a.press('Enter');
        const title=feature.getByRole('heading',{name:'A film still in progress',exact:true});
        const motionSample=async time=>title.evaluate((element,at)=>{
          const anim=element.getAnimations().find(animation=>'animationName' in animation&&animation.animationName==='tsugi-taste-headline-in');
          if(!anim)return null;
          anim.pause();anim.currentTime=at;
          const box=element.getBoundingClientRect();
          return {clip:getComputedStyle(element).clipPath,size:[box.width,box.height]};
        },time);
        const first=await motionSample(45),mid=await motionSample(155),end=await motionSample(450);
        assert.ok(first&&mid&&end,'selected real title has a short reveal');
        assert.deepEqual(first.size,end.size,'headline mask preserves the laid-out size');
        assert.notEqual(first.clip,mid.clip);assert.notEqual(mid.clip,end.clip);
        if(screenshotDir){
          await motionSample(155);
          await feature.screenshot({path:join(screenshotDir,'watch-taste-headline-mid.png'),animations:'allow'});
          await motionSample(450);
          await feature.screenshot({path:join(screenshotDir,'watch-taste-headline-final.png'),animations:'allow'});
        }
        await page.emulateMedia({reducedMotion:'reduce'});
        await feature.getByRole('button',{name:'Dusk on the Coast',exact:true}).press('Enter');
        assert.equal(await feature.getByRole('heading',{name:'Dusk on the Coast',exact:true}).evaluate(el=>el.getAnimations().length),0);
      }
      await keyToggle.click();
      await provider.selectOption('gemini');
      await input.scrollIntoViewIfNeeded();
      const bounds=await input.boundingBox();
      assert.ok(bounds && bounds.height>=44 && Math.abs(bounds.x-headingBox.x)<=1 && bounds.x+bounds.width<=width+1,'settings field shares the title gutter and has a usable target');
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-taste-ai-settings-'+width+'.png'),animations:'disabled'});
      await provider.selectOption('none');
      await keyToggle.click();
      await tabs.getByRole('button',{name:'Taste Builder',exact:true}).click();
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
    await tabs.getByRole('button',{name:'Taste Builder',exact:true}).click();
    await filter('Movies').click();
    await taste.getByRole('button',{name:'Cloud Harbour',exact:true}).waitFor();
    await taste.getByText('Because you watched More recent film',{exact:true}).waitFor();
    assert.equal(await taste.getByRole('button',{name:'The Amber Hour',exact:true}).count(),0);
    assert.notEqual(await page.evaluate(()=>window.__stremioFixture.tasteRequests.indexOf('tt42')),-1);
    assert.ok(!remote.some(url=>url.includes('nvidia.com')||url.includes('googleapis.com')));
    await page.setViewportSize({width:1440,height:900});
    await taste.getByRole('button',{name:'Explore Hype',exact:true}).press('Enter');
    const hype=taste.getByRole('region',{name:'Hype',exact:true});
    const community=hype.getByRole('region',{name:'Community',exact:true});
    await page.waitForFunction(()=>document.activeElement?.classList.contains('tsugi-hype'));
    assert.equal(await hype.getByText('A film still in progress',{exact:true}).count(),0);
    assert.deepEqual(await page.evaluate(()=>window.__stremioFixture.hypeRequests),[]);
    assert.ok(!remote.some(url=>url.includes('api.mangadex.org')));
    await hype.getByRole('button',{name:/Dusk on the Coast/}).click();
    assert.equal(await community.getByRole('button',{name:'TSUGI Community',exact:true}).count(),0);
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
      await hype.evaluate(el=>el.scrollIntoView({block:'start'}));
      const heading=hype, title=hype.getByRole('heading',{name:'Dusk on the Coast',exact:true});
      const headingBounds=await heading.boundingBox(), titleBounds=await title.boundingBox();
      assert.ok(headingBounds&&titleBounds&&titleBounds.x-headingBounds.x>=12 && titleBounds.x-headingBounds.x<=28,'Hype title sits within its own panel gutter');
      assert.ok(await hype.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Hype has no horizontal clipping');
      assert.ok(await hype.locator('.tsugi-hype-hero').evaluate(el=>{
        const art=el.querySelector('.tsugi-hype-scene')?.getBoundingClientRect();
        const lineup=el.querySelector('section')?.getBoundingClientRect();
        return art && lineup && art.bottom>lineup.bottom;
      }),'Artwork extends beyond title lineup');
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-hype-'+width+'.png'),animations:'disabled'});
    }
    await page.emulateMedia({reducedMotion:'reduce'});
    await wave.scrollIntoViewIfNeeded();
    assert.equal(await wave.locator('path').first().evaluate(el=>getComputedStyle(el).animationName),'none');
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
    assert.equal(await community.getByRole('button',{name:'TSUGI Community',exact:true}).count(),0);
    assert.deepEqual(await page.evaluate(()=>window.__stremioFixture.communityRequests),[],'Taste does not open Giscus, even when chapter reply counts are available');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-hype-chapter-440.png'),animations:'disabled'});
    assert.equal(await page.evaluate(()=>window.__stremioFixture.plannerRequests),0,'Hype never sends community or history data to AI');
    await activity.getByRole('heading',{name:'Activity'}).scrollIntoViewIfNeeded();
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
      const read=el.querySelector('.tsugi-taste-meter-grid [data-kind="read"]');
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

    await journalLink.press('Enter');
    await missionTitle.waitFor();
    await keyToggle.press('Enter');
    await provider.selectOption('gemini');
    await input.fill('AQ.fake-browser-credential');
    await settings.getByRole('button',{name:'Use for this session'}).press('Enter');
    await keyToggle.press('Enter');
    const chosen=async name=>missionTitle.selectOption({label:name});
    const sent=()=>page.evaluate(()=>window.__stremioFixture.mediaQuestions);
    const beforeMission=(await sent()).length;
    await chosen('Dusk on the Coast');
    assert.equal((await sent()).length,beforeMission,'switching the briefing title never calls AI');
    await mission.getByRole('button',{name:/Run debrief/}).press('Enter');
    await page.waitForFunction(count=>window.__stremioFixture.mediaQuestions.length>count,beforeMission);
    await wave.getByText('Processing',{exact:true}).waitFor({state:'attached'});
    assert.equal(await wave.getAttribute('data-signal-state'),'asking');
    assert.deepEqual((await sent()).at(-1)?.domain,'movies');
    assert.match((await sent()).at(-1).prompt,/spoiler-free.*Dusk on the Coast/);
    assert.doesNotMatch((await sent()).at(-1).prompt,/The City After Dark|The Last Train Home|Night Platform|AQ\.fake/);
    await page.evaluate(()=>window.__stremioFixture.finishQuestion('Notice how the quiet train scenes use light and silence to set the mood.'));
    await mission.getByText('Notice how the quiet train scenes use light and silence to set the mood.',{exact:true}).waitFor();
    await mission.locator('.tsugi-taste-mission-art img').evaluate(img=>img.decode());
    for (const width of [2560,2048,1707,440]) {
      await page.setViewportSize({width,height:width===2560?1440:width===1707?960:width===2048?1124:900});
      const box=await mission.boundingBox(), title=await mission.getByRole('heading',{name:'Mission Brief'}).boundingBox(), field=await missionTitle.boundingBox();
      assert.ok(box&&title&&field&&box.x>=0&&box.x+box.width<=width&&Math.abs(field.x-title.x)<=1&&field.y>title.y+title.height);
      assert.ok(await mission.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Mission Brief fits its panel');
      if(width>=1440){
        const libraryBox=await taste.getByRole('region',{name:'Media library',exact:true}).boundingBox();
        const statsBox=await taste.getByRole('region',{name:'Technical stats',exact:true}).boundingBox();
        assert.ok(libraryBox&&statsBox&&box.y-libraryBox.y-libraryBox.height>=0
          &&box.y-libraryBox.y-libraryBox.height<=20&&Math.abs(box.y+box.height-statsBox.y-statsBox.height)<=2,
        'the Mission Brief closes the library-to-stats gap on desktop');
        const art=await mission.locator('.tsugi-taste-mission-art').boundingBox();
        assert.ok(art.height>=125&&box.y+box.height-field.y-field.height<=27,
          'the artwork fills the Mission Brief instead of leaving a tall blank strip');
        await wave.scrollIntoViewIfNeeded();
      }else await mission.scrollIntoViewIfNeeded();
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-taste-mission-'+width+'.png'),animations:'disabled'});
    }
    await chosen('The City After Dark');
    assert.equal(await mission.getByText(/quiet train scenes/).count(),0,'a different title clears its predecessor’s debrief');
    await mission.getByRole('button',{name:/Draft a mood mix/}).press('Enter');
    await page.waitForFunction(count=>window.__stremioFixture.mediaQuestions.length===count+2,beforeMission);
    assert.match((await sent()).at(-1).prompt,/The City After Dark.*tempo.*instrumentation/);
    await page.evaluate(()=>window.__stremioFixture.finishQuestion('Slow nocturnal jazz with brushed drums and mellow piano.'));
    await mission.getByRole('button',{name:'Open in Mix Builder',exact:true}).waitFor();
    assert.equal(await page.getByRole('dialog',{name:'Make me a mix',exact:true}).count(),0,'drafting a cue does not open or play music');
    await chosen('Dusk on the Coast');
    await mission.getByRole('button',{name:/Find a follow-up/}).press('Enter');
    await builder.getByText('Because you watched Dusk on the Coast',{exact:true}).waitFor();
    assert.equal((await sent()).length,beforeMission+2,'catalogue follow-ups do not call AI');
    await query.fill('Find anime like The Last Train Home');
    await command.getByRole('button',{name:'Search',exact:true}).press('Enter');
    await builder.getByText('Because you watched The Last Train Home',{exact:true}).waitFor();
    await query.fill('What did I leave unfinished?');
    await command.getByRole('button',{name:'Search',exact:true}).press('Enter');
    await watch.getByRole('heading',{name:'Continue watching',exact:true}).waitFor();
    await page.evaluate(()=>{window.__stremioFixture.profiles[0].history=[];});
    await journalLink.press('Enter');
    await feature.getByRole('heading',{name:'Your viewing journal',exact:true}).waitFor();
    assert.equal(await feature.getByRole('group',{name:'Select a featured title'}).count(),0);
    await mediaLibrary.getByText('No watched titles in this view yet.').waitFor();
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-your-taste-empty-440.png'),animations:'disabled'});
    await statsCounts.filter({hasText:/^0$/}).first().waitFor();
    assert.deepEqual(await statsCounts.allTextContents(),['0','0','0']);
    const setLocalTime=async iso=>{
      await page.clock.setSystemTime(new Date(iso));
      await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    };
    await page.emulateMedia({reducedMotion:'no-preference'});
    for (const [iso,phrase] of [['2026-12-19T04:00:00Z','Good morning'],['2026-12-19T11:00:00Z','Good afternoon'],['2026-12-19T17:00:00Z','Good evening'],['2026-12-19T21:00:00Z','Good night']]) {
      await setLocalTime(iso);
      await watch.getByRole('heading',{name:phrase+', Alex',exact:true}).waitFor();
    }
    await setLocalTime('2026-12-19T22:59:59Z');
    await page.waitForFunction(()=>document.querySelector('.tsugi-taste-clock .sr-only')?.textContent==='23:59');
    await page.clock.runFor(1000);
    await page.waitForFunction(()=>document.querySelector('.tsugi-taste-clock .sr-only')?.textContent==='00:00');
    assert.match(await clock.innerText(),/Sunday,? 20 December/);
    assert.ok(await clock.locator('[data-flap="old-top"]').count(),'clock animates changed digits at midnight');
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.equal(await clock.locator('[data-flap="old-top"]').first().evaluate(el=>getComputedStyle(el).display),'none');
    await query.fill('Make a late-night mix');
    await command.getByRole('button',{name:'Search',exact:true}).press('Enter');
    const mix=page.getByRole('dialog',{name:'Make me a mix',exact:true});
    await mix.waitFor();
    assert.equal(await mix.getByLabel('What do you want to hear?').inputValue(),'late-night');

  }catch(error){
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-hype-verifier-failure.png')}).catch(()=>{});
    console.log('Watch Taste verifier state:',(await page.locator('body').innerText()).slice(0,1000));
    throw error;
  }finally{await page.close();}
}
