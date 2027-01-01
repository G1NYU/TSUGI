import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

// Common UI-only chapter evidence driver. The caller supplies an already
// started, disposable, authorized test profile and an exact chapter descriptor.
// This code never discovers provider URLs, downloads chapters outside the app,
// writes receipts, copies credentials, or bypasses a provider requirement.
export async function driveAuthorizedReaderChapter({page,descriptor,record,routeKind,verifyNativeHost,expectedColours}) {
  const {sourceId,sourceBinding,revision,runtimeRevision,chapterId,title,pageCount,authorization}=descriptor;
  assert.match(sourceId,/^[A-Z_][A-Z_0-9]{3,255}$/);
  assert.match(sourceBinding,/^[a-f0-9]{64}$/);assert.match(revision,/^[a-f0-9]{40}$/);assert.match(runtimeRevision,/^[a-f0-9]{64}$/);
  assert.ok(chapterId.startsWith(sourceId+':')&&/^-?\d{1,19}:-?\d{1,19}$/.test(chapterId.slice(sourceId.length+1)), 'explicit exact chapter identity required');
  assert.ok(typeof title==='string'&&title.trim()&&title.length<=512&&Number.isSafeInteger(pageCount)&&pageCount>=3&&pageCount<=128,'bounded explicit chapter title/page count required');
  const origin=await page.evaluate(()=>({fixture:!!window.__readerFixture,native:typeof window.ipc?.postMessage==='function'&&Object.isFrozen(window.aiostreamsApp)}));
  if(routeKind==='authored-bridge'){
    assert.equal(authorization,'authored-local-fixture');assert.equal(origin.fixture,true);record.evidenceLayer='authored-renderer-bridge';record.liveProviderEvidence=false;
  }else if(routeKind==='native-ipc'){
    assert.ok(['authored-local-fixture','owner-authorized','openly-licensed','public-domain','publisher-authorized-public-sample'].includes(authorization),'explicit content authorization required');
    assert.equal(origin.fixture,false,'mock bridge cannot attest native source evidence');assert.equal(origin.native,true,'actual frozen desktop IPC bridge required');
    assert.equal(typeof verifyNativeHost,'function','native process and disposable-profile attestation required from isolated runner');
    const host=await verifyNativeHost(page);
    assert.ok(host?.disposableProfile===true&&Number.isSafeInteger(host.pid)&&host.pid>0&&/^[a-f0-9]{64}$/.test(host.executableSha256??''),'verified native process and isolated test profile required');
    record.evidenceLayer='native-ipc';record.nativeExecutableSha256=host.executableSha256;record.publicNoAccount=host.publicNoAccount===true;record.liveProviderEvidence=false;
  }else throw Error('Unsupported assessment provenance.');
  record.authorization=authorization;record.chapterId=chapterId;record.mangaId=chapterId.slice(0,chapterId.lastIndexOf(':'));record.pageCount=pageCount;record.timingsMs={};record.catalogueCoverDecoded=false;record.detailCoverDecoded=false;
  const started=Date.now(),tick=()=>performance.now();
  async function cover(container,key){
    const begin=tick();
    try{const holder=container.locator('.tsugi-manga-cover').first();await holder.scrollIntoViewIfNeeded({timeout:5000});const img=holder.locator('img[data-cover-origin="source"]');await img.waitFor({timeout:5000});await img.evaluate(async el=>{await el.decode();const r=el.getBoundingClientRect();if(!el.naturalWidth||!el.naturalHeight||r.width<=0||r.height<=0||r.bottom<=0||r.top>=innerHeight)throw Error('source cover is not visibly decoded');});record[key]=true;}catch(error){if(routeKind==='authored-bridge'||descriptor.requireCover===true)throw error;}finally{record.timingsMs[key]=Math.round(tick()-begin);}
  }
  const exact=r=>r?.sourceId===sourceId&&r.sourceBinding===sourceBinding&&r.revision===revision&&r.runtimeRevision===runtimeRevision;
  const state=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi.redo.local-health.v1')||'{"receipts":[],"pending":[]}'));
  const initial=await state();assert.ok(!initial.receipts.some(exact)&&!initial.pending.some(exact),'use a fresh assessment profile; never rewrite preexisting receipts');
  // Read-only inventory preflight through the same actual bridge contract as
  // the renderer. No catalogue or provider requests until exact identity binds.
  const inventory=await page.evaluate(()=>new Promise((resolve,reject)=>{
    const request='assessment-inventory-'+crypto.randomUUID();let off;let timer;
    function done(value,error){clearTimeout(timer);off?.();error?reject(Error('Native inventory unavailable.')):resolve(value);}
    off=window.aiostreamsApp.subscribe(message=>{if(message.type==='read-result'&&message.request===request)done(message.data,message.error);});
    timer=setTimeout(()=>done(null,true),30000);window.aiostreamsApp.send({type:'read-request',request,action:{kind:'engine-read',request:{kind:'source-inventory',engine:'kotatsu-redo'}}});
  }));
  assert.ok(inventory?.engine==='kotatsu-redo'&&inventory.complete&&inventory.totalCount===inventory.nodes.length&&inventory.nodes.length<=10000&&inventory.revision===revision&&inventory.healthRuntime===runtimeRevision,'exact runtime inventory changed or unavailable');
  const matches=inventory.nodes.filter(row=>row.identity?.engine==='kotatsu-redo'&&row.identity.kind==='source'&&row.identity.id===sourceId);
  assert.equal(matches.length,1);const admitted=matches[0];assert.ok(admitted.sourceBinding===sourceBinding&&admitted.desktopReadable===true&&!admitted.upstreamBroken&&admitted.pageSupport!=='viewer-required','source identity or native eligibility changed');
  record.inventoryListed=true;record.inventoryCount=inventory.nodes.length;record.admittedCount=inventory.nodes.filter(row=>row.desktopReadable===true&&!row.upstreamBroken&&row.pageSupport!=='viewer-required').length;
  const savedRecords=await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-kotatsu-saved-sources-v1')||'[]'));
  const savedRecord=savedRecords.find(r=>r.id===sourceId);if(savedRecord)assert.equal(savedRecord.binding,sourceBinding,'saved binding changed; no rebind implied');
  const rail=page.getByRole('navigation',{name:'Reading sections'});
  let phase=tick();
  if(savedRecord){await rail.getByRole('button',{name:'Browse',exact:true}).click();const saved=page.locator(`[data-redo-source="${sourceId}"] .yomi-source-directory-main`);await saved.waitFor();assert.equal(await saved.isEnabled(),true);await saved.click();}
  else{
    // Automation, not a user-facing test requirement: use the existing deliberate
    // candidate disclosure in a disposable profile. No fake saved/health record.
    await rail.getByRole('button',{name:'Extensions',exact:true}).click();const provider=page.locator('[data-provider="kotatsu"]');await provider.waitFor();if(await provider.getAttribute('aria-pressed')!=='true')await provider.click();
    const directory=page.locator('[data-ui="redo-source-directory"]');await directory.waitFor();await directory.getByRole('checkbox',{name:'Show unverified candidates'}).check();const candidate=directory.locator(`[data-redo-discover="${sourceId}"] .yomi-source-directory-main`);await candidate.waitFor();assert.equal(await candidate.isEnabled(),true);await candidate.click();
  }
  const workspace=page.locator('[data-ui="redo-workspace"]'), catalogue=workspace.locator('[data-ui="redo-catalogue"]');
  const card=catalogue.locator('.tsugi-manga-card').filter({has:page.getByText(title,{exact:true})});await card.first().waitFor();assert.equal(await card.count(),1,'ambiguous title cannot be guessed');record.catalogueLoaded=true;record.timingsMs.catalogue=Math.round(tick()-phase);await cover(card,'catalogueCoverDecoded');phase=tick();await card.click();
  const row=workspace.locator(`[data-engine-chapter="${chapterId}"]`);await row.waitFor();record.chapterListLoaded=true;record.timingsMs.chapterList=Math.round(tick()-phase);await cover(workspace.locator('[data-ui="redo-details"]'),'detailCoverDecoded');phase=tick();await row.click();
  const reader=page.locator('.tsugi-chapter-reader');await reader.waitFor();record.chapterOpened=true;record.timingsMs.chapterOpen=Math.round(tick()-phase);
  const slider=reader.getByRole('slider',{name:'Jump to page',exact:true});assert.equal(Number(await slider.getAttribute('max')),pageCount-1,'exact page count required');
  const middle=Math.floor(pageCount/2), final=pageCount-1;
  async function jump(index){
    if(Number(await slider.inputValue())===index)return;
    if(index===0||index===final)await slider.press(index===0?'Home':'End');
    else{const box=await slider.boundingBox();assert.ok(box&&box.width>20);await slider.click({position:{x:box.width*index/final,y:box.height/2}});const delta=index-Number(await slider.inputValue());assert.ok(Math.abs(delta)<=3,'do not traverse a long chapter to find the test page');for(let n=0;n<Math.abs(delta);n++)await slider.press(delta>0?'ArrowRight':'ArrowLeft');}
    assert.equal(Number(await slider.inputValue()),index);
  }
  async function paint(index){
    const img=page.locator(`[data-reader-page="${index}"] img`);
    await page.waitForFunction(i=>{const el=document.querySelector(`[data-reader-page="${i}"] img`);if(!el?.complete||!el.naturalWidth||!el.naturalHeight)return false;const r=el.getBoundingClientRect();return r.width>4&&r.height>4&&r.top<innerHeight&&r.bottom>0&&r.left<innerWidth&&r.right>0},index);
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    // Compare actual compositor pixels to decoded image pixels; never save the
    // image or screenshot. Authored fixtures use a distinct known colour/page.
    const sample=await img.evaluate(el=>{const r=el.getBoundingClientRect(),x=Math.floor((Math.max(0,r.left)+Math.min(innerWidth,r.right))/2)-1,y=Math.floor((Math.max(0,r.top)+Math.min(innerHeight,r.bottom))/2)-1;
      const c=document.createElement('canvas');c.width=1;c.height=1;const ctx=c.getContext('2d');const sx=(x+1-r.left)/r.width*el.naturalWidth,sy=(y+1-r.top)/r.height*el.naturalHeight;ctx.drawImage(el,Math.floor(sx),Math.floor(sy),1,1,0,0,1,1);return{box:{x,y,width:3,height:3},rgb:Array.from(ctx.getImageData(0,0,1,1).data).slice(0,3)}});
    const png=await page.screenshot({clip:sample.box,animations:'disabled',scale:'css'});
    const paintRgb=await page.evaluate(async data=>{const bitmap=await createImageBitmap(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'image/png'}));const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();return Array.from(ctx.getImageData(1,1,1,1).data).slice(0,3)},png.toString('base64'));
    const expected=expectedColours?.[index]??sample.rgb;assert.ok(paintRgb.every((value,i)=>Math.abs(value-expected[i])<=4),'selected page compositor pixels match decoded image');
    if(!record.paintedPages.includes(index))record.paintedPages.push(index);
  }
  for(const [index,name] of [[0,'firstPaint'],[middle,'middlePaint'],[final,'finalPaint']]){phase=tick();await jump(index);await paint(index);record.timingsMs[name]=Math.round(tick()-phase);}
  await jump(middle);await paint(middle);
  const chapterHash=createHash('sha256').update(JSON.stringify(['tsugi-source-chapter-v1','kotatsu-redo',chapterId])).digest('hex');
  phase=tick();await reader.getByRole('button',{name:'Chapters',exact:true}).first().click();await row.waitFor();
  await page.waitForFunction(({sourceId,sourceBinding,revision,runtimeRevision,chapterHash,pageCount,middle})=>JSON.parse(localStorage.getItem('tsugi.redo.local-health.v1')||'{"pending":[]}').pending.some(r=>r.sourceId===sourceId&&r.sourceBinding===sourceBinding&&r.revision===revision&&r.runtimeRevision===runtimeRevision&&r.chapterHash===chapterHash&&r.count===pageCount&&r.resume===middle),{sourceId,sourceBinding,revision,runtimeRevision,chapterHash,pageCount,middle});
  const pending=(await state()).pending.find(exact);assert.match(pending.sessionHash,/^[a-f0-9]{64}$/);record.saveCloseConfirmed=true;record.timingsMs.saveClose=Math.round(tick()-phase);
  phase=tick();await row.click();await reader.waitFor();assert.equal(Number(await slider.inputValue()),middle,'actual reopen retains exact resume page');await paint(middle);
  await page.waitForFunction(({sourceId,sourceBinding,revision,runtimeRevision,started})=>{const s=JSON.parse(localStorage.getItem('tsugi.redo.local-health.v1')||'{"pending":[],"receipts":[]}');const exact=r=>r.sourceId===sourceId&&r.sourceBinding===sourceBinding&&r.revision===revision&&r.runtimeRevision===runtimeRevision;return s.receipts.some(r=>exact(r)&&r.status==='readable'&&r.checkedAt>=started)&&!s.pending.some(exact)},{sourceId,sourceBinding,revision,runtimeRevision,started});
  record.distinctResumePainted=true;record.finalStatus='readable';record.timingsMs.resumePaint=Math.round(tick()-phase);
  record.liveProviderEvidence=routeKind==='native-ipc'&&authorization!=='authored-local-fixture';record.assessedAt=Date.now();
  await reader.getByRole('button',{name:'Chapters',exact:true}).first().click();await row.waitFor();
  return record;
}

