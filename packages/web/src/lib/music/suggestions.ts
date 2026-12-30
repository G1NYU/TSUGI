import { isEclipseCatalogueId, safeCatalogueLinks, type EclipseTrack } from './eclipse';
import type { MusicProvider } from './providers';
import type { QueueEntry } from './queue';
import { exactDiscoveryTrack } from './metadata-discovery';
import type { MuzoMetadataNotice } from './muzo-metadata';
import { soundtrackContext } from './soundtrack-context';

export type SuggestedTrack = EclipseTrack & { suggestionSourceId?: string };
export type MusicSuggestions = { kind: 'radio' | 'artist' | 'related' | 'soundtrack'; tracks: SuggestedTrack[]; muzoMetadata?:MuzoMetadataNotice };
const artistLabel = (name: string) => name.normalize('NFKC').trim().replace(/\s+/g, ' ');
const artistKey = (name: string) => artistLabel(name).toLowerCase();

/** Artist search is not radio. Only exact artist matches become suggestions;
 * no guessed similar artists, new provider, or public tracking service. */
export async function fetchMusicSuggestions(provider: Pick<MusicProvider,'search'|'radio'>, seed: EclipseTrack, signal?: AbortSignal): Promise<MusicSuggestions> {
  const kind = provider.radio ? 'radio' : 'artist';
  const query = seed.artist.trim();
  if (signal?.aborted) throw new DOMException('', 'AbortError');
  if (!provider.radio && (!query || query.length > 200 || /[\x00-\x1f\x7f]|:\/\//.test(query))) return { kind, tracks: [] };
  const tracks = provider.radio ? await provider.radio(seed, signal) : (await provider.search(query, signal)).tracks;
  if (signal?.aborted) throw new DOMException('', 'AbortError');
  return { kind, tracks: uniqueSuggestions(tracks, seed, kind === 'artist' ? artistKey(query) : undefined) };
}

function uniqueSuggestions(tracks: EclipseTrack[], seed: EclipseTrack, artist?: string): EclipseTrack[] {
  const seen = new Set([seed.id]);
  const result: EclipseTrack[] = [];
  for (const track of tracks) {
    if (!track.id || !track.title.trim() || seen.has(track.id) || (artist !== undefined && artistKey(track.artist) !== artist)) continue;
    seen.add(track.id);
    result.push(track);
    if (result.length >= 24) break;
  }
  return result;
}

type SearchProvider = Pick<MusicProvider, 'search'> & Partial<Pick<MusicProvider, 'detail'|'catalogueDetails'|'metadataRadio'>>;
type MetadataRadio = Pick<MusicProvider, 'search' | 'radio'>;

/** YouTube's radio can be empty, seed-only or unsupported. Follow the
 * selected recording's own release/artist links first; without links, require
 * the exact seed in the returned catalogue before trusting a same-name artist.
 * IDs stay provider-owned; same-name Eve artists are not interchangeable. */
export async function fetchVerifiedRadioFallback(provider:SearchProvider,seed:EclipseTrack,signal?:AbortSignal):Promise<MusicSuggestions>{
  signal?.throwIfAborted();
  const safe=safeCatalogueLinks(seed);
  const links={albumLink:safe.albumLink?.provider==='youtube-music'?safe.albumLink:undefined,artistLinks:safe.artistLinks?.filter(link=>link.provider==='youtube-music')};
  const knownArtistIds=new Set(links.artistLinks?.map(link=>link.id));
  const matchesKnownArtist=(row:EclipseTrack,scoped=false)=>{
    const ids=safeCatalogueLinks(row).artistLinks;
    if(!knownArtistIds.size)return artistKey(row.artist)===artistKey(seed.artist);
    if(ids?.length)return ids.some(artist=>knownArtistIds.has(artist.id));
    return scoped&&artistKey(row.artist)===artistKey(seed.artist);
  };
  const distinct=(rows:EclipseTrack[])=>uniqueSuggestions(rows.filter(row=>automaticAudio(row)&&!sameMixSong(row,seed)),seed)
    .filter((row,i,all)=>!all.slice(0,i).some(prior=>sameMixSong(prior,row))).slice(0,8);
  const detail=async (link:NonNullable<typeof links.albumLink>|NonNullable<typeof links.artistLinks>[number])=>{
    if(!provider.detail)return [];
    try{
      const data=await bounded(inner=>provider.detail!({id:link.id,title:link.title,type:link.kind},inner),signal,12_000);
      if(data.id!==link.id)return [];
      return distinct(data.tracks.filter(row=>link.kind==='album'?
        row.albumLink?.id===link.id||artistKey(row.album??'')===artistKey(link.title):
        matchesKnownArtist(row,true)));
    }catch{signal?.throwIfAborted();return [];}
  };
  if(links.albumLink){const tracks=await detail(links.albumLink);if(tracks.length)return {kind:'artist',tracks};}
  if(links.artistLinks?.length===1){const tracks=await detail(links.artistLinks[0]);if(tracks.length)return {kind:'artist',tracks};}
  const name=seed.artist.trim();
  if(!metadataQuery(seed))return {kind:'artist',tracks:[]};
  try{
    const rows=(await bounded(inner=>provider.search(name,inner),signal,12_000)).tracks;
    const verified=rows.some(row=>row.id===seed.id||!!seed.isrc&&!!row.isrc&&seed.isrc.toUpperCase()===row.isrc.toUpperCase()&&sameRecording(row,seed));
    // With no provider link, exact seed presence proves the catalogue result,
    // but unrelated catalogue entries bearing another artist name are excluded.
    return {kind:'artist',tracks:verified?distinct(rows.filter(row=>matchesKnownArtist(row))):[]};
  }catch{signal?.throwIfAborted();return {kind:'artist',tracks:[]};}
}

type RecordingIdentity = Partial<Pick<EclipseTrack, 'title' | 'artist' | 'isrc'>>;
function recordingKey(track: RecordingIdentity): string {
  const artist = artistKey(track.artist ?? ''), title = artistKey(track.title ?? '');
  return artist && title ? artist + '\u0000' + title : '';
}
function sameRecording(a: RecordingIdentity, b: RecordingIdentity): boolean {
  const key = recordingKey(a);
  return (!!key && key === recordingKey(b)) || (!!a.isrc && !!b.isrc && a.isrc.toUpperCase() === b.isrc.toUpperCase());
}
const versionNote = /\b(?:cover|re-?master(?:ed)?|radio edit|live|instrumental|karaoke|acoustic|reproduct(?:ion)?|sped[ -]up|slowed|mix|remix|demo|rehearsal|broadcast|(?:album|single|original|anime|tv|movie|music box|soundtrack) (?:edit|size|version|ver\.?))\b|(?:^|[\s'’])\d{2,4}$/iu;
function mixTitle(title:string):string {
  let name=artistKey(title).replace(/\s*[[(]\s*(?:from (?:the |an? )?|originally performed by)\b.*$/iu,'').trim();
  for(;;){
    const qualifier=/\s*(?:[([【]([^()\[\]【】]+)[)\]】]|[-–]\s*((?:re-?master(?:ed)?|live|acoustic|radio edit|(?:anime|tv|movie) (?:edit|size|version|ver\.?))\b.*))$/iu.exec(name);
    if(!qualifier||!versionNote.test((qualifier[1]??qualifier[2]??'').trim()))return name;
    name=name.slice(0,qualifier.index).trimEnd();
  }
}

/** Automatically generated queues don't play another version of a title. */
export function sameMixSong(a: RecordingIdentity, b: RecordingIdentity): boolean {
  const title=mixTitle(a.title??'');
  return sameRecording(a,b)||(!!title&&title===mixTitle(b.title??''));
}
function automaticAudio(track:Partial<Pick<EclipseTrack,'title'|'artist'|'album'|'recordingType'>>):boolean {
  return track.recordingType!=='video' &&
    !/(?:^|[([【]|\s[-–]\s)\s*(?:fan\s+cover|cover(?:ed by)?|karaoke|nightcore|sped[ -]up|slowed(?:\s*\+\s*reverb)?)\s*(?:[)\]】]|$|\s+(?:version|by|ver\.?|mix)\b)/iu.test(track.title??'') &&
    !/\b(?:karaoke (?:club|series|version|collection)|(?:fan|piano|guitar) covers?|tribute to)\b/iu.test([track.album,track.artist].join(' '));
}
/** Catalogue copies can identify a theme, but only when both the song and
 * the credited original artist agree with the selected recording. */
export function hasAnimeCredit(seed:EclipseTrack, results:readonly EclipseTrack[]):boolean {
  const pattern=/\[From the anime\b[^\]]+\]\s*\[Originally Performed by ([^\]]+)\]/iu;
  return results.some(track=>{
    const credit=pattern.exec(track.title)?.[1];
    return !!credit&&artistKey(credit)===artistKey(seed.artist)&&sameMixSong(seed,track);
  });
}
/** Keep the selected source's result order without replaying duplicate recordings.
 * An exact song query is not permission to jump to a different artist's cover. */
export function eclipseSearchQueue(seed:EclipseTrack, results:readonly EclipseTrack[], query:string):EclipseTrack[] {
  const context=soundtrackContext(seed);
  const search=artistKey(query);
  const exactTitle=[seed.title,seed.title+' '+seed.artist,seed.artist+' '+seed.title]
    .some(term=>artistKey(term)===search);
  const ids=new Set<string>(), recordings=new Set<string>(), codes=new Set<string>();
  const add=(track:EclipseTrack)=>{
    ids.add(track.id);
    recordings.add(mixTitle(track.title));
    if(track.isrc)codes.add(track.isrc.toUpperCase());
  };
  if(!results.some(track=>track.id===seed.id))return [seed];
  add(seed);
  let selected=false;
  return results.filter(track=>{
    if(track.id===seed.id){
      if(selected)return false;
      selected=true;
      return true;
    }
    if(!automaticAudio(track)||ids.has(track.id)||recordings.has(mixTitle(track.title))||(track.isrc&&codes.has(track.isrc.toUpperCase()))||sameMixSong(seed,track))return false;
    if(context?!context.accepts(track):exactTitle&&artistKey(track.artist)!==artistKey(seed.artist))return false;
    add(track);
    return true;
  });
}

function metadataQuery(track: EclipseTrack): string | null {
  const title = track.title.trim(), artist = track.artist.trim();
  const query = artist + ' ' + title;
  // Only public track identity, never an addon ID, URL, token or stream URL.
  return title && artist && query.length <= 200 && !/[\x00-\x1f\x7f]|:\/\//.test(query) ? query : null;
}

async function bounded<T>(task: (signal: AbortSignal) => Promise<T>, parent: AbortSignal | undefined, ms: number): Promise<T> {
  if (parent?.aborted) throw new DOMException('', 'AbortError');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  parent?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, ms);
  try {
    const value = await task(controller.signal);
    if (controller.signal.aborted) throw new DOMException('', 'AbortError');
    return value;
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', cancel);
  }
}

async function fetchEclipseArtistSuggestions(addon: SearchProvider, seed: EclipseTrack, signal: AbortSignal, sourceId?: string, requireSeed=false): Promise<MusicSuggestions> {
  const fallback = (tracks: EclipseTrack[]): MusicSuggestions => ({ kind: 'artist', tracks });
  if (!metadataQuery(seed)) return fallback([]);
  const name = artistKey(seed.artist);
  const known = seed.artistLinks?.filter(link => link.provider === 'eclipse' && link.sourceId === sourceId &&
    link.kind === 'artist' && artistKey(link.title) === name && isEclipseCatalogueId(link.id)) ?? [];
  const matchesOwner=(track:EclipseTrack,scoped=false)=>{
    const explicit=track.artistLinks?.filter(link=>link.provider==='eclipse'&&link.sourceId===sourceId&&link.kind==='artist');
    return !known.length||explicit?.some(link=>known.some(artist=>artist.id===link.id))||scoped&&!explicit?.length;
  };
  const acceptsSeed=(track:EclipseTrack)=>artistKey(track.artist)===name&&(track.id===seed.id||!!track.isrc&&!!seed.isrc&&track.isrc.toUpperCase()===seed.isrc.toUpperCase());
  const otherTracks = (tracks: EclipseTrack[],scoped=false) => uniqueSuggestions(
    tracks.filter(track => automaticAudio(track) && !sameMixSong(track, seed)&&matchesOwner(track,scoped)), seed, name);
  if (addon.detail && addon.catalogueDetails!==false && known.length === 1) {
    const link = known[0];
    try {
      const detail = await addon.detail({ id: link.id, title: link.title, type: 'artist' }, signal);
      const tracks = detail.id === link.id ? otherTracks(detail.tracks,true) : [];
      if (tracks.length) return fallback(tracks);
    } catch { signal.throwIfAborted(); }
  }

  const result = await addon.search(seed.artist.trim(), signal);
  const candidates = [...new Map(result.artists.filter(item => item.type === 'artist' &&
    artistKey(item.title) === name && isEclipseCatalogueId(item.id)).map(item => [item.id, item])).values()];
  // Track-only add-ons have no artist catalogue. Keep their existing suggestions.
  if (!candidates.length) {
    const tracks = !requireSeed||result.tracks.some(acceptsSeed)?otherTracks(result.tracks):[];
    return fallback(tracks.length ? tracks : otherTracks(await albumSuggestions(addon,seed,signal),true));
  }
  // An artist label is not an identity. Verify the catalogue contains the
  // actual seed recording before choosing between same-name artists.
  if (!addon.detail || addon.catalogueDetails===false) return fallback([]);
  const detail = addon.detail.bind(addon);
  const checked = await Promise.all(candidates.slice(0, 5).map(async item => {
    try {
      const owned = await detail(item, signal);
      return owned.id === item.id && owned.tracks.some(acceptsSeed) ? owned : null;
    } catch { return null; }
  }));
  const matched = checked.filter(item => item !== null);
  const exact = matched.find(item => artistLabel(item.title) === artistLabel(seed.artist));
  // An archive may index case variants as separate artist pages. Treat them
  // as aliases only when they prove the seed and return the same recordings.
  const trackIds = (tracks: EclipseTrack[]) => JSON.stringify([...new Set(tracks.map(track => track.id))].sort());
  const alias = exact && matched.length > 1 &&
    new Set(matched.map(item => artistLabel(item.title))).size === matched.length &&
    matched.every(item => trackIds(item.tracks) === trackIds(exact.tracks));
  const owner = matched.length === 1 ? matched[0] : alias ? exact : undefined;
  if (owner) {
    const tracks = otherTracks(owner.tracks,true);
    if (tracks.length) return fallback(tracks);
  }
  // Some artist pages only expose a preview, but the same source indexes more
  // recordings. Require the exact seed and no competing same-name artist page.
  if (candidates.length === 1 && result.tracks.some(acceptsSeed)) {
    const tracks = otherTracks(result.tracks);
    if (tracks.length) return fallback(tracks);
  }
  return fallback(otherTracks(await albumSuggestions(addon,seed,signal)));
}

type SoundtrackMode = 'same' | 'related';
// Connected addons can take 10–15s to search; stream a match forward without waiting for sibling searches.
const ECLIPSE_SEARCH_BUDGET = 18_000;
type SuggestionProgress = (tracks: SuggestedTrack[], kind?: 'soundtrack') => void;
export type RecommendationAddon = { id: string; provider: SearchProvider; native?:boolean };

async function soundtrackSuggestions(addon: SearchProvider, seed: EclipseTrack, mode: SoundtrackMode,
  signal?: AbortSignal, onMatch?: SuggestionProgress, excluded: (track:EclipseTrack)=>boolean = ()=>false): Promise<MusicSuggestions> {
  const context=soundtrackContext(seed), tracks:EclipseTrack[]=[];
  if(!context)return {kind:'soundtrack',tracks};
  const search=async(query:string,otherFilms:boolean)=>{
    let rows:EclipseTrack[];
    try { rows=(await bounded(attempt=>addon.search(query,attempt),signal,ECLIPSE_SEARCH_BUDGET)).tracks; }
    catch { return; }
    const before=tracks.length;
    for(const track of rows){
      if(tracks.length>=8)break;
      if(!track.id||!track.title.trim()||!automaticAudio(track)||track.id===seed.id||sameMixSong(track,seed)||
        excluded(track)||!context.accepts(track,otherFilms)||(otherFilms&&context.accepts(track))||
        tracks.some(item=>item.id===track.id||sameMixSong(track,item)))continue;
      tracks.push(track);
    }
    if(!signal?.aborted&&tracks.length>before)onMatch?.([...tracks],'soundtrack');
  };
  if(mode==='related')await Promise.all(context.discovery.map(query=>search(query,true)));
  if(!tracks.length&&!signal?.aborted)await search(context.query,false);
  signal?.throwIfAborted();
  return {kind:'soundtrack',tracks};
}

async function albumSuggestions(addon: SearchProvider, seed: EclipseTrack, signal?: AbortSignal): Promise<EclipseTrack[]> {
  const album=seed.album?.trim();
  const albumQuery=album&&metadataQuery({...seed,title:album});
  if(!album||!albumQuery)return [];
  try{
    const {tracks}=await bounded(inner=>addon.search(albumQuery,inner),signal,ECLIPSE_SEARCH_BUDGET);
    return uniqueSuggestions(tracks,seed,artistKey(seed.artist))
      .filter(track=>artistKey(track.album??'')===artistKey(album)&&!sameRecording(track,seed));
  }catch{
    signal?.throwIfAborted();
    return [];
  }
}

async function animeSuggestions(addon:SearchProvider,seed:EclipseTrack,signal:AbortSignal|undefined,
  onMatch:SuggestionProgress|undefined,excluded:(track:EclipseTrack)=>boolean):Promise<EclipseTrack[]> {
  const tracks:EclipseTrack[]=[];
  // eslint-disable-next-line lingui/no-unlocalized-strings -- Add-on queries, not UI copy.
  await Promise.all(['anime openings','anime songs'].map(async query=>{
    let rows:EclipseTrack[];
    try { rows=(await bounded(attempt=>addon.search(query,attempt),signal,ECLIPSE_SEARCH_BUDGET)).tracks; }
    catch { return; }
    const before=tracks.length;
    for(const track of rows){
      if(!track.id||!track.title.trim()||!track.artist.trim()||!automaticAudio(track)||track.id===seed.id||sameMixSong(track,seed)||
        (track.duration!==undefined&&track.duration<90)||excluded(track)||
        /\b(?:karaoke|music box|orgel|instrumental|cover|remix|sped[ -]up|slowed|lofi|lullaby|anime openings?|anime beats)\b/iu.test(
          [track.title,track.artist,track.album].join(' '))||
        tracks.some(row=>row.id===track.id||sameMixSong(row,track)))continue;
      tracks.push(track);
    }
    const artistCounts=new Map<string,number>();
    tracks.sort((a,b)=>Number(artistKey(a.artist)===artistKey(seed.artist))-Number(artistKey(b.artist)===artistKey(seed.artist)));
    const varied=tracks.filter(track=>{
      const key=artistKey(track.artist);
      const n=(artistCounts.get(key)??0)+1;
      artistCounts.set(key,n);
      return n<=2;
    });
    if(!signal?.aborted&&tracks.length>before)onMatch?.(varied);
  }));
  signal?.throwIfAborted();
  return tracks;
}
async function matchEclipseRadio(addon:SearchProvider,seed:EclipseTrack,
  load:(signal:AbortSignal)=>Promise<EclipseTrack[]>,signal:AbortSignal|undefined,
  onMatch:SuggestionProgress|undefined,excluded:(track:EclipseTrack)=>boolean,varied:boolean,budget:number,
  alternatives:readonly RecommendationAddon[]=[], metadataOwner?:string):Promise<SuggestedTrack[]> {
  const result: SuggestedTrack[] = [];
  try {
    await bounded(async inner => {
      const radio=await load(inner);
      const candidates: EclipseTrack[] = [];
      for (const track of radio) {
        if (!metadataQuery(track) || !automaticAudio(track) || sameMixSong(track, seed) || excluded(track) ||
          candidates.some(item => sameMixSong(item, track))) continue;
        candidates.push(track);
      }
      if (varied) candidates.sort((a,b) =>
        Number(artistKey(a.artist) === artistKey(seed.artist)) - Number(artistKey(b.artist) === artistKey(seed.artist)));
      candidates.length = Math.min(candidates.length, 16);
      // A metadata-only ID is never queued. Each connected addon must return
      // its own exact recording; a bounded pool also searches aliases on other
      // authorized addons when present, without waiting behind slow siblings.
      const owners=[{id:undefined,provider:addon},...alternatives];
      let cursor=0;
      async function match() {
        while (!inner.aborted && cursor < candidates.length) {
          const index=cursor++,track=candidates[index]!;
          // Prefer the selected source. Only a catalogue miss/error should
          // fan out to other connected sources; do not replace a slow but
          // valid selected-source result just because a sibling is faster.
          const lookup=async(owner:typeof owners[number],attemptSignal:AbortSignal):Promise<SuggestedTrack|null>=>{
            if(attemptSignal.aborted)return null;
            let found:EclipseTrack|null;
            try {
              // A valid video ID from the connected native provider's own
              // radio does not need to be rediscovered by a second search.
              found=owner.id&&owner.id===metadataOwner&&/^[\w-]{11}$/.test(track.id)?track:await bounded(async attempt=>{
                const variants=track.title.split(' - ');
                for(const title of [track.title,...variants.filter(part=>part&&part!==track.title)]){
                  const target={...track,title};
                  const rows=(await owner.provider.search(metadataQuery(target)!,attempt)).tracks;
                  const unique=rows.filter((row,i)=>!row.isrc||!rows.slice(0,i).some(prior=>
                    prior.isrc?.toUpperCase()===row.isrc!.toUpperCase()&&recordingKey(prior)===recordingKey(row)));
                  const match=exactDiscoveryTrack(target,rows)??exactDiscoveryTrack({...target,album:undefined},unique);
                  if(match)return match;
                }
                return null;
              },attemptSignal,ECLIPSE_SEARCH_BUDGET);
            }catch{return null;}
            if(attemptSignal.aborted||!found||!automaticAudio(found)||(!owner.id&&found.id===seed.id)||sameMixSong(found,seed)||excluded(found)||
              result.some(item=>!!item&&((item.suggestionSourceId===owner.id&&item.id===found!.id)||sameMixSong(item,found!))))return null;
            return owner.id?{...found,suggestionSourceId:owner.id}:found;
          };
          let found=await lookup(owners[0]!,inner);
          // Keep the selected source's valid hit. On a miss, search the other
          // Eclipse catalogues in a small worker pool so one slow addon cannot
          // serially block all others. Native audio owner is the final option.
          if(!found&&!inner.aborted){
            const peers=alternatives.filter(owner=>!owner.native);
            const phase=new AbortController();
            const attempt=AbortSignal.any([inner,phase.signal]);
            let at=0;
            async function peer(){
              while(!attempt.aborted&&at<peers.length){
                const matched=await lookup(peers[at++]!,attempt);
                if(matched&&!found){found=matched;phase.abort();}
              }
            }
            await Promise.all(Array.from({length:Math.min(3,peers.length)},peer));
            if(!found&&!inner.aborted)for(const owner of alternatives.filter(owner=>owner.native)){
              found=await lookup(owner,inner);
              if(found||inner.aborted)break;
            }
          }
          if(found&&!inner.aborted&&!excluded(found)&&!result.some(item=>!!item&&((item.suggestionSourceId===found!.suggestionSourceId&&item.id===found!.id)||sameMixSong(item,found!)))){
            result[index]=found;
            if(!varied||artistKey(found.artist)!==artistKey(seed.artist))onMatch?.(result.filter(Boolean));
          }
        }
      }
      await Promise.all(Array.from({length:varied?4:2},match));
    },signal,budget);
  }catch{
    if(signal?.aborted)throw new DOMException('','AbortError');
  }
  return result.filter(Boolean);
}

/** Eclipse itself generates radio outside the addon protocol. On explicit
 * AutoMix opt-in, try Deezer metadata, then existing fallback providers, and match
 * each identity to its exact connected owner, preferring Eclipse. Native radio
 * IDs are usable only when that provider is explicitly connected and enabled.
 * Never run a stream resolver at recommendation-discovery time.
 * Without metadata capability or matches, use honest same-artist results. */
type RecommendationContext = {excluded?: (track:EclipseTrack)=>boolean; anime?:boolean; deezer?: (seed:EclipseTrack,signal:AbortSignal)=>Promise<EclipseTrack[]>; alternatives?:readonly RecommendationAddon[];metadataOwner?:string};
export async function fetchEclipseRecommendations(addon: SearchProvider, seed: EclipseTrack,
  metadata: MetadataRadio | undefined, signal?: AbortSignal, sourceId?: string,
  onMatch?: SuggestionProgress, soundtracks?: SoundtrackMode, context?:RecommendationContext): Promise<MusicSuggestions> {
  if(soundtracks==='related'&&addon.metadataRadio){
    // Same exact verified Muzo addon, same documented video-ID namespace.
    // These are owner IDs, not third-party radio IDs needing per-track
    // metered searches. Playback still resolves only when the user plays.
    const preferred=await addon.metadataRadio(seed,signal);
    signal?.throwIfAborted();
    const tracks=uniqueSuggestions(preferred.tracks.filter(t=>automaticAudio(t)&&!sameMixSong(t,seed)&&!context?.excluded?.(t)),seed)
      .filter((track,index,rows)=>!rows.slice(0,index).some(prior=>sameMixSong(prior,track)));
    const notice:MuzoMetadataNotice={status:preferred.status==='used'&&!tracks.length?'empty':preferred.status,
      ...(preferred.remaining===undefined?{}:{remaining:preferred.remaining})};
    if(tracks.length&&preferred.status==='used')return {kind:'related',tracks,muzoMetadata:notice};
    // Do not repeatedly spend credits searching Muzo after its metered radio
    // failed, was empty, or refused quota/auth. Other connected authorized
    // owners may still be matched; display-only Discover remains available.
    if(!context?.alternatives?.length)return {kind:'related',tracks:[],muzoMetadata:notice};
    const noPrimary:SearchProvider={catalogueDetails:false,search:async()=>{throw new Error('Preferred metadata unavailable.');}};
    const fallback=await fetchEclipseRecommendationsCore(noPrimary,seed,metadata,signal,sourceId,onMatch,soundtracks,context);
    return {...fallback,muzoMetadata:notice};
  }
  return fetchEclipseRecommendationsCore(addon,seed,metadata,signal,sourceId,onMatch,soundtracks,context);
}
async function fetchEclipseRecommendationsCore(addon: SearchProvider, seed: EclipseTrack,
  metadata: MetadataRadio | undefined, signal?: AbortSignal, sourceId?: string,
  onMatch?: SuggestionProgress, soundtracks?: SoundtrackMode, context?:RecommendationContext): Promise<MusicSuggestions> {
  const excluded=context?.excluded??(()=>false);
  const query = metadataQuery(seed);
  if(soundtracks){
    const contextual=await soundtrackSuggestions(addon,seed,soundtracks,signal,onMatch,excluded);
    if(contextual.tracks.length)return contextual;
    if(soundtracks==='same')return soundtrackContext(seed)?contextual:{kind:'related',tracks:await albumSuggestions(addon,seed,signal)};
  }
  // A source that explicitly declares the documented Eclipse catalog/detail
  // capability should provide its own exact artist catalogue before external
  // recommendation providers. Keep the existing soundtrack context first.
  let primaryDetails:MusicSuggestions|undefined;
  if(soundtracks==='related'&&addon.catalogueDetails===true){
    primaryDetails=await bounded(inner=>fetchEclipseArtistSuggestions(addon,seed,inner,sourceId,true),signal,ECLIPSE_SEARCH_BUDGET)
      .catch(():MusicSuggestions=>({kind:'artist',tracks:[]}));
    signal?.throwIfAborted();
    const tracks=primaryDetails.tracks.filter(track=>!sameMixSong(seed,track)&&!excluded(track));
    if(tracks.length)return {kind:'artist',tracks};
  }
  if(soundtracks==='related'&&context?.deezer){
    const tracks=await matchEclipseRadio(addon,seed,inner=>context.deezer!(seed,inner),signal,onMatch,excluded,true,context?.alternatives?.length?40_000:22_000,context?.alternatives);
    if(tracks.length)return {kind:'related',tracks};
  }
  if(soundtracks==='related'&&context?.anime){
    const tracks=await animeSuggestions(addon,seed,signal,onMatch,excluded);
    if(tracks.length)return {kind:'related',tracks};
  }
  if (metadata?.radio && query) {
    const tracks=await matchEclipseRadio(addon,seed,async inner=>{
      const seeds=(await metadata.search(query,inner)).tracks;
      const matched=exactDiscoveryTrack(seed,seeds)??exactDiscoveryTrack({...seed,album:undefined},seeds);
      return matched&&!inner.aborted?metadata.radio!(matched,inner):[];
    },signal,onMatch,excluded,soundtracks==='related',context?.alternatives?.length?45_000:30_000,context?.alternatives,context?.metadataOwner);
    if(tracks.length)return {kind:'related',tracks};
  }
  if (soundtracks === 'related') {
    const [artist, album] = await Promise.all([
      primaryDetails??bounded(inner => fetchEclipseArtistSuggestions(addon, seed, inner, sourceId,true), signal, ECLIPSE_SEARCH_BUDGET)
        .catch(():MusicSuggestions => ({kind:'artist',tracks:[]})),
      albumSuggestions(addon,seed,signal),
    ]);
    signal?.throwIfAborted();
    const own=[...artist.tracks,...album].filter(track=>!sameMixSong(seed,track)&&!excluded(track));
    if(own.length||!query||!context?.alternatives?.length)return {kind:'artist',tracks:own};
    // If metadata radio failed, only use another addon's artist catalogue
    // after proving the selected recording on that addon. Names alone collide
    // (for example different artists named Eve in Japan and elsewhere).
    const result:SuggestedTrack[]=[];
    let cursor=0;
    async function alternate(){
      while(cursor<context!.alternatives!.length&&!signal?.aborted){
        const owner=context!.alternatives![cursor++]!;
        try{
          const matches=(await bounded(inner=>owner.provider.search(query!,inner),signal,ECLIPSE_SEARCH_BUDGET)).tracks;
          const match=exactDiscoveryTrack(seed,matches)??exactDiscoveryTrack({...seed,album:undefined},matches);
          if(!match)continue;
          const verified=await bounded(inner=>owner.id===context!.metadataOwner?fetchVerifiedRadioFallback(owner.provider,match,inner):fetchEclipseArtistSuggestions(owner.provider,match,inner,owner.id,true),signal,ECLIPSE_SEARCH_BUDGET);
          for(const row of verified.tracks){
            if(!sameMixSong(seed,row)&&!excluded(row)&&!result.some(track=>sameMixSong(track,row)))result.push({...row,suggestionSourceId:owner.id});
          }
          if(result.length)onMatch?.([...result]);
        }catch{signal?.throwIfAborted();}
      }
    }
    await Promise.all(Array.from({length:Math.min(3,context.alternatives.length)},alternate));
    return {kind:'artist',tracks:result};
  }
  return bounded(inner => fetchEclipseArtistSuggestions(addon, seed, inner, sourceId), signal, ECLIPSE_SEARCH_BUDGET);
}

type MetadataCatalogue = (query:string, signal:AbortSignal, field:'album'|'artist')=>Promise<EclipseTrack[]>;

/** Display-only discovery: match the release or verified artist, not a provider ID.
 * Keep these records separate from the AutoMix and next-track candidates. */
export async function fetchDiscoverySuggestions(seed:EclipseTrack, search:MetadataCatalogue, signal:AbortSignal):Promise<EclipseTrack[]> {
  if(!metadataQuery(seed))return [];
  const album=seed.album?.trim();
  const context=soundtrackContext(seed);
  const artist=artistKey(seed.artist);
  const usable=(track:EclipseTrack)=>automaticAudio(track)&&!sameMixSong(seed,track);
  const distinct=(rows:EclipseTrack[])=>uniqueSuggestions(rows.filter(usable),seed)
    .filter((track,index,tracks)=>!tracks.slice(0,index).some(prior=>sameMixSong(track,prior)))
    .slice(0,8);
  const lookup=(term:string,field:'album'|'artist')=>{
    if(!metadataQuery({...seed,title:term}))return Promise.resolve([]);
    return bounded(inner=>search(term,inner,field),signal,6500).catch(()=>{
      signal.throwIfAborted();
      return [];
    });
  };
  if(album){
    const sameAlbum=(track:EclipseTrack)=>context?.accepts(track) || artistKey(track.album??'')===artistKey(album);
    const matches=(await lookup(album,'album')).filter(sameAlbum);
    const verified=!!context||matches.some(track=>!!exactDiscoveryTrack({...seed,album:undefined},[track]));
    const tracks=distinct(verified?matches:matches.filter(track=>artistKey(track.artist)===artist));
    if(tracks.length)return tracks.map(track=>track.artworkURL||!seed.artworkURL?track:{...track,artworkURL:seed.artworkURL});
  }
  const matches=(await lookup(seed.artist.trim(),'artist')).filter(track=>artistKey(track.artist)===artist);
  return matches.some(track=>!!exactDiscoveryTrack({...seed,album:undefined},[track]))?distinct(matches):[];
}

/** Continue only at the actual queue tail, whether reached naturally or by
 * pressing Next with AutoMix enabled. Repeat and shuffle retain their precedence. */
export function radioContinuation<T extends { id: string } & RecordingIdentity>(
  queue: readonly QueueEntry<T>[], index: number, sourceId: string, seedId: string,
  suggestions: readonly T[], options: { automatic: boolean; enabled: boolean; shuffle: boolean; repeat: 'off'|'all'|'one'; distinctRecordings?: boolean; prefill?: boolean }
): QueueEntry<T>[] {
  if (!options.automatic || !options.enabled || options.shuffle || options.repeat !== 'off' ||
    index < 0 || (!options.prefill && index !== queue.length - 1) || queue[index]?.queueSourceId !== sourceId || queue[index]?.id !== seedId) return [];
  const limit = Math.min(8, 1000 - queue.length);
  if (limit <= 0) return [];
  const previous = queue.filter(entry => entry.queueSourceId === sourceId);
  const seen = new Set(previous.map(entry => entry.id));
  const result: QueueEntry<T>[] = [];
  for (const item of suggestions) {
    if (!item.id || seen.has(item.id) || (options.distinctRecordings &&
      (queue.some(entry => sameRecording(entry, item)) || result.some(entry => sameRecording(entry, item))))) continue;
    seen.add(item.id);
    result.push({ ...item, queueSourceId: sourceId });
    if (result.length >= limit) break;
  }
  return result;
}


/** Stage an Eclipse-only tail using the already-matched addon recordings.
 * Shuffle is a transport preference, not a reason to discard radio matches. */
export function eclipseAutoMixTracks<T extends { id: string; suggestionSourceId?: string } & RecordingIdentity & Partial<Pick<EclipseTrack,'album'|'recordingType'>>>(
  queue: readonly QueueEntry<T>[], index: number, sourceId: string, seedId: string, suggestions: readonly T[],
  prefill = false,
): QueueEntry<T>[] {
  if(index<0||(!prefill&&index!==queue.length-1)||queue[index]?.queueSourceId!==sourceId||queue[index]?.id!==seedId)return [];
  const result:QueueEntry<T>[]=[];
  const limit=Math.min(8,1000-queue.length);
  for(const item of suggestions){
    if(result.length>=limit)break;
    const owner=item.suggestionSourceId??sourceId;
    if(!item.id||!automaticAudio(item)||[...queue,...result].some(entry=>(entry.queueSourceId===owner&&entry.id===item.id)||sameMixSong(entry,item)))continue;
    const {suggestionSourceId:_,...track}=item;
    result.push({...track as T,queueSourceId:owner,autoMix:true});
  }
  return result;
}
