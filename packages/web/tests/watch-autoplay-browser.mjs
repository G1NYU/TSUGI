import assert from 'node:assert/strict';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifyWatchAutoplayBrowser({ browser, origin, installDesktopFixture, screenshotDir }) {
  const page = await browser.newPage({ viewport: { width: 2560, height: 1440 }, locale: 'en-GB' });
  page.setDefaultTimeout(13_000);
  try {
    await page.route('**/*', route =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
    );
    await page.addInitScript({ content: '('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')();('+function(){
      const fixture=window.__stremioFixture;
      fixture.boardFixture=true;
      fixture.profiles[0].sources=[{sourceId:102,enabled:true,manifest:{
        id:'fixture.102',name:'Movie streams',version:'1.0.0',resources:['stream'],
        configurable:false,configurationRequired:false,p2p:false,adult:false,catalogs:[],
      }}];
      fixture.profiles[0].history=[{progress:{
        mediaType:'movie',itemId:'tt90001',videoId:'tt90001',title:'Fixture cinema film',
        episodeTitle:null,positionMs:18000,durationMs:120000,completed:false,
      },updatedAt:Date.now()}];
      localStorage.setItem('tsugi.landscape.local-only','true');
    }.toString()+')();' });
    await page.goto(origin);
    await page.getByRole('button',{name:'Movies & TV',exact:true}).first().click();
    const watch=page.locator('[data-page="direct-watch"]');
    await watch.locator('[data-ui="watch-profile-picker"]').getByRole('button',{name:'Default 1 addons',exact:true}).click();
    const hub=watch.locator('[data-ui="watch-hub-picker"]');
    await hub.locator('[data-watch-destination="standalone"]').click();
    await hub.getByRole('button',{name:'Continue',exact:true}).click();
    const nav=watch.locator('.tsugi-watch-nav');
    const config=watch.locator('[data-ui="watch-settings-navigation"]');
    const settings=watch.locator('[data-ui="watch-playback-settings"]');
    const card=settings.locator('[data-name="autoplay-stream-filters"]');
    const resolution=card.getByRole('combobox',{name:'Maximum resolution',exact:true});
    const size=card.getByRole('combobox',{name:'Maximum file size',exact:true});
    const openSettings=async()=>{
      await nav.getByRole('button',{name:'Settings',exact:true}).click();
      await config.getByRole('button',{name:'Playback',exact:true}).click();
      await card.waitFor();
    };
    const closeSettings=()=>config.getByRole('button',{name:'Back to streaming hub',exact:true}).click();
    const choose=async(trigger,label)=>{
      await trigger.press('Enter');
      const option=page.getByRole('option',{name:label,exact:true});
      await option.focus();
      await option.press('Enter');
      assert.equal((await trigger.textContent()).trim(),label);
      assert.equal(await trigger.evaluate(node=>document.activeElement===node),true,'keyboard selection returns focus to the control');
    };
    const capture=async (width)=>{
      const clearance=await settings.evaluate(node=>{
        for(let container=node.parentElement;container;container=container.parentElement)container.scrollTop=0;
        const title=node.querySelector('[data-ui="settings-header"]').getBoundingClientRect();
        const search=node.querySelector('[data-ui="settings-search"]').getBoundingClientRect();
        const close=document.querySelector('[data-ui="window-controls"] button:last-child').getBoundingClientRect();
        return {searchGap:title.top-search.bottom,closeGap:search.top-close.bottom,closeRight:innerWidth-close.right};
      });
      // The settings search is intentionally above the panel heading.
      assert.ok(clearance.searchGap>=0&&clearance.closeGap>=0&&clearance.closeRight>=0,
        `${width}px: header, search and window close need separate space: ${JSON.stringify(clearance)}`);
      await card.scrollIntoViewIfNeeded();
      const bounds=await card.evaluate(node=>{
        const area=node.getBoundingClientRect();
        const section=node.closest('[data-ui="settings-panel"]');
        const adjacent=section.querySelector('[data-name="versions"]').getBoundingClientRect();
        const fields=[...node.querySelectorAll('button[role="combobox"]')].map(button=>{
          const rect=button.getBoundingClientRect();
          return {left:rect.left,right:rect.right,width:rect.width,height:rect.height};
        });
        return {left:area.left,right:area.right,adjacentLeft:adjacent.left,adjacentRight:adjacent.right,fields};
      });
      assert.ok(Math.abs(bounds.left-bounds.adjacentLeft)<1&&Math.abs(bounds.right-bounds.adjacentRight)<1,'autoplay card shares the Versions gutters');
      assert.ok(bounds.fields.every(field=>field.left>bounds.left&&field.right<bounds.right&&field.width>=44&&field.height>=40),String(width)+'px controls stay inside shared card: '+JSON.stringify(bounds));
      assert.ok(Math.abs(bounds.fields[0].right-bounds.fields[1].right)<1,'control ends align');
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-autoplay-settings-'+width+'.png'),animations:'disabled'});
    };
    const firstVersion=settings.getByRole('switch',{name:'Auto-play the first version',exact:true});
    const measureSwitch=()=>firstVersion.evaluate(track=>{
      const slot=track.getBoundingClientRect();
      const knob=track.querySelector('.UI-Switch__thumb').getBoundingClientRect();
      const on=track.getAttribute('aria-checked')==='true';
      const rtl=getComputedStyle(track).direction==='rtl';
      return {top:knob.top-slot.top,bottom:slot.bottom-knob.bottom,end:on!==rtl?slot.right-knob.right:knob.left-slot.left};
    });
    const checkSwitch=async(width)=>{
      const assertCentered=async()=>{
        const {top,bottom,end}=await measureSwitch();
        assert.ok(top>=1&&Math.abs(top-bottom)<=0.1&&Math.abs(top-end)<=0.1,
          `${width}px: switch thumb must be centered in the end cap (top ${top}, bottom ${bottom}, end ${end})`);
      };
      const checkEndpoints=async()=>{
        await assertCentered();
        await firstVersion.press('Space');
        assert.equal(await firstVersion.evaluate(button=>button.matches(':focus-visible')),true);
        assert.equal(await firstVersion.getAttribute('aria-checked'),'false');
        await assertCentered();
        await firstVersion.press('Space');
        assert.equal(await firstVersion.getAttribute('aria-checked'),'true');
      };
      await firstVersion.hover();
      await checkEndpoints();
      await page.evaluate(()=>document.documentElement.dir='rtl');
      await checkEndpoints();
      await page.evaluate(()=>document.documentElement.removeAttribute('dir'));
    };
    await page.emulateMedia({reducedMotion:'reduce'});
    await openSettings();
    assert.equal((await resolution.textContent()).trim(),'Any resolution');
    assert.equal((await size.textContent()).trim(),'No size limit');
    await settings.getByRole('switch',{name:'Auto-play the first version',exact:true}).click();
    await choose(resolution,'720p');
    await choose(size,'1 GB');
    await config.getByRole('button',{name:'Player',exact:true}).click();
    await config.getByRole('button',{name:'Playback',exact:true}).click();
    assert.equal((await resolution.textContent()).trim(),'720p');
    assert.equal((await size.textContent()).trim(),'1 GB');
    await checkSwitch(2560);
    await capture(2560);
    await page.setViewportSize({width:440,height:820});
    await checkSwitch(440);
    await capture(440);
    await closeSettings();

    const player=watch.locator('[data-ui="direct-watch-player"]');
    const streams=page.locator('[data-ui="watch-stream-groups"]');
    const history=watch.locator('[data-ui="watch-continue-shelf"] [data-ui="wide-card"]').filter({hasText:'Fixture cinema film'}).first();
    const openTitle=async()=>{
      await history.locator('button').first().click();
      const title=watch.locator('[data-ui="watch-play-title"]:visible');
      const target=page.locator('[data-ui="watch-play-title"]:visible, [data-ui="watch-stream-groups"]:visible, [data-ui="direct-watch-player"]:visible');
      await target.first().waitFor();
      if(!await streams.isVisible()&&!await player.isVisible())await title.click();
    };
    const prepared=()=>page.evaluate(()=>window.__stremioFixture.calls.filter(call=>call.action?.kind==='prepare-media').map(call=>call.action.optionIndex));
    await openTitle();
    await player.locator('[data-ui="player-controls"]:not([data-loading])').waitFor();
    assert.deepEqual(await prepared(),[0],'automatic start only launches the eligible HD stream');
    await player.hover();
    await player.getByRole('button',{name:'Back',exact:true}).click();
    await player.waitFor({state:'detached'});
    // This fixture returns compatible streams but neither reports a file size.
    await page.evaluate(()=>{window.__stremioFixture.directNextFixture=true;});
    await page.setViewportSize({width:2560,height:1440});
    const playTitle=watch.locator('[data-ui="watch-play-title"]:visible');
    if(await playTitle.isVisible())await playTitle.click();
    else await openTitle();
    await streams.getByText('No stream matches your autoplay filters. Choose a stream.',{exact:true}).waitFor();
    const manual=streams.locator('[data-ui="version"]').filter({hasText:'Alternate fixture'});
    await manual.waitFor();
    assert.deepEqual(await prepared(),[0],'when nothing matches, autoplay does not silently bypass the cap');
    await manual.getByRole('button',{name:/^(Play|Resume)$/}).click();
    await player.locator('[data-ui="player-controls"]:not([data-loading])').waitFor();
    assert.deepEqual(await prepared(),[0,1],'manual choice remains available and retains the original native index');
    console.log('PASS: Watch autoplay caps, keyboard focus, geometry, saved settings and manual override');
  } catch(error) {
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-autoplay-failure.png')});
    throw error;
  } finally { await page.close(); }
}
