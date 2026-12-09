import React from 'react';
import { UpNext } from './up-next';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { FiArrowRight, FiCheck, FiClock, FiLayers, FiPlay, FiPlayCircle, FiUser } from 'react-icons/fi';
import { TsugiBrand, TsugiMediaIcon } from '@/components/tsugi-brand';
import { TsugiAppSettingsIcon } from '@/components/tsugi-icons';
import { isStartupArea, readStartupArea, saveStartupArea, useDesktopArea } from '@/lib/desktop-area';
import { storage } from '@/lib/storage';
import { completeIntroduction, FirstBootAppearance, hasCompletedIntroduction } from './first-boot-appearance';
import './worlds.css';
import { HomeContinueWatching } from './home-continue-watching';
import { TsugiReleaseShortcut } from '@/components/shell/tsugi-release-settings';
import { loadLightNovels } from '@/app/read/light-novel-library';
import { readNovelSourceLinks } from '@/app/read/lnreader-links';
import { exactNovelResume } from '@/app/read/novel-resume';
import { supportsNovelSources } from '@/app/read/lnreader-native';

type World = 'video' | 'music' | 'read' | 'vault';
type Preferences = { name: string; favorites: World[]; stillArtwork: boolean };
const key = 'tsugi-home-personalization-v1';
const ids: World[] = ['video', 'music', 'read', 'vault'];
const worldArtwork:Record<World,string>={video:'/design/launch/world-video-redesign.webp',music:'/design/launch/world-music-redesign.webp',read:'/design/launch/world-read-redesign.webp',vault:'/design/launch/world-vault-redesign.webp'};
function readPreferences(): Preferences {
  const saved = storage.get<Partial<Preferences>>(key);
  const favorites = saved?.favorites;
  return { name: typeof saved?.name === 'string' ? saved.name.slice(0, 28) : '',
    favorites: Array.isArray(favorites) ? ids.filter(id => favorites.includes(id)) : [...ids],
    stillArtwork: saved?.stillArtwork === true };
}

