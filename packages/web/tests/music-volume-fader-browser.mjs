import assert from 'node:assert/strict';
import { join } from 'node:path';

export async function verifyMusicVolumeFaderBrowser({browser,origin,screenshotDir}) {
  const page=await browser.newPage({viewport:{width:340,height:280},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(12_000);
  try{
    await page.addInitScript(()=>{
      let observer;
      const snapshot={available:true,loading:false,paused:false,position:23,duration:183,volume:.7,title:'Floating fixture track',artist:'Original artist',epoch:7};
      window.__faderCommands=[];
      window.__tsugiFloatingMusic={
        send(message){
          if(message.type==='control')window.__faderCommands.push(message);
          if(message.type==='control'&&message.command.action==='volume')snapshot.volume=message.command.value;
          if(message.type==='ready'||message.type==='control')queueMicrotask(()=>observer?.({pinned:true,snapshot:{...snapshot}}));
        },
        subscribe(listener){observer=listener;return()=>{observer=undefined;};},
      };
    });
    await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    const panel=page.getByRole('main',{name:'Floating Music player',exact:true});
    await panel.getByRole('heading',{name:'Floating fixture track',exact:true}).waitFor();
    const slider=panel.getByRole('slider',{name:'Volume',exact:true});
    const paint=await slider.evaluate(node=>{
      const rect=node.getBoundingClientRect(), style=getComputedStyle(node), thumb=getComputedStyle(node,'::-webkit-slider-thumb');
      return {style:node.dataset.ui, width:rect.width,height:rect.height,bg:style.backgroundImage,thumbWidth:thumb.width, right:rect.right};
    });
    assert.equal(paint.style,'music-volume-fader');
    assert.match(paint.bg,/repeating-linear-gradient/);
    assert.ok(paint.width>=48&&paint.height>=36&&paint.right<=340);
    assert.equal(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    if (screenshotDir) await page.screenshot({path:join(screenshotDir,'floating-music-hardware-fader.png'),animations:'disabled'});
    await slider.press('ArrowLeft');
    await page.waitForFunction(()=>window.__faderCommands.some(m=>m.epoch===7&&m.command.action==='volume'&&m.command.value===.69));
    await panel.getByRole('button',{name:'Mute',exact:true}).click();
    await panel.getByRole('button',{name:'Unmute',exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>window.__faderCommands.map(m=>m.command.value)),[.69,0,.69]);
    assert.equal(await page.locator('audio,video,[data-page="music"]').count(),0);
    console.log('PASS: shared Music fader paints and sends native-window volume, mute and restore without a second player.',paint);
  }finally{await page.close();}
}
