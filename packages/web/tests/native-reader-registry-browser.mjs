// Compiled renderer against authored synthetic bridge responses only. Actual
// native repository, artifact and network consent gates are verified separately.
import assert from 'node:assert/strict';
import { join } from 'node:path';

function installNativeRegistryFixture(){
  if(window.top!==window)return;
  localStorage.setItem('tsugi-onboarding-complete-v1','true');
  localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('read'));
  const bridge=window.aiostreamsApp,base=window.__readerFixture;
  bridge.nativeReaderRegistry=true;
  const repo='https://extensions.example.invalid/index.pb',source='922337203685477000',peer='-922337203685477000';
  const baseRow={lang:'en',versionName:'1.6.1',versionCodeLong:'106001',storeIndexUrl:repo,isInstalled:false,isObsolete:false,hasUpdate:false,contentWarning:'SAFE'};
  const rows=[
    {...baseRow,pkgName:'org.tsugi.fixture.catalogue',name:'Catalogue metadata fixture',admission:'metadata-only',admissionReason:'This APK is not supported by the native Reader.'},
    {...baseRow,pkgName:'org.tsugi.fixture.review',name:'Reviewable JAR fixture',admission:'review-required',admissionReason:'Exact signed JAR requires review.'},
    {...baseRow,pkgName:'org.tsugi.fixture.untrusted',name:'Untrusted fixture',admission:'untrusted',admissionReason:'The publisher is not approved.'},
    {...baseRow,pkgName:'org.tsugi.fixture.conflict',name:'Conflicting fixture',admission:'ambiguous',admissionReason:'Repository offers disagree.',storeIndexUrl:null},
    {...baseRow,pkgName:'org.tsugi.fixture.installed',name:'Installed update fixture',admission:'installed',isInstalled:true,hasUpdate:true,admissionReason:null},
    {...baseRow,pkgName:'org.tsugi.fixture.unknown',name:'Unknown admission fixture'},
    {...baseRow,pkgName:'org.tsugi.fixture.proven',name:'Exact fixture chapter proof',admission:'review-required',nativeRoutes:'fixture-pages'},
    {...baseRow,pkgName:'org.tsugi.fixture.searchonly',name:'Exact search-only fixture proof',admission:'review-required',nativeRoutes:'fixture-search-pages'},
    {...baseRow,pkgName:'org.tsugi.fixture.oldpages',name:'Prior chapter policy',admission:'review-required',nativeRoutes:'pages'},
  ];
  const store={name:'Authored repository fixture',indexUrl:repo};
  const state=window.__nativeRegistryFixture={requests:[],rows,stores:[store],installApproval:false,repoApproval:false,reviewApproval:false,approved:false,dynamicOrigins:[],uninstallApproval:false,source,peer};
  base.stores=state.stores;
  const listeners=new Set();
  const subscribe=bridge.subscribe.bind(bridge),send=bridge.send.bind(bridge);
  bridge.subscribe=listener=>{listeners.add(listener);const unsubscribe=subscribe(listener);return()=>{listeners.delete(listener);unsubscribe();};};
  const emit=(request,data,error=null)=>queueMicrotask(()=>{for(const listener of listeners)listener({type:'read-result',request,data,error});});
  const scope={reviewableMedia:true,metadataOrigins:['https://metadata.example.invalid'],mediaOrigins:[],capabilities:14,operations:['search','details','pages']};
  const empty={reviewableMedia:false,metadataOrigins:[],mediaOrigins:[],capabilities:0,operations:[]};
  const getPermission=id=>({source:id,package:'org.tsugi.fixture.review',versionCodeLong:'106001',artifactSha256:'a'.repeat(64),catalogSha256:id===peer?null:'b'.repeat(64),status:id===peer?'metadata-only':state.approved?'approved':'review-required',reason:id===peer?'No reviewed network descriptor for this source.':null,available:id===peer?empty:scope,approved:id===source&&state.approved?{...scope,dynamicMediaOrigins:[...state.dynamicOrigins]}:null,networkPolicyVerified:false});
  const sourceRows=()=>rows[1].isInstalled?[{id:source,name:'Authored English source',lang:'en',supportsLatest:false,nativePageEvidence:'authored-fixture',nativePopularSupported:false,permissionRecordedForVersion:state.approved,networkPolicyVerified:false},{id:peer,name:'Authored French source',lang:'fr',supportsLatest:false,permissionRecordedForVersion:false,networkPolicyVerified:false}]:[];
  bridge.send=message=>{
    if(message.type!=='read-request')return send(message);
    const action=message.action;
    if(!['extensions','sources','source-inventory','stores','refresh-extensions','add-store','remove-store','install-extension','update-extension','uninstall-extension','source-permissions','review-source-permissions','revoke-source-permissions','extension-website-status','catalogue'].includes(action.kind))return send(message);
    state.requests.push(action);
    switch(action.kind){
      case 'extensions':{const chosen=rows.filter(row=>(!action.reviewedOnly||row.isInstalled||row.admission==='review-required')&&(action.installed===undefined||row.isInstalled===action.installed)&&(!action.updatesOnly||row.hasUpdate)&&(!action.store||row.storeIndexUrl===action.store));return emit(message.request,{nodes:chosen,totalCount:chosen.length,languageMetadataIncomplete:false});}
      case 'sources':case 'source-inventory':{const chosen=[{id:'0',name:'Local',lang:'all',supportsLatest:false},...sourceRows()];return emit(message.request,{nodes:chosen,totalCount:chosen.length,complete:true});}
      case 'stores':return emit(message.request,{nodes:state.stores,totalCount:state.stores.length});
      case 'refresh-extensions':return emit(message.request,{status:'refreshed',repositories:state.stores.length});
      case 'add-store':if(!state.repoApproval)return emit(message.request,{status:'cancelled'});state.stores.push({indexUrl:action.index,name:'Second metadata repository'});return emit(message.request,{extensionStore:state.stores.at(-1)});
      case 'remove-store':return emit(message.request,null,'No removal intended in fixture.');
      case 'install-extension':
        if(action.package!==rows[1].pkgName)return emit(message.request,null,'Wrong package attempted');
        if(!state.installApproval)return emit(message.request,{status:'cancelled'});
        Object.assign(rows[1],{admission:'installed',admissionReason:null,isInstalled:true});
        return emit(message.request,{status:'installed',action:'install',package:action.package,versionName:rows[1].versionName,versionCodeLong:rows[1].versionCodeLong});
      case 'update-extension':
        if(action.package!==rows[4].pkgName)return emit(message.request,null,'Wrong update attempted');
        Object.assign(rows[4],{versionName:'1.6.2',versionCodeLong:'106002',hasUpdate:false});
        return emit(message.request,{status:'installed',action:'update',package:action.package,versionName:'1.6.2',versionCodeLong:'106002'});
      case 'catalogue':
        if(action.source!==source||action.mode!=='search'||action.query!=='Authored title'||!state.approved)return emit(message.request,null,'Unexpected source catalogue mode');
        return emit(message.request,{mangas:[],hasNextPage:false});
      case 'source-permissions':return emit(message.request,getPermission(action.source));
      case 'review-source-permissions':
        if(action.source!==source)return emit(message.request,null,'Wrong source permission attempted');
        if(!state.reviewApproval)return emit(message.request,{status:'cancelled'});
        state.approved=true;return emit(message.request,getPermission(source));
      case 'revoke-source-permissions':
        if(action.source!==source)return emit(message.request,null,'Wrong source revocation attempted');
        state.approved=false;state.dynamicOrigins=[];return emit(message.request,{status:'revoked',source,revoked:true});
      case 'uninstall-extension':
        if(action.package!==rows[1].pkgName)return emit(message.request,null,'Wrong uninstall attempted');
        if(!state.uninstallApproval)return emit(message.request,{status:'cancelled'});
        Object.assign(rows[1],{admission:'review-required',admissionReason:'Exact signed JAR requires review.',isInstalled:false});state.approved=false;state.dynamicOrigins=[];
        return emit(message.request,{status:'uninstalled',package:action.package,versionCodeLong:'106001',retainedData:true});
      default:return emit(message.request,null,'Unexpected native operation '+action.kind);
    }
  };
}

