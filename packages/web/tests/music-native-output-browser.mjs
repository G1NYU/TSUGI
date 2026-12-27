import assert from 'node:assert/strict';
import { join } from 'node:path';
import { choosePlayerSetting } from './player-setting-choice-browser.mjs';

export async function verifyNativeMusicOutputBrowser({ browser, origin, installDesktopFixture, screenshotDir }) {
  const page=await browser.newPage({viewport:{width:2560,height:1440},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(15_000);
  const title='Native fixture track';
  const exactOutput='wasapi/{12345678-9abc-4def-8123-456789abcdef}';
  const bluetoothOutput='wasapi/{87654321-cba9-fed4-8231-fedcba987654}';
  try {
    await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${function setup(output,bluetooth) {
      localStorage.setItem('tsugi-startup-area-v1','"music"');
      localStorage.setItem('tsugi-onboarding-complete-v1','true');
      localStorage.setItem('aiostreams-desktop-music-remember-v1','true');
      localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([
        {id:'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9',kind:'youtube-music',url:'https://music.youtube.com/'},
      ]));
      localStorage.setItem('tsugi-independent-playlists-v1',JSON.stringify([{
        id:'gapless-fixture',name:'Compatible recordings',tracks:[
          {id:'abcdefghijk',sourceId:'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9',title:'Gapless opener',artist:'Fixture artist'},
          {id:'lmnopqrstuv',sourceId:'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9',title:'Gapless next track',artist:'Fixture artist'},
        ],
      }]));
      const bridge=window.aiostreamsApp;
      const listeners=new Set();
      const send=bridge.send.bind(bridge);
      const subscribe=bridge.subscribe.bind(bridge);
      bridge.nativeMusicOutputs=true;
      bridge.nativeMusicGapless=true;
      bridge.subscribe=listener=>{
        const stop=subscribe(listener);
        listeners.add(listener);
        return ()=>{listeners.delete(listener);stop();};
      };
      const emit=message=>queueMicrotask(()=>listeners.forEach(listener=>listener(message)));
      const fixture=window.__exactMusic={controls:[],prefetch:[],outputQueries:0,devices:[{id:output,label:'Fixture USB Audio'},{id:bluetooth,label:'Fixture Bluetooth headset'}]};
      bridge.send=message=>{
        if(message.type==='music-audio-outputs') {
          fixture.outputQueries++;return emit({type:message.type,request:message.request,devices:fixture.devices,error:null});
        }
        if(message.type==='music-audio-prefetch') fixture.prefetch.push(message);
        if(message.type==='music-audio-control') {
          fixture.controls.push(message);
          if(message.action==='stop-fade') {
            return emit({type:'music-audio-state',request:message.request,status:'stopped',position:0,duration:180,error:null});
          }
        }
        send(message);
      };
      fixture.position=(request,position)=>emit({type:'music-audio-state',request,status:'playing',position,duration:180,error:null});
      fixture.fail=(request,position)=>emit({type:'music-audio-state',request,status:'error',position,duration:180,error:'Synthetic decoder failure'});
      fixture.transition=(request,epoch)=>emit({type:'music-audio-gapless-transition',request,epoch});
      fixture.unplug=()=>{
        const request=window.__readerFixture.nativeMessages.filter(m=>m.type==='music-audio-load').at(-1)?.request;
        emit({type:'music-audio-state',request,status:'output-unavailable',position:34,duration:180,error:null});
      };
    }.toString()})(${JSON.stringify(exactOutput)},${JSON.stringify(bluetoothOutput)});`});
    await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    const music=page.locator('[data-page="music"]');
    const settings=music.getByRole('dialog',{name:'Music settings',exact:true});
    const nav=music.getByRole('navigation',{name:'Music tools'});
    const open=()=>nav.getByRole('button',{name:'Music settings',exact:true}).click();
    const close=()=>settings.getByRole('button',{name:'Close',exact:true}).click();
    const native=settings.getByRole('region',{name:'Native audio playback',exact:true});
    const device=native.getByRole('combobox',{name:'Windows output device',exact:true});
    await open();
    await device.waitFor();
    assert.equal(await device.getAttribute('data-value'),'system');
    await choosePlayerSetting(device,exactOutput);
    const mode=native.getByRole('combobox',{name:'Windows output mode',exact:true});
    assert.equal(await mode.getAttribute('data-value'),'wasapi-shared');
    await choosePlayerSetting(mode,'wasapi-exclusive');
    for(const [width,height] of [[2560,1440],[440,850]]){
      await page.setViewportSize({width,height});
      await device.scrollIntoViewIfNeeded();
      if(screenshotDir) await page.screenshot({path:join(screenshotDir,'music-native-output-'+width+'.png'),animations:'disabled'});
      const layout=await native.evaluate(section=>({panel:section.getBoundingClientRect().right,viewport:innerWidth,scroll:section.scrollWidth,client:section.clientWidth}));
      assert.ok(layout.panel<=layout.viewport+1&&layout.scroll<=layout.client+1,`Native output fits at ${width}`);
    }
    await page.setViewportSize({width:1280,height:900});
    await close();
    await music.getByRole('navigation',{name:'Music sections'}).getByRole('button',{name:'Search',exact:true}).click();
    await music.getByRole('textbox',{name:'Search music',exact:true}).fill(title);
    await music.getByRole('button',{name:'Search',exact:true}).last().click();
    const result=music.locator('[data-ui="music-track-row"]').filter({hasText:title});
    const source=page.getByRole('listbox').getByRole('option',{name:'YouTube Music',exact:true});
    await result.or(source).first().waitFor();
    if (await source.isVisible()) await source.click();
    await result.click();
    const loads=()=>page.evaluate(()=>window.__readerFixture.nativeMessages.filter(m=>m.type==='music-audio-load'));
    await page.waitForFunction(()=>window.__readerFixture.nativeMessages.some(m=>m.type==='music-audio-load'));
    assert.deepEqual((await loads()).at(-1).output,{mode:'wasapi-exclusive',device:exactOutput});
    await page.evaluate(()=>window.__exactMusic.unplug());
    await music.getByText('Windows couldn’t use the selected output. Reconnect it or choose another device, then press Play.',{exact:true}).first().waitFor();
    assert.equal((await loads()).length,1,'unplug does not attempt another output or re-play');
    await open();
    await choosePlayerSetting(device,'system');
    await close();
    assert.equal((await loads()).length,1,'selecting default after unplug never surprise-resumes');
    const transport=music.locator('[data-transport-action="toggle"]').first();
    await transport.click();
    await page.waitForFunction(()=>window.__readerFixture.nativeMessages.filter(m=>m.type==='music-audio-load').length===2);
    const second=(await loads()).at(-1);
    assert.deepEqual(second.output,{mode:'default'});
    await page.waitForFunction(request=>window.__exactMusic.controls.some(m=>m.request===request&&m.action==='seek'&&m.value===34),second.request);
    await page.evaluate(request=>window.__exactMusic.position(request,47),second.request);
    await page.evaluate(request=>{
      // Reuse the synthetic bridge's error event, not real native audio.
      window.__exactMusic.fail(request,47);
    },second.request);
    await music.getByText('Synthetic decoder failure', {exact:true}).first().waitFor();
    await transport.click();
    await page.waitForFunction(()=>window.__readerFixture.nativeMessages.filter(m=>m.type==='music-audio-load').length===3);
    const retried=(await loads()).at(-1);
    assert.equal(retried.url,second.url);
    await page.waitForFunction(request=>window.__exactMusic.controls.some(m=>m.request===request&&m.action==='seek'&&m.value===47),retried.request);
    const queue=music.locator('[data-ui="mini-queue"]');
    await queue.locator('summary').click();
    await queue.getByRole('button',{name:'Stop playback',exact:true}).click();
    await page.waitForFunction(request=>window.__exactMusic.controls.some(m=>m.request===request&&m.action==='stop-fade'),retried.request);
    await music.getByRole('button',{name:'Play',exact:true}).first().waitFor();
    assert.equal((await loads()).length,3,'Stop does not auto-advance');
    await queue.locator('summary').click();
    await open();
    await native.getByRole('checkbox',{name:'Gapless native playback',exact:true}).check();
    await close();
    await music.getByRole('navigation',{name:'Music sections'}).getByRole('button',{name:'Library',exact:true}).click();
    await music.locator('.tsugi-library-overview').getByRole('button',{name:/Compatible recordings/}).first().click();
    await music.getByRole('button',{name:'Play all',exact:true}).click();
    await page.waitForFunction(()=>window.__readerFixture.nativeMessages.filter(m=>m.type==='music-audio-load').length===4);
    const gapless=(await loads()).at(-1).request;
    await page.evaluate(request=>window.__exactMusic.position(request,5),gapless);
    await page.waitForFunction(request=>window.__exactMusic.prefetch.some(m=>m.request===request&&m.gaplessEpoch>0),gapless);
    const offer=await page.evaluate(request=>window.__exactMusic.prefetch.filter(m=>m.request===request&&m.gaplessEpoch>0).at(-1),gapless);
    assert.ok(offer.url.endsWith('v=lmnopqrstuv'));
    await page.evaluate(({request,gaplessEpoch})=>window.__exactMusic.transition(request,gaplessEpoch),offer);
    await music.locator('.tsugi-mini-title').filter({hasText:'Gapless next track'}).waitFor();
    assert.equal((await loads()).length,4,'a gapless handoff never loads a second decoder from the renderer');
    // The full-size settings and quick picker share the exact same device IDs.
    // Opening the menu cannot itself change playback or enumerate the other engine.
    await page.evaluate(request=>window.__exactMusic.position(request,42),gapless);
    await page.waitForFunction(()=>window.__readerFixture.nativeMessages.filter(m=>m.type==='music-audio-load').length===4);
    const player=music.getByRole('region',{name:'Music player',exact:true});
    const picker=player.getByRole('button',{name:'Audio output',exact:true});
    const outputPanel=page.getByRole('dialog',{name:'Audio output',exact:true});
    // A migrated profile defaults to Inkline; fresh installations use Frosted
    // Glass, and many existing installations retain Classic. The output picker
    // must be independent of that choice, including the original flat slider.
    assert.equal(await player.locator('.oto-transport').getAttribute('data-transport-theme'),'inkline');
    for (const theme of ['classic','frosted']) {
      await page.setViewportSize({width:1861,height:1096});
      await player.getByRole('button',{name:'Expand player',exact:true}).click();
      const stage=music.getByRole('dialog',{name:'Now playing',exact:true});
      await stage.getByRole('button',{name:'Player settings',exact:true}).click();
      const playerSettings=stage.getByRole('dialog',{name:'Player settings',exact:true});
      await choosePlayerSetting(playerSettings.getByRole('combobox',{name:'Transport theme',exact:true}),theme);
      await choosePlayerSetting(playerSettings.getByRole('combobox',{name:'Seek bar theme',exact:true}),theme==='classic'?'regular':'frosted');
      await playerSettings.getByRole('button',{name:'Close',exact:true}).click();
      await stage.getByRole('button',{name:'Minimise player',exact:true}).click();
      assert.equal(await player.locator('.oto-transport').getAttribute('data-transport-theme'),theme);
      await picker.click();
      await outputPanel.getByRole('button',{name:'Fixture Bluetooth headset',exact:true}).waitFor();
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'quick-music-output-'+theme+'.png'),animations:'disabled'});
      await page.keyboard.press('Escape');
      await outputPanel.waitFor({state:'hidden'});
      assert.equal((await loads()).length,4,'transport preference and device menu never reload playback');
    }
    for(const [width,height] of [[1861,1096],[768,610],[440,850],[320,520]]){
      await page.setViewportSize({width,height});
      const before=await page.evaluate(()=>window.__exactMusic.outputQueries);
      await picker.click();
      await outputPanel.getByRole('button',{name:'Fixture Bluetooth headset',exact:true}).waitFor();
      assert.equal(await outputPanel.getByRole('button',{name:'System default',exact:true}).getAttribute('aria-pressed'),'true');
      assert.equal(await page.evaluate(()=>window.__exactMusic.outputQueries),before+1,'only opening the picker queries Windows inventory');
      const bounds=await outputPanel.boundingBox();
      const trigger=await picker.boundingBox();
      assert.ok(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=width+.5&&bounds.y+bounds.height<=height+.5&&trigger.x>=0&&trigger.x+trigger.width<=width+.5,JSON.stringify({bounds,trigger,width,height}));
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'quick-music-output-'+width+'.png'),animations:'disabled'});
      await page.keyboard.press('Escape');
      await outputPanel.waitFor({state:'hidden'});
      assert.ok(await picker.evaluate(el=>document.activeElement===el),'Escape restores focus to the device icon');
    }
    await page.setViewportSize({width:1861,height:1096});
    await picker.click();
    await outputPanel.getByRole('button',{name:'Fixture Bluetooth headset',exact:true}).click();
    assert.equal((await loads()).length,4,'selecting a device pauses without surprising playback');
    assert.equal(await outputPanel.getByRole('button',{name:'Fixture Bluetooth headset',exact:true}).getAttribute('aria-pressed'),'true');
    await outputPanel.getByRole('button',{name:'Resume playback',exact:true}).click();
    await page.waitForFunction(()=>window.__readerFixture.nativeMessages.filter(m=>m.type==='music-audio-load').length===5);
    const bluetoothLoad=(await loads()).at(-1);
    assert.deepEqual(bluetoothLoad.output,{mode:'wasapi-shared',device:bluetoothOutput},'Bluetooth uses the exact selected shared Windows endpoint');
    await page.waitForFunction(request=>window.__exactMusic.controls.some(m=>m.request===request&&m.action==='seek'&&m.value===42),bluetoothLoad.request);
    await music.locator('.tsugi-mini-title').filter({hasText:'Gapless next track'}).waitFor();
    await page.evaluate(()=>{window.__exactMusic.devices=window.__exactMusic.devices.slice(0,1);window.__exactMusic.unplug();});
    await music.getByText('Windows couldn’t use the selected output. Reconnect it or choose another device, then press Play.',{exact:true}).first().waitFor();
    await picker.click();
    await outputPanel.getByRole('button',{name:'Selected device unavailable',exact:true}).waitFor();
    assert.equal(await outputPanel.getByRole('button',{name:'Selected device unavailable',exact:true}).isEnabled(),false);
    await outputPanel.getByRole('button',{name:'System default',exact:true}).click();
    assert.equal((await loads()).length,5,'lost Bluetooth output never auto-resumes to speakers');
    assert.equal(await outputPanel.getByRole('button',{name:'Resume playback',exact:true}).count(),0,'already-paused playback does not offer a surprise restart');
    await page.keyboard.press('Escape');
    await outputPanel.waitFor({state:'hidden'});
    const dockToggle=player.getByRole('button',{name:'Open listening panel',exact:true});
    await dockToggle.click();
    const dock=music.getByRole('complementary',{name:'Listening panel',exact:true});
    await dock.getByRole('button',{name:'Audio output',exact:true}).click();
    await outputPanel.waitFor();
    await page.keyboard.press('Escape');
    await outputPanel.waitFor({state:'hidden'});
    assert.ok(await dock.isVisible(),'closing output popover never closes the listening panel');
    await dock.getByRole('button',{name:'Close listening panel',exact:true}).click();
    await player.getByRole('button',{name:'Expand player',exact:true}).click();
    const expanded=music.getByRole('dialog',{name:'Now playing',exact:true});
    const expandedPicker=expanded.getByRole('button',{name:'Audio output',exact:true});
    for(const [width,height] of [[1861,1096],[440,850]]){
      await page.setViewportSize({width,height});
      await expandedPicker.click();
      await outputPanel.waitFor();
      const bounds=await outputPanel.boundingBox();
      assert.ok(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=width+.5&&bounds.y+bounds.height<=height+.5,JSON.stringify(bounds));
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'quick-music-output-expanded-'+width+'.png'),animations:'disabled'});
      await page.keyboard.press('Escape');
      await outputPanel.waitFor({state:'hidden'});
      assert.ok(await expanded.isVisible(),'closing output popover never minimizes the expanded player');
      assert.ok(await expandedPicker.evaluate(el=>document.activeElement===el),'expanded popover restores focus');
    }
    console.log('PASS: quick Bluetooth output picker, same queue/position, explicit resume, unplug safety, compact placement and expanded keyboard focus.');
    console.log('PASS: the accepted gapless epoch advances the real queue without a second renderer load.');
    console.log('PASS: exact WASAPI bridge routing, fail-closed output loss, explicit resume at 34 seconds, decoder retry at 47 seconds, and Stop without auto-advance.');
  } finally { await page.close(); }
}