/** Future Windows QA entry point; no implicit network or process launch here.
 * `openDisposablePage` must launch/connect the exact tested native executable
 * into a clean, per-descriptor test profile automatically and return cleanup.
 * `verifyNativeHost` independently checks process/image hash and isolated
 * profile, and `publicNoAccount` only for a public sample without credentials.
 * No sample descriptor is inferred or discovered, and a failed sample never
 * prevents the bounded next one. This report is not itself a release attestation. */
export async function assessAuthorizedNativeSources({descriptors,releaseContext,openDisposablePage,verifyNativeHost}) {
  assert.ok(Array.isArray(descriptors)&&descriptors.length>0&&descriptors.length<=30,'explicit bounded authorized descriptors required');
  assert.ok(typeof openDisposablePage==='function'&&typeof verifyNativeHost==='function','isolated native runner required');
  assert.ok(/^[a-f0-9]{40}$/.test(releaseContext?.releaseSourceSha??'')&&/^[a-f0-9]{64}$/.test(releaseContext?.nativeExecutableSha256??'')&&/^[a-f0-9]{40}$/.test(releaseContext?.parserRevision??'')&&/^[a-f0-9]{64}$/.test(releaseContext?.runtimeRevision??''),'exact release context required');
  const keys=new Set();for(const d of descriptors){
    assert.ok(typeof d?.sourceId==='string'&&/^[A-Z_][A-Z_0-9]{3,255}$/.test(d.sourceId)&&!keys.has(d.sourceId)&&d.revision===releaseContext.parserRevision&&d.runtimeRevision===releaseContext.runtimeRevision&&/^[a-f0-9]{64}$/.test(d.sourceBinding??''),'ambiguous or mismatched descriptor');
    assert.ok(['authored-local-fixture','owner-authorized','openly-licensed','public-domain','publisher-authorized-public-sample'].includes(d.authorization)&&typeof d.title==='string'&&d.title.trim()&&d.title.length<=512&&Number.isSafeInteger(d.pageCount)&&d.pageCount>=3&&d.pageCount<=128&&typeof d.chapterId==='string'&&d.chapterId.startsWith(d.sourceId+':')&&/^-?\d{1,19}:-?\d{1,19}$/.test(d.chapterId.slice(d.sourceId.length+1)),'explicit lawful bounded exact chapter descriptor required before launching a test profile');keys.add(d.sourceId);
  }
  const records=[];let cleanupBlocked=false;
  for(const descriptor of descriptors){
    const record={sourceId:descriptor.sourceId,sourceBinding:descriptor.sourceBinding,revision:descriptor.revision,runtimeRevision:descriptor.runtimeRevision,inventoryListed:false,catalogueLoaded:false,catalogueCoverDecoded:false,detailCoverDecoded:false,chapterListLoaded:false,chapterOpened:false,paintedPages:[],saveCloseConfirmed:false,distinctResumePainted:false,finalStatus:'unverified'};
    if(cleanupBlocked){record.assessmentError=true;record.failureKind='previous-profile-cleanup-failed';records.push(record);continue;}
    const started=Date.now();let run;
    try{
      run=await openDisposablePage(descriptor);assert.ok(run?.page&&typeof run.close==='function','isolated native page and cleanup required');
      await driveAuthorizedReaderChapter({page:run.page,descriptor,record,routeKind:'native-ipc',verifyNativeHost:async page=>{const host=await verifyNativeHost(page,descriptor);assert.equal(host?.executableSha256,releaseContext.nativeExecutableSha256,'native executable differs from release context');return host;}});
    }catch(error){
      record.finalStatus='unverified';record.liveProviderEvidence=false;record.assessmentError=true;
      if(record.evidenceLayer==='native-ipc'&&run?.page){
        const receipts=await run.page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi.redo.local-health.v1')||'{"receipts":[]}').receipts).catch(()=>[]);
        if(receipts.some(r=>r.sourceId===descriptor.sourceId&&r.sourceBinding===descriptor.sourceBinding&&r.revision===descriptor.revision&&r.runtimeRevision===descriptor.runtimeRevision&&r.status==='unavailable'&&Number.isSafeInteger(r.checkedAt)&&r.checkedAt>=started&&r.checkedAt<=Date.now())){record.finalStatus='unavailable';record.deterministicFailureObserved=true;}
      }
      // Do not write exception strings/URLs/account state into distributed reports.
      record.failureKind=error?.name==='AssertionError'?'assessment-assertion':'assessment-incomplete';
    }finally{if(run?.close){try{await run.close();}catch{record.finalStatus='unverified';record.liveProviderEvidence=false;record.assessmentError=true;record.failureKind='profile-cleanup-failed';cleanupBlocked=true;}}records.push(record);}
  }
  return {schemaVersion:1,scope:'authorized-native-release-assessment',releaseSourceSha:releaseContext.releaseSourceSha,nativeExecutableSha256:releaseContext.nativeExecutableSha256,parserRevision:releaseContext.parserRevision,runtimeRevision:releaseContext.runtimeRevision,records};
}
