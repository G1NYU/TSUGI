/* Private authored-only actual host + TSUGI compiled renderer. The host
 * adapter receives all reader data/image actions. Unrelated desktop shell
 * startup uses the existing TSUGI test bootstrap. Not installed Windows app. */
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {createServer} from 'node:http';
import {readFileSync,statSync,createReadStream,mkdirSync,writeFileSync,openSync,writeSync,closeSync} from 'node:fs';
import {resolve,dirname,extname,join,relative,basename,parse} from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const here=dirname(fileURLToPath(import.meta.url));
const [scancoreSource,tsugiWeb,artifact,outDir]=process.argv.slice(2).map((v,i)=>i===2?v:resolve(v));
assert.ok(process.platform==='win32'&&artifact==='testext.jar');
const web=tsugiWeb,dist=join(web,'dist-standalone'),out=outDir;
// Failure-only trace, fixed phase names; keep cleanup separate so it cannot mask the stage.
const owned=/^TSUGI-SCANCORE-QA-[a-f0-9]{32}$/.test(basename(scancoreSource))&&dirname(scancoreSource)===parse(scancoreSource).root&&out===join(scancoreSource,'worker-evidence','browser');
function trace(name){
 let fd;
 if(owned)try{fd=openSync(join(scancoreSource,'worker-evidence',name),'wx');}catch{}
 return label=>{if(fd===undefined)return;try{writeSync(fd,label+'\n',null,'ascii');}catch{try{closeSync(fd);}catch{}fd=undefined;}};
}
const phase=trace('renderer-phases.txt'),cleanup=trace('renderer-cleanup-phases.txt');
phase('setup');
mkdirSync(out,{recursive:true});
const require=createRequire(join(web,'package.json'));const {chromium}=require('playwright');
phase('adapter-spawn');
const child=spawn(process.env.PYTHON??(process.platform==='win32'?'python':'python3'),['-u',join(here,'windows_host_adapter.py'),scancoreSource,artifact],{env:process.env,stdio:['pipe','pipe','inherit']});
const lines=createInterface({input:child.stdout}),pending=[],transcript=[];let readyResolve,doneResolve,doneReport;
const ready=new Promise(r=>readyResolve=r),done=new Promise(r=>doneResolve=r);
lines.on('line',line=>{if(line==='APP_READY')readyResolve();else if(line.startsWith('APP_REPLY ')){const p=pending.shift();assert.ok(p);p(JSON.parse(line.slice(10)));}else if(line.startsWith('APP_DONE ')){doneReport=JSON.parse(line.slice(9));doneResolve();}});
const exited=new Promise((r,j)=>child.once('exit',code=>{if(owned&&Number.isSafeInteger(code)&&code>=-2147483648&&code<=4294967295)try{writeFileSync(join(scancoreSource,'worker-evidence','adapter-exit.txt'),String(code)+'\n',{flag:'wx',encoding:'ascii'});}catch{};code===0?r():j(Error('host adapter exit '+code));}));
let back=Promise.resolve();function command(q){const task=back.then(()=>new Promise((res,rej)=>{const timeout=setTimeout(()=>rej(Error('actual upstream host IPC timeout')),30000);pending.push(v=>{clearTimeout(timeout);transcript.push({q,result:v.ok?{...v.value,bytes:v.value.bytes?'native-bytes':undefined}:v});res(v);});child.stdin.write(JSON.stringify(q)+'\n');}));back=task.catch(()=>{});return task;}
const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2'};
const server=createServer(async(req,res)=>{try{
 const path=new URL(req.url,'http://127.0.0.1').pathname;
 if(/^\/__tsugi_read\/page\/\d+$/.test(path)){const x=await command({image:path});if(!x.ok){res.writeHead(404).end();return;}
 const body=Buffer.from(x.value.bytes);assert.equal(createHash('sha256').update(body).digest('hex'),x.value.sha);res.writeHead(200,{'content-type':x.value.mime,'cache-control':'no-store'});res.end(body);return;}
 const file=resolve(dist,'.'+(path==='/'?'/index.html':path));assert.ok(!relative(dist,file).startsWith('..'));if(!statSync(file).isFile())throw Error('not file');res.writeHead(200,{'content-type':mime[extname(file)]??'application/octet-stream'});createReadStream(file).pipe(res);
 }catch{res.writeHead(404).end();}});
