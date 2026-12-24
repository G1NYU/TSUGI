import assert from 'node:assert/strict';
import { join } from 'node:path';
import { openWorkspacePlayerSettings } from './music-settings-entry-browser.mjs';
import { choosePlayerSetting } from './player-setting-choice-browser.mjs';
import { assertPaintedFrost } from './music-mini-frost-browser.mjs';

export async function assertFrostedHandles(surface, samplePixels=false) {
  await surface.page().mouse.move(2,2);
  const key=surface.locator('[data-transport-theme="frosted"] [data-transport-action="toggle"]');
  const head=surface.locator('[data-seek-style="frosted"] .tsugi-seek-material-head');
  const range=surface.getByRole('slider',{name:'Volume',exact:true});
  const material=locator=>locator.evaluate(el=>{
    const css=getComputedStyle(el);
    return [css.backgroundColor,css.backgroundImage,css.borderTopColor,css.boxShadow];
  });
  assert.deepEqual(await material(head),await material(key),'seek capsule uses the exact pause-key material');
  const seam=await head.evaluate(el=>{
    const ink=el.closest('.tsugi-theme-seek-ink'),seeker=ink.parentElement;
    const h=el.getBoundingClientRect(),i=ink.getBoundingClientRect(),s=seeker.getBoundingClientRect();
    const fill=ink.querySelector('.tsugi-seek-material-fill').getBoundingClientRect();
    return {width:h.width,halfGap:i.left-s.left,centerDelta:Math.abs(fill.right-(h.left+h.width/2))};
  });
  assert.ok(Math.abs(seam.halfGap-seam.width/2)<.6&&seam.centerDelta<.6,'rail gap and capsule share exactly one width: '+JSON.stringify(seam));
  const cap=await range.evaluate(el=>{
    const css=getComputedStyle(el);
    return {width:parseFloat(css.getPropertyValue('--frosted-cap-width')),height:parseFloat(css.getPropertyValue('--frosted-cap-height')),hit:el.getBoundingClientRect().height,graduations:css.backgroundImage};
  });
  assert.deepEqual([cap.width,cap.height],[14,20]);
  assert.ok(cap.hit>=36,'small cap does not reduce slider hit area');
  assert.equal(cap.graduations,'none','no volume graduation marks');
  if(!samplePixels)return;
  // Actual raster evidence: the small native thumb and capsule must transmit
  // a changed underlay, not mix the tint with an opaque surface token.
  async function checkPaint(target,underlay,kind) {
    const saved=await underlay.getAttribute('style');
    try {
      const pixels=[];
      for(const color of ['rgb(18,30,40)','rgb(150,90,50)']){
        await underlay.evaluate((el,color)=>el.style.setProperty('background-color',color,'important'),color);
        const png=await target.screenshot({animations:'disabled'});
        const sample=await target.evaluate(async (el,{encoded,kind})=>{
          const img=new Image();img.src='data:image/png;base64,'+encoded;await img.decode();
          const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;
          const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);
          const ratio=kind==='volume'?(getComputedStyle(el).direction==='rtl'?1-Number(el.value):Number(el.value)):0;
          const x=kind==='volume'?Math.round(7+(img.width-14)*ratio):Math.round(img.width/2);
          const y=kind==='volume'?Math.floor(img.height/2):4;
          const sample=(x,y)=>Array.from(ctx.getImageData(x,y,1,1).data).slice(0,3);
          return kind==='seek'?[sample(x,y),sample(3,Math.floor(img.height/2)),sample(img.width-4,Math.floor(img.height/2))]:[sample(x,y)];
        },{encoded:png.toString('base64'),kind});
        pixels.push(sample);
      }
      console.log('Frosted '+kind+' pixel transmission',pixels);
      assert.ok(pixels[1].every((pixel,index)=>pixel[0]-pixels[0][index][0]>=70),kind+' transmits the background at the center and inner edges (no rail underneath): '+JSON.stringify(pixels));
    }finally{
      await underlay.evaluate((el,saved)=>saved===null?el.removeAttribute('style'):el.setAttribute('style',saved),saved);
    }
  }
  await checkPaint(head,surface.locator('[data-seek-style="frosted"]'),'seek');
  if(samplePixels==='seek')return;
  await checkPaint(range,range,'volume');
  // Exercise native thumb positions at both endpoints plus RTL without
  // emitting playback commands. The actual controls are exercised below.
  const baseline=await range.evaluate(el=>({value:el.value,style:el.getAttribute('style'),dir:el.getAttribute('dir')}));
  try {
    for(const [ratio,direction] of [[0,'ltr'],[1,'ltr'],[.5,'rtl']]){
      await range.evaluate((el,{ratio,direction})=>{
        el.value=String(ratio);el.setAttribute('dir',direction);
        el.style.setProperty('--tsugi-level',ratio*100+'%');
        el.style.setProperty('--tsugi-level-ratio',ratio);
      },{ratio,direction});
      await checkPaint(range,range,'volume');
    }
  }finally{
    await range.evaluate((el,baseline)=>{
      el.value=baseline.value;
      for(const field of ['style','dir'])baseline[field]===null?el.removeAttribute(field):el.setAttribute(field,baseline[field]);
    },baseline);
  }
}

