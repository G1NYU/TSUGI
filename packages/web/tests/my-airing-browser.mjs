import assert from 'node:assert/strict';
import { installStremioFixture } from './stremio-addons-browser.mjs';

export async function verifyMyAiringBrowser({browser,origin,installDesktopFixture}) {
  const page=await browser.newPage({viewport:{width:1024,height:900},locale:'en-GB',timezoneId:'Europe/Brussels',reducedMotion:'reduce'});
  page.setDefaultTimeout(20_000);
  const title='Airing fixture';
  const base={mal_id:49403,title,type:'TV',rating:'PG-13 - Teens 13 or older',year:2026,airing:true,broadcast:{day:'Sundays',time:'00:30',timezone:'Asia/Tokyo'}};
  const calls=[];
  try {
    await page.addInitScript({content:`(${installDesktopFixture.toString()})();(${installStremioFixture.toString()})();
      localStorage.setItem('tsugi-startup-area-v1',JSON.stringify('video'));
      localStorage.setItem('tsugi-remembered-watch-profile-v1','1');
      localStorage.setItem('tsugi-streaming-destination-v1',JSON.stringify('anime'));
    `});
    await page.route('**/*',route=>{
      const url=new URL(route.request().url()),headers={'access-control-allow-origin':'*'};
      if(url.origin===origin)return route.continue();
      if(url.hostname==='api.tenrai.org'){
        const day=url.searchParams.get('filter');
        if(url.pathname.endsWith('/schedules'))calls.push(day);
        return route.fulfill({headers,json:{data:day==='sunday'?[base,{...base,mal_id:58514,title:'Other fixture'}]:[],pagination:{has_next_page:false}}});
      }
      return route.abort();
    });
    async function enter(){
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      const anime=page.getByRole('navigation',{name:'Anime Hub sections'});
      await anime.getByRole('button',{name:'Schedule',exact:true}).click();
      const section=page.locator('[data-ui="anime-public-discovery"]').filter({has:page.getByRole('heading',{name:'Airing schedule',exact:true})});
      await section.getByRole('combobox',{name:'Broadcast day'}).selectOption('sunday');
      await section.getByRole('button',{name:title,exact:true}).waitFor();
      return section;
    }
    const schedule=await enter();
    await schedule.getByRole('button',{name:'Follow '+title,exact:true}).click();
    const before=calls.length;
    await schedule.getByRole('button',{name:'My Airing',exact:true}).click();
    const rows=schedule.locator('[data-ui="anime-schedule-rows"]');
    assert.equal(await rows.getByRole('button',{name:'Other fixture',exact:true}).count(),0);
    assert.match(await rows.textContent(),/Sat.*(?:16|17):30/);
    assert.equal(calls.length,before,'following view is an in-memory filter, not another request');
    await page.setViewportSize({width:390,height:900});
    assert.ok(await rows.evaluate(node=>node.scrollWidth<=node.clientWidth+1),'following fits a compact viewport');
    const reloaded=await enter();
    await reloaded.getByRole('button',{name:'My Airing',exact:true}).click();
    await reloaded.getByRole('button',{name:'Unfollow '+title,exact:true}).click();
    await reloaded.getByText('Follow a show in All broadcasts to see it here.',{exact:true}).waitFor();
    assert.ok(await page.evaluate(()=>!window.__stremioFixture.calls.some(c=>c.action?.kind==='watch-record'||c.action?.kind==='watch-complete')));
    console.log('PASS: My Airing persists exact follows, filters without requests and labels local day without touching progress.');
  }finally{await page.close();}
}
