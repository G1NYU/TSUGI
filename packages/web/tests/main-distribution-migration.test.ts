import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../src/lib/hosts/shell/bridge',()=>({appBridge:vi.fn(),ask:vi.fn()}));
vi.mock('@lingui/core/macro',()=>({t:(strings:TemplateStringsArray)=>strings.join('')}));

afterEach(()=>{
  vi.unstubAllGlobals();
  vi.resetModules();
});

function fixtureStorage(seed:Record<string,string>) {
  const values=new Map(Object.entries(seed));
  const localStorage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)};
  vi.stubGlobal('localStorage',localStorage);
  return values;
}

describe('main TSUGI distribution with Kai renderer',()=>{
  it('limits the migration notice to the original installed v1.1.0 and not later versions or Kai',async()=>{
    vi.stubGlobal('__TSUGI_KAI__',true);
    vi.stubGlobal('__TSUGI_MAIN_DISTRIBUTION__',true);
    const bridge=await import('../src/lib/hosts/shell/bridge');
    const appBridge=vi.mocked(bridge.appBridge);
    const {isOfficialMigrationBuild}=await import('../src/lib/migration-notice');
    appBridge.mockReturnValue({platform:'windows',tsugiReleaseCheck:true,tsugiInstalledVersion:'v1.1.0'} as ReturnType<typeof bridge.appBridge>);
    expect(isOfficialMigrationBuild()).toBe(true);
    appBridge.mockReturnValue({platform:'windows',tsugiReleaseCheck:true,tsugiInstalledVersion:'1.1.1'} as ReturnType<typeof bridge.appBridge>);
    expect(isOfficialMigrationBuild()).toBe(false);
    vi.stubGlobal('__TSUGI_MAIN_DISTRIBUTION__',false);
    vi.resetModules();
    const separate=await import('../src/lib/migration-notice');
    expect(separate.isOfficialMigrationBuild()).toBe(false);
  });

  it('keeps Kai UI while accepting links and assets only for the original updater channel',async()=>{
    vi.stubGlobal('__TSUGI_KAI__',true);
    vi.stubGlobal('__TSUGI_MAIN_DISTRIBUTION__',true);
    const edition=await import('../src/lib/edition');
    expect(edition.kaiEdition).toBe(true);
    expect(edition.mainDistribution).toBe(true);
    expect(edition.kaiDistribution).toBe(false);
    const { initialDesktopArea, moviesEntryArea }=await import('../src/lib/desktop-area');
    expect(initialDesktopArea(true,false,true,'auto','home',true)).toBe('video');
    expect(initialDesktopArea(true,true,true,'auto','anime',true)).toBe('video');
    expect(moviesEntryArea(true,true,'home')).toBe('video');
    for(const startup of ['music','read','vault','welcome'] as const)expect(initialDesktopArea(true,true,true,startup,'home',true)).toBe(startup);
    const {parseTsugiRelease,tsugiReleasePage,safeTsugiReleaseNotesLink}=await import('../src/lib/hosts/shell/tsugi-release');
    const meta={latestTag:'v1.1.0',latestCommit:'a'.repeat(40),currentCommit:'b'.repeat(40),status:'newer-release',currentVersion:'1.0.8',packageBytes:1000,sha256:'c'.repeat(64),notes:'Official upgrade',canDownload:true};
    expect(tsugiReleasePage(parseTsugiRelease({...meta,packageName:'Tsugi-windows-x64-setup.exe'}))).toBe('https://github.com/G1NYU/TSUGI/releases/tag/v1.1.0');
    expect(()=>parseTsugiRelease({...meta,packageName:'Tsugi-Kai-windows-x64-setup.exe'})).toThrow('release-response');
    expect(safeTsugiReleaseNotesLink('https://github.com/G1NYU/TSUGI-KAI/releases/tag/v1.1.0')).toBe('');
    expect(safeTsugiReleaseNotesLink('https://github.com/G1NYU/TSUGI/releases/tag/v1.1.0')).toBe('https://github.com/G1NYU/TSUGI/releases/tag/v1.1.0');
  });
  it('preserves explicit v1.0.x player preferences in place and defaults a fresh profile to Frosted',async()=>{
    vi.stubGlobal('__TSUGI_KAI__',true);vi.stubGlobal('__TSUGI_MAIN_DISTRIBUTION__',true);
    const v=await import('../src/lib/music/player-visuals');
    const old={seekMotion:false,seekTheme:'dots',transportTheme:'classic',seekColor:'#334455',mascot:'off'};
    const values=fixtureStorage({[v.PLAYER_VISUALS_KEY]:JSON.stringify(old)});
    expect(v.readPlayerVisuals()).toEqual(old);
    expect(values.get(v.PLAYER_VISUALS_KEY)).toBe(JSON.stringify(old));
    expect(values.get(v.FROSTED_ROLLOUT_KEY)).toBe('true');
    expect(v.readPlayerVisuals()).toEqual(old);
    const fresh=fixtureStorage({});
    expect(v.readPlayerVisuals()).toMatchObject({surfaceTheme:'frosted',volumeTheme:'frosted',seekTheme:'frosted',transportTheme:'frosted'});
    expect(fresh.get(v.FROSTED_ROLLOUT_KEY)).toBe('true');
  });
});
