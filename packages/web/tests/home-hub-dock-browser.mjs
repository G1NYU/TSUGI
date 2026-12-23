import assert from 'node:assert/strict';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

// The route and the hover both animate; compare settled painted geometry.
const settleGeometry = (node) => new Promise(resolve => {
  let previous, stable=0;
  function read() {
    const {x,y,width,height}=node.getBoundingClientRect();
    const next=[x,y,width,height];
    stable=next.every((value,index)=>Math.abs(value-(previous?.[index]??Infinity))<.01)?stable+1:0;
    previous=next;
    if(stable>=5)resolve();
    else requestAnimationFrame(read);
  }
  read();
});

export async function verifyHomeHubDockBrowser({ browser, origin, installDesktopFixture, screenshotDir, baseline = false }) {
  for (const width of [2560, 2048, 1440, 440, 320]) {
    const page = await browser.newPage({ viewport: { width, height: width === 2560 ? 1440 : width === 2048 ? 1152 : width <= 440 ? 800 : 900 }, locale: 'en-GB' });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
      await page.addInitScript({ content: '(' + installDesktopFixture.toString() + ')();(' + installStremioFixture.toString() + ')();(' + function () {
        localStorage.setItem('tsugi-onboarding-complete-v1', 'true');
        localStorage.setItem('tsugi-startup-area-v1', '"welcome"');
        const id = 'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
        localStorage.setItem('aiostreams-desktop-music-remember-v1', 'true');
        localStorage.setItem('aiostreams-desktop-music-sources-v1', JSON.stringify([{ id, kind: 'youtube-music', url: 'https://music.youtube.com/' }]));
        localStorage.setItem('tsugi-recent-music-v1', JSON.stringify([
          { sourceId: id, playedAt: 1760000000000, track: { id: 'abcdefghijk', title: 'Part of Your World', artist: 'Jodi Benson' } },
          { sourceId: id, playedAt: 1760000001000, track: { id: 'bcdefghijkl', title: 'I’ll Make a Man Out of You', artist: 'Donny Osmond' } },
        ]));
        localStorage.setItem('tsugi-vault-intro', 'seen');
      }.toString() + ')();' });
      await page.goto(origin);
      const home = page.locator('[data-page="desktop-landing"]');
      const watch = page.locator('[data-ui="watch-hub-picker"]');
      const nav = home.getByRole('navigation', { name: 'Media sections' });
      const photo = async name => screenshotDir && page.screenshot({path: join(screenshotDir, name + '-' + width + '.png'), fullPage:true});
      const testDock = async (container, name) => {
        const dock = container.locator('.tsugi-hub-dock');
        await dock.scrollIntoViewIfNeeded();
        await page.evaluate(() => document.fonts.ready);
        const icons = dock.locator('.tsugi-hub-dock-icon');
        const widths = () => icons.evaluateAll(list => list.map(el => el.getBoundingClientRect().width));
        const resting = await widths();
        const minimum = width<=380?48:52;
        assert.ok(resting.every(value=>Math.abs(value-minimum)<.2),'larger resting targets at '+width+': '+resting);
        const layout = () => dock.evaluate(el => {
          const box = el.getBoundingClientRect(), panel = el.closest('.dock').getBoundingClientRect();
          return { width: box.width, height: box.height, center: (box.left + box.right) / 2, top: box.top,
            inBounds: Array.from(el.querySelectorAll('button')).every(b => {
              const r = b.getBoundingClientRect();
              return r.left >= panel.left && r.right <= panel.right && r.width >= (window.innerWidth<=380?48:52) && r.height >= (window.innerWidth<=380?48:52);
            }),
            noHorizontalScroll: document.documentElement.scrollWidth <= window.innerWidth };
        });
        const bounds = await layout();
        const finish = await dock.evaluate(el => {
          const bar = getComputedStyle(el);
          const glyphs = Array.from(el.querySelectorAll('.tsugi-hub-dock-glyph'));
          const tileStyles = glyphs.map(glyph => {
            const css = getComputedStyle(glyph);
            const svg = getComputedStyle(glyph.querySelector(':scope > svg'));
            const rect = glyph.getBoundingClientRect();
            return { background: css.backgroundImage, fill: css.backgroundColor, icon: svg.color,
              centered: Math.abs((rect.top + rect.bottom) / 2 - (el.getBoundingClientRect().top + el.getBoundingClientRect().bottom) / 2) <= 1 };
          });
          return { glass: bar.backdropFilter, tileStyles };
        });
        assert.match(finish.glass, /blur/);
        assert.ok(finish.tileStyles.every(tile => tile.background === 'none' && tile.fill === 'rgba(0, 0, 0, 0)' &&
          tile.icon === 'rgb(255, 255, 255)' && tile.centered), 'plain white glyphs are centered inside one glass surface: '+JSON.stringify(finish));
        assert.equal(bounds.inBounds, true, name + ' hit areas fit');
        assert.equal(bounds.noHorizontalScroll, true, name + ' does not scroll horizontally');
        const hover = () => icons.nth(1).locator('button').hover();
        await hover();
        await page.waitForFunction(({name, base})=>{
          const el=document.querySelector(name+' .tsugi-hub-dock-icon:nth-child(2)');
          return el && el.getBoundingClientRect().width>base+7;
        }, {name:name==='home'?'[data-page="desktop-landing"]':'[data-ui="watch-hub-picker"]',base:resting[1]});
        // Read after the spring settles, without Playwright moving the pointer.
        await page.waitForFunction(() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))));
        const animated = await widths();
        assert.ok(animated[1] > animated[0] && animated[0] > resting[0], JSON.stringify({resting,animated}));
        const grown = await layout();
        assert.ok(grown.width > bounds.width, 'the shared tray expands with its contents');
        assert.ok(Math.abs(grown.center-bounds.center)<1 && grown.height===bounds.height && grown.top===bounds.top && grown.inBounds,
          'the expanding dock stays horizontally and vertically centered within its slot');
        if(width!==320)await photo(name + '-hover');
        await page.mouse.move(2, 45);
        await page.waitForFunction(size => [...document.querySelectorAll('.tsugi-hub-dock-icon')].every(el => {
          const w=el.getBoundingClientRect().width; return Math.abs(w-size)<.2;
        }),minimum);
        await page.emulateMedia({reducedMotion:'reduce'});
        await hover();
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
        assert.deepEqual(await widths(),resting,'reduced motion stays at the default size');
        await page.mouse.move(2, 45);
        await page.emulateMedia({reducedMotion:'no-preference'});
      };
      await nav.waitFor();
      if (baseline) await photo('home-before');
      else {
        if (width <= 440) {
          const layout = await nav.evaluate(node => {
            const desk = node.closest('.tsugi-home-desk');
            const nav = node.getBoundingClientRect();
            const hero = desk.querySelector('.scene').getBoundingClientRect();
            const title = desk.querySelector('.titlebar').getBoundingClientRect();
            return {dockAfterTitle:nav.top>=title.bottom, dockBeforeCards:nav.bottom<=hero.top, inFirstView:nav.bottom<=innerHeight};
          });
          assert.deepEqual(layout,{dockAfterTitle:true,dockBeforeCards:true,inFirstView:true},'compact Home hub navigation is visible without scrolling');
        }
        assert.equal(await home.getByRole('heading', { name: 'Media hubs', exact: true }).count(), 0);
        assert.equal(await nav.locator('.tsugi-hub-dock-label').count(), 0);
        assert.equal(await home.getByRole('button', { name: 'Make it yours', exact: true }).count(), 0);
        assert.equal(await home.getByRole('button', { name: 'Introduction', exact: true }).count(), 1);
        assert.ok(await nav.evaluate(node => {
          const center = el => { const r = el.getBoundingClientRect(); return (r.left + r.right) / 2; };
          return Math.abs(center(node) - center(node.querySelector('.tsugi-hub-dock'))) <= 1;
        }), 'Home dock stays centered without the flanking controls');
        const glow=nav.locator('[data-ui="home-pointer-light"]');
        if(width===2560){
          await page.mouse.move(100,160);
          const dock=nav.locator('.tsugi-hub-dock');
          // Measure after the legitimate entry transition has settled, not mid-scale.
          await dock.evaluate(async node=>{
            const animations=[];for(let el=node;el;el=el.parentElement) animations.push(...el.getAnimations());
            await Promise.all(animations.filter(a=>Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a=>a.finished.catch(()=>{})));
          });
          const dockBox=await dock.boundingBox();
          await page.waitForFunction(()=>new DOMMatrixReadOnly(getComputedStyle(document.querySelector('[data-ui="home-pointer-light"]')).transform).m41<-310);
          assert.equal(await glow.evaluate(node=>getComputedStyle(node).pointerEvents),'none');
          await photo('home-pointer-left');
          await page.mouse.move(width-100,160);
          await page.waitForFunction(()=>new DOMMatrixReadOnly(getComputedStyle(document.querySelector('[data-ui="home-pointer-light"]')).transform).m41>310);
          await photo('home-pointer-right');
          const after=await dock.boundingBox();
          assert.ok(dockBox&&after&&['x','y','width','height'].every(key=>Math.abs(dockBox[key]-after[key])<=.25),'pointer-follow illumination preserves dock geometry to subpixel precision: '+JSON.stringify({dockBox,after}));
          await page.mouse.move(-5,400);
          await page.waitForFunction(()=>Math.abs(new DOMMatrixReadOnly(getComputedStyle(document.querySelector('[data-ui="home-pointer-light"]')).transform).m41)<1);
          await page.emulateMedia({reducedMotion:'reduce'});
          await page.mouse.move(100,160);
          assert.equal(await glow.evaluate(node=>getComputedStyle(node).display),'none');
          await page.waitForFunction(()=>new DOMMatrixReadOnly(getComputedStyle(document.querySelector('[data-ui="home-pointer-light"]')).transform).m41===0);
          await page.emulateMedia({reducedMotion:'no-preference',forcedColors:'active'});
          assert.equal(await glow.evaluate(node=>getComputedStyle(node).display),'none');
          await page.emulateMedia({forcedColors:'none'});
          await page.mouse.move(100,160);
        } else if(width<=440) {
          assert.equal(await glow.evaluate(node=>getComputedStyle(node).display),'none','compact Home has no pointer light');
        }
        await testDock(nav, 'home');
      }
      const video = nav.getByRole('button', { name: 'Movies & TV', exact: true });
      if (!baseline && width === 2560) {
        for (const [label, target] of [['Music', 'music'], ['Read', 'read'], ['Vault', 'vault']]) {
          await nav.getByRole('button', { name: label, exact: true }).click();
          const destination=page.locator('[data-page="' + target + '"]:visible');
          await destination.waitFor();
          await destination.getByRole('button',{name:'All media',exact:true}).click();
          await nav.waitFor();
        }
      }
      await video.press('Enter');
      await page.locator('[data-ui="watch-profile-picker"]').getByRole('button', { name: /^Default/ }).click();
      await watch.waitFor();
      const movies = watch.getByRole('button', { name: 'Movies & TV', exact: true });
      const anime = watch.getByRole('button', { name: 'Anime Hub', exact: true });
      await movies.press('ArrowRight');
      assert.equal(await anime.getAttribute('aria-pressed'),'true');
      assert.ok(await anime.evaluate(el => document.activeElement === el && el.matches(':focus-visible')));
      await watch.getByRole('heading', { name: 'Anime Hub', exact: true }).waitFor();
      if (baseline) await photo('watch-before');
      else {
        const grid=watch.getByRole('group',{name:'Streaming hubs'});
        const cards=grid.locator('.tsugi-streaming-bento-card');
        assert.equal(await cards.count(),3);
        await page.mouse.move(8,45);
        await page.evaluate(()=>document.fonts.ready);
        await cards.first().locator('.tsugi-bento-icon').evaluate(settleGeometry);
        await cards.nth(1).locator('.tsugi-bento-icon').evaluate(settleGeometry);
        const iconMetrics=await cards.evaluateAll(tiles=>{
          const ctx=document.createElement('canvas').getContext('2d');
          return tiles.map(tile=>{
            const icon=tile.querySelector('.tsugi-bento-icon').getBoundingClientRect();
            const heading=tile.querySelector('h2');
            const title=heading.getBoundingClientRect();
            const css=getComputedStyle(heading);
            ctx.font=css.fontWeight+' '+css.fontSize+' '+css.fontFamily;
            const glyph=ctx.measureText(heading.textContent[0]);
            const svg=tile.querySelector('.tsugi-bento-icon svg');
            const ink=svg.getBBox();
            const matrix=svg.getScreenCTM();
            return {gap:title.top-icon.bottom,
              paintedStartDelta:(ink.x-Number(svg.getAttribute('stroke-width'))/2)*matrix.a+matrix.e-title.left+glyph.actualBoundingBoxLeft,
              centerDelta:(ink.x+ink.width/2)*matrix.a+matrix.e-title.left-(glyph.actualBoundingBoxRight-glyph.actualBoundingBoxLeft)/2,
              size:parseFloat(getComputedStyle(svg).width)};
          });
        });
        console.log('Streaming Hubs '+width+'px icon geometry: '+JSON.stringify(iconMetrics));
        assert.ok(Math.abs(iconMetrics[0].paintedStartDelta)<1, 'Movies & TV TV glyph aligns its painted left edge with the M: '+JSON.stringify(iconMetrics));
        assert.ok(iconMetrics.slice(1).every(metric=>Math.abs(metric.centerDelta)<3.5), 'the Anime and AIO icon centers stay unchanged');
        assert.ok(iconMetrics.every(metric=>metric.gap>=11.5&&metric.gap<=16.5), 'all three icons retain their vertical spacing');
        assert.ok(iconMetrics.every(metric=>metric.size===(width>755?27:21)),'every icon retains its original size');
        assert.equal(await watch.locator('.tsugi-hub-dock').count(),0,'Streaming Hubs uses cards, not the Home dock');
        assert.equal(await grid.locator('button[aria-pressed=true]').count(),1);
        assert.equal(await watch.getByText('Selected destination',{exact:true}).count(),0);
        const geometry=await grid.evaluate(el=>{
          const panel=el.getBoundingClientRect();
          const [movies,anime,aio]=Array.from(el.querySelectorAll('article'),card=>card.getBoundingClientRect().toJSON());
          return {movies,anime,aio,left:panel.left,right:panel.right,viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth,
            actions:el.nextElementSibling.getBoundingClientRect().bottom,viewportBottom:innerHeight};
        });
        assert.ok(geometry.scrollWidth<=geometry.viewport&&geometry.actions<=geometry.viewportBottom+1,JSON.stringify(geometry));
        assert.ok([geometry.movies,geometry.anime,geometry.aio].every(card=>card.width>=200&&card.height>=145), 'each card is a large click target');
        if(width>755) {
          assert.ok(Math.abs(geometry.movies.top-geometry.anime.top)<1 && geometry.movies.right<geometry.anime.left);
          assert.ok(Math.abs(geometry.movies.bottom-geometry.aio.bottom)<1 && geometry.anime.bottom<geometry.aio.top);
        } else {
          assert.ok(geometry.movies.bottom<geometry.anime.top&&geometry.anime.bottom<geometry.aio.top,'compact cards stack without overlapping');
        }
        if(width===2048 && screenshotDir) {
          await page.mouse.move(8,45);
          await page.screenshot({path:join(screenshotDir,'streaming-movies-icon-2048.png'),animations:'disabled'});
        }
        const aio=grid.getByRole('button',{name:'AIOStreams',exact:true});
        if(await aio.isEnabled()){
          await aio.click();
          assert.equal(await aio.getAttribute('aria-pressed'),'true');
        } else {
          assert.match(await cards.last().innerText(),/Connect a server/);
        }
        await anime.click();
        const animeCard=cards.nth(1);
        await anime.evaluate(settleGeometry);
        const box=await anime.boundingBox();
        const light=animeCard.locator('.tsugi-magic-card-light');
        for(const [name,x] of [['left',.17],['right',.83]]){
          const sample=[Math.round(box.x+box.width*x),Math.round(box.y+21)];
          await page.mouse.move(...sample);
          await page.waitForFunction(([x,y])=>{
            const button=document.querySelector('[data-watch-destination="anime"]');
            const layer=button.parentElement.querySelector('.tsugi-magic-card-light');
            const style=getComputedStyle(layer);
            const rect=button.parentElement.getBoundingClientRect();
            const p=style.backgroundImage.match(/ at ([0-9.]+)px ([0-9.]+)px/);
            return Number(style.opacity)>.995&&p&&Math.abs(Number(p[1])-x+rect.left)<1&&
              Math.abs(Number(p[2])-y+rect.top)<1&&getComputedStyle(layer,'::after').backgroundImage.includes(p[0]);
          },sample);
          assert.deepEqual(await anime.boundingBox(),box,'spotlight does not move the destination hit target');
          if(width===2560||width===440)await photo('magic-bento-'+name);
        }
        assert.notEqual(await anime.evaluate(el=>getComputedStyle(el.previousElementSibling).transform),'none','Bento hover lift stays intact');
        assert.equal(await anime.getAttribute('aria-pressed'),'true');
        await page.emulateMedia({reducedMotion:'reduce'});
        assert.equal(await light.evaluate(el=>getComputedStyle(el).display),'none');
        assert.equal(await anime.evaluate(el=>getComputedStyle(el.previousElementSibling).transform),'none','reduced motion disables the Bento hover lift');
        await page.emulateMedia({reducedMotion:'no-preference',forcedColors:'active'});
        assert.equal(await light.evaluate(el=>getComputedStyle(el).display),'none');
        await page.emulateMedia({forcedColors:'none'});
        if(!await aio.isEnabled())assert.equal(await cards.last().getAttribute('data-magic-card'),null);

      }
      const proceed=watch.getByRole('button',{name:'Continue',exact:true});
      await proceed.focus();
      assert.ok(await proceed.evaluate(button=>button===document.activeElement),'Continue can be focused');
      await page.keyboard.press('Enter');
      await watch.waitFor({state:'hidden'});
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  }
  if (!baseline) {
    const page = await browser.newPage({ viewport: { width: 440, height: 900 }, locale: 'en-GB' });
    try {
      await page.addInitScript(installDesktopFixture);
      await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
      await page.goto(origin);
      await page.getByRole('button', { name: 'Explore first', exact: true }).press('Enter');
      const home = page.locator('[data-page="desktop-landing"][data-view="home"]');
      const firstHub = home.getByRole('navigation', { name: 'Media sections' }).getByRole('button').first();
      assert.ok(await firstHub.evaluate(button => button === document.activeElement), 'Explore first moves focus to the dock');
    } finally { await page.close(); }
  }
}
