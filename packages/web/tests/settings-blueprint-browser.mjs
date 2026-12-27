import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifySettingsBlueprintBrowser({browser,origin,installDesktopFixture,screenshotDir,overlayOnly=false}) {
  for(const [width,height,motion] of [[2048,1124,'no-preference'],[480,800,'reduce']]){
    const page=await browser.newPage({viewport:{width,height},locale:'en-GB',reducedMotion:motion});
    let releaseStore;
    const registryGate=new Promise(resolve=>{releaseStore=resolve;});
    const capture=async (name,scroll)=> {
      if(!screenshotDir)return;
      if(scroll)await scroll.scrollIntoViewIfNeeded();
      await mkdir(screenshotDir,{recursive:true});
      await page.mouse.move(width-2,2);
      await page.evaluate(()=>document.fonts.ready);
      await page.screenshot({path:join(screenshotDir,`${name}-${width}.png`),animations:'disabled'});
    };
    try {
      page.setDefaultTimeout(30_000);
      const errors=[];
      page.on('pageerror',error=>errors.push(error.message));
      await page.route('**/*',async route=>{
        const url=new URL(route.request().url());
        if(url.origin===origin)return route.continue();
        if(url.href==='https://eclipsemusic.app/addonstore/registry.json'){
          await registryGate;
          return route.fulfill({json:{addons:[{
            id:'tsugi-settings-fixture',name:'Community music fixture',author:'Original local fixture',
            manifestUrl:'https://example.com/fixture/manifest.json',description:'Browse the catalogue of the original music fixture.',
          }]},headers:{'access-control-allow-origin':'*'}});
        }
        return route.abort();
      });
      await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${installStremioFixture.toString()})();localStorage.setItem('tsugi-startup-area-v1','"music"');localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('tsugi.landscape.local-only','true');localStorage.setItem('tsugi.vault.intro','seen');localStorage.setItem('aiostreams-desktop-music-remember-v1','true');localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9',kind:'youtube-music',url:'https://music.youtube.com/'}]));`});
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      const music=page.locator('[data-page="music"]:visible');
      const settingsOpener=music.getByRole('button',{name:'App settings',exact:true});
      await settingsOpener.click();
      const app=page.getByRole('dialog',{name:'App settings',exact:true});
      const primary=app.locator('[data-ui="app-settings-content"]');
      const general=app.getByRole('region',{name:'General preferences',exact:true});
      await general.waitFor();
      const glass = await app.evaluate(node=>{
        const css=getComputedStyle(node), head=getComputedStyle(node.querySelector('.tsugi-intro-masthead')), body=getComputedStyle(node.querySelector('.tsugi-intro-content'));
        return {kai:document.documentElement.dataset.edition==='kai',face:css.backgroundColor,blur:css.backdropFilter,
          header:head.backgroundColor,body:body.backgroundColor,headerImage:head.backgroundImage,bodyImage:body.backgroundImage,
          scrim:getComputedStyle(node,'::backdrop').backgroundColor};
      });
      if(glass.kai){
        assert.match(glass.face,/\/ 0\.95\)|rgba\(.*0\.95\)/,JSON.stringify(glass));
        assert.match(glass.blur,/blur\(36px\)/);
        assert.equal(glass.header,'rgba(0, 0, 0, 0)',JSON.stringify(glass));
        assert.equal(glass.body,'rgba(0, 0, 0, 0)',JSON.stringify(glass));
        assert.equal(glass.headerImage,'none');assert.equal(glass.bodyImage,'none');
        assert.equal(glass.scrim,'rgba(0, 0, 0, 0.18)');
        // Put a controlled, luminous warm/cool scene behind the actual native
        // dialog. This is a material experiment, not a mock of the UI.
        const scene=await page.evaluateHandle(()=>{
          const scene=document.createElement('div');
          scene.style.cssText='position:fixed;inset:0;pointer-events:none;z-index:2147483640;background:linear-gradient(115deg,#c67435 0%,#723820 36%,#233c66 65%,#327181 100%)';
          document.body.append(scene);return scene;
        });
        if(screenshotDir)await capture('app-settings-glass-coloured-scene');
        if(overlayOnly){
          const os=await page.context().newCDPSession(page);
          const features=[{name:'prefers-reduced-motion',value:motion},{name:'prefers-reduced-transparency',value:'reduce'}];
          // A busy broadcast-guide-like backdrop is the real regression:
          // white labels, hard-edged logo blocks, and bright channel rows.
          await scene.evaluate(node=>{
            node.style.background='repeating-linear-gradient(0deg,#f8f8f8 0 8px,#151515 8px 16px)';
            node.style.display='grid';
            node.style.gridTemplateColumns='repeat(4,1fr)';
            node.style.alignContent='space-around';
            for(let i=0;i<32;i++){
              const label=document.createElement('span');
              label.style.cssText='font-size:38px;font-weight:800;color:white;background:#235c97;padding:12px;width:max-content';
              label.textContent='LOCAL TV '+(i+1);
              node.append(label);
            }
          });
          await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
          // Sample the empty padding of the real dialog, not mocked CSS:
          // no alternating high-frequency channel detail should survive here.
          const clip=await primary.evaluate(node=>{
            const r=node.getBoundingClientRect();
            return {x:Math.floor(r.left+8),y:Math.floor(r.top+40),width:4,height:96};
          });
          const shot=await page.screenshot({clip,animations:'disabled'});
          const contrast=await page.evaluate(async encoded=>{
            const bitmap=await createImageBitmap(new Blob([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))],{type:'image/png'}));
            const canvas=new OffscreenCanvas(bitmap.width,bitmap.height),ctx=canvas.getContext('2d');
            ctx.drawImage(bitmap,0,0);
            const {data}=ctx.getImageData(0,0,bitmap.width,bitmap.height);
            let maxDelta=0;
            for(let y=8;y<bitmap.height;y++){
              const a=y*bitmap.width*4,b=(y-8)*bitmap.width*4;
              for(let c=0;c<3;c++)maxDelta=Math.max(maxDelta,Math.abs(data[a+c]-data[b+c]));
            }
            return maxDelta;
          },shot.toString('base64'));
          assert.ok(contrast<=12,'busy backdrop detail should be frosted behind the settings copy, got '+contrast);
          if(screenshotDir)await capture('app-settings-glass-busy-scene');
          await os.send('Emulation.setEmulatedMedia',{features});
          await page.waitForFunction(()=>matchMedia('(prefers-reduced-transparency:reduce)').matches);
          const paint=()=>app.evaluate(node=>({face:getComputedStyle(node).backgroundColor,filter:getComputedStyle(node).backdropFilter,base:getComputedStyle(node.querySelector('select.tsugi-menu-select')).backgroundColor}));
          const reduced=await paint();
          assert.match(reduced.face,/^rgb\(/,JSON.stringify(reduced));
          assert.equal(reduced.filter,'none');assert.equal(reduced.base,'rgba(0, 0, 0, 0)');
          if(screenshotDir)await capture('app-settings-glass-reduced-scene');
          await os.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-contrast',value:'more'}]});
          const highContrast=await paint();
          assert.match(highContrast.face,/^rgb\(/,JSON.stringify(highContrast));
          assert.equal(highContrast.filter,'none');
          await os.send('Emulation.setEmulatedMedia',{features:[...features,{name:'forced-colors',value:'active'}]});
          const forced=await paint();assert.equal(forced.filter,'none');assert.match(forced.face,/^rgb\(/);
          await os.detach();
          await scene.evaluate(node=>node.remove());
          console.log('PASS App Settings overlay material, reduction and forced colours at '+width+'px');
          continue;
        }
        await scene.evaluate(node=>node.remove());
      }
      const measuredClose=async()=>app.evaluate(section=>{
        const head=section.querySelector('.tsugi-intro-masthead');
        const button=head.querySelector('button').getBoundingClientRect();
        const header=head.getBoundingClientRect();
        const brand=head.querySelector('.tsugi-brand-wordmark').getBoundingClientRect();
        const content=section.querySelector('.tsugi-intro-content');
        const contentRight=content.getBoundingClientRect().right-parseFloat(getComputedStyle(content).paddingInlineEnd);
        return {size:[button.width,button.height],top:button.top-header.top,bottom:header.bottom-button.bottom,
          right:section.getBoundingClientRect().right-button.right,
          aligned:Math.abs(contentRight-button.right)<=1,
          centered:Math.abs(brand.top+brand.height/2-button.top-button.height/2)<=1};
      });
      const assertMastheadClose=async()=>{
        const close=await measuredClose();
        assert.deepEqual(close.size,[44,44],'App Settings close target has a fixed 44px frame');
        assert.ok(close.top>=12&&close.bottom>=12&&Math.abs(close.top-close.bottom)<=1,
          'the close target has even clearance from top and divider: '+JSON.stringify(close));
        assert.ok(close.right>=16&&close.aligned&&close.centered,
          'the close target aligns with the content gutter and brand: '+JSON.stringify(close));
        return close;
      };
      const closeAtStart=await assertMastheadClose();
      const styles=await general.evaluate(section=>{
        const s=getComputedStyle(section),control=getComputedStyle(section.querySelector('select'));
        return {panel:s.backgroundImage,radius:s.borderRadius,control:control.backgroundImage,controlFace:control.backgroundColor,border:s.borderTopWidth,borderStyle:s.borderTopStyle,rim:s.getPropertyValue('--tsugi-settings-rim'),color:s.borderTopColor};
      });
      assert.match(styles.panel,/linear-gradient/);
      if(glass.kai)assert.equal(styles.controlFace,'rgba(0, 0, 0, 0)','no opaque select base masks the glass');
      assert.equal(styles.radius,'17px');
      assert.equal(styles.border,'1px',JSON.stringify(styles));
      assert.equal((styles.control.match(/radial-gradient/g)??[]).length,3,'native keyboard/select behavior with real three-dot affordance');
      assert.ok(await primary.evaluate(node=>node.scrollWidth<=node.clientWidth+1),'app settings fit without clipping');
      const choose=general.getByLabel('Open on startup');
      const positions=await choose.evaluate(node=>{
        const old=node.getAttribute('dir'),root=document.documentElement,rootDirection=root.getAttribute('dir');
        const read=()=>getComputedStyle(node).backgroundPositionX;
        const ltr=read();
        node.setAttribute('dir','rtl');const rtl=read();
        root.setAttribute('dir','rtl');node.setAttribute('dir','ltr');const override=read();
        if(old===null)node.removeAttribute('dir');else node.setAttribute('dir',old);
        if(rootDirection===null)root.removeAttribute('dir');else root.setAttribute('dir',rootDirection);
        return {ltr,rtl,override};
      });
      assert.match(positions.ltr,/100% - 12px/);
      assert.equal(positions.rtl,'12px, 17px, 22px, 50%','the three-dot cue mirrors in RTL');
      assert.equal(positions.override,positions.ltr,'an explicit LTR field still reserves its own trailing edge');
      await choose.selectOption('welcome');
      assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-startup-area-v1'))),'welcome');
      await choose.selectOption('music');
      const switcher=app.getByRole('switch',{name:'Auto-play the first version'});
      if(glass.kai) assert.equal(await switcher.count(),0,'Kai playback lives in the AIO workspace settings');
      else {
        const before=await switcher.getAttribute('aria-checked');
        await switcher.press('Space');
        assert.notEqual(await switcher.getAttribute('aria-checked'),before,'keyboard changes the existing device setting');
        await switcher.press('Space');
      }
      await primary.evaluate(node=>node.scrollTo({top:0}));
      await capture('app-settings-preferences');
      const nav=app.getByRole('navigation',{name:'App settings sections'});
      const indexPaint=await nav.evaluate(node=>{
        const {backgroundColor,backgroundImage,borderTopWidth,borderRightWidth,borderBottomWidth,borderLeftWidth,boxShadow,borderRadius}=getComputedStyle(node);
        return {backgroundColor,backgroundImage,borderTopWidth,borderRightWidth,borderBottomWidth,borderLeftWidth,boxShadow,borderRadius};
      });
      assert.ok(indexPaint.backgroundColor==='rgba(0, 0, 0, 0)'&&indexPaint.backgroundImage==='none'&&indexPaint.boxShadow==='none', 'App Settings keeps its original flat navigation');
      const marker=nav.locator('.tsugi-selection-glide');
      const preferences=nav.getByRole('button',{name:'Preferences',exact:true});
      const selectionPaint=await marker.evaluate(node=>{
        const current=node.parentElement.querySelector('[aria-current="location"]');
        const rect=node.getBoundingClientRect();
        const target=current.getBoundingClientRect();
        const style=getComputedStyle(node);
        return {left:rect.left-target.left,top:rect.top-target.top,width:target.width-rect.width,height:target.height-rect.height,backgroundColor:style.backgroundColor,backgroundImage:style.backgroundImage};
      });
      assert.ok(Math.abs(selectionPaint.left-1)<=1&&Math.abs(selectionPaint.top-1)<=1&&Math.abs(selectionPaint.width-2)<=1&&Math.abs(selectionPaint.height-2)<=1,'selection remains inset and aligned on the shared Silk grid');
      assert.ok(selectionPaint.backgroundColor!=='rgba(0, 0, 0, 0)'||selectionPaint.backgroundImage!=='none','the current shortcut still has a visible raised selection');
      assert.equal(await nav.getByRole('button',{name:'Connections',exact:true}).evaluate(node=>getComputedStyle(node).backgroundColor),'rgba(0, 0, 0, 0)','inactive shortcuts have no fill');
      await nav.getByRole('button',{name:'Connections',exact:true}).hover();
      assert.equal(await nav.getByRole('button',{name:'Connections',exact:true}).evaluate(node=>node.matches(':hover')),true,'inactive shortcuts remain hoverable');
      await page.mouse.move(width-2,2);
      await page.keyboard.press('Tab');
      await preferences.focus();
      assert.equal(await preferences.evaluate(node=>getComputedStyle(node).outlineStyle),'solid','the tab still has visible keyboard focus');
      await preferences.blur();
      for(const [label,name] of [['Connections','connections'],['Data and storage','storage'],['Updates and support','support']]){
        await nav.getByRole('button',{name:label,exact:true}).press('Enter');
        await page.waitForFunction(label=>[...document.querySelectorAll('.tsugi-app-settings-index button')].some(button=>button.textContent?.trim()===label&&button.getAttribute('aria-current')==='location'),label);
        assert.equal(await app.getByRole('heading',{name:label,exact:true}).evaluate(node=>document.activeElement===node),true,'section jump places focus at its content');
        const focus=await app.getByRole('heading',{name:label,exact:true}).evaluate(node=>{
          const style=getComputedStyle(node),probe=document.createElement('span');
          probe.style.color='var(--tsugi-accent)';
          node.append(probe);
          const accent=getComputedStyle(probe).color;
          probe.remove();
          return [style.outlineWidth,style.outlineStyle,style.outlineColor,accent];
        });
        assert.deepEqual(focus.slice(0,3),['1px','solid',focus[3]],'jump announces the destination with a quiet theme-accent focus edge');
        const transition=await nav.locator('.tsugi-selection-glide').evaluate(node=>getComputedStyle(node).transitionDuration);
        assert.equal(transition.includes('0.22s'),motion==='no-preference');
        assert.deepEqual(await assertMastheadClose(),closeAtStart,'the close target stays fixed after jumping to '+label);
        await capture('app-settings-'+name);
      }
      if(screenshotDir) {
        const sections=primary.locator(':scope > section');
        for(const section of await sections.all()){
          const label=await section.evaluate(node=>node.getAttribute('aria-label')||node.querySelector('h3')?.textContent?.trim());
          if(!label||/^(General preferences|Watch playback preferences)$/.test(label))continue;
          await section.evaluate(node=>node.scrollIntoView({block:'start'}));
          await capture('app-detail-'+label.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,''));
        }
      }
      const manager=app.getByRole('button',{name:'Manage Watch addons',exact:true});
      if(await manager.count()){
        await manager.click();
        await page.getByRole('dialog',{name:'Watch addon manager',exact:true}).waitFor();
        await capture('app-settings-watch-addon-manager');
        await page.getByRole('button',{name:'Back to app settings',exact:true}).click();
        await app.waitFor();
      }
      const search=app.getByRole('searchbox',{name:'Search app settings'});
      await search.fill('visualizer');
      const result=app.getByRole('button',{name:'Music playback preferences',exact:true});
      await result.waitFor();
      const resultList=await result.evaluate(button=>{
        const row=button.getBoundingClientRect(), parent=button.parentElement;
        const css=getComputedStyle(parent);
        return {height:row.height,top:css.borderBlockStartWidth,bottom:css.borderBlockEndWidth,gap:css.paddingBlockEnd};
      });
      assert.ok(resultList.height>=44&&resultList.top==='0px'&&resultList.bottom==='0px'&&parseFloat(resultList.gap)>=6,
        'settings results use room and usable targets instead of enclosing separator lines: '+JSON.stringify(resultList));
      await capture('app-settings-search-results',result);
      await result.press('Enter');
      await app.getByRole('heading',{name:'Music playback',exact:true}).waitFor();
      assert.equal(await nav.getByRole('button',{name:'Preferences',exact:true}).getAttribute('aria-current'),'location','search jumps also update the section marker');
      await page.keyboard.press('Escape');
      await app.waitFor({state:'hidden'});
      assert.equal(await settingsOpener.evaluate(node=>document.activeElement===node),true);

      const openSources=music.getByRole('button',{name:'Music sources',exact:true});
      await openSources.click();
      const sources=music.getByRole('dialog',{name:'Music sources',exact:true});
      await sources.getByRole('region',{name:'Connected music sources'}).waitFor();
      const sourceClose=await sources.getByRole('button',{name:'Close',exact:true}).evaluate(button=>{
        const x=button.getBoundingClientRect(), title=button.parentElement.querySelector('h2').getBoundingClientRect();
        const pane=button.closest('.tsugi-source-sheet').getBoundingClientRect();
        return {size:[x.width,x.height],top:x.top-pane.top,right:pane.right-x.right,
          centerDelta:Math.abs(x.top+x.height/2-title.top-title.height/2)};
      });
      assert.deepEqual(sourceClose.size,[44,44],'Music Sources shares the App Settings dismissal target');
      assert.ok(sourceClose.top>=16&&sourceClose.right>=12&&sourceClose.centerDelta<=1,
        'Music Sources close has room and lines up with its title: '+JSON.stringify(sourceClose));
      const sourceSwitch=sources.getByRole('checkbox',{name:/Remember my music sources/});
      const previous=await sourceSwitch.isChecked();
      await sourceSwitch.press('Space');
      assert.equal(await sourceSwitch.isChecked(),!previous);
      assert.deepEqual(await sourceSwitch.evaluate(node=>{
        const thumb=getComputedStyle(node,'::before');
        return [thumb.width,thumb.height,thumb.borderWidth,thumb.visibility];
      }),['15px','15px','0px','visible'],'the switch thumb is a circle, never the checkbox tick');
      await sourceSwitch.press('Space');
      await sourceSwitch.blur();
      await sources.evaluate(node=>node.scrollTo({top:0}));
      await capture('music-source-settings');
      for(const [label,name] of [['YouTube session','music-youtube-session'],['Recent audio cache','music-recent-audio']]){
        const panel=sources.getByRole('region',{name:label,exact:true});
        if(await panel.count()) await capture(name,panel);
      }
      const storeTab=sources.getByRole('button',{name:'Addon store',exact:true});
      await storeTab.press('Enter');
      const skeleton=sources.locator('.tsugi-settings-skeleton');
      await skeleton.waitFor();
      const pinned=sources.getByRole('heading',{name:'DebridVault library',exact:true});
      const pinnedTop=await pinned.evaluate(node=>node.offsetTop);
      assert.equal(await skeleton.getAttribute('aria-hidden'),'true');
      assert.equal(await skeleton.locator('i').first().evaluate(node=>getComputedStyle(node).animationName!=='none'),motion==='no-preference');
      await capture('music-addon-store-loading');
      releaseStore();
      const addon=sources.getByRole('heading',{name:'Community music fixture',exact:true});
      await addon.waitFor();
      assert.equal(await skeleton.count(),0,'loading hands off to the real registry');
      assert.equal(await pinned.evaluate(node=>node.offsetTop),pinnedTop,'the fixed recommendation does not jump on load');
      await capture('music-addon-store-results');
      await sources.getByRole('button',{name:'Use manifest',exact:true}).press('Enter');
      assert.equal(await sources.getByLabel('Eclipse addon manifest URL').inputValue(),'https://example.com/fixture/manifest.json');
      assert.ok(await sources.evaluate(node=>node.scrollWidth<=node.clientWidth+1),'no clipped source settings at compact width');
      await sources.getByRole('button',{name:'Close',exact:true}).click();
      await sources.waitFor({state:'hidden'});
      assert.deepEqual(errors,[]);
      console.log(`PASS: App settings all categories, Music sources, grouped panels and registry handoff at ${width}px (${motion}).`);
    } finally {releaseStore();await page.close();}
  }
}
