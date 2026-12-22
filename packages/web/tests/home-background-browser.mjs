import assert from 'node:assert/strict';
import { join } from 'node:path';

export async function verifyHomeBackgroundBrowser({ browser, origin, installDesktopFixture, screenshotDir }) {
  for (const [width, height] of [[2560, 1440], [440, 800], [320, 700]]) {
    const page = await browser.newPage({ viewport: { width, height }, locale: 'en-GB', reducedMotion: 'reduce' });
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
      await page.addInitScript({ content: '(' + installDesktopFixture.toString() + ')();(' + function () {
        localStorage.setItem('tsugi-onboarding-complete-v1', 'true');
        localStorage.setItem('tsugi-startup-area-v1', '"welcome"');
      }.toString() + ')();' });
      await page.goto(origin);
      const home = page.locator('[data-page="desktop-landing"][data-view="home"]');
      const trigger = home.getByRole('button', { name: 'App settings', exact: true });
      const settings = page.getByRole('dialog', { name: 'App settings', exact: true });
      const field = settings.getByRole('region', { name: 'Home background', exact: true });
      const choose = field.getByRole('button', { name: 'Choose image' });
      const reset = field.getByRole('button', { name: 'Restore default background' });
      const file = field.locator('input[type=file]');
      const status = field.getByRole('status');
      const photo = async name => screenshotDir && page.screenshot({path: join(screenshotDir, 'home-wallpaper-' + name + '-' + width + '.png')});
      const geometry = () => home.evaluate(el => {
        const get = selector => el.querySelector(selector).getBoundingClientRect();
        const header = get('.mast .identity'), title = get('.titlebar h1'), dock = get('.tsugi-hub-dock');
        return [header.left, title.left, dock.y, dock.width, (dock.left + dock.right) / 2, document.documentElement.scrollWidth];
      });
      const openSetting = async () => {
        await trigger.press('Enter');
        await settings.getByRole('searchbox').fill('Home background');
        await settings.getByRole('button', { name: 'Home background', exact: true }).click();
        await choose.scrollIntoViewIfNeeded();
      };
      const waitWallpaper = value => home.and(page.locator('[data-desk-wallpaper="' + value + '"]')).waitFor();
      const imageBytes = async (w,h) => Buffer.from((await page.evaluate(([w,h]) => {
        const canvas = document.createElement('canvas');
        canvas.width=w; canvas.height=h;
        const ctx=canvas.getContext('2d');
        const grad=ctx.createLinearGradient(0,0,w,h);
        grad.addColorStop(0,'#fff'); grad.addColorStop(.4,'#ffeaba'); grad.addColorStop(.71,'#a24d5f'); grad.addColorStop(1,'#293b75');
        ctx.fillStyle=grad; ctx.fillRect(0,0,w,h);
        ctx.strokeStyle='#fc9a72'; ctx.lineWidth=w*.017;
        for(let i=0;i<5;i++){ctx.beginPath();ctx.arc(w*.69,h*.55,w*(.09+i*.036),0,Math.PI*2);ctx.stroke();}
        return canvas.toDataURL('image/jpeg',.89).split(',')[1];
      },[w,h])), 'base64');
      await waitWallpaper('ocean');
      await photo('default');
      const baseline = await geometry();
      await openSetting();
      const placement = await settings.evaluate(node => {
        const box = el => el.getBoundingClientRect();
        const title=box(node.querySelector('h2')), close=box(node.querySelector('.tsugi-app-settings-close'));
        const search=box(node.querySelector('input[type=search]')), dialog=box(node);
        return { titleGap:search.top-title.bottom, closeClearance:dialog.right-close.right, closeWidth:close.width, border:search.left-dialog.left };
      });
      assert.ok(placement.titleGap >= 0 && placement.closeClearance >= 8 && placement.closeWidth >= 40 && placement.border >= 8,JSON.stringify(placement));
      const firstBlue = await imageBytes(2560,1440);
      const chosen = page.waitForEvent('filechooser');
      await choose.press('Enter');
      await (await chosen).setFiles({ name:'wallpaper.jpg', mimeType:'image/jpeg', buffer:firstBlue });
      await waitWallpaper('custom');
      await status.filter({hasText:'Home background updated.'}).waitFor();
      assert.equal(await choose.evaluate(el=>document.activeElement===el),true);
      const customImage = await home.evaluate(node => getComputedStyle(node,'::before').backgroundImage);
      assert.match(customImage,/blob:/);
      assert.doesNotMatch(customImage,/home-ocean\.jpg/);
      const rejected = async (name,mimeType,buffer,message) => {
        await file.setInputFiles({name,mimeType,buffer});
        await status.filter({hasText:message}).waitFor();
        assert.equal(await home.evaluate(node=>getComputedStyle(node,'::before').backgroundImage),customImage);
      };
      if (width === 2560) {
        await rejected('too-big.jpg','image/jpeg',Buffer.alloc(10*1024*1024+1),/no larger than 10 MB/);
        await rejected('wrong.jpg','image/jpeg',Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),/Choose a valid JPG/);
        await rejected('too-wide.jpg','image/jpeg',await imageBytes(4097,320),/4096 pixels/);
      }
      await photo('settings');
      await settings.getByRole('button',{name:'Close',exact:true}).press('Enter');
      await settings.waitFor({state:'hidden'});
      assert.deepEqual(await geometry(),baseline,'original title, dock and gutters stay fixed');
      const size = await home.evaluate(node=>getComputedStyle(node,'::before').backgroundSize);
      assert.match(size,/cover/);
      await photo('custom');
      await page.reload();
      await waitWallpaper('custom');
      await page.emulateMedia({forcedColors:'active'});
      assert.equal(await home.evaluate(node=>getComputedStyle(node,'::before').backgroundImage),'none');
      await page.emulateMedia({forcedColors:'none'});
      await openSetting();
      await reset.press('Enter');
      await waitWallpaper('ocean');
      await status.filter({hasText:'Default Home background restored.'}).waitFor();
      assert.equal(await choose.evaluate(el=>document.activeElement===el),true);
      await page.reload();
      await waitWallpaper('ocean');
      assert.deepEqual(errors,[]);
      console.log('Home background at '+width+'px:',placement,'Home geometry:',baseline);
    } finally { await page.close(); }
  }
}
