import { YOUTUBE_MUSIC_ID, type MusicConnection, type MusicProviderKind } from './connections';
import { YouTubeMetadataCache } from './youtube-metadata-cache';
import {
  loadAddon, loadCatalog, loadDetail, resolveTrack, searchAddonAll, tagOwnedEclipseDetail,
  type EclipseCatalogDefinition, type EclipseCatalogItem, type EclipseDetail,
  type EclipseSearchResults, type EclipseStream, type EclipseTrack, type MusicDiscographySection,
} from './eclipse';
import { youtubeMusicProvider, type YouTubeSearchFilter } from './youtube-music';
import { soundcloudMusicProvider } from './soundcloud';
import { muzoMetadataRadio, supportsMuzoMetadata, type MuzoMetadataResult } from './muzo-metadata';

/** Shared metadata and resolved-audio contract. The UI never constructs a provider's
 * search, catalog, collection or stream URL. A native provider can supply a
 * different transport while keeping its track IDs and credentials isolated. */
export interface MusicPageSession<T> {
  readonly first: T;
  readonly more: boolean;
  next(): Promise<{tracks: EclipseTrack[]; more: boolean}>;
  close(): void;
}

export interface MusicReleasePageSession {
  readonly first: EclipseCatalogItem[];
  readonly more: boolean;
  readonly limited: boolean;
  next(): Promise<{items:EclipseCatalogItem[];more:boolean;limited:boolean}>;
  close(): void;
}

export interface MusicProvider {
  readonly kind: MusicProviderKind;
  search(query: string, signal?: AbortSignal, onPartial?: (result: EclipseSearchResults) => void, refresh?: boolean, filter?: YouTubeSearchFilter): Promise<EclipseSearchResults>;
  catalogs(signal?: AbortSignal, refresh?: boolean): Promise<EclipseCatalogDefinition[]>;
  catalog(definition: EclipseCatalogDefinition, skip?: number, signal?: AbortSignal): Promise<EclipseCatalogItem[]>;
  detail(item: EclipseCatalogItem, signal?: AbortSignal, refresh?: boolean): Promise<EclipseDetail>;
  /** Optional, per-open native pagination. Never persisted or shared with metadata cache. */
  openCollection?(item: EclipseCatalogItem, signal?: AbortSignal): Promise<MusicPageSession<EclipseDetail>>;
  openRadio?(track: EclipseTrack, signal?: AbortSignal): Promise<MusicPageSession<EclipseTrack[]>>;
  openDiscography?(artist:EclipseCatalogItem, section:MusicDiscographySection, signal?:AbortSignal):Promise<MusicReleasePageSession>;
  /** Explicit documented Eclipse catalog/detail capability; absence never invents a route. */
  catalogueDetails?: boolean;
  /** Explicit metered metadata from the same verified Muzo connection. */
  metadataRadio?(track:EclipseTrack,signal?:AbortSignal):Promise<MuzoMetadataResult>;
  /** A provider-issued track radio, when explicitly supported. */
  radio?(track: EclipseTrack, signal?: AbortSignal): Promise<EclipseTrack[]>;
  resolve(track: EclipseTrack, signal?: AbortSignal): Promise<EclipseStream>;
}

type ProviderFactory = (connection: MusicConnection) => MusicProvider;

const eclipseProvider: ProviderFactory = connection => {
  const {url,id}=connection;
  // A fresh manifest may be used for its own returned rows within this provider,
  // but no caller can manufacture a catalog ID or detail endpoint on an addon.
  let current=connection.manifest;
  const hasCatalog=()=>current.resources.includes('catalog');
  return {
    kind:'eclipse',
    catalogueDetails:hasCatalog(),
    search:(query,signal)=>searchAddonAll(url,query,signal),
    async catalogs(signal){
      const refreshed=await loadAddon(url,signal);
      if(refreshed.id!==connection.manifest.id)throw new Error('The addon identity changed. Reconnect it.');
      current=refreshed;
      return hasCatalog()?current.catalogs??[]:[];
    },
    catalog:(definition,skip=0,signal)=>{
      if(!hasCatalog()||!current.catalogs?.some(item=>item.id===definition.id&&item.type===definition.type))
        return Promise.reject(new Error('This addon has not declared this catalog.'));
      return loadCatalog(url,definition,skip,signal);
    },
    detail:async(item,signal)=>{
      if(!hasCatalog())throw new Error('This addon has not declared collection details.');
      return tagOwnedEclipseDetail(await loadDetail(url,item,signal),item,id);
    },
    ...(connection.muzoMetadata===true&&supportsMuzoMetadata(connection)?
      {metadataRadio:(track:EclipseTrack,signal?:AbortSignal)=>muzoMetadataRadio(connection,track,signal)}:{}),
    resolve:(track,signal)=>resolveTrack(url,track,signal),
  };
};

const youtubeMetadata = new YouTubeMetadataCache();
export function clearYouTubeMusicMetadata(): void { youtubeMetadata.clear(); }

const factories: Record<MusicProviderKind, ProviderFactory> = {
  eclipse: eclipseProvider,
  soundcloud: () => soundcloudMusicProvider(async (query, signal, onTracks) => {
    const { requestSoundCloudSearch } = await import('../hosts/shell/soundcloud-music');
    return requestSoundCloudSearch(query, signal, onTracks);
  }),
  'youtube-music': connection => youtubeMusicProvider(async (operation, value, signal) => {
    const { requestYouTubeMusic } = await import('../hosts/shell/youtube-music');
    return requestYouTubeMusic(operation, value, signal);
  }, connection.id === YOUTUBE_MUSIC_ID ? youtubeMetadata : undefined,
    connection.id === YOUTUBE_MUSIC_ID && typeof window !== 'undefined' && window.aiostreamsApp?.youtubeMusicPaging === true,
    connection.id === YOUTUBE_MUSIC_ID && typeof window !== 'undefined' && window.aiostreamsApp?.youtubeMusicDiscography === true),
};

/** Missing kind means an existing Eclipse connection, not a guessed provider.
 * Unrecognized kinds must never be treated as Eclipse or sent to its endpoints. */
export function providerFor(connection: MusicConnection): MusicProvider {
  const kind = connection.kind ?? 'eclipse';
  if (!Object.hasOwn(factories, kind)) throw new Error('Unsupported music provider.');
  return factories[kind](connection);
}
