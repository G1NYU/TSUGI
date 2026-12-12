// Dedicated Windows Actions fixture. Use real TSUGI shell IPC and native
// compositor; mock only catalogue/provider data in a disposable portable copy.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { installStremioFixture } from './stremio-addons-browser.mjs';

const origin = 'http://aiostreams.localhost';
const [action, file] = process.argv.slice(2);
if (action === '--prepare') {
  const boot = `(() => {
    const native = window.aiostreamsApp;
    if (!native || native.platform !== 'windows') throw new Error('Expected native Windows bridge');
    window.aiostreamsApp = { ...native };
    (${installStremioFixture.toString()})(false);
    const host = window.aiostreamsApp;
    const motion = window.__nativeMotion = { actions: [], timeline: [] };
    const observerArm = ${JSON.stringify(process.env.TSUGI_OBSERVER_ARM || 'measure')};
    const callbacks = motion.callbacks = [];
    let nextId = 0;
    let activeUntil = 0;
    let phase = null;
    let deferralUntil = 0;
    const NativeResizeObserver = window.ResizeObserver;
    if (NativeResizeObserver) {
      window.ResizeObserver = class TraceResizeObserver extends NativeResizeObserver {
        constructor(callback) {
          if (typeof callback !== 'function') { super(callback); return; }
          const id = ++nextId;
          const creation = new Error().stack?.split('\\n').slice(2,7).join('\\n');
          let queued = null;
          const invoke = (entries, observer, receivedAt, deliveryPhase) => {
            const start = performance.now();
            try { return callback.call(observer, entries, observer); }
            finally {
              const ms = performance.now() - start;
              if (callbacks.length < 4000 && (deliveryPhase || ms >= 10)) {
                callbacks.push({ id, at: Math.round(performance.timeOrigin + start), ms,
                  receivedAt: Math.round(performance.timeOrigin + receivedAt), phase: deliveryPhase,
                  count: entries.length, targets: entries.slice(0,3).map(({target}) => ({
                    tag: target.localName, ui: target.getAttribute('data-ui'),
                    cls: target.getAttribute('class')?.slice(0,160) })), creation });
              }
            }
          };
          super((entries, observer) => {
            const receivedAt = performance.now();
            const deliveryPhase = receivedAt <= activeUntil ? phase : null;
            // Deliberately test-only: do not ship a global observer override.
            const target = entries[0]?.target;
            const carousel = target?.closest('.UI-Carousel__innerContent');
            const movieShelf = carousel?.closest('.tsugi-watch-board[data-watch-home]');
            if (observerArm !== 'after-first-paint' || receivedAt > deferralUntil || !movieShelf) {
              return invoke(entries, observer, receivedAt, deliveryPhase);
            }
            if (queued) {
              queued.entries = entries;
              return;
            }
            queued = { entries };
            requestAnimationFrame(() => setTimeout(() => {
              const current = queued;
              queued = null;
              if (current) invoke(current.entries, observer, receivedAt, deliveryPhase);
            }, 0));
          });
        }
      };
    }
    motion.begin = name => {
      phase = name;
      activeUntil = performance.now()+1000;
      deferralUntil = performance.now()+390;
    };
    const mark = event => {
      const bar = document.querySelector('[data-ui="window-controls"]');
      const rect = bar?.getBoundingClientRect();
      const style = bar ? getComputedStyle(bar) : null;
      motion.timeline.push({ at:Date.now(), event, width:innerWidth, height:innerHeight,
        scale:devicePixelRatio, workWidth:screen.availWidth, workHeight:screen.availHeight,
        visibility:document.visibilityState, captionRight:rect?.right, captionTop:rect?.top,
        captionVisibility:style?.visibility, captionDisplay:style?.display, captionOpacity:style?.opacity,
        playing:document.documentElement.classList.contains('playing'), captionOwner:document.documentElement.dataset.windowButtons,
        trailerCover:!!document.querySelector('[data-page="direct-watch"][data-trailer-cover]') });
    };
    addEventListener('resize',()=>{
      mark('dom-resize');
      requestAnimationFrame(()=>{mark('first-raf');requestAnimationFrame(()=>mark('second-raf'));});
    });
    document.addEventListener('visibilitychange',()=>mark('visibility'));
    const mock = host.send.bind(host);
    host.send = message => {
      if (['window-state','minimize','window-maximize','fullscreen'].includes(message.type)) {
        window.__nativeMotion.actions.push(message.type);
        mark('ipc-' + message.type);
        return native.send(message);
      }
      return mock(message);
    };
    localStorage.setItem('tsugi-onboarding-complete-v1','true');
    localStorage.setItem('tsugi-startup-area-v1','"auto"');
    localStorage.setItem('tsugi-remembered-watch-profile-v1','1');
    localStorage.setItem('tsugi-streaming-destination-v1','"home"');
    localStorage.setItem('tsugi.landscape.local-only','true');
    window.__stremioFixture.boardFixture = true;
    window.__stremioFixture.profiles[0].sources = [{sourceId:102,enabled:true,manifest:{id:'fixture.102',name:'Fixture streaming source',version:'1.0.0',resources:['stream'],catalogs:[],configurable:false,configurationRequired:false,p2p:false,adult:false}}];
  })();`;
  const html = await readFile(file, 'utf8');
  assert.ok(html.includes('<script>'), 'portable app HTML is present');
  await writeFile(file, html.replace('<script>', `<script>${boot}</script>\n<script>`));
  process.exit(0);
}

