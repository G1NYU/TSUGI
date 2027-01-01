import assert from 'node:assert/strict';
import {join} from 'node:path';
import {writeFile} from 'node:fs/promises';
import {driveAuthorizedReaderChapter} from './reader-native-source-assessment.mjs';

// Authored fixture only: actual browser image decoding and renderer lifecycle,
// no provider traffic or claim of current public-source availability.
export async function verifyKotatsuHealthBrowser(args) {
  await runAssessment(args,[{sourceId:'ORIGINAL_HTML',binding:'a'.repeat(64),fault:true}],false);
}

// A bounded, controlled assessment. The allowlist is authored here; no live
// providers, account credentials, source downloads, or challenge handling.
export async function verifyKotatsuSourceAssessmentBrowser(args) {
  const raw=await runAssessment(args,[
    {sourceId:'AUTHORED_FIRST',binding:'a'.repeat(64),fault:false,saved:false},
    {sourceId:'AUTHORED_SECOND',binding:'b'.repeat(64),fault:true,saved:true},
  ],true);
  const bySource=new Map();
  for(const record of raw){const key=record.sourceId+':'+record.width;const prior=bySource.get(key);if(prior)assert.deepEqual(prior,record,'repeated directory observation agrees');else bySource.set(key,record);}
  const records=[...bySource.values()];
  const report={schemaVersion:1,scope:'authored-local-bridge-fixtures',liveProviderEvidence:false,records};
  console.log('TSUGI_SOURCE_ASSESSMENT '+JSON.stringify(report));
  if(process.env.TSUGI_REDO_HEALTH_REPORT) await writeFile(process.env.TSUGI_REDO_HEALTH_REPORT,JSON.stringify(report,null,2)+'\n');
  if(records.some(r=>r.assessmentError))throw Error('One or more controlled source assessments failed; inspect report.');
}

