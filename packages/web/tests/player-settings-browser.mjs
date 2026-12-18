import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { choosePlayerSetting, playerChoiceValue } from './player-setting-choice-browser.mjs';

export async function verifyPlayerSettingsDrawer({ browser, origin, installDesktopFixture, screenshotDir }) {
  const page = await browser.newPage({ viewport: { width: 2048, height: 1124 }, locale: 'en-GB' });
  page.setDefaultTimeout(13_000);
  const yt = 'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
  let base = installDesktopFixture.toString()
    .replaceAll('Navigation fixture artist', 'Night Arcade').replaceAll('Navigation fixture album', 'After the Rain');
  const glassOnly=process.env.TSUGI_MUSIC_GLASS_ONLY==='1';
  if(glassOnly)base=base.replace("contents: [fixtureTrack, fixturePlaylist, ...(fullDiscoverCarousel",
    `contents: [fixtureTrack, {musicResponsiveListItemRenderer:{
      ...fixtureTrack.musicResponsiveListItemRenderer,
      playlistItemData:{videoId:'abcdefghijQ'},
      flexColumns:[{musicResponsiveListItemFlexColumnRenderer:{text:{runs:[{text:'Dawn Switch'}]}}}],
      thumbnail:{musicThumbnailRenderer:{thumbnail:{thumbnails:[{url:'https://lh3.googleusercontent.com/tsugi-prism-dawn=w544-h544',width:544,height:544}]}}}
    }}, fixturePlaylist, ...(fullDiscoverCarousel`);

  try {
    await page.addInitScript({ content: `(${base})(false,'City Lights');localStorage.setItem('tsugi-startup-area-v1','"music"');localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('tsugi.landscape.local-only','true');localStorage.setItem('aiostreams-desktop-music-remember-v1','true');localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:'${yt}',kind:'youtube-music',url:'https://music.youtube.com/'}]));` });
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      if (url.hostname === 'lh3.googleusercontent.com') {
        const image=await route.fetch({url:origin+(url.pathname.includes('tsugi-prism-dawn')?'/design/shared/hero-neon.webp':'/design/launch/music-resume.webp')});
        return route.fulfill({response:image,headers:{...image.headers(),'access-control-allow-origin':'*'}});
      }
      return route.abort();
    });
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const music = page.locator('[data-page="music"]');
    const hero = music.getByRole('region', { name: 'Featured music', exact: true });
    const mini = music.getByRole('region', { name: 'Music player', exact: true });
    await hero.getByRole('button', { name: 'Play', exact: true }).click();
    await mini.getByRole('button', { name: 'Pause', exact: true }).waitFor();
    await mini.getByRole('button', { name: 'Expand player', exact: true }).click();
    const expanded = music.getByRole('dialog', { name: 'Now playing', exact: true });
    if(glassOnly){
      const backdrop=expanded.locator('[data-ui="tsugi-album-backdrop"]');
      const plate=backdrop.locator('canvas[data-ui="album-liquid-plate"]');
      const support=await page.evaluate(()=>{
        const gl=document.createElement('canvas').getContext('webgl2');
        gl?.getExtension('WEBGL_lose_context')?.loseContext();
        return !!gl;
      });
      assert.equal(support,true,'This optical capture requires WebGL2; no CSS fallback screenshot is passed off as the lens.');
      const lens=expanded.locator('[data-liquid-glass="refract"] canvas[data-ui="album-liquid-plate"]');
      const cover=expanded.locator('[data-ui="gallery-current-sleeve"]');
      await cover.waitFor();
      const stageFrames=async()=>{
        return lens.evaluate(canvas=>{
          const gl=canvas.getContext('webgl2'), pixel=new Uint8Array(4), values=[];
          for(const [x,y] of [[.13,.53],[.21,.66],[.82,.38],[.9,.55],[.73,.78]]){
            gl.readPixels(Math.floor(canvas.width*x),Math.floor(canvas.height*y),1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
            values.push(...pixel);
          }
          return values;
        });
      };
      await page.evaluate(()=>{
        const original=WebGL2RenderingContext.prototype.drawArrays;
        window.__albumPlatePaints=0;
        WebGL2RenderingContext.prototype.drawArrays=function(...args){
          if(this.canvas.dataset.ui==='album-liquid-plate')window.__albumPlatePaints++;
          return original.apply(this,args);
        };
      });
      const paintCount=()=>page.evaluate(()=>window.__albumPlatePaints);
      const pointerSweep=async()=>{
        const box=await cover.boundingBox();
        assert.ok(box);
        await page.mouse.move(box.x+6,box.y+box.height*.22,{steps:10});
        await page.waitForTimeout(380);
        await page.mouse.move(box.x+box.width-6,box.y+box.height*.74,{steps:19});
        await page.waitForTimeout(430);
        await page.mouse.move(8,20,{steps:13});
        await page.waitForTimeout(500);
      };
      const record=async(changeCover)=>{
        if(!screenshotDir||process.env.TSUGI_CAPTURE_PRISM_MOTION!=='1'){await pointerSweep();await changeCover();return;}
        const folder=join(screenshotDir,'prism-frames');
        await mkdir(folder,{recursive:true});
        const devtools=await page.context().newCDPSession(page);
        const frames=[];
        devtools.on('Page.screencastFrame',event=>{
          frames.push({data:event.data,timestamp:event.metadata.timestamp});
          void devtools.send('Page.screencastFrameAck',{sessionId:event.sessionId}).catch(()=>{});
        });
        await devtools.send('Page.startScreencast',{format:'jpeg',quality:90,maxWidth:1120,maxHeight:680,everyNthFrame:1});
        try {
          await page.waitForTimeout(380);
          await pointerSweep();
          await changeCover();
          await page.waitForTimeout(480);
        } finally {
          await devtools.send('Page.stopScreencast');
          await devtools.detach();
        }
        assert.ok(frames.length>=8,'captured a sequence, not a still preview');
        const entries=frames.flatMap((frame,index)=>{
          const name='frame-'+String(index).padStart(4,'0')+'.jpg';
          frame.name=name;
          const time=Math.max(.033,Math.min(.6,(frames[index+1]?.timestamp??frame.timestamp+.46)-frame.timestamp));
          return ["file '"+name+"'",'duration '+time.toFixed(5)];
        });
        entries.push("file '"+frames.at(-1).name+"'");
        await Promise.all(frames.map(frame=>writeFile(join(folder,frame.name),Buffer.from(frame.data,'base64'))));
        await writeFile(join(folder,'frames.ffconcat'),'ffconcat version 1.0\n'+entries.join('\n')+'\n');
      };

      for(const [width,height] of [[2048,1124],[440,820]]){
        await page.setViewportSize({width,height});
        await lens.waitFor();
        await page.waitForFunction(()=>{
          const el=document.querySelector('[data-ui="album-liquid-plate"]');
          const frame=el?.parentElement;
          if(!frame)return false;
          const {clientWidth:w,clientHeight:h}=frame;
          const scale=Math.min(1,832/w,480/h);
          return el.width===Math.round(w*scale)&&el.height===Math.round(h*scale);
        },null,{timeout:8000});
        const paint=await lens.evaluate(canvas=>{
          const gl=canvas.getContext('webgl2'),pixel=new Uint8Array(4);
          gl.readPixels(Math.floor(canvas.width*.54),Math.floor(canvas.height*.56),1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
          return {pixel:[...pixel],pointer:getComputedStyle(canvas).pointerEvents,width:canvas.width,height:canvas.height};
        });
        assert.ok(paint.pixel[3]>45&&paint.pixel.slice(0,3).some(value=>value>12),'sample verifies real color data actually painted');
        assert.equal(paint.pointer,'none');
        assert.ok(paint.width<=832&&paint.height<=480);
        await expanded.getByRole('button',{name:'Player settings',exact:true}).focus();
        assert.equal(await expanded.getByRole('button',{name:'Player settings',exact:true}).evaluate(node=>node===document.activeElement),true);
        await page.evaluate(()=>document.activeElement?.blur());
        if(screenshotDir)await page.screenshot({path:join(screenshotDir,'expanded-liquid-glass-'+width+'.png'),animations:'disabled'});
        console.log('Album refraction '+width+': '+JSON.stringify(paint));
        if(width===2048){
          const box=await cover.boundingBox();
          const idle=await stageFrames();
          const before=await paintCount();
          await page.mouse.move(box.x+box.width-5,box.y+box.height*.78,{steps:10});
          await page.waitForFunction(count=>window.__albumPlatePaints>=count+3,before);
          assert.notDeepEqual(await stageFrames(),idle,'the actual plate pixels respond as light moves over the cover');
          await page.waitForTimeout(550);
          const settled=await paintCount();
          await page.waitForTimeout(180);
          assert.equal(await paintCount(),settled,'the GPU does not redraw continuously between interactions');
          await page.mouse.move(8,20);
          await page.waitForTimeout(450);
          await record(async()=>{
            const beforeTrack=await paintCount();
            await expanded.locator('.oto-gallery-neighbor[data-offset="1"][title="Dawn Switch"]').click();
            await expanded.getByRole('heading',{name:'Dawn Switch',exact:true}).waitFor();
            await backdrop.locator('img[src*="tsugi-prism-dawn"]').waitFor();
            await page.waitForFunction(count=>window.__albumPlatePaints>=count+3,beforeTrack);
            assert.notDeepEqual(await stageFrames(),idle,'new album art updates the lens, rather than only moving a fixed overlay');
          });
        }
      }
      await page.emulateMedia({reducedMotion:'reduce'});
      await page.waitForTimeout(140);
      const calm=await stageFrames(),calmPaints=await paintCount();
      await pointerSweep();
      assert.deepEqual(await stageFrames(),calm,'reduced motion keeps the lens still');
      assert.equal(await paintCount(),calmPaints,'reduced motion starts no pointer render burst');
      const cdp=await page.context().newCDPSession(page);
      await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-transparency',value:'reduce'}]});
      await plate.waitFor({state:'hidden'});
      assert.ok(await backdrop.locator('img').evaluate(node=>!!node.naturalWidth&&getComputedStyle(node).filter.includes('blur')),
        'reduced transparency keeps the original album wash without the lens');
      await expanded.getByRole('button',{name:'Minimise player',exact:true}).click();
      await mini.waitFor();
      console.log('PASS: prism responds to the cover, settles without idle rendering, and honors reduced motion and transparency.');
      return;
    }
    const opener = expanded.getByRole('button', { name: 'Player settings', exact: true });
    await opener.click();
    const settings = expanded.getByRole('dialog', { name: 'Player settings', exact: true });
    const find = settings.getByRole('searchbox', { name: 'Search settings' });
    const layout = settings.getByRole('group', { name: 'Player layout', exact: true });
    const transport = settings.getByRole('combobox', { name: 'Transport theme', exact: true });
    const nativeRequests = () => page.evaluate(() => window.__readerFixture.nativeMessages.filter(msg => msg.type === 'music-audio-load').length);
    const originalRequests = await nativeRequests();
    const shot = async name => {
      if (!screenshotDir) return;
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: join(screenshotDir, name + '.png'), animations: 'disabled' });
    };
    const assertDefaults = async () => {
      assert.equal(await layout.getByRole('button',{name:'Gallery',exact:true}).getAttribute('aria-pressed'),'true');
      assert.equal(await settings.getByRole('checkbox',{name:'Show player header',exact:true}).isChecked(),true);
      for (const [label,value] of [
        ['Transport theme','inkline'],['Seek bar theme','kinetic-soundwave'],['Pixel matrix','ribbon'],
        ['Visualizer colors','artwork'],['Listening mascot','off'],
      ]) assert.equal(await playerChoiceValue(settings.getByRole('combobox',{name:label,exact:true})),value,label);
      assert.equal(await settings.getByRole('checkbox',{name:'Reactive seek bar',exact:true}).isChecked(),true);
      assert.equal(await settings.getByText('Uses the theme color',{exact:true}).count(),1);
      assert.equal(await settings.getByRole('button',{name:'Reset to theme',exact:true}).count(),0);
      assert.equal(await expanded.locator('[data-ui="listening-mascot"]').count(),0);
      assert.equal(await page.evaluate(()=>localStorage.getItem('tsugi-art-visual-palette-v1')),null,'do not write a preference just by showing its default');
    };
    await assertDefaults();
    await shot('TSUGI Player defaults - desktop');
    await page.setViewportSize({width:440,height:820});
    await assertDefaults();
    await shot('TSUGI Player defaults - compact');
    await settings.getByRole('combobox',{name:'Listening mascot',exact:true}).scrollIntoViewIfNeeded();
    await shot('TSUGI Player defaults - compact lower');
    await settings.evaluate(node=>{node.scrollTop=0;});
    await page.setViewportSize({width:2048,height:1124});
    await choosePlayerSetting(layout, 'nocturne');
    const previewTrace=settings.locator('[data-transport-preview][data-transport-theme="trace"] [data-transport-action="toggle"]');
    const liveTrace=music.locator('[data-ui="tsugi-junction"] [data-transport-theme="trace"] button[data-transport-action="toggle"]');
    const paint=node=>[getComputedStyle(node).backgroundColor,getComputedStyle(node).color];
    const expectedPaint=locator=>locator.evaluate(node=>{
      const bank=node.closest('[data-transport-theme]');
      return ['--transport-theme-accent','--transport-theme-on-accent'].map(prop=>{
        const values=bank.style.getPropertyValue(prop).trim().slice(1).match(/../g).map(value=>Number.parseInt(value,16));
        return 'rgb('+values.join(', ')+')';
      });
    });
    const assertSwatch = async (control, screenshot) => {
      await control.scrollIntoViewIfNeeded();
      const options = {animations:'disabled',scale:'css',...(screenshotDir && screenshot ? {path:join(screenshotDir,screenshot+'.png')} : {})};
      const hex = await control.inputValue();
      const png = await control.screenshot(options);
      const measured = await page.evaluate(async ({base64,hex}) => {
        const image = new Image();
        image.src = 'data:image/png;base64,'+base64;
        await image.decode();
        const canvas = document.createElement('canvas');
        const w=canvas.width=image.naturalWidth,h=canvas.height=image.naturalHeight;
        const ctx=canvas.getContext('2d',{willReadFrequently:true});
        ctx.drawImage(image,0,0);
        const rgb=hex.slice(1).match(/../g).map(value=>parseInt(value,16));
        const ink=(x,y)=>ctx.getImageData(x,y,1,1).data.slice(0,3).every((v,i)=>Math.abs(v-rgb[i])<=3);
        const horizontal=Array.from({length:w},(_,x)=>x).filter(x=>ink(x,Math.floor(h/2)));
        const vertical=Array.from({length:h},(_,y)=>y).filter(y=>ink(Math.floor(w/2),y));
        const insets=[horizontal[0],w-1-horizontal.at(-1),vertical[0],h-1-vertical.at(-1)];
        const corners=[[4,4],[w-5,4],[4,h-5],[w-5,h-5]].map(([x,y])=>ink(x,y));
        return {w,h,insets,corners};
      },{base64:png.toString('base64'),hex});
      assert.ok(measured.w>=44 && measured.h>=44 && measured.insets.every(n=>Number.isFinite(n) && Math.abs(n-4)<=1) &&
        measured.corners.every(corner=>!corner),
        'painted color has a continuous 4px inset and rounded corners: '+JSON.stringify(measured));
    };
    const checkTrace=async(locator)=>{
      await locator.evaluate(async node=>{
        void getComputedStyle(node).backgroundColor;
        await Promise.allSettled(node.getAnimations().map(anim=>anim.finished));
      });
      assert.deepEqual(await locator.evaluate(paint),await expectedPaint(locator),'Trace paints the current app accent and its contrasting glyph');
    };
    const previousAccent=await settings.locator('.tsugi-accent-options button[aria-pressed="true"]').innerText();
    await choosePlayerSetting(transport,'trace');
    for(const [color,width,height] of [['Coral',480,820],['Mint',2048,1124]]){
      await page.setViewportSize({width,height});
      await settings.getByRole('button',{name:color,exact:true}).click();
      await checkTrace(previewTrace);
      await checkTrace(liveTrace);
      assert.deepEqual(await liveTrace.evaluate(paint),await previewTrace.evaluate(paint),'preview and player keep the same Trace color');
      if(screenshotDir) {
        await previewTrace.scrollIntoViewIfNeeded();
        await shot('trace-accent-'+color.toLowerCase()+'-'+width);
      }
      const seekSwatch=settings.getByLabel('Seek bar color',{exact:true});
      await assertSwatch(seekSwatch,'seek-color-corners-'+width);
      if (screenshotDir) {
        await settings.getByRole('region',{name:'Seek bar',exact:true})
          .screenshot({path:join(screenshotDir,'seek-color-context-'+width+'.png'),animations:'disabled'});
        if (width===2048) await settings.getByRole('region',{name:'Transport controls',exact:true})
          .screenshot({path:join(screenshotDir,'trace-mint-settings-detail.png'),animations:'disabled'});
      }
      if (width===2048) {
        const originalColor=await seekSwatch.inputValue();
        await seekSwatch.fill('#147bd1');
        assert.equal(await seekSwatch.inputValue(),'#147bd1');
        await settings.getByRole('button',{name:'Reset to theme',exact:true}).click();
        assert.equal(await seekSwatch.inputValue(),originalColor,'the custom color resets to the current theme');
        assert.ok(await seekSwatch.evaluate(el=>el===document.activeElement),'Reset restores focus to the actual color control');
      }
    }
    await page.setViewportSize({width:2048,height:1124});
    await settings.getByRole('button',{name:'Close',exact:true}).click();
    await settings.waitFor({state:'hidden'});
    await liveTrace.hover();
    await checkTrace(liveTrace);
    await shot('trace-live-mint');
    await liveTrace.click();
    await liveTrace.locator('svg[data-prototype-glyph="play"]').waitFor();
    await checkTrace(liveTrace);
    await liveTrace.click();
    await liveTrace.locator('svg[data-prototype-glyph="pause"]').waitFor();
    assert.equal(await nativeRequests(),originalRequests,'Trace play/pause does not reload the track');
    await page.emulateMedia({forcedColors:'active',reducedMotion:'reduce'});
    assert.deepEqual(await liveTrace.evaluate(paint),await liveTrace.evaluate(node=>{
      const probe=document.createElement('span');
      probe.style.cssText='background-color:Highlight;color:HighlightText;forced-color-adjust:none';
      node.append(probe);
      const result=[getComputedStyle(probe).backgroundColor,getComputedStyle(probe).color];
      probe.remove();
      return result;
    }),'Trace respects the OS highlight on pointer hover');
    await page.emulateMedia({forcedColors:'none',reducedMotion:'no-preference'});
    await opener.click();
    await settings.waitFor();
    await settings.getByRole('button',{name:previousAccent.trim(),exact:true}).click();
    const finish = await settings.evaluate(el => {
      const css = getComputedStyle(el), group = getComputedStyle(el.querySelector('.tsugi-player-setting-group'));
      return { radius:parseFloat(css.borderRadius), glass:css.backdropFilter, groupRadius:parseFloat(group.borderRadius) };
    });
    assert.ok(finish.radius>=20 && finish.groupRadius>=14 && finish.glass.includes('blur'), JSON.stringify(finish));
    assert.equal(await page.locator('[data-ui="music-cover-flight"]').count(),0,'layout changes cannot paint cover flight over the modal drawer');
    const selected = layout.getByRole('button', { name:'Nocturne', exact:true });
    await selected.press('ArrowRight');
    assert.equal(await playerChoiceValue(layout),'offcut','keyboard selection moves the same four-way control');
    await layout.getByRole('button',{name:'Offcut',exact:true}).press('ArrowLeft');
    assert.equal(await playerChoiceValue(layout),'nocturne');
    await settings.evaluate(node => { node.scrollTop = 0; });
    await page.mouse.move(110, 150);
    await layout.getByRole('button',{name:'Nocturne',exact:true}).blur();
    const neutral = await settings.evaluate(el => {
      const header = getComputedStyle(el.querySelector('.tsugi-player-settings-head'));
      const input = el.querySelector('input[type="search"]'), search = getComputedStyle(input);
      const shell=getComputedStyle(input.closest('[data-tsugi-search]'));
      return [header.backgroundColor, search.backgroundColor, search.backgroundImage, shell.backgroundImage, shell.borderRadius];
    });
    assert.ok(neutral[0] === 'rgba(0, 0, 0, 0)' && neutral[1] === 'rgba(0, 0, 0, 0)' && neutral[2]==='none' &&
      neutral[3].startsWith('linear-gradient') && parseFloat(neutral[4])>=100,
      'the translucent pill, not the input or header, supplies the search material: ' + JSON.stringify(neutral));
    const assertTitleSpacing=async()=>{
      const titleMetrics=await settings.evaluate(node=>{
        const title=node.querySelector('.tsugi-player-settings-head h2');
        const search=node.querySelector('.tsugi-player-settings-search [data-tsugi-search]');
        const card=node.querySelector('.tsugi-player-setting-group:not([hidden])');
        const close=node.querySelector('.tsugi-player-settings-head > button');
        const a=title.getBoundingClientRect(),b=search.getBoundingClientRect(),frame=node.getBoundingClientRect();
        const c=card.getBoundingClientRect(),d=close.getBoundingClientRect();
        return {
          pixels:parseFloat(getComputedStyle(title).fontSize),
          left:a.left-frame.left,top:a.top-frame.top,
          searchEdge:Math.abs(a.left-b.left),cardEdge:Math.abs(a.left-c.left),
          gap:b.top-a.bottom,closeGap:d.left-a.right,
        };
      });
      assert.ok(titleMetrics.pixels<=22 && titleMetrics.left>=20 && titleMetrics.top>=19 &&
        titleMetrics.searchEdge<=1 && titleMetrics.cardEdge<=1 && titleMetrics.gap>=12 && titleMetrics.closeGap>=10,
        'drawer title has room from the rim, matches the content gutter, and clears both controls: '+JSON.stringify(titleMetrics));
      console.log('Player Settings header at '+page.viewportSize().width+'px:',titleMetrics);
    };
    await assertTitleSpacing();
    await shot('TSUGI Player settings - desktop');
    const visuals = settings.getByRole('combobox', { name: 'Pixel matrix', exact: true });
    const checkWheel = async () => {
      await visuals.click();
      const visualMenu = page.getByRole('listbox');
      const viewport = visualMenu.locator('.UI-Select__viewport');
      assert.ok(await visualMenu.evaluate(node=>{
        const css=getComputedStyle(node);
        return node.hasAttribute('data-side') && !!css.getPropertyValue('--radix-select-content-transform-origin').trim() &&
          (matchMedia('(prefers-reduced-motion: reduce)').matches || css.animationName==='tsugi-settings-menu-arrive');
      }), 'the select uses the actual anchor origin, not viewport center');
      await viewport.waitFor();
      await viewport.evaluate(el => { el.scrollTop = 0; });
      const before = await viewport.evaluate(el => ({
        height:el.clientHeight, max:el.scrollHeight-el.clientHeight, scroll:el.scrollTop,
        contained:getComputedStyle(el).overscrollBehaviorY, scrollbar:getComputedStyle(el).scrollbarWidth,
      }));
      assert.ok(before.max>120 && before.scroll===0,'long visualizer list really overflows');
      assert.equal(await visualMenu.locator('.UI-Select__scrollButton').count(),0,'no moving hover-scroll rows');
      assert.equal(before.contained,'contain','wheel stays inside the popup');
      assert.notEqual(before.scrollbar,'none','native draggable scrollbar remains available');
      // Radix hides its surroundings from assistive technology while the
      // listbox is open, but the same drawer must not scroll underneath it.
      const drawer=page.locator('.tsugi-player-preferences');
      const drawerScroll=await drawer.evaluate(el=>el.scrollTop);
      const box = await viewport.boundingBox();
      await page.mouse.move(box.x+box.width/2, box.y+box.height/2);
      await page.mouse.wheel(0,120);
      await page.waitForFunction(()=>document.querySelector('[data-radix-select-viewport]').scrollTop>=100);
      assert.equal(await viewport.evaluate(el=>el.clientHeight),before.height,'wheel cannot resize the scroll viewport');
      await page.mouse.wheel(0,before.max*2);
      await page.waitForFunction(()=>{
        const el=document.querySelector('[data-radix-select-viewport]');
        return el.scrollTop+el.clientHeight>=el.scrollHeight-1;
      });
      assert.equal(await drawer.evaluate(el=>el.scrollTop),drawerScroll,'wheel cannot move the drawer below the popup');
      await page.mouse.wheel(0,-120);
      await page.waitForFunction(()=>{
        const el=document.querySelector('[data-radix-select-viewport]');
        return el.scrollTop+el.clientHeight<el.scrollHeight-80;
      });
      assert.equal(await viewport.evaluate(el=>el.clientHeight),before.height,'wheel in either direction keeps the viewport steady');
      await shot('TSUGI Player settings - visualizer scroll '+page.viewportSize().width);
      await page.keyboard.press('End');
      const last = await visualMenu.getByRole('option',{name:'Off',exact:true}).elementHandle();
      await page.waitForFunction(el=>el===document.activeElement,last);
      await page.keyboard.press('Escape');
      await visualMenu.waitFor({state:'hidden'});
      assert.ok(await visuals.evaluate(el=>el===document.activeElement),'keyboard leaves the trigger focused');
    };
    const checkSwitch = async (label) => {
      const field = settings.getByRole('checkbox', { name: label, exact: true });
      const sample = async () => field.evaluate(el=>{
        const track=getComputedStyle(el), knob=getComputedStyle(el,'::before');
        const size=el.getBoundingClientRect();
        return {
          checked:el.checked, width:size.width, height:size.height, knobWidth:parseFloat(knob.width), knobHeight:parseFloat(knob.height),
          top:parseFloat(track.borderTopWidth)+parseFloat(knob.top)+parseFloat(knob.marginTop),
          start:parseFloat(track.borderLeftWidth)+parseFloat(knob.left),
          end:parseFloat(track.borderRightWidth)+parseFloat(knob.right),
          border:parseFloat(knob.borderRightWidth)+parseFloat(knob.borderBottomWidth),
          transform:knob.transform,
        };
      });
      await field.scrollIntoViewIfNeeded();
      await field.focus();
      for (let i=0;i<2;i++) {
        const mark=await sample();
        assert.equal(mark.transform,'none','switch dot must not inherit the checkmark rotation and offset');
        assert.equal(mark.border,0,'switch dot must not inherit the checkmark border');
        assert.ok(Math.abs((mark.top+mark.knobHeight/2)-mark.height/2)<.1,
          JSON.stringify({label,mark}));
        assert.ok(Math.abs((mark.checked?mark.end:mark.start)-3)<.1,
          'equal inset at the selected end: '+JSON.stringify({label,mark}));
        await field.press('Space');
        assert.equal(await field.isChecked(),!mark.checked,'keyboard toggles the switch');
      }
    };
    const checkDrawerSwitches = async () => {
      await checkSwitch('Show player header');
      await find.fill('seek bar');
      const seek = settings.getByRole('combobox',{name:'Seek bar theme',exact:true});
      const oldSeek=await playerChoiceValue(seek);
      await choosePlayerSetting(seek,'wave');
      await checkSwitch('Reactive seek bar');
      await choosePlayerSetting(seek,oldSeek);
      await find.fill('visualizer');
      const colors=settings.getByRole('combobox',{name:'Visualizer colors',exact:true});
      const oldColors=await playerChoiceValue(colors);
      await choosePlayerSetting(colors,'custom');
      await assertSwatch(settings.getByLabel('Primary visualizer color',{exact:true}));
      await checkSwitch('Two-color gradient');
      await shot('TSUGI Player settings - gradient switch '+page.viewportSize().width);
      await choosePlayerSetting(colors,oldColors);
      await find.fill('');
    };
    await checkWheel();
    await checkDrawerSwitches();
    await settings.evaluate(node=>{node.scrollTop=0;});
    await shot('TSUGI Player settings - centered switches');
    await settings.evaluate(node=>{node.scrollTop=180;});
    await page.waitForFunction(()=>document.querySelector('.tsugi-player-preferences')?.hasAttribute('data-settings-scrolled'));
    assert.ok(await settings.locator('.tsugi-player-settings-head').evaluate(head=>getComputedStyle(head).backdropFilter.includes('blur')),
      'the sticky header stays legible above content while scrolling');

    assert.ok(await transport.evaluate(node => {
      const indicator = node.querySelector('[data-ui-dropdown-indicator]');
      return node.tagName === 'BUTTON' && indicator &&
        (getComputedStyle(indicator).backgroundImage.match(/radial-gradient/g) ?? []).length === 3 &&
        getComputedStyle(indicator.querySelector('path')).display === 'none';
    }), 'uses the approved three dots, not a Linux/Windows select or a chevron');

    await find.fill('mércury');
    await transport.waitFor();
    assert.equal(await layout.isVisible(), false, 'search filters other sections and finds translated option text');
    const triggerElement = await transport.elementHandle();
    await transport.press('Space');
    const menuId = await triggerElement.getAttribute('aria-controls');
    const menu = page.locator('[id=' + JSON.stringify(menuId) + ']');
    const mercury = menu.getByRole('option', { name: 'Mercury', exact: true });
    await mercury.waitFor();
    const material = await menu.evaluate(node=>{
      const css=getComputedStyle(node), idle=[...node.querySelectorAll('[role="option"]:not([data-highlighted],[data-state="checked"])')];
      return { frost:css.backdropFilter, background:css.backgroundImage, idle:[...new Set(idle.map(el=>getComputedStyle(el).backgroundColor))] };
    });
    assert.ok(material.frost.includes('blur') && material.background.startsWith('linear-gradient') &&
      material.idle.every(color=>color==='rgba(0, 0, 0, 0)'), 'glass popup without opaque zebra rows: '+JSON.stringify(material));
    await menu.evaluate(async node=>{
      void getComputedStyle(node).animationName;
      await Promise.allSettled(node.getAnimations().map(animation=>animation.finished));
    });
    const bounds = await menu.boundingBox(), trigger = await triggerElement.boundingBox();
    assert.ok(Math.abs(bounds.width - trigger.width) <= 2 && bounds.y >= 8 && bounds.y + bounds.height <= page.viewportSize().height - 7,
      'settled popup anchors to the trigger and stays on screen: '+JSON.stringify({bounds,trigger}));
    await shot('TSUGI Player settings - dropdown');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });
    assert.ok(await transport.evaluate(button => button === document.activeElement), 'the popup closes without closing the drawer');
    await choosePlayerSetting(transport, 'mercury');
    await find.fill('does not exist 902');
    await settings.getByText('No setting matches.', { exact: true }).waitFor();
    await find.press('Escape');
    assert.equal(await find.inputValue(), '');
    await layout.waitFor();
    assert.equal(await playerChoiceValue(transport), 'mercury');
    assert.equal(await nativeRequests(), originalRequests, 'theme and search changes do not reload audio');

    await page.setViewportSize({ width: 480, height: 820 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await checkWheel();
    await checkDrawerSwitches();
    await find.fill('transport');
    await transport.waitFor();
    await assertTitleSpacing();
    await shot('TSUGI Player settings - compact');
    await transport.press('Space');
    await menu.waitFor();
    const compact = await menu.boundingBox();
    assert.ok(compact.x >= 0 && compact.x + compact.width <= 481 && compact.y >= 0 && compact.y + compact.height <= 821, 'the menu fits a compact drawer');
    assert.equal(await menu.evaluate(node => getComputedStyle(node).animationName), 'none');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setEmulatedMedia',{features:[
      {name:'prefers-reduced-transparency',value:'reduce'},
      {name:'prefers-reduced-motion',value:'reduce'},
    ]});
    assert.ok(await page.evaluate(()=>matchMedia('(prefers-reduced-transparency: reduce)').matches));
    await transport.press('Space');
    await menu.waitFor();
    assert.equal(await menu.evaluate(node=>getComputedStyle(node).backdropFilter),'none','reduced transparency removes menu frost');
    await page.keyboard.press('Escape');
    await menu.waitFor({state:'hidden'});
    await settings.getByRole('button', { name: 'Close', exact: true }).click();
    await settings.waitFor({ state: 'hidden' });
    assert.ok(await opener.evaluate(button => button === document.activeElement), 'drawer restores its real opener');
    assert.equal(await nativeRequests(), originalRequests);
  } catch (error) {
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'player-settings-failure.png') }).catch(() => {});
    throw error;
  } finally { await page.close(); }
}
