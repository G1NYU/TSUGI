import assert from 'node:assert/strict';
import { join } from 'node:path';

export async function verifyAccentOptionsBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  for(const [width,height,touch] of [[2048,1124,false],[1440,900,false],[390,780,true]]){
    const page=await browser.newPage({viewport:{width,height},locale:'en-GB',hasTouch:touch,reducedMotion:touch?'reduce':'no-preference'});
    page.setDefaultTimeout(14_000);
    try {
      await page.addInitScript({content:
        '('+installDesktopFixture.toString()+')();localStorage.setItem("tsugi-startup-area-v1","\\\"music\\\"");localStorage.setItem("tsugi-onboarding-complete-v1","true");'+
        'if(!localStorage.getItem("tsugi-global-accent-v1"))localStorage.setItem("tsugi-global-accent-v1","\\\"silver\\\"");'});
      await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      const settings=page.locator('[data-page="music"]').getByRole('button',{name:'App settings',exact:true});
      const dialog=page.getByRole('dialog',{name:'App settings',exact:true});
      const accents=dialog.getByRole('group',{name:'Accent',exact:true});
      await settings.press('Enter');
      await accents.scrollIntoViewIfNeeded();
      const coral=accents.getByRole('button',{name:'Coral',exact:true});
      const red=accents.getByRole('button',{name:'Soft red',exact:true});
      assert.equal(await accents.getByRole('button',{name:'Silver',exact:true}).count(),0);
      assert.equal(await accents.getByRole('button').count(),14);
      assert.equal(await coral.getAttribute('aria-pressed'),'true','legacy Silver safely reads the default Coral');
      assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem("tsugi-global-accent-v1"))),'silver','reading legacy accents does not overwrite a preference');
      await red.press('Tab');
      await red.focus();
      assert.ok(await red.evaluate(el=>el.matches(':focus-visible')&&getComputedStyle(el).outlineStyle==='solid'));
      if(touch)await red.tap();else await red.press('Enter');
      await page.waitForFunction(()=>document.documentElement.dataset.tsugiAccent==='soft-red');
      assert.equal(await red.getAttribute('aria-pressed'),'true');
      const redPaint=await page.evaluate(()=>{
        const css=getComputedStyle(document.documentElement);
        return ['--tsugi-accent-solid','--tsugi-on-accent-solid','--tsugi-accent'].map(k=>css.getPropertyValue(k).trim().toLowerCase());
      });
      assert.deepEqual(redPaint.slice(0,2),['#c44b51','#ffffff'],'solid Soft red stays a muted red with a readable white label');
      assert.notEqual(redPaint[0],redPaint[2],'the darker swatch is not used as unreadable text');
      const blue=accents.getByRole('button',{name:'Royal blue',exact:true});
      const rose=accents.getByRole('button',{name:'Rose',exact:true});
      const emerald=accents.getByRole('button',{name:'Emerald',exact:true});
      assert.equal(await accents.getByRole('button',{name:'Lime',exact:true}).count(),0);
      assert.equal(await emerald.locator('i').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(15, 118, 87)');
      assert.equal(await rose.locator('i').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(233, 160, 168)');
      assert.equal(await coral.locator('i').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(241, 121, 96)');
      assert.equal(await red.locator('i').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(196, 75, 81)');
      assert.equal(await blue.locator('i').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(65, 105, 225)');
      if(touch)await blue.tap();else await blue.press('Enter');
      await page.waitForFunction(()=>document.documentElement.dataset.tsugiAccent==='blue');
      const bluePaint=await page.evaluate(()=>{
        const css=getComputedStyle(document.documentElement);
        return ['--tsugi-accent-solid','--tsugi-on-accent-solid','--tsugi-accent'].map(k=>css.getPropertyValue(k).trim().toLowerCase());
      });
      assert.deepEqual(bluePaint.slice(0,2),['#4169e1','#ffffff'],'real royal fill and independently legible label');
      assert.notEqual(bluePaint[0],bluePaint[2],'royal blue text is lifted separately over dark paint');
      if(touch)await red.tap();else await red.press('Enter');
      await page.waitForFunction(()=>document.documentElement.dataset.tsugiAccent==='soft-red');
      const fit=await accents.evaluate(root=>{
        const area=root.getBoundingClientRect();
        const sizes=[...root.querySelectorAll('button')].map(el=>{
          const box=el.getBoundingClientRect();
          return {y:Math.round(box.top),width:box.width,height:box.height,inside:box.left>=area.left-.5&&box.right<=area.right+.5,overflow:el.scrollWidth>el.clientWidth+1};
        });
        return {rows:new Set(sizes.map(box=>box.y)).size,sizes,columns:getComputedStyle(root).gridTemplateColumns,available:area.width};
      });
      if(!touch)assert.equal(fit.rows,2,'two desktop rows at '+width+': '+JSON.stringify(fit));
      assert.ok(fit.sizes.every(r=>r.inside&&!r.overflow&&r.height>=(touch?44:40)&&r.width>=44),JSON.stringify(fit));
      const splitShortLabels=await accents.locator('button > span').evaluateAll(labels=>labels.flatMap(label=>{
        if(!/^(Lavender|Graphite|Emerald)$/.test(label.textContent.trim()))return [];
        const range=document.createRange();
        range.selectNodeContents(label);
        return range.getClientRects().length>1?[label.textContent]:[];
      }));
      assert.deepEqual(splitShortLabels,[],'short accent names stay on one line inside the smallest cards');
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'tsugi-accent-settings-'+width+'.png'),animations:'disabled'});
      await dialog.getByRole('button',{name:'Close',exact:true}).click();
      assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-global-accent-v1'))),'soft-red');
      await page.reload({waitUntil:'domcontentloaded'});
      await page.waitForFunction(()=>document.documentElement.dataset.tsugiAccent==='soft-red').catch(async reason=>{
        const state=await page.evaluate(()=>({setting:localStorage.getItem('tsugi-global-accent-v1'),applied:document.documentElement.dataset.tsugiAccent,
          host:document.documentElement.dataset.host,ready:document.readyState,route:document.location.pathname,visible:document.body?.innerText.slice(0,200)})).catch(String);
        throw Error(width+'px accent reload: '+JSON.stringify(state),{cause:reason});
      });
      await settings.press('Enter');
      await emerald.scrollIntoViewIfNeeded();
      if(touch)await emerald.tap();else await emerald.press('Enter');
      await page.waitForFunction(()=>document.documentElement.dataset.tsugiAccent==='chartreuse');
      assert.equal(await emerald.getAttribute('aria-pressed'),'true');
      const emeraldPaint=await page.evaluate(()=>{
        const css=getComputedStyle(document.documentElement);
        return ['--tsugi-accent-solid','--tsugi-on-accent-solid','--tsugi-accent'].map(k=>css.getPropertyValue(k).trim().toLowerCase());
      });
      assert.deepEqual(emeraldPaint.slice(0,2),['#0f7657','#ffffff'],'Emerald uses a rich green fill, with a white label');
      assert.notEqual(emeraldPaint[0],emeraldPaint[2],'Emerald text gets an independently legible tint');
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'tsugi-emerald-settings-'+width+'.png'),animations:'disabled'});
      const custard=dialog.getByRole('button',{name:'Custard cream',exact:true});
      const white=accents.getByRole('button',{name:'White',exact:true});
      assert.equal(await dialog.getByRole('button',{name:'Dune',exact:true}).count(),0);
      assert.equal(await accents.getByRole('button',{name:'Apricot',exact:true}).count(),0);
      assert.equal(await white.locator('i').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 255, 255)');
      if(touch)await white.tap();else await white.press('Enter');
      await page.waitForFunction(()=>getComputedStyle(document.documentElement).getPropertyValue('--tsugi-accent-solid').trim()==='#FFFFFF');
      assert.equal(await white.getAttribute('aria-pressed'),'true');
      if(touch)await custard.tap();else await custard.press('Enter');
      await page.waitForFunction(()=>document.documentElement.dataset.tsugiTone==='light');
      const cream=await page.evaluate(()=>{
        const css=getComputedStyle(document.documentElement);
        return ['--tsugi-canvas','--tsugi-ink','--tsugi-accent','--tsugi-on-accent-solid'].map(key=>css.getPropertyValue(key).trim());
      });
      assert.deepEqual(cream,['#FFF5D9','#342719','#78571F','#101214'],'White stays the solid accent, using readable ink where white would vanish on cream');
      assert.equal(await custard.getAttribute('aria-pressed'),'true');
      assert.ok(await custard.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'the new theme label fits its card');
      const persist=await page.evaluate(()=>[JSON.parse(localStorage.getItem('aiokai-desktop-player-theme-v1')),JSON.parse(localStorage.getItem('tsugi-global-accent-v1'))]);
      assert.deepEqual(persist,['dune','apricot'],'existing profiles and backups keep their stable preference keys');
      await page.reload({waitUntil:'domcontentloaded'});
      await page.waitForFunction(()=>document.documentElement.dataset.tsugiTone==='light'&&document.documentElement.dataset.tsugiAccent==='apricot');
      await settings.press('Enter');
      assert.equal(await custard.getAttribute('aria-pressed'),'true');
      assert.equal(await white.getAttribute('aria-pressed'),'true');
      await custard.scrollIntoViewIfNeeded();
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'tsugi-custard-cream-white-'+width+'.png'),animations:'disabled'});
      await dialog.getByRole('button',{name:'Default',exact:true}).click();
      await page.waitForFunction(()=>document.documentElement.dataset.tsugiTone==='dark');
      await emerald.click();
      await page.reload({waitUntil:'domcontentloaded'});
      await page.waitForFunction(()=>document.documentElement.dataset.tsugiAccent==='chartreuse');
      await settings.press('Enter');
      assert.equal(await emerald.getAttribute('aria-pressed'),'true','the saved old ID selects Emerald after reload');
    } finally {await page.close();}
  }
  console.log('PASS: fourteen accent presets in two desktop rows, compact touch/focus targets, Soft red, White and Emerald persistence, Custard cream contrast, legacy preference IDs.');
}