async function runAssessment({browser,origin,installDesktopFixture,screenshotDir},cases,assessment) {
  const records=[];
  const extras=[{id:'CONTROLLED_UNVERIFIED',binding:'c'.repeat(64)},{id:'CONTROLLED_VIEWER_REQUIRED',binding:'e'.repeat(64),pageSupport:'viewer-required'}];
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAYCAIAAAB8wupbAAAAHUlEQVR4nGOsqF3FQApgIkn1qIZRDaMaRjWQrAEA4jkBz8UryC4AAAAASUVORK5CYII=','base64');
  const colours=[[120,125,170],[164,105,82],[60,142,105]];
  const images=[png,...['iVBORw0KGgoAAAANSUhEUgAAABAAAAAYCAIAAAB8wupbAAAAHUlEQVR4nGNckhnEQApgIkn1qIZRDaMaRjWQrAEAvS4BjwqVNTQAAAAASUVORK5CYII=','iVBORw0KGgoAAAANSUhEUgAAABAAAAAYCAIAAAB8wupbAAAAHUlEQVR4nGO06ctkIAUwkaR6VMOohlENoxpI1gAA8tgBY6pU7mkAAAAASUVORK5CYII='].map(value=>Buffer.from(value,'base64'))];
  // Use distinct authored PNGs for assessment; no stale previous-page pixels can pass.
  for(const {sourceId,binding,fault,saved:initiallySaved=true} of cases) for(const width of [2048,440]){
    const chapterId=sourceId+':-9223372036854775808:71';
    const record={sourceId,sourceBinding:binding,revision:'a'.repeat(40),runtimeRevision:'d'.repeat(64),width,inventoryListed:false,catalogueLoaded:false,chapterListLoaded:false,chapterOpened:false,paintedPages:[],saveCloseConfirmed:false,distinctResumePainted:false,finalStatus:'unverified'};
    const page=await browser.newPage({viewport:{width,height:width===2048?1124:844},locale:'en-GB',reducedMotion:'reduce'});page.setDefaultTimeout(30000);
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    try{
      await page.route('**/__tsugi_read/page/*',async route=>{const path=new URL(route.request().url()).pathname;const f=await page.evaluate(path=>({current:window.__readerFixture.lastPath,index:window.__readerFixture.redoPagePaths?.[path]}),path);await route.fulfill(path===f.current?{status:200,contentType:'image/png',body:assessment&&Number.isInteger(f.index)?images[f.index]??png:png,headers:{'cache-control':'no-store'}}:{status:404,body:'expired image capability'});});
      await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.fallback():route.abort());
      await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+function(config){
        if(window.top!==window)return;
        localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('read'));
        localStorage.setItem('tsugi-reader-preferences',JSON.stringify({mode:'single',rtl:false,resume:true}));
        localStorage.removeItem('tsugi.redo.local-health.v1');
        localStorage.setItem('tsugi-kotatsu-saved-sources-v1',JSON.stringify(config.initiallySaved?[{engine:'kotatsu-redo',repository:'https://github.com/Kotatsu-Redo/kotatsu-parsers-redo',revision:'a'.repeat(40),id:config.sourceId,binding:config.binding,name:'Original HTML source',lang:'en'}]:[]));
        window.__readerFixture.redoFixture={binding:config.binding,revision:'a'.repeat(40),healthRuntime:'d'.repeat(64),pageCount:3,saved:false,progress:null,active:null,sourceId:config.sourceId,healthInventoryExtras:config.extras};
      }.toString()+')('+JSON.stringify({sourceId,binding,initiallySaved,extras:assessment?extras:[]})+');'});
      await page.goto(origin,{waitUntil:'domcontentloaded'});await page.getByText('Tsugi Original Fixture',{exact:true}).last().waitFor();
      const rail=page.getByRole('navigation',{name:'Reading sections'});
      await rail.getByRole('button',{name:'Extensions',exact:true}).click();
      const directory=page.locator('[data-ui="redo-source-directory"]');await directory.waitFor();
      await directory.getByRole('checkbox',{name:'Show unverified candidates'}).check();
      const source=directory.locator(`[data-redo-discover="${sourceId}"]`);await source.waitFor();record.inventoryListed=true;
      if(assessment){
        const unverified=directory.locator('[data-redo-discover="CONTROLLED_UNVERIFIED"]');await unverified.waitFor();
        assert.equal(await unverified.getByRole('button',{name:'Add source',exact:true}).isDisabled(),true);
        const viewer=directory.locator('[data-redo-discover="CONTROLLED_VIEWER_REQUIRED"]');assert.equal(await viewer.count(),0);
        await directory.getByRole('checkbox',{name:'Show unsupported sources'}).check();await viewer.waitFor();
        const enumerated=await directory.locator('[data-redo-discover]').evaluateAll(rows=>rows.map(row=>row.dataset.redoDiscover));
        assert.ok([sourceId,...extras.map(extra=>extra.id)].every(id=>enumerated.includes(id)),'all admitted authored source records present in actual directory');
        assert.equal(await viewer.locator('.yomi-source-directory-main').isDisabled(),true);
        assert.ok(await viewer.getByText('Native reading unavailable',{exact:true}).count());
        await directory.getByRole('checkbox',{name:'Show unsupported sources'}).uncheck();
      }
      if(initiallySaved)await source.getByRole('button',{name:'Remove source',exact:true}).waitFor();else assert.equal(await source.getByRole('button',{name:'Add source',exact:true}).isDisabled(),true);
      const saved=page.locator(`[data-redo-source="${sourceId}"]`),workspace=page.locator('[data-ui="redo-workspace"]'),catalogue=workspace.locator('[data-ui="redo-catalogue"]'),row=workspace.locator(`[data-engine-chapter="${chapterId}"]`);
      if(assessment){await driveAuthorizedReaderChapter({page,descriptor:{sourceId,sourceBinding:binding,revision:record.revision,runtimeRevision:record.runtimeRevision,chapterId,title:'Original Redo title',pageCount:3,authorization:'authored-local-fixture'},record,routeKind:'authored-bridge',expectedColours:colours});}
      else{
      await rail.getByRole('button',{name:'Browse',exact:true}).click();
      const saved=page.locator(`[data-redo-source="${sourceId}"]`);await saved.locator('.yomi-source-directory-main').click();
      const workspace=page.locator('[data-ui="redo-workspace"]');const catalogue=workspace.locator('[data-ui="redo-catalogue"]');await catalogue.locator('.tsugi-manga-card').filter({hasText:'Original Redo title'}).click();record.catalogueLoaded=true;
      const row=workspace.locator(`[data-engine-chapter="${chapterId}"]`);await row.waitFor();record.chapterListLoaded=true;await row.click();
      const reader=page.locator('.tsugi-chapter-reader');await reader.waitFor();record.chapterOpened=true;
      const decoded=async index=>{
        const img=page.locator(`[data-reader-page="${index}"] img`);
        await page.waitForFunction(i=>{const el=document.querySelector(`[data-reader-page="${i}"] img`);if(!el?.complete||el.naturalWidth!==16||el.naturalHeight!==24)return false;const r=el.getBoundingClientRect();return r.width>4&&r.height>4&&r.top<innerHeight&&r.bottom>0&&r.left<innerWidth&&r.right>0},index);
        if(assessment){
          // A real rendered screenshot sample, not only network response or DOM decode.
          const box=await img.evaluate(el=>{const r=el.getBoundingClientRect();return{x:Math.floor((Math.max(0,r.left)+Math.min(innerWidth,r.right))/2)-1,y:Math.floor((Math.max(0,r.top)+Math.min(innerHeight,r.bottom))/2)-1,width:3,height:3}});
          const pixels=await page.screenshot({clip:box,animations:'disabled',scale:'css'});
          const rgb=await page.evaluate(async data=>{const bitmap=await createImageBitmap(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'image/png'}));const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();return Array.from(ctx.getImageData(1,1,1,1).data).slice(0,3)},pixels.toString('base64'));
          assert.ok(rgb.every((value,i)=>Math.abs(value-colours[index][i])<=4),'authored page painted expected pixels: '+JSON.stringify(rgb));
          if(!record.paintedPages.includes(index))record.paintedPages.push(index);
        }
      };
      await decoded(0);const firstSession=await page.evaluate(()=>window.__readerFixture.redoFixture.active);
      await reader.getByRole('button',{name:'Next page',exact:true}).click();await decoded(1);
      if(assessment){await reader.getByRole('button',{name:'Next page',exact:true}).click();await decoded(2);await reader.getByRole('button',{name:'Previous page',exact:true}).click();await decoded(1);}
      await reader.getByRole('button',{name:'Chapters',exact:true}).first().click();await row.waitFor();
      await page.waitForFunction(()=>{const h=JSON.parse(localStorage.getItem('tsugi.redo.local-health.v1')||'null');return window.__readerFixture.redoFixture.active===null&&h?.pending?.length===1&&h?.receipts?.length===0});
      record.saveCloseConfirmed=true;await row.click();await reader.waitFor();await decoded(1);
      await page.waitForFunction(()=>{const h=JSON.parse(localStorage.getItem('tsugi.redo.local-health.v1')||'null');return h?.receipts?.length===1&&h?.pending?.length===0});
      const proof=await page.evaluate(()=>({state:JSON.parse(localStorage.getItem('tsugi.redo.local-health.v1')),active:window.__readerFixture.redoFixture.active}));
      assert.notEqual(proof.active,firstSession);record.distinctResumePainted=true;record.finalStatus=proof.state.receipts[0].status;assert.equal(proof.state.receipts[0].sourceId,sourceId);assert.equal(proof.state.receipts[0].runtimeRevision,'d'.repeat(64));
      assert(!JSON.stringify(proof.state).includes('Original Redo title'));assert(!JSON.stringify(proof.state).includes('blob:'));
      await reader.getByRole('button',{name:'Chapters',exact:true}).first().click();await row.waitFor();
      }
      await rail.getByRole('button',{name:'Extensions',exact:true}).click();await directory.waitFor();
      await directory.getByText('Recently read on this device',{exact:true}).waitFor();
      assert.equal(await directory.getByRole('checkbox',{name:'Show unverified candidates'}).isChecked(),false);
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,`kotatsu-health-${sourceId}-${width}.png`),animations:'disabled'});
      if(assessment){
        assert.equal(await directory.locator('[data-redo-discover]').count(),1,'only exact successful controlled receipt is promoted');
        if(!initiallySaved)assert.equal(await source.getByRole('button',{name:'Add source',exact:true}).isEnabled(),true,'actual proof enables previously unsaved candidate');
        assert.deepEqual(record.paintedPages.sort((a,b)=>a-b),[0,1,2]);
      }
      if(fault){
      // A deterministic native chapter failure disables ordinary open without deleting saved data.
      await rail.getByRole('button',{name:'Browse',exact:true}).click();
      await saved.locator('.yomi-source-directory-main').click();
      await catalogue.locator('.tsugi-manga-card').filter({hasText:'Original Redo title'}).click();await row.waitFor();
      await page.evaluate(()=>window.__readerFixture.redoFixture.unsupportedChapter=true);
      await row.click();await workspace.getByRole('alert').filter({hasText:'This source requires a feature Kotatsu Reader does not support.'}).waitFor();
      await workspace.getByText('Native reading unavailable',{exact:false}).first().waitFor();
      assert.equal(await row.isDisabled(),true);assert.equal(await workspace.getByRole('button',{name:'Retry chapter',exact:true}).count(),0);assert.equal(await workspace.getByRole('button',{name:'Open Web Sources',exact:true}).count(),0);
      await rail.getByRole('button',{name:'Browse',exact:true}).click();await saved.waitFor();assert.equal(await saved.locator('.yomi-source-directory-main').isDisabled(),true);
      assert.ok(await saved.getByText('Native reading unavailable',{exact:true}).count());
      const savedState=await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi-kotatsu-saved-sources-v1')));assert.equal(savedState[0].id,sourceId);
      await rail.getByRole('button',{name:'Global search',exact:true}).click();
      const before=await page.evaluate(()=>window.__readerFixture.requests.filter(a=>a.kind==='engine-read'&&a.request.kind==='catalogue').length);
      await page.getByRole('textbox',{name:'Global manga search',exact:true}).fill('Original');await page.getByRole('button',{name:'Search',exact:true}).last().click();
      await page.getByText('No recently verified saved sources match your selected languages.',{exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>window.__readerFixture.requests.filter(a=>a.kind==='engine-read'&&a.request.kind==='catalogue').length),before);
      await rail.getByRole('button',{name:'Extensions',exact:true}).click();await directory.waitFor();assert.equal(await source.count(),0);
      await directory.getByRole('checkbox',{name:'Show unsupported sources'}).check();await source.waitFor();assert.equal(await source.locator('.yomi-source-directory-main').isDisabled(),true);
      await source.getByRole('button',{name:'Remove source',exact:true}).waitFor();
      const final=await page.evaluate(()=>JSON.parse(localStorage.getItem('tsugi.redo.local-health.v1')).receipts);assert.equal(final.find(r=>r.sourceId===sourceId)?.status,'unavailable');
      record.finalStatus='unavailable';record.deterministicFailureObserved=true;
      }
      if(assessment){
        const requests=await page.evaluate(()=>window.__readerFixture.requests.filter(a=>a.kind==='engine-read').map(a=>a.request));
        for(const candidate of extras){
          assert.ok(!requests.some(r=>r.kind==='catalogue'&&r.source?.id===candidate.id),'unapproved candidate never contacted');
          records.push({sourceId:candidate.id,sourceBinding:candidate.binding,revision:record.revision,runtimeRevision:record.runtimeRevision,width,evidenceLayer:'authored-directory',liveProviderEvidence:false,inventoryListed:true,catalogueLoaded:false,catalogueCoverDecoded:false,detailCoverDecoded:false,chapterListLoaded:false,chapterOpened:false,paintedPages:[],saveCloseConfirmed:false,distinctResumePainted:false,finalStatus:candidate.pageSupport==='viewer-required'?'unavailable':'unverified',reason:candidate.pageSupport??'no authorized image fixture'});
        }
        records.push(record);
      }
      assert.deepEqual(errors,[]);
      console.log('PASS actual authored native-bridge reading health, default directory displays exact local receipt',width);
    }catch(error){if(screenshotDir)await page.screenshot({path:join(screenshotDir,`kotatsu-health-failed-${sourceId}-${width}.png`)}).catch(()=>{});if(!assessment)throw error;
      record.finalStatus='unverified';record.assessmentError=true;records.push(record);console.error('Controlled source assessment failed',sourceId,width,error);}
    finally{await page.close();}
  }
  return records;
}
