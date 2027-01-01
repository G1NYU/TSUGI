import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chooseAnimeSection } from './anime-navigation-browser.mjs';

export async function verifyWebSourcesBrowser({browser,origin,installDesktopFixture,screenshotDir}){
  const site=await browser.newPage({viewport:{width:1000,height:800}});
  const host='https://library.example.test',extractor=await readFile(new URL('../../desktop/app/src/shell/tao_shell/web_source_extract.js',import.meta.url),'utf8');
  const cover=await readFile(new URL('../public/design/anime/art-neon.webp',import.meta.url));
  let chapter=2;
  const html=()=>`<!doctype html><html><body><nav><a href="/home">Home</a></nav><main><article><a href="/title/one"><img src="/cover.png" width="100" height="140" alt="Original series"><strong>Original series</strong></a><p>Chapter ${chapter} / 12</p></article><article><a href="/title/two"><img src="/cover.png" width="100" height="140" alt="Other series"><strong>Other series</strong></a><p>Chapter 1</p></article><article><a href="https://other.example.test/title"><img src="/cover.png" width="100" height="140" alt="Wrong site">Wrong site</a></article></main></body></html>`;
  await site.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==host)return route.abort();
    if(url.pathname==='/cover.png')return route.fulfill({contentType:'image/webp',body:cover});
    return route.fulfill({contentType:'text/html',body:url.pathname==='/login'?'<input type="password"><p>Sign in</p>':html()});
  });
  const extract=async()=>{
    await site.goto(host+'/library');await site.locator('img').first().evaluate(img=>img.decode());
    const raw=await site.evaluate(extractor);
    assert.equal(raw.login,false);assert.equal(raw.items.length,2);
    assert.deepEqual(raw.items.map(item=>item.title),['Original series','Other series']);
    assert.equal(raw.items[0].lines[0],`Chapter ${chapter} / 12`);
    return {url:raw.url,truncated:raw.truncated,items:raw.items.map(({title,url,cover,lines})=>({title,url,cover,progress:lines[0]??null}))};
  };
  const initial=await extract();chapter=3;const updated=await extract();
  await site.route(host+'/catalogue',route=>route.fulfill({contentType:'text/html',body:`<main>
    <article><a href="/manga/example-first"><img src="https://images.library.example.test/cover.png" width="100" height="140" alt="Example first cover">Example first</a>
      <a href="/chapter/synthetic-1" title="Ch.16 was uploaded 18h ago and became readable here just now">Ch.16</a><p>Chapter 16</p>
    </article>
    <div><a href="/manga/example-second"><img src="https://images.library.example.test/cover.png" width="100" height="140" alt="Example second cover"></a><div><h3><a href="/manga/example-second">Example second</a></h3><a href="/manga/example-second/chapter/2">Chapter 2 New</a></div></div>
    <article><a href="/manga/third"><img src="https://unrelated.example.test/cover.png" width="100" height="140" alt="Unrelated image">Third title</a><p>Chapter 3</p></article>
    <article><a href="/manga/playlist/synthetic-id"><img src="https://images.library.example.test/cover.png" width="100" height="140" alt="Public playlist">Click here to find it</a></article>
    <article><a href="/manga/playlist/other"><img src="https://images.library.example.test/cover.png" width="100" height="140" alt="Collection">Cozy reading collection</a></article>
    <article><a href="/manga/fake"><img src="https://library.example.test.attacker.test/cover.png" width="100" height="140" alt="Fake">Fake host image</a></article>
  </main>`}));
  await site.route('https://images.library.example.test/cover.png',route=>route.fulfill({contentType:'image/webp',body:cover}));
  await site.goto(host+'/catalogue');await site.locator('img').first().evaluate(img=>img.decode());
  const catalogue=await site.evaluate(extractor);
  assert.deepEqual(catalogue.items.map(({title,url,cover})=>({title,url,cover})),[
    {title:'Example first',url:host+'/manga/example-first',cover:'https://images.library.example.test/cover.png'},
    {title:'Example second',url:host+'/manga/example-second',cover:'https://images.library.example.test/cover.png'},
    {title:'Third title',url:host+'/manga/third',cover:''},
  ],'strict title anchors, chapter update rejection and child-host cover only');
  await site.route('https://www.mangago.me/catalogue',route=>route.fulfill({contentType:'text/html',body:`<main><article><a href="/read-manga/original/"><img src="https://i2.mangapicgallery.com/cover.jpg" width="100" height="140" alt="Original series">Original series</a><a href="/read-manga/original/uu/br_chapter-42/pg-1/" title="season.3 Ch.134"><img src="https://i2.mangapicgallery.com/cover.jpg" width="100" height="140">season.3 Ch.134</a></article><article><a href="/read-manga/other/"><img src="https://i2.mangapicgallery.com.attacker.test/cover.jpg" width="100" height="140" alt="Other">Other</a></article></main>`}));
  await site.route('https://i2.mangapicgallery.com/cover.jpg',route=>route.fulfill({contentType:'image/webp',body:cover}));
  await site.goto('https://www.mangago.me/catalogue');await site.locator('img').first().evaluate(img=>img.decode());
  const mangago=await site.evaluate(extractor);assert.deepEqual(mangago.items.map(item=>[item.title,item.cover]),[['Original series','https://i2.mangapicgallery.com/cover.jpg']]);
  await site.route(host+'/blocked',route=>route.fulfill({contentType:'text/html',body:'<title>Attention Required! | Cloudflare</title><p>Access check</p>'}));
  await site.goto(host+'/blocked');const blocked=await site.evaluate(extractor);
  assert.equal(blocked.blocked,true);assert.equal(blocked.items.length,0);
  await site.goto(host+'/login');assert.equal((await site.evaluate(extractor)).login,true);
  await site.goto(host+'/library');
  await site.setContent('<main><a href="/chapter/1">Ch. 1</a><a href="https://other.example.test/2">Chapter 2</a><img width="720" height="1200" src="/cover.png"></main>');
  const pageExtractor=await readFile(new URL('../../desktop/app/src/shell/tao_shell/web_source_page_extract.js',import.meta.url),'utf8');
  const scan=mode=>site.evaluate('((tsugiMode)=>'+extractor+')(\"'+mode+'\")');
  assert.deepEqual((await scan('chapters')).items.map(x=>x.url),[host+'/chapter/1']);
  assert.ok(!(await scan('chapters')).items.some(x=>x.url.endsWith('/cover.png')),'chapter extractor exports no page image URLs');
  // Same-origin, explicitly labelled chapter links in common accessible/card
  // layouts. Dates/actions must not mask their label or admit foreign/page media.
  await site.setContent(`<main><a href="/chapter/1">Ch. 1</a><a href="/chapter/2">Season.3 Ch.134</a>
    <a href="/chapter/3" aria-label="Chapter 3"><span aria-hidden="true">Read</span></a>
    <a href="/chapter/4"><span style="display:block">2026-12-30</span><strong>Chapter 4: Original label</strong></a>
    <a href="/chapter/5" title="Chapter 5">Read now</a><a href="/chapter/1">Chapter 1 duplicate</a>
    <a href="/chapter/hidden" hidden>Chapter 7</a><nav><a href="/chapter/nav">Chapter 8</a></nav>
    <a rel="next" href="/chapter/paginate">Chapter 9</a><a href="/images/page.png">Chapter 10</a>
    <a href="https://other.example.test/1">Chapter 11</a><a href="/library">12</a></main>`);
  const chapterCapture=await scan('chapters');
  assert.deepEqual(chapterCapture.items.map(x=>[x.title,x.url]),[
    ['Ch. 1',host+'/chapter/1'],['Season.3 Ch.134',host+'/chapter/2'],['Chapter 3',host+'/chapter/3'],
    ['Chapter 4: Original label',host+'/chapter/4'],['Chapter 5',host+'/chapter/5'],
  ]);
  assert.ok(chapterCapture.items.every(x=>!('cover' in x)&&!('lines' in x)),'chapter metadata contains no page media');
  await site.setContent('<main><form id="challenge-form"></form><a href="/chapter/1">Chapter 1</a></main>');
  const blockedChapters=await scan('chapters');assert.equal(blockedChapters.blocked,true);assert.equal(blockedChapters.items.length,0);
  await site.setContent('<main><a href="/chapter/1">Chapter 1</a></main>');
  await site.evaluate(()=>Object.defineProperty(document,'readyState',{configurable:true,get:()=> 'loading'}));
  const loadingChapters=await scan('chapters');assert.equal(loadingChapters.loading,true);assert.equal(loadingChapters.items.length,0);
  const loadingPages=await site.evaluate(pageExtractor);assert.equal(loadingPages.loading,true);assert.equal(loadingPages.truncated,true);assert.equal(loadingPages.urls.length,0);
  await site.evaluate(()=>delete document.readyState);
  await site.setContent('<main><img src="/cover.png" width="720" height="1200"><img src="/cover.png" width="720" height="1200"><img src="/cover.png" hidden></main>');
  await site.locator('img').first().evaluate(img=>img.decode());
  await site.locator('img').nth(1).evaluate(img=>img.decode());
  const capturedDom=await site.evaluate(pageExtractor);
  assert.deepEqual(capturedDom.urls,[host+'/cover.png',host+'/cover.png'],'native capture preserves duplicate DOM occurrence order');
  assert.equal(capturedDom.truncated,false);
  await site.close();
  const coverNames=['art-neon.webp','art-torii.webp','art-train.webp','hero-kagezora.webp'];
  const covers=await Promise.all(coverNames.map(name=>readFile(new URL('../public/design/anime/'+name,import.meta.url))));
  const titles=['The Sword of the Northern Citadel','All the Quiet Worlds We Left Behind','A Flame Beyond the Horizon','The Travelling Botanist','A Very Long Collection of Stories from a Forgotten Kingdom and the City Beyond the Mountains','星の向こうの物語：失われた季節の記憶','School adventures / Fantasy / Mystery','Distant Shore','Return to the Shadow of the Moonlit Library','An Unbroken Thread'];
  const bigCapture={url:host+'/library',truncated:true,items:Array.from({length:80},(_,i)=>({
    title:titles[i%titles.length]+' '+(i+1),url:host+'/title/mixed-'+(i+1),
    cover:i%11===5?'':host+'/review-cover-'+(i%covers.length)+'.webp',
    progress:i%4===0?null:i%4===1?'Chapter '+(i+17):i%4===2?'Episode '+(i+1):'Chapter '+(i+20)+' · Updated recently',
  }))};
  const page=await browser.newPage({viewport:{width:1861,height:1096},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(18000);
  try{
    await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${function(initial){
      localStorage.setItem('tsugi-startup-area-v1','"read"');localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('tsugi.landscape.local-only','true');window.__readerFixture.installed=true;
      const base=location.origin+'/fixture-api';
      localStorage.setItem('aiostreams-web-servers',JSON.stringify([{base,name:'Fixture',logo:null,lastUsed:Date.now()}]));
      localStorage.setItem('aiostreams-web-server',JSON.stringify(base));
      localStorage.setItem('jellyfin_credentials',JSON.stringify({Servers:[{Id:'fixture',ManualAddress:base,AccessToken:'fixture-token',UserId:'fixture-user',DateLastAccessed:Date.now(),LastConnectionMode:2}]}));
      localStorage.setItem('aiostreams-web-picked-user:'+base,JSON.stringify('fixture-user'));
      const bridge=window.aiostreamsApp,listeners=new Set();window.__webSourceFixture={calls:[],response:initial,fail:false,session:"f".repeat(32),digest:"a".repeat(64)};
      window.aiostreamsApp={...bridge,webReaderPages:true,subscribe(listener){listeners.add(listener);const stop=bridge.subscribe(listener);return()=>{listeners.delete(listener);stop();};},
        send(message){
          if(message.type!=='web-source-request')return bridge.send(message);
          const f=window.__webSourceFixture,a=message.action;f.calls.push(a);
          const error=a.kind==='capture'&&f.fail?'Open the signed-in library page and try again.':a.kind==='navigate'&&f.failNavigate?'The selected page is still opening or the website changed pages. Wait for it or reopen the selected title.':null;
          const data=a.mode==='chapters'?{url:f.overridePage??f.calls.filter(c=>c.kind==='open').at(-1).url,truncated:true,
            items:[{title:'Chapter 1',url:'https://library.example.test/chapter/1'},{title:'Chapter 2',url:'https://library.example.test/chapter/2'},{title:'Foreign chapter',url:'https://foreign.example.test/chapter/2'}]}:a.kind==='capture'?f.response:a.kind==='capture-pages'?{session:f.session,manifestDigest:f.digest,count:3,capturedOnly:true}:a.kind==='read-page'?{session:a.session,index:a.index,path:'/__tsugi_read/page/web-'+a.session+'-'+(a.index+1)}:a.kind==='open'?{opened:true}:{ok:true};
          queueMicrotask(()=>listeners.forEach(listener=>listener({type:'web-source-result',request:message.request,data:error?null:data,error})));
        }};
    }.toString()})(${JSON.stringify(initial)});`});
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin===host&&url.pathname==='/cover.png')return route.fulfill({contentType:'image/webp',body:cover});
      const reviewCover=url.origin===host&&url.pathname.match(/^\/review-cover-([0-3])\.webp$/);
      if(reviewCover)return route.fulfill({contentType:'image/webp',body:covers[Number(reviewCover[1])]});
      if(url.origin===origin&&/^\/__tsugi_read\/page\/web-[a-f0-9]{32}-[1-3]$/.test(url.pathname))return route.fulfill({contentType:'image/webp',body:cover});
      if(url.origin===origin&&url.pathname.startsWith('/fixture-api')){
        if(url.pathname.endsWith('/Users/Me'))return route.fulfill({json:{Id:'fixture-user',Name:'Fixture',Policy:{IsAdministrator:true},Configuration:{}}});
        if(url.pathname.endsWith('/System/Info/Public'))return route.fulfill({json:{Id:'fixture',ServerName:'Fixture',aiostreams:{features:{}}}});
        return route.fulfill({json:{Items:[],TotalRecordCount:0}});
      }
      if(url.origin===origin)return route.continue();
      return route.abort();
    });
    await page.goto(origin);
    const read=page.locator('[data-page="read"]');
    await read.getByRole('button',{name:'Browse',exact:true}).click();
    await read.getByRole('navigation',{name:'Browse sections',exact:true}).getByRole('button',{name:'Web sources',exact:true}).click();
    const shelf=page.locator('[data-ui="web-sources"]');
    await shelf.getByRole('button',{name:'Add website',exact:true}).click();
    await shelf.getByLabel('Website name').fill('Example library');
    await shelf.getByLabel('Website address').fill(host);
    await shelf.locator('form').getByRole('button',{name:'Add website',exact:true}).click();
    const sources=Array.from({length:75},(_,n)=>({name:'Directory '+n,language:'en',homeUrl:'https://site'+n+'.example.test'}));
    sources.push({name:'Example library',language:'en',homeUrl:host});
    const chooser=page.waitForEvent('filechooser');
    await shelf.getByRole('button',{name:'Import JSON'}).click();
    await (await chooser).setFiles({name:'index.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify({extensionList:{extensions:[{sources}]}}))});
    const directory=shelf.locator('.tsugi-web-directory');
    await directory.getByRole('button',{name:/Example library/}).waitFor();
    assert.equal(await page.evaluate(()=>window.__webSourceFixture.calls.filter(c=>c.kind==='open').length),0);
    for(const width of [2560,440]){
      await page.setViewportSize({width,height:width===440?850:1406});
      assert.ok(await directory.locator('.tsugi-web-directory-list').evaluate(el=>el.scrollHeight>el.clientHeight&&el.scrollWidth<=el.clientWidth+1));
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,`web-directory-${width}.png`),animations:'disabled'});
    }
    await page.setViewportSize({width:1861,height:1096});
    await directory.getByRole('searchbox').fill('library.example');
    assert.equal(await directory.getByRole('button').count(),1);
    await directory.getByRole('button',{name:/Example library/}).click();
    const viewer=page.getByRole('dialog',{name:'Website viewer',exact:true});
    await viewer.getByRole('button',{name:'Capture current page',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__webSourceFixture.calls.find(c=>c.kind==='open').url),host+'/');
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-web-sources-v1:read')).length),1);
    await viewer.getByRole('button',{name:'Capture current page',exact:true}).click();
    await viewer.waitFor({state:'hidden'});
    const review=shelf.locator('[data-ui="web-source-review"]');
    await review.getByRole('heading',{name:'Review captured titles',exact:true}).waitFor();
    const baseline=process.env.TSUGI_WEB_REVIEW_BASELINE==='1';
    const captureLarge=async(targetShelf)=>{
      await page.evaluate(value=>{window.__webSourceFixture.response=value;window.__webSourceFixture.fail=false;},bigCapture);
      await targetShelf.getByRole('button',{name:'Open website',exact:true}).click();
      await viewer.getByRole('button',{name:'Capture current page',exact:true}).click();
      await viewer.waitFor({state:'hidden'});
      const panel=targetShelf.locator('[data-ui="web-source-review"]');
      await panel.getByRole('heading',{name:'Review captured titles',exact:true}).waitFor();
      assert.equal(await panel.getByRole('checkbox').count(),80);
      return panel;
    };
    const inspectLarge=async(panel,width,height,label)=>{
      await page.setViewportSize({width,height});
      await panel.locator('.tsugi-web-source-review-list').evaluate(node=>node.scrollTop=0);
      await panel.locator('img').first().evaluate(img=>img.decode());
      await page.evaluate(()=>document.fonts.ready);
      await panel.scrollIntoViewIfNeeded();
      const geometry=await panel.evaluate(node=>{
        const list=node.querySelector('.tsugi-web-source-review-list');
        const items=[...list.querySelectorAll('label')];
        const positions=items.map(label=>{
          const rect=label.getBoundingClientRect(),input=label.querySelector('input').getBoundingClientRect();
          const art=label.querySelector('.tsugi-web-source-review-art').getBoundingClientRect();
          const copy=label.lastElementChild.getBoundingClientRect();
          return {x:rect.x,y:rect.y,w:rect.width,h:rect.height,bottom:rect.bottom,inputRight:input.right,artLeft:art.left,artRight:art.right,copyLeft:copy.left,copyTop:copy.top,copyBottom:copy.bottom,copyRight:copy.right,right:rect.right};
        });
        return {panelWidth:node.clientWidth,panelScrollWidth:node.scrollWidth,columns:new Set(positions.filter(p=>Math.abs(p.y-positions[0].y)<1).map(p=>p.x)).size,rows:positions.length,scrollHeight:list.scrollHeight,clientHeight:list.clientHeight,scrollWidth:list.scrollWidth,clientWidth:list.clientWidth,minHeight:Math.min(...positions.map(p=>p.h)),overlap:positions.filter(p=>p.copyTop<p.y-1||p.copyBottom>p.bottom+1||p.copyRight>p.right+1||p.inputRight>p.artLeft+1||p.artRight>p.copyLeft+1).length};
      });
      console.log('WEB_REVIEW_GEOMETRY '+label+' '+JSON.stringify(geometry));
      if(!baseline){
        assert.equal(geometry.overlap,0,'title and chapter labels stay inside row and their own columns');
        assert.ok(geometry.minHeight>=64&&geometry.scrollHeight>geometry.clientHeight,'bounded scroll with comfortable rows');
        assert.ok(geometry.scrollWidth<=geometry.clientWidth+1&&geometry.panelScrollWidth<=geometry.panelWidth+1,'no horizontal overflow');
        assert.ok(width===440?geometry.columns===1:geometry.columns>=4&&geometry.columns<=7,'intentional responsive density');
      }
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,`web-source-review-${label}-${width}.png`)});
    };
    // Capture review retains exact selected URL identities. Use 80 original fixture cards,
    // mixed-length names, labels and missing images without contacting any provider.
    await review.getByRole('button',{name:'Cancel',exact:true}).click();
    let large=await captureLarge(shelf);
    await inspectLarge(large,2048,1124,baseline?'before':'after');
    await inspectLarge(large,440,850,baseline?'before':'after');
    if(!baseline){
      const first=large.getByRole('checkbox').first(),last=large.getByRole('checkbox').last();
      await first.focus();
      await page.keyboard.press('Space');
      assert.equal(await first.isChecked(),false);
      await last.focus();
      await page.keyboard.press('Space');
      assert.equal(await last.isChecked(),false);
      assert.ok(await last.evaluate(el=>{const list=el.closest('.tsugi-web-source-review-list');return list.scrollTop>0;}),'keyboard focus scrolls to last captured row');
      await large.getByRole('button',{name:'Clear selection',exact:true}).click();
      assert.equal(await large.getByRole('checkbox',{checked:true}).count(),0);
      assert.ok(await large.getByRole('button',{name:'Save selected titles',exact:true}).isDisabled());
      await large.getByRole('button',{name:'Select all',exact:true}).click();
      assert.equal(await large.getByRole('checkbox',{checked:true}).count(),80);
      await first.uncheck();
      assert.equal(await large.getByRole('checkbox',{checked:true}).count(),79);
    }
    await large.getByRole('button',{name:'Cancel',exact:true}).click();
    assert.equal(await shelf.locator('.tsugi-web-source-card').count(),0,'cancel does not store captured titles');
    await page.setViewportSize({width:1861,height:1096});
    await page.evaluate(value=>window.__webSourceFixture.response=value,initial);
    await shelf.getByRole('button',{name:'Open website',exact:true}).click();
    await viewer.getByRole('button',{name:'Capture current page',exact:true}).click();
    await review.getByRole('checkbox',{name:/Other series/}).uncheck();
    await review.getByRole('button',{name:'Save selected titles',exact:true}).click();
    const cards=shelf.locator('.tsugi-web-source-card');
    assert.equal(await cards.count(),1);
    assert.match(await cards.first().innerText(),/Chapter 2 \/ 12/);
    await page.evaluate(value=>window.__webSourceFixture.response=value,updated);
    await shelf.getByRole('button',{name:'Open library page',exact:true}).click();
    await viewer.getByRole('button',{name:'Capture current page',exact:true}).click();
    await review.getByRole('checkbox',{name:/Other series/}).uncheck();
    await review.getByRole('button',{name:'Save selected titles',exact:true}).click();
    assert.match(await cards.first().innerText(),/Chapter 3 \/ 12/);
    await shelf.getByRole('button',{name:'Updates',exact:true}).click();
    assert.equal(await cards.count(),1);
    await cards.first().click();
    await viewer.getByRole('button',{name:'Back to shelf',exact:true}).waitFor();
    await page.waitForFunction(()=>window.__webSourceFixture.calls.some(c=>c.kind==='open'&&c.url.endsWith('/title/one')));
    assert.equal(await viewer.getByRole('button',{name:'Capture current page',exact:true}).count(),0);
    const opened=await page.evaluate(()=>window.__webSourceFixture.calls.filter(c=>c.kind==='open').at(-1));
    assert.ok(opened.bounds.y>0&&opened.bounds.width>0&&opened.bounds.y+opened.bounds.height<=1.00001,'website uses an in-app child region under trusted toolbar');
    assert.equal(page.context().pages().length,1,'no extra browser window for saved titles');
    await viewer.getByRole('button',{name:'Back to shelf',exact:true}).click();
    await shelf.getByRole('button',{name:'History',exact:true}).click();
    assert.equal(await cards.count(),1);
    await shelf.getByLabel('Search saved website titles').fill('not found');
    assert.equal(await cards.count(),0);await shelf.getByLabel('Search saved website titles').fill('');
    await page.evaluate(()=>window.__webSourceFixture.fail=true);
    await shelf.getByRole('button',{name:'Open library page',exact:true}).click();
    await viewer.getByRole('button',{name:'Capture current page',exact:true}).click();
    await viewer.getByRole('alert').getByText('Open the signed-in library page and try again.').waitFor();
    await viewer.getByRole('button',{name:'Back to shelf',exact:true}).click();
    await shelf.getByRole('button',{name:'Library',exact:true}).click();
    assert.equal(await cards.count(),1,'failed capture never removes saved titles');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'web-sources-library-1861.png')});
    await page.setViewportSize({width:440,height:850});
    assert.ok(await shelf.evaluate(node=>node.scrollWidth<=node.clientWidth+1),'the compact website shelf fits');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'web-sources-library-440.png')});
    await page.setViewportSize({width:1861,height:1096});
    await page.evaluate(()=>window.__webSourceFixture.fail=false);
    await cards.first().click();
    const chapters=page.locator('.tsugi-web-chapters');
    const captureChapters=viewer.getByRole('button',{name:'Capture chapters',exact:true});
    await captureChapters.waitFor();
    assert.equal(await page.evaluate(()=>window.__webSourceFixture.calls.filter(c=>c.mode==='chapters').length),0,'no automatic chapter capture');
    await page.evaluate(()=>window.__webSourceFixture.overridePage='https://library.example.test/title/changed');
    await captureChapters.click();
    await viewer.getByRole('alert').getByText('The website changed pages.',{exact:false}).waitFor();
    assert.equal(await chapters.count(),0,'stale title capture cannot replace the shelf');
    await page.evaluate(()=>{delete window.__webSourceFixture.overridePage;});
    await captureChapters.click();
    const openChapter=chapters.getByRole('button',{name:/Chapter 1.*Open in viewer/});
    await openChapter.waitFor();
    assert.equal(await chapters.getByRole('button',{name:/Foreign chapter/}).count(),0);
    await chapters.getByText('Only part of this chapter list was captured.',{exact:true}).waitFor();
    await openChapter.click();
    await viewer.getByRole('button',{name:'Back to chapters',exact:true}).waitFor();
    const captured=await page.evaluate(()=>window.__webSourceFixture.calls.filter(c=>c.mode==='chapters').at(-1));
    assert.equal(captured.expected_page,await page.evaluate(()=>window.__webSourceFixture.calls.filter(c=>c.kind==='open').at(-2).url));
    assert.equal(await page.evaluate(()=>window.__webSourceFixture.calls.filter(c=>c.kind==='open').at(-1).url),host+'/chapter/1');
    assert.equal(await page.locator('.tsugi-chapter-reader').count(),0,'web pages remain in the isolated viewer');
    const chapterChoice=viewer.getByRole('combobox',{name:'Choose a captured chapter'});
    await chapterChoice.waitFor();
    const lifecycleCount=await page.evaluate(()=>window.__webSourceFixture.calls.filter(c=>['open','close'].includes(c.kind)).length);
    const seriesPage=await page.evaluate(()=>window.__webSourceFixture.calls.filter(c=>c.mode==='chapters').at(-1).expected_page);
    assert.equal(await chapterChoice.locator('option').count(),3,'only captured same-site chapters plus their exact series title');
    await chapterChoice.selectOption(host+'/chapter/2');
    await page.waitForFunction(()=>window.__webSourceFixture.calls.filter(c=>c.kind==='navigate').length===1);
    assert.equal(await chapterChoice.inputValue(),host+'/chapter/2');
    await chapterChoice.selectOption(seriesPage);
    await viewer.getByRole('button',{name:'Capture chapters',exact:true}).waitFor();
    await chapterChoice.selectOption(host+'/chapter/1');
    await viewer.getByRole('button',{name:'Read captured pages',exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.__webSourceFixture.calls.filter(c=>c.kind==='navigate').map(c=>[c.expected_page,c.url])),[
      [host+'/chapter/1',host+'/chapter/2'],[host+'/chapter/2',seriesPage],[seriesPage,host+'/chapter/1']]);
    assert.equal(await page.evaluate(()=>window.__webSourceFixture.calls.filter(c=>['open','close'].includes(c.kind)).length),lifecycleCount,'same visible browser instance retained for chapters and series');
    await page.evaluate(()=>window.__webSourceFixture.failNavigate=true);
    await chapterChoice.selectOption(host+'/chapter/2');
    await viewer.getByRole('alert').getByText('The selected page is still opening',{exact:false}).waitFor();
    assert.equal(await chapterChoice.inputValue(),host+'/chapter/1','refused navigation leaves selected exact chapter unchanged');
    await page.evaluate(()=>window.__webSourceFixture.failNavigate=false);

    assert.equal(await page.evaluate(()=>window.__webSourceFixture.calls.filter(c=>c.mode==='pages').length),0);
    assert.ok(await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-web-sources-v1:read')).every(site=>site.cards.every(c=>!c.resume))),'opening partial capture never marks native progress');
    await page.evaluate(()=>localStorage.setItem('tsugi-reader-preferences',JSON.stringify({mode:'single'})));
    assert.equal(await page.evaluate(()=>window.__webSourceFixture.calls.filter(c=>c.kind==='capture-pages').length),0,'only explicit native page capture');
    await viewer.getByRole('button',{name:'Read captured pages',exact:true}).click();
    const capturedReader=page.locator('.tsugi-chapter-reader');
    await capturedReader.getByText('Captured pages only',{exact:false}).waitFor();
    await capturedReader.locator('[data-reader-page="0"] img').evaluate(img=>img.decode());
    await page.waitForTimeout(500);
    assert.deepEqual(await page.evaluate(()=>window.__webSourceFixture.calls.filter(c=>c.kind==='read-page').map(c=>c.index)),[0],'single mode performs no offscreen prefetch');
    await capturedReader.getByRole('button',{name:'Next page',exact:true}).click();
    await capturedReader.locator('[data-reader-page="1"] img').evaluate(img=>img.decode());
    await capturedReader.getByRole('button',{name:'Next page',exact:true}).click();
    await capturedReader.locator('[data-reader-page="2"] img').evaluate(img=>img.decode());
    assert.equal(await capturedReader.getByRole('button',{name:'Finish chapter',exact:true}).count(),0,'partial captured chapters cannot finish');
    await capturedReader.getByRole('button',{name:'Chapters',exact:true}).click();
    await capturedReader.waitFor({state:'hidden'});
    const savedPartial=await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-web-sources-v1:read'))[0].cards[0]);
    assert.deepEqual(savedPartial.capturedResume,{chapter:host+'/chapter/1',index:2,digest:'a'.repeat(64)});
    assert.equal(savedPartial.resume,undefined);
    await openChapter.click();
    await viewer.getByRole('button',{name:'Read captured pages',exact:true}).click();
    await capturedReader.locator('[data-reader-page="2"] img').evaluate(img=>img.decode());
    await capturedReader.getByRole('button',{name:'Open website viewer',exact:true}).click();
    await viewer.waitFor();
    await page.evaluate(()=>window.__webSourceFixture.digest='b'.repeat(64));
    await viewer.getByRole('button',{name:'Read captured pages',exact:true}).click();
    await capturedReader.locator('[data-reader-page="0"] img').evaluate(img=>img.decode());
    await capturedReader.getByRole('button',{name:'Chapters',exact:true}).click();
    await capturedReader.waitFor({state:'hidden'});
    await chapters.getByRole('button',{name:'Back to shelf'}).click();
    await page.locator('[data-ui="tsugi-desktop-rail"]').getByRole('button',{name:'AIOStreams',exact:true}).click();
    await page.locator('[data-ui="tsugi-desktop-rail"]:visible').getByRole('button',{name:'Anime',exact:true}).click();
    const nav=page.locator('[data-kai-pane="anime"] .tsugi-anime-nav');
    await chooseAnimeSection(nav,'Web sources');
    await page.locator('[data-kai-pane="anime"] [data-ui="web-sources"]').getByText('Your web shelf is empty',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-web-sources-v1:read')).length),1,'Anime does not overwrite Reader website data');
    const animeShelf=page.locator('[data-kai-pane="anime"] [data-ui="web-sources"]');
    await animeShelf.getByRole('button',{name:'Add website',exact:true}).click();
    await animeShelf.getByLabel('Website name').fill('Example anime library');
    await animeShelf.getByLabel('Website address').fill(host);
    await animeShelf.locator('form').getByRole('button',{name:'Add website',exact:true}).click();
    const animeReview=await captureLarge(animeShelf);
    await inspectLarge(animeReview,2048,1124,baseline?'anime-before':'anime-after');
    if(!baseline){
      await animeReview.getByRole('button',{name:'Clear selection',exact:true}).click();
      await animeReview.getByRole('checkbox').nth(1).check();
      await animeReview.getByRole('checkbox').nth(79).check();
      await animeReview.getByRole('button',{name:'Save selected titles',exact:true}).click();
      assert.equal(await animeShelf.locator('.tsugi-web-source-card').count(),2);
      const identities=await page.evaluate(()=>{const scope=window.__webSourceFixture.calls.filter(c=>c.kind==='capture').at(-1).scope;if(!/^anime-\d+$/.test(scope))throw Error('Wrong Anime shelf scope');return JSON.parse(localStorage.getItem('tsugi-web-sources-v1:'+scope))[0].cards.map(item=>item.url).sort();});
      assert.deepEqual(identities,[bigCapture.items[1].url,bigCapture.items[79].url].sort(),'only explicitly selected URLs saved');
      assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-web-sources-v1:read'))[0].cards.length),1,'Anime save preserves Reader shelf');
    }else await animeReview.getByRole('button',{name:'Cancel',exact:true}).click();
    console.log('PASS: explicit web chapter capture and isolated viewer, opaque authored page slots and exact partial resume, no false completion, real DOM extractor, in-app website viewer, review, exact URL merge, update/history/search, failure retention, compact layout and separate Anime shelf.');
  }finally{await page.close();}
}
