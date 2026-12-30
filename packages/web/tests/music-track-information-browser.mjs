import assert from 'node:assert/strict';
import { join } from 'node:path';

export async function verifyMusicTrackInformationBrowser({ browser, origin, installDesktopFixture, screenshotDir }) {
  const page = await browser.newPage({ viewport: { width: 440, height: 900 }, locale: 'en-GB' });
  page.setDefaultTimeout(20_000);
  const yt = 'eeaa2cb3-5735-43ad-bff6-f1f9f23acdb9';
  const entry = { id: 'abcdefghijk', title: 'Native fixture track', artist: 'Fixture artist', sourceId: yt, artworkURL: 'https://art.example/fixture.jpg' };
  const playlists = [
    { id: 'exact-containment', name: 'Two exact occurrences', tracks: [entry, entry] },
    { id: 'different-source', name: 'Same title, different source', tracks: [{ ...entry, sourceId: 'f9cf487e-67c9-4e29-a626-6db1cd1e1ec2' }] },
  ];
  try {
    await page.addInitScript({ content: `(${installDesktopFixture.toString()})();localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('music'));localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('aiostreams-desktop-music-remember-v1','true');localStorage.setItem('aiostreams-desktop-music-sources-v1',JSON.stringify([{id:'${yt}',kind:'youtube-music',url:'https://music.youtube.com/'}]));if(!localStorage.getItem('tsugi-independent-playlists-v1'))localStorage.setItem('tsugi-independent-playlists-v1',JSON.stringify(${JSON.stringify(playlists)}));` });
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const music = page.locator('[data-page="music"]');
    await music.getByRole('navigation', { name: 'Music sections' }).getByRole('button', { name: 'Search', exact: true }).click();
    await music.getByRole('textbox', { name: 'Search music', exact: true }).fill('Native fixture track');
    await music.getByRole('button', { name: 'Search', exact: true }).last().click();
    await music.locator('[data-ui="music-track-row"]').filter({hasText:'Native fixture track'}).first().click();
    await page.waitForFunction(() => window.__readerFixture.nativeMessages.some(message => message.type === 'music-audio-load'));
    const queueActions = music.locator('.tsugi-search-track-line').filter({ hasText: 'Native fixture track' }).getByRole('button', { name: 'Queue actions', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Track details', exact: true });
    const open = async () => {
      await queueActions.click();
      await page.getByRole('menuitem', { name: 'Track details', exact: true }).click();
      await dialog.waitFor();
    };
    await open();
    await dialog.getByText('Native fixture track', { exact: true }).waitFor();
    await dialog.getByText('Credited artists', { exact: true }).waitFor();
    await dialog.getByText('YouTube Music', { exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Navigation fixture album', exact: true }).waitFor();
    assert.equal(await dialog.getByText('Producer', { exact: true }).count(), 0, 'unprovided roles are not invented');
    assert.equal(await dialog.getByText('Album', { exact: true }).locator('..')
      .evaluate(row => getComputedStyle(row).backgroundColor), 'rgba(0, 0, 0, 0)', 'track metadata does not inherit alternating list stripes');
    const bounds = await dialog.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 440);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Queue actions');
    const originalRow = music.locator('[data-ui="music-track-row"]').filter({ hasText: 'Native fixture track' }).first();
    await originalRow.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Track details', exact: true }).click();
    await dialog.waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.dataset.ui === 'music-track-row');
    await open();
    const membership = dialog.getByRole('region', { name: 'In your playlists', exact: true });
    assert.equal(await membership.getByRole('button', { name: /Same title, different source/ }).count(), 0);
    await membership.getByRole('button', { name: /Two exact occurrences.*2 occurrences/ }).click();
    await dialog.waitFor({ state: 'detached' });
    await music.getByRole('heading', { name: 'Two exact occurrences', exact: true }).waitFor();
    await music.getByRole('button', { name: 'Edit playlist details', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Edit playlist details', exact: true });
    await editor.getByRole('textbox', { name: 'Playlist name', exact: true }).fill('After hours');
    await editor.getByRole('textbox', { name: 'Description', exact: true }).fill('First set\nSecond set');
    await editor.getByRole('textbox', { name: 'Folder', exact: true }).fill('Listening');
    await editor.getByRole('combobox', { name: 'Cover artwork', exact: true }).selectOption('0');
    await editor.getByRole('button', { name: 'Save playlist details', exact: true }).click();
    await editor.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.textContent?.trim() === 'Edit playlist details');
    await music.getByRole('heading', { name: 'After hours', exact: true }).waitFor();
    await music.getByText('First set Second set', { exact: true }).waitFor();
    const persisted = await page.evaluate(() => JSON.parse(localStorage.getItem('tsugi-independent-playlists-v1')).find(list => list.id === 'exact-containment'));
    assert.equal(persisted.description, 'First set\nSecond set');
    assert.equal(persisted.folder, 'Listening');
    assert.deepEqual(persisted.coverTrack, { id: entry.id, sourceId: yt });
    assert.equal(persisted.tracks.length, 2);
    const selectTracks = music.getByRole('button', { name: 'Select tracks', exact: true });
    const selection = page.getByRole('dialog', { name: 'Select playlist tracks', exact: true });
    await selectTracks.click();
    await selection.getByRole('checkbox', { name: /Native fixture track.*Playlist position 2/ }).check();
    await selection.getByRole('button', { name: 'Play selected next', exact: true }).click();
    await selection.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.textContent?.trim() === 'Select tracks');
    await page.waitForFunction(() => {
      const queued = JSON.parse(localStorage.getItem('tsugi-music-queue-v1') || '{}');
      return queued.queue?.length === 2 && queued.queue[1].playNext;
    });
    await selectTracks.click();
    await selection.getByRole('checkbox', { name: /Native fixture track.*Playlist position 2/ }).check();
    await selection.getByRole('button', { name: 'Review removal', exact: true }).click();
    const confirm = selection.getByRole('region', { name: 'Confirm playlist track removal', exact: true });
    await confirm.waitFor();
    assert.equal(await confirm.locator('li').count(), 1);
    await page.keyboard.press('Escape');
    await confirm.waitFor({ state: 'detached' });
    assert.equal(await selection.getByRole('checkbox', { name: /Native fixture track.*Playlist position 2/ }).isChecked(), true);
    await selection.getByRole('button', { name: 'Review removal', exact: true }).click();
    await confirm.getByRole('button', { name: 'Remove selected from playlist', exact: true }).click();
    await selection.waitFor({ state: 'detached' });
    const afterRemoval = await page.evaluate(() => ({
      tracks: JSON.parse(localStorage.getItem('tsugi-independent-playlists-v1')).find(list => list.id === 'exact-containment').tracks,
      queue: JSON.parse(localStorage.getItem('tsugi-music-queue-v1')).queue,
    }));
    assert.equal(afterRemoval.tracks.length, 1, 'removes only the selected duplicate occurrence');
    assert.equal(afterRemoval.queue.length, 2, 'playlist removal does not mutate live queue');
    const bulkUndo = page.locator('[data-sonner-toast]').filter({ hasText: 'Track removed from playlist.' })
      .getByRole('button', { name: 'Undo', exact: true });
    await bulkUndo.waitFor();
    assert.ok(await bulkUndo.evaluate(button => {
      const bounds = button.getBoundingClientRect();
      return bounds.left >= 0 && bounds.right <= innerWidth && bounds.width > 0;
    }), 'Undo stays within the compact window');
    if (screenshotDir) await page.screenshot({path:join(screenshotDir,'music-library-selection-undo-440.png'),animations:'disabled'});
    await bulkUndo.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('tsugi-independent-playlists-v1'))
      .find(list => list.id === 'exact-containment').tracks.length === 2);
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('tsugi-independent-playlists-v1'))
      .find(list => list.id === 'exact-containment')), persisted, 'Undo restores the exact duplicate and playlist presentation');
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('tsugi-music-queue-v1')).queue),
      afterRemoval.queue, 'multi-select Undo preserves the live queue');


    await music.getByRole('navigation', { name: 'Music location' }).getByRole('button', { name: 'Previous music view', exact: true }).click();
    await open();
    await dialog.getByRole('button', { name: 'Navigation fixture artist', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    await music.locator('[data-ui="music-collection-workspace"]').getByRole('heading', { name: 'Navigation fixture artist', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.__readerFixture.nativeMessages.filter(message => message.type === 'music-audio-load').length), 1);
    // Remove only the local history entry; its playlist and queue remain.
    await page.keyboard.press('Escape');
    await music.locator('[data-ui="music-collection-workspace"]').waitFor({state:'hidden'});
    await music.getByRole('navigation',{name:'Music sections'}).getByRole('button',{name:'Recently played',exact:true}).click();
    const library=music.locator('[data-ui="tsugi-library"]');
    await library.getByRole('button',{name:'Select history entries',exact:true}).click();
    const recent=page.getByRole('dialog',{name:'Select recently played tracks',exact:true});
    await recent.getByRole('checkbox',{name:'Select all shown tracks',exact:true}).check();
    await recent.getByRole('button',{name:'Review removal',exact:true}).click();
    await recent.getByRole('button',{name:'Remove selected from history',exact:true}).click();
    await recent.waitFor({state:'detached'});
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('tsugi-recent-music-v1')??'[]').length===0);
    assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-independent-playlists-v1')).find(list=>list.id==='exact-containment')),persisted);
    assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-music-queue-v1')).queue),afterRemoval.queue);
    await page.locator('[data-sonner-toast]').filter({hasText:'Removed from recently played.'}).getByRole('button',{name:'Undo',exact:true}).click();
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('tsugi-recent-music-v1')??'[]').some(row=>row.track.id==='abcdefghijk'));
    // Exercise the populated, compact library with all 1,000 actual rows.
    // These are synthetic metadata; opening either kind of menu must not
    // resolve a stream or duplicate one menu tree per row.
    await page.evaluate(sourceId=>{
      const key='tsugi-independent-playlists-v1',lists=JSON.parse(localStorage.getItem(key)??'[]');
      lists.push({id:'large-fixture',name:'Large fixture collection',tracks:Array.from({length:1000},(_,at)=>({
        id:String(at+1).padStart(11,'0'),title:'Large fixture track '+String(at+1).padStart(4,'0'),artist:'Fixture artist',sourceId,
      }))});
      localStorage.setItem(key,JSON.stringify(lists));
      window.dispatchEvent(new Event('tsugi-music-library-restored'));
    },yt);
    await library.locator('.oto-library-tabs').getByRole('button',{name:'Overview',exact:true}).click();
    await library.locator('[data-music-nav-key="playlist:large-fixture"]').click();
    const large=library.locator('[data-library-view="large-fixture"]');
    await large.locator('button.tsugi-track-play-target[aria-label="Large fixture track 0001"]').waitFor();
    assert.equal(await large.locator('.tsugi-collection-row').count(),1000);
    assert.equal(await library.locator('[data-ui="watch-catalogue-menu-host"]').count(),1,'one shared menu host, independent of collection size');
    assert.equal(await large.locator('.tsugi-collection-play[data-watch-shared-menu-trigger="true"]').count(),1000);
    assert.equal(await large.locator('button.oto-library-queue[aria-expanded="false"]').count(),1000,'lightweight closed menu buttons for all rows');
    const rows=large.locator('.tsugi-collection-row');
    const first=rows.first(),last=rows.last(),middle=rows.nth(500);
    const table=large.locator('.oto-library-track-table');
    assert.equal(await table.locator('.tsugi-collection-tracks').getAttribute('data-long-tracks'),'true');
    const geometry=target=>target.evaluate(element=>{
      const box=node=>node?.getBoundingClientRect().toJSON();
      const table=element.closest('.oto-library-track-table'),header=table.querySelector('.tsugi-collection-columns');
      return {tableWidth:table.clientWidth,tableOverflow:table.scrollWidth>table.clientWidth+1,
        row:box(element),play:box(element.querySelector('.tsugi-collection-play')),time:box(element.querySelector('.tsugi-track-duration')),
        queue:box(element.querySelector('.oto-library-queue')),remove:box(element.querySelector('.oto-library-remove')),
        header:getComputedStyle(header).display==='none'?null:box(header.children[4]),overflow:element.scrollWidth>element.clientWidth+1};
    });
    for(const width of [2048,900,440]){
      await page.setViewportSize({width,height:900});
      // No descendant geometry on the far-away row; verify its reserved
      // block size and auto containment without forcing a full layout.
      await first.scrollIntoViewIfNeeded();
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const a=await geometry(first);
      const expected=a.tableWidth<=440?104:64;
      const deferred=await middle.evaluate(element=>({mode:getComputedStyle(element).contentVisibility,
        intrinsic:getComputedStyle(element).containIntrinsicBlockSize,height:element.getBoundingClientRect().height}));
      assert.equal(deferred.mode,'auto','unfocused distant row uses content visibility');
      assert.equal(deferred.intrinsic.split(/\s+/).at(-1),expected+'px','reserve the current actual table breakpoint (Chromium may serialize auto)');
      assert.ok(Math.abs(deferred.height-expected)<=1,'unseen row still occupies its full expected block: '+JSON.stringify(deferred));
      await last.scrollIntoViewIfNeeded();
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const z=await geometry(last);
      assert.ok(!a.tableOverflow&&!z.tableOverflow&&!a.overflow&&!z.overflow,'no horizontal overflow: '+JSON.stringify({a,z}));
      assert.ok(Math.abs(a.row.height-expected)<=1&&Math.abs(z.row.height-expected)<=1,'first and final row keep the reserved heights: '+JSON.stringify({a,z}));
      assert.ok(Math.abs(a.time.right-z.time.right)<=1&&Math.abs(a.queue.left-z.queue.left)<=1&&Math.abs(a.remove.left-z.remove.left)<=1,
        'duration, queue and remove columns align at opposite ends of long list: '+JSON.stringify({a,z}));
      if(a.header)assert.ok(Math.abs(a.header.right-a.time.right)<=1&&Math.abs(z.header.right-z.time.right)<=1,'visible header aligns with duration column');
      if(expected===104)assert.ok(!a.header&&!z.header&&a.queue.top>=a.play.bottom-1&&z.queue.top>=z.play.bottom-1&&
        a.remove.top>=a.play.bottom-1&&z.remove.top>=z.play.bottom-1,'compact action buttons remain on the actual second line');
      assert.ok(z.row.bottom>0&&z.row.top<900,'last row actually scrolled into the viewport');
      assert.equal(await rows.count(),1000,'no virtualized-away rows');
    }
    await page.evaluate(()=>{
      const trace=[];window.__focusTrace=trace;
      const describe=e=>e instanceof Element?{tag:e.tagName,label:e.getAttribute('aria-label'),role:e.getAttribute('role'),ui:e.getAttribute('data-ui'),owner:e.hasAttribute('data-shared-menu-owner'),connected:e.isConnected,classes:(e.getAttribute('class')||'').slice(0,120),text:(e.textContent||'').trim().slice(0,60)}:null;
      const put=(kind,target,extra={})=>{trace.push({t:performance.now().toFixed(2),kind,target:describe(target),active:describe(document.activeElement),...extra}); if(trace.length>120)trace.shift();};
      const native=HTMLElement.prototype.focus;
      HTMLElement.prototype.focus=function(...args){
        put('focus-call',this,{});
        const result=native.apply(this,args);put('focus-return',this);return result;
      };
      for(const type of ['focusin','focusout','keydown']) document.addEventListener(type,event=>{
        if(type==='keydown'&&!['Escape','Enter','F10','Tab'].includes(event.key))return;
        put(type,event.target,{key:event.key,related:describe(event.relatedTarget)});
      },true);
      new MutationObserver(records=>{for(const r of records){
        if(r.type==='attributes'&&r.attributeName==='data-shared-menu-owner'){put('owner-marker',r.target,{old:r.oldValue,new:r.target.getAttribute(r.attributeName)});continue;}
        if(r.type==='childList') for(const [kind,nodes] of [['portal-add',r.addedNodes],['portal-remove',r.removedNodes]])for(const node of nodes){
          if(!(node instanceof Element))continue;
          const menu=node.matches('[role=menu]')?node:node.querySelector('[role=menu]');
          if(menu)put(kind,menu);
        }
      }}).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['data-shared-menu-owner'],attributeOldValue:true});
    });
    const row=last.locator('button.tsugi-track-play-target[aria-label="Large fixture track 1000"]');
    // The modal menu intentionally aria-hides its background. Keep the
    // actual owner button addressable for expanded-state assertions while open.
    const queueButton=last.locator('button.oto-library-queue[aria-label="Queue actions"]');
    const beforeLarge=await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-music-queue-v1')).queue);
    // A real Tab from the preceding occurrence must focus the last row,
    // not skip it at an off-screen containment boundary.
    const previousRemove=rows.nth(998).locator('button.oto-library-remove[aria-label="Remove track from playlist"]');
    await previousRemove.scrollIntoViewIfNeeded();await previousRemove.focus();
    await page.keyboard.press('Tab');
    await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Large fixture track 1000');
    assert.equal(await last.evaluate(element=>getComputedStyle(element).contentVisibility),'visible','keyboard focus immediately paints the entire actual row');
    await row.press('Shift+F10');
    const rowMenu=page.getByRole('menu',{name:'Actions for Large fixture track 1000',exact:true});
    await rowMenu.getByRole('menuitem',{name:'Track details',exact:true}).waitFor();
    await page.keyboard.press('Escape');
    await rowMenu.waitFor({state:'hidden'});
    await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Large fixture track 1000');
    // Capture the exact DOM owner before opening (not a locator that can
    // resolve a replacement row after close). Visibility alone does not mean
    // Radix has acquired keyboard focus; establish the keyboard lifecycle.
    const queueOpener=await queueButton.elementHandle();
    assert.ok(queueOpener);
    await queueButton.focus();
    await page.waitForFunction(button=>document.activeElement===button,queueOpener,{timeout:3500});
    await queueButton.press('Enter');
    const queueMenu=page.locator('[data-ui="music-queue-menu"][role="menu"]');
    const nextItem=queueMenu.getByRole('menuitem',{name:'Play next',exact:true});
    await nextItem.waitFor();
    assert.equal(await queueButton.getAttribute('aria-expanded'),'true');
    assert.equal(await queueOpener.getAttribute('data-shared-menu-owner'),'','only the exact shared opener remains rendered through close');
    assert.equal(await last.evaluate(element=>getComputedStyle(element).contentVisibility),'visible','menu owner stays painted while focus is in the modal');
    const firstItem=await nextItem.elementHandle();
    assert.ok(firstItem);
    await page.waitForFunction(item=>document.activeElement===item,firstItem,{timeout:3500});
    await page.keyboard.press('Escape');
    // Wait through the real portal exit animation and FocusScope teardown,
    // then require its original connected, visible owner to regain focus.
    await queueMenu.waitFor({state:'detached'});
    assert.equal(await queueButton.getAttribute('aria-expanded'),'false');
    await page.waitForFunction(button=>button.isConnected&&document.activeElement===button,queueOpener,{timeout:3500});
    assert.ok(await queueOpener.isVisible(),'shared explicit menu restores focus to its actual visible button');
    await page.waitForFunction(button=>!button.hasAttribute('data-shared-menu-owner'),queueOpener,{timeout:3500});
    await queueOpener.dispose();
    await firstItem.dispose();
    assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-music-queue-v1')).queue),beforeLarge,'open/dismiss does not alter queue');
    // Repeat actual owner restoration at the long-list boundary. Keep
    // both exact keyboard entry routes and the same original time limits.
    const rowOwner=await row.elementHandle();
    assert.ok(rowOwner);
    for(let i=0;i<20;i++){
      await row.focus();
      await page.waitForFunction(button=>document.activeElement===button,rowOwner,{timeout:3500});
      await row.press('Shift+F10');
      const detail=rowMenu.getByRole('menuitem',{name:'Track details',exact:true});
      await detail.waitFor();
      await page.waitForFunction(()=>document.activeElement?.closest('[role=menu]')?.getAttribute('aria-label')==='Actions for Large fixture track 1000',null,{timeout:3500});
      await page.keyboard.press('Escape');
      await rowMenu.waitFor({state:'hidden'});
      await page.waitForFunction(button=>button.isConnected&&document.activeElement===button,rowOwner,{timeout:3500});
      await queueButton.focus();
      const exact=await queueButton.elementHandle();
      assert.ok(exact);
      await page.waitForFunction(button=>document.activeElement===button,exact,{timeout:3500});
      await queueButton.press('Enter');
      const item=queueMenu.getByRole('menuitem',{name:'Play next',exact:true});
      await item.waitFor();
      const exactItem=await item.elementHandle();
      assert.ok(exactItem);
      await page.waitForFunction(button=>document.activeElement===button,exactItem,{timeout:3500});
      await exactItem.dispose();
      await page.keyboard.press('Escape');
      await queueMenu.waitFor({state:'detached'});
      await page.waitForFunction(button=>button.isConnected&&document.activeElement===button,exact,{timeout:3500});
      assert.ok(await exact.isVisible());
      await exact.dispose();
      if(i===19)console.log('PASS 20 repeated row and explicit keyboard menu close cycles');
    }
    await rowOwner.dispose();
    await queueButton.click();
    await queueMenu.getByRole('menuitem',{name:'Add to queue',exact:true}).click();
    await page.waitForFunction(sourceId=>JSON.parse(localStorage.getItem('tsugi-music-queue-v1')).queue.some(track=>track.id==='00000001000'&&track.queueSourceId===sourceId),yt);
    const afterLarge=await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-music-queue-v1')).queue);
    assert.deepEqual(afterLarge.slice(0,beforeLarge.length),beforeLarge,'same source and exact selected occurrence appended, existing order preserved');
    assert.equal(afterLarge.length,beforeLarge.length+1);
    assert.equal(await page.evaluate(()=>window.__readerFixture.nativeMessages.filter(message=>message.type==='music-audio-load').length),1,'queue actions never restart playback');
    console.log('PASS: compact Track details, exact playlist/history Undo, 1,000 library rows with stable deferred layout, aligned columns, one shared menu host and actual keyboard/pointer queue actions.');
  } catch(error) { console.error('FOCUS_TRACE '+JSON.stringify(await page.evaluate(()=>({trace:window.__focusTrace,active:document.activeElement?.outerHTML?.slice(0,1000),owners:[...document.querySelectorAll('[data-shared-menu-owner]')].map(e=>({html:e.outerHTML,rect:e.getBoundingClientRect().toJSON(),visibility:getComputedStyle(e.closest('.tsugi-collection-row')||e).contentVisibility})),menus:[...document.querySelectorAll('[role=menu]')].map(e=>e.outerHTML.slice(0,200)),hasFocus:document.hasFocus()}))));throw error; } finally { await page.close(); }
}
