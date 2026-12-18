import assert from 'node:assert/strict';
import { readFile,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifyWatchProviderCataloguesBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  const page=await browser.newPage({viewport:{width:2048,height:1124},deviceScaleFactor:2,locale:'en-BE'});
  page.setDefaultTimeout(12000);
  try{
    const pictures=await Promise.all(['watch/desk-movies','watch/desk-aio','watch/desk-anime','shared/hero-train','shared/hero-neon','launch/world-video','stories/night-train']
      .map(asset=>readFile(new URL('../public/design/'+asset+'.webp',import.meta.url))));
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin===origin)return route.continue();
      if(url.hostname==='image.tmdb.org'){
        const hash=[...url.pathname].reduce((sum,c)=>sum+c.charCodeAt(0),0);
        return route.fulfill({contentType:'image/webp',body:pictures[hash%pictures.length]});
      }
      return route.abort();
    });
    await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')();('+function(){
      const f=window.__stremioFixture;
      f.boardFixture=true; f.homeProviderFixture=true;
      localStorage.removeItem('tsugi-watch-appearance-v1:1');
      localStorage.setItem('tsugi.landscape.local-only','true');
      f.profiles[0].watchSetup={tmdbConnected:true,accountProvider:null};
      f.profiles[0].sources=[{sourceId:102,enabled:true,manifest:{
        id:'fixture.combined',name:'Connected movie and series addon',version:'1.0.0',resources:['catalog','stream'],
        configurable:false,configurationRequired:false,p2p:false,adult:false,
        catalogs:[{id:'films',name:'Addon catalogue that must stay off Home',mediaType:'movie',extras:[]}],
      }}];
    }.toString()+')();'});
    await page.goto(origin);
    await page.getByRole('button',{name:'Movies & TV',exact:true}).first().click();
    const watch=page.locator('[data-page="direct-watch"]');
    await watch.locator('[data-ui="watch-profile-picker"]').getByRole('button',{name:'Default 1 addons',exact:true}).click();
    const picker=watch.locator('[data-ui="watch-hub-picker"]');
    await picker.locator('[data-watch-destination="standalone"]').click();
    await picker.getByRole('button',{name:'Continue',exact:true}).click();
    const board=watch.locator('[data-ui="watch-catalogue-board"]');
    const filters=board.locator('[data-ui="watch-hub-tabs"]');
    const group=id=>board.locator('[data-collection-group="'+id+'"]');
    const card=name=>board.locator('[data-collection-tile]').and(board.getByRole('button',{name,exact:true}));
    const detail=watch.locator('[data-ui="watch-item-details"]');
    const opened=board.locator('[data-ui="watch-home-collection-panel"]');
    const assertOpenCatalogueSpacing=async()=>{
      const {top,bottom,inset}=await opened.evaluate(panel=>{
        const style=getComputedStyle(panel);
        const bounds=panel.getBoundingClientRect();
        return {top:style.borderBlockStartWidth,bottom:style.borderBlockEndWidth,
          inset:panel.querySelector('.tsugi-home-collection-panel-header').getBoundingClientRect().top-bounds.top};
      });
      assert.deepEqual([top,bottom],['0px','0px'],'the expanded shelf uses whitespace, not decorative top and bottom rules');
      assert.ok(inset>=15,'the catalogue heading still clears the preceding tiles');
    };
    const calls=(kinds)=>page.evaluate(list=>window.__stremioFixture.calls.filter(call=>list.includes(call.action?.kind)).map(call=>call.action),kinds);
    const capture=async (name,anchor)=>{
      if(!screenshotDir)return;
      await anchor.evaluate(el=>el.scrollIntoView({block:'start'}));
      await page.evaluate(()=>document.fonts.ready);
      await page.locator('img:visible').evaluateAll(imgs=>Promise.allSettled(imgs.filter(img=>{
        const rect=img.getBoundingClientRect();return rect.bottom>0&&rect.top<innerHeight&&rect.right>0&&rect.left<innerWidth;
      }).map(img=>img.decode())));
      await page.screenshot({path:join(screenshotDir,name+'.png'),animations:'disabled'});
    };
    const close=()=>opened.getByRole('button',{name:'Close catalogue'}).click();
    const discover=group('discover-collections'), services=group('streaming-services'), genres=group('genre-collections');
    await discover.waitFor();
    assert.equal(await discover.locator('.tsugi-collection-cover-label strong').first().textContent(),'New Movies');
    assert.equal(await discover.locator('img').count(),0,'Discover uses live labels over CSS gradients, not flattened covers');
    assert.equal(await services.locator('.tsugi-collection-cover-label').count(),0,'service originals are not double-labelled');
    const retitledGenres=['comedy','crime','documentary','drama'];
    assert.deepEqual(await genres.locator('.tsugi-collection-cover-label').evaluateAll(nodes=>nodes.map(node=>node.closest('button').dataset.collectionTile)),
      retitledGenres,'only text-free replacements receive a live genre title');
    const originals=await board.locator('[data-collection-tile] img').evaluateAll(imgs=>Promise.all(imgs.map(async img=>{
      const raw=new Image();
      raw.src=img.src;
      await raw.decode();
      return {id:img.closest('button').dataset.collectionTile,kind:img.closest('button').dataset.collectionArt,width:raw.naturalWidth,url:raw.src};
    })));
    assert.equal(originals.length,22,'all twelve provider marks and ten genre covers decode from their packaged source');
    assert.ok(originals.every(asset=>asset.kind==='service'
      ? asset.id==='mgm-plus'?asset.url.endsWith('/mgm-plus.png')&&asset.width>=512:asset.url.endsWith('/'+asset.id+'.svg')
      :asset.width>=(retitledGenres.includes(asset.id)?768:1280)));

    assert.deepEqual(await board.locator('[data-collection-group]').evaluateAll(nodes=>nodes.map(node=>node.dataset.collectionGroup)),
      ['discover-collections','streaming-services','genre-collections']);
    assert.equal(await discover.getByText('Pinned',{exact:true}).isVisible(),true);
    assert.deepEqual(await calls(['tmdb-discovery-catalog','tmdb-provider-catalog','browse-catalog','catalog']),[]);
    assert.deepEqual(await discover.getByRole('button',{expanded:false}).evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label'))),
      ['New Movies','New Series','Trending Movies','Trending TV','Top Movies','Top Series']);
    const measure=async(width)=>{
      await page.mouse.move(2,2);
      await board.locator('[data-collection-tile] img').evaluateAll(imgs=>Promise.allSettled(imgs.flatMap(img=>img.getAnimations().map(anim=>anim.finished))));
      const rows=await board.locator('[data-collection-group]').evaluateAll(nodes=>nodes.map(row=>{
        const boxes=[...row.querySelectorAll('[data-collection-tile]')].map(button=>{
          const rect=button.getBoundingClientRect(),img=button.querySelector('img'),art=img?.getBoundingClientRect();
          const label=button.querySelector('.tsugi-collection-cover-label strong');
          const centered=art&&Math.abs((art.left+art.right-rect.left-rect.right)/2)<=.25
            &&Math.abs((art.top+art.bottom-rect.top-rect.bottom)/2)<=.25;
          const mode=button.dataset.collectionArt;
          return {tile:button.dataset.collectionTile,top:rect.top,bottom:rect.bottom,height:rect.height,width:rect.width,left:rect.left,right:rect.right,
            artwork:mode==='discover'?!!label&&getComputedStyle(button,'::before').backgroundImage.startsWith('radial-gradient')
              &&label.scrollWidth<=label.clientWidth+1&&label.scrollHeight<=rect.height
              :mode==='service'?!!img&&centered&&art.width<=240.25&&getComputedStyle(img).objectFit==='contain'
              :!!img&&Math.max(Math.abs(art.top-rect.top),Math.abs(art.bottom-rect.bottom))<=.25,
            sharp:!img||getComputedStyle(img).filter==='none',art:art?{width:art.width,height:art.height,left:art.left,top:art.top,centered}:null};
        });
        const spread=key=>Math.max(...boxes.map(box=>box[key]))-Math.min(...boxes.map(box=>box[key]));
        return {id:row.dataset.collectionGroup,boxes,topSpread:spread('top'),bottomSpread:spread('bottom'),heightSpread:spread('height')};
      }));
      assert.equal(rows.length,3);
      for(const row of rows){
        assert.ok(row.topSpread<=.25&&row.bottomSpread<=.25&&row.heightSpread<=.25,
          width+'px '+row.id+': matching card edges to a quarter of a pixel');
        const failures=row.boxes.filter(box=>Math.abs(box.width/box.height-290/164)>=.025||!box.sharp||!box.artwork);
        assert.deepEqual(failures,[],width+'px '+row.id+': sharp, balanced artwork and fit text within the shared card geometry');
      }
      const heights=rows.flatMap(row=>row.boxes.map(box=>box.height));
      assert.ok(Math.max(...heights)-Math.min(...heights)<=.25,'all three rows use the same card height');
      console.log('Catalogue card alignment at '+width+'px: '+JSON.stringify(rows.map(row=>({id:row.id,cards:row.boxes.length,top:row.topSpread,bottom:row.bottomSpread,height:row.boxes[0].height}))));
      if(screenshotDir)await writeFile(join(screenshotDir,'collection-edges-'+width+'.json'),JSON.stringify(rows));
    };
    const verifyCardFeedback=async(width,reduced=false)=>{
      let easing;
      for(const [id,hoverScale,pressScale] of [
        ['action',1.027,1.008],['new-movies',1.065,1.017],['netflix',1.065,1.017],
      ]){
        const tile=board.locator('[data-collection-tile="'+id+'"]');
        const visual=await tile.evaluate(node=>{
          const art=node.querySelector('.tsugi-collection-cover');
          const style=art?getComputedStyle(art):getComputedStyle(node,'::before');
          const identity=node.querySelector('.tsugi-collection-cover-label strong,.tsugi-collection-service-mark');
          return {duration:style.transitionDuration,easing:style.transitionTimingFunction,filter:style.filter,identityFilter:identity?getComputedStyle(identity).filter:null,identityScale:identity?getComputedStyle(identity).scale:null};
        });
        assert.ok(visual.duration.split(', ').every(duration=>duration===(reduced?'0s':'0.21s')),id+' artwork motion uses shared duration');
        easing??=visual.easing;
        assert.ok(visual.easing===easing||visual.easing===easing+', '+easing,id+' uses the same easing as the other collection families');
        assert.ok(!visual.filter.includes('blur')&&(visual.identityFilter===null||visual.identityFilter==='none')&&(visual.identityScale===null||visual.identityScale==='none'),id+' design keeps text and marks sharp');
        const waitScale=(scale,light)=>page.waitForFunction(([id,wanted,brightness])=>{
          const node=document.querySelector('[data-collection-tile="'+id+'"]');
          if(!node)return false;
          const art=node.querySelector('.tsugi-collection-cover');
          const artStyle=art?getComputedStyle(art):getComputedStyle(node,'::before');
          const scaleOK=wanted===null?artStyle.scale==='none':Math.abs(Number(artStyle.scale)-wanted)<.001;
          const lightOK=art||Math.abs(Number(artStyle.filter.match(/^brightness\(([^)]+)\)$/)?.[1])-brightness)<.001;
          return scaleOK&&lightOK;
        },[id,reduced?null:scale,reduced?1:light]);
        if(width===390){
          await tile.evaluate(node=>{
            node.closest('[data-collection-group]').scrollIntoView({block:'center',behavior:'instant'});
            node.focus({preventScroll:true});
          });
          await page.waitForFunction(id=>{
            const node=document.querySelector('[data-collection-tile="'+id+'"]');
            const rect=node?.getBoundingClientRect();
            const clip=node?.closest('.tsugi-home-collection-viewport')?.getBoundingClientRect();
            return rect&&clip&&rect.x+rect.width/2>=Math.max(0,clip.left)&&rect.x+rect.width/2<=Math.min(innerWidth,clip.right)
              &&rect.y+rect.height/2>=Math.max(0,clip.top)&&rect.y+rect.height/2<=Math.min(innerHeight,clip.bottom);
          },id);
        }else await tile.scrollIntoViewIfNeeded();
        if(width===390)await tile.evaluate(async node=>{
          let stable=0,last;
          for(let frame=0;frame<60&&stable<4;frame++){
            await new Promise(resolve=>requestAnimationFrame(resolve));
            const now=node.getBoundingClientRect();
            stable=last&&Math.abs(now.x-last.x)<.05&&Math.abs(now.y-last.y)<.05?stable+1:0;
            last=now;
          }
          if(stable<4)throw new Error('collection rail did not settle before measuring motion');
        });
        const measureHitTarget=()=>tile.evaluate(node=>{
          const rect=node.getBoundingClientRect(),slide=node.closest('.tsugi-home-collection-slide').getBoundingClientRect();
          return {x:rect.x,y:rect.y,width:rect.width,height:rect.height,slideX:rect.x-slide.x,slideY:rect.y-slide.y};
        });
        const before=await measureHitTarget();
        if(screenshotDir&&width===2048&&!reduced)await tile.screenshot({path:join(screenshotDir,'collection-motion-'+id+'-rest.png'),animations:'disabled'});
        if(width===390){
          const x=before.x+before.width/2,y=before.y+before.height/2;
          const hit=await page.evaluate(([x,y])=>document.elementFromPoint(x,y)?.closest('[data-collection-tile]')?.getAttribute('data-collection-tile'),[x,y]);
          assert.equal(hit,id,'compact card center is actually hittable without scrolling');
          await page.mouse.move(x,y);
        }else await tile.hover();
        await waitScale(hoverScale,id==='netflix'?1.29:1.12);
        const during=await measureHitTarget();
        if(screenshotDir&&width===2048&&!reduced)await tile.screenshot({path:join(screenshotDir,'collection-motion-'+id+'-hover.png'),animations:'disabled'});
        for(const edge of ['x','y','width','height','slideX','slideY'])assert.ok(Math.abs(before[edge]-during[edge])<=.5,id+' '+width+'px fixed hit target '+edge+': '+before[edge]+'→'+during[edge]);
        await page.mouse.down();
        await waitScale(pressScale,1.03);
        assert.equal(await tile.evaluate(node=>{
          const identity=node.querySelector('.tsugi-collection-cover-label strong,.tsugi-collection-service-mark');
          return !identity||getComputedStyle(identity).scale==='none';
        }),true,id+' press leaves identity still');
        // Leave the button vertically while held. Moving to a corner also drags
        // the Embla rail, which can clip the first card before later click checks.
        const x=during.x+during.width/2;
        const y=during.y>8?during.y-4:Math.min(page.viewportSize().height-1,during.y+during.height+4);
        await page.mouse.move(x,y);
        await page.mouse.up();
        assert.ok(Math.abs((await measureHitTarget()).x-during.x)<=.5,id+' release does not drag the carousel');
        assert.equal(await tile.getAttribute('aria-expanded'),'false',id+' hover/press does not change selection');
      }
      console.log('PASS: all collection card art animates on hover/press at '+width+'px; reduced motion='+reduced+'.');
    };
    await discover.evaluate(node=>node.scrollIntoView({block:'start'}));
    await measure(2048);
    await verifyCardFeedback(2048);
    await capture('collection-launchers-desktop',discover);
    await page.setViewportSize({width:390,height:900});
    await discover.evaluate(node=>node.scrollIntoView({block:'start'}));
    await measure(390);
    await verifyCardFeedback(390);
    await page.emulateMedia({reducedMotion:'reduce'});
    await verifyCardFeedback(390,true);
    await page.emulateMedia({reducedMotion:'no-preference'});
    await capture('collection-launchers-compact',discover);
    await page.setViewportSize({width:2048,height:1124});
    if(process.env.TSUGI_WATCH_COLLECTION_MOTION_ONLY==='1')return;
    await capture('genre-covers-strip-free',genres);
    // Open the end of the carousel, where Documentary and Drama live.
    const fantasy=card('Fantasy');
    await fantasy.focus();
    await page.waitForFunction(()=>{const img=document.querySelector('[data-collection-tile="fantasy"]');const clip=img?.closest('.tsugi-home-collection-viewport');return !!clip&&img.getBoundingClientRect().right<=clip.getBoundingClientRect().right+2;});
    await capture('genre-covers-strip-free-end',genres);

    const hero=board.locator('[data-ui="hero"]'),heroTitle=hero.getByRole('heading',{level:2});
    await hero.locator('[data-hero-title-state=text]').waitFor();
    const beforeTitle=await heroTitle.innerText();
    await hero.getByRole('button',{name:'Next featured title'}).press('Enter');
    await hero.locator('[data-hero-title-state=text]').waitFor();
    assert.notEqual(await heroTitle.innerText(),beforeTitle);
    assert.equal(await heroTitle.evaluate(node=>getComputedStyle(node).animationName),'tsugi-home-hero-title-in');
    await card('New Movies').press('Enter');
    await opened.getByRole('button',{name:'new movie 1',exact:true}).waitFor();
    assert.deepEqual((await calls(['tmdb-discovery-catalog'])).map(({collection,mediaType})=>[collection,mediaType]),[['new','movie']]);
    await opened.getByRole('heading',{name:'New Movies',exact:true}).press('Escape');
    await opened.waitFor({state:'detached'});
    await page.waitForFunction(()=>document.activeElement?.dataset.collectionTile==='new-movies');
    const closedNetflix=await card('Netflix').boundingBox();
    await card('Netflix').click();
    const netflixMovie=opened.getByRole('button',{name:'Fixture franchise sequel',exact:true});
    await netflixMovie.waitFor();
    await assertOpenCatalogueSpacing();
    assert.equal(await card('Netflix').getAttribute('aria-expanded'),'true');
    assert.ok(await card('Netflix').locator('img').evaluate(img=>img.complete&&img.naturalWidth>0
      &&img.currentSrc.endsWith('/netflix.svg')&&getComputedStyle(img).scale==='none'),'selected service keeps its sharp, unscaled vector mark');
    const openNetflix=await card('Netflix').boundingBox();
    assert.ok(Math.abs(closedNetflix.width-openNetflix.width)<=.25&&Math.abs(closedNetflix.height-openNetflix.height)<=.25,
      'opening results cannot enlarge the service cards');
    await netflixMovie.locator('img').first().waitFor({state:'attached'});
    await capture('streaming-service-selected-desktop',services);
    await opened.getByRole('button',{name:'Spotlight series fixture',exact:true}).waitFor();
    assert.equal(await opened.locator('header small, .tsugi-home-collection-panel-header small').innerText(),'Availability by JustWatch via TMDB');
    assert.deepEqual(new Set((await calls(['tmdb-provider-catalog'])).map(row=>[row.provider,row.mediaType,row.region].join(':'))),new Set(['netflix:movie:BE','netflix:series:BE']));
    await opened.getByRole('button',{name:'Movies',exact:true}).click();
    await opened.getByRole('button',{name:'Fixture franchise sequel',exact:true}).waitFor();
    assert.equal(await opened.getByRole('button',{name:'Spotlight series fixture',exact:true}).count(),0);
    await opened.getByRole('button',{name:'Fixture franchise sequel',exact:true}).click();
    await detail.getByRole('button',{name:'Close title',exact:true}).click();
    await opened.getByRole('button',{name:'Fixture franchise sequel',exact:true}).waitFor();
    await capture('collection-catalogue-opened',opened);
    await close();
    await page.evaluate(()=>{window.__stremioFixture.collectionDelay={provider:'prime-video',region:'BE'};});
    await card('Prime Video').press('Enter');
    await opened.getByRole('status').filter({hasText:'Loading catalogue'}).waitFor();
    await card('HBO Max').press('Enter');
    await opened.getByRole('heading',{name:'HBO Max',exact:true}).waitFor();
    await page.waitForFunction(()=>window.__stremioFixture.collectionDelayArrived===true);
    assert.equal(await opened.getAttribute('data-open-collection'),'hbo-max','late Prime Video reply cannot overwrite HBO Max');
    await opened.getByRole('button',{name:'Festival film BE',exact:true}).waitFor();
    assert.equal(await opened.getByRole('button',{name:'Prime Video exclusive fixture',exact:true}).count(),0);
    await close();

    await page.evaluate(()=>{window.__stremioFixture.collectionFail='comedy';});
    await card('Comedy').press('Enter');
    await opened.getByRole('status').filter({hasText:'Catalogue unavailable.'}).waitFor();
    await page.evaluate(()=>{window.__stremioFixture.collectionFail=null;});
    await opened.getByRole('button',{name:'Retry',exact:true}).click();
    await opened.getByRole('button',{name:'comedy movie 1',exact:true}).waitFor();
    await close();
    const initialService=await card('Netflix').boundingBox();
    await services.getByRole('button',{name:'Next collections',exact:true}).click();
    await page.waitForFunction(left=>document.querySelector('[data-collection-tile="netflix"]').getBoundingClientRect().left<left-10,initialService.x);
    assert.equal(await card('Shudder').count(),1);
    await genres.scrollIntoViewIfNeeded();
    assert.equal(await card('Fantasy').count(),1);
    const appearance=watch.locator('.watch-tools').getByRole('button',{name:'Appearance',exact:true});
    await appearance.click();
    const appearancePanel=watch.locator('.watch-panel');
    assert.equal(await appearancePanel.getByRole('switch',{name:'Show Stremio catalogues'}).getAttribute('aria-checked'),'false');
    await appearancePanel.getByRole('group',{name:'Row card style'}).getByRole('button',{name:'TV',exact:true}).click();
    await page.keyboard.press('Escape');
    await card('Netflix').press('Enter');
    await opened.getByRole('button',{name:'Fixture franchise sequel',exact:true}).waitFor();
    assert.ok(await opened.locator('[data-ui="poster-card"]').first().evaluate(node=>{
      const artwork=node.querySelector('[data-ui="poster-card-image"]'),caption=node.querySelector('[data-ui="poster-card-text"]');
      return !!artwork&&!!caption&&!artwork.contains(caption)&&caption.getBoundingClientRect().top>=artwork.getBoundingClientRect().bottom-.5;
    }),'TV card title sits below artwork in the opened catalogue');
    await close();
    await page.setViewportSize({width:390,height:900});
    await discover.evaluate(node=>node.scrollIntoView({block:'start'}));
    await measure(390);
    await capture('collection-launchers-compact',discover);
    const geometry=await discover.evaluate(node=>({right:node.getBoundingClientRect().right,width:innerWidth,scroll:document.documentElement.scrollWidth}));
    assert.ok(geometry.right<=geometry.width+1&&geometry.scroll<=geometry.width+1,'compact collection stays inside canvas');
    const customize=filters.getByRole('button',{name:'Customize',exact:true});
    await customize.click();
    const custom=board.locator('[data-ui="watch-home-customization"]');
    const region=custom.getByRole('combobox',{name:'Catalogue region'});
    assert.equal(await region.locator('option[value=""]').textContent(),'Automatic');
    await region.selectOption('US');
    await custom.getByRole('checkbox',{name:'Genres',exact:true}).uncheck();
    await genres.waitFor({state:'detached'});
    await custom.getByRole('checkbox',{name:'Genres',exact:true}).check();
    await custom.getByRole('button',{name:'Unpin Genres',exact:true}).click();
    assert.equal(await genres.getByText('Pinned',{exact:true}).count(),0);
    await custom.getByRole('button',{name:'Pin Genres',exact:true}).click();
    await customize.click();
    await card('Netflix').press('Enter');
    await opened.getByRole('button',{name:'Festival film US',exact:true}).waitFor();
    assert.equal(await opened.locator('.tsugi-home-collection-panel-header small').innerText(),'Availability by JustWatch via TMDB');
    await assertOpenCatalogueSpacing();
    assert.equal(await opened.getByRole('button',{name:'Festival film BE',exact:true}).count(),0);
    await close();
    assert.deepEqual(await calls(['browse-catalog','catalog']),[]);
    console.log('PASS: three illustrated rows load only the clicked catalogue; provider region, Discover, genres, retry, keyboard close, pin/visibility and 390px verified.');
  }finally{await page.close();}
}
