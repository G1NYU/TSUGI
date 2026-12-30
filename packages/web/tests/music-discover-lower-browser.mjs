import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { openWorkspacePlayerSettings } from './music-settings-entry-browser.mjs';

export function installLowerDiscoverFixture() {
  const bridge = window.aiostreamsApp, listeners = new Set();
  const text = value => ({ runs:[{ text:value }] });
  const thumbnail = url => ({ musicThumbnailRenderer: { thumbnail: { thumbnails:[{url,width:384,height:384}] } } });
  const image=thumbnail('https://lh3.googleusercontent.com/lower-discover-fixture=w384-h384');
  const playlist = index => ({ musicTwoRowItemRenderer: {
    title:text('Mix programme ' + index), navigationEndpoint:{ browseEndpoint:{ browseId:'VLfixturelower' + index } }, thumbnailRenderer:index===2?thumbnail('https://lh3.googleusercontent.com/lower-discover-color-fixture=w384-h384'):image,
  } });
  const track = index => ({ musicResponsiveListItemRenderer:{
    playlistItemData:{ videoId:'testtrack' + String(index).padStart(2,'0') }, thumbnail:image,
    flexColumns:[{ musicResponsiveListItemFlexColumnRenderer:{ text:text('Easy track ' + index) } },
      { musicResponsiveListItemFlexColumnRenderer:{ text:text('Fixture artist') } }],
  } });
  const shelf = (name, contents) => ({ musicCarouselShelfRenderer: {
    header:{ musicCarouselShelfBasicHeaderRenderer:{ title:text(name) } }, contents,
  } });
  window.__tsugiLowerMoodRequests = [];
  window.__tsugiLowerMixRequests = [];
  window.aiostreamsApp = {
    ...bridge, youtubeMusicMoods:true,
    subscribe(listener) {
      listeners.add(listener);
      const release = bridge.subscribe(listener);
      return () => { listeners.delete(listener); release(); };
    },
    send(message) {
      if (message.type === 'youtube-music-request' && message.operation === 'browse' && /^VLfixturelower\d+$/.test(message.value)) {
        const index = Number(message.value.split('VLfixturelower')[1]);
        const data = [track(30+index),track(50+index)];
        const deliver = () => {
          for (const listener of listeners) listener({ type:'youtube-music-result', request:message.request, data, error:null });
        };
        window.__tsugiLowerMixRequests.push(index);
        if (index === 2) window.__tsugiReleaseSlowMix = deliver;
        else setTimeout(deliver,20);
        return;
      }
      if(message.type !== 'youtube-music-request' || !['home','mood-list','mood-page'].includes(message.operation)) return bridge.send(message);
      const { operation,value,request } = message;
      if(operation!=='home') window.__tsugiLowerMoodRequests.push({ operation,value });
      const genreNames=['African','Arabic','Autumn','Blues','Bollywood & Indian','Classical','Country & Americana','Dance & electronic','Decades','Hip-hop','Rock','Pop','Electronic','Latin','Indie','K-pop','Folk','Metal','Jazz'];
      const moodNames=['Chill music','Christmas','Commute','Energize','Feel good','Focus','Gaming','Party','Romance','Sad','Sleep','Happy'];
      const moodGroup={title:'Genres',items:genreNames.map((title,i)=>({
        title,token:'SAMPLEGENRE'+String(i+1).padStart(3,'0'),
      }))};
      const data = operation==='home' ? [shelf('Song mixes',Array.from({ length:12 },(_,i)=>playlist(i+1))),
        shelf('Take it easy',Array.from({ length:13 },(_,i)=>track(i+1)))] :
        operation==='mood-list' ? { groups:[{title:'Moods & moments',items:moodNames.map((title,i)=>({title,token:'SAMPLEMOOD'+i}))},moodGroup] } :
        { contents:{ singleColumnBrowseResultsRenderer:{ tabs:[{ tabRenderer:{ content:{ sectionListRenderer:{
          contents:[shelf('Selected genre playlists',[playlist(1),playlist(2)])],
        } } } }] } } };
      const deliver = (outcome = 'success') => {
        for(const listener of listeners) listener({ type:'youtube-music-result', request,
          data:outcome === 'empty' ? { groups:[] } : data,
          error:outcome === 'error' ? 'Fixture catalogue unavailable' : null });
      };
      const directoryAttempt = window.__tsugiLowerMoodRequests.filter(entry=>entry.operation==='mood-list').length;
      setTimeout(()=>deliver(operation==='mood-list'&&directoryAttempt===1?'error':
        operation==='mood-list'&&directoryAttempt===2?'empty':'success'),20);
    },
  };
}