let browser,page;let browserReceipt;
try{
 phase('await-adapter');await Promise.race([ready,exited.then(()=>{throw Error('native host exited before ready')}),new Promise((_,reject)=>{const t=setTimeout(()=>reject(Error('native host readiness timeout')),90000);t.unref();})]);
 phase('listen');await new Promise((r,j)=>server.listen(0,'127.0.0.1',r).once('error',j));const origin='http://127.0.0.1:'+server.address().port;
 phase('bootstrap');const fixtureFile=readFileSync(join(web,'tests/reader-browser-smoke.mjs'),'utf8');
 const start=fixtureFile.indexOf('  function installDesktopFixture(');const end=fixtureFile.indexOf('\n  }\n',start)+4;
 assert.ok(start>=0&&end>start);let base=fixtureFile.slice(start,end);
 const needle="        const a = message.action;\n        state.requests.push";
 assert.ok(base.includes(needle));base=base.replace(needle,"        const a = message.action;\n        if(['sources','source-inventory','catalogue','global-catalogue','library','library-page','manga','cached-manga','history','updates','cover','chapter','page','progress','close-chapter'].includes(a.kind)){window.actualScancoreHost(a).then(r=>emit({type:'read-result',request:message.request,data:r.ok?r.value:null,error:r.ok?null:r.error}));return;}\n        state.requests.push");
 phase('chromium-launch');browser=await chromium.launch({headless:true,...(process.env.CHROME_BINARY?{executablePath:process.env.CHROME_BINARY}:{}),args:['--disable-dev-shm-usage','--disable-crash-reporter','--disable-breakpad','--disable-background-networking']});
 phase('page-create');page=await browser.newPage({viewport:{width:1440,height:940},locale:'en-GB',reducedMotion:'reduce'});page.setDefaultTimeout(20000);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.exposeFunction('actualScancoreHost',command);
 await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
 await page.addInitScript({content:'('+base+')();localStorage.setItem("tsugi-onboarding-complete-v1","true");localStorage.setItem("tsugi-startup-area-v1",JSON.stringify("read"));localStorage.setItem("tsugi-reader-preferences",JSON.stringify({mode:"single",rtl:false,resume:true}));window.__readerFixture.installed=true;'});
 phase('navigate');await page.goto(origin,{waitUntil:'domcontentloaded'});
 const read=page.locator('[data-page="read"]'),reader=page.locator('.tsugi-chapter-reader');
 // The initial fixture library row is projected from the actual source search
 // response by the adapter, never a fake catalogued manga or mocked image.
 phase('cover');const title=read.getByRole('button',{name:/Fixture One/}).first();await title.waitFor();
 const cover=title.locator('img').first();await cover.waitFor();
 await page.waitForFunction(()=>[...document.querySelectorAll('[data-page="read"] button img')].some(x=>x.complete&&x.naturalWidth===16&&x.naturalHeight===16));
 const coverPixels=await cover.evaluate(img=>{const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;c.getContext('2d').drawImage(img,0,0);return [...c.getContext('2d').getImageData(0,0,c.width,c.height).data];});
 const coverHash=createHash('sha256').update(Buffer.from(coverPixels)).digest('hex');assert.equal(coverHash,'74d80ddfd1452ebde48fb00c3b51d32df0e70491ab30ba8b4b03b6d7e65d09c6');
 await page.screenshot({path:join(out,artifact+'-cover.png')});
 phase('series');await title.click();
 let chapter=read.locator('.tsugi-chapter-row').filter({hasText:'Chapter 2'});
 phase('chapter');await chapter.click();await reader.waitFor();
 const rgba=['d0612675ab4899b8339fce04e6c6d7139231bcfceb4b1dfa395d46f171a95e03','e5907155047697ec178f3205920a8ac523e883b3080ad835286c528f2ff42e5d','ae777560ec281b70b65563b6b6a80fa46dbfbf1409fdda92241efc2aa213dd91'],digests=[];
 async function verifyPage(index,suffix=''){
   const image=page.locator('[data-reader-page="'+index+'"] img');await image.waitFor();
   await page.waitForFunction(i=>[...document.querySelectorAll('[data-reader-page="'+i+'"] img')].some(x=>x.complete&&x.naturalWidth===16&&x.naturalHeight===24&&x.getBoundingClientRect().width>0&&x.getBoundingClientRect().height>0&&x.getBoundingClientRect().bottom>0&&x.getBoundingClientRect().top<innerHeight),index);
   const pixels=await image.evaluate(img=>{const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;c.getContext('2d').drawImage(img,0,0);return [...c.getContext('2d').getImageData(0,0,c.width,c.height).data];});
   const hash=createHash('sha256').update(Buffer.from(pixels)).digest('hex');assert.equal(hash,rgba[index]);digests.push(hash);
   await page.screenshot({path:join(out,artifact+'-page-'+index+suffix+'.png')});
 }
 phase('first');await verifyPage(0);await page.getByRole('button',{name:'Next page',exact:true}).click();phase('middle');await verifyPage(1);
 await page.getByRole('button',{name:'Chapters',exact:true}).click();await chapter.waitFor();
 phase('progress');let saved=transcript.filter(x=>x.q.kind==='progress'&&x.result.chapter?.lastPageRead===1).at(-1);assert.ok(saved);assert.equal(saved.result.chapter.isRead,false);
 let close=transcript.filter(x=>x.q.kind==='close-chapter'&&x.result.closed).at(-1);assert.ok(close);
 assert.equal((await command({kind:'page',chapterId:11,index:1})).ok,false);
 const expired=transcript.filter(x=>x.q.kind==='page'&&x.result.path).at(-1).result.path;assert.equal((await command({image:expired})).ok,false);
 phase('reopen');await chapter.click();await verifyPage(1,'-reopen');assert.equal(digests[1],digests[2]);await page.getByRole('button',{name:'Next page',exact:true}).click();phase('last');await verifyPage(2);
 await page.getByRole('button',{name:'Chapters',exact:true}).click();await chapter.waitFor();
 phase('assert-renderer');assert.deepEqual(errors,[]);
 assert.ok(transcript.some(x=>x.q.kind==='page'&&x.q.index===2&&x.result.path));
 browserReceipt={coverPixelDigest:coverHash,exactCoverDecoded:true,pixelDigests:digests,allThreePages:true,resumeSameMiddle:true,stalePageRejectedWhileClosed:true,expiredImageRejected:true,exactOriginalPixelMatch:true,adapter:'actual Scancore host; native byte output then TSUGI image transfer; unrelated shell bootstrap only',installedWindowsDesktop:false};
 console.log('ACTUAL_RENDERER_BROWSER',JSON.stringify(browserReceipt));
 phase('page-close');await page.close();
} finally {cleanup('browser-close');if(browser)await browser.close();cleanup('server-close');server.close();cleanup('adapter-eof');child.stdin.end();cleanup('adapter-wait');await Promise.race([done,exited]);await exited;cleanup('adapter-exited');}
phase('final-receipt');assert.ok(browserReceipt&&doneReport?.nativeWorkerExitedCleanly);
phase('report-write');writeFileSync(join(out,artifact+'-receipt.json'),JSON.stringify({browser:browserReceipt,host:doneReport},null,2));
console.log('NATIVE_APP_DONE',JSON.stringify(doneReport));
