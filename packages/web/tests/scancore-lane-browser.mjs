import assert from 'node:assert/strict';

// Authored native bridge fixture, not a live-provider success or native UIA proof.
export async function verifyScancoreNormalLaneBrowser({browser,origin,installDesktopFixture}) {
  for(const cold of [false,true]){
    const width=cold?440:2048;
    const page=await browser.newPage({viewport:{width,height:cold?844:1124},locale:'en-GB',reducedMotion:'reduce'});
    page.setDefaultTimeout(20000);
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    try{
      await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
      await page.addInitScript({content:'('+installDesktopFixture.toString()+')();('+function(cold){
        if(window.top!==window)return;
        localStorage.setItem('tsugi-onboarding-complete-v1','true');localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('read'));
        localStorage.removeItem('tsugi-scancore-reviewed-source-hint-v1');
        const bridge=window.aiostreamsApp;bridge.nativeReaderRegistry=true;
        const repo='https://github.com/keiyoushi/extensions/raw/repo/index.pb',id='279282683217001983',pkg='eu.kanade.tachiyomi.extension.all.peppercarrot',home='https://www.peppercarrot.com';
        const marker={nativePageEvidence:'live-exact-scope',nativeScancoreScope:'peppercarrot-en-episode-1'};
        const state=window.__scancoreLaneFixture={requests:[],registered:cold,installed:cold,approved:cold,repoReviewCount:0,installCount:0,permissionReviewCount:0,catalogues:0};
        const listeners=new Set(),subscribe=bridge.subscribe.bind(bridge),send=bridge.send.bind(bridge);
        bridge.subscribe=listener=>{listeners.add(listener);const unsubscribe=subscribe(listener);return()=>{listeners.delete(listener);unsubscribe();}};
        const emit=(message,data,error=null)=>queueMicrotask(()=>{for(const listener of listeners)listener({type:'read-result',request:message.request,data,error});});
        const offer=()=>({pkgName:pkg,name:'Pepper&Carrot',lang:'all',versionName:'1.6.2',versionCodeLong:'106002',storeIndexUrl:repo,isInstalled:state.installed,isObsolete:false,admission:state.installed?'installed':'review-required',nativeRoutes:'pages',...marker});
        const source=()=>({id,name:'Pepper&Carrot',lang:'all',supportsLatest:false,nativePopularSupported:true,networkPolicyVerified:true,permissionRecordedForVersion:state.approved,extension:offer(),...marker});
        const scope={metadataOrigins:[home],mediaOrigins:[home],operations:['popular','details','pages','image'],capabilities:29};
        const permission=()=>({source:id,package:pkg,versionCodeLong:'106002',artifactSha256:'a'.repeat(64),catalogSha256:'b'.repeat(64),status:state.approved?'approved':'review-required',reason:null,available:{...scope,reviewableMedia:false},approved:state.approved?{...scope,dynamicMediaOrigins:[]}:null,networkPolicyVerified:state.approved});
        bridge.send=message=>{if(message.type!=='read-request')return send(message);const a=message.action;
          const take=['stores','add-store','extensions','install-extension','source-inventory','source-permissions','review-source-permissions','catalogue','global-catalogue','cover','scancore-cover'].includes(a.kind);if(!take||(a.kind==='cover'&&a.id!==11))return send(message);state.requests.push(a);
          if(a.kind==='stores')return emit(message,{nodes:state.registered?[{indexUrl:repo,name:'Keiyoushi'}]:[],totalCount:state.registered?1:0});
          if(a.kind==='add-store'){if(a.index!==repo)return emit(message,null,'Unsafe repository');state.repoReviewCount++;if(state.repoReviewCount>1)state.registered=true;return emit(message,{status:state.registered?'added':'cancelled'});}
          if(a.kind==='extensions'){if(!state.registered||a.store!==repo||a.reviewedOnly!==true||a.installed!==undefined)return emit(message,{nodes:[],totalCount:0});return emit(message,{nodes:[offer(),{...offer(),pkgName:'org.tsugi.fixture.unverified',name:'Unverified fixture',nativePageEvidence:'authored-fixture'},{...offer(),versionCodeLong:'106003',name:'Wrong version'}],totalCount:3});}
          if(a.kind==='install-extension'){if(a.package!==pkg||!state.registered)return emit(message,null,'Wrong package');state.installCount++;if(state.installCount===1)return emit(message,{status:'cancelled'});state.installed=true;return emit(message,{status:'installed',action:'install',package:pkg,versionName:'1.6.2',versionCodeLong:'106002'});}
          if(a.kind==='source-inventory'){const unrelated={id:'12345',name:'Legacy source',lang:'en',supportsLatest:true};const nodes=state.installed?[source(),unrelated]:[unrelated];return emit(message,{nodes,totalCount:nodes.length,complete:true});}
          if(a.kind==='source-permissions')return emit(message,a.source===id?permission():null,a.source===id?null:'Wrong source');
          if(a.kind==='review-source-permissions'){if(a.source!==id)return emit(message,null,'Wrong source');state.permissionReviewCount++;if(state.permissionReviewCount===1)return emit(message,{status:'cancelled'});state.approved=true;return emit(message,permission());}
          if(a.kind==='catalogue'){if(a.source!==id||a.mode!=='popular'||a.page!==1||!state.approved)return emit(message,null,'Refused unauthorised catalogue');state.catalogues++;return emit(message,{mangas:[{id:11,sourceId:id,title:'Pepper&Carrot',inLibrary:false,thumbnailUrl:null,scancoreCover:null}],hasNextPage:false});}
          return emit(message,null,'Unexpected generic source access');
        };
      }.toString()+')('+JSON.stringify(cold)+');'});
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      await page.getByText('Tsugi Original Fixture',{exact:true}).last().waitFor();
      const nav=page.getByRole('navigation',{name:'Reading sections'});
      if(!cold){
        await nav.getByRole('button',{name:'Extensions',exact:true}).click();
        await page.locator('[data-provider="scancore"]').click();
        const lane=page.locator('[data-ui="scancore-source-directory"]');
        const add=lane.getByRole('button',{name:'Add Keiyoushi repository',exact:true});
        await add.waitFor();assert.equal(await lane.getByRole('button',{name:'Install',exact:true}).count(),0);
        await add.click();await page.waitForFunction(()=>window.__scancoreLaneFixture.repoReviewCount===1);
        await add.click();
        const row=lane.locator('[data-native-scancore-scope="peppercarrot-en-episode-1"]');await row.waitFor();assert.equal(await row.count(),1);
        assert.equal(await lane.getByText('Unverified fixture',{exact:true}).count(),0);assert.equal(await lane.getByText('Wrong version',{exact:true}).count(),0);
        const install=row.getByRole('button',{name:'Install',exact:true});await install.click();await page.waitForFunction(()=>window.__scancoreLaneFixture.installCount===1);
        await install.click();await row.getByRole('button',{name:'Open source',exact:true}).click();
        const dialog=page.getByRole('dialog',{name:'Network permissions'});await dialog.waitFor();
        const review=dialog.getByRole('button',{name:'Review network access',exact:true});await review.click();await dialog.getByText('Review cancelled.',{exact:true}).waitFor();
        assert.equal(await page.evaluate(()=>window.__scancoreLaneFixture.catalogues),0,'denied consent never starts source');
        await review.click();await page.waitForFunction(()=>window.__scancoreLaneFixture.approved===true);await dialog.getByRole('button',{name:'Close',exact:true}).click();
      }else{
        await nav.getByRole('button',{name:'Browse',exact:true}).click();
      }
      const saved=page.locator('[data-source-id="279282683217001983"]');await saved.waitFor();
      assert.equal(await page.locator('[data-source-id="12345"]').count(),0,'legacy row excluded from normal sources');
      assert.equal(await page.evaluate(()=>window.__scancoreLaneFixture.catalogues),0,'ordinary source inventory is metadata only');
      await saved.click();await page.getByText(/This source does not support search/).waitFor();
      await page.waitForFunction(()=>window.__scancoreLaneFixture.catalogues===1);
      assert.equal(await page.getByRole('textbox',{name:'Search manga',exact:true}).count(),0);
      const calls=await page.evaluate(()=>window.__scancoreLaneFixture.requests);
      assert.equal(calls.filter(a=>a.kind==='global-catalogue'||a.kind==='cover'||a.kind==='scancore-cover').length,0,'null native cover does not fall back or fetch');
      assert.equal(calls.filter(a=>a.kind==='catalogue').length,1);
      if(!cold){assert.equal(calls.filter(a=>a.kind==='add-store').length,2);assert.equal(calls.filter(a=>a.kind==='install-extension').length,2);assert.equal(calls.filter(a=>a.kind==='review-source-permissions').length,2);}
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
      assert.deepEqual(errors,[]);
      console.log(`PASS Scancore normal lane ${cold?'cold valid registry without hint':'fresh exact repository/install/consent denial+approval'} ${width}`);
    }finally{await page.close();}
  }
}
