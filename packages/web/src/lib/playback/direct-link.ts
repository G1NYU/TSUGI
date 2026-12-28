import { youTubeId } from './youtube-id';
/** Pasted addresses and paths must never become catalogue searches or search history. */
export const looksLikeMediaAddress = (text: string): boolean =>
  /^(?:(?:https?|file|magnet|ftp|content|data|blob|javascript):|[a-z][a-z0-9+.-]*:\/\/|["']?[a-z]:[\\/]|["']?[\\/]{1,2}|[a-f0-9]{40}$)/i.test(text.trim());

export type DirectLink = {url:string;name:string;grant?:never;youtubeId?:never}|{grant:string;name:string;url?:never;youtubeId?:never}|{youtubeId:string;name:string;url?:never;grant?:never};

/** A path is only a picker hint, never permission to load a file. */
export function parseLocalVideoPath(text:string): string | null {
  let value=text.trim().replace(/^"(.+)"$/,'$1');
  if(/^file:/i.test(value)) {
    try {const url=new URL(value);if(url.host||url.search||url.hash)return null;value=decodeURIComponent(url.pathname).replace(/^\/(?=[a-z]:\/)/i,'');} catch{return null;}
  }
  if(value.length>4096||!/^([a-z]:[\\/])/i.test(value)||/[\u0000-\u001f\u007f]/.test(value)||value.slice(2).includes(':')||!/\.(mp4|mkv|webm|mov|avi|m4v|mpg|mpeg|ts|m2ts)$/i.test(value))return null;
  return value;
}

/** A direct user-supplied HTTP video address. No filesystem grant or URL credentials. */
export function parseDirectLink(text: string): DirectLink | null {
  const value = text.trim();
  if (value.length > 4096 || /[\u0000-\u0020\u007f]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (!/^https?:\/\//i.test(value) || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    if (/\.nzb$|\/getnzb\b/i.test(url.pathname) || url.searchParams.get('t') === 'get') return null;
    const id = youTubeId(value);
    if (id) return {youtubeId:id,name:'YouTube'};
    // A YouTube navigation/playlist page is not a direct playable video.
    if (['youtu.be','youtube.com','youtube-nocookie.com'].includes(url.hostname.replace(/^(www|m)\./,''))) return null;
    return { url: value, name: url.hostname };
  } catch { return null; }
}
