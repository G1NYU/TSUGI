import assert from 'node:assert/strict';
import { installStremioFixture } from './stremio-addons-browser.mjs';

// Synthetic catalogue and native protocol witness. No tracker, news server or protected media accessed.
export async function verifyAioNativeStreamEngineBrowser({browser,origin,installDesktopFixture}) {
  const itemId='a1110100000012d687ffffffff000000', userId='c0ffee00112233445566778899001122';
  const base=origin+'/__engine_fixture';
  const movie={Id:itemId,Type:'Movie',Name:'Original stream fixture',RunTimeTicks:1200000000,MediaType:'Video',UserData:{Played:false},ImageTags:{}};
  const source=id=>({Id:id,Path:base+'/fixture-'+id+'.mp4',Protocol:'Http',SupportsDirectPlay:true,SupportsTranscoding:false,MediaStreams:[],RunTimeTicks:1200000000,Size:1000000000,aiostreams:{releaseGroup:'Fixture',filename:'original.mp4'}});
  for(const mode of ['disabled','torrent','usenet','ambiguous','adapter','wireguard-locked','probe','late-probe','parallel-engine','late-engine','leanback']){
    const page=await browser.newPage({viewport:{width:1440,height:900},locale:'en-GB',reducedMotion:'reduce'});
    page.setDefaultTimeout(40000);const requests=[],reports=[],errors=[];page.on('pageerror',err=>errors.push(err.message));
    const racing=['parallel-engine','late-engine'].includes(mode);
    const raceSources=['a','b','c'].map(k=>({...source(k),Path:'',aiostreams:{releaseGroup:'Fixture',filename:k+'.mp4',torrent:{infoHash:k.repeat(40),fileIdx:1,sources:[]}}}));
    const engineSource={...source('engine'),Path:'',aiostreams:{...source('engine').aiostreams,...(mode==='usenet'?{usenet:{nzbUrl:'https://example.test/fixture.nzb?token=synthetic',servers:['nntps://fixture:synthetic@example.test:563/2']}}:{torrent:{infoHash:'a'.repeat(40),fileIdx:1,sources:[]}})}};
    try{
      await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${installStremioFixture.toString()})(false);`});
      await page.addInitScript(({base,userId,mode})=>{
        const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value));
        put('aiostreams-web-servers',[{base,name:'Engine fixture',logo:null,lastUsed:1}]);put('aiostreams-web-server',base);
        put('jellyfin_credentials',{Servers:[{Id:'VOD fixture',ManualAddress:base,AccessToken:'fixture-token',UserId:userId,DateLastAccessed:1,LastConnectionMode:2}]});
        put('aiostreams-web-picked-user:'+base,userId);put('tsugi-onboarding-complete-v1',true);put('tsugi-startup-area-v1','video');put('tsugi-streaming-destination-v1','server');
        if(['torrent','ambiguous','adapter','wireguard-locked','parallel-engine','late-engine','leanback'].includes(mode))put('tsugi-stream-engine-torrent-v1',true);
        if(mode==='leanback')put('tsugi-tv-layout-v1',true);
        if(mode==='adapter'){put('tsugi-stream-engine-route-v1','adapter');put('tsugi-stream-engine-adapter-v1','Fixture network adapter');}
        if(mode==='wireguard-locked')put('tsugi-stream-engine-route-v1','wireguard');
        if(mode==='usenet')put('tsugi-stream-engine-usenet-v1',true);
        const host=window.aiostreamsApp,f=window.__stremioFixture,send=host.send.bind(host);host.streamEngine=true;host.miniPlayer=true;
        const proof=window.__engineProof={opens:[],settings:[],loads:[],closed:[],probes:[],choices:[],layout:[]};
        const started=()=>{f.emitPlayer({type:'player-event',name:'start'});f.emitPlayer({type:'player-state',positionMs:12000,durationMs:120000,paused:false,buffering:false,volume:1,maxVolume:1,speed:1});f.emitPlayer({type:'player-event',name:'loaded'});f.emitPlayer({type:'player-event',name:'restart'});};
        host.send=m=>{
          if(m.type==='tv-layout'){proof.layout.push(m.enabled);return;}
          if(m.type==='engine-settings'){proof.settings.push(m);return;}
          if(m.type==='stream-open'){proof.opens.push(m);
            if(['parallel-engine','late-engine'].includes(mode)){
              const file=m.torrent.filename;
              const ready=()=>f.emitPlayer({type:'stream-ready',id:m.id,url:'http://127.0.0.1:25252/s/'+m.id+'/'+file});
              if(file==='a.mp4'){if(mode==='late-engine')setTimeout(ready,10500);}
              else if(mode==='late-engine')setTimeout(ready,5000);
              else if(file==='c.mp4')setTimeout(ready,100);
              else setTimeout(ready,5000);
              return;
            }
            queueMicrotask(()=>{
            if(mode==='wireguard-locked')f.emitPlayer({type:'stream-failed',id:m.id,reason:'fixture locked'});
            else if(mode==='ambiguous')f.emitPlayer({type:'stream-files',id:m.id,files:[{selector:'1',name:'one.mp4',size:1},{selector:'2',name:'two.mp4',size:2}]});
            else f.emitPlayer({type:'stream-ready',id:m.id,url:'http://127.0.0.1:25252/s/opaque/original.mp4'});
          });return;}
          if(m.type==='stream-close'){proof.closed.push(m.id);return;}
          if(m.type==='stream-choose'){proof.choices.push(m);return;}
          if(m.type==='stream-stats')return;
          if(m.type==='engine-probe'){proof.probes.push(m.url);const second=m.url.includes('fixture-c');setTimeout(()=>f.emitPlayer({type:'engine-probed',request:m.request,status:206,size:second?1000000000:100,error:null}),mode==='late-probe'?5000:100);return;}
          if(m.type==='player-load'&&!m.external){proof.loads.push(m.url);if(m.url.includes('fixture-a')&&['probe','late-probe'].includes(mode)){if(mode==='late-probe')setTimeout(started,10000);return;}queueMicrotask(started);return;}
          if(m.type==='player-stop')return;
          return send(m);
        };
      },{base,userId,mode});
      await page.routeWebSocket(u=>u.pathname.startsWith('/__engine_fixture/'),()=>{});
      await page.route('**/*',async route=>{
        const u=new URL(route.request().url());if(!u.href.startsWith(base+'/'))return u.origin===origin?route.continue():route.abort();
        const path=u.pathname.slice('/__engine_fixture'.length);const body=route.request().method()==='POST'?route.request().postDataJSON():null;
        const list=Items=>({Items,StartIndex:0,TotalRecordCount:Items.length});let json;
        if(path==='/Users/Me')json={Id:userId,Name:'Fixture',Configuration:{},Policy:{EnableUserPreferenceAccess:true}};
        else if(path==='/System/Info/Public')json={Id:'fixture',ServerName:'Fixture',aiostreams:{features:{versions:1,history:1}}};
        else if(path==='/UserViews')json=list([{Id:'m',Name:'Movies',CollectionType:'movies'}]);
        else if(path.endsWith('/PlaybackInfo')){requests.push(body);json={MediaSources:racing?raceSources:['probe','late-probe'].includes(mode)?['a','b','c'].map(source):[engineSource],PlaySessionId:'fixture'};}
        else if(path==='/Items'&&u.searchParams.get('Ids')===itemId)json=list([movie]);
        else if(path==='/Items/'+itemId)json=movie;
        else if(path.startsWith('/Sessions/')){reports.push(body);return route.fulfill({status:204});}
        else if(path.startsWith('/DisplayPreferences'))json={CustomPrefs:{}};
        else if(path==='/Sessions')json=[];
        else json=list([]);
        return route.fulfill({json,headers:{'cache-control':'no-store'}});
      });
      const probe=['probe','late-probe'].includes(mode);
      await page.goto(origin+'/#/play/'+itemId+'?source='+(probe||racing?'a':'engine')+(['disabled','ambiguous','wireguard-locked'].includes(mode)?'&exact=1':''),{waitUntil:'domcontentloaded'});
      const proof=()=>page.evaluate(()=>window.__engineProof);
      if(['disabled','ambiguous','wireguard-locked'].includes(mode)){
        await page.getByText(mode==='disabled'?'Enable the appropriate stream engine in player settings.':mode==='wireguard-locked'?'The selected network route or source is unavailable. Check the engine settings.':'This release has more than one file. Choose a version with an exact file.',{exact:false}).first().waitFor({timeout:15000});
        const p=await proof();if(mode==='wireguard-locked')assert.ok(p.settings.some(s=>s.vpn?.kind==='wireguard'&&s.vpn.config===''));assert.equal(p.opens.length,mode==='disabled'?0:1);assert.equal(p.loads.length,0);assert.equal(p.choices.length,0);assert.ok(mode!=='disabled'||!requests.some(r=>r.EnableTorrents||r.EnableUsenet));
      }else if(racing){
        await page.waitForFunction(()=>window.__engineProof.opens.length===3);
        if(mode==='parallel-engine'){
          await page.waitForFunction(()=>window.__engineProof.loads.some(url=>url.endsWith('/c.mp4')));
          const p=await proof(),winner=p.opens.find(m=>m.torrent.filename==='c.mp4');
          assert.equal(p.opens.length,3,'prepared winning stream reused without another open');
          assert.deepEqual(p.loads,['http://127.0.0.1:25252/s/'+winner.id+'/c.mp4']);
          assert.ok(p.closed.includes(p.opens[0].id)&&p.closed.includes(p.opens[1].id),'primary and unused alternative released');
          assert.ok(!p.closed.includes(winner.id));
        }else{
          await page.waitForFunction(()=>window.__engineProof.loads.some(url=>url.endsWith('/a.mp4')));
          await page.waitForTimeout(6000);
          const p=await proof();assert.equal(p.loads.length,1,'recovered original never replaced');
          assert.ok(p.closed.includes(p.opens[1].id)&&p.closed.includes(p.opens[2].id),'both speculative streams released');
        }
      }else if(probe){
        await page.waitForFunction(()=>window.__engineProof.probes.length===2);
        if(mode==='probe'){
          await page.waitForFunction(()=>window.__engineProof.loads.some(url=>url.includes('fixture-c')));
          const p=await proof();assert.equal(p.loads.some(url=>url.includes('fixture-b')),false,'short probe is not played');assert.equal(p.loads.length,2);
        }else{
          await page.waitForTimeout(6500);assert.equal((await proof()).loads.length,1,'already started playback never gets replaced by a late probe');
        }
      }else{
        const controls=page.locator('[data-ui=player-controls]:not([data-loading])');await controls.waitFor();const p=await proof();assert.deepEqual(p.loads,['http://127.0.0.1:25252/s/opaque/original.mp4']);assert.equal(p.opens.length,1);assert.ok(p.settings.some(s=>s.upload===0&&!s.incoming&&s[mode==='adapter'||mode==='leanback'?'torrent':mode]));if(mode==='adapter')assert.ok(p.settings.some(s=>s.vpn?.kind==='network'&&s.vpn.name==='Fixture network adapter'));
        assert.ok(requests.some(r=>r[mode==='torrent'||mode==='adapter'||mode==='leanback'?'EnableTorrents':'EnableUsenet']));assert.ok(!requests.some(r=>JSON.stringify(r).includes('synthetic@example.test')));
        if(mode==='torrent'||mode==='adapter'||mode==='leanback')assert.equal(p.opens[0].torrent.fileIdx,1);else assert.equal(p.opens[0].usenet.filename,'original.mp4');
        await page.goto(origin+'/#/');await page.waitForFunction(()=>window.__engineProof.closed.length>0);
      }
      assert.equal(await page.evaluate(()=>document.documentElement.hasAttribute('data-leanback')),mode==='leanback');assert.ok((await proof()).layout.includes(mode==='leanback'));
      assert.deepEqual(errors,[]);console.log('PASS native stream-engine protocol and lifecycle',mode);
    }catch(error){console.error("engine fixture diagnostic",mode,await page.evaluate(()=>({hash:location.hash,text:document.body.innerText.slice(0,1200),proof:window.__engineProof})),errors,requests.map(r=>({MediaSourceId:r.MediaSourceId,EnableTorrents:r.EnableTorrents,EnableUsenet:r.EnableUsenet})));throw error;}finally{await page.close();}
  }
}