export async function verifyNativeReaderRegistryBrowser({browser,origin,installDesktopFixture,screenshotDir}){
  const page=await browser.newPage({viewport:{width:1440,height:960},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(25000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const pkg=name=>page.locator('[data-extension-package="org.tsugi.fixture.'+name+'"]');
  const requests=kind=>page.evaluate(kind=>window.__nativeRegistryFixture.requests.filter(a=>a.kind===kind),kind);
  const select=page.locator('.tsugi-reading-rail');
  const permission=page.locator('[data-ui="source-permissions"]');
  const source='922337203685477000',peer='-922337203685477000';
  try {
    await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+installNativeRegistryFixture.toString()+')();'});
    await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    await select.getByRole('button',{name:'Extensions',exact:true}).click();
    await pkg('review').waitFor();
    await pkg('proven').getByText('Chapter path tested (fixture) · Live status unknown',{exact:true}).waitFor();
    await pkg('searchonly').getByText('Search and chapter path tested (fixture) · Live status unknown',{exact:true}).waitFor();
    await pkg('oldpages').getByText('Chapter support · Live status unknown',{exact:true}).waitFor();
    assert.equal(await pkg('review').locator('[data-native-routes="fixture-pages"]').count(),0);
    assert.ok(await pkg('proven').getByRole('button',{name:'Review and install'}).isEnabled());
    assert.deepEqual(await requests('install-extension'),[]);
    assert.equal(await pkg('catalogue').count(),0);
    assert.equal((await requests('extensions')).at(-1).reviewedOnly,true);
    await page.getByRole('checkbox',{name:'Show all extensions (including unsupported)'}).check();
    await pkg('catalogue').getByText('Metadata only · Unsupported',{exact:true}).waitFor();
    assert.equal(await pkg('catalogue').getByRole('button',{name:'Review and install'}).isDisabled(),true);
    for(const name of ['untrusted','conflict','unknown'])assert.equal(await pkg(name).getByRole('button',{name:'Review and install'}).isDisabled(),true);
    assert.equal(await page.getByText('Check websites while browsing',{exact:true}).count(),0);
    assert.equal((await requests('extension-website-status')).length,0);
    await pkg('review').getByRole('button',{name:'Review and install'}).click();
    await page.getByText('Installation cancelled.',{exact:true}).waitFor();
    await pkg('review').getByText('Review required',{exact:true}).waitFor();
    assert.deepEqual(await requests('install-extension'),[{kind:'install-extension',package:'org.tsugi.fixture.review'}]);
    await page.evaluate(()=>window.__nativeRegistryFixture.installApproval=true);
    await pkg('review').getByRole('button',{name:'Review and install'}).click();
    await pkg('review').getByRole('button',{name:'Uninstall',exact:true}).waitFor();
    await pkg('review').getByRole('button',{name:'Uninstall',exact:true}).click();
    await page.getByText('Uninstall cancelled.',{exact:true}).waitFor();
    assert.equal(await pkg('review').getByRole('button',{name:'Uninstall',exact:true}).count(),1);
    await pkg('installed').getByRole('button',{name:'Update',exact:true}).click();
    await page.getByText('Updated to 1.6.2.',{exact:true}).waitFor();
    assert.deepEqual(await requests('update-extension'),[{kind:'update-extension',package:'org.tsugi.fixture.installed'}]);
    assert.deepEqual(await requests('uninstall-extension'),[{kind:'uninstall-extension',package:'org.tsugi.fixture.review'}]);
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'native-reader-registry-list.png')});
    await page.getByRole('button',{name:'Manage repositories',exact:true}).click();
    await page.getByText('Add an HTTPS index to view repository metadata. Adding an index never installs its extensions.',{exact:true}).waitFor();
    const repo=page.getByRole('textbox',{name:'Repository index URL'});
    await repo.fill('https://second.example.invalid/index.pb');
    await page.getByRole('button',{name:'Add repository',exact:true}).click();
    await page.getByText('Repository review cancelled.',{exact:true}).waitFor();
    assert.equal(await repo.inputValue(),'https://second.example.invalid/index.pb');
    await page.evaluate(()=>window.__nativeRegistryFixture.repoApproval=true);
    await page.getByRole('button',{name:'Add repository',exact:true}).click();
    await page.getByText('Second metadata repository',{exact:true}).waitFor();
    assert.equal(await repo.inputValue(),'');
    await select.getByRole('button',{name:'Browse',exact:true}).click();
    await page.getByRole('button',{name:'Sources',exact:true}).click();
    const sourceRow=page.locator('[data-ui="installed-source-row"]').filter({has:page.locator('button[data-source-id="'+source+'"]')});
    const peerRow=page.locator('[data-ui="installed-source-row"]').filter({has:page.locator('button[data-source-id="'+peer+'"]')});
    await sourceRow.getByText('Network access needs review',{exact:true}).waitFor();
    await sourceRow.getByText('Search and chapter path tested (fixture) · Live status unknown',{exact:true}).waitFor();
    assert.equal(await peerRow.locator('[data-native-page-evidence]').count(),0);
    assert.equal(await sourceRow.locator('[data-network-permission-recorded="false"]').count(),1);
    console.log('PASS exact controlled fixture evidence label does not imply live status, sibling support, install or permission.');
    await sourceRow.locator('button[data-source-id]').click();
    await permission.getByText('Network permission not approved',{exact:true}).waitFor();
    await permission.getByText('https://metadata.example.invalid',{exact:true}).waitFor();
    await permission.getByText('Search · Title details · Chapter page lists',{exact:true}).waitFor();
    assert.equal(await permission.getByText(/Browse catalogue/).count(),0);
    await permission.getByText('No chapter media origins approved.',{exact:true}).waitFor();
    await permission.getByText('A selected chapter page may request native review for its exact media origin. Downloads use already-approved origins only.',{exact:true}).waitFor();
    assert.equal(await permission.getByRole('button',{name:'Revoke network access'}).count(),0);
    assert.deepEqual(await requests('catalogue'),[]);
    await permission.getByRole('button',{name:'Review network access'}).click();
    await permission.getByText('Review cancelled.',{exact:true}).waitFor();
    await permission.getByText('Network permission not approved',{exact:true}).waitFor();
    await page.evaluate(()=>window.__nativeRegistryFixture.reviewApproval=true);
    await permission.getByRole('button',{name:'Review network access'}).click();
    await permission.getByText('Network permission approved',{exact:true}).waitFor();
    await permission.getByText('Approved access',{exact:true}).waitFor();
    await page.evaluate(()=>window.__nativeRegistryFixture.dynamicOrigins=['https://chapter-cdn.example.invalid']);
    await permission.getByRole('button',{name:'Reload permissions'}).click();
    await permission.getByText('https://chapter-cdn.example.invalid',{exact:true}).waitFor();
    assert.deepEqual(await requests('review-source-permissions'),[{kind:'review-source-permissions',source},{kind:'review-source-permissions',source}]);
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'native-reader-permission-approved.png')});
    await page.setViewportSize({width:440,height:920});
    assert.ok(await permission.evaluate(el=>el.clientWidth>=el.scrollWidth-1&&el.getBoundingClientRect().right<=innerWidth),'Permission dialog fits compact width');
    if(screenshotDir)await page.screenshot({path:join(screenshotDir,'native-reader-permission-compact.png')});
    await permission.getByRole('button',{name:'Close',exact:true}).click();
    await permission.waitFor({state:'detached'});
    await sourceRow.getByText('Network permission recorded',{exact:true}).waitFor();
    await sourceRow.locator('button[data-source-id]').click();
    await page.getByText('Search this source to find manga. Popular browsing is not supported.',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Popular',exact:true}).count(),0);
    assert.deepEqual(await requests('catalogue'),[]);
    await page.getByRole('textbox',{name:'Search manga'}).fill('Authored title');
    await page.locator('form').filter({has:page.getByRole('textbox',{name:'Search manga'})}).getByRole('button',{name:'Search',exact:true}).click();
    await page.getByText('No manga found.',{exact:true}).waitFor();
    assert.deepEqual(await requests('catalogue'),[{kind:'catalogue',source,mode:'search',page:1,query:'Authored title'}]);
    await page.getByRole('button',{name:'Sources',exact:true}).last().click();
    await sourceRow.locator('button[data-source-id]').waitFor();
    await sourceRow.getByRole('button',{name:/Network permissions for Authored English source/}).click();
    await permission.getByRole('button',{name:'Revoke network access'}).click();
    await permission.getByText('Network permission not approved',{exact:true}).waitFor();
    assert.deepEqual(await requests('revoke-source-permissions'),[{kind:'revoke-source-permissions',source}]);
    await permission.getByRole('button',{name:'Close',exact:true}).click();
    await permission.waitFor({state:'detached'});
    await peerRow.getByRole('button',{name:/Network permissions for Authored French source/}).click();
    await permission.getByText('Metadata only',{exact:true}).waitFor();
    assert.equal(await permission.getByRole('button',{name:'Review network access'}).count(),0);
    assert.equal(await permission.getByRole('button',{name:'Revoke network access'}).count(),0);
    await permission.getByRole('button',{name:'Close',exact:true}).click();
    await permission.waitFor({state:'detached'});
    await select.getByRole('button',{name:'Extensions',exact:true}).click();
    await page.evaluate(()=>window.__nativeRegistryFixture.uninstallApproval=true);
    await pkg('review').getByRole('button',{name:'Uninstall',exact:true}).click();
    try {
      await page.waitForFunction(()=>window.__nativeRegistryFixture.requests.filter(a=>a.kind==='uninstall-extension').length===2);
      assert.equal(await page.evaluate(()=>window.__nativeRegistryFixture.rows[1].isInstalled),false,'Native fixture actually processed the exact uninstall');
      await pkg('review').getByRole('button',{name:'Review and install',exact:true}).waitFor();
      await page.getByText('Extension uninstalled. Your reading data and downloads were kept.',{exact:true}).waitFor();
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'native-reader-uninstall-complete.png')});
    } catch(error) {
      console.error('UNINSTALL-DIAGNOSTIC',JSON.stringify(await page.evaluate(()=>({calls:window.__nativeRegistryFixture.requests.filter(a=>a.kind==='uninstall-extension'),state:window.__nativeRegistryFixture.rows[1],approval:window.__nativeRegistryFixture.uninstallApproval,row:document.querySelector('[data-extension-package="org.tsugi.fixture.review"]')?.innerText,toasts:[...document.querySelectorAll('[data-sonner-toast]')].map(e=>({text:e.innerText,rect:e.getBoundingClientRect().toJSON()})),alerts:[...document.querySelectorAll('[role=alert]')].map(e=>e.innerText)}))));
      if(screenshotDir)await page.screenshot({path:join(screenshotDir,'native-reader-uninstall-failure.png')});
      throw error;
    }
    assert.deepEqual(await requests('uninstall-extension'),[{kind:'uninstall-extension',package:'org.tsugi.fixture.review'},{kind:'uninstall-extension',package:'org.tsugi.fixture.review'}]);
    await select.getByRole('button',{name:'Browse',exact:true}).click();
    await page.getByRole('button',{name:'Sources',exact:true}).click();
    const emptySources=page.locator('[data-ui="source-browser"]');
    await emptySources.getByText('No sources yet. Add a Kotatsu source or install a Mihon extension.',{exact:true}).waitFor();
    assert.equal(await emptySources.locator('[data-ui="installed-source-row"],[data-ui="saved-redo-source-row"]').count(),0);
    assert.ok(await emptySources.getByRole('button',{name:'Add sources',exact:true}).isEnabled());
    await select.getByRole('button',{name:'Library',exact:true}).click();
    await page.locator('[data-page="read"]').getByRole('button',{name:/Tsugi Original Fixture/}).first().waitFor();
    assert.ok((await requests('source-permissions')).every(action=>Object.keys(action).length===2&&[source,peer].includes(action.source)));
    assert.deepEqual(await requests('catalogue'),[{kind:'catalogue',source,mode:'search',page:1,query:'Authored title'}]);
    assert.deepEqual(errors,[]);
    console.log('PASS native registry UI uses exact bridge-reported admission and permissions, rejects unsupported/malformed paths, retains legacy behavior in separate verifier; no production native approvals simulated as real.');
  }finally{await page.close();}
}