// Read actual composited pixels behind real labels and caption glyphs, not just
// the declared CSS tint. Hide only their foreground ink for one screenshot.
async function brightDiscoverContrast(page,music,player=false){
  const paintedImage=player?null:(await page.screenshot({scale:'css',animations:'disabled'})).toString('base64');
  const targets=await music.evaluate((root,player)=>{
    const candidates=(player?[...root.querySelectorAll('.oto-mini-player :is(.tsugi-mini-title,.tsugi-mini-artist > *, .tsugi-mini-meta,.oto-timeline > span,.tsugi-mini-queue-count)'),...root.querySelectorAll('.oto-mini-player .tsugi-mini-player-grid :is(button:not(:disabled),summary) > svg')]:[...root.querySelectorAll('.oto-source-status > span,.oto-source-status > span strong,.oto-source-status button,.oto-breadcrumb > span'),
      ...root.querySelectorAll('.oto-workspace-shortcut:not(:disabled)'),
      ...document.querySelectorAll('[data-ui="window-controls"] button:not(:disabled)')]).filter(el=>el.getClientRects().length&&el.getBoundingClientRect().width>0&&el.getBoundingClientRect().height>0);
    return candidates.map((el,index)=>{
      const label=el.textContent.trim()||el.getAttribute('aria-label')||el.dataset.name||el.parentElement.getAttribute('aria-label')||'caption';
      const text=[...el.childNodes].find(node=>node.nodeType===Node.TEXT_NODE&&node.textContent.trim());
      const range=document.createRange();if(text)range.selectNodeContents(text);
      const rect=text?range.getBoundingClientRect():(el.querySelector('svg')??el).getBoundingClientRect();
      const points=[.2,.5,.8].map(f=>[Math.round(rect.left+rect.width*f),Math.round(rect.top+rect.height*.5)]);
      const color=getComputedStyle(el).color;
      const style=el.getAttribute('style');
      el.dataset.contrastFixture=String(index);el.style.setProperty('color','transparent','important');if(el instanceof SVGElement)el.style.setProperty('visibility','hidden','important');
      return {label,color,points,style,threshold:text?4.5:3,iconBox:!player&&!text?rect.toJSON():null};
    });
  },player);
  try {
    const image=(await page.screenshot({scale:'css',animations:'disabled'})).toString('base64');
    return await page.evaluate(async({targets,image,paintedImage})=>{
      const img=new Image();img.src='data:image/png;base64,'+image;await img.decode();
      const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(img,0,0);
      const paintedCanvas=document.createElement('canvas');paintedCanvas.width=img.width;paintedCanvas.height=img.height;
      const paintedCtx=paintedCanvas.getContext('2d',{willReadFrequently:true});
      if(paintedImage){const painted=new Image();painted.src='data:image/png;base64,'+paintedImage;await painted.decode();paintedCtx.drawImage(painted,0,0);}
      const colorCanvas=document.createElement('canvas');colorCanvas.width=colorCanvas.height=1;
      const colorCtx=colorCanvas.getContext('2d',{willReadFrequently:true});
      const lum=rgb=>rgb.slice(0,3).map(v=>{const x=v/255;return x<=.04045?x/12.92:Math.pow((x+.055)/1.055,2.4);})
        .reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
      return targets.map(({label,color,points,threshold,iconBox})=>{
        // Two-tone caption icons have a local contrasting edge, not a tinted
        // plate. Measure painted pixels against the identical hidden-ink frame.
        if(iconBox){
          const x=Math.floor(iconBox.x),y=Math.floor(iconBox.y),width=Math.ceil(iconBox.width),height=Math.ceil(iconBox.height);
          const base=ctx.getImageData(x,y,width,height).data,painted=paintedCtx.getImageData(x,y,width,height).data;
          const ratios=[];for(let i=0;i<base.length;i+=4){const a=lum([...base.slice(i,i+3)]),b=lum([...painted.slice(i,i+3)]);ratios.push((Math.max(a,b)+.05)/(Math.min(a,b)+.05));}
          // At least ten clearly contrasting pixels of each 15–16px glyph
          // must be visible, not merely a single outlier or disabled control.
          ratios.sort((a,b)=>b-a);return {label,threshold,min:ratios[9]??0};
        }
        colorCtx.clearRect(0,0,1,1);colorCtx.fillStyle=color;colorCtx.fillRect(0,0,1,1);
        const fg=[...colorCtx.getImageData(0,0,1,1).data];
        const contrasts=points.map(([x,y])=>{
          const bg=[...ctx.getImageData(x,y,1,1).data];
          const effective=fg.slice(0,3).map((value,i)=>value*fg[3]/255+bg[i]*(1-fg[3]/255));
          const l1=lum(effective),l2=lum(bg);
          return (Math.max(l1,l2)+.05)/(Math.min(l1,l2)+.05);
        });
        return {label,threshold,min:Math.min(...contrasts)};
      });
    },{targets,image,paintedImage});
  }finally{
    await page.evaluate(targets=>{for(const [index,target] of targets.entries()){
      const el=document.querySelector('[data-contrast-fixture="'+index+'"]');if(!el)continue;
      if(target.style===null)el.removeAttribute('style');else el.setAttribute('style',target.style);
      delete el.dataset.contrastFixture;
    }},targets);
  }
}

// Compare composited hero pixels against the very same wash with only the
// artwork hidden. This catches a visible seam even when CSS says "transparent".
async function discoverFeather(page,hero){
  const art=hero.locator('.oto-discover-hero-art'),img=art.locator('img');
  // Resizing across responsive breakpoints can temporarily detach or hide the
  // art while the actual renderer commits layout. Wait for the intended,
  // decoded image and two stable painted frames before sampling real pixels.
  await art.waitFor({state:'visible'});
  await img.waitFor({state:'visible'});
  await img.evaluate(async node=>{await node.decode();await document.fonts.ready;});
  const geometryHandle=await page.waitForFunction(()=>{
    const art=document.querySelector('[data-page="music"] .oto-discover-hero-art');
    const image=art?.querySelector('img');
    if(!art||!image||!art.isConnected||!image.isConnected)return false;
    const rect=el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};};
    const current={box:rect(art),image:rect(image)};
    if(current.box.width<=0||current.box.height<=0||current.image.width<=0||current.image.height<=0||!image.complete||!image.naturalWidth)return false;
    // The next animation frame must retain the exact geometry measured above.
    return new Promise(resolve=>requestAnimationFrame(()=>{
      if(!art.isConnected||!image.isConnected)return resolve(false);
      const next={box:rect(art),image:rect(image)};
      resolve(JSON.stringify(current)===JSON.stringify(next)?next:false);
    }));
  },null,{timeout:20000});
  const geometry=await geometryHandle.jsonValue();
  await geometryHandle.dispose();
  const {box,image}=geometry;
  assert.ok(box.width>0&&box.height>0&&image.width>0&&image.height>0,'real decoded artwork has stable positive dimensions');
  const shot=async()=>(await page.screenshot({scale:'css',animations:'disabled'})).toString('base64');
  const painted=await shot();
  let withoutImage,withoutArt;
  try{
    await img.evaluate(el=>el.style.visibility='hidden');
    withoutImage=await shot();
    await art.evaluate(el=>el.style.visibility='hidden');
    withoutArt=await shot();
  }finally{
    await img.evaluate(el=>el.style.removeProperty('visibility'));
    await art.evaluate(el=>el.style.removeProperty('visibility'));
  }
  return page.evaluate(async({box,image,painted,withoutImage,withoutArt})=>{
    async function pixels(value){
      const img=new Image();img.src='data:image/png;base64,'+value;await img.decode();
      const c=document.createElement('canvas');c.width=img.width;c.height=img.height;
      const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(img,0,0);return ctx;
    }
    const [full,noImage,noArt]=await Promise.all([painted,withoutImage,withoutArt].map(pixels));
    function diff(a,b,x,y){
      const x0=Math.round(x)-2,y0=Math.round(y)-2;
      const first=a.getImageData(x0,y0,5,5).data,second=b.getImageData(x0,y0,5,5).data;
      const values=[];for(let i=0;i<first.length;i+=4)values.push(Math.max(...[0,1,2].map(c=>Math.abs(first[i+c]-second[i+c]))));
      return values.sort((a,b)=>a-b)[12];
    }
    return {
      left:Math.max(...[.15,.25,.35].map(f=>diff(full,noImage,image.x+16,box.y+box.height*f))),
      bottom:Math.max(...[.65,.8,.93].map(f=>diff(full,noArt,box.x+box.width*f,box.y+box.height-16))),
      core:diff(full,noImage,box.x+box.width*.83,box.y+box.height*.25),
    };
  },{box,image,painted,withoutImage,withoutArt});
}

