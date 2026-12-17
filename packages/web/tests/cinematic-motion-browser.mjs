import assert from 'node:assert/strict';
import { join } from 'node:path';

const nextFrame = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const indicatorX = pill => pill.evaluate(node => new DOMMatrix(getComputedStyle(node, '::before').transform).m41);

/** Exercise the rendered pseudo-element, not only the active class. Run the
 * document timeline at 10% and reverse while the indicator is still moving. */
export async function verifyCinematicPillMotion(page, pill, toRight, toLeft, selected, shot) {
  const cdp = await page.context().newCDPSession(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await cdp.send('Animation.enable');
  await cdp.send('Animation.setPlaybackRate', { playbackRate: .1 });
  try {
    await nextFrame(page);
    const start = await indicatorX(pill);
    assert.ok(Math.abs(start) < .1, 'there is no entrance glide on initial load');
    await toRight.click();
    assert.equal(await toRight.getAttribute(selected), selected === 'aria-current' ? 'page' : 'true');
    await page.waitForFunction(selector => {
      const node = document.querySelector(selector);
      return node && new DOMMatrix(getComputedStyle(node,'::before').transform).m41 > 3;
    }, await pill.evaluate(node => '.' + node.classList[0]));
    const middle = await indicatorX(pill);
    const distance = await pill.evaluate(node => parseFloat(getComputedStyle(node,'::before').width));
    assert.ok(middle > 3 && middle < distance*.94, `indicator visibly interpolates at 10%: ${middle}/${distance}`);
    if (shot) await page.screenshot({path:shot});
    await toRight.press('ArrowLeft');
    assert.equal(await toLeft.getAttribute(selected), selected === 'aria-current' ? 'page' : 'true');
    const returning = await indicatorX(pill);
    assert.ok(returning > .2 && returning < distance, 'rapid reversal does not jump to an endpoint');
    await nextFrame(page);
    assert.ok(await indicatorX(pill) <= returning + 2, 'the indicator follows the latest selection');
    assert.ok(await toLeft.evaluate(el=>document.activeElement===el),'keyboard focus follows the left tab');
  } finally {
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 });
    // Detaching a secondary Chromium session can reset desktop input media
    // features. Disable animation inspection; page.close() owns the session.
    await cdp.send('Animation.disable');
    await page.emulateMedia({ reducedMotion: 'reduce' });
  }
  // The CDP media change can land between style reads. Observe the next
  // painted state, then exercise both sides with reduced motion active.
  await nextFrame(page);
  assert.ok(await pill.evaluate(node => matchMedia('(prefers-reduced-motion: reduce)').matches &&
    getComputedStyle(node, '::before').transitionDuration.split(',').every(value => parseFloat(value) === 0)),
  'the indicator does not transition in Reduced Motion');
  // CSS can finish the transition already running when the media preference
  // changes. Confirm its resting edge before checking new reduced-motion input.
  await page.waitForFunction(selector=>{
    const node=document.querySelector(selector);
    return node && Math.abs(new DOMMatrix(getComputedStyle(node,'::before').transform).m41)<.1;
  },await pill.evaluate(node=>'.'+node.classList[0]));
  await toRight.click();
  const destination = await pill.evaluate(node => parseFloat(getComputedStyle(node, '::before').width));
  assert.ok(Math.abs((await indicatorX(pill)) - destination) < 0.1, 'reduced-motion selection snaps to the destination');
  await toRight.press('ArrowLeft');
  assert.equal(await toLeft.getAttribute(selected), selected === 'aria-current' ? 'page' : 'true');
  assert.equal(await indicatorX(pill), 0, 'keyboard return snaps without interpolating');
}

export async function verifyCinematicTileAndMenuMotion(page,{tile,more,menu,screenshotDir,tag}){
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.mouse.move(0,0);
  await tile.scrollIntoViewIfNeeded();
  await tile.hover();
  await tile.evaluate(el=>Promise.all(el.getAnimations().map(anim=>anim.finished.catch(()=>{}))));
  assert.equal(await tile.evaluate(el=>getComputedStyle(el).translate),'0px -2px');
  await page.mouse.down();
  await tile.evaluate(el=>new Promise(resolve=>requestAnimationFrame(resolve)));
  await tile.evaluate(el=>Promise.all(el.getAnimations().map(anim=>anim.finished.catch(()=>{}))));
  assert.equal(await tile.evaluate(el=>getComputedStyle(el).scale),'0.96');
  await page.mouse.move(0,0);
  await page.mouse.up();
  await page.emulateMedia({reducedMotion:'reduce'});
  await tile.hover();
  assert.equal(await tile.evaluate(el=>getComputedStyle(el).translate),'none','Reduced Motion removes the lift, not the visual state');
  assert.match(await tile.evaluate(el=>getComputedStyle(el).transitionDuration),/^(0s)(, 0s)*$/);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await more.scrollIntoViewIfNeeded();
  await more.focus();
  const focus=await more.evaluate(el=>{const style=getComputedStyle(el);return [el.matches(':focus-visible'),style.outlineStyle,style.outlineWidth]});
  // Switch into keyboard modality before checking the ring.
  await more.press('Tab');
  await more.focus();
  assert.ok(await more.evaluate(el=>el.matches(':focus-visible')&&getComputedStyle(el).outlineStyle!=='none'),JSON.stringify(focus));
  await more.press('Enter');
  await menu.waitFor();
  assert.equal(await menu.evaluate(el=>getComputedStyle(el).animationName),'tsugi-action-menu-in');
  if(screenshotDir)await page.screenshot({path:join(screenshotDir,tag+'-menu.png'),animations:'disabled'});
  await page.keyboard.press('Escape');
  await menu.waitFor({state:'hidden'});
  await page.waitForFunction(id=>document.activeElement?.id===id,await more.getAttribute('id'));
  await page.emulateMedia({reducedMotion:'reduce'});
  await more.press('Enter');
  await menu.waitFor();
  assert.equal(await menu.evaluate(el=>getComputedStyle(el).animationName),'none');
  await page.keyboard.press('Escape');
  await menu.waitFor({state:'hidden'});
}
