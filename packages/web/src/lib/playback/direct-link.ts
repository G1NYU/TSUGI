/** Pasted addresses and paths must never become catalogue searches or search history. */
export const looksLikeMediaAddress = (text: string): boolean =>
  /^(?:(?:https?|file|magnet|ftp|content|data|blob|javascript):|[a-z][a-z0-9+.-]*:\/\/|["']?[a-z]:[\\/]|["']?[\\/]{1,2}|[a-f0-9]{40}$)/i.test(text.trim());

export interface DirectLink {
  url: string;
  name: string;
}

/** A direct user-supplied HTTP video address. No filesystem grant or URL credentials. */
export function parseDirectLink(text: string): DirectLink | null {
  const value = text.trim();
  if (value.length > 4096 || /[\u0000-\u0020\u007f]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (!/^https?:\/\//i.test(value) || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    if (/\.nzb$|\/getnzb\b/i.test(url.pathname) || url.searchParams.get('t') === 'get') return null;
    return { url: value, name: url.hostname };
  } catch { return null; }
}
