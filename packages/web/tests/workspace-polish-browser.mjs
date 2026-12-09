import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

const windows = [[1440,900],[1024,768],[768,660],[390,680]];
const button = (parent, name) => parent.getByRole('button',{name,exact:true});

async function hasAccent(locator) {
  return locator.evaluate(el=>{
    const sample=document.createElement('span');
    sample.style.color='var(--tsugi-accent)';
    el.append(sample);
    const match=getComputedStyle(el).color===getComputedStyle(sample).color;
    sample.remove();
    return match;
  });
}

/** Test rendered, working controls in compact windows against the desktop
 * treatment, not just document scrollWidth (which can miss clipped panels). */
export async function verifyWorkspacePolishBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  if(screenshotDir)await mkdir(screenshotDir,{recursive:true});
  async function visit(area, run) {
    const page=await browser.newPage({viewport:{width:1440,height:900},locale:'en-GB',reducedMotion:'reduce'});
    page.setDefaultTimeout(20_000);
    const setup=area==='welcome'? '('+installStremioFixture.toString()+')();'+`
      window.__stremioFixture.profiles[0].sources=[{sourceId:7,enabled:true,manifest:{
        id:'polish.watch',name:'Polish fixture',version:'1.0.0',resources:['stream'],
        configurable:false,configurationRequired:false,p2p:false,adult:false,catalogs:[]
      }}];
    `:'';
    try {
      await page.addInitScript({content:'('+installDesktopFixture.toString()+')();'+setup+`
        localStorage.setItem('tsugi-onboarding-complete-v1','true');
        localStorage.setItem('tsugi-startup-area-v1',JSON.stringify(${JSON.stringify(area)}));
        localStorage.setItem('tsugi-global-accent-v1',JSON.stringify('mint'));
        localStorage.setItem('tsugi.landscape.local-only','true');
        localStorage.setItem('tsugi.vault.intro','seen');
        window.__readerFixture.installed=true;
      `});
      await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      const workspace=area==='welcome'?'desktop-landing':area;
      await page.locator(`[data-page="${workspace}"]`).waitFor({state:'attached',timeout:60_000});
      const capture=async (name,width)=>{
        if(screenshotDir)await page.screenshot({path:join(screenshotDir,`workspace-polish-${name}-${width}.png`),animations:'disabled'});
      };
      await run(page,capture);
    } finally {await page.close();}
  }

  await visit('read',async (page,capture)=>{
    const read=page.locator('[data-page="read"]');
    await button(read,'App settings').click();
    const modal=page.getByRole('dialog',{name:'App settings',exact:true});
    const navigation=modal.getByRole('navigation',{name:'App settings sections',exact:true});
    const controls=modal.locator('[data-ui="app-settings-content"]');
    const art=modal.locator('.tsugi-intro-art');
    const heading=modal.getByRole('heading',{name:'Preferences',exact:true});
    assert.ok(await hasAccent(heading),'settings hierarchy uses the chosen global accent');
    for(const [width,height] of windows){
      await page.setViewportSize({width,height});
      assert.equal(await art.isVisible(),width>900,'the approved art stays in the spacious split only');
      const fit=await controls.evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth}));
      assert.ok(fit.scroll<=fit.width+1,`settings scrollport is contained at ${width}px`);
      assert.ok(fit.width >= (width<=900?width-66:width*.48),`art does not take form width at ${width}px`);
      const hit=await navigation.getByRole('button').evaluateAll(nodes=>nodes.map(el=>({
        height:el.getBoundingClientRect().height,overflow:el.scrollWidth-el.clientWidth,
      })));
      assert.ok(hit.length===4&&hit.every(n=>n.height>=44&&n.overflow<=1),'section index keeps full labels and tap targets');
      await capture('app-settings',width);
    }
    await button(navigation,'Connections').press('Enter');
    const connections=modal.getByRole('heading',{name:'Connections',exact:true});
    assert.ok(await connections.evaluate(el=>el===document.activeElement&&el.getBoundingClientRect().top>=el.parentElement.getBoundingClientRect().top+12));
    const media=modal.locator('[data-ui="discord-presence-settings"] fieldset');
    const checkers=await media.locator('label').evaluateAll(nodes=>nodes.map(el=>{
      const box=el.getBoundingClientRect();return [Math.round(box.x),Math.round(box.y),box.height];
    }));
    assert.ok(checkers.length===4&&checkers.every(n=>n[2]>=36)&&checkers[0][0]===checkers[2][0]&&checkers[1][0]===checkers[3][0]&&checkers[0][1]===checkers[1][1]&&checkers[2][1]===checkers[3][1],'media toggles keep a readable two-by-two grid');
    await page.keyboard.press('Escape');
    await modal.waitFor({state:'hidden'});
    await page.setViewportSize({width:1440,height:900});
    await button(read.locator('.tsugi-reading-rail'),'Settings').click();
    await read.locator('.tsugi-reading-settings-index').getByRole('button',{name:/^Reader Set the default/}).click();
    const current=read.locator('.yomi-settings-nav [aria-current="page"]');
    assert.ok(await hasAccent(current),'Reader settings highlight the active subsection, not every tab');
    await page.setViewportSize({width:390,height:680});
    const sections=read.locator('.yomi-settings-nav');
    const compact=sections.getByRole('combobox',{name:'Settings section',exact:true});
    assert.equal(await compact.inputValue(),'reader');
    assert.equal(await sections.getByRole('button',{name:'Import & export',exact:true}).isVisible(),false);
    await compact.selectOption('repositories');
    await read.locator('[data-ui="reader-repositories"]').waitFor();
    await compact.selectOption('reader');
    await read.locator('[data-ui="reader-settings"]').waitFor();
    await capture('reader-settings',390);
  });

  await visit('music',async (page,capture)=>{
    const music=page.locator('[data-page="music"]');
    await button(music,'Music sources').click();
    const drawer=music.getByRole('dialog',{name:'Music sources',exact:true});
    const title=drawer.getByRole('heading',{name:'Connect a music source',exact:true});
    assert.ok(await hasAccent(title),'installation stays the clear source-management action');
    const manifest=drawer.locator('.tsugi-source-manifest-field');
    for(const [width,height] of windows){
      await page.setViewportSize({width,height});
      const g=await manifest.evaluate(el=>{
        const i=el.querySelector('input').getBoundingClientRect(),b=el.querySelector('button').getBoundingClientRect();
        return {width:el.clientWidth,input:i.width,left:i.left,bottom:i.bottom,buttonTop:b.top,buttonLeft:b.left,buttonBottom:b.bottom};
      });
      if(width===390)assert.ok(g.buttonTop>=g.bottom+7&&g.input>=g.width-1,'compact URL field is full-width above Connect');
      else assert.ok(g.buttonLeft>g.left&&Math.abs(g.buttonBottom-g.bottom)<=3,'desktop form keeps the inline action');
      await capture('music-source',width);
    }
    const input=drawer.getByLabel('Eclipse addon manifest URL',{exact:true});
    await input.fill('https://example.com/a/long/test/manifest.json');
    assert.match(await input.inputValue(),/manifest\.json$/);
    await page.keyboard.press('Escape');
    await drawer.waitFor({state:'hidden'});
  });

  await visit('welcome',async (page,capture)=>{
    await button(page,'Movies & TV').first().click();
    const watch=page.locator('[data-page="direct-watch"]');
    await watch.locator('[data-ui="watch-profile-picker"]').getByRole('button',{name:/^Default 1 addon/}).click();
    const hubs=watch.locator('[data-ui="watch-hub-picker"]');
    await hubs.locator('[data-watch-destination="standalone"]').click();
    await button(hubs,'Continue').click();
    await button(watch.locator('[data-ui="tsugi-desktop-rail"]'),'Settings').click();
    const nav=watch.locator('[data-ui="watch-settings-navigation"]');
    const compact=nav.getByRole('combobox',{name:'Settings section',exact:true});
    const wide=button(nav,'Your addons');
    const sections=await nav.locator('.tsugi-watch-settings-group button').allTextContents();
    for(const [width,height] of windows) {
      await page.setViewportSize({width,height});
      const g=await nav.evaluate(el=>{
        const style=getComputedStyle(el),box=el.getBoundingClientRect();
        return {width:el.clientWidth,inline:box.width-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)-parseFloat(style.borderLeftWidth)-parseFloat(style.borderRightWidth),scroll:el.scrollWidth,top:box.top,bottom:box.bottom};
      });
      assert.ok(g.scroll<=g.width+1,`settings destinations don't run off-screen at ${width}px`);
      const slim=await compact.isVisible();
      assert.equal(slim,g.inline<=720.01,`picker responds to available content width at ${width}px: ${JSON.stringify(g)}`);
      assert.equal(await wide.isVisible(),!slim,'only one settings navigator is reachable at a time');
      if(await compact.isVisible()) {
        const choices=await compact.locator('option').allTextContents();
        assert.deepEqual(choices.map(n=>n.trim()),sections.map(n=>n.trim()),'compact and desktop expose the same destinations');
        assert.ok(g.bottom-g.top<150,'settings content is not pushed below a wall of category links');
        assert.ok(await hasAccent(nav.locator('.tsugi-watch-settings-compact > span')));
      }
      await capture('watch-settings',width);
    }
    await compact.focus();
    assert.ok(await compact.evaluate(el=>el===document.activeElement));
    await compact.selectOption({label:'Subtitles'});
    await watch.locator('[data-ui="subtitle-studio"]').waitFor();
    await compact.selectOption({label:'Your addons'});
    await watch.getByRole('heading',{name:'Installed addons',exact:true}).waitFor();
  });

  await visit('vault',async (page,capture)=>{
    const vault=page.locator('[data-page="vault"]'), form=vault.locator('.tsugi-vault-intake');
    await form.waitFor();
    await page.setViewportSize({width:390,height:680});
    const destination=form.locator('.kura-intake-destination > svg');
    assert.ok(await hasAccent(destination),'Vault calls out where the next transfer goes, not every metric');
    await button(vault.locator('[data-ui="tsugi-desktop-rail"]'),'Add links').click();
    const url=form.getByRole('textbox',{name:'Public file URL',exact:true});
    assert.ok(await url.evaluate(el=>el===document.activeElement),'Add links focuses the input without a second jump');
    const title=vault.getByRole('heading',{name:'New download',exact:true});
    assert.ok(await title.evaluate(el=>el.getBoundingClientRect().top>=40),'the capture heading clears the desktop title strip');
    assert.ok(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Vault link, folder and action fit the compact form');
    await capture('vault-intake',390);
  });

  console.log('PASS: focused workspace polish through App Settings, Reader, Music, Watch and Vault. Four-width layout checks preserve keyboard paths and the user accent.');
}
