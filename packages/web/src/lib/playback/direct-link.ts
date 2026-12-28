import { youTubeId } from './youtube-id';
/** Pasted addresses and paths must never become catalogue searches or search history. */
export const looksLikeMediaAddress = (text: string): boolean =>
  /^(?:(?:https?|file|magnet|ftp|content|data|blob|javascript):|[a-z][a-z0-9+.-]*:\/\/|["']?[a-z]:[\\/]|["']?[\\/]{1,2}|[a-f0-9]{40}$|[a-z2-7]{32}$)/i.test(text.trim());

export interface DirectTorrent {hash:string;trackers:string[]}
export type DirectLink =
  | {url:string;name:string;grant?:never;youtubeId?:never;torrent?:never}
  | {grant:string;name:string;url?:never;youtubeId?:never;torrent?:never}
  | {youtubeId:string;name:string;url?:never;grant?:never;torrent?:never}
  | {torrent:DirectTorrent;name:string;url?:never;grant?:never;youtubeId?:never};

function normalizeHash(value:string):string|null{
  if(/^[a-f0-9]{40}$/i.test(value))return value.toLowerCase();
  if(!/^[a-z2-7]{32}$/i.test(value))return null;
  let bits=0,buffer=0,hex='';
  for(const char of value.toUpperCase()){
    buffer=(buffer<<5)|'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(char);bits+=5;
    if(bits>=8){bits-=8;hex+=((buffer>>bits)&255).toString(16).padStart(2,'0');}
  }
  return hex.length===40?hex:null;
}

export function parseDirectTorrent(value:string):DirectTorrent|null{
  const bare=normalizeHash(value);if(bare)return {hash:bare,trackers:[]};
  if(!/^magnet:\?/i.test(value)||value.length>4096)return null;
  try{
    const url=new URL(value);const hashes=url.searchParams.getAll('xt').map(x=>/^urn:btih:(.+)$/i.exec(x)?.[1]).filter((x):x is string=>!!x).map(normalizeHash);
    if(hashes.length!==1||!hashes[0])return null;
    const trackers=[...new Set(url.searchParams.getAll('tr'))];
    if(trackers.length>16||trackers.some(a=>{
      try{const u=new URL(a);return a.length>2048||!['https:','http:','udp:'].includes(u.protocol)||!u.hostname||!!u.username||!!u.password||!!u.hash;}catch{return true;}
    }))return null;
    return {hash:hashes[0],trackers};
  }catch{return null;}
}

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
  const torrent=parseDirectTorrent(value);
  // The actual display label is translated by Spotlight/LinkPlayer. BTIH is a protocol identifier.
  // eslint-disable-next-line lingui/no-unlocalized-strings
  if(torrent)return {torrent,name:"BTIH"};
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
