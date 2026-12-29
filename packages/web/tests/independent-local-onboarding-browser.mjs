import assert from 'node:assert/strict';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

// Real bundled Windows desktop renderer, with no server, credentials, imported
// preferences or user data. All provider access is blocked except the explicit
// synthetic AIO connection below. The baseline confirms the misleading gate.
export async function verifyIndependentLocalOnboarding({browser,origin,installDesktopFixture,screenshotDir}) {
  if(process.env.TSUGI_EDITION!=='kai')return;
  const baseline=process.env.TSUGI_LOCAL_MODE_BASELINE==='1';
  for(const [width,height] of [[1440,900],[440,850]]){
    const page=await browser.newPage({viewport:{width,height},locale:'en-GB',reducedMotion:'reduce'});
    page.setDefaultTimeout(25000);
    const requests=[],errors=[];
    const base=origin+'/local-mode-fixture-api';
    const photo=async name=>screenshotDir&&page.screenshot({path:join(screenshotDir,'local-mode-'+name+'-'+width+'.png'),animations:'disabled'});
    page.on('pageerror',error=>errors.push(String(error)));
    try {
      await page.addInitScript({content:'('+installDesktopFixture.toString()+')(false,"Fixture native track",false,false);('+installStremioFixture.toString()+')(false);'});
      await page.route('**/*',route=>{
        const url=new URL(route.request().url()),path=url.pathname;
        if(url.origin===origin&&!path.startsWith('/local-mode-fixture-api'))return route.continue();
        if(url.origin!==origin)return route.abort();
        requests.push({path,method:route.request().method()});
        if(path.endsWith('/System/Info/Public'))return route.fulfill({json:{Id:'local-mode-fixture',ServerName:'Local mode AIO fixture',aiostreams:{features:{}}}});
        if(path.endsWith('/Users/Public'))return route.fulfill({json:[{Id:'local-mode-viewer',Name:'Fixture viewer',HasPassword:true,Policy:{},Configuration:{}}]});
        if(path.endsWith('/QuickConnect/Enabled'))return route.fulfill({json:false});
        return route.fulfill({status:401,json:{}});
      });
      const home=page.locator('[data-page="desktop-landing"]:visible');
      const server=page.locator('[data-page="sign-in"][data-name="servers"]:visible');
      const music=page.locator('[data-page="music"]:visible'),read=page.locator('[data-page="read"]:visible,[data-page="read-setup"]:visible,[data-page="books"]:visible').first(),vault=page.locator('[data-page="vault"]:visible');
      const homeNav=()=>home.getByRole('navigation',{name:'Media sections'});
      const rail=()=>page.locator('[data-ui="tsugi-desktop-rail"]:visible').first();
      const bounds=()=>page.evaluate(()=>({viewport:innerWidth,scroll:document.documentElement.scrollWidth}));
      const localOnly=async()=>{
        const snapshot=await page.evaluate(()=>({server:localStorage.getItem('aiostreams-web-server'),servers:localStorage.getItem('aiostreams-web-servers'),credentials:localStorage.getItem('jellyfin_credentials'),
          watchCalls:window.__stremioFixture.calls.map(call=>call.action?.kind)}));
        assert.equal(snapshot.server,null);assert.ok(snapshot.servers===null||JSON.parse(snapshot.servers).length===0);assert.equal(snapshot.credentials,null);
        assert.ok(!snapshot.watchCalls.some(kind=>/auth|import|connect|catalogue|playback/i.test(kind??'')),JSON.stringify(snapshot.watchCalls));
        assert.deepEqual(requests,[],'no AIO API before explicit Connect');
      };
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      if(baseline){
        await server.getByRole('textbox',{name:'Server address'}).waitFor();
        await photo('baseline-server-prompt');
        await server.getByRole('navigation',{name:'Media sections'}).getByRole('button',{name:width===1440?'Music':'Read',exact:true}).click();
        await (width===1440?music:read).waitFor();
        await localOnly();
        console.log('BASELINE: fresh Auto opens AIO server prompt; existing local footer escape works',width);
        continue;
      }
      await home.waitFor();
      assert.equal(await home.getAttribute('data-view'),'welcome');
      await home.getByText('Music, Reader and Vault work without an AIOStreams server.',{exact:false}).waitFor();
      assert.equal(await server.count(),0);
      const dock=homeNav().locator('.tsugi-hub-dock');
      await dock.scrollIntoViewIfNeeded();
      const labels=await dock.locator('.tsugi-hub-dock-label').evaluateAll(nodes=>nodes.map(el=>({label:el.textContent,opacity:getComputedStyle(el).opacity})));
      assert.ok(labels.every(label=>label.opacity==='1'),JSON.stringify(labels));
      const size=await bounds();assert.ok(size.scroll<=size.viewport+1,JSON.stringify(size));
      await photo('fresh-home');
      const start=width===1440?'Music':'Read',first=width===1440?music:read,second=width===1440?read:music;
      await homeNav().getByRole('button',{name:start,exact:true}).click();
      await first.waitFor();
      await photo(start.toLowerCase()+'-direct');
      await localOnly();
      // Independent hubs can be selected in either order; no fake account.
      await rail().locator('.tsugi-rail-media button[data-name="'+(start==='Music'?'read':'music')+'"]').click();
      await second.waitFor();
      await photo('both');
      await localOnly();
      await rail().getByRole('button',{name:'All media',exact:true}).click();
      await home.waitFor();
      // Existing startup choice is stored by its real UI and applies on reload.
      await home.getByRole('button',{name:'Introduction',exact:true}).click();
      const intro=page.locator('dialog[data-ui="tsugi-onboarding"][open]');
      await intro.locator('#tsugi-home-start').selectOption(start==='Music'?'music':'read');
      await intro.getByRole('button',{name:'Enter Tsugi',exact:true}).click();
      await intro.waitFor({state:'detached'});
      await page.reload({waitUntil:'domcontentloaded'});
      await first.waitFor();
      await localOnly();
      await rail().locator('.tsugi-rail-media button[data-name="video"]').click();
      await server.getByRole('textbox',{name:'Server address'}).waitFor();
      await server.getByText('No AIOStreams server required for these sections.',{exact:true}).waitFor();
      await photo('optional-aio');
      await localOnly();
      await server.getByRole('navigation',{name:'Media sections'}).getByRole('button',{name:'Vault',exact:true}).click();
      await vault.waitFor();
      await photo('vault');
      await localOnly();
      // Later, deliberately connect a synthetic endpoint, but do not sign in.
      await vault.locator('[data-ui="tsugi-desktop-rail"] .tsugi-rail-media button[data-name="video"]').click();
      await server.getByRole('textbox',{name:'Server address'}).fill(base);
      await server.getByRole('button',{name:'Connect',exact:true}).click();
      const picker=page.locator('[data-page="sign-in"][data-name="user-picker"]:visible');
      await picker.getByText('Fixture viewer',{exact:true}).waitFor();
      assert.ok(requests.some(r=>r.path.endsWith('/System/Info/Public')));
      assert.ok(requests.every(r=>r.method==='GET'),'setup never signs in or mutates a provider');
      assert.equal(await page.evaluate(()=>localStorage.getItem('jellyfin_credentials')),null);
      await picker.getByRole('button',{name:'Music',exact:true}).click();await music.waitFor();
      const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('aiostreams-web-server')));
      assert.equal(saved,base,'local navigation retains explicit server selection');
      assert.deepEqual(errors,[]);
      console.log('PASS independent local first run, both workspaces, startup persistence, optional AIO auth barrier, Vault',width);
    }catch(error){await photo('failure');console.log('local onboarding failure',width,await page.evaluate(()=>document.body.innerText.slice(0,2000)));throw error;}
    finally{await page.close();}
  }
}
