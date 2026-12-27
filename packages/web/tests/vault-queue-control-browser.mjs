import assert from 'node:assert/strict';

function installVaultQueueFixture() {
  if (window.top !== window) return;
  localStorage.setItem('tsugi-onboarding-complete-v1','true');
  localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('vault'));
  localStorage.setItem('tsugi.vault.intro','seen');
  const native=window.__readerFixture;
  native.installed=true;
  const row=(id,state,bytes=0)=>({id:'vault-'+id,state,bytes,total:4096,error:state==='failed'?'Fixture interrupted':null,vault_title:id+'.epub',vault_direct:true});
  native.vaultJobs=[row('active','downloading',1024),row('first','queued'),row('priority','queued'),row('resume','failed',2048),row('missing','failed'),row('bulk-fresh','failed'),{...row('managed','failed'),vault_direct:false,vault_title:'managed.m4a'},row('present','done',4096),row('moved','done',4096)];
  const fixture=window.__vaultQueueFixture={requests:[],stale:false,undo:null};
  const host=window.aiostreamsApp, send=host.send.bind(host), subscribe=host.subscribe.bind(host);
  const listeners=new Set();
  host.subscribe=listener=>{
    listeners.add(listener);
    const stop=subscribe(listener);
    return ()=>{listeners.delete(listener);stop();};
  };
  const emit=message=>queueMicrotask(()=>{for(const listener of listeners)listener(message);});
  const update=()=>emit({type:'download-state',folder:'Fixture downloads',jobs:native.vaultJobs.map(job=>({...job}))});
  fixture.changeState=(id,state)=>{const job=native.vaultJobs.find(job=>job.id===id);job.state=state;update();};
  host.send=message=>{
    if(message.type==='vault-history-remove'){
      fixture.requests.push(message);
      const before=native.vaultJobs.map(row=>({...row}));
      fixture.undo={token:message.request,before,ids:message.ids};
      native.vaultJobs=native.vaultJobs.filter(row=>!message.ids.includes(row.id));
      update();emit({type:'vault-history-result',request:message.request,outcome:'removed',count:message.ids.length,undo:message.request});return;
    }
    if(message.type==='vault-history-undo'){
      fixture.requests.push(message);
      const undo=fixture.undo;
      if(!undo||undo.token!==message.undo){emit({type:'vault-history-result',request:message.request,outcome:'changed',count:0,undo:null});return;}
      const current=new Map(native.vaultJobs.map(row=>[row.id,row]));
      native.vaultJobs=undo.before.flatMap(row=>current.get(row.id)||undo.ids.includes(row.id)?[current.get(row.id)||row]:[]);
      fixture.undo=null;
      update();emit({type:'vault-history-result',request:message.request,outcome:'restored',count:undo.ids.length,undo:null});return;
    }
    if(message.type==='vault-retry'){
      fixture.requests.push(message);
      const job=native.vaultJobs.find(job=>job.id===message.id);
      const answer={type:'vault-retry-result',request:message.request,destination:'D:/Original downloads',review:null,bytes:0};
      if(message.id==='vault-missing'){emit({...answer,outcome:'missing-destination'});return;}
      if(!message.review){emit({...answer,outcome:job.vault_direct===false?'managed':job.bytes?'resume':'fresh',review:'native-review-token',bytes:job.bytes});return;}
      if(fixture.stale){emit({...answer,outcome:'changed'});return;}
      job.state='queued';job.error=null;
      update();
      emit({...answer,outcome:'queued'});
      return;
    }
    if(message.type==='vault-prioritize'){
      fixture.requests.push(message);
      const jobs=native.vaultJobs;
      [jobs[1],jobs[2]]=[jobs[2],jobs[1]];
      update();
      emit({type:'vault-prioritize-result',request:message.request,outcome:'prioritized'});
      return;
    }
    if(message.type==='vault-reveal'){
      fixture.requests.push(message);
      emit({type:'vault-reveal-result',request:message.request,revealed:message.id==='vault-present'});
      return;
    }
    if(message.type==='download-open'||message.type==='download-control'||message.type==='download-remove')fixture.requests.push(message);
    return send(message);
  };
}