export async function verifyFrostedPlayerBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  const page=await browser.newPage({viewport:{width:2048,height:1124},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(15000);
  const title='Frosted Glass fixture';
  try {
    await page.addInitScript({content:'('+installDesktopFixture.toString()+')(true,'+JSON.stringify(title)+');'+`
      localStorage.setItem('tsugi-startup-area-v1','"music"');
      localStorage.setItem('tsugi-onboarding-complete-v1','true');
      localStorage.setItem('tsugi.landscape.local-only','true');
      localStorage.setItem('aiostreams-desktop-music-remember-v1','true');
      localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9',kind:'youtube-music',url:'https://music.youtube.com/'}]));
      localStorage.setItem('tsugi-player-visuals-v1',JSON.stringify({transportTheme:'inkline',seekTheme:'regular'}));
    `});
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin===origin)return route.continue();
      if(url.hostname==='lh3.googleusercontent.com')return route.fulfill({contentType:'image/svg+xml',headers:{'access-control-allow-origin':'*'},body:'<svg xmlns="http://www.w3.org/2000/svg" width="544" height="544"><defs><linearGradient id="a" x2="1" y2="1"><stop stop-color="#41666b"/><stop offset="1" stop-color="#ca995c"/></linearGradient></defs><rect width="544" height="544" fill="url(#a)"/><circle cx="340" cy="210" r="115" fill="#d2bbb2"/><path d="M0 500 190 210 350 420 450 130 544 500Z" fill="#675269"/></svg>'});
      return route.abort();
    });
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    const music=page.locator('[data-page="music"]');
    await music.getByRole('region',{name:'Featured music',exact:true}).getByRole('button',{name:'Play',exact:true}).click();
    const mini=music.getByRole('region',{name:'Music player',exact:true});
    await mini.getByRole('button',{name:'Pause',exact:true}).waitFor();
    assert.equal(await mini.getAttribute('data-player-surface'),null,'existing mini-player unchanged until selected');
    const sheet=await openWorkspacePlayerSettings(music);
    await sheet.getByRole('button',{name:'Apply Frosted Glass',exact:true}).click();
    for(const name of ['Floating player material','Transport theme','Seek bar theme','Volume control theme']){
      assert.equal(await sheet.getByRole('combobox',{name,exact:true}).getAttribute('data-value'),'frosted');
    }
    await choosePlayerSetting(sheet.getByRole('combobox',{name:'Volume control theme',exact:true}),'standard');
    assert.equal(await sheet.getByRole('combobox',{name:'Transport theme',exact:true}).getAttribute('data-value'),'frosted');
    await choosePlayerSetting(sheet.getByRole('combobox',{name:'Volume control theme',exact:true}),'frosted');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'frosted-settings-2048.png'),animations:'disabled'});
    await sheet.getByRole('button',{name:'Close',exact:true}).click();
    await sheet.waitFor({state:'hidden'});
    const bank=mini.locator('[data-transport-theme="frosted"]');
    await bank.waitFor();
    const preset=await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-player-visuals-v1')));
    for(const key of ['surfaceTheme','transportTheme','seekTheme','volumeTheme'])assert.equal(preset[key],'frosted');
    const loads=await page.evaluate(()=>window.__readerFixture.nativeMessages.filter(msg=>msg.type==='music-audio-load').length);
    for(const width of [2048,2560,440,390]){
      await page.setViewportSize({width,height:width===2048?1124:width===2560?1440:850});
      await page.waitForTimeout(140);
      const geometry=await mini.evaluate(el=>{
        const rect=selector=>el.querySelector(selector).getBoundingClientRect().toJSON();
        const panel=el.getBoundingClientRect().toJSON(),track=rect('.tsugi-mini-track'),cover=rect('.tsugi-mini-art-trigger'),tools=rect('.tsugi-mini-tools'),bank=rect('.tsugi-themed-transport-bank'),seek=rect('.oto-timeline'),expand=rect('.oto-mini-expand');
        const control=el.querySelector('[data-transport-action="toggle"]');
        const material=getComputedStyle(el,'::before');
        return {panel,track,cover,tools,bank,seek,expand,main:control.getBoundingClientRect().toJSON(),
          backdrop:material.backdropFilter,radius:getComputedStyle(el).borderTopLeftRadius,
          overflow:el.scrollWidth>el.clientWidth+1,visibleTools:[...el.querySelectorAll('.tsugi-mini-tools > button,.tsugi-mini-tools > details > summary,.tsugi-mini-tools .tsugi-mini-volume button,.tsugi-mini-tools .tsugi-mini-volume input')].filter(n=>n.getClientRects().length).map(n=>n.getBoundingClientRect().toJSON())};
      });
      console.log('Frosted player geometry at',width,JSON.stringify(geometry));
      assert.ok(geometry.panel.x>=0&&geometry.panel.right<=width+1&&!geometry.overflow,'panel stays inside viewport');
      assert.ok(geometry.panel.right-geometry.expand.right>=8,'expand clear of right edge');
      assert.ok(geometry.track.bottom<=geometry.bank.top&&geometry.bank.bottom<=geometry.seek.top,'three distinct ordered rows');
      assert.ok(Math.abs((geometry.bank.left+geometry.bank.right)/2-(geometry.panel.left+geometry.panel.right)/2)<=2,'transport centered across full panel');
      assert.ok(Math.abs((geometry.seek.left+geometry.seek.right)/2-(geometry.panel.left+geometry.panel.right)/2)<=2,'seek centered across full panel');
      assert.match(geometry.backdrop,/blur\(36px\)/);
      if(width===2048)await assertPaintedFrost(page,mini,'Frosted Glass material');
      if(width>=1201){
        assert.ok(geometry.panel.width>width*.85,'reference nearly fills workspace');
        assert.ok(Math.abs(geometry.track.top-geometry.tools.top)<42&&geometry.cover.width>=90,'reference header/cover dimensions');
        assert.ok(geometry.main.width>=70&&geometry.seek.width>width*.43,'large glass play key and wide seek rail');
      }
      for(const bounds of geometry.visibleTools)assert.ok(bounds.left>=geometry.panel.left&&bounds.right<=geometry.panel.right+1,'all tools remain inside glass');
      const queue=mini.locator('summary[aria-label="Playback queue"]');
      await queue.click();
      const queuePanel=mini.locator('.tsugi-mini-queue-panel');
      await queuePanel.waitFor({state:'visible'});
      const queueBounds=await queuePanel.boundingBox();
      const catalogue=queuePanel.locator('.tsugi-catalogue-menu-trigger').first();
      if(await catalogue.count()) {
        const geometry=await catalogue.evaluate(button=>{
          const a=button.getBoundingClientRect(),b=button.querySelector('svg').getBoundingClientRect();
          return {x:b.x+b.width/2-a.x-a.width/2,y:b.y+b.height/2-a.y-a.height/2,hit:button.contains(document.elementFromPoint(a.x+a.width/2,a.y+a.height/2))};
        });
        assert.ok(Math.abs(geometry.x)<=.1&&Math.abs(geometry.y)<=.1&&geometry.hit,'queue catalogue icon centered in its actual target: '+JSON.stringify(geometry));
      }

      assert.ok(queueBounds.x>=0&&queueBounds.y>=0&&queueBounds.x+queueBounds.width<=width+1,'queue remains on screen with the glass selected');
      await queue.click();
      await bank.getByRole('button',{name:'Pause',exact:true}).hover();
      const seek=mini.getByRole('slider',{name:'Seek position',exact:true});
      await seek.press('End');
      assert.ok(await seek.evaluate(el=>document.activeElement===el && getComputedStyle(el.parentElement).outlineStyle==='solid'),'keyboard seeking has a visible outline');
      await page.waitForFunction(()=>window.__readerFixture.nativeMessages.some(m=>m.action==='seek'&&m.value>170));
      const volume=mini.getByRole('slider',{name:'Volume',exact:true});
      await assertFrostedHandles(mini,width===2048);
      assert.equal(await volume.getAttribute('data-volume-theme'),'frosted');
      await volume.press('ArrowLeft');
      await page.waitForFunction(()=>window.__readerFixture.nativeMessages.some(m=>m.action==='volume'));
      await bank.getByRole('button',{name:'Pause',exact:true}).press('Enter');
      await bank.getByRole('button',{name:'Play',exact:true}).waitFor();
      await bank.getByRole('button',{name:'Play',exact:true}).click();
      await bank.getByRole('button',{name:'Pause',exact:true}).waitFor();
      await page.evaluate(()=>window.__readerFixture.emitNativeMusicPosition(132));
      await page.waitForFunction(()=>document.querySelector('.oto-mini-player [data-seek-style="frosted"] .tsugi-seek-material-head')?.textContent==='2:12');
      await page.mouse.move(2,2);
      if(screenshotDir){
        await page.screenshot({path:join(screenshotDir,'frosted-mini-'+width+'.png'),animations:'disabled'});
        await mini.screenshot({path:join(screenshotDir,'frosted-panel-'+width+'.png'),animations:'disabled'});
      }
    }
    assert.equal(await page.evaluate(()=>window.__readerFixture.nativeMessages.filter(msg=>msg.type==='music-audio-load').length),loads,'appearance changes never reload playback');
    await page.setViewportSize({width:2560,height:1440});
    await mini.getByRole('button',{name:'Expand player',exact:true}).click();
    const expanded=music.getByRole('dialog',{name:'Now playing',exact:true});
    await expanded.locator('[data-transport-theme="frosted"]').waitFor();
    await expanded.locator('[data-seek-style="frosted"]').waitFor();
    await expanded.locator('input[data-volume-theme="frosted"]').waitFor();
    await assertFrostedHandles(expanded,'seek');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'frosted-expanded-2560.png'),animations:'disabled'});
    await page.setViewportSize({width:440,height:850});
    await assertFrostedHandles(expanded,'seek');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'frosted-expanded-440.png'),animations:'disabled'});
    console.log('PASS Frosted Glass preset, independent options, 4 sizes, transport, seek, volume and expanded player.');
  }finally{await page.close();}
}