/** Distinct first launch, optional personalization, and returning home. */
export function DesktopLandingPage({ openVideo, openWatch, openMusic, openRead, openVault }: {
  openVideo(): void; openWatch?: (profileId?: number) => void; openMusic(): void; openRead?: () => void; openVault?: () => void;
}) {
  const desktopArea = useDesktopArea();
  // Home's compact cards may scroll the shared document a long way. Clear
  // that outgoing offset only after Home fades out; each workspace still
  // owns its own content scroll and in-workspace history.
  React.useLayoutEffect(() => () => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, []);
  const [upNextOpen, setUpNextOpen] = React.useState(false);
  const [novelPreview]=React.useState(()=>{
    if(!desktopArea?.openLightNovels||!supportsNovelSources())return undefined;
    try{
      const links=readNovelSourceLinks();
      return loadLightNovels(localStorage).entries.find(entry=>exactNovelResume(entry,links.get(entry.id)))?.title;
    }catch{return undefined;}
  });
  const [introRevisit, setIntroRevisit] = React.useState(0);
  const [introProfile, setIntroProfile] = React.useState<number>();
  const [welcome, setWelcome] = React.useState(() => !!openVault && !hasCompletedIntroduction());
  const [preferences, setPreferences] = React.useState(readPreferences);
  const [startup, setStartup] = React.useState(readStartupArea);
  const sections = [
    { id: 'video' as const, label: t({ id: 'Movies & TV', message: 'Movies & TV' }), detail: t`Movies, television and anime`, open: () => openWatch ? openWatch(introProfile) : openVideo() },
    { id: 'music' as const, label: t({ id: 'Music', message: 'Music' }), detail: t`Music and audio`, open: openMusic },
    ...(openRead ? [{ id: 'read' as const, label: t({ id: 'Read', message: 'Read' }), detail: t`Manga, ebooks and PDFs`, open: openRead }] : []),
    ...(openVault ? [{ id: 'vault' as const, label: t({ id: 'Vault', message: 'Vault' }), detail: t`Downloads, files and collections`, open: openVault }] : []),
  ];
  const worlds = welcome ? sections : [...sections].sort((a, b) => Number(preferences.favorites.includes(b.id)) - Number(preferences.favorites.includes(a.id)));
  const displayName = preferences.name.trim();
  const personalize = () => { setStartup(readStartupArea()); setIntroRevisit(value => value + 1); };
  const explore = () => { completeIntroduction(); setWelcome(false); };
  const enter = (open: () => void) => { if (welcome) explore(); open(); };
  function update(next: Preferences) { setPreferences(next); storage.set(key, next); }
  const personalization = <section className="tsugi-world-personalization" aria-label={t`Personalize your home`}>
    <label htmlFor="tsugi-home-name"><FiUser aria-hidden/><span><Trans>What should we call you?</Trans> <small><Trans>Optional</Trans></small></span></label>
    <input id="tsugi-home-name" className="tsugi-read-input" value={preferences.name} maxLength={28} placeholder={t`Your name`} onChange={event => update({ ...preferences, name: event.target.value })}/>
    <strong><FiLayers aria-hidden/><Trans>What would you like to see first?</Trans></strong>
    <div className="tsugi-world-choices">{sections.map(({ id, label }) => {
      const selected = preferences.favorites.includes(id);
      return <button key={id} type="button" aria-label={label} aria-pressed={selected} onClick={() => update({ ...preferences, favorites: selected ? preferences.favorites.filter(value => value !== id) : [...preferences.favorites, id] })}>
        <img src={worldArtwork[id]} alt="" decoding="async"/><TsugiMediaIcon area={id}/><span>{label}</span>{selected && <span className="tsugi-world-choice-check"><FiCheck aria-hidden/></span>}
      </button>;
    })}</div>
    <p><Trans>Favorites appear first in your home. Every available world stays accessible.</Trans></p>
    <label htmlFor="tsugi-home-start"><FiPlayCircle aria-hidden/><Trans>Start each visit in</Trans></label>
    <select id="tsugi-home-start" className="tsugi-read-input" value={startup} onChange={event => {
      const value = event.target.value;
      if (isStartupArea(value)) { saveStartupArea(value); setStartup(value); }
    }}>
      <option value="auto"><Trans>Automatic</Trans></option><option value="welcome"><Trans>Home hub</Trans></option>
      {sections.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
    </select>
    <label className="tsugi-world-motion"><input type="checkbox" checked={preferences.stillArtwork} onChange={event => update({ ...preferences, stillArtwork: event.target.checked })}/><Trans>Keep welcome artwork still</Trans></label>
    <p><Trans>Set up your streaming connections to watch movies and anime. Other services can be configured whenever you are ready.</Trans></p>
  </section>;
  return <main data-page="desktop-landing" data-view={welcome ? 'welcome' : 'home'} data-motion={preferences.stillArtwork ? 'still' : undefined} className="tsugi-landing tsugi-worlds">
    {openVault && <FirstBootAppearance manual revisit={introRevisit} onProfileSelected={setIntroProfile} onFinished={() => setWelcome(false)} appearanceExtra={personalization} stillArtwork={preferences.stillArtwork}/>}
    {desktopArea?.openResume && <UpNext open={upNextOpen} onClose={() => setUpNextOpen(false)}/>}
    <div className="tsugi-world-content">
      <section className="tsugi-world-hero" data-ui="tsugi-world-hero" style={{'--tsugi-world-hero-art':welcome ? "url('/design/launch/welcome-rain.webp')" : "url('/design/launch/home-ocean.jpg')"} as React.CSSProperties}>
        <img src={welcome ? '/design/launch/welcome-rain.webp' : '/design/launch/home-ocean.jpg'} alt="" decoding="async"/>
        <header className="tsugi-world-topbar">
          <div className="tsugi-world-brand"><TsugiBrand/><span className="tsugi-world-breadcrumb"><Trans>Your space</Trans> / <strong><Trans>Home</Trans></strong></span></div>
          <div className="tsugi-world-toolbar">
            {openVault && <button type="button" onClick={personalize}><FiPlay aria-hidden/><Trans id="Introduction">Introduction</Trans></button>}
            {desktopArea?.openResume && <button type="button" onClick={() => setUpNextOpen(true)}><FiClock aria-hidden/><Trans>Up next</Trans></button>}
            <TsugiReleaseShortcut/>{desktopArea && <button type="button" onClick={desktopArea.openSettings}><TsugiAppSettingsIcon /><Trans id="App settings">App settings</Trans></button>}
          </div>
        </header>
        <div className="tsugi-world-hero-copy">
          <span lang="ja" className="tsugi-world-eyebrow" aria-hidden="true">あなたの世界へ。</span>
          <h1>{displayName ? <Trans>Welcome, {displayName}.</Trans> : <Trans>Welcome to <em>Tsugi.</em></Trans>}</h1>
          <p><Trans>Make yourself at home.</Trans></p>
          {openVault && <div className="tsugi-world-actions"><button type="button" className="tsugi-world-primary" onClick={personalize}><Trans>Make it yours</Trans><FiArrowRight aria-hidden/></button>{welcome && <button type="button" className="tsugi-world-secondary" onClick={explore}><Trans>Explore first</Trans></button>}</div>}
        </div>
      </section>
      <div className="tsugi-world-heading"><h2><Trans>Where will you go first?</Trans></h2><p><Trans>Every world is already open to you.</Trans></p></div>
      <nav className="tsugi-world-grid" aria-label={t({ id: 'Media sections', message: 'Media sections' })}>
        {worlds.map(({ id, label, detail, open }) => <button key={id} type="button" className="tsugi-world-card" data-world={id} aria-label={label} onClick={() => enter(open)}>
          <img src={worldArtwork[id]} alt="" decoding="async"/>
          <span className="tsugi-world-card-top"><TsugiMediaIcon area={id}/></span>
          <span className="tsugi-world-card-copy"><span className="tsugi-world-card-title">{label.split(/(&)/).map((part,index)=>part==='&'?<span className="tsugi-world-title-symbol" key={index}>&amp;</span>:part)}</span><span className="tsugi-world-detail">{detail}</span></span><span className="tsugi-world-card-arrow"><FiArrowRight aria-hidden/></span>
        </button>)}
      </nav>
      {!welcome && openVault && <div className="tsugi-world-bottom">
        <HomeContinueWatching profileId={introProfile} open={id => id!==undefined&&desktopArea?.openWatchPane ? desktopArea.openWatchPane('continue',id) : openWatch ? openWatch(introProfile) : openVideo()}/>
        <section className="tsugi-world-discovery" style={{'--tsugi-discovery-art':"url('/design/launch/world-hero.webp')"} as React.CSSProperties}><div><span className="tsugi-world-eyebrow"><Trans>Your next discovery</Trans></span><h2><Trans>Bring your library together.</Trans></h2><p><Trans>Collect files, links and downloads in the Vault, or pick up a story where you left off.</Trans></p></div><div className="tsugi-world-actions"><button type="button" className="tsugi-world-primary" onClick={() => enter(openVault)}><Trans>Manage downloads</Trans><FiArrowRight aria-hidden/></button>{desktopArea?.openResume&&novelPreview&&<button type="button" className="tsugi-world-quiet tsugi-up-next-preview" onClick={() => setUpNextOpen(true)}><Trans>Up next: {novelPreview}</Trans></button>}</div></section>
      </div>}
      {welcome&&<footer className="tsugi-world-footer"><span lang="ja">物語は、ここから。</span><span><Trans>Your stories. Your sounds. Your little universe.</Trans></span></footer>}
    </div>
  </main>;
}
