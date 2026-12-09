import assert from 'node:assert/strict';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifyReadingNotebookBrowser({browser,origin,installDesktopFixture}) {
  const page=await browser.newPage({viewport:{width:390,height:820},locale:'en-GB',reducedMotion:'reduce'});
  page.setDefaultTimeout(22000);
  const outside=[];
  try {
    await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${installStremioFixture.toString()})();(${(function(){
      if(window.top!==window)return;
      localStorage.setItem('tsugi-remembered-watch-profile-v1','1');
      localStorage.setItem('tsugi-streaming-destination-v1','"home"');
      window.aiostreamsApp.novelSources=true;
      window.__stremioFixture.profiles[0].sources=[{sourceId:102,enabled:true,manifest:{id:'fixture.102',name:'Fixture stream',version:'1.0.0',resources:['stream'],configurable:false,configurationRequired:false,p2p:false,adult:false,catalogs:[]}}];
      window.__stremioFixture.profiles[0].history=[{updatedAt:1760000000000,progress:{mediaType:'series',itemId:'tt10001',videoId:'tt10001:2:7',title:'Resume exact episode',episodeTitle:'Seventh episode',positionMs:35000,durationMs:120000,completed:false}}];
      const current={id:'a'.repeat(32),title:'Resume exact novel',edition:'Original novel',status:'reading',volume:1,chapter:4,bookId:null,updatedAt:100};
      const source={sourceKey:'fixture:removed',sourceOrigin:'https://fiction.example',digest:'f'.repeat(64),name:'Removed fixture source'};
      localStorage.setItem('tsugi-light-novels-v1',JSON.stringify({version:1,entries:[current]}));
      localStorage.setItem('tsugi-lnreader-shelf-links-v1',JSON.stringify([[current.id,{sourceKey:source.sourceKey,novel:{name:'Same title',path:'/novel/1'},chapter:'/novel/1/chapter-4',chapterName:'Exact chapter 4',paragraph:1}]]));
      window.__resumeOfflineSource=source;
    }).toString()})();`});
    await page.route('**/*',r=>{if(new URL(r.request().url()).origin===origin)return r.continue();outside.push(new URL(r.request().url()).hostname);return r.abort();});
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    await page.evaluate(async()=>{
      const source=window.__resumeOfflineSource;
      const db=await new Promise((resolve,reject)=>{
        const req=indexedDB.open('tsugi-lnreader-offline-v1',1);
        req.onupgradeneeded=()=>{req.result.createObjectStore('chapters',{keyPath:'id'});req.result.createObjectStore('text');};
        req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
      });
      try{
        const tx=db.transaction(['chapters','text'],'readwrite');
        const done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=tx.onabort=()=>reject(tx.error);});
        for(const [edition,name,paragraph] of [['1','Exact chapter 4',12],['2','Wrong edition chapter',2]]){
          const novel={name:'Same title',path:'/novel/'+edition},chapter={name,path:novel.path+'/chapter-4'};
          const id=JSON.stringify([source.sourceKey,source.digest,source.sourceOrigin+novel.path,source.sourceOrigin+chapter.path]);
          const text=Array.from({length:36},(_,index)=>`${name} §${index}. ${'Independent fixture paragraph. '.repeat(22)}`);
          tx.objectStore('chapters').put({id,source,novel,chapter,bytes:32000,savedAt:150,paragraph});
          tx.objectStore('text').put(text,id);
        }
        await done;
      }finally{db.close();}
    });
    const landing=page.locator('[data-page="desktop-landing"]');
    const dialog=page.getByRole('dialog',{name:'Up next',exact:true});
    await landing.getByRole('button',{name:'Up next: Resume exact novel',exact:true}).waitFor();
    const open=()=>landing.locator('.tsugi-world-toolbar').getByRole('button',{name:'Up next',exact:true}).click();
    await open();
    const novel=dialog.locator('article').filter({has:page.getByRole('heading',{name:'Resume exact novel',exact:true})});
    await novel.getByRole('button',{name:'Read offline',exact:true}).click();
    const reader=page.locator('.tsugi-lnreader-reading');
    await reader.getByRole('heading',{name:'Exact chapter 4',exact:true}).waitFor();
    await page.waitForFunction(()=>{
      const p=document.querySelector('.tsugi-lnreader-reading [data-paragraph="12"]');
      const earlier=document.querySelector('.tsugi-lnreader-reading [data-paragraph="1"]');
      const top=document.querySelector('.novel-desk-scroll')?.getBoundingClientRect().top??0;
      return p&&earlier&&p.getBoundingClientRect().top>=top-10&&p.getBoundingClientRect().top<top+280&&earlier.getBoundingClientRect().bottom<top;
    });
    assert.ok(!outside.includes('fiction.example'),'no reads from the disconnected novel provider');
    const select=()=>reader.locator('[data-paragraph="12"]').evaluate(node=>{
      const range=document.createRange();range.setStart(node.firstChild,0);range.setEnd(node.firstChild,18);
      const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
    });
    const notes=page.getByRole('dialog',{name:'Reading notes',exact:true});
    const desk=page.locator('[data-ui="reader-desk"]');
    const openNotes=async()=>{
      const contents=desk.locator('.rd-topbar').getByRole('button',{name:'Contents',exact:true});
      if(await contents.getAttribute('aria-expanded')!=='true')await contents.click();
      const sidebar=desk.getByRole('complementary',{name:'Book navigation',exact:true});
      await sidebar.getByRole('button',{name:'Notes and highlights',exact:true}).click();
      await sidebar.getByRole('button',{name:'Open notebook',exact:true}).click();
    };
    await select();
    await openNotes();
    await notes.getByRole('textbox',{name:'Note (optional)',exact:true}).fill('Keep this passage');
    await notes.getByRole('button',{name:'Save',exact:true}).click();
    await notes.getByText('Keep this passage',{exact:true}).waitFor();
    await notes.getByRole('button',{name:'Go to passage',exact:true}).waitFor();
    assert.equal(await notes.evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
    const exported=page.waitForEvent('download');
    await notes.getByRole('button',{name:'Export notes for this title',exact:true}).click();
    assert.equal((await exported).suggestedFilename(),'tsugi-reading-notes.json');
    await notes.getByRole('button',{name:'Done',exact:true}).click();
    await page.waitForFunction(()=>CSS.highlights.has('tsugi-reading-note'));
    await page.reload({waitUntil:'domcontentloaded'});
    await open();
    await novel.getByRole('button',{name:'Read offline',exact:true}).click();
    await reader.getByRole('heading',{name:'Exact chapter 4',exact:true}).waitFor();
    await openNotes();
    await notes.getByText('Keep this passage',{exact:true}).waitFor();
    await notes.getByRole('button',{name:'Edit',exact:true}).click();
    await notes.getByRole('textbox',{name:'Note (optional)',exact:true}).fill('Revised on reload');
    await notes.getByRole('button',{name:'Save',exact:true}).click();
    await notes.getByText('Revised on reload',{exact:true}).waitFor();
    assert.ok(!outside.includes('fiction.example'));
    console.log('PASS: offline novel selection, note editing, exact highlight, export, and reload at 390px.');
  }finally{await page.close();}
}
