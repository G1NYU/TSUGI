import assert from 'node:assert/strict';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

const area=(page,name)=>page.locator(`[data-page="${name}"]`).filter({visible:true}).last();
const rail=owner=>owner.locator('[data-ui="tsugi-desktop-rail"]');
const button=(owner,name)=>owner.getByRole('button',{name,exact:true});

/** Walk the production surfaces with local fixtures; capture every rendered
 * text control that still paints a capsule, and validate shared plates. */
export async function verifySilkControlsBrowser({browser,origin,installDesktopFixture,screenshotDir}) {
  const page=await browser.newPage({viewport:{width:2560,height:1440},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(18_000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const coverage=[];
  const baseline=process.env.TSUGI_SILK_REFERENCE==='1';
  const sourceId='eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
  const capture=async (name,owner)=>{
    await owner.waitFor();
    for(const [width,height] of [[2560,1440],[390,850]]) {
      await page.setViewportSize({width,height});
      await page.evaluate(()=>document.fonts.ready);
      const measured=await owner.evaluate(node=>{
        const visible=e=>e.getClientRects().length&&e.offsetWidth>0&&e.offsetHeight>0&&getComputedStyle(e).visibility==='visible';
        const selected='[aria-pressed=true],[aria-current=page],[aria-current=location],[aria-selected=true]';
        const all=[...node.querySelectorAll('button,a[role=button]')].filter(visible);
        const silk=all.filter(b=>getComputedStyle(b).getPropertyValue('--tsugi-silk-control').trim()==='1');
        const flatten=(el)=>{const cs=getComputedStyle(el);return {flat:cs.backgroundColor==='rgba(0, 0, 0, 0)'&&cs.backgroundImage==='none'&&cs.boxShadow==='none'&&parseFloat(cs.borderTopWidth)===0,paint:cs.backgroundColor+' '+cs.backgroundImage+' '+cs.boxShadow,radius:cs.borderRadius,color:cs.color};};
        const controls=all.map(b=>({label:(b.getAttribute('aria-label')||b.innerText||b.title).trim().slice(0,120),cls:b.className,active:b.matches(selected),...flatten(b)}));
        const flatActions=all.filter(b=>b.matches('.kura-control-group > button:not(.tsugi-series-primary), .tsugi-watch-text-action:not([aria-pressed=true]), .tsugi-watch-settings-group button:not([aria-pressed=true]), .tsugi-watch-settings-back, .tsugi-app-settings-index > button:not([aria-current=location])'));
        const flatViolations=flatActions.filter(b=>flatten(b).paint!=='rgba(0, 0, 0, 0) none none').map(b=>({label:b.innerText.trim(),classes:b.className,...flatten(b)}));

        const groups=[...node.querySelectorAll('[data-selection-glide]')].filter(e=>visible(e)&&!e.closest('.tsugi-rail-media,.tsugi-hub-dock'));
        const plates=groups.flatMap(g=>{
          const marker=g.querySelector(':scope > .tsugi-selection-glide[data-ready]:not([hidden])');
          const active=[...g.querySelectorAll(':scope > button')].find(b=>b.matches(selected)&&visible(b));
          if(!marker||!active||!visible(marker))return [];
          const a=active.getBoundingClientRect(),m=marker.getBoundingClientRect(),style=getComputedStyle(marker);
          return [{label:g.getAttribute('aria-label')||g.className, radius:style.borderRadius, plate:style.backgroundImage, align:Math.abs(m.x-a.x-1)<=2&&Math.abs(m.y-a.y-1)<=2&&Math.abs(m.width-a.width+2)<=2&&Math.abs(m.height-a.height+2)<=2}];
        });
        // Report other capsules with visible text. Do not treat artwork,
        // table rows, palette swatches, icon actions or window chrome as tabs.
        const unchanged=all.filter(b=>!b.matches('.top-search,.tsugi-watch-search-trigger,[data-tsugi-search-action],[data-anime-theme-search]')&&b.innerText.trim()&&b.innerText.trim().length<55&&parseFloat(getComputedStyle(b).borderRadius)>20&&!b.closest('.tsugi-desktop-rail,[data-ui=player-controls],.tsugi-player-controls,[data-ui=window-controls]')).map(b=>({label:b.innerText.trim(),classes:b.className,group:b.parentElement?.className})).slice(0,35);
        // A visible dropdown must never sit inside a painted selection rail.
        // Real settings cards may contain fields; their section surface is not
        // a second control. Check actual paint, not inherited custom properties.
        const dropdowns=[...node.querySelectorAll('select:not([multiple]),[role=combobox]')].filter(visible);
        const nested=dropdowns.flatMap(field=>{
          const parents=[];
          for(let wrapper=field.parentElement;wrapper&&wrapper!==node;wrapper=wrapper.parentElement){
            if(!wrapper.matches('[data-selection-glide],.yomi-settings-nav,.tsugi-watch-settings-nav,[data-ui=pill-tabs],.UI-Tabs__list'))continue;
            const css=getComputedStyle(wrapper);
            if(css.backgroundColor!=='rgba(0, 0, 0, 0)'||css.backgroundImage!=='none'||css.boxShadow!=='none'||parseFloat(css.borderTopWidth)>0)
              parents.push({field:field.getAttribute('aria-label')||field.name||field.className,wrapper:wrapper.className,background:css.backgroundColor,shadow:css.boxShadow});
          }
          return parents;
        });
        const bounds=node.getBoundingClientRect();
        const oversized=silk.filter(b=>b.scrollWidth>b.clientWidth+3&&b.getBoundingClientRect().width>0).map(b=>b.innerText.trim()).slice(0,10);
        return {total:all.length,silk:silk.length,plates,unchanged,oversized,controls,flatViolations,nested,dropdowns:dropdowns.length,viewport:document.documentElement.scrollWidth-innerWidth,bounds:[bounds.left,bounds.right]};
      });
      coverage.push({name,width,...measured});
      if(!baseline){
        assert.deepEqual(measured.nested,[],name+' dropdowns are not nested in a painted selection rail');
        assert.deepEqual(measured.flatViolations,[],name+' originally flat action controls remain unboxed');
        assert.ok(measured.viewport<=1,name+' does not widen viewport at '+width);
        for(const plate of measured.plates) {
          assert.equal(plate.align,true,name+' '+plate.label+' aligns with the active button');
        }
      }
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,`silk-${name}-${width}.png`),animations:'disabled'});
      console.log('SILK',JSON.stringify({name,width,...measured}));
    }
    await page.setViewportSize({width:2560,height:1440});
  };
  try {
    await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
    await page.addInitScript({content:
      '('+installDesktopFixture.toString()+')();('+installStremioFixture.toString()+')();'+`
      localStorage.setItem('tsugi-onboarding-complete-v1','true');
      localStorage.setItem('tsugi-startup-area-v1','"welcome"');
      localStorage.setItem('tsugi.vault.intro','seen');
      localStorage.setItem('tsugi.landscape.local-only','true');
      localStorage.setItem('aiostreams-desktop-music-remember-v1','true');
      localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:'${sourceId}',kind:'youtube-music',url:'https://music.youtube.com/'}]));
      window.__readerFixture.installed=true;
      window.aiostreamsApp.mediaPlanner=true;
      window.__stremioFixture.profiles[0].sources=[{sourceId:7,enabled:true,manifest:{
        id:'silk.fixture.watch',name:'Silk fixture',version:'1.0.0',resources:['stream'],
        configurable:false,configurationRequired:false,p2p:false,adult:false,catalogs:[]
      }}];
      `});
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    const home=area(page,'desktop-landing');
    await capture('home',home);
    await home.locator('[data-world=music]').press('Enter');
    const music=area(page,'music');
    await capture('music',music);
    await button(rail(music),'Search').click();
    const search=music.getByRole('textbox',{name:'Search music',exact:true});
    await search.fill('fixture');await search.press('Enter');
    const filters=music.getByRole('group',{name:'YouTube Music search filters'});
    await filters.waitFor();
    const mark=filters.locator('.tsugi-selection-glide');
    await filters.getByRole('button',{name:'All',exact:true}).press('ArrowRight');
    assert.equal(await filters.getByRole('button',{name:'Songs',exact:true}).getAttribute('aria-pressed'),'true');
    assert.equal(await mark.evaluate(m=>getComputedStyle(m).transitionDuration),'0s','reduced motion selection is immediate');
    await capture('music-search',music);
    await button(rail(music),'Music sources').click();
    const sources=music.getByRole('dialog',{name:'Music sources',exact:true});
    await capture('music-sources',sources);
    await page.keyboard.press('Escape');await sources.waitFor({state:'hidden'});
    await button(rail(music),'Library').click();
    await capture('music-library',music);
    for (const label of ['Anime Music','Radio & Sets','Listen','Discover']) {
      await button(rail(music),label).click();await capture('music-'+label.toLowerCase().replaceAll(' ','-').replaceAll('&','and'),music);
    }
    await button(rail(music),'Music settings').click();
    await capture('music-settings',music);
    await page.keyboard.press('Escape');
    await button(rail(music),'Read').click();
    const read=area(page,'read');await read.getByRole('heading',{name:'Library',exact:true}).waitFor();await capture('reader',read);
    await button(rail(read),'Settings').click();
    await capture('reader-settings-index',read);
    await read.getByRole('button',{name:/Extension repositories Add or remove/}).click();
    await capture('reader-repositories',read);
    await button(rail(read),'App settings').click();
    const global=page.getByRole('dialog',{name:'App settings',exact:true});await capture('global-settings',global);
    await page.keyboard.press('Escape');await global.waitFor({state:'hidden'});
    await button(rail(read),'Books').click();
    const books=area(page,'books');await capture('books',books);
    await button(books,'Reading settings').click();await capture('books-settings',books);
    await button(rail(books),'Light Novels').click();await capture('light-novels',books);
    const novelNavigation=books.getByRole('navigation',{name:'Light Novels views'});
    await button(novelNavigation,'Sources').click();await capture('light-novel-sources',books);
    await button(novelNavigation,'Find titles').click();await capture('light-novel-search',books);
    await button(rail(books),'Vault').click();
    const vault=area(page,'vault');await capture('vault',vault);
    const vaultKinds=vault.getByRole('group',{name:'Download type',exact:true});
    const add=vault.locator('[data-ui=kura-hero]').getByRole('button',{name:'Add links',exact:true});
    if(!baseline)assert.equal(await add.evaluate(b=>getComputedStyle(b).borderRadius),'11px','hero primary is Silk');
    if(await vaultKinds.count()) {await button(vaultKinds,'Music').click();assert.equal(await button(vaultKinds,'Music').getAttribute('aria-pressed'),'true');}
    await button(rail(vault),'Movies & TV').click();
    const watch=area(page,'direct-watch');
    await watch.locator('[data-ui=watch-profile-picker]').getByRole('button',{name:/^Default 1 addon/}).click();
    const hubs=watch.locator('[data-ui=watch-hub-picker]');await capture('watch-hubs',hubs);
    await hubs.locator('[data-watch-destination=standalone]').click();await button(hubs,'Continue').click();
    await capture('watch-home',watch);
    const nav=watch.getByRole('navigation',{name:'Watch navigation'});
    for(const label of ['Discover','Anime Hub','Asian Drama','AMVs','Your Taste','Release calendar','Continue watching','Favorites','Queue','Following','Watch history']) {
      const entry=button(nav,label);
      if(!await entry.count())continue;
      await entry.click();await capture('watch-'+label.toLowerCase().replaceAll(' ','-'),watch);
    }
    await button(rail(watch),'Settings').click();await capture('watch-settings',watch);
    const names=new Set(coverage.map(row=>row.name));
    assert.ok(names.size>=33,'all 33 previously verified real screen states remain covered');
    for (const name of names) assert.deepEqual(coverage.filter(row=>row.name===name).map(row=>row.width),[2560,390],name+' checked at both widths');
    assert.deepEqual(errors,[]);
  } finally {await page.close();}
}