export async function verifyVaultQueueControlBrowser({browser,origin,installDesktopFixture}) {
  const page=await browser.newPage({viewport:{width:1440,height:950},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(20_000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  try {
    await page.addInitScript(installDesktopFixture);
    await page.addInitScript(installVaultQueueFixture);
    await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    const row=id=>page.locator('[data-vault-job-id="vault-'+id+'"]');
    const review=page.getByRole('dialog',{name:'Review download retry',exact:true});
    const requests=()=>page.evaluate(()=>window.__vaultQueueFixture.requests);
    await row('priority').getByRole('button',{name:'Move to front of queue',exact:true}).click();
    await page.getByText('Moved to the front of the local Vault queue.',{exact:true}).waitFor();
    assert.deepEqual(await page.locator('[data-vault-job-id][data-state="queued"]').evaluateAll(items=>items.map(item=>item.dataset.vaultJobId)),['vault-priority','vault-first']);
    assert.equal(await row('active').getAttribute('data-state'),'downloading');
    assert.equal(await row('active').locator('.kura-task-meta').evaluate(node=>getComputedStyle(node).fontVariantNumeric),'tabular-nums','frequently updating byte counts do not shift by digit width');
    assert.equal(await row('active').getByRole('button',{name:'Move to front of queue'}).count(),0);
    assert.equal(await row('resume').getAttribute('data-state'),'failed');
    const start=async id=>{await row(id).getByRole('button',{name:'Review retry',exact:true}).click();await review.waitFor();};
    await start('missing');
    await review.getByRole('alert').getByText(/original download folder is unavailable/i).waitFor();
    assert.equal(await review.getByRole('button',{name:/queue retry|queue resume/i}).count(),0);
    await page.keyboard.press('Escape');
    await review.waitFor({state:'hidden'});
    await start('resume');
    await review.getByText(/verified checkpoint/i).waitFor();
    await review.getByText('D:/Original downloads').waitFor();
    await review.getByRole('button',{name:'Close',exact:true}).click();
    assert.equal((await requests()).filter(message=>message.review).length,0);
    await page.evaluate(()=>{window.__vaultQueueFixture.stale=true;});
    await start('resume');
    await review.getByRole('button',{name:'Queue resume',exact:true}).click();
    await review.getByRole('alert').getByText(/files changed/i).waitFor();
    assert.equal(await row('resume').getAttribute('data-state'),'failed');
    await review.getByRole('button',{name:'Close',exact:true}).click();
    await page.evaluate(()=>{window.__vaultQueueFixture.stale=false;});
    await page.setViewportSize({width:390,height:900});
    await start('resume');
    await review.getByRole('button',{name:'Queue resume',exact:true}).click();
    await review.waitFor({state:'hidden'});
    await page.getByText('Download retry added to the local queue.',{exact:true}).waitFor();
    assert.equal(await row('resume').getAttribute('data-state'),'queued');
    assert.equal(await row('active').getAttribute('data-state'),'downloading');
    assert.equal((await requests()).filter(message=>message.type==='download-control').length,0);
    assert.equal((await requests()).filter(message=>message.review==='native-review-token').length,2);
    await page.setViewportSize({width:1440,height:950});
    await row('missing').getByRole('checkbox').check();
    await page.evaluate(()=>window.__vaultQueueFixture.changeState('vault-missing','queued'));
    await row('missing').getByRole('checkbox').waitFor({state:'detached'});
    await page.evaluate(()=>window.__vaultQueueFixture.changeState('vault-missing','failed'));
    await row('missing').getByRole('checkbox').waitFor();
    assert.equal(await row('missing').getByRole('checkbox').isChecked(),false,'a transfer that leaves Failed does not revive stale selection');
    await row('missing').getByRole('checkbox').check();
    await row('bulk-fresh').getByRole('checkbox').check();
    await row('managed').getByRole('checkbox').check();
    await page.getByText('3 selected',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Review selected retries',exact:true}).click();
    const batch=page.getByRole('dialog',{name:'Review selected retries'});
    await batch.getByText(/original download folder is unavailable/i).waitFor();
    await batch.getByText('Restart managed transfer',{exact:true}).waitFor();
    await batch.getByRole('button',{name:'Queue 2 reviewed retries',exact:true}).click();
    await batch.getByRole('button',{name:'Done',exact:true}).click();
    assert.equal(await row('bulk-fresh').getAttribute('data-state'),'queued');
    assert.equal(await row('managed').getAttribute('data-state'),'queued');
    assert.equal(await row('missing').getAttribute('data-state'),'failed');
    assert.deepEqual((await requests()).filter(message=>message.review).map(message=>message.id),['vault-resume','vault-resume','vault-bulk-fresh','vault-managed']);
    await row('present').getByRole('button',{name:'Show in folder',exact:true}).click();
    await row('moved').getByRole('button',{name:'Details for moved.epub',exact:true}).click();
    const inspector=page.getByRole('dialog',{name:'Download details'});
    await inspector.getByRole('button',{name:'Show in folder',exact:true}).click();
    await inspector.getByRole('alert').getByText(/original file could not be located/i).waitFor();
    assert.deepEqual((await requests()).filter(message=>message.type==='vault-reveal').map(message=>message.id),['vault-present','vault-moved']);
    assert.equal((await requests()).filter(message=>message.type==='download-open').length,0);
    await inspector.getByRole('button',{name:'Import into Books',exact:true}).waitFor();
    await inspector.getByRole('button',{name:'Close',exact:true}).click();
    await row('present').getByRole('button',{name:'Remove from list',exact:true}).click();
    const clear=page.getByRole('dialog',{name:'Clear completed downloads?'});
    await clear.getByText('Your downloaded files will stay on this PC.').waitFor();
    await clear.getByRole('button',{name:'Keep entries',exact:true}).click();
    assert.equal(await row('present').getAttribute('data-state'),'done');
    await row('present').getByRole('button',{name:'Remove from list',exact:true}).click();
    await clear.getByRole('button',{name:'Remove entries',exact:true}).click();
    await row('present').waitFor({state:'detached'});
    const undo=page.locator('[data-ui="vault-history-undo"]');
    await undo.getByText('1 completed entry removed.',{exact:false}).waitFor();
    await page.evaluate(()=>window.__vaultQueueFixture.changeState('vault-active','paused'));
    await undo.getByRole('button',{name:'Undo',exact:true}).click();
    await row('present').waitFor();
    await page.getByText('Restored 1 completed entry.',{exact:true}).waitFor();
    assert.equal(await row('active').getAttribute('data-state'),'paused','undo preserves later unrelated edits');
    assert.deepEqual((await requests()).filter(message=>message.type==='vault-history-remove').map(message=>message.ids),[['vault-present']]);
    assert.equal((await requests()).filter(message=>message.type==='download-remove').length,0,'history never asks native to delete files');
    assert.deepEqual(errors,[]);
  } finally {await page.close();}
}
