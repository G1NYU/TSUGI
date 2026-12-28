import { describe, it, expect, vi } from 'vitest';
vi.mock('@lingui/core/macro', () => ({t: (s: TemplateStringsArray) => s.join('')}));
vi.mock('@/lib/languages', async () => await import('../src/lib/languages'));
vi.mock('@/lib/subtitles/tracks', async () => await import('../src/lib/subtitles/tracks'));
vi.mock('@/lib/jellyfin/session',()=>({useOptionalSession:()=>null}));
vi.mock('@/lib/storage',()=>({storage:{}}));
vi.mock('@/lib/jellyfin/user-config', () => ({ORIGINAL_LANGUAGE:'OriginalLanguage',audioLanguages:(p:PlaybackPrefs)=>p.AudioLanguages??[],subtitleLanguages:(p:PlaybackPrefs)=>p.SubtitleLanguages??[]}));
import { withShowPick, settingsAudio } from '../src/lib/playback/show-tracks';
import { chooseTracks } from '../src/lib/playback/track-picks';
import { byLanguage, preferredSubtitle } from '../src/lib/subtitles/tracks';
import type { EngineTrack, ServerSubtitle } from '../src/lib/playback/engine';
import type { PlaybackPrefs } from '../src/lib/jellyfin/user-config';

const audio: EngineTrack = {id:'a',type:'audio',label:'English',lang:'eng'};
const full: EngineTrack = {id:'full',type:'subtitle',label:'English',lang:'eng'};
const forced: EngineTrack = {id:'forced',type:'subtitle',label:'English forced',lang:'eng',forced:true};
const defaults: EngineTrack = {id:'default',type:'subtitle',label:'English default',lang:'eng',default:true};
const external: ServerSubtitle = {id:'server:1',url:'https://fixture.invalid/subtitle.vtt',label:'English external',lang:'eng',stream:{Index:1,Type:'Subtitle',Language:'eng'}};
const prefs = (SubtitleMode: PlaybackPrefs['SubtitleMode']):PlaybackPrefs => ({SubtitleMode,SubtitleLanguages:['eng'],AudioLanguages:['eng']});
const pick = (tracks:EngineTrack[], mode:PlaybackPrefs['SubtitleMode'], enginePicks:boolean, servers:ServerSubtitle[] = []) => chooseTracks(tracks,servers,'a',prefs(mode),{},enginePicks).subtitle;

describe('AIO subtitle preferences are independent of player engine defaults',()=>{
  it('uses only flagged default or forced tracks in Default mode, not the first ordinary full subtitle',()=>{
    const ordinary={id:'ordinary',Language:'eng'}, flagged={id:'flagged',Language:'eng',IsDefault:true};
    expect(preferredSubtitle([ordinary,flagged],prefs('Default'))?.id).toBe('flagged');
    for(const engine of [true,false]){
      expect(pick([audio,full], 'Default',engine)).toBeNull();
      expect(pick([audio,full,defaults], 'Default',engine)).toBe('default');
      expect(pick([audio,full,forced], 'Default',engine)).toBe('forced');
    }
  });
  it('never forces a full track in OnlyForced or Smart when audio is in the chosen language',()=>{
    for(const engine of [true,false]){
      expect(pick([audio,full], 'OnlyForced',engine,[external])).toBeNull();
      expect(pick([audio,full,forced], 'OnlyForced',engine)).toBe('forced');
      expect(pick([audio,full], 'Smart',engine,[external])).toBeNull();
      expect(pick([audio,full,forced], 'Smart',engine)).toBe('forced');
      expect(pick([audio,full,forced], 'None',engine)).toBeNull();
      expect(pick([audio,full,forced], 'Always',engine)).toBe('full');
    }
  });
  it('groups preferred and active languages, ranking the same release ahead of other tracks without hiding the rest',()=>{
    const tracks=[{id:'fr',lang:'fre',facts:{title:'French'}},{id:'other',lang:'eng',facts:{title:'Other'}},{id:'match',lang:'en',facts:{title:'Original release R-Group'}},{id:'unknown',facts:{title:'Unknown'}}];
    const grouped=byLanguage(tracks,{languages:['eng'],current:'fr',release:{releaseGroup:'R-Group'},all:true});
    expect(grouped.shown.map(g=>g.tracks.map(t=>t.id))).toEqual([['match','other'],['fr'],['unknown']]);
    expect(grouped.hidden).toEqual([]);
    expect(tracks.map(t=>t.id)).toEqual(['fr','other','match','unknown']);
  });
  it('uses the server default when no earlier embedded track is flagged',()=>{
    const flagged={...external,stream:{...external.stream,IsDefault:true}};
    expect(pick([audio,full],'Default',true,[flagged])).toBe('server:1');
  });
});


describe('remembered track choices per movie and show',()=>{
  const base:PlaybackPrefs={AudioLanguages:['eng'],SubtitleLanguages:['eng'],SubtitleMode:'Default',PlayDefaultAudioTrack:true};
  it('respects exact movie identity while episode picks remain series-scoped',()=>{
    const picks={'movie-one':'jpn|off','series-one':'fra|eng:forced'};
    const movie=withShowPick(base,picks,{Type:'Movie',Id:'movie-one'});
    expect(movie.AudioLanguages).toEqual(['jpn','eng']);
    expect(movie.SubtitleMode).toBe('None');
    expect(withShowPick(base,picks,{Type:'Movie',Id:'movie-two'})).toEqual(base);
    const episode=withShowPick(base,picks,{Type:'Episode',Id:'episode-two',SeriesId:'series-one'});
    expect(episode.AudioLanguages).toEqual(['fra','eng']);
    expect(episode.SubtitleTypes?.[0]).toBe('forced');
    expect(withShowPick({...base,RememberAudioSelections:false,RememberSubtitleSelections:false},picks,{Type:'Movie',Id:'movie-one'}).AudioLanguages).toEqual(['eng']);
  });
  it('compares against the actual default flag rather than the language preference alone',()=>{
    const source={MediaStreams:[{Index:0,Type:'Audio' as const,Language:'eng'},{Index:1,Type:'Audio' as const,Language:'jpn',IsDefault:true}],DefaultAudioStreamIndex:1};
    expect(settingsAudio(base,source)).toBe('jpn');
    expect(settingsAudio({...base,PlayDefaultAudioTrack:false},source)).toBe('eng');
  });
});
