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
      const host=window.aiostreamsApp, send=host.send.bind(host), actions=window.__windowActions=[];
      host.send=message=>{
        if(['minimize','window-maximize','close','fullscreen'].includes(message.type)) actions.push(message);
        if(message.type==='close'||message.type==='minimize')return;
        send(message);
      };` });
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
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

    for (const [pane, label] of [['home', 'Home'], ['anime', 'Anime Hub']]) {
      await rail.getByRole('button', { name: label, exact: true }).click();
      await watch.locator(`.tsugi-watch-hub[data-watch-pane="${pane}"]`).waitFor();
      await page.setViewportSize({ width: 1361, height: 921 });
      await check(`${label}: restored window buttons are all visible and hit-testable`);
      if (screenshotDir) await page.screenshot({ path: join(screenshotDir, `watch-window-buttons-${pane}-wide.png`), animations: 'disabled' });
      await buttons.getByRole('button', { name: 'Minimise', exact: true }).click();
      await buttons.getByRole('button', { name: 'Maximise', exact: true }).click();
      await emit({ type: 'window-state', maximized: true });
      await page.setViewportSize({ width: 2048, height: 1152 });
      await buttons.getByRole('button', { name: 'Restore', exact: true }).waitFor();
      await check(`${label}: maximized window buttons follow the new viewport`);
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
      ['minimize', 'window-maximize', 'fullscreen', 'close', 'minimize', 'window-maximize', 'fullscreen', 'close']);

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
    console.log('PASS: Movies Home and Anime window controls across maximize, fullscreen, compact restore and retained Music.');
  } finally {
    await page.close();
  }
}
