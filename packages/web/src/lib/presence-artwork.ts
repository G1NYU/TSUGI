const HTTPS_ARTWORK = /^https:\/\/([a-z0-9.-]+)(\/[A-Za-z0-9_./=-]+)$/;
const FILE = '[A-Za-z0-9_-]{1,80}\\.(?:jpg|jpeg|png|webp)';
const TMDB = new RegExp('^/t/p/(?:w45|w92|w154|w185|w300|w342|w500|w780|w1280|w600_and_h900_bestv2|original)/' + FILE + '$');
const MAL = new RegExp('^/images/anime/[0-9]{1,12}/' + FILE + '$');
const KITSU = new RegExp('^/anime/poster_images/[0-9]{1,12}/' + FILE + '$');
const METAHUB = /^\/(?:poster|background)\/(?:small|medium|large)\/tt[0-9]{1,12}\/img$/;
const YT_THUMB = /^\/(?:vi|vi_webp)\/[A-Za-z0-9_-]{11}\/(?:default|mqdefault|hqdefault|sddefault|maxresdefault)\.(?:jpg|webp)$/;
const YT_ALBUM = /^\/[A-Za-z0-9_-]+(?:=[A-Za-z0-9_-]+)?$/;
const SOUNDCLOUD = /^\/artworks-[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp)$/;

/** Match raw text before any URL normalization. Never share credentials, a
 * signed query, addon URLs, a local path, or a redirect-shaped URL. */
export function publicPresenceArtwork(media: 'video' | 'music', value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 512 || /[^\x21-\x7e]/.test(value)) return;
  const parsed = HTTPS_ARTWORK.exec(value);
  if (!parsed) return;
  const [, host, path] = parsed;
  if (path.slice(1).split('/').some(part => !part || part === '.' || part === '..')) return;
  if (media === 'video') {
    if (host === 'image.tmdb.org' && TMDB.test(path) ||
        host === 'images.metahub.space' && METAHUB.test(path) ||
        host === 'cdn.myanimelist.net' && MAL.test(path) ||
        host === 'media.kitsu.io' && KITSU.test(path)) return value;
  } else if (host === 'i.ytimg.com' && YT_THUMB.test(path) ||
      /^(?:lh[3-6]\.googleusercontent\.com|yt3\.(?:ggpht|googleusercontent)\.com)$/.test(host) && YT_ALBUM.test(path) ||
      /^i[1-4]\.sndcdn\.com$/.test(host) && SOUNDCLOUD.test(path)) return value;
}

export function firstPublicPresenceArtwork(media: 'video' | 'music', ...values: unknown[]): string | undefined {
  for (const value of values) {
    const artwork = publicPresenceArtwork(media, value);
    if (artwork) return artwork;
  }
}

/** A server-enriched still belongs to the exact playing episode, not the
 * episode being previewed, the next selection, or the whole title. */
export function watchPresenceArtwork(input: {
  videoId: string;
  episodeArtwork?: { videoId: string; url: string };
  videos: { id: string; thumbnail?: string }[];
  titleArtwork?: string;
  fallback?: string;
}): string | undefined {
  return firstPublicPresenceArtwork('video',
    input.episodeArtwork?.videoId === input.videoId ? input.episodeArtwork.url : undefined,
    input.videos.find(video => video.id === input.videoId)?.thumbnail,
    input.titleArtwork,
    input.fallback);
}

/** Project artwork only from an active built-in public catalogue. An imported
 * playlist, local file, radio URL, or user addon is not an artwork authority. */
export function musicPresenceArtwork(provider: string | undefined, ...values: unknown[]): string | undefined {
  if (provider !== 'youtube-music' && provider !== 'soundcloud') return;
  for (const value of values) {
    const artwork = publicPresenceArtwork('music', value);
    if (artwork && /^https:\/\/i[1-4]\.sndcdn\.com\//.test(artwork) === (provider === 'soundcloud')) return artwork;
  }
}