export async function verifyMusicDiscoverLowerBrowser({ browser,origin,installDesktopFixture,screenshotDir }) {
  const page = await browser.newPage({ viewport:{ width:1440,height:940 }, locale:'en-GB', reducedMotion:'reduce' });
  page.setDefaultTimeout(20_000);
  const yt = 'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
  const recent = [{ sourceId:yt, playedAt:123000, track:{ id:'abcdefghijk', title:'Recently heard', artist:'Desk artist',artworkURL:'https://lh3.googleusercontent.com/lower-discover-fixture=w384-h384' } },{ sourceId:yt, playedAt:122000, track:{ id:'abcdefghijl', title:'Earlier track', artist:'Desk artist' } }];
  const saturatedArt=await readFile(new URL('../public/design/oto/categories/dance.webp',import.meta.url));
  const errorMessages=[];
  page.on('pageerror',error=>errorMessages.push(error.message));
  try {
    await page.addInitScript({ content:`(${installDesktopFixture.toString()})();(${installLowerDiscoverFixture.toString()})();localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('music'));localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('aiostreams-desktop-music-remember-v1','true');localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:'${yt}',kind:'youtube-music',url:'https://music.youtube.com/'}]));localStorage.setItem('tsugi-recent-music-v1',JSON.stringify(${JSON.stringify(recent)}));` });
    await page.route('**/*', route=>{
      const url = route.request().url();
      if(url.includes('lower-discover-color-fixture')) return route.fulfill({contentType:'image/webp',headers:{'access-control-allow-origin':'*'},body:saturatedArt});
      if(url.includes('lower-discover-fixture')) return route.fulfill({ contentType:'image/svg+xml',headers:{'access-control-allow-origin':'*'},
        body:'<svg xmlns="http://www.w3.org/2000/svg" width="420" height="420" viewBox="0 0 42 42"><rect width="42" height="42" fill="#fff9f0"/><circle cx="23" cy="26" r="10" fill="#e0b48e"/><path d="M0 33l20-13 22 17v5H0Z" fill="#d2bb99"/></svg>' });
      return url.startsWith(origin+'/') ? route.continue() : route.abort();
    });
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    const music=page.locator('[data-page="music"]');
    const mood=music.getByRole('region',{name:'Moods & genres',exact:true});
    const recentSection=music.getByRole('region',{name:'Recently played',exact:true});
    const mixes=music.locator('.tsugi-catalog-lane').filter({ has:page.getByRole('heading',{name:'Song mixes',exact:true}) });
    const easy=music.locator('.tsugi-catalog-lane').filter({ has:page.getByRole('heading',{name:'Take it easy',exact:true}) });
    await mixes.waitFor();
    await easy.waitFor();
    const hero=music.getByRole('region',{name:'Featured music',exact:true});
    const heroTitle=hero.getByRole('heading',{name:'Mix programme 1',exact:true});
    await heroTitle.waitFor();
    await page.setViewportSize({width:1861,height:1096});
    await hero.locator('.oto-discover-banner-img').evaluate(img=>img.decode());
    await page.evaluate(()=>document.fonts.ready);
    const featured=music.locator('.oto-discover-pick-viewport');
    await featured.locator('.oto-discover-pick-target').last().waitFor({state:'attached'});
    assert.deepEqual(await featured.locator('.oto-discover-pick-copy strong').allTextContents(),Array.from({length:12},(_,i)=>'Mix programme '+(i+1)),'the featured row contains all twelve unique provider collections');
    const rowGeometry=await featured.evaluate(row=>{
      const r=row.getBoundingClientRect();const cards=[...row.querySelectorAll('.oto-discover-pick-art')].map(art=>art.getBoundingClientRect());
      const track=row.querySelector('.oto-discover-pick-grid').getBoundingClientRect();
      return {left:r.left,right:r.right,width:r.width,scrollWidth:row.scrollWidth,clientWidth:row.clientWidth,first:cards[0].left,
        trackWidth:track.width,viewportWidth:innerWidth,documentWidth:document.documentElement.scrollWidth,scrollbar:getComputedStyle(row).scrollbarWidth,
        visible:cards.filter(card=>card.right<=r.right+1).length,sameRow:cards.every(card=>Math.abs(card.top-cards[0].top)<1)};
    });
    assert.ok(rowGeometry.visible>=6&&rowGeometry.sameRow&&Math.abs(rowGeometry.first-rowGeometry.left)<1&&rowGeometry.scrollWidth>rowGeometry.clientWidth&&Math.abs(rowGeometry.trackWidth-rowGeometry.scrollWidth)<2&&rowGeometry.right<=rowGeometry.viewportWidth&&rowGeometry.documentWidth<=rowGeometry.viewportWidth+1&&rowGeometry.scrollbar==='none','Featured collections use the whole row and scroll internally to the rest without visible scrollbar or page overflow: '+JSON.stringify(rowGeometry));
    await featured.locator('.oto-discover-pick-target').last().focus();
    await page.waitForFunction(()=>document.querySelector('.oto-discover-pick-viewport').scrollLeft>0);
    await featured.evaluate(row=>row.scrollLeft=0);
    await page.evaluate(()=>document.activeElement?.blur?.());
    // Featured and ordinary collection lanes render the same cover response:
    // no painted card-size rectangle, no moving caption/hitbox, actual focus
    // and menu actions remain usable. Compare matching provider artwork.
    const featuredCard=featured.locator('.oto-discover-pick').first();
    const featuredTarget=featuredCard.locator('.oto-discover-pick-target');
    const featuredArt=featuredCard.locator('.oto-discover-pick-art');
    const featuredMore=featuredCard.locator('.oto-discover-pick-more');
    const ordinary=mixes.getByRole('button',{name:'Mix programme 1',exact:true});
    const ordinaryArt=ordinary.locator('.oto-discover-tile-cover');
    const coverPaint=el=>el.evaluate(node=>{const style=getComputedStyle(node);return {transform:style.transform,shadow:style.boxShadow};});
    const featuredPaint=()=>featuredTarget.evaluate(node=>{
      const rect=el=>{const r=el.getBoundingClientRect();return [r.x,r.y,r.width,r.height];};
      const root=node.closest('.oto-discover-pick');
      const style=getComputedStyle(node), art=getComputedStyle(node.querySelector('.oto-discover-pick-art'));
      return {color:style.backgroundColor,image:style.backgroundImage,shadow:style.boxShadow,
        box:rect(node),copy:rect(node.querySelector('.oto-discover-pick-copy')),root:rect(root),transform:art.transform,artShadow:art.boxShadow};
    });
    for(const width of [1861,440]){
      await page.setViewportSize({width,height:width===1861?1096:850});
      await page.emulateMedia({reducedMotion:'no-preference'});
      await page.mouse.move(2,2);
      await page.evaluate(()=>document.activeElement?.blur());
      await ordinary.scrollIntoViewIfNeeded();await ordinary.hover();
      await ordinaryArt.evaluate(async node=>{await Promise.allSettled(node.getAnimations().map(a=>a.finished));});
      const reference=await coverPaint(ordinaryArt);
      assert.equal(reference.transform,'matrix(1, 0, 0, 1, 0, -3)','ordinary collection cover lifts three pixels');
      assert.notEqual(reference.shadow,'none','ordinary collection has artwork-only elevation');
      await page.mouse.move(2,2);
      await featuredTarget.scrollIntoViewIfNeeded();
      const resting=await featuredPaint();
      await featuredTarget.hover();
      await featuredArt.evaluate(async node=>{await Promise.allSettled(node.getAnimations().map(a=>a.finished));});
      const hovered=await featuredPaint();
      assert.equal(hovered.color,'rgba(0, 0, 0, 0)','Featured card keeps background transparent on hover');
      assert.equal(hovered.image,'none');assert.equal(hovered.shadow,'none','no selection rectangle or shadow is painted under the caption');
      assert.deepEqual([hovered.box,hovered.copy,hovered.root],[resting.box,resting.copy,resting.root],'hover never moves the button, caption or neighboring hit geometry');
      assert.deepEqual({transform:hovered.transform,shadow:hovered.artShadow},reference,'Featured cover uses the exact ordinary collection response');
      await featuredMore.evaluate(async node=>{await Promise.allSettled(node.getAnimations().map(a=>a.finished));});
      assert.equal(await featuredMore.evaluate(el=>getComputedStyle(el).opacity),'1','hover still reveals the exact item overflow menu');
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'discover-featured-cover-hover-'+width+'.png')});
      await page.mouse.move(2,2);
      await page.keyboard.press('Tab');await featuredTarget.focus();
      assert.ok(await featuredTarget.evaluate(node=>node.matches(':focus-visible')&&getComputedStyle(node).outlineWidth==='2px'),'keyboard outline remains visible');
      assert.equal(await featuredTarget.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
      await featuredMore.press('Enter');
      const pickMenu=page.getByRole('menu').last();
      await pickMenu.waitFor();
      assert.ok(await pickMenu.getByRole('menuitem').count()>0,'the exact Featured collection actions remain reachable');
      await page.keyboard.press('Escape');await pickMenu.waitFor({state:'hidden'});
      await featuredMore.evaluate(async el=>{const deadline=performance.now()+3500;while(document.activeElement!==el&&performance.now()<deadline)await new Promise(r=>requestAnimationFrame(r));});
      assert.ok(await featuredMore.evaluate(el=>document.activeElement===el),'dismissal returns focus to the actual overflow button');
      await page.evaluate(()=>document.activeElement?.blur());
      await page.emulateMedia({reducedMotion:'reduce'});await featuredTarget.hover();
      assert.equal(await featuredArt.evaluate(el=>getComputedStyle(el).transform),'none','reduced motion keeps cover still');
      assert.equal(await featuredTarget.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)','no gray slab in reduced motion');
    }
    await page.setViewportSize({width:1861,height:1096});
    await page.mouse.move(2,2);await page.evaluate(()=>document.activeElement?.blur());
    console.log('PASS: Featured and ordinary collection hover parity, stationary hit area, no selection slab, keyboard and exact overflow actions at desktop/compact.');

    await hero.evaluate(node=>{for(let p=node.parentElement;p;p=p.parentElement){p.scrollTop=0;}});
    assert.equal(await recentSection.locator('.tsugi-recent-music-card').count(),2,'history is not padded with invented entries');
    const recentGeometry=await recentSection.locator('.tsugi-recent-music-grid').evaluate(row=>{const bounds=row.getBoundingClientRect(),cards=[...row.children].map(c=>c.getBoundingClientRect());return {left:bounds.left,right:bounds.right,first:cards[0].left,last:cards.at(-1).right,widths:cards.map(c=>c.width)};});
    assert.ok(Math.abs(recentGeometry.first-recentGeometry.left)<1&&Math.abs(recentGeometry.last-recentGeometry.right)<1&&Math.abs(recentGeometry.widths[0]-recentGeometry.widths[1])<1,'two real history items share the available row: '+JSON.stringify(recentGeometry));
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'discover-feather-1861.png'),animations:'disabled'});
    const assertFeather=async(label)=>{
      const feather=await discoverFeather(page,hero);
      console.log('Discover actual painted feather '+label+' '+JSON.stringify(feather));
      assert.ok(feather.left<=4&&feather.bottom<=4&&feather.core>45,'hero edges return gently to the actual wash while preserving sharp artwork: '+JSON.stringify(feather));
    };
    await assertFeather('editorial 1861');
    const originalRamp=await page.addStyleTag({content:'.oto-discover-hero-art{mask-image:linear-gradient(to top,transparent,#000 50%)!important}.oto-discover-hero-art img{mask-image:linear-gradient(to right,transparent,black 24%)!important}'});
    const oldFeather=await discoverFeather(page,hero);
    assert.ok(oldFeather.left>4&&oldFeather.bottom>4,'negative control: the previous visible ramps expose both edges '+JSON.stringify(oldFeather));
    await originalRamp.evaluate(style=>style.remove());
    for(const [width,height] of [[2048,1124],[440,850]]){
      await page.setViewportSize({width,height});
      await assertFeather('editorial '+width);
      if(width===440){
        const crumbs=(await brightDiscoverContrast(page,music)).filter(item=>['Music','Discover'].includes(item.label));
        assert.ok(crumbs.length===2&&crumbs.every(item=>item.min>=4.5),'compact bright artwork keeps breadcrumb readable '+JSON.stringify(crumbs));
      }
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'discover-feather-'+width+'.png'),animations:'disabled'});
    }
    await page.setViewportSize({width:1861,height:1096});
    await hero.getByRole('button',{name:'Feature Mix programme 2',exact:true}).click();
    await hero.getByRole('heading',{name:'Mix programme 2',exact:true}).waitFor();
    await hero.locator('img').evaluate(img=>img.decode());
    const saturated=await discoverFeather(page,hero);
    assert.ok(saturated.left<=4&&saturated.bottom<=4&&saturated.core>20,'saturated, detailed artwork also blends into the wash '+JSON.stringify(saturated));
    console.log('Discover actual painted feather saturated '+JSON.stringify(saturated));
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'discover-feather-saturated-1861.png'),animations:'disabled'});
    await hero.getByRole('button',{name:'Feature Mix programme 1',exact:true}).click();
    await heroTitle.waitFor();
    await hero.locator('img').evaluate(img=>img.decode());
    const bright=await brightDiscoverContrast(page,music);
    assert.ok(bright.length>=5&&bright.every(item=>item.min>=item.threshold), 'bright artwork preserves readable source and native caption controls: '+JSON.stringify(bright));
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'discover-bright-full-row-1861.png'),animations:'disabled'});
    console.log('PASS: bright Discover control contrast '+JSON.stringify(bright));
    // The caption glyphs must be readable without any radial artwork shade.
    assert.doesNotMatch(await hero.locator('.oto-discover-hero-art').evaluate(el=>getComputedStyle(el,'::after').backgroundImage),/radial-gradient/);
    const unprotected=await page.addStyleTag({content:":root :is(.oto-workspace-titlebar .tsugi-workspace-shortcut,[data-ui='window-controls'] button)>svg{filter:none!important}"});
    assert.ok((await brightDiscoverContrast(page,music)).some(item=>item.min<item.threshold),'negative control: bare bright art fails label or glyph contrast');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'discover-unprotected-bright-1861.png'),animations:'disabled'});
    await unprotected.evaluate(style=>style.remove());
    await page.setViewportSize({width:1440,height:940});
    await mood.getByText('YouTube Music couldn’t load this view.',{exact:true}).waitFor();
    const retry=mood.getByRole('button',{name:'Try again',exact:true});
    await retry.press('Enter');
    await mood.getByText('No categories are available right now.',{exact:true}).waitFor();
    assert.ok(await retry.evaluate(node=>document.activeElement===node),'empty directory leaves Retry focused');
    await retry.press('Enter');
    await mood.getByRole('button',{name:'Chill music',exact:true}).waitFor();
    await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==='Chill music');
    const directoryRequests=Array.from({length:3},()=>({operation:'mood-list',value:''}));
    await page.evaluate(()=>document.fonts.ready);
    const art = await mood.locator('.oto-mood-topic').evaluateAll(cards => cards.map(card => ({
      title:card.title, image:card.querySelector('img')?.getAttribute('src'),
      fallback:card.querySelector('.oto-category-label-art')?.textContent,
    })));
    const photoPaths = art.flatMap(({ image }) => image ? [image] : []);
    assert.equal(new Set(photoPaths).size, photoPaths.length, 'no photo is reused across mood and genre rows');
    for (const [title, name] of [
      ['Chill music','chill'],['Christmas','christmas'],['Commute','commute'],['Feel good','feel-good'],
      ['African','african'],['Arabic','arabic'],['Autumn','autumn'],['Bollywood & Indian','indian'],
      ['Dance & electronic','dance'],['Electronic','electronic'],
    ]) assert.equal(art.find(card=>card.title===title)?.image,'/design/oto/categories/'+name+'.webp');
    assert.ok(art.find(card=>card.title==='Happy')?.fallback,'a second matching title gets its own vector cover');

    assert.ok(await mood.evaluate(node=>node===node.parentElement.lastElementChild),'Moods & genres follows all shelves in both scroll and Tab order');
    for(const [width,height] of [[2560,1440],[2048,1124],[480,940],[440,900],[390,940]]) {
      await page.setViewportSize({width,height});
      const [copyBox,...sections]=await Promise.all([
        hero.locator('.oto-discover-hero-copy').boundingBox(),
        mood.boundingBox(),recentSection.boundingBox(),mixes.boundingBox(),easy.boundingBox(),
      ]);
      assert.ok(copyBox&&sections.every(box=>box&&Math.abs(box.x-copyBox.x)<1),
        'moods, recent plays and both shelves align with the hero at '+width);
      const actionRow=music.locator('.oto-source-status');
      const mix=actionRow.getByRole('button',{name:'Make me a mix',exact:true});
      const refresh=actionRow.getByRole('button',{name:'Refresh music',exact:true});
      const [mixBox,refreshBox]=await Promise.all([mix.boundingBox(),refresh.boundingBox()]);
      assert.ok(mixBox&&refreshBox&&Math.abs(mixBox.y-refreshBox.y)<1&&
        refreshBox.x-(mixBox.x+mixBox.width)>=6&&refreshBox.x-(mixBox.x+mixBox.width)<=12,
        'Mix and Refresh sit side by side at '+width);
      assert.equal(await music.locator('.oto-topbar').getByRole('button',{name:'Make me a mix'}).count(),0);
      if(screenshotDir&&(width===2048||width===440)) {
        await actionRow.evaluate(node=>node.scrollIntoView({block:'center',behavior:'instant'}));
        await page.screenshot({path:join(screenshotDir,'Discover-Mix-Refresh-'+width+'.png')});
        await mix.press('Enter');
        const dialog=page.getByRole('dialog',{name:'Make me a mix',exact:true});
        await dialog.waitFor();
        await dialog.getByRole('button',{name:'Close',exact:true}).click();
        await dialog.waitFor({state:'hidden'});
      }
      const featuredCover=await music.locator('.oto-discover-pick-art').first().evaluate(img=>{const r=img.getBoundingClientRect();return {width:r.width,height:r.height,fit:getComputedStyle(img).objectFit};});
      assert.ok(featuredCover.width>=(width>=2048?140:82)&&Math.abs(featuredCover.width-featuredCover.height)<1&&featuredCover.fit==='contain','Featured collection preserves the complete square cover at '+width);
      const minCover=width===2048?256:144;
      for(const row of [mixes,easy]) {
        const cover=await row.locator('.oto-discover-tile-cover').first().boundingBox();
        const lane=await row.locator('[data-discover-scroll="covers"]').boundingBox();
        assert.ok(cover&&lane&&cover.width>=minCover&&cover.width<=lane.width&&Math.abs(cover.width-cover.height)<2,
          'Larger square covers fit within each independently scrollable lane at '+width+': '+JSON.stringify(cover));
        const geometry=await row.evaluate(section=>{
          const lane=section.querySelector('[data-discover-scroll="covers"]');
          const track=lane.firstElementChild;
          const header=section.querySelector('.oto-discover-lane-header :is(h3,h4,h5)').getBoundingClientRect();
          const first=track.firstElementChild.querySelector('.oto-discover-tile-cover').getBoundingClientRect();
          const last=track.lastElementChild.getBoundingClientRect();
          const viewport=lane.getBoundingClientRect();
          const tail=parseFloat(getComputedStyle(track).paddingInlineEnd);
          return {header:header.left,first:first.left+lane.scrollLeft,scrollWidth:lane.scrollWidth,
            expected:Math.max(lane.clientWidth,last.right-viewport.left+lane.scrollLeft+tail)};
        });
        assert.ok(Math.abs(geometry.first-geometry.header)<1 && Math.abs(geometry.first-copyBox.x)<1,
          'First cover aligns to shelf heading and hero at '+width+': '+JSON.stringify(geometry));
        assert.ok(Math.abs(geometry.scrollWidth-geometry.expected)<2,
          'Scroll extent follows the actual last tile, not natural image dimensions at '+width+': '+JSON.stringify(geometry));
      }
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Larger covers do not introduce page overflow at '+width);
      if(screenshotDir&&(width===2048||width===440)) {
        await mixes.evaluate(node=>node.scrollIntoView({block:'center',behavior:'instant'}));
        await mixes.locator('.oto-discover-tile-cover img').first().evaluate(img=>img.decode());
        await page.screenshot({path:join(screenshotDir,'discover-bigger-covers-'+width+'.png')});
        if(width===2048) {
          await mood.evaluate(node=>node.scrollIntoView({block:'end',behavior:'instant'}));
          await page.screenshot({path:join(screenshotDir,'discover-moods-at-bottom-2048.png')});
        }
      }
      const ink=await heroTitle.evaluate(node=>{
        // An empty inline block reports the real baseline; Canvas reports
        // the font's painted descender rather than the text selection box.
        const probe=document.createElement('span');
        probe.style.cssText='display:inline-block;width:0;height:0;padding:0;margin:0;border:0;vertical-align:baseline';
        node.append(probe);
        try {
          const box=node.getBoundingClientRect(), baseline=probe.getBoundingClientRect().top;
          const style=getComputedStyle(node);
          const context=document.createElement('canvas').getContext('2d');
          context.font=`${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          const descent=context.measureText('gypq').actualBoundingBoxDescent;
          const byline=node.nextElementSibling.getBoundingClientRect();
          return {clearance:box.bottom-baseline-descent,gap:byline.top-box.bottom,
            lines:(box.height-parseFloat(style.paddingBlockEnd))/parseFloat(style.lineHeight),clamp:style.webkitLineClamp};
        } finally { probe.remove(); }
      });
      assert.ok(ink.clearance>=1&&ink.gap>=0&&ink.lines<=2.01&&ink.clamp==='2',
        'Discover title keeps the complete descender and its existing two-line limit at '+width+': '+JSON.stringify(ink));
    }
    await page.setViewportSize({width:1440,height:940});
    const loads=()=>page.evaluate(()=>window.__readerFixture.nativeMessages.filter(msg=>msg.type==='music-audio-load').length);
    assert.equal(await loads(),0,'Discovery must not start playback');
    const moods=mood.getByRole('region',{name:'Moods & moments',exact:true});
    const genres=mood.getByRole('region',{name:'Genres',exact:true});
    const first=moods.getByRole('button',{name:'Chill music',exact:true});
    const sad=moods.getByRole('button',{name:'Sad',exact:true});
    const genreViewport=genres.locator('[data-discover-scroll]');
    const jazz=genres.getByRole('button',{name:'Jazz',exact:true});
    await first.waitFor();
    assert.equal(await genres.locator('.oto-mood-topic').count(),19,'all provider genres are available without expanding');
    assert.equal(await mood.getByRole('button',{name:/Show more|Show less|Browse moods & genres/}).count(),0);
    assert.deepEqual(await page.evaluate(()=>window.__tsugiLowerMoodRequests),directoryRequests);
    for(const [width,height] of [[2560,1440],[2048,1124],[440,900]]) {
      await page.setViewportSize({width,height});
      const regular=easy.locator('.oto-discover-tile-cover').first();
      for(const [card,art] of [[first,'chill.webp'],[sad,'sad.webp'],[jazz,'jazz.webp']]) {
        const cover=card.locator('.oto-discover-tile-cover');
        const [box,standard]=await Promise.all([cover.boundingBox(),regular.boundingBox()]);
        assert.ok(box&&standard&&Math.abs(box.width-standard.width)<1&&Math.abs(box.height-standard.height)<1,
          'category artwork matches album-cover size at '+width);
        await card.scrollIntoViewIfNeeded();
        const image=cover.locator('img');
        assert.ok((await image.getAttribute('src')).endsWith('/'+art),'category selects its thematic cover');
        // The lazy request can still be queued after the carousel scroll settles.
        const imageHandle=await image.elementHandle();
        await page.waitForFunction(img=>img.complete&&img.currentSrc,imageHandle)
          .catch(error=>{throw new Error(art+' did not finish loading at '+width,{cause:error});});
        const resolution=await image.evaluate(async img=>{
          await img.decode().catch(error=>{throw new Error(img.currentSrc+' could not be decoded',{cause:error});});
          const box=img.getBoundingClientRect();
          return {pixels:Math.min(img.naturalWidth,img.naturalHeight),tile:Math.max(box.width,box.height),
            filter:getComputedStyle(img).filter};
        });
        assert.ok(resolution.pixels>=2*resolution.tile&&resolution.filter==='none',
          art+' paints a sharp 2× cover at '+width+': '+JSON.stringify(resolution));
      }
      await genreViewport.evaluate(node=>{ node.scrollLeft=0; });
      await moods.locator('[data-discover-scroll]').evaluate(node=>{ node.scrollLeft=0; });
      if(screenshotDir) {
        await mood.evaluate(node=>node.scrollIntoView({block:'end',behavior:'instant'}));
        await mood.locator('img').evaluateAll(async images=>{
          await Promise.all(images.filter(img=>{
            const box=img.getBoundingClientRect();
            const lane=img.closest('[data-discover-scroll]').getBoundingClientRect();
            return box.right>lane.left&&box.left<lane.right&&box.bottom>0&&box.top<innerHeight;
          }).map(img=>img.decode()));
        });
        await page.screenshot({path:join(screenshotDir,'Discover-category-cards-'+width+'.png')});
      }
    }
    await jazz.press('Enter');
    assert.equal(await jazz.getAttribute('aria-pressed'),'true');
    await mood.getByRole('heading',{name:'Selected genre playlists',exact:true}).waitFor();
    await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==='Jazz');
    await mood.getByRole('button',{name:'Back to moods & genres',exact:true}).click();
    await page.waitForFunction(()=>document.activeElement?.closest('.oto-mood-topic')?.textContent?.trim()==='Jazz');
    assert.deepEqual(await page.evaluate(()=>window.__tsugiLowerMoodRequests),[
      ...directoryRequests,{operation:'mood-page',value:'SAMPLEGENRE019'},
    ]);
    assert.equal(await loads(),0,'Automatically loading and browsing categories does not start music');
    await page.setViewportSize({width:1440,height:940});

    const lane=easy.locator('[data-discover-scroll]');
    const forward=easy.getByRole('button',{name:'Scroll forward',exact:true});
    const back=easy.getByRole('button',{name:'Scroll back',exact:true});
    const cover=easy.locator('.oto-discover-tile-cover').first();
    const overlay=cover.locator('.oto-discover-tile-play');
    await cover.locator('img').waitFor();
    await page.waitForFunction(()=>document.querySelector('.tsugi-catalog-lane:has(h3) img')?.naturalWidth>0);
    assert.equal(await mixes.locator('button.oto-discover-collection-play').count(),12,'Provider-owned playlist cards have independent Play buttons');
    assert.ok(await mixes.locator('.oto-discover-tile-group').first().evaluate(tile=>{
      const cover=tile.querySelector('.oto-discover-tile-cover').getBoundingClientRect();
      const play=tile.querySelector('.oto-discover-collection-play').getBoundingClientRect();
      return Math.abs(tile.getBoundingClientRect().width-cover.width)<2 &&
        Math.abs(cover.width-cover.height)<2 && play.right<=cover.right && play.bottom<=cover.bottom;
    }),'Collection Play stays inside the full-size square artwork');
    assert.equal(await easy.locator('.oto-discover-tile-play').count(),13,'Direct tracks have overlay affordances');
    const mixesViewport=mixes.locator('[data-discover-scroll="covers"]');
    const mixesId=await mixesViewport.getAttribute('id');
    const mixesForward=mixes.getByRole('button',{name:'Scroll forward',exact:true});
    const mixesBack=mixes.getByRole('button',{name:'Scroll back',exact:true});
    const settledOffset=viewport=>viewport.evaluate(node=>new Promise(resolve=>{
      let offset=node.scrollLeft, stable=0;
      const read=()=>{
        const next=node.scrollLeft;
        stable=next===offset ? stable+1 : 0;
        offset=next;
        if(stable>=6) resolve(offset); else requestAnimationFrame(read);
      };
      requestAnimationFrame(read);
    }));
    const waitForBeginning=async (viewport,backButton)=>{
      const id=await viewport.getAttribute('id');
      assert.ok(id);
      assert.equal(await backButton.getAttribute('aria-controls'),id,'Each control owns its own shelf');
      // Scrolling can finish before React publishes the scroll event's new edge state.
      await page.waitForFunction(id=>{
        const node=document.getElementById(id);
        const back=node?.previousElementSibling?.querySelector('button[aria-label="Scroll back"]');
        return node?.scrollLeft<=2 && node.dataset.laneAfter==='true' && back?.getAttribute('aria-disabled')==='true';
      },id);
    };
    await mixesForward.waitFor();
    await waitForBeginning(mixesViewport,mixesBack);
    await waitForBeginning(lane,back);
    assert.notEqual(await mixesViewport.evaluate(node=>getComputedStyle(node).maskImage),'none');
    for (const viewport of [mixesViewport,lane,genreViewport]) {
      assert.equal(await viewport.evaluate(node=>getComputedStyle(node).scrollbarWidth),'none','Discover hides the visual scrollbar only');
      assert.equal(await viewport.evaluate(node=>getComputedStyle(node).overflowX),'auto','Discover still uses native horizontal scrolling');
    }
    for (const reducedMotion of ['reduce','no-preference']) {
      await page.emulateMedia({reducedMotion});
      await mixesViewport.press('ArrowRight');
      await page.waitForFunction(id=>document.getElementById(id)?.scrollLeft>2,mixesId);
      await mixesBack.click();
      await waitForBeginning(mixesViewport,mixesBack);
      assert.ok(await settledOffset(mixesViewport)<=2,'Back remains at the edge when it interrupts a keyboard scroll');
    }
    await page.emulateMedia({reducedMotion:'reduce'});
    await mixesForward.press('Enter');
    await page.waitForFunction(id=>{
      const node=document.getElementById(id);
      return node?.scrollLeft>0 && node.previousElementSibling?.querySelector('button[aria-label="Scroll back"]')?.getAttribute('aria-disabled')==='false';
    },await mixesViewport.getAttribute('id'));
    assert.equal(await lane.evaluate(node=>node.scrollLeft),0,'Moving Song mixes does not scroll Take it easy');
    await mixesBack.click();
    await waitForBeginning(mixesViewport,mixesBack);
    assert.equal(await mixesBack.getAttribute('aria-disabled'),'true','Song mixes stays at its own beginning');
    for(const width of [1440,768,480]){
      await page.setViewportSize({width,height:940});
      await easy.scrollIntoViewIfNeeded();
      const bounds=await lane.evaluate(node=>{const box=node.getBoundingClientRect();return {left:box.left,right:box.right,edge:innerWidth,scrollWidth:document.documentElement.scrollWidth};});
      assert.ok(bounds.left>=-1&&bounds.right<=bounds.edge+1&&bounds.scrollWidth<=bounds.edge+1,'No viewport-level clipping at '+width);
      assert.ok(await genres.locator('[data-discover-scroll]').evaluate(node=>new Set(Array.from(node.querySelectorAll('button'),child=>Math.round(child.getBoundingClientRect().top))).size===1),'Genres must stay one visual row');
      assert.ok(await cover.evaluate(node=>Math.abs(node.getBoundingClientRect().width-node.getBoundingClientRect().height)<2),'Cover tile stays square');
      await forward.waitFor();
      await waitForBeginning(lane,back);
      assert.notEqual(await lane.evaluate(node=>getComputedStyle(node).maskImage),'none');
      assert.equal(await back.getAttribute('aria-disabled'),'true');
      await forward.focus();
      for(let clicks=0;clicks<13&&await forward.getAttribute('aria-disabled')!=='true';clicks++){
        const prior=await lane.evaluate(node=>node.scrollLeft);
        await forward.press('Enter');
        await page.waitForFunction(({id,before})=>{
          const node=document.getElementById(id);
          if (!node || node.scrollLeft<=before) return false;
          const remaining=node.scrollWidth-node.clientWidth-node.scrollLeft;
          return (remaining>2)===(node.dataset.laneAfter==='true');
        },{id:await lane.getAttribute('id'),before:prior});
      }
      assert.equal(await forward.getAttribute('aria-disabled'),'true','At end the forward action is inactive');
      const end=await lane.evaluate(node=>{
        const last=node.firstElementChild.lastElementChild.getBoundingClientRect(), viewport=node.getBoundingClientRect();
        return {offset:node.scrollLeft,remaining:node.scrollWidth-node.clientWidth-node.scrollLeft,last:last.right,
          expected:viewport.right-parseFloat(getComputedStyle(node.firstElementChild).paddingInlineEnd)};
      });
      assert.ok(end.remaining<=2&&Math.abs(end.last-end.expected)<2,
        'At the scroll limit the final card meets the trailing focus gutter, without phantom blank space: '+JSON.stringify(end));
      assert.equal(await lane.getAttribute('data-lane-after'),null,'Last card is no longer faded');
      assert.equal(await lane.evaluate(node=>getComputedStyle(node).maskImage),'none');
      assert.equal(await forward.evaluate(node=>node===document.activeElement),true,'Keyboard focus stays in carousel controls at the edge');
      if(screenshotDir) await page.screenshot({path:join(screenshotDir,'discover-lower-'+width+'.png')});
      for(let clicks=0;clicks<13&&await back.getAttribute('aria-disabled')!=='true';clicks++){
        const prior=await lane.evaluate(node=>node.scrollLeft);
        await back.click();
        await page.waitForFunction(({id,before})=>{
          const node=document.getElementById(id);
          const control=node?.previousElementSibling?.querySelector('button[aria-label="Scroll back"]');
          return node?.scrollLeft<before && (node.scrollLeft<=2)===(control?.getAttribute('aria-disabled')==='true');
        },{id:await lane.getAttribute('id'),before:prior});
      }
      await waitForBeginning(lane,back);
    }
    await page.setViewportSize({width:1440,height:940});
    await mixesViewport.hover();
    const wheelStart=await settledOffset(mixesViewport);
    await page.mouse.wheel(250,0);
    await page.waitForFunction(({id,before})=>document.getElementById(id)?.scrollLeft>before+2,{id:mixesId,before:wheelStart});
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.emulateMedia({reducedMotion:'reduce'});
    await first.hover();
    assert.equal(await first.locator('.oto-discover-tile-cover').evaluate(node=>getComputedStyle(node).transform),'none','Reduced motion disables category lift');
    const easyTrack=easy.getByRole('button',{name:/Easy track 1 Fixture artist/});
    await easyTrack.hover();
    assert.equal(await overlay.evaluate(node=>getComputedStyle(node).opacity),'1','Track overlay visible on pointer hover');
    assert.equal(await cover.evaluate(node=>getComputedStyle(node).transform),'none','Reduced Motion disables lift');
    if(screenshotDir) await page.screenshot({path:join(screenshotDir,'discover-lower-track-hover.png')});
    await mixes.getByRole('button',{name:'Mix programme 1',exact:true}).click();
    const collection=music.locator('[data-ui="music-collection-workspace"]');
    await collection.getByRole('heading',{name:'Mix programme 1',exact:true}).waitFor();
    assert.equal(await loads(),0,'Playlist opens its provider collection without starting playback');
    await collection.getByRole('button',{name:'Back to music',exact:true}).click();
    const slowMix=mixes.getByRole('button',{name:'Play Mix programme 2',exact:true});
    const playMix=mixes.getByRole('button',{name:'Play Mix programme 3',exact:true});
    await slowMix.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>window.__tsugiLowerMixRequests.includes(2));
    assert.equal(await slowMix.getAttribute('aria-busy'),'true');
    assert.equal(await loads(),0,'Loading a playlist does not change the active queue yet');
    await playMix.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>window.__readerFixture.nativeMessages.some(msg=>msg.type==='music-audio-load'));
    assert.equal(await collection.count(),0,'Independent Play does not open the collection view');
    await music.getByText('Easy track 33',{exact:true}).first().waitFor();
    assert.equal(await loads(),1,'The selected mix starts its first provider-owned track');
    await page.evaluate(()=>window.__tsugiReleaseSlowMix());
    assert.equal(await loads(),1,'A superseded collection response cannot start another track');
    await easyTrack.click();
    await page.waitForFunction(()=>window.__readerFixture.nativeMessages.filter(msg=>msg.type==='music-audio-load').length===2);
    assert.equal(await loads(),2,'A real track uses the native player');
    await recentSection.getByRole('button',{name:/Recently heard/}).click();
    await page.waitForFunction(()=>window.__readerFixture.nativeMessages.filter(msg=>msg.type==='music-audio-load').length===3);
    assert.equal(await recentSection.getByRole('button',{name:/Recently heard/}).getAttribute('data-playing'),'true');
    await page.setViewportSize({width:1861,height:1096});
    await hero.getByRole('button',{name:'Now playing slide',exact:true}).click();
    await hero.locator('.oto-discover-playing-art').evaluate(img=>img.decode());
    await hero.evaluate(node=>{for(let p=node.parentElement;p;p=p.parentElement){p.scrollTop=0;}});
    await page.mouse.move(0,0);
    await assertFeather('playing 1861');
    const playingBright=await brightDiscoverContrast(page,music);
    assert.ok(playingBright.length>=8&&playingBright.every(item=>item.min>=item.threshold),'bright current cover protects also the enabled Music toolbar and caption: '+JSON.stringify(playingBright));
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'discover-bright-playing-1861.png'),animations:'disabled'});
    console.log('PASS: bright playing-cover control contrast '+JSON.stringify(playingBright));
    const assertPlayerContrast=async(label)=>{
      const contrast=await brightDiscoverContrast(page,music,true);
      assert.ok(contrast.length>=12&&contrast.every(item=>item.min>=item.threshold),label+': bright cover and shelf behind player: '+JSON.stringify(contrast));
      console.log('PASS: '+label+' '+JSON.stringify(contrast));
    };
    await assertPlayerContrast('Standard mini-player');
    const sheet=await openWorkspacePlayerSettings(music);
    await sheet.getByRole('button',{name:'Apply Frosted Glass',exact:true}).click();
    await sheet.getByRole('button',{name:'Close',exact:true}).click();
    await sheet.waitFor({state:'hidden'});
    await music.locator('.oto-mini-player[data-player-surface="frosted"]').waitFor();
    await page.mouse.move(0,0);
    await assertPlayerContrast('Frosted mini-player');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'discover-bright-frosted-player-1861.png'),animations:'disabled'});
    assert.deepEqual(errorMessages,[]);
    console.log('PASS: lower Discover automatically loads themed, album-sized category cards, native and keyboard scroll without bars, and playback/navigation at wide and compact widths.');
  } finally { await page.close(); }
}
