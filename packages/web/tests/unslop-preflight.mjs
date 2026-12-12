import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { verifyMusicDiscoverEntryBrowser } from './music-discover-entry-browser.mjs';
import { verifyReaderHeroBrowser, verifyReaderResumeBrowser, verifyReaderReturnScrollBrowser } from './reader-resume-browser.mjs';
import { verifyWatchCustomPosterBrowser } from './watch-custom-poster-browser.mjs';
import { verifyWatchWindowChromeBrowser } from './watch-window-chrome-browser.mjs';

const fixture=await readFile(new URL('./reader-browser-smoke.mjs',import.meta.url),'utf8');
const start=fixture.indexOf('  function installDesktopFixture(');
const end=fixture.indexOf('  // Each verifier owns',start);
if(start<0||end<=start)throw new Error('Can’t locate the standard desktop browser fixture');
const installDesktopFixture=eval('('+fixture.slice(start,end)+')');
const {chromium}=await import(pathToFileURL(process.env.TSUGI_READER_PLAYWRIGHT).href);
const nativeLaunch=await chromium.launch({headless:true});
const browser={
  newPage:(opts={})=>nativeLaunch.newPage({locale:'en-GB',...opts}),
  newContext:(opts={})=>nativeLaunch.newContext({locale:'en-GB',...opts}),
};
const config={browser,origin:'http://127.0.0.1:4179',installDesktopFixture,screenshotDir:process.env.TSUGI_DESIGN_SCREENSHOTS};
try{
  switch(process.env.TSUGI_GATE_SURFACE){
    case 'music': await verifyMusicDiscoverEntryBrowser(config); break;
    case 'manga':
      await verifyReaderHeroBrowser(config);
      await verifyReaderResumeBrowser(config);
      await verifyReaderReturnScrollBrowser(config);
      break;
    case 'watch':
      await verifyWatchWindowChromeBrowser(config);
      await verifyWatchCustomPosterBrowser(config);
      break;
    default: throw new Error('Missing preflight surface');
  }
  console.log('PASS exact staged candidate:',process.env.TSUGI_GATE_SURFACE);
}finally{await nativeLaunch.close();}
