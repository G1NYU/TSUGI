import assert from 'node:assert/strict';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

const screens=['desktop-landing','music','read','vault','direct-watch'];
const area=(page,name)=>page.locator(`[data-page="${name}"]`).filter({visible:true});

/** Measure actual painted frames rather than waiting until overlapping workspaces settle. */
export async function verifyWorkspaceCraftBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  for(const [width,height,motion] of [[1440,900,'no-preference'],[390,720,'reduce']]){
    const context=await browser.newContext({viewport:{width,height},locale:'en-GB',reducedMotion:motion});
    const page=await context.newPage();
    page.setDefaultTimeout(18_000);
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    try{
      await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
      await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')();'+`
        localStorage.setItem('tsugi-onboarding-complete-v1','true');
        localStorage.setItem('tsugi-startup-area-v1','"welcome"');
        localStorage.setItem('tsugi-global-accent-v1','"mint"');
        localStorage.setItem('tsugi.vault.intro','seen');
        localStorage.setItem('tsugi.landscape.local-only','true');
        window.__readerFixture.installed=true;
        window.__stremioFixture.profiles[0].sources=[{sourceId:7,enabled:true,manifest:{
          id:'craft.watch',name:'Craft fixture',version:'1.0.0',resources:['stream'],
          configurable:false,configurationRequired:false,p2p:false,adult:false,catalogs:[]
        }}];
      `});
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      const home=area(page,'desktop-landing');
      await home.waitFor();
      const shot=async label=>{if(screenshotDir)await page.screenshot({path:join(screenshotDir,`craft-${label}-${width}.png`),animations:'disabled'});};
      const swap=async (from,to,button,press)=>{
        await button.scrollIntoViewIfNeeded();
        await page.evaluate(screens=>{
          window.__craftSample=new Promise(resolve=>{
            const frames=[];
            const sample=()=>{
              window.removeEventListener('keydown',sample,true);
              window.removeEventListener('click',sample,true);
              const start=performance.now();
              const tick=()=>{
                const visible=screens.filter(key=>Array.from(document.querySelectorAll(`[data-page="${key}"]`)).some(node=>{
                  if(!node.getClientRects().length)return false;
                  const box=node.getBoundingClientRect();
                  if(box.width===0||box.height===0)return false;
                  for(let parent=node;parent;parent=parent.parentElement){
                    const style=getComputedStyle(parent);
                    if(parent.hidden||parent.inert||style.display==='none'||style.visibility!=='visible'||Number(style.opacity)<0.02)return false;
                  }
                  return true;
                }));
                frames.push(visible);
                if(performance.now()-start<380)requestAnimationFrame(tick);
                else resolve(frames);
              };
              requestAnimationFrame(tick);
            };
            window.addEventListener('keydown',sample,{once:true,capture:true});
            window.addEventListener('click',sample,{once:true,capture:true});
          });
        },screens);
        if(press)await button.press('Enter');else await button.click();
        await area(page,to).waitFor();
        const frames=await page.evaluate(()=>window.__craftSample);
        assert.ok(frames.some(row=>row.includes(to)),`${to} painted during handoff`);
        assert.equal(await area(page,from).count(),0,`${from} is no longer visible`);
        assert.ok(frames.every(row=>row.length<=1),`${from} → ${to}: previous workspace must not paint under its neighbor (${JSON.stringify(frames.filter(row=>row.length>1))})`);
      };
      const rail=(owner,label)=>owner.locator('[data-ui="tsugi-desktop-rail"]').getByRole('button',{name:label,exact:true});
      const world=label=>home.locator('.tsugi-world-grid').getByRole('button',{name:label,exact:true});
      await shot('home');
      await swap('desktop-landing','music',world('Music'),true);
      const music=area(page,'music');
      await shot('music');
      await swap('music','read',rail(music,'Read'),false);
      const reader=area(page,'read');
      const settings=rail(reader,'App settings');
      await settings.press('Enter');
      const dialog=page.getByRole('dialog',{name:'App settings',exact:true});
      await dialog.waitFor();
      await dialog.getByRole('button',{name:'Connections',exact:true}).press('Enter');
      assert.ok(await dialog.getByRole('heading',{name:'Connections',exact:true}).evaluate(node=>{
        const text=document.createRange();text.selectNodeContents(node);
        return document.activeElement===node&&node.clientWidth<=text.getBoundingClientRect().width+4;
      }),'keyboard focus follows the destination heading, not a full-width decoration');
      await shot('settings');
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'hidden'});
      assert.ok(await settings.evaluate(node=>document.activeElement===node),'dismissing settings restores its original control');
      await shot('reader');
      await swap('read','vault',rail(reader,'Vault'),true);
      const vault=area(page,'vault');
      await rail(vault,'Add links').press('Enter');
      const file=vault.getByRole('textbox',{name:'Public file URL',exact:true});
      assert.ok(await file.evaluate(node=>document.activeElement===node),'Vault intake focuses the real URL field');
      await shot('vault');
      await swap('vault','direct-watch',rail(vault,'Movies & TV'),false);
      const watch=area(page,'direct-watch');
      await watch.locator('[data-ui="watch-profile-picker"]').getByRole('button',{name:/^Default 1 addon/}).click();
      const hub=watch.locator('[data-ui="watch-hub-picker"]');
      await hub.locator('[data-watch-destination="standalone"]').click();
      await hub.getByRole('button',{name:'Continue',exact:true}).click();
      const history=watch.getByRole('navigation',{name:'Watch navigation'}).getByRole('button',{name:'Watch history',exact:true});
      await history.press('Enter');
      await watch.locator('[data-ui="watch-history"]').getByText('No Watch history for this profile.',{exact:true}).waitFor();
      await shot('watch-history-empty');
      await swap('direct-watch','desktop-landing',rail(watch,'All media'),true);
      assert.deepEqual(errors,[],'no renderer errors across workspace changes');
    }finally{await context.close();}
  }
  console.log('PASS: frame-by-frame desktop workspace swaps, keyboard focus, Settings dismissal, Vault intake and empty History at wide and compact sizes.');
}
