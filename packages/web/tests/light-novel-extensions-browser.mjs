import { assertStableReaderNavigation } from './reader-resume-browser.mjs';
import { assertFlatDetailBack } from './flat-hero-icon-check.mjs';
import { novelCardMenu } from './light-novel-browser.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { epubFixture } from './ebook-fixtures.mjs';
import { verifyNovelReadingWorkspaceBrowser } from './novel-reading-workspace-browser.mjs';

export async function verifyLightNovelExtensionsBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  const jacket=await readFile(process.env.TSUGI_AUTHORED_PORTRAIT);
  const page=await browser.newPage({viewport:{width:1440,height:900},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(30_000);
  const base='https://raw.githubusercontent.com/LNReader/lnreader-plugins';
  const revision='8b9f745b35eaac6c5592c87a0097bd197a3a7544';
  const secondBase='https://raw.githubusercontent.com/OtherReader/fiction-sources';
  const secondRevision='a'.repeat(40);
  const companionRevision='b'.repeat(40);
  const tagRepo=secondBase+'/refs/tags/v3/.dist/plugins.min.json';
  const novelSourcery='https://raw.githubusercontent.com/NovelSourcery/extensions/repo/index.pb';
  const packagePath='/.js/src/plugins/english/publicfixture.js';
  const alternatePackage='/.js/src/plugins/english/alternatefixture.js';
  const manifest=[{id:'publicfixture',name:'TSUGI Sample Library',lang:'English',site:'https://fiction.example.org/',version:'1.0.0',url:base+'/plugins/v3.0.0'+packagePath}];
  const program=`
    const { fetchText, fetchApi } = require('@libs/fetch');
    const dayjs = require('dayjs');
    const { load } = require('cheerio');
    module.exports.default = {
      id:'publicfixture',site:'https://fiction.example.org/',version:'1.0.0',
      filters:{sort:{value:'popular'}},
      popularNovels: async(page,options)=>{
        if(options.showLatestNovels!==false || options.filters.sort.value!=='popular')throw Error('missing defaults');
        return JSON.parse(await fetchText('/popular?page='+page));
      },
      searchNovels: async term=>{
        const response=await fetch(new URL('/search?q='+encodeURIComponent(term),'https://fiction.example.org/'));
        return response.status===404?[]:response.json();
      },
      parseNovel: async path=>{
        const response=await fetchApi(path);
        if(!response.url.endsWith('/chapter-index'))throw Error('wrong canonical page URL');
        const $=load(await response.text());
        return {name:$('h1').text(),summary:$('.summary').text(),totalPages:1,
          chapters:$('ol a').map((_,a)=>({name:$(a).text(),path:$(a).attr('href')})).get()};
      },
      parsePage: async (path,number)=>JSON.parse(await fetchText(path+'?page='+number)),
      parseChapter: async path=>{
        if(dayjs('2026-01-02').format('YYYY-MM-DD')!=='2026-01-02')throw Error('date parser incompatible');
        const text=atob(await (await fetch(path)).text());
        if(typeof process !== 'undefined' || typeof window !== 'undefined' || typeof XMLHttpRequest !== 'undefined') throw Error('unexpected guest privilege');
        return load(text).root().html();
      }
    };
  `;
  const network=[],errs=[];
  let compareNovelSourcery=false;
  page.on('pageerror',reason=>errs.push(reason.message));
  try{
    await page.addInitScript({content:`(${installDesktopFixture.toString()})();window.__tsugiNovelPreviewJacket='${jacket.toString('base64')}';(${function(){
      if(window.top!==window)return;
      localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('read'));
      localStorage.setItem('tsugi-onboarding-complete-v1','true');
      window.__readerFixture.installed=true;
      const original=window.aiostreamsApp;
      let serial=0,active='';
      const listeners=new Set();
      const decode=()=>JSON.parse(localStorage.getItem('test-native-novel-approvals')||'{}');
      const expire=items=>localStorage.setItem('test-native-novel-approvals',JSON.stringify(items));
      const novels=[
        {name:'The Lantern Archive',author:'TSUGI Sample',path:'/novel/1342',cover:'/cover/1342'},
        {name:'The Lantern Archive',author:'TSUGI Sample',path:'/novel/42671',cover:'/cover/42671'},
      ];
      window.aiostreamsApp={
        ...original,novelSources:true,
        subscribe(fn){listeners.add(fn);const stop=original.subscribe(fn);return()=>{listeners.delete(fn);stop();};},
        send(msg){
          const a=msg.action;
          if(msg.type!=='read-request'||!a?.kind?.startsWith('novel-'))return original.send(msg);
          window.__readerFixture.nativeMessages.push(msg);
          queueMicrotask(()=>{
            let data,error;
            if(a.kind==='novel-approve'){
              if(!['https://fiction.example.org','https://alternate.example.org'].includes(a.origin))error='bad origin';
              else{const permissions=decode();permissions[a.digest]=a.origin;expire(permissions);data={approved:true};}
            }else if(a.kind==='novel-revoke'){
              const permissions=decode();delete permissions[a.digest];expire(permissions);data={revoked:true};
            }else if(a.kind==='novel-begin'){
              if(decode()[a.digest]){active='novel-'+ ++serial;data={session:active};}else error='approval unavailable';
            }else if(a.kind==='novel-end'){active='';data={closed:true};}
            else if(a.kind==='novel-get'){
              const url=new URL(a.url);
              if(a.session!==active||url.origin!=='https://fiction.example.org')error='outside approved source';
              else if(a.image){
                data={mime:'image/webp',data:window.__tsugiNovelPreviewJacket};
              }
              else if(url.pathname==='/search'&&url.searchParams.get('q')==='Moved')error='lnreader-site-moved';
              else if(url.pathname==='/search'&&url.searchParams.get('q')==='No result'){data={text:'',status:404,url:url.href};}
              else if(url.pathname==='/search'&&url.searchParams.get('q')==='Blocked'){data={text:'<title>Just a moment...</title><form id="challenge-form"></form>'};}
              else if(url.pathname==='/search'||url.pathname==='/popular'){data={text:JSON.stringify(novels)};}
              else if(url.pathname.startsWith('/novel/')){
                const id=url.pathname.split('/').at(-1);
                if(url.searchParams.get('page')==='2') {
                  data={text:JSON.stringify({chapters:[{name:'Chapter 363',path:'https://fiction.example.org/chapters/'+id+'/363'},
                    {name:'Chapter 364',path:'/chapters/'+id+'/364'}]})};
                  listeners.forEach(fn=>fn({type:'read-result',request:msg.request,data,error}));
                  return;
                }
                const chapterList=Array.from({length:24},(_,i)=>'<li><a href="/chapters/'+id+'/'+(i+1)+ '">'+(i===6?'🔒 ':'')+'Chapter '+(i+1)+'</a></li>').join('');
                // Real public title pages are much larger than the original
                // two-row JSON fixture. Model their chapter and markup sizes.
                data={status:200,url:url.href+'/chapter-index',text:'<body><h1>The Lantern Archive</h1><p class="summary">A catalogue of lanterns leads an archivist beyond the mountain gate. An original TSUGI sample edition.</p><ol>'+chapterList+
                  '</ol><div data-decoration="'+('metadata-'.repeat(67000))+'"></div></body>'};
              }else if(url.pathname.startsWith('/chapters/')){
                const parts=url.pathname.split('/');
                data={text:btoa('<body><p>Edition '+parts[2]+' chapter '+parts[3]+'</p><script>window.__unsafeNovel=true</script><img src="https://unsafe.example.org/image"><p>A quiet opening paragraph.</p>'+Array.from({length:40},(_,i)=>'<p>Reading paragraph '+i+'</p>').join('')+'<script src="/cdn-cgi/challenge-platform/not-content.js"></script></body>')};
              }else error='unavailable';
            }
            listeners.forEach(fn=>fn({type:'read-result',request:msg.request,data,error}));
          });
        }
      };
    }.toString()})();`});
    await page.route('**/*',route=>{
      const url=route.request().url();
      if(url.startsWith(origin+'/')||url.startsWith(origin.replace('127.0.0.1','localhost')+'/tsugi-books/'))return route.continue();
      network.push(url);
      const headers={'access-control-allow-origin':'*'};
      if(url==='https://api.github.com/repos/LNReader/lnreader-plugins/git/ref/heads/plugins/v3.0.0')
        return route.fulfill({headers,json:{ref:'refs/heads/plugins/v3.0.0',object:{type:'commit',sha:revision}}});
      if(url===base+'/'+revision+'/.dist/plugins.min.json')return route.fulfill({headers,json:compareNovelSourcery?[
        ...manifest,{id:'alternatefixture',name:'LNReader alternative',lang:'English',site:'https://alternate.example.org/',
          version:'1.0.0',url:base+'/plugins/v3.0.0'+alternatePackage},
      ]:manifest});
      if(url===base+'/'+revision+packagePath)return route.fulfill({headers,contentType:'text/plain',body:program});
      if(url===base+'/'+revision+alternatePackage)return route.fulfill({headers,contentType:'text/plain',
        body:program.replaceAll('fiction.example.org','alternate.example.org').replaceAll('publicfixture','alternatefixture')});
      if(url==='https://api.github.com/repos/NovelSourcery/extensions/git/ref/heads/repo')
        return route.fulfill({headers,json:{ref:'refs/heads/repo',object:{type:'commit',sha:companionRevision}}});
      if(url===`https://raw.githubusercontent.com/NovelSourcery/extensions/${companionRevision}/index.json`)
        return route.fulfill({headers,json:{extensionList:{extensions:[{isNovel:true,contentWarning:'CONTENT_WARNING_SAFE',resources:{jarUrl:'https://example.org/ignore.jar'},
          sources:['https://fiction.example.org/list','https://alternate.example.org/','https://missing.example.org/'].map(homeUrl=>({homeUrl}))}]}}});
      if(url==='https://api.github.com/repos/OtherReader/fiction-sources/git/ref/tags/v3')
        return route.fulfill({headers,json:{ref:'refs/tags/v3',object:{type:'commit',sha:secondRevision}}});
      if(url===secondBase+'/'+secondRevision+'/.dist/plugins.min.json')return route.fulfill({headers,json:[
        {...manifest[0],name:'Second TSUGI Sample Library',url:secondBase+'/refs/tags/v3'+packagePath},
      ]});
      if(url===secondBase+'/'+secondRevision+packagePath)return route.fulfill({headers,contentType:'text/plain',body:program});
      return route.abort();
    });
    const read=page.locator('[data-page="read"]'),books=page.locator('[data-page="books"]');
    const shelf=books.locator('[data-ui="tsugi-light-novels"]');
    const picker=shelf.locator('[data-ui="lnreader-extensions"]');
    async function enter() {
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      await read.getByRole('button',{name:'Light Novels',exact:true}).click();
      await shelf.waitFor();
      assert.equal(await books.getByRole('heading',{name:'Books',exact:true}).count(),0,'Light Novels opens independently from the manga rail');
    }
    await enter();
    const novelNav=shelf.getByRole('navigation',{name:'Light Novels views'});
    await books.getByRole('navigation',{name:'Reading sections',exact:true}).getByRole('button',{name:'Browse sources',exact:true}).click();
    assert.equal(await novelNav.getByRole('button',{name:'Sources',exact:true}).getAttribute('aria-current'),'page','sidebar and in-pane actions use the same source destination');
    await picker.getByText('No installed sources yet.',{exact:true}).waitFor();
    assert.equal(await picker.getByRole('button',{name:/^(Find|Browse) extensions$/}).count(),1,'empty Sources shows one clear setup action');
    await novelNav.getByRole('button',{name:'Reading settings',exact:true}).click();
    const defaults=shelf.locator('[data-ui="novel-reader-settings"]');
    await defaults.getByRole('radio',{name:'Sepia',exact:true}).check();
    await defaults.getByLabel('Typeface',{exact:true}).selectOption('serif');
    await defaults.getByRole('slider',{name:'Text size',exact:true}).press('End');
    await defaults.getByRole('checkbox',{name:'Use left and right arrows to change chapters'}).uncheck();
    const preview=shelf.locator('.tsugi-novel-setting-preview .tsugi-lnreader-copy');
    assert.equal(await preview.evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(245, 239, 220)');
    const upload=defaults.getByLabel('Upload font',{exact:true});
    assert.deepEqual(await upload.evaluate(node=>{const style=getComputedStyle(node.closest('label'));return [style.backgroundColor,style.borderRadius];}),['rgb(245, 245, 245)','999px']);
    await upload.setInputFiles({name:'invalid.woff2',mimeType:'font/woff2',buffer:Buffer.from('bad font payload without font data')});
    await defaults.getByRole('alert').filter({hasText:'Choose a valid TTF, OTF, or WOFF2 font.'}).waitFor();
    assert.equal(await defaults.getByLabel('Typeface',{exact:true}).inputValue(),'serif');
    const font=await readFile(new URL('../src/assets/design/interface-regular.woff2',import.meta.url));
    await upload.setInputFiles({name:'Fixture Face.woff2',mimeType:'font/woff2',buffer:font});
    await preview.locator('xpath=self::*[starts-with(@data-novel-font,"upload-")]').waitFor();
    const fontChoice=await defaults.getByLabel('Typeface',{exact:true}).inputValue();
    const customFamily='TsugiNovel-'+fontChoice.slice('upload-'.length);
    const fontPainted=async target=>target.evaluate((node,family)=>getComputedStyle(node).fontFamily.includes(family)&&
      Array.from(document.fonts).some(face=>face.family===family&&face.status==='loaded'),customFamily);
    assert.ok(await fontPainted(preview),'imported font loads and is applied in the preview');
    await defaults.getByText('Fine typography and margins',{exact:true}).press('Enter');
    await defaults.getByRole('slider',{name:'Letter spacing',exact:true}).press('End');
    await defaults.getByRole('slider',{name:'Word spacing',exact:true}).press('End');
    await defaults.getByRole('slider',{name:'First-line indent',exact:true}).press('End');
    await defaults.getByRole('slider',{name:'Extra side margins',exact:true}).press('End');
    await defaults.getByRole('checkbox',{name:'Show chapter progress',exact:true}).check();
    const typography=await preview.locator('p').first().evaluate(node=>{
      const css=getComputedStyle(node);
      return [css.letterSpacing,css.wordSpacing,css.textIndent];
    });
    assert.deepEqual(typography,['4.08px','10.88px','102px'],'fine typography paints the real preview');
    if(screenshotDir) {await mkdir(screenshotDir,{recursive:true});await page.screenshot({path:join(screenshotDir,'light-novel-settings-1440.png')});}
    for(const width of [1024,768,390]){
      await page.setViewportSize({width,height:900});
      assert.ok(await defaults.evaluate(node=>node.scrollWidth<=node.clientWidth+1),'settings fit at '+width);
      if(screenshotDir&&width===390)await page.screenshot({path:join(screenshotDir,'light-novel-settings-shelf-390.png')});
    }
    await page.setViewportSize({width:1440,height:900});
    await novelNav.getByRole('button',{name:'Your shelf',exact:true}).click();
    await shelf.getByRole('button',{name:'Add light novel',exact:true}).click();
    const form=shelf.getByRole('form',{name:'Add light novel',exact:true});
    await form.getByLabel('Novel title',{exact:true}).fill('The Lantern Archive');
    await form.getByLabel('Volumes read',{exact:true}).fill('3');
    await form.getByLabel('Chapters read',{exact:true}).fill('19');
    await form.getByLabel('Choose local ebook',{exact:true}).setInputFiles({name:'Existing edition.epub',mimeType:'application/epub+zip',buffer:epubFixture()});
    await shelf.getByRole('status').filter({hasText:'Local ebook added'}).waitFor();
    await form.getByRole('button',{name:'Save light novel',exact:true}).click();
    const list=shelf.getByRole('list',{name:'Saved light novels'}),card=list.getByRole('listitem').filter({hasText:'The Lantern Archive'});
    await (await novelCardMenu(page,card)).getByRole('menuitem',{name:'Open local edition',exact:true}).waitFor();
    await page.keyboard.press('Escape');
    const rawRow=await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-light-novels-v1')).entries[0]);
    assert.ok(rawRow.bookId);
    await card.getByRole('button',{name:'Find sources for The Lantern Archive',exact:true}).click();
    await picker.getByRole('button',{name:'Load repository',exact:true}).click();
    const available=picker.getByRole('list',{name:'Available novel extensions'});
    await available.getByRole('button',{name:'Install TSUGI Sample Library',exact:true}).waitFor();
    assert.ok(!network.some(url=>url.endsWith(packagePath)),'a manifest listing never downloads an unselected extension');
    await available.getByRole('button',{name:'Install TSUGI Sample Library',exact:true}).click();
    const installed=picker.getByRole('list',{name:'Installed novel extensions'});
    const browseNow=installed.getByRole('button',{name:'Browse',exact:true});
    await browseNow.waitFor();
    await picker.getByText('LNReader/lnreader-plugins',{exact:true}).waitFor();
    assert.equal(await picker.getByRole('searchbox',{name:'Filter available novel extensions'}).count(),0,'no inert extension filters once the repository is exhausted');
    await page.waitForFunction(()=>document.activeElement?.hasAttribute('data-browse-installed'));
    const health = installed.locator('[data-ui="source-health-label"]');
    await health.filter({hasText:'Not checked'}).waitFor();
    assert.equal(await page.evaluate(()=>window.__readerFixture.nativeMessages.filter(msg=>msg.action?.url==='https://fiction.example.org/popular?page=1').length),0,'install does not check the source');
    await installed.getByRole('button',{name:'Check source',exact:true}).click();
    await health.filter({hasText:'Online'}).waitFor();
    assert.equal(await page.evaluate(()=>window.__readerFixture.nativeMessages.filter(msg=>msg.action?.url==='https://fiction.example.org/popular?page=1').length),1,'one bounded catalogue operation verifies the source');
    await browseNow.focus();
    if(screenshotDir) {await mkdir(screenshotDir,{recursive:true});await page.screenshot({path:join(screenshotDir,'light-novel-extensions-1440.png')});}
    await page.setViewportSize({width:390,height:700});
    assert.ok(await picker.evaluate(el=>el.clientWidth+1>=el.scrollWidth),'extensions fit a compact window');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'light-novel-extensions-390.png')});
    await page.setViewportSize({width:1440,height:900});
    await page.keyboard.press('Enter');
    const search=picker.getByRole('form',{name:'Search installed novel sources'});
    const box=search.getByRole('searchbox',{name:'Novel title or author',exact:true});
    const editions=picker.getByRole('list',{name:'Matching source editions'});
    for(const width of [2048,440]){
      await page.setViewportSize({width,height:width===2048?1124:900});
      const layout=await search.evaluate(form=>{
        const field=form.querySelector('[data-tsugi-search]');
        const workspace=form.closest('[data-ui="lnreader-extensions"]');
        const title=workspace.querySelector('.tsugi-novel-workspace-heading');
        const submit=form.querySelector('button[type="submit"]');
        const f=field.getBoundingClientRect(), a=submit.getBoundingClientRect();
        const section=workspace.getBoundingClientRect(), heading=title.getBoundingClientRect();
        const close=[...document.querySelectorAll('button[data-name="close"]')].find(button=>button.getClientRects().length)?.getBoundingClientRect();
        return {
          frames:form.querySelectorAll('[data-tsugi-search]').length,
          icons:field.querySelectorAll('svg').length,
          headingGap:f.top-heading.bottom,
          gutterDelta:f.left-heading.left,
          fieldHeight:f.height,
          buttonHeight:a.height,
          centerDelta:Math.abs(f.top+f.height/2-a.top-a.height/2),
          rightClearance:innerWidth-section.right,
          closeClearance:close ? heading.top-close.bottom : null,
          maxWidth:form.getBoundingClientRect().width,
          fits:a.right<=section.right+1 && f.right<=a.left,
        };
      });
      assert.equal(layout.frames,1,'novel search has one frame, never a search nested inside another');
      assert.equal(layout.icons,1,'the shared compact search renders a single icon');
      assert.ok(layout.fits&&Math.abs(layout.gutterDelta)<=1&&layout.headingGap>=0&&layout.headingGap<=32,JSON.stringify(layout));
      assert.ok(layout.fieldHeight>=44&&layout.buttonHeight>=44&&layout.centerDelta<=1&&layout.maxWidth<=576&&layout.rightClearance>=0,JSON.stringify(layout));
      if(layout.closeClearance!==null)assert.ok(layout.closeClearance>=8,JSON.stringify(layout));
      await box.focus();
      assert.equal(await box.evaluate(el=>el===document.activeElement),true);
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'light-novel-source-search-'+width+'.png')});
    }
    await page.setViewportSize({width:1440,height:900});
    await box.fill('');
    await search.getByRole('button',{name:'Browse',exact:true}).click();
    await editions.waitFor();
    await box.fill('Moved');
    await search.getByRole('button',{name:'Search',exact:true}).click();
    await picker.getByText('This source has moved to another site.',{exact:false}).waitFor();
    await box.fill('Blocked');
    await box.press('Enter');
    await picker.getByText('This site did not allow the request.',{exact:false}).waitFor();
    await picker.locator('[data-health="limited"]').filter({hasText:'Limited'}).waitFor();
    assert.equal(await picker.getByRole('button',{name:'More results',exact:true}).count(),0,'no result navigation on the first-page error');
    await box.fill('No result');
    await search.getByRole('button',{name:'Search',exact:true}).click();
    await picker.getByText('No titles matched.',{exact:true}).waitFor();
    await box.fill('The Lantern Archive');
    await search.getByRole('button',{name:'Search',exact:true}).click();
    const edition2=editions.locator('[data-source-edition="/novel/42671"]');
    await edition2.getByRole('button',{name:'View chapters for The Lantern Archive',exact:true}).waitFor();
    assert.equal(await editions.getByRole('listitem').count(),2);
    assert.equal(await editions.getByText('/novel/42671',{exact:true}).count(),0,'internal provider paths stay out of the catalogue');
    await edition2.getByText('Listing 2',{exact:false}).waitFor();
    const cover=edition2.locator('.tsugi-novel-cover img');
    await cover.waitFor();
    assert.equal(await cover.evaluate(async img=>(await (await fetch(img.src)).arrayBuffer()).byteLength),jacket.length);
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'light-novel-source-grid-1440.png')});
    await page.setViewportSize({width:390,height:700});
    assert.ok(await editions.evaluate(el=>el.clientWidth+1>=el.scrollWidth),'source grid fits a compact window');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'light-novel-source-grid-390.png')});
    await page.setViewportSize({width:1440,height:900});
    const artworkLookups=()=>network.filter(url=>url.includes('api.mangabaka.org')||url.includes('openlibrary.org/search.json'));
    const beforeEditionArt=artworkLookups();
    await page.emulateMedia({reducedMotion:'no-preference'});
    const detailSelector='[data-ui="novel-detail-panel"]';
    await assertStableReaderNavigation(page,()=>edition2.getByRole('button',{name:'View chapters for The Lantern Archive',exact:true}).click(),detailSelector,{detail:true,screenshot:screenshotDir&&join(screenshotDir,'light-novel-detail-first-paint.png')});
    await picker.locator('.reader-series-inspector').getByText(/An original TSUGI sample edition/).waitFor();

    const hero=picker.locator('[data-ui="novel-detail-panel"]');
    await hero.getByRole('heading',{name:'The Lantern Archive',exact:true}).waitFor();
    await hero.locator('[data-ui="series-backdrop"][data-artwork-provider="source"] img').waitFor();
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.setViewportSize({width:2048,height:1124});
    await page.mouse.move(2,2);
    await page.locator('.tsugi-reading-content').evaluate(el=>el.scrollTo({top:0,behavior:'instant'})).catch(()=>{});
    await hero.evaluate(el=>el.scrollIntoView({block:'start'}));
    await page.screenshot({path:join(screenshotDir,'light-novel-authored-preview-hero.png'),animations:'disabled'});
    const chapterHeader=picker.locator('.tsugi-novel-subheading');
    await chapterHeader.evaluate(el=>el.scrollIntoView({block:'start'}));
    await page.screenshot({path:join(screenshotDir,'light-novel-authored-preview-chapters.png'),animations:'disabled'});
    await page.setViewportSize({width:440,height:920});
    await hero.evaluate(el=>el.scrollIntoView({block:'start'}));
    await page.screenshot({path:join(screenshotDir,'light-novel-authored-preview-compact.png'),animations:'disabled'});
    console.log('Actual visual-only preview: authored synthetic novel, 24 source chapters, original app-owned jacket; not a production verifier.');
  }finally{await page.close();}
}
