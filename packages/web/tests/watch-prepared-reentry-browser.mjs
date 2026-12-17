import assert from 'node:assert/strict';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

/** Observe mounts and frame samples, including setup that disappears before
 * a WebDriver visibility assertion made after the hub appears can detect it. */
export async function verifyWatchPreparedReentryBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  for(const [width,height] of [[2048,1124],[390,844]]){
    const page=await browser.newPage({viewport:{width,height},locale:'en-GB'});
    page.setDefaultTimeout(16000);
    try{
      await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
      await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')();('+function(){
        localStorage.setItem('tsugi-onboarding-complete-v1','true');
        localStorage.setItem('tsugi-startup-area-v1','"music"');
        localStorage.setItem('tsugi-remembered-watch-profile-v1','1');
        localStorage.setItem('tsugi-streaming-destination-v1','"home"');
        localStorage.setItem('tsugi.vault.intro','seen');
        localStorage.setItem('tsugi.landscape.local-only','true');
        const fixture=window.__stremioFixture;
        fixture.profiles[0].watchSetup={tmdbConnected:true,accountProvider:'nuvio'};
        window.__readerFixture.installed=true;
        const host=window.aiostreamsApp,send=host.send.bind(host);
        host.send=message=>{
          const action=message.action?.action?.kind;
          if(message.type==='stremio-request'&&(action==='watch-setup-status'||action==='list')){
            setTimeout(()=>send(message),action==='list'?120:90);
          }else send(message);
        };
        window.__observeWatchEntry=()=>{
          const watch='[data-page="direct-watch"]';
          const gate=watch+' [data-ui="watch-required-setup"]';
          const picker=watch+' [data-ui="watch-profile-picker"]';
          const selector=gate+','+picker;
          const state={mounts:[],frames:[]};
          const seen=new Set();
          const record=node=>{
            if(node instanceof Element&&!seen.has(node)){
              seen.add(node);
              if(node.matches('[data-ui="watch-required-setup"],[data-ui="watch-profile-picker"]'))state.mounts.push(node.getAttribute('data-ui'));
            }
          };
          const observer=new MutationObserver(entries=>{
            for(const entry of entries){
              for(const node of entry.addedNodes){
                if(!(node instanceof Element))continue;
                if(node.matches(selector)||entry.target instanceof Element&&entry.target.closest(watch)&&node.matches('[data-ui="watch-required-setup"],[data-ui="watch-profile-picker"]'))record(node);
                for(const child of node.querySelectorAll(selector))record(child);
              }
            }
          });
          observer.observe(document.documentElement,{childList:true,subtree:true});
          let frame=requestAnimationFrame(function tick(){
            const node=document.querySelector(selector);
            if(node?.getClientRects().length&&getComputedStyle(node).visibility==='visible')state.frames.push(node.getAttribute('data-ui'));
            frame=requestAnimationFrame(tick);
          });
          return ()=>{
            observer.disconnect();cancelAnimationFrame(frame);return state;
          };
        };
      }.toString()+')();'});
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      const dock=()=>page.locator('.tsugi-rail-media:visible:not([inert] *)');
      const watch=page.locator('[data-page="direct-watch"]:visible');
      const home=watch.locator('[data-ui="stremio-addon-settings"][data-watch-pane="home"]');
      const enter=async label=>{
        const callCount=await page.evaluate(()=>window.__stremioFixture.calls.length);
        await page.evaluate(()=>{window.__finishWatchObservation=window.__observeWatchEntry();});
        await dock().getByRole('button',{name:'Movies & TV',exact:true}).click();
        await home.waitFor();
        const evidence=await page.evaluate(start=>{
          const result=window.__finishWatchObservation();
          const calls=window.__stremioFixture.calls.slice(start);
          return {...result,verified:calls.filter(call=>call.action?.kind==='watch-setup-status').map(call=>call.profileId)};
        },callCount);
        assert.deepEqual({mounts:evidence.mounts,frames:evidence.frames},{mounts:[],frames:[]},label+' opens without mounting or painting setup or profile selection');
        assert.ok(evidence.verified.length&&evidence.verified.every(profileId=>profileId===1),label+' still rechecks the native active profile');
      };
      await enter('Music');
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'watch-prepared-reentry-'+width+'.png'),animations:'disabled'});
      await dock().getByRole('button',{name:'Read',exact:true}).click();
      await page.locator('[data-page="read"]:visible').waitFor();
      await enter('Reader');
      await dock().getByRole('button',{name:'Vault',exact:true}).click();
      await page.locator('[data-page="vault"]:visible').waitFor();
      await enter('Vault');
      // An unreadable verification response is not a request to reconfigure
      // or permission to enter the workspace. Recovery rechecks the bridge.
      await dock().getByRole('button',{name:'Music',exact:true}).click();
      await page.locator('[data-page="music"]:visible').waitFor();
      await page.evaluate(()=>{window.__stremioFixture.profiles[0].watchSetup={tmdbConnected:'invalid fixture status',accountProvider:'nuvio'};});
      await dock().getByRole('button',{name:'Movies & TV',exact:true}).click();
      const retry=watch.getByRole('button',{name:'Check saved connections again',exact:true});
      await retry.waitFor();
      await watch.getByRole('alert').waitFor();
      assert.equal(await watch.locator('[data-ui="watch-required-setup"]').count(),0,'malformed native status must not be mistaken for missing setup');
      assert.equal(await home.count(),0,'unverified native result prevents hub entry');
      await page.evaluate(()=>{window.__stremioFixture.profiles[0].watchSetup={tmdbConnected:true,accountProvider:'nuvio'};});
      await retry.click();
      await home.waitFor();
      // Keep native verification authoritative. Missing setup on a new
      // visit must not accidentally inherit the previous successful result.
      await dock().getByRole('button',{name:'Music',exact:true}).click();
      await page.locator('[data-page="music"]:visible').waitFor();
      await page.evaluate(()=>{window.__stremioFixture.profiles[0].watchSetup={tmdbConnected:false,accountProvider:null};});
      await dock().getByRole('button',{name:'Movies & TV',exact:true}).click();
      const gate=watch.locator('[data-ui="watch-required-setup"]');
      await gate.getByRole('textbox',{name:'TMDB v3 API key',exact:true}).waitFor();
      assert.equal(await home.count(),0,'incomplete connections still require the setup form');
      await gate.getByRole('button',{name:'Back',exact:true}).click();
      await watch.locator('[data-ui="watch-profile-picker"]').getByRole('button',{name:/Default/}).waitFor();
      console.log('PASS: prepared Movies reentry from Music, Reader and Vault does not mount or paint setup/profile selection; read errors can retry; incomplete setup and Back still work at '+width+'px.');
    }finally{await page.close();}
  }
}
