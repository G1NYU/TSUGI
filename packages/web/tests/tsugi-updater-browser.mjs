import assert from 'node:assert/strict';
import { join } from 'node:path';

function installUpdaterFixture(kai){
  if(window.top!==window)return;
  localStorage.setItem('tsugi-onboarding-complete-v1','true');
  localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('welcome'));
  const host=window.aiostreamsApp,send=host.send.bind(host),subscribe=host.subscribe.bind(host);
  const listeners=new Set();
  function emit(message){queueMicrotask(()=>{for(const receive of listeners)receive(message);});}
  host.subscribe=listener=>{
    listeners.add(listener);
    const stop=subscribe(listener);
    return ()=>{stop();listeners.delete(listener);};
  };
  host.tsugiReleaseInstall=!new URLSearchParams(location.search).has('portable');
  host.tsugiInstalledVersion='0.9.2';
  host.tsugiInstalledCommit='b'.repeat(40);
  const fixture=window.__updaterFixture={checks:0,status:new URLSearchParams(location.search).has('background')?'newer-release':'same-build',downloads:[],installs:[],last:null,fast:new URLSearchParams(location.search).has('fast')||new URLSearchParams(location.search).has('machine'),machine:new URLSearchParams(location.search).has('machine'),installError:'update-shutdown-blocked'};
  const total=120*1048576,portableTotal=143*1048576,tag='v0.9.3',sha256='a'.repeat(64),portableSha256='d'.repeat(64);
  const repository=kai?'TSUGI-KAI':'TSUGI';
  fixture.emitProgress=(phase,bytesDownloaded,request=fixture.last,totalBytes=total)=>emit({
    type:'tsugi-update-progress',request,phase,bytesDownloaded,totalBytes,speed:phase==='downloading'?14*1048576:0,
  });
  fixture.emitResult=(error=null,sha=sha256)=>emit({
    type:'tsugi-update-result',request:fixture.last,error,data:error?null:{stage:'ready-to-restart',mode:fixture.downloads.at(-1)?.mode,tag,sha256:sha},
  });
  host.send=message=>{
    if(message.type==='tsugi-release-check'){
      fixture.checks++;
      if(fixture.status==='offline'||fixture.status==='rate-limit'){
        emit({type:'tsugi-release-result',request:message.request,error:fixture.status==='rate-limit'?'release-rate-limit':'offline',data:null});return;
      }
      const same=fixture.status==='same-build';
      emit({type:'tsugi-release-result',request:message.request,error:null,data:{
        latestTag:same?'v0.9.2':tag,latestCommit:'a'.repeat(40),currentCommit:(same?'a':'b').repeat(40),
        currentVersion:'0.9.2',status:fixture.status,packageBytes:total,sha256,canDownload:!same,
        packageName:kai?'Tsugi-Kai-windows-x64-setup.exe':'Tsugi-windows-x64-setup.exe',
        ...(fixture.fast?{portablePackage:{name:kai?'Tsugi-Kai-windows-x64.zip':'Tsugi-windows-x64.zip',bytes:portableTotal,sha256:portableSha256}}:{}),
        ...(host.tsugiReleaseInstall?{installMode:fixture.fast?'fast':'setup',installReason:fixture.machine?'machine-eligible':fixture.fast?'eligible':'all-users',setupAvailable:true}:{}),
        notes:'### What changed\n\n- **Fixed** background updates.\n- [Release details](https://github.com/G1NYU/'+repository+'/releases/tag/v0.9.3)\n\n<img src="https://example.test/a">\n\n[No outside link](https://example.test/escape)\n[Unsafe scheme](javascript:window.__bad=1)',
      }});return;
    }
    if(message.type==='tsugi-update-download'){
      fixture.downloads.push(message);fixture.last=message.request;return;
    }
    if(message.type==='tsugi-update-install'){
      fixture.installs.push(message);
      emit({type:'tsugi-update-result',request:message.request,error:fixture.installError,data:fixture.installError?null:{stage:'installing'}});return;
    }
    return send(message);
  };
}