const { chromium } = await import(pathToFileURL(process.env.TSUGI_MOTION_PLAYWRIGHT).href);
const port = 'http://127.0.0.1:49173';
const until = Date.now() + 30_000;
while (true) {
  try { if ((await fetch(port + '/json/version')).ok) break; } catch { /* start-up */ }
  if (Date.now() > until) throw Error('Windows WebView2 CDP is unavailable');
  await new Promise(resolve => setTimeout(resolve, 200));
}
const browser = await chromium.connectOverCDP(port);
const [context] = browser.contexts();
let page;
const targetUntil = Date.now()+20_000;
while(!page && Date.now()<targetUntil) {
  page = context.pages().find(view => view.url().startsWith(origin + '/'));
  if(!page)await new Promise(r=>setTimeout(r,150));
}
assert.ok(page,'the native TSUGI WebView must navigate to its own app origin');
const dir = process.env.TSUGI_WINDOW_CAPTURE;
const fileAt = name => join(dir, name);
await context.route('**/*', route => {
  const url = new URL(route.request().url());
  if (url.origin === origin) return route.continue();
  if (url.hostname === 'image.tmdb.org' && url.pathname.includes('/spotlight-')) return route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#344451"/><circle cx="1030" cy="195" r="220" fill="#b68278"/><path d="M0 640L720 360 1280 600V720H0Z" fill="#222c40"/></svg>',
  });
  return route.abort();
});
const startupErrors = [];
page.on('pageerror',error=>startupErrors.push(error.message));
const root = page.locator('[data-page="direct-watch"]');
const profile = root.locator('[data-ui="watch-profile-badge"]');
let ready=false;
for(let attempt=0;attempt<2&&!ready;attempt++){
  await page.reload({waitUntil:'domcontentloaded'});
  ready = await profile.waitFor({timeout:attempt===0?8000:25_000}).then(()=>true,()=>false);
}
if(!ready){
  await page.screenshot({path:fileAt('startup-failure.png')}).catch(()=>{});
  console.error('BOOT_FIXTURE',JSON.stringify(await page.evaluate(()=>({
    url:location.href, view:document.querySelector('[data-page]')?.getAttribute('data-page'),
    fixture:!!window.__stremioFixture,native:!!window.aiostreamsApp
  })).catch(()=>({closed:true}))),startupErrors);
  throw Error('The exact portable Watch fixture never became ready; no animation conclusion.');
}
const buttons = page.locator('[data-ui="window-controls"]:visible');
const rail = root.locator('[data-ui="watch-hub-navigation"]');
const area = name => page.getByRole('navigation',{name:'Media sections',exact:true}).filter({visible:true}).getByRole('button',{name,exact:true});
// An inert high-contrast paint witness makes the actual right/bottom viewport
// edges unambiguous in the screen grab. Installed only in this test session.
await page.evaluate(() => {
  for (const [top,bottom,color] of [['8px','auto','#00e8ff'],['auto','8px','#f955d3']]) {
    const dot = document.createElement('span');
    dot.setAttribute('aria-hidden','true');
    Object.assign(dot.style,{position:'fixed',right:'4px',top,bottom,width:'7px',height:'12px',
      background:color,pointerEvents:'none',zIndex:'2147483647'});
    document.body.append(dot);
  }
});
const press = async (label, type) => {
  const control = buttons.getByRole('button',{name:label,exact:true});
  const result = await control.evaluate((button,type) => {
    const box = button.getBoundingClientRect();
    const actions = window.__nativeMotion.actions;
    const before = actions.length;
    const hit = button.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
    if (hit) button.click();
    return { hit, sent: actions.length === before + 1 && actions.at(-1) === type };
  },type);
  assert.deepEqual(result, { hit:true, sent:true }, `${label} hit-tests and dispatches native ${type}`);
};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const useCdpTrace=process.env.TSUGI_PRESENT_CDP_TRACE==='1';
if(useCdpTrace) await browser.startTracing(page,{
  path:fileAt('webview-presentation.json'),screenshots:false,
  categories:['cc','viz','gpu','benchmark','latencyInfo','blink.user_timing']
});
const begin = async label => {
  await page.evaluate(({name, trace})=>{
    window.__nativeMotion.begin(name);
    if(trace) performance.mark('TSUGI-window-'+name);
  },{name:label,trace:useCdpTrace});
  await writeFile(fileAt('phase.txt'), `${Date.now()} ${label}`);
};
const transition = async (label, input) => {
  await begin(label);
  await input();
  await pause(1450);
};
const restore = label => writeFile(fileAt('restore.txt'), label);
async function check(pane, visible, maximized) {
  await visible.waitFor();
  await buttons.getByRole('button', { name: maximized ? 'Restore' : 'Maximise', exact: true }).waitFor();
  const controls = await buttons.locator('button').evaluateAll(elements => elements.map(button => {
    const r = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) && r.right <= innerWidth && r.top >= 0;
  }));
  assert.deepEqual(controls, [true, true, true], `${pane}: caption buttons are visible and usable`);
  const size = await page.evaluate(() => [innerWidth, innerHeight, screen.availWidth, screen.availHeight]);
  if (maximized) assert.ok(Math.abs(size[0] - size[2]) <= 3 && Math.abs(size[1] - size[3]) <= 3, `${pane}: renderer fills maximized Windows work area ${size}`);
  else assert.ok(size[0] < size[2] && size[1] < size[3], `${pane}: renderer returned to normal window geometry ${size}`);
}
await pause(1700);
if (await buttons.getByRole('button', { name:'Restore', exact:true }).isVisible()) {
  await press('Restore','window-maximize');
  await pause(800);
}
const watchPane = pane => root.locator(`.tsugi-watch-hub[data-watch-pane="${pane}"]`);
async function compare(pane,visible) {
  await check(pane, visible, false);
  console.log('BEGIN_SURFACE',pane);
  await page.screenshot({path:fileAt(pane+'-resting.png')});
  await transition(`${pane}-01-maximize`, () => press('Maximise','window-maximize'));
  await check(pane, visible, true);
  await transition(`${pane}-02-minimize-maximized`, () => press('Minimise','minimize'));
  await transition(`${pane}-03-restore-maximized`, () => restore(`${pane}-03-restore-maximized`));
  await check(pane, visible, true);
  await transition(`${pane}-04-restore-windowed`, () => press('Restore','window-maximize'));
  await check(pane, visible, false);
  console.log(`PASS real TSUGI ${pane}: settled caption controls and geometry; review the captured intermediate frames separately.`);
}
await rail.getByRole('button',{name:'Discover',exact:true}).click();
await compare('movies-discover',watchPane('discover'));
await compare('movies-discover-repeat',watchPane('discover'));
await rail.getByRole('button',{name:'Home',exact:true}).click();
for(let lap=0;lap<4;lap++){
  await compare(lap===0?'movies-home':'movies-home-repeat-'+lap,root.locator('.tsugi-home-featured'));
}
if(useCdpTrace)await browser.stopTracing();
const { timeline, callbacks } = await page.evaluate(() => {
  const { timeline, callbacks } = window.__nativeMotion;
  return { timeline, callbacks };
});
await writeFile(fileAt('resize-observers.json'), JSON.stringify(callbacks,null,2));
await writeFile(fileAt('webview-timing.json'), JSON.stringify(timeline,null,2));
for (const point of timeline) console.log('WEBVIEW_FRAME', JSON.stringify(point));
await writeFile(fileAt('done.txt'), 'pass');
await browser.close();
