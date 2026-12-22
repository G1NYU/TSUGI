import assert from 'node:assert/strict';
import { join } from 'node:path';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifyWatchWindowChromeBrowser({ browser, origin, installDesktopFixture, screenshotDir }) {
  const page = await browser.newPage({ viewport: { width: 1361, height: 921 }, locale: 'en-GB', reducedMotion: 'reduce' });
  page.setDefaultTimeout(10_000);
  try {
    await page.addInitScript({ content: `(${installDesktopFixture.toString()})(); (${installStremioFixture.toString()})(false);
      localStorage.setItem('tsugi-onboarding-complete-v1','true');
      localStorage.setItem('tsugi-startup-area-v1','"auto"');
      localStorage.setItem('tsugi-remembered-watch-profile-v1','1');
      localStorage.setItem('tsugi-streaming-destination-v1','"home"');
      localStorage.setItem('tsugi.landscape.local-only','true');
      window.__stremioFixture.boardFixture=true;
      window.__stremioFixture.profiles[0].sources=[{sourceId:102,enabled:true,manifest:{id:'fixture.102',name:'Fixture streaming source',version:'1.0.0',resources:['stream'],catalogs:[],configurable:false,configurationRequired:false,p2p:false,adult:false}}];
      const host=window.aiostreamsApp, send=host.send.bind(host), actions=window.__windowActions=[], previews=window.__restorePreviews=[], guards=window.__windowFrameGuards=[];
      host.send=message=>{
        if(message.type==='prepare-window-restore') previews.push(actions.length);
        if(message.type==='watch-home-window-frames') guards.push(message);
        if(['minimize','window-maximize','close','fullscreen'].includes(message.type)) actions.push(message);
        if(message.type==='close'||message.type==='minimize')return;
        send(message);
      };` });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      if (url.hostname === 'image.tmdb.org' && url.pathname.includes('/spotlight-')) return route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#344451"/><circle cx="1030" cy="195" r="220" fill="#8a706b"/><path d="M0 640L720 360 1280 600V720H0Z" fill="#171f2b"/></svg>',
      });
      return route.abort();
    });
    await page.goto(origin);
    const watch = page.locator('[data-page="direct-watch"]');
    await watch.locator('[data-ui="watch-profile-badge"]').waitFor();
    const buttons = page.locator('[data-ui="window-controls"]');
    const rail = page.locator('[data-ui="watch-hub-navigation"]');
    const emit = message => page.evaluate(value => window.__stremioFixture.emitPlayer(value), message);
    const check = async (label, middle = 'maximise') => {
      await page.waitForFunction(() => document.querySelector('[data-ui="window-controls"]')?.getClientRects().length > 0);
      assert.deepEqual(await buttons.locator('button').evaluateAll(elements => elements.map(button => {
        const r = button.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return [button.dataset.name, button.contains(hit), r.right <= innerWidth && r.top >= 0];
      })), [['minimise', true, true], [middle, true, true], ['close', true, true]], label);
    };

    const panes = [['home', 'Home', '.tsugi-home-featured'], ['discover', 'Discover', '[data-ui="series-discovery"]'], ['anime', 'Anime Hub', '.tsugi-anime-hero']];
    for (const [pane, label, content] of panes) {
      await rail.getByRole('button', { name: label, exact: true }).click();
      await watch.locator(`.tsugi-watch-hub[data-watch-pane="${pane}"]`).waitFor();
      const hero = watch.locator(content);
      await hero.waitFor();
      await page.setViewportSize({ width: 1361, height: 921 });
      if (pane !== 'discover') assert.equal(await watch.locator('[data-ui="tsugi-workspace-titlebar"]').isVisible(), false, `${label}: preserve the full-bleed hero, not an opaque titlebar`);
      else assert.deepEqual(await watch.locator('[data-ui="tsugi-workspace-titlebar"]').evaluate(el=>[el.textContent.trim(),getComputedStyle(el).boxShadow]),['','none'],'plain Movies chrome has no repeated label or divider');
      await check(`${label}: restored window buttons are all visible and hit-testable`);
      if (screenshotDir) await page.screenshot({ path: join(screenshotDir, `watch-window-buttons-${pane}-wide.png`), animations: 'disabled' });
      if (pane === 'home') {
        // The connected Home has its own gutter; standalone should already clear
        // the rail through its page grid. Don't add another offset to both.
        for (const width of [1600, 2048]) {
          await page.setViewportSize({ width, height: width === 2048 ? 1124 : 900 });
          const measured = await hero.evaluate(element => {
            const hub = element.closest('.tsugi-watch-hub');
            const rail = hub.querySelector('.tsugi-watch-shared-rail').getBoundingClientRect();
            const art = element.querySelector('.tsugi-watch-featured-art').getBoundingClientRect();
            const copy = element.querySelector('.tsugi-watch-featured-copy').getBoundingClientRect();
            const rows = hub.querySelector('[data-collection-group], [data-home-resume], [data-home-spotlight]').getBoundingClientRect();
            return { clearance: copy.left - rail.right, alignment: copy.left - rows.left, artStart: art.left - rail.right, artEnd: art.right };
          });
          assert.ok(measured.clearance >= 44 && measured.clearance < 68, `Standalone Home ${width}: hero clearance ${JSON.stringify(measured)}`);
          assert.ok(Math.abs(measured.alignment) <= 1, 'Standalone hero copy and shelf/control column share their leading edge');
          assert.ok(Math.abs(measured.artStart) <= 2 && measured.artEnd >= width - 18, 'Standalone hero art remains full bleed');
          await check(`Standalone Home ${width}: the hero never intercepts captions`);
          console.log('Standalone Home geometry', width, measured);
          if (screenshotDir) await page.screenshot({ path: join(screenshotDir, `standalone-home-clearance-${width}.png`), animations: 'disabled' });
        }
        await page.setViewportSize({ width: 1361, height: 921 });
      }
      await buttons.getByRole('button', { name: 'Minimise', exact: true }).click();
      await buttons.getByRole('button', { name: 'Maximise', exact: true }).click();
      await emit({ type: 'window-state', maximized: true });
      await page.setViewportSize({ width: 2048, height: 1124 });
      await buttons.getByRole('button', { name: 'Restore', exact: true }).waitFor();
      await check(`${label}: maximized window buttons follow the new viewport`);
      // Record the actual React handler's IPC before a same-input-turn click.
      // Deliberately don't sleep on the Restore button, as that hid the cold path.
      const restoreEvents = await buttons.getByRole('button', { name: 'Restore', exact: true }).evaluate(button => {
        const previousPreviewCount = window.__restorePreviews.length;
        const previousActionCount = window.__windowActions.length;
        button.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
        button.click();
        return {
          previews: window.__restorePreviews.slice(previousPreviewCount).map(before => before - previousActionCount),
          actions: window.__windowActions.slice(previousActionCount).map(message => message.type),
        };
      });
      assert.deepEqual(restoreEvents.actions, ['window-maximize'], `${label}: Restore sends one native command`);
      assert.deepEqual(restoreEvents.previews, [], `${label}: Restore never prepares a view-specific snapshot`);
      await emit({ type: 'fullscreen', value: true });
      await buttons.getByRole('button', { name: 'Exit full screen', exact: true }).waitFor();
      await check(`${label}: fullscreen keeps minimize, exit, and close available`, 'fullscreen');
      await buttons.getByRole('button', { name: 'Exit full screen', exact: true }).click();
      await emit({ type: 'window-state', maximized: false });
      await page.setViewportSize({ width: 480, height: 320 });
      await buttons.getByRole('button', { name: 'Maximise', exact: true }).waitFor();
      await check(`${label}: compact restore does not clip the window buttons`);
      await buttons.getByRole('button', { name: 'Close', exact: true }).click();
      if (screenshotDir) await page.screenshot({ path: join(screenshotDir, `watch-window-buttons-${pane}.png`), animations: 'disabled' });
      await page.setViewportSize({ width: 1361, height: 921 });
    }
    assert.deepEqual(await page.evaluate(() => window.__windowActions.map(action => action.type)),
      panes.flatMap(() => ['minimize', 'window-maximize', 'window-maximize', 'fullscreen', 'close']));
    assert.deepEqual(await page.evaluate(() => window.__windowFrameGuards), [],
      'Home, Discover and Anime use the same direct Windows resize path');

    await watch.locator('[data-ui="tsugi-desktop-rail"] button[data-name="music"]').click();
    const music = page.locator('[data-page="music"]');
    await music.getByRole('navigation', { name: 'Music sections' }).getByRole('button', { name: 'Anime Music', exact: true }).click();
    await music.getByRole('tab', { name: 'Videos', exact: true }).click();
    await music.getByRole('button', { name: 'Enter fullscreen', exact: true }).click();
    await music.locator('.screening[data-native-full="true"]').waitFor();
    assert.equal(await buttons.evaluate(element => getComputedStyle(element).visibility), 'hidden', 'active clip owns fullscreen');
    // App navigation can be dispatched while a fullscreen overlay covers the rail.
    await music.locator('[data-ui="tsugi-desktop-rail"] button[data-name="video"]').evaluate(element => element.click());
    await watch.locator('[data-ui="watch-profile-badge"]').waitFor();
    await buttons.getByRole('button', { name: 'Maximise', exact: true }).waitFor();
    await check('a retained Music Videos panel must not hide Movies window buttons');
    assert.ok(await page.evaluate(() => window.__windowActions.at(-1)?.value === false), 'leaving the owning workspace releases fullscreen');
    console.log('PASS: Movies Home, Discover and Anime window controls across maximize, fullscreen, compact restore and retained Music.');
  } catch (error) {
    if (screenshotDir) await page.screenshot({path:join(screenshotDir,'watch-window-chrome-failure.png'),animations:'disabled'}).catch(()=>{});
    throw error;
  } finally {
    await page.close();
  }
}
