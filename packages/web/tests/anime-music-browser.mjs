import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifyAnimeMusicBrowser({ browser, origin, installDesktopFixture, screenshotDir }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-GB', reducedMotion: 'reduce' });
  page.setDefaultTimeout(45_000);
  const yt = 'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
  const theme = (id, type, title, sequence = 1) => ({ id, type, sequence, song: { title, artists: [{ name: 'Theme artist' }] } });
  const calls = [];
  let charts = 0, browse = 0, shouldFail = false;
  let useMalFallback=false, slowCollidingSearch=false;
  const malCalls=[];
  let releaseFirstBrowse;
  const firstBrowse = new Promise(resolve => { releaseFirstBrowse = resolve; });
  try {
    await page.addInitScript({ content: `(${installDesktopFixture.toString()})();(${installStremioFixture.toString()})();localStorage.setItem('tsugi.landscape.local-only','true');localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('music'));localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('aiostreams-desktop-music-remember-v1','true');localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:'${yt}',kind:'youtube-music',url:'https://music.youtube.com/'}]));if (!localStorage.getItem('tsugi-independent-playlists-v1')) localStorage.setItem('tsugi-independent-playlists-v1',JSON.stringify([{id:'tsugi-saved-tracks',name:'Saved tracks',tracks:[{id:'fake1',sourceId:'${yt}',title:'To All Tha Dreamers',artist:"SOUL'd OUT"},{id:'fake2',sourceId:'${yt}',title:'Unrelated recording',artist:'Other'}]}]));` });
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      const headers = { 'access-control-allow-origin': '*' };
      if (url.hostname.endsWith('.mzstatic.com') || url.origin === 'https://images.animethemes.moe' || url.hostname === 'cdn.myanimelist.net') {
        return route.fulfill({ contentType:'image/gif', body:Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64') });
      }
      if (url.origin === 'https://itunes.apple.com') {
        charts++;
        assert.equal(url.pathname, '/jp/rss/topsongs/limit=10/genre=29/json');
        if (shouldFail) return route.fulfill({ status:503, headers });
        const rows = ['After the rain','Blue overture','Motion picture','Quiet ending','A fifth song'].map((title,i) => {
          const id = String(116 + i);
          return { id:{label:`https://music.apple.com/jp/album/song/987?i=${id}`,attributes:{'im:id':id}},
            'im:name':{label:title}, 'im:image':[{label:'https://is1-ssl.mzstatic.com/image/thumb/Music/fixture.jpg/170x170bb.png'}], 'im:artist':{label:'Chart artist'}, category:{attributes:{'im:id':'29'}} };
        });
        return route.fulfill({ headers, json:{feed:{entry:rows}} });
      }
      if(url.origin==='https://api.tenrai.org'&&useMalFallback){
        malCalls.push(url.pathname);
        assert.equal(url.searchParams.get('sfw'),'true');
        const row=id=>({mal_id:id,title:'MAL series '+id,title_english:id===52991?'Verified fallback season':'Companion anime '+id,year:2023,season:'fall',
          images:{jpg:{large_image_url:'https://cdn.myanimelist.net/images/anime/1015/'+id+'l.jpg'}},
          theme:{openings:[`1: "MAL opening ${id}" by Theme artist (eps 1-12)`,`2: "Another MAL opening ${id}" by Theme artist`],endings:[`"MAL ending ${id}" by Ending artist`]}});
        if(url.pathname==='/v1/top/anime'){
          assert.equal(url.searchParams.get('filter'),'bypopularity');
          const second=url.searchParams.get('page')==='2';
          return route.fulfill({headers,json:{data:(second?[20583]:[52991,5114,16498]).map(mal_id=>({mal_id})),pagination:{has_next_page:!second}}});
        }
        if(url.pathname==='/v1/seasons/now'){
          const second=url.searchParams.get('page')==='2';
          return route.fulfill({headers,json:{data:second?[{mal_id:61002}]:[{mal_id:61000,status:'Not yet aired'},{mal_id:61001,status:'Currently Airing'}],pagination:{has_next_page:!second}}});
        }
        const id=Number(url.pathname.split('/')[3]);
        if(!id){
          if(slowCollidingSearch){
            assert.equal(url.searchParams.get('q'),'New season anime');
            await new Promise(resolve=>setTimeout(resolve,2_450));
          }
          return route.fulfill({headers,json:{data:[{mal_id:slowCollidingSearch?6:52991}],pagination:{has_next_page:false}}});
        }
        if(slowCollidingSearch)await new Promise(resolve=>setTimeout(resolve,3_850));
        const included=url.searchParams.get('ids')?.split(',').map(Number).map(row);
        return route.fulfill({headers,json:{data:row(id),...(included?{included}:{})}});
      }
      if (url.origin !== 'https://api.animethemes.moe') return route.abort();
      assert.equal(url.pathname, '/anime/');
      assert.equal(url.searchParams.get('include'), 'animethemes.song.artists,images');
      const q = url.searchParams.get('q');
      if (!q) {
        browse++;
        if (shouldFail) return route.fulfill({ status:403, headers });
        if (browse === 1) await firstBrowse;
        assert.equal(url.searchParams.get('sort'), '-year,-id');
        const nextPage = url.searchParams.get('page[number]') === '2';
        return route.fulfill({ headers, json:{ anime: [
          { id: nextPage ? 7 : 6, name: nextPage ? 'Following series' : 'New season anime', year:2026, season:'Fall', images:[{facet:'Large Cover',link:'https://images.animethemes.moe/image/test.jpg'}],
            animethemes: nextPage
              ? [theme(19,'OP','Another opening'),theme(20,'ED','Another ending')]
              : [theme(3,'OP','The start of something'),theme(4,'OP','Signals at dawn',2),theme(5,'OP','An outer orbit',3),theme(6,'ED','Closing credits'),theme(7,'ED','Leave the lights on',2),theme(8,'ED','Fin',3)] },
        ], meta:{last_page:2} } });
      }
      calls.push(q);
      if (q === 'Blocked test' || slowCollidingSearch && q === 'New season anime') return route.fulfill({ status:403, headers });
      if (q === 'New season anime') return route.fulfill({ headers, json:{ anime:[
        {id:17,name:'New season anime',year:2013,season:'Spring',animethemes:[theme(12,'OP','Another edition’s song')]},
        {id:6,name:'New season anime',year:2026,season:'Fall',animethemes:[theme(3,'OP','The start of something')]},
      ],meta:{last_page:1}} });
      return route.fulfill({ headers, json: { anime: [
        { id:10, name:'Twin Anime', year:2020, season:'Spring', animethemes:[theme(1,'OP','First opening'), theme(2,'ED','First ending')] },
        { id:11, name:'Twin Anime', year:2024, season:'Fall', animethemes:[theme(1,'OP','Second opening')] },
      ], meta: { last_page:1 } } });
    });
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const music = page.locator('[data-page="music"]');
    const rail = music.getByRole('navigation', { name:'Music sections' });
    const catalogue = music.getByRole('region', {name:'Anime theme catalogue'});
    const jump = catalogue.getByRole('navigation',{name:'Anime Music on this page'});
    const chart = catalogue.getByRole('region',{name:'Popular anime songs'});
    const openings = catalogue.getByRole('region',{name:'Openings',exact:true});
    const endings = catalogue.getByRole('region',{name:'Endings',exact:true});
    const saved = catalogue.getByRole('region',{name:'Saved themes',exact:true});
    await rail.getByRole('button', { name:'Anime Music', exact:true }).waitFor();
    assert.deepEqual([browse,charts,calls.length], [0,0,0], 'Discover never triggers anime catalogue or chart requests');
    await rail.getByRole('button', { name:'Anime Music', exact:true }).click();
    const verifyBanners = async () => {
      const art = catalogue.locator('img[data-anime-banner]');
      await art.first().waitFor({timeout:4000});
      assert.equal(await art.count(),2,'artwork occupies both annotated positions');
      await page.waitForFunction(()=>[...document.querySelectorAll('img[data-anime-banner]')].every(img=>img.complete&&img.naturalWidth>=900));
      assert.deepEqual(await art.evaluateAll(images=>images.map(img=>[img.dataset.animeBanner,new URL(img.currentSrc).origin===location.origin,img.parentElement.className])),[
        ['spotlight',true,'oto-anime-spotlight'],['series',true,'oto-anime-series-banner'],
      ],'both scenes are bundled and separate from the record cover');
    };
    await verifyBanners();
    await openings.getByText('Tank!',{exact:true}).waitFor();
    await endings.getByText('Shiki no Uta',{exact:true}).waitFor();
    const starterSave = openings.getByRole('button',{name:'Save theme: Tank!',exact:true});
    await starterSave.click();
    await saved.getByRole('list',{name:'Saved openings'}).getByText('Tank!',{exact:true}).waitFor();
    await saved.getByRole('list',{name:'Saved endings'}).getByText('To All Tha Dreamers',{exact:true}).waitFor();
    const savedLayout=await saved.locator('.oto-anime-saved-group').evaluateAll(groups=>groups.map(group=>{
      const heading=group.querySelector('h3'),list=group.querySelector('ul'),row=list.querySelector('li');
      const cover=row.querySelector('.oto-anime-sleeve').getBoundingClientRect();
      const copy=row.querySelector('.oto-anime-credit').getBoundingClientRect();
      return {headRule:getComputedStyle(heading,'::after').content!=='none',topBorder:getComputedStyle(list).borderTopWidth,offset:Math.abs(cover.top-copy.top)};
    }));
    assert.ok(savedLayout.length===2&&savedLayout.every(row=>row.headRule&&row.topBorder==='0px'&&row.offset<1),'saved separators belong to the headings and covers align with row copy');
    assert.equal(await saved.getByText('Unrelated recording',{exact:true}).count(),0);
    assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-anime-theme-credits-v1'))), ['credit:cowboy-bebop-op1']);
    releaseFirstBrowse();
    await chart.getByRole('link',{name:'After the rain',exact:true}).waitFor();
    await openings.getByText('The start of something',{exact:true}).waitFor();
    await endings.getByText('Closing credits',{exact:true}).waitFor();
    assert.deepEqual(await Promise.all([openings,endings].map(section=>section.locator('.oto-anime-cover-card').count())),[3,3]);
    await endings.getByRole('button',{name:'Save theme: Closing credits',exact:true}).click();
    await saved.getByText('Closing credits',{exact:true}).waitFor();
    await endings.getByRole('button',{name:'Remove saved theme: Closing credits',exact:true}).click();
    await saved.getByText('Closing credits',{exact:true}).waitFor({state:'detached'});
    assert.equal(await chart.getByRole('link',{name:'After the rain',exact:true}).getAttribute('href'),'https://music.apple.com/jp/album/song/987?i=116');
    await page.waitForFunction(()=>[...document.querySelectorAll('.oto-anime-record img, .oto-anime-category img')].slice(0,3).every(img=>img.complete && img.naturalWidth>0) && document.querySelectorAll('.oto-anime-record img, .oto-anime-category img').length>3);
    assert.equal(await chart.evaluate(el=>getComputedStyle(el).borderTopWidth),'0px','no line above the chart');
    assert.match(await catalogue.locator('.oto-anime-record img').getAttribute('src'),/440x440bb\.jpg$/);
    assert.deepEqual(await chart.getByRole('listitem').locator('.oto-anime-rank').allTextContents(),['01','02','03','04']);
    if (screenshotDir) await mkdir(screenshotDir,{recursive:true});
    for (const width of [2048,1440,1024,768,390]) {
      await page.setViewportSize({width,height:900});
      if (screenshotDir) {
        await music.getByRole('heading',{name:'Anime Music',exact:true}).evaluate(node=>node.scrollIntoView({block:'start',behavior:'instant'}));
        await page.screenshot({path:join(screenshotDir,`anime-music-catalogue-${width}.png`),animations:'disabled'});
      }
      const layout = await catalogue.evaluate(el => {
        const rect = el.getBoundingClientRect();
        return { width: el.clientWidth, scroll: el.scrollWidth, overflowing: [...el.querySelectorAll('*')].filter(n => n.getBoundingClientRect().right > rect.right + 1).map(n => n.className).slice(0,12) };
      });
      assert.ok(layout.width + 1 >= layout.scroll,`category and chart columns fit at ${width}px: ${JSON.stringify(layout)}`);
      const viewport = await catalogue.evaluate(el => {
        const spot = el.querySelector('.oto-anime-spotlight').getBoundingClientRect();
        const chart = el.querySelector('.oto-anime-chart').getBoundingClientRect();
        return { sideBySide: spot.right <= chart.left + 1, stacked: spot.bottom <= chart.top + 1 };
      });
      assert.ok(width === 1440 ? viewport.sideBySide : (viewport.sideBySide || viewport.stacked), 'feature never overlaps the chart');
      const record=await catalogue.locator('.oto-anime-record').evaluate(box=>{
        const position=node=>node.getBoundingClientRect();
        const vinyl=box.querySelector('.oto-anime-vinyl'),sleeve=box.querySelector('.oto-anime-sleeve');
        const a=position(vinyl),b=position(sleeve),c=position(box);
        return {overlap:(Math.min(a.right,b.right)-Math.max(a.left,b.left))/a.width,
          front:Number(getComputedStyle(sleeve).zIndex)>Number(getComputedStyle(vinyl).zIndex),
          centerline:Math.abs((a.top+a.bottom-b.top-b.bottom)/2),
          equalGutters:Math.abs(Math.min(a.left,b.left)-c.left-(c.right-Math.max(a.right,b.right))),
          heightShare:a.height/b.height, upright:getComputedStyle(sleeve).transform==='none'};
      });
      assert.ok(record.overlap>.32&&record.overlap<.8&&record.front,'the record sits partly behind the sleeve at '+width+' '+JSON.stringify(record));
      assert.ok(record.centerline<1&&record.equalGutters<2&&record.heightShare>.88&&record.heightShare<.95&&record.upright,'the sleeve and record share a centered lockup at '+width+' '+JSON.stringify(record));
      const artLayout = await catalogue.evaluate(el => {
        const spot = el.querySelector('.oto-anime-spotlight').getBoundingClientRect();
        const art = el.querySelector('[data-anime-banner="spotlight"]').getBoundingClientRect();
        const lower = el.querySelector('[data-anime-banner="series"]').getBoundingClientRect();
        const footer = el.querySelector('.oto-anime-browse-footer').getBoundingClientRect();
        const search = el.querySelector('#oto-anime-series').getBoundingClientRect();
        return {cover:art.width>=spot.width-2&&art.height>=spot.height-2,lower:lower.height>=80&&lower.width>=el.clientWidth-2&&lower.top>=footer.bottom&&lower.bottom<=search.top};
      });
      assert.ok(artLayout.cover&&artLayout.lower,`both banner crops stay in their intended positions at ${width}px`);
      const sleeves=await catalogue.locator('.oto-anime-category .oto-anime-cover-wrap .oto-anime-sleeve').evaluateAll(nodes=>nodes.map(node=>{
        const {width,height}=node.getBoundingClientRect();return {width,height};
      }));
      assert.equal(sleeves.length,6);
      assert.ok(sleeves.every(({width,height})=>width>=76&&Math.abs(width-height)<1&&Math.abs(width-sleeves[0].width)<1),`both shelves have matching square covers at ${width}px: ${JSON.stringify(sleeves)}`);

    }
    await page.setViewportSize({width:1440,height:900});
    if (screenshotDir) {
      await catalogue.locator('#oto-anime-series').evaluate(node=>node.scrollIntoView({block:'center',behavior:'instant'}));
      await page.screenshot({path:join(screenshotDir,'anime-music-series-banner-1440.png'),animations:'disabled'});
    }
    await chart.getByRole('button',{name:'Show chart'}).click();
    await chart.getByRole('link',{name:'A fifth song',exact:true}).waitFor();
    await chart.getByRole('button',{name:'Show fewer'}).click();
    await catalogue.getByRole('button',{name:'Next series',exact:true}).click();
    await openings.getByText('Another opening',{exact:true}).waitFor();
    await catalogue.getByRole('button',{name:'Previous series',exact:true}).click();
    await openings.getByText('The start of something',{exact:true}).waitFor();
    await jump.getByRole('button',{name:'Search by series',exact:true}).focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(()=>document.activeElement?.id),'anime-theme-query','series shortcut focuses the real field');
    await catalogue.getByLabel('Anime title',{exact:true}).fill('Twin Anime');
    await catalogue.getByRole('button', {name:'Search themes',exact:true}).click();
    const results = catalogue.getByRole('list', {name:'Anime results',exact:true});
    const songs = catalogue.getByRole('list',{name:'Theme songs',exact:true});
    await results.getByRole('button', {name:/Twin Anime Fall 2024/}).click();
    await songs.getByText('Second opening',{exact:true}).waitFor();
    assert.equal(await songs.getByText('First opening',{exact:true}).count(),0);
    await results.getByRole('button', {name:/Twin Anime Spring 2020/}).click();
    await catalogue.getByRole('group',{name:'Theme types'}).getByRole('button', {name:'Endings',exact:true}).click();
    assert.equal(await songs.getByText('First opening',{exact:true}).count(),0);
    await songs.getByRole('button',{name:'Save theme: First ending',exact:true}).click();
    await jump.getByRole('button',{name:/Saved themes/}).click();
    await saved.getByText('First ending',{exact:true}).waitFor();
    if (screenshotDir) {
      await page.setViewportSize({width:390,height:900});
      await saved.getByText('First ending',{exact:true}).scrollIntoViewIfNeeded();
      await page.screenshot({path:join(screenshotDir,'anime-music-saved-narrow.png'),animations:'disabled'});
    }
    await page.setViewportSize({width:1440,height:900});
    await page.reload({waitUntil:'domcontentloaded'});
    await rail.getByRole('button', { name:'Anime Music', exact:true }).click();
    await openings.getByText('The start of something',{exact:true}).waitFor();
    await chart.getByRole('link',{name:'After the rain',exact:true}).waitFor();
    await jump.getByRole('button',{name:/Saved themes/}).click();
    await saved.getByText('First ending',{exact:true}).waitFor();
    const savedMore = saved.getByRole('button',{name:'More actions for First ending',exact:true});
    const actionMenu = page.getByRole('menu',{name:'Actions for First ending'});
    await savedMore.focus();
    await page.keyboard.press('Enter');
    await actionMenu.waitFor();
    await page.keyboard.press('Escape');
    await actionMenu.waitFor({state:'hidden'});
    assert.ok(await savedMore.evaluate(el=>el===document.activeElement),'menu returns keyboard focus to its opener');
    await savedMore.click();
    await actionMenu.getByRole('menuitem',{name:'Find in music source',exact:true}).click();
    await music.getByRole('heading',{name:'Search music',exact:true}).waitFor();
    assert.equal(await music.getByRole('textbox',{name:'Search music',exact:true}).inputValue(),'Theme artist First ending');
    assert.equal(await page.evaluate(()=>window.__readerFixture.nativeMessages.filter(m=>m.type==='music-audio-load').length),0);
    await music.getByRole('button',{name:'Previous music view',exact:true}).click();
    await saved.getByText('First ending',{exact:true}).waitFor();
    await catalogue.getByLabel('Anime title',{exact:true}).fill('Blocked test');
    await catalogue.getByRole('button',{name:'Search themes',exact:true}).click();
    await catalogue.getByText(/Theme catalogues are unavailable right now/).waitFor();
    await saved.getByText('First ending',{exact:true}).waitFor();
    assert.deepEqual(calls,['Twin Anime','Blocked test']);
    shouldFail = true;
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    await rail.getByRole('button', { name:'Anime Music', exact:true }).click();
    await chart.getByText('The iTunes chart is unavailable right now.',{exact:true}).waitFor();
    await catalogue.getByText(/Live theme catalogues are unavailable/).waitFor();
    await verifyBanners();
    await catalogue.getByRole('heading',{name:'Tank!',exact:true}).waitFor();
    await openings.getByText('Peace Sign',{exact:true}).waitFor();
    await endings.getByText('The Real Folk Blues',{exact:true}).waitFor();
    assert.deepEqual(await Promise.all([openings,endings].map(section=>section.locator('.oto-anime-cover-card').count())),[3,3]);
    await endings.getByRole('button',{name:'Show more',exact:true}).click();
    await endings.getByText('To All Tha Dreamers',{exact:true}).waitFor();
    await endings.getByRole('button',{name:'Show fewer',exact:true}).click();
    assert.match(await endings.getByRole('link',{name:'Theme credit',exact:true}).first().getAttribute('href'), /^https:\/\/www\.milanrecords\.com\//);
    await saved.getByText('First ending',{exact:true}).waitFor();
    await page.setViewportSize({width:390,height:900});
    assert.ok(await openings.locator('.oto-anime-sleeve img').first().getAttribute('src'),'starter picks retain real cover URLs when AnimeThemes is down');
    assert.equal(await catalogue.locator('.oto-anime-record').isVisible(),false,'the compact starter view prioritises the track list');
    assert.ok(await catalogue.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'provider failure fits the compact view');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-music-unavailable-390.png'),animations:'disabled'});
    await page.setViewportSize({width:1440,height:900});
    shouldFail = false;
    await chart.getByRole('button',{name:'Retry chart',exact:true}).click();
    await chart.getByRole('link',{name:'After the rain',exact:true}).waitFor();
    await catalogue.getByRole('button',{name:'Retry themes',exact:true}).click();
    await openings.getByText('The start of something',{exact:true}).waitFor();
    assert.deepEqual([browse,charts],[6,4],'only entering Anime Music, paging, and explicit retries request providers');
    await openings.getByText('The start of something',{exact:true}).click({button:'right'});
    const openingMenu = page.getByRole('menu',{name:'Actions for The start of something'});
    await openingMenu.getByRole('menuitem',{name:'Browse this anime’s themes',exact:true}).click();
    assert.equal(await catalogue.getByLabel('Anime title',{exact:true}).inputValue(),'New season anime');
    await page.waitForFunction(()=>document.activeElement?.id==='anime-theme-query');
    assert.equal(calls.at(-1),'New season anime');
    await results.getByRole('button',{name:/New season anime Fall 2026/}).waitFor();
    assert.equal(await results.getByRole('button',{name:/New season anime Fall 2026/}).getAttribute('aria-pressed'),'true');
    assert.equal(await songs.getByText('Another edition’s song',{exact:true}).count(),0,'browse retains the exact AnimeThemes series ID');
    slowCollidingSearch=true;useMalFallback=true;
    await openings.getByText('The start of something',{exact:true}).click({button:'right'});
    await openingMenu.getByRole('menuitem',{name:'Browse this anime’s themes',exact:true}).click();
    const collision=results.getByRole('button',{name:/Companion anime 6 Fall 2023/});
    await collision.waitFor();
    assert.equal(await collision.getAttribute('aria-pressed'),'false','fallback never reuses an AnimeThemes ID in MAL');
    assert.equal(await songs.count(),0,'a single cross-provider candidate requires explicit selection');
    await collision.click();
    await songs.getByText('MAL opening 6',{exact:true}).waitFor();
    slowCollidingSearch=false;useMalFallback=false;malCalls.length=0;
    await page.evaluate(()=>{window.open=(url,target,features)=>{window.__metadataLink={url,target,features};return null;};});
    await page.setViewportSize({width:390,height:900});
    await chart.getByRole('button',{name:'More actions for After the rain',exact:true}).click();
    const chartMenu=page.getByRole('menu',{name:'Actions for After the rain'});
    assert.equal(await chartMenu.getByRole('menuitem',{name:/this anime|look up anime/i}).count(),0,'the chart supplies no series identity');
    assert.ok(await chartMenu.evaluate(menu=>{const box=menu.getBoundingClientRect();return box.left>=0&&box.right<=innerWidth;}));
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-music-menu-390.png'),animations:'disabled'});
    await chartMenu.getByRole('menuitem',{name:'Look up recording on MusicBrainz',exact:true}).click();
    const brainz=await page.evaluate(()=>window.__metadataLink);
    assert.equal(new URL(brainz.url).origin,'https://musicbrainz.org');
    assert.equal(new URL(brainz.url).searchParams.get('query'),'recording:"After the rain" AND artist:"Chart artist"');
    assert.equal(brainz.features,'noopener,noreferrer');
    await page.setViewportSize({width:1440,height:900});
    await openings.getByRole('button',{name:'More actions for The start of something',exact:true}).click();
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-music-menu-1440.png'),animations:'disabled'});
    await openingMenu.getByRole('menuitem',{name:'Find this anime in Watch',exact:true}).click();
    const watch=page.locator('[data-page="direct-watch"]');
    const profile=watch.locator('[data-ui="watch-profile-picker"]').getByRole('button',{name:/^Default 0 addons/});
    const watchAnimeSearch=watch.getByRole('searchbox',{name:'Search across addons',exact:true});
    await profile.or(watchAnimeSearch).first().waitFor();
    if(await profile.isVisible())await profile.click();
    await watchAnimeSearch.waitFor();
    assert.equal(await watchAnimeSearch.inputValue(),'New season anime');
    assert.ok(await watch.getByRole('button',{name:'Anime Hub',exact:true}).evaluate(el=>el.getAttribute('aria-current')==='page'));
    shouldFail=true;useMalFallback=true;
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    await rail.getByRole('button',{name:'Anime Music',exact:true}).click();
    await catalogue.getByText('Popular series · Theme credits from MyAnimeList via Tenrai.',{exact:true}).waitFor();
    await openings.getByText('MAL opening 52991',{exact:true}).waitFor();
    await endings.getByText('MAL ending 52991',{exact:true}).waitFor();
    assert.deepEqual(malCalls,['/v1/top/anime','/v1/anime/52991/full'],'fallback fetches one list and one batch without keys');
    const openingArt=openings.locator('.oto-anime-sleeve img');
    const endingArt=endings.locator('.oto-anime-sleeve img');
    assert.deepEqual(await openingArt.evaluateAll(images=>images.map(img=>new URL(img.src).pathname.split('/').at(-1))),['52991l.jpg','5114l.jpg','16498l.jpg'],'the initial tiles use distinct exact-season covers, not the top series repeated');
    await openingArt.first().scrollIntoViewIfNeeded();
    await page.waitForFunction(()=>[...document.querySelectorAll('.oto-anime-category img')].slice(0,3).every(img=>img.complete&&img.naturalWidth>0));
    assert.match(await endingArt.first().getAttribute('src'),/52991l\.jpg$/);
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'anime-music-tenrai-artwork-1440.png'),animations:'disabled'});
    const officialBrowseCount=browse;
    await catalogue.getByRole('button',{name:'Next series',exact:true}).click();
    await openings.getByText('MAL opening 20583',{exact:true}).waitFor();
    assert.equal(browse,officialBrowseCount,'fallback pagination does not switch providers mid-list');
    await catalogue.getByRole('button',{name:'Previous series',exact:true}).click();
    await openings.getByText('MAL opening 52991',{exact:true}).waitFor();
    await openings.getByRole('button',{name:'Save theme: MAL opening 52991',exact:true}).click();
    await saved.getByText('MAL opening 52991',{exact:true}).waitFor();
    await page.reload({waitUntil:'domcontentloaded'});
    await rail.getByRole('button',{name:'Anime Music',exact:true}).click();
    await saved.getByText('MAL opening 52991',{exact:true}).waitFor();
    await saved.getByRole('link',{name:'Theme credit',exact:true}).filter({hasText:'Theme credit'}).last().waitFor();
    assert.ok(await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-anime-themes-v1')).themes.some(row=>row.animeId===52991&&row.provider==='mal')));
    await catalogue.getByText('Popular series · Theme credits from MyAnimeList via Tenrai.',{exact:true}).waitFor();
    const currentURL=page.url(),callsBeforeSeason=malCalls.length, tabs=page.context().pages().length;
    await catalogue.getByRole('button',{name:'Browse newer series',exact:true}).click();
    await catalogue.getByText('Current season · Theme credits from MyAnimeList via Tenrai.',{exact:true}).waitFor();
    await openings.getByText('MAL opening 61001',{exact:true}).waitFor();
    await page.waitForFunction(()=>document.activeElement?.id==='oto-anime-openings');
    assert.equal(page.url(),currentURL,'newer series is browsed inside the app');
    assert.equal(page.context().pages().length,tabs);
    assert.deepEqual(malCalls.slice(callsBeforeSeason),['/v1/seasons/now','/v1/anime/61001/full']);
    await catalogue.getByRole('button',{name:'Next series',exact:true}).click();
    await openings.getByText('MAL opening 61002',{exact:true}).waitFor();
    assert.deepEqual(malCalls.slice(callsBeforeSeason),['/v1/seasons/now','/v1/anime/61001/full','/v1/seasons/now','/v1/anime/61002/full']);
    await saved.getByText('MAL opening 52991',{exact:true}).waitFor();
    console.log('PASS: bundled Anime Music banners, matching Opening and Ending cards at five widths, exact API covers, keyless fallback and persistent theme saves.');

  } catch (error) {
    if (screenshotDir) await page.screenshot({path:join(screenshotDir,'anime-music-failure.png')}).catch(()=>undefined);
    throw error;
  } finally { releaseFirstBrowse?.(); await page.close(); }
}