// Fresh startup and pre-update user settings are separate storage profiles.
// Their first visible player must already match the reference, with a single
// non-modal introduction; later settings survive a complete reload.
export async function verifyFrostedRolloutBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  for(const upgrading of [false,true]){
    const page=await browser.newPage({viewport:upgrading?{width:440,height:850}:{width:2048,height:1124},locale:'en-GB',reducedMotion:'reduce'});
    page.setDefaultTimeout(20000);
    try{
      await page.addInitScript({content:'('+installDesktopFixture.toString()+')(true,"Frosted Glass fixture",false,false);'+`
        localStorage.setItem('tsugi-startup-area-v1','"music"');
        localStorage.setItem('tsugi-onboarding-complete-v1','true');
        localStorage.setItem('aiostreams-desktop-music-remember-v1','true');
        localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9',kind:'youtube-music',url:'https://music.youtube.com/'}]));
        if(${upgrading}&&!sessionStorage.getItem('legacy-seeded')){
          localStorage.setItem('tsugi-player-visuals-v1',JSON.stringify({transportTheme:'classic',seekTheme:'glass',seekColor:'#22aacc',seekMotion:false,mascot:'off'}));
          sessionStorage.setItem('legacy-seeded','true');
        }
      `});
      await page.route('**/*',route=>{
        const url=new URL(route.request().url());
        if(url.origin===origin)return route.continue();
        if(url.hostname==='lh3.googleusercontent.com')return route.fulfill({contentType:'image/svg+xml',headers:{'access-control-allow-origin':'*'},body:'<svg xmlns="http://www.w3.org/2000/svg" width="544" height="544"><defs><linearGradient id="a" x2="1" y2="1"><stop stop-color="#41666b"/><stop offset="1" stop-color="#ca995c"/></linearGradient></defs><rect width="544" height="544" fill="url(#a)"/><circle cx="340" cy="210" r="115" fill="#d2bbb2"/><path d="M0 500 190 210 350 420 450 130 544 500Z" fill="#675269"/></svg>'});
        return route.abort();
      });
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      const music=page.locator('[data-page="music"]');
      const mini=music.getByRole('region',{name:'Music player',exact:true});
      const play=async()=>{await music.getByRole('region',{name:'Featured music',exact:true}).getByRole('button',{name:'Play',exact:true}).click();await mini.getByRole('button',{name:'Pause',exact:true}).waitFor();};
      await play();
      const notice=page.getByText('New floating player: Frosted Glass',{exact:true});
      await notice.waitFor();
      const toast=page.locator('[data-sonner-toast].tsugi-frosted-rollout-toast');
      await toast.waitFor();
      if(upgrading)assert.ok((await toast.boundingBox()).y>=40,'compact rollout notice leaves native window controls clear');
      // Sonner pauses expiry during pointer interaction. Capture the genuinely
      // visible alert, then dismiss it before additional expensive screenshots.
      await toast.hover();
      let saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-player-visuals-v1')));
      for(const field of ['surfaceTheme','volumeTheme','transportTheme','seekTheme'])assert.equal(saved[field],'frosted');
      assert.equal(saved.seekColor,undefined);
      assert.equal(saved.seekMotion,!upgrading);
      assert.equal(await mini.getAttribute('data-player-surface'),'frosted');
      await mini.locator('[data-transport-theme="frosted"]').waitFor();await mini.locator('[data-seek-style="frosted"]').waitFor();
      await mini.locator('input[data-volume-theme="frosted"]').waitFor();
      assert.equal(await page.evaluate(()=>localStorage.getItem('tsugi-frosted-player-rollout-v1')),'true');
      assert.equal(await page.evaluate(()=>localStorage.getItem('tsugi-frosted-player-notice-v1')),'true');
      await page.evaluate(()=>window.__readerFixture.emitNativeMusicPosition(132));
      await page.waitForFunction(()=>document.querySelector('.oto-mini-player [data-seek-style="frosted"] .tsugi-seek-material-head')?.textContent==='2:12');
      if(screenshotDir){
        await page.screenshot({path:join(screenshotDir,upgrading?'frosted-upgrade-announcement.png':'frosted-first-launch-2048.png'),animations:'disabled'});
      }
      await toast.getByRole('button',{name:'Close toast',exact:true}).click();
      await toast.waitFor({state:'hidden'});
      await page.mouse.move(2,2);
      if(screenshotDir&&!upgrading)await mini.screenshot({path:join(screenshotDir,'frosted-default-panel-2048.png'),animations:'disabled'});
      const inset=()=>page.waitForFunction(()=>{
        const root=document.querySelector('[data-page="music"]'),player=root?.querySelector('.oto-mini-player');
        return !!player&&Math.abs(parseFloat(root.style.getPropertyValue('--oto-measured-player-height'))-player.getBoundingClientRect().height)<1;
      });
      await inset();
      if(!upgrading){
        await page.setViewportSize({width:2560,height:1440});
        await inset();
        if(screenshotDir)await page.screenshot({path:join(screenshotDir,'frosted-first-launch-2560.png'),animations:'disabled'});
        await page.setViewportSize({width:768,height:610});
        await inset();
        const restored=await music.evaluate(node=>{
          const panel=node.querySelector('.oto-mini-player').getBoundingClientRect();
          const dots=node.querySelector('.oto-discover-feature-dots');
          const actions=node.querySelector('.oto-discover-hero-actions');
          const buttons=[...dots.querySelectorAll('button'),...actions.querySelectorAll('button')];
          return {panelTop:panel.top,selector:dots.getBoundingClientRect().toJSON(),actions:actions.getBoundingClientRect().toJSON(),
            hits:buttons.every(button=>{const box=button.getBoundingClientRect();return button.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));})};
        });
        console.log('FROSTED RESTORED',JSON.stringify(restored));
        if(screenshotDir)await page.screenshot({path:join(screenshotDir,'frosted-first-launch-768.png'),animations:'disabled'});
        assert.ok(restored.hits,'default Frosted player keeps restored-window Discover controls reachable: '+JSON.stringify(restored));
        const toggle=music.locator('[data-ui="tsugi-rail-toggle"]');
        await toggle.click();
        await inset();
        const expandedRail=await mini.evaluate(node=>{
          const panel=node.getBoundingClientRect();
          const children=[...node.querySelectorAll('.tsugi-mini-track,.tsugi-mini-tools,.tsugi-mini-tools > button,.oto-transport,.oto-timeline')].filter(el=>el.getClientRects().length);
          return {panel:panel.toJSON(),fit:children.every(el=>{const box=el.getBoundingClientRect();return box.left>=panel.left-.1&&box.right<=panel.right+.1&&box.top>=panel.top-.1&&box.bottom<=panel.bottom+.1;})};
        });
        assert.ok(expandedRail.fit,'short Frosted controls stay contained with the sidebar expanded: '+JSON.stringify(expandedRail));
        if(screenshotDir)await page.screenshot({path:join(screenshotDir,'frosted-first-launch-768-expanded-rail.png'),animations:'disabled'});
        await toggle.click();
        await inset();


      }
      await page.setViewportSize({width:440,height:850});
      assert.ok(await mini.evaluate(el=>{const box=el.getBoundingClientRect();return box.left>=0&&box.right<=innerWidth+1&&el.scrollWidth<=el.clientWidth+1;}));
      await inset();
      if(screenshotDir&&!upgrading)await page.screenshot({path:join(screenshotDir,'frosted-first-launch-440.png'),animations:'disabled'});
      const sheet=await openWorkspacePlayerSettings(music);
      await choosePlayerSetting(sheet.getByRole('combobox',{name:'Floating player material',exact:true}),'standard');
      await choosePlayerSetting(sheet.getByRole('combobox',{name:'Transport theme',exact:true}),'classic');
      await choosePlayerSetting(sheet.getByRole('combobox',{name:'Seek bar theme',exact:true}),'regular');
      await choosePlayerSetting(sheet.getByRole('combobox',{name:'Volume control theme',exact:true}),'standard');
      await page.reload({waitUntil:'domcontentloaded'});
      await music.getByRole('region',{name:'Featured music',exact:true}).waitFor();
      saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-player-visuals-v1')));
      assert.equal(saved.surfaceTheme,undefined);assert.equal(saved.volumeTheme,undefined);
      assert.equal(saved.transportTheme,'classic');assert.equal(saved.seekTheme,'regular');
      await play();
      assert.equal(await mini.getAttribute('data-player-surface'),null);
      assert.equal(await notice.count(),0,'no repeatedly displayed rollout notice');
      console.log('PASS Frosted default rollout:',upgrading?'existing profile':'clean install','; all four defaults, notice once, preserved later choices after reload.');
    }finally{await page.close();}
  }
}
