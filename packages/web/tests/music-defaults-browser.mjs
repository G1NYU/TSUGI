import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { openWorkspacePlayerSettings } from './music-settings-entry-browser.mjs';

export async function verifyMusicDefaultsBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  if(screenshotDir) await mkdir(screenshotDir,{recursive:true});
  const stageKey='tsugi-desktop-player-stage-v1', paletteKey='aiokai-desktop-player-theme-v1', accentKey='tsugi-global-accent-v1';
  for(const width of [2048,440]) {
    const page=await browser.newPage({viewport:{width,height:width===2048?1124:850},locale:'en-GB',reducedMotion:'reduce'});
    try {
      page.setDefaultTimeout(20000);
      await page.addInitScript({content:'('+installDesktopFixture.toString()+')(true,"Original fixture track",false,false);'+`
        localStorage.setItem('tsugi-startup-area-v1','"music"');
        localStorage.setItem('tsugi-onboarding-complete-v1','true');
        localStorage.setItem('tsugi-frosted-player-notice-v1','true');
        localStorage.setItem('tsugi.landscape.local-only','true');
        localStorage.setItem('aiostreams-desktop-music-remember-v1','true');
        localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9',kind:'youtube-music',url:'https://music.youtube.com/'}]));
      `});
      await page.route('**/*',route=>{
        const url=new URL(route.request().url());
        if(url.origin===origin)return route.continue();
        if(url.hostname==='lh3.googleusercontent.com')return route.fulfill({contentType:'image/svg+xml',headers:{'access-control-allow-origin':'*'},body:'<svg xmlns="http://www.w3.org/2000/svg" width="544" height="544"><rect width="544" height="544" fill="#222222"/><circle cx="340" cy="210" r="115" fill="#555555"/><path d="M0 500 190 210 350 420 450 130 544 500Z" fill="#323232"/></svg>'});
        return route.abort();
      });
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      const music=page.locator('[data-page="music"]');
      await page.locator(':root[data-tsugi-theme="matte"][data-tsugi-accent="graphite"]').waitFor({state:'attached'});
      assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--tsugi-accent-solid').trim().toUpperCase()),'#28292E');
      const drawer=await openWorkspacePlayerSettings(music);
      const layout=drawer.getByRole('group',{name:'Player layout'});
      await layout.scrollIntoViewIfNeeded();
      assert.equal(await layout.getAttribute('data-value'),'tape');
      if(screenshotDir) await page.screenshot({path:join(screenshotDir,'music-default-layout-'+width+'.png'),animations:'disabled'});
      await drawer.getByRole('button',{name:'Close',exact:true}).click();
      await drawer.waitFor({state:'hidden'});
      await music.getByRole('region',{name:'Featured music',exact:true}).getByRole('button',{name:'Play',exact:true}).click();
      const mini=music.getByRole('region',{name:'Music player',exact:true});
      await mini.getByRole('button',{name:'Pause',exact:true}).waitFor();
      await mini.getByRole('button',{name:'Expand player',exact:true}).click();
      const player=page.locator('.oto-player[data-stage="tape"]');
      await player.waitFor({state:'visible'});
      if(screenshotDir) await page.screenshot({path:join(screenshotDir,'music-default-tape-'+width+'.png'),animations:'disabled'});
      assert.ok(await player.evaluate(node=>node.scrollWidth<=node.clientWidth+1),'no horizontal player overflow');
      await player.getByRole('button',{name:'Minimise player',exact:true}).click();
      await player.waitFor({state:'hidden'});
      await music.getByRole('button',{name:'App settings',exact:true}).click();
      const settings=page.getByRole('dialog',{name:'App settings',exact:true});
      const matte=settings.getByRole('button',{name:'Matte black',exact:true});
      const graphite=settings.getByRole('button',{name:'Graphite',exact:true});
      await matte.scrollIntoViewIfNeeded();
      assert.equal(await matte.getAttribute('aria-pressed'),'true');
      if(screenshotDir) await page.screenshot({path:join(screenshotDir,'music-default-palette-'+width+'.png'),animations:'disabled'});
      await graphite.scrollIntoViewIfNeeded();
      assert.equal(await graphite.getAttribute('aria-pressed'),'true');
      if(screenshotDir) await page.screenshot({path:join(screenshotDir,'music-default-accent-'+width+'.png'),animations:'disabled'});
      // Capture explicit historical values, then reload the same profile. No
      // migration should replace these valid preferences with the new defaults.
      await page.evaluate(([layout,theme,accent])=>{
        localStorage.setItem(layout,JSON.stringify({id:'default',imported:null}));
        localStorage.setItem(theme,JSON.stringify('sumi'));
        localStorage.setItem(accent,JSON.stringify('coral'));
      },[stageKey,paletteKey,accentKey]);
      await page.reload({waitUntil:'domcontentloaded'});
      await page.locator(':root[data-tsugi-theme="sumi"][data-tsugi-accent="coral"]').waitFor({state:'attached'});
      const old=await openWorkspacePlayerSettings(music);
      assert.equal(await old.getByRole('group',{name:'Player layout'}).getAttribute('data-value'),'default');
      assert.deepEqual(await page.evaluate(([l,t,a])=>[JSON.parse(localStorage.getItem(l)).id,JSON.parse(localStorage.getItem(t)),JSON.parse(localStorage.getItem(a))],[stageKey,paletteKey,accentKey]),['default','sumi','coral']);
      console.log('PASS Music defaults + explicit legacy preferences',width);
    } finally { await page.close(); }
  }
}
