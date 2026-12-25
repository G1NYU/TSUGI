import assert from 'node:assert/strict';
import { join } from 'node:path';

export async function verifyTsugiWhatsNewBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  if(process.env.TSUGI_DISTRIBUTION!=='tsugi'||process.env.TSUGI_EDITION!=='kai')return;
  for (const [width,height] of [[2560,1440],[440,840]]) {
    const page=await browser.newPage({viewport:{width,height},locale:'en-GB',reducedMotion:'reduce'});
    try {
      await page.addInitScript({content:`(${installDesktopFixture.toString()})(false,'Fixture',false,false);`});
      await page.addInitScript(()=>{
        if(window.top!==window)return;
        window.aiostreamsApp.tsugiInstalledVersion='1.1.0';
        if(sessionStorage.getItem('notice-test-initialized'))return;
        sessionStorage.setItem('notice-test-initialized','yes');
        localStorage.setItem('tsugi-update-auto-check-v1','off');
        localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('welcome'));
        localStorage.setItem('tsugi-onboarding-complete-v1','true');
      });
      const notice=page.locator('.tsugi-whats-new-toast[data-sonner-toast]');
      const home=page.locator('[data-page="desktop-landing"]:visible');
      const reader=page.locator('[data-page="read"]:visible');
      await page.goto(origin+'/#/');
      await home.waitFor();await notice.waitFor();
      assert.match(await notice.innerText(),/AIOStreams/);
      assert.match(await notice.innerText(),/Tape Deck/);
      assert.match(await notice.innerText(),/Refract/);
      assert.equal(await page.locator('dialog[open]').count(),0,'notice is not a modal');
      const geometry=await notice.evaluate(el=>{
        const r=el.getBoundingClientRect();
        const action=el.querySelector('[data-button]').getBoundingClientRect();
        const close=el.querySelector('[data-close-button]').getBoundingClientRect();
        return {r:r.toJSON(),action:action.toJSON(),close:close.toJSON(),scrollWidth:el.scrollWidth,clientWidth:el.clientWidth,viewport:innerWidth};
      });
      assert.ok(geometry.r.x>=0&&geometry.r.right<=width+1&&geometry.r.y>=(width===440?40:23),'notice fits below window caption');
      assert.ok(geometry.action.height>=44&&geometry.close.height>=44&&geometry.close.width>=44,'touch targets');
      assert.ok(geometry.close.left>=0&&geometry.close.top>=0&&geometry.close.right<=width,'dismiss button inside viewport');
      assert.ok(geometry.scrollWidth<=geometry.clientWidth+1,'no clipped content');
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'migration-notice-'+width+'.png'),animations:'disabled'});
      if(width>440){
        await notice.getByRole('button',{name:'Release notes',exact:true}).click();
        const settings=page.locator('.tsugi-app-settings-dialog[open]');
        await settings.waitFor();
        const notes=settings.locator('[data-ui="tsugi-migration-notes"]');
        await notes.locator('summary').click();
        assert.match(await notes.innerText(),/your saved choices stay/);
        if(screenshotDir)await page.screenshot({path:join(screenshotDir,'migration-notes-'+width+'.png'),animations:'disabled'});
        await page.keyboard.press('Escape');
      }else await notice.locator('[data-close-button]').click();
      await notice.waitFor({state:'detached'});
      await page.reload();await home.waitFor();await page.waitForTimeout(1200);
      assert.equal(await notice.count(),0,'dismissed/migration notice does not repeat on reload');

      // Starting directly in the Reader must not show it, nor record it as seen.
      await page.evaluate(()=>{
        localStorage.removeItem('tsugi-whats-new-1.1.0-v1');
        localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('read'));
      });
      await page.reload();await reader.waitFor();await page.waitForTimeout(1300);
      assert.equal(await notice.count(),0,'Reader is never interrupted');
      assert.equal(await page.evaluate(()=>localStorage.getItem('tsugi-whats-new-1.1.0-v1')),null);
      // The next eligible landing visit still offers the one-time message.
      await page.evaluate(()=>localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('welcome')));
      await page.reload();await home.waitFor();await notice.waitFor();
      // Real dock navigation removes the existing notification.
      await home.getByRole('navigation',{name:'Media sections'}).getByRole('button',{name:'Read',exact:true}).click();
      await reader.waitFor();await notice.waitFor({state:'detached'});

      // Fresh onboarding must not be mistaken for an upgrade, even after it completes.
      await page.evaluate(()=>{
        localStorage.removeItem('tsugi-whats-new-1.1.0-v1');
        localStorage.removeItem('tsugi-onboarding-complete-v1');
        localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('welcome'));
      });
      await page.reload();await home.waitFor();await page.waitForTimeout(1200);
      assert.equal(await notice.count(),0,'clean install only has its welcome flow');
      await home.getByRole('button',{name:'Explore first',exact:true}).click();
      await page.reload();await home.waitFor();await page.waitForTimeout(1200);
      assert.equal(await notice.count(),0,'clean install stays excluded after onboarding/reload');
      console.log('Official migration notice',width,geometry);
    } finally {await page.close();}
  }
}