export async function verifyTsugiUpdaterBrowser({browser,origin,installDesktopFixture,screenshotDir}){
  const kai=process.env.TSUGI_EDITION==='kai'&&process.env.TSUGI_DISTRIBUTION!=='tsugi';
  const releasePage='https://github.com/G1NYU/'+(kai?'TSUGI-KAI':'TSUGI')+'/releases/tag/v0.9.3';
  const page=await browser.newPage({viewport:{width:2560,height:1440},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(18_000);
  const errors=[];
  page.on('pageerror',error=>errors.push(String(error)));
  try{
    await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installUpdaterFixture.toString()+')('+JSON.stringify(kai)+');'});
    await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
    await page.goto(origin);
    await page.waitForFunction(()=>window.__updaterFixture.checks===1);
    const shortcut=page.locator('[data-page="desktop-landing"]').getByRole('button',{name:'Tsugi updates',exact:true});
    const settings=page.getByRole('dialog',{name:'App settings',exact:true});
    const region=settings.getByRole('region',{name:'Tsugi updates',exact:true});
    const popup=page.locator('[data-ui="tsugi-update-dialog"]');
    const capture=async (label)=>{
      if(!screenshotDir)return;
      if(page.viewportSize().width>900)await page.locator('.tsugi-app-settings-dialog[open] .tsugi-intro-art img').evaluate(async image=>{
        await image.decode();
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      });
      await page.screenshot({path:join(screenshotDir,'tsugi-updater-'+label+'.png'),animations:'disabled'});
    };
    await shortcut.click();
    await region.getByText('You’re up to date.',{exact:true}).waitFor();
    await capture('01-current');
    await page.evaluate(()=>{window.__updaterFixture.status='newer-release';});
    await region.getByRole('button',{name:'Check for updates',exact:true}).click();
    await region.getByText('Update available',{exact:true}).waitFor();
    assert.equal(await popup.count(),0,'checking never opens the download popup or downloads');
    assert.equal(await page.evaluate(()=>window.__updaterFixture.downloads.length),0);
    await capture('02-available');
    const notes=region.getByText('Release notes',{exact:true});
    await notes.click();
    const renderedNotes=region.locator('.tsugi-release-notes');
    await renderedNotes.getByRole('heading',{name:'What changed',exact:true}).waitFor();
    assert.equal(await renderedNotes.locator('img').count(),0);
    assert.deepEqual(await renderedNotes.getByRole('link').evaluateAll(nodes=>nodes.map(link=>link.href)),[releasePage]);
    assert.match(await renderedNotes.innerText(),/No outside link/);
    assert.match(await renderedNotes.innerText(),/Unsafe scheme/);
    await notes.click();
    await region.getByText('Windows installer · longer installation after closing',{exact:true}).waitFor();
    const start=region.getByRole('button',{name:'Download and install (Windows installer)',exact:true});
    const color=node=>getComputedStyle(node).backgroundColor;
    assert.notEqual(await start.evaluate(color),await region.getByRole('button',{name:'Check for updates',exact:true}).evaluate(color),'the primary download action remains visually distinct');
    await start.focus();
    await page.keyboard.press('Enter');
    await popup.getByRole('heading',{name:'Downloading update',exact:true}).waitFor();
    const closeProgress=popup.getByRole('button',{name:'Close update progress'});
    await closeProgress.focus();
    assert.equal(await popup.getByRole('button').count(),1,'progress presents one close affordance');
    const closeRing=await closeProgress.evaluate(node=>{
      const style=getComputedStyle(node);
      const accent=document.createElement('span');accent.style.color='var(--tsugi-accent)';node.append(accent);
      const state={active:node===document.activeElement,visible:node.matches(':focus-visible'),outline:style.outlineColor,offset:style.outlineOffset,accent:getComputedStyle(accent).color};
      accent.remove();return state;
    });
    assert.deepEqual(closeRing,{active:true,visible:true,outline:closeRing.accent,offset:'-3px',accent:closeRing.accent},'the keyboard close ring uses the inset theme accent');
    await page.evaluate(()=>window.__updaterFixture.emitProgress('downloading',88*1048576,'stale-request'));
    assert.equal(await popup.getByRole('progressbar').getAttribute('aria-valuenow'),'0');
    const stageCheck=async(expected,percent)=>{
      const result=await popup.locator('.tsugi-staged-progress').evaluate(node=>{
        const track=node.querySelector('.tsugi-stage-track').getBoundingClientRect();
        const capsule=node.querySelector('.tsugi-progress-pill'),head=capsule.getBoundingClientRect();
        const fillWidth=node.querySelector('.tsugi-stage-fill').getBoundingClientRect().width;
        const direction=getComputedStyle(node).direction;
        const start=direction==='rtl'?track.right-head.right:head.left-track.left;
        const leading=fillWidth/track.width<.14;
        const expectedStart=leading?Math.min(fillWidth,track.width-head.width):Math.max(0,fillWidth-head.width);
        return {stage:node.querySelector('[data-stage-state=active]')?.getAttribute('data-stage'),
          text:node.querySelector('.tsugi-progress-percent')?.textContent??null,
          fit:head.left>=track.left-1&&head.right<=track.right+1&&node.scrollWidth<=node.clientWidth,
          fill:fillWidth/track.width,alignment:capsule.dataset.align,leading,anchorError:Math.abs(start-expectedStart),
          trackHeight:track.height,capsuleHeight:head.height,gap:track.top-head.bottom,
          segmentGap:parseFloat(getComputedStyle(node.querySelector('.tsugi-stage-segments')).gap)};
      });
      assert.equal(result.stage,expected);
      assert.equal(result.text,percent);
      assert.equal(result.fit,true,'stage capsule fits the measured track');
      assert.equal(result.alignment,result.leading?'leading':'trailing','reference flips the capsule at 14%');
      assert.ok(result.anchorError<=1,'capsule follows measured fill with edge clamp: '+JSON.stringify(result));
      assert.deepEqual([result.trackHeight,result.capsuleHeight,result.gap,result.segmentGap],[10,28,6,2],'reference progress geometry');
      assert.deepEqual(await popup.locator('.tsugi-stage-labels li').allTextContents(),['Download','Verify','Install']);
      return result.fill;
    };
    await page.evaluate(()=>window.__updaterFixture.emitProgress('downloading',18*1048576));
    await popup.getByText('18 of 120 MiB',{exact:true}).waitFor();
    assert.ok(Math.abs(await stageCheck('download','15%')-18/120/3)<.01,'near-start head follows the active measured segment');
    await page.evaluate(()=>window.__updaterFixture.emitProgress('downloading',52*1048576));
    await popup.getByText('52 of 120 MiB',{exact:true}).waitFor();
    assert.equal(await popup.getByRole('progressbar').getAttribute('aria-valuenow'),String(52*1048576));
    assert.ok(Math.abs(await stageCheck('download','43%')-52/120/3)<.01,'download fraction is scoped to the download stage');
    await capture('03-downloading');
    await page.setViewportSize({width:390,height:844});
    await stageCheck('download','43%');
    await capture('03-downloading-compact');
    const staged=popup.locator('.tsugi-staged-progress');
    const previousDirection=await staged.getAttribute('dir');
    try {
      await staged.evaluate(node=>node.setAttribute('dir','rtl'));
      await stageCheck('download','43%');
    } finally {
      await staged.evaluate((node,dir)=>dir===null?node.removeAttribute('dir'):node.setAttribute('dir',dir),previousDirection);
    }
    await page.setViewportSize({width:2560,height:1440});
    await page.keyboard.press('Escape');
    await popup.waitFor({state:'detached'});
    const resume=region.getByRole('button',{name:'View update progress',exact:true});
    await page.waitForFunction(()=>document.activeElement?.textContent==='View update progress');
    await page.evaluate(async ()=>{
      window.__updaterFixture.emitProgress('verifying-hash',120*1048576);
      await new Promise(requestAnimationFrame);
    });
    assert.equal(await popup.count(),0,'a background phase never reopens a dismissed popup');
    assert.equal(await settings.isVisible(),true,'Escape preserves the underlying Settings dialog');
    await resume.click();
    await popup.getByRole('heading',{name:'Verifying download',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.downloads.length),1,'closing and reopening the popup never starts over');
    assert.equal(await page.evaluate(()=>window.__updaterFixture.installs.length),0,'never installs before verification');
    assert.equal(await popup.getByRole('progressbar').getAttribute('aria-valuenow'),null,'verification has no invented percent');
    assert.ok(Math.abs(await stageCheck('verify',null)-1/3)<.01,'only download is complete');
    await capture('04-verifying');
    await page.setViewportSize({width:390,height:844});
    await stageCheck('verify',null);
    await capture('04-verifying-compact');
    await page.setViewportSize({width:2560,height:1440});
    await page.evaluate(()=>window.__updaterFixture.emitResult());
    await popup.getByText('v0.9.3 · SHA-256 verified',{exact:true}).waitFor();
    await popup.getByRole('alert').filter({hasText:/couldn’t close safely/}).waitFor();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.installs.length),1,'verified download starts installation without another click');
    await capture('05-ready');
    await page.keyboard.press('Escape');
    await popup.waitFor({state:'detached'});
    await page.setViewportSize({width:440,height:800});
    await region.getByRole('button',{name:'View downloaded update',exact:true}).click();
    assert.ok(await popup.evaluate(node=>{
      const rect=node.getBoundingClientRect();
      return rect.left>=12&&rect.right<=window.innerWidth-12&&node.scrollWidth<=node.clientWidth;
    }),'the compact dialog fits its viewport');
    assert.ok(await popup.getByRole('button',{name:'Close update progress'}).evaluate(node=>node.getBoundingClientRect().width>=44),'compact close keeps a 44px target');
    await capture('07-ready-compact');
    await page.setViewportSize({width:1440,height:900});
    assert.equal(await popup.getByRole('button',{name:'Retry installation',exact:true}).isEnabled(),true,'a blocked shutdown can be safely retried');
    await page.evaluate(()=>{window.__updaterFixture.installError='update-integrity';});
    await popup.getByRole('button',{name:'Retry installation',exact:true}).click();
    await popup.getByRole('alert').filter({hasText:/didn’t pass verification/}).waitFor();
    assert.equal(await popup.getByText(/SHA-256 verified/).count(),0);
    assert.equal(await popup.getByRole('button',{name:'Retry installation',exact:true}).count(),0);
    await capture('06-error');
    await popup.getByRole('button',{name:'Retry download and install',exact:true}).click();
    await popup.getByRole('heading',{name:'Downloading update',exact:true}).waitFor();
    await page.evaluate(()=>window.__updaterFixture.emitResult(null,'c'.repeat(64)));
    await popup.getByRole('alert').filter({hasText:/didn’t pass verification/}).waitFor();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.installs.length),2,'a checksum mismatch never starts setup');
    await popup.getByRole('button',{name:'Retry download and install',exact:true}).click();
    await page.evaluate(()=>{window.__updaterFixture.installError=null;window.__updaterFixture.emitResult();});
    await popup.getByRole('heading',{name:'Installing update',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.installs.length),3,'successful retry runs verified setup without another click');
    assert.ok(await page.evaluate(()=>[...window.__updaterFixture.downloads,...window.__updaterFixture.installs].every(message=>Object.keys(message).sort().join(',')===(message.type==='tsugi-update-download'?'mode,request,type':'request,type'))),'renderer sends no path, URL, checksum, or setup arguments');
    await popup.getByRole('button',{name:'Close update progress'}).click();
    await region.getByRole('checkbox',{name:/Check for updates at startup/}).uncheck();
    await page.reload();
    await shortcut.click();
    await region.getByText('Check for a newer version',{exact:true}).waitFor();
    await region.getByText('Installed v0.9.2',{exact:true}).waitFor();
    await region.getByText('Build details',{exact:true}).click();
    await region.getByText('b'.repeat(40),{exact:true}).waitFor();
    assert.equal(await region.getByRole('checkbox',{name:/Check for updates at startup/}).isChecked(),false);
    assert.equal(await page.evaluate(()=>localStorage.getItem('tsugi-update-auto-check-v1')),'off');
    await page.evaluate(()=>{window.__updaterFixture.status='offline';});
    await region.getByRole('button',{name:'Check for updates',exact:true}).click();
    await region.getByRole('alert').filter({hasText:'Couldn’t check for updates'}).waitFor();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.checks),1,'manual check works with startup checks off');
    await page.evaluate(()=>{window.__updaterFixture.status='rate-limit';});
    await region.getByRole('button',{name:'Check for updates',exact:true}).click();
    await region.getByRole('alert').filter({hasText:'GitHub is limiting update checks. Try again later.'}).waitFor();
    await page.goto(origin+'/?portable');
    await shortcut.click();
    await page.evaluate(()=>{window.__updaterFixture.status='newer-release';});
    await region.getByRole('button',{name:'Check for updates',exact:true}).click();
    await region.getByText('Update available',{exact:true}).waitFor();
    assert.equal(await region.getByRole('button',{name:'Download and install',exact:true}).count(),0,'portable mode never offers installation');
    assert.equal(await region.getByRole('link',{name:'View release on GitHub',exact:true}).getAttribute('href'),releasePage);
    await page.evaluate(()=>localStorage.setItem('aiokai-desktop-player-theme-v1','"dune"'));
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.setViewportSize({width:390,height:844});
    await page.goto(origin);
    await page.waitForFunction(()=>document.documentElement.dataset.tsugiTheme==='dune'&&document.documentElement.dataset.tsugiTone==='dark');
    await shortcut.click();
    await page.evaluate(()=>{window.__updaterFixture.status='newer-release';});
    await region.getByRole('button',{name:'Check for updates',exact:true}).click();
    await region.getByRole('button',{name:'Download and install (Windows installer)',exact:true}).click();
    await popup.getByRole('heading',{name:'Downloading update',exact:true}).waitFor();
    await page.evaluate(()=>window.__updaterFixture.emitProgress('downloading',88*1048576));
    await popup.getByText('88 of 120 MiB',{exact:true}).waitFor();
    await popup.locator('.tsugi-staged-progress').evaluate(node=>Promise.all(node.getAnimations({subtree:true}).filter(anim=>anim.effect?.target?.matches('.tsugi-stage-fill,.tsugi-progress-pill')).map(anim=>anim.finished.catch(()=>{}))));
    assert.ok(Math.abs(await stageCheck('download','73%')-88/120/3)<.01,'animated progress reaches correct final value');
    await capture('08-dead-black-compact');
    await page.emulateMedia({forcedColors:'active',reducedMotion:'reduce'});
    await stageCheck('download','73%');
    await capture('09-forced-colors');
    // Pre-download is a separate, persistent opt-in. Verification can never
    // restart the app unless the user initiates installation.
    await page.emulateMedia({forcedColors:'none',reducedMotion:'reduce'});
    await page.setViewportSize({width:1440,height:900});
    await page.evaluate(()=>{
      localStorage.setItem('tsugi-update-auto-check-v1','on');
      localStorage.removeItem('tsugi-update-auto-download-v1');
    });
    await page.goto(origin+'/?background');
    await page.waitForFunction(()=>window.__updaterFixture.checks===1);
    await shortcut.click();
    await region.getByText('Update available',{exact:true}).waitFor();
    await region.getByRole('checkbox',{name:/Download updates in the background/}).check();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.downloads.length),0,'legacy Setup is never downloaded automatically');
    await region.getByRole('checkbox',{name:/Download updates in the background/}).uncheck();
    await page.goto(origin+'/?fast&background');
    await page.waitForFunction(()=>window.__updaterFixture.checks===1);
    await shortcut.click();
    await region.getByText('Update available',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.downloads.length),0,'fresh installs never download without opt-in');
    const background=region.getByRole('checkbox',{name:/Download updates in the background/});
    assert.equal(await background.isChecked(),false);
    await background.check();
    await page.waitForFunction(()=>window.__updaterFixture.downloads.length===1);
    assert.equal(await popup.count(),0,'opt-in starts preparation quietly');
    await page.evaluate(()=>window.__updaterFixture.emitResult(null,'d'.repeat(64)));
    const install=region.getByRole('button',{name:'Install update',exact:true});
    await install.waitFor();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.installs.length),0,'verified background package remains idle');
    await page.evaluate(()=>{window.__updaterFixture.installError=null;});
    await install.click();
    await popup.getByRole('heading',{name:'Installing update',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.installs.length),1,'one click starts the already verified package');
    await page.reload();
    await page.waitForFunction(()=>window.__updaterFixture.checks===1&&window.__updaterFixture.downloads.length===1);
    await shortcut.click();
    assert.equal(await background.isChecked(),true,'preference persists across restart');
    await background.uncheck();
    await page.evaluate(()=>window.__updaterFixture.emitResult(null,'d'.repeat(64)));
    await install.waitFor();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.installs.length),0,'turning off a running transfer never installs it');
    await page.reload();
    await page.waitForFunction(()=>window.__updaterFixture.checks===1);
    await shortcut.click();
    await region.getByText('Update available',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.downloads.length),0,'turning off prevents future background transfers');
    // Fast preparation is real pre-close work. The native offer authorises a
    // different exact ZIP digest/size without changing the existing Setup route.
    const zipBytes=143*1048576,setupBytes=120*1048576;
    const openFast=async(fast=true)=>{
      await page.goto(origin+(fast?'/?fast':'/'));
      await page.waitForFunction(()=>window.__updaterFixture.checks===1);
      await shortcut.click();
      await page.evaluate(()=>{window.__updaterFixture.status='newer-release';});
      await region.getByRole('button',{name:'Check for updates',exact:true}).click();
      await region.getByText('Update available',{exact:true}).waitFor();
      await region.getByRole('button',{name:fast?'Download and install':'Download and install (Windows installer)',exact:true}).click();
      await popup.getByRole('heading',{name:'Downloading update',exact:true}).waitFor();
      assert.equal(await popup.getByRole('progressbar').getAttribute('aria-valuenow'),'0','explicit native offer selects a measured total');
    };
    const prepareFast=async()=>{
      await page.evaluate(bytes=>{
        const f=window.__updaterFixture;
        f.emitProgress('downloading',bytes,f.last,bytes);
        f.emitProgress('verifying-hash',bytes,f.last,bytes);
        f.emitProgress('verifying-stage',bytes,f.last,bytes);
      },zipBytes);
      await popup.getByRole('heading',{name:'Preparing update',exact:true}).waitFor();
      assert.equal(await popup.getByRole('progressbar').getAttribute('aria-valuenow'),null,'staging does not invent a percent');
      assert.equal(await popup.locator('.tsugi-update-transfer').count(),0,'staging never displays transfer bytes or speed');
      assert.ok(Math.abs(await stageCheck('verify',null)-1/3)<.01,'stage remains within verification until native ready');
      assert.equal(await page.evaluate(()=>window.__updaterFixture.installs.length),0,'never restarts during stage');
    };
    const emitFastResult=async(error=null)=>page.evaluate(error=>window.__updaterFixture.emitResult(error,'d'.repeat(64)),error);
    await openFast();
    await page.evaluate(bytes=>window.__updaterFixture.emitProgress('downloading',64*1048576,window.__updaterFixture.last,bytes+1),zipBytes);
    assert.equal(await popup.getByRole('progressbar').getAttribute('aria-valuenow'),'0','unoffered total is rejected');
    await page.evaluate(bytes=>window.__updaterFixture.emitProgress('downloading',64*1048576,window.__updaterFixture.last,bytes),zipBytes);
    await popup.getByText('64 of 143 MiB',{exact:true}).waitFor();
    assert.equal(await popup.getByRole('progressbar').getAttribute('aria-valuemax'),String(zipBytes));
    await prepareFast();
    await capture('10-preparing-fast');
    await page.setViewportSize({width:390,height:844});
    await stageCheck('verify',null);
    assert.ok(await popup.evaluate(node=>node.scrollWidth<=node.clientWidth),'compact preparation dialog fits');
    await capture('10-preparing-fast-compact');
    await page.keyboard.press('Escape');
    await popup.waitFor({state:'detached'});
    assert.equal(await region.getByRole('button',{name:'Check for updates',exact:true}).isEnabled(),false,'cannot replace release during stage');
    await region.getByRole('button',{name:'View update progress',exact:true}).click();
    await popup.getByRole('heading',{name:'Preparing update',exact:true}).waitFor();
    await page.setViewportSize({width:1440,height:900});
    await page.evaluate(()=>window.__updaterFixture.emitResult()); // Setup digest cannot substitute after ZIP stage.
    await popup.getByRole('alert').filter({hasText:/didn’t pass verification/}).waitFor();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.installs.length),0);
    await popup.getByRole('button',{name:'Retry download and install',exact:true}).click();
    await prepareFast();
    await emitFastResult('update-integrity');
    await popup.getByRole('alert').filter({hasText:/didn’t pass verification/}).waitFor();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.installs.length),0,'failed stage never starts Setup or restart');
    await popup.getByRole('button',{name:'Retry download and install',exact:true}).click();
    await prepareFast();
    await emitFastResult();
    await popup.getByRole('button',{name:'Retry installation',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.installs.length),1,'explicit download-and-install consent applies exact staged proof');
    await page.evaluate(()=>{window.__updaterFixture.installError=null;});
    await popup.getByRole('button',{name:'Retry installation',exact:true}).click();
    await popup.getByRole('heading',{name:'Installing update',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.installs.length),2,'blocked closure can be retried with exact staged proof');

    await openFast();
    await prepareFast();
    await page.evaluate(bytes=>window.__updaterFixture.emitProgress('downloading',14*1048576,window.__updaterFixture.last,bytes),setupBytes);
    await popup.getByRole('heading',{name:'Preparing update',exact:true}).waitFor();
    await page.evaluate(()=>window.__updaterFixture.emitResult());
    await popup.getByRole('alert').filter({hasText:/didn’t pass verification/}).waitFor();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.installs.length),0,'Setup proof cannot substitute under fast consent');
    await popup.getByRole('button',{name:'Retry download and install',exact:true}).click();
    await prepareFast();
    await emitFastResult('update-fast-unavailable');
    await popup.getByRole('alert').filter({hasText:/Fast preparation couldn’t finish/}).waitFor();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.downloads.length),2,'fast failure never starts Setup automatically');
    assert.equal(await page.evaluate(()=>window.__updaterFixture.installs.length),0,'old app remains open');
    await capture('11-fast-unavailable');
    await popup.getByRole('button',{name:'Download and install (Windows installer)',exact:true}).click();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.downloads.at(-1).mode),'setup','only explicit installer consent selects Setup');
    await popup.getByText(/Downloading the Windows installer/).waitFor();
    await page.keyboard.press('Escape');
    await popup.waitFor({state:'detached'});
    await region.getByText('Windows installer · longer installation after closing',{exact:true}).waitFor();
    assert.equal(await region.getByText('Fast update · prepares before restart',{exact:true}).count(),0,'dismissed progress still displays the selected Windows installer, not the original offer');
    await region.getByRole('button',{name:'View update progress',exact:true}).click();
    await page.evaluate(()=>window.__updaterFixture.emitProgress('verifying-hash',120*1048576));
    await popup.getByText(/Checking the Windows installer/).waitFor();
    await page.evaluate(()=>{window.__updaterFixture.installError=null;window.__updaterFixture.emitResult();});
    await popup.getByRole('heading',{name:'Installing update',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.installs.length),1,'separately consented exact Setup can install');

    await openFast(false); // Staged-active native installation may require manual Setup if the new ZIP is absent.
    await page.evaluate(()=>window.__updaterFixture.emitResult('update-manual-setup-required'));
    await popup.getByRole('alert').filter({hasText:/needs the official Windows installer/}).waitFor();
    assert.equal(await popup.getByRole('link',{name:'View release on GitHub',exact:true}).getAttribute('href'),releasePage);
    assert.equal(await popup.getByRole('button',{name:/Retry download/}).count(),0,'manual Setup requirement offers a release link, not an unsafe retry');
    assert.equal(await page.evaluate(()=>window.__updaterFixture.installs.length),0);

    await page.goto(origin+'/?fast&background');
    await page.waitForFunction(()=>window.__updaterFixture.checks===1);
    await shortcut.click();
    await region.getByText('Update available',{exact:true}).waitFor();
    await region.getByRole('checkbox',{name:/Download updates in the background/}).check();
    await page.waitForFunction(()=>window.__updaterFixture.downloads.length===1);
    assert.equal(await popup.count(),0,'fast background preparation never opens the popup');
    await region.getByRole('button',{name:'View update progress',exact:true}).click();
    await prepareFast();
    await emitFastResult('update-storage');
    await popup.getByRole('alert').filter({hasText:/couldn’t be saved/}).waitFor();
    assert.equal(await popup.getByRole('button',{name:'Retry download and install',exact:true}).count(),0,'background failure retains download-only retry');
    await popup.getByRole('button',{name:'Retry download',exact:true}).click();
    await prepareFast();
    await emitFastResult();
    await popup.getByRole('button',{name:'Install update',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.installs.length),0,'exact background ready remains open until explicit consent');
    await page.evaluate(()=>{window.__updaterFixture.installError=null;});
    await popup.getByRole('button',{name:'Install update',exact:true}).click();
    await popup.getByRole('heading',{name:'Installing update',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.installs.length),1,'explicit restart installs prepared background version');
    assert.ok(await page.evaluate(()=>[...window.__updaterFixture.downloads,...window.__updaterFixture.installs].every(message=>Object.keys(message).sort().join(',')===(message.type==='tsugi-update-download'?'mode,request,type':'request,type'))),'fast renderer never selects paths or passes hashes to the native installer');
    // Machine eligibility must never prompt for administrator access in
    // the background, even with an existing persisted pre-download opt-in.
    await page.goto(origin+'/?machine&background');
    await page.waitForFunction(()=>window.__updaterFixture.checks===1);
    await shortcut.click();
    await region.getByText('Fast update · approve Windows administrator access before restart',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.downloads.length),0,'machine preparation never starts background UAC');
    await region.getByRole('button',{name:'Download and install',exact:true}).click();
    await popup.getByRole('heading',{name:'Downloading update',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.downloads.at(-1).mode),'fast','machine explicit consent selects fast');
    await page.evaluate(bytes=>window.__updaterFixture.emitProgress('authorizing',0,window.__updaterFixture.last,bytes),zipBytes);
    await popup.getByRole('heading',{name:'Waiting for Windows approval',exact:true}).waitFor();
    assert.equal(await popup.getByRole('progressbar').getAttribute('aria-valuenow'),null,'UAC request has no invented transfer percent');
    assert.equal(await popup.locator('.tsugi-update-transfer').count(),0,'UAC request has no transfer bytes');
    assert.equal(await page.evaluate(()=>window.__updaterFixture.installs.length),0,'authorization is before any app closure');
    await capture('12-machine-authorization');
    await page.evaluate(()=>window.__updaterFixture.emitResult('update-authorization-cancelled'));
    await popup.getByRole('alert').filter({hasText:/Windows administrator approval was canceled/}).waitFor();
    assert.equal(await popup.getByRole('button',{name:'Download and install (Windows installer)',exact:true}).count(),0,'canceling UAC does not offer a silent installer fallback');
    assert.equal(await page.evaluate(()=>window.__updaterFixture.installs.length),0,'machine authorization cancellation leaves running app open');
    await popup.getByRole('button',{name:'Retry download and install',exact:true}).click();
    await page.evaluate(bytes=>window.__updaterFixture.emitProgress('authorizing',0,window.__updaterFixture.last,bytes),zipBytes);
    await popup.getByRole('heading',{name:'Waiting for Windows approval',exact:true}).waitFor();
    await page.evaluate(()=>window.__updaterFixture.emitResult('update-authorization-unavailable'));
    await popup.getByRole('alert').filter({hasText:/Windows administrator approval couldn’t start/}).waitFor();
    await popup.getByRole('button',{name:'Retry download and install',exact:true}).click();
    await page.evaluate(bytes=>window.__updaterFixture.emitProgress('authorizing',0,window.__updaterFixture.last,bytes),zipBytes);
    await popup.getByRole('heading',{name:'Waiting for Windows approval',exact:true}).waitFor();
    await prepareFast();
    await page.evaluate(()=>{window.__updaterFixture.installError=null;window.__updaterFixture.emitResult(null,'d'.repeat(64));});
    await popup.getByRole('heading',{name:'Installing update',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__updaterFixture.installs.length),1,'authorized and exactly prepared machine update follows existing one-click consent');
    assert.deepEqual(errors,[]);
    console.log('PASS: quiet checks, exact origin release link, safe Markdown, explicit popup, dismiss/reopen, real progress binding, legacy Setup, staged ZIP, explicit separately consented fallback, errors and retries, consent and install IPC.');
  }finally{await page.close();}
}
