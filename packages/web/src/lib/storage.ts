export const STORAGE_CHANGED = 'tsugi-storage-changed';
function notifyWorkspaceChange(key:string) {
  if(['tsugi-startup-area-v1','tsugi.landscape.local-only','jellyfin_credentials','aiostreams-web-server','aiostreams-web-servers','aiostreams-web-account-ask-who','aiostreams-web-ask-who'].includes(key) ||
    /^aiostreams-web-(left-user|picked-user|signed-out):/.test(key))window.dispatchEvent(new CustomEvent(STORAGE_CHANGED,{detail:key}));
}
/** localStorage that tolerates private windows and blocked site data. */
export const storage = {
  get<T>(key: string): T | null {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  },
  set(key: string, value: unknown): void {
    try {
      const serialized = JSON.stringify(value);
      if(localStorage.getItem(key)===serialized)return;
      localStorage.setItem(key, serialized);
      notifyWorkspaceChange(key);
    } catch {}
  },
  remove(key: string): void {
    try {
      if(localStorage.getItem(key)===null)return;
      localStorage.removeItem(key);
      notifyWorkspaceChange(key);
    } catch {}
  },
};

/** A map kept in storage, dropping its oldest entries past `max`. */
export function storedMap<T>(key: string, max: number) {
  const read = () => storage.get<Record<string, T>>(key) ?? {};
  return {
    get: (id: string): T | undefined => read()[id],
    set(id: string, value: T | undefined): void {
      const { [id]: _, ...rest } = read();
      const entries = Object.entries(rest);
      if (value !== undefined) entries.push([id, value]);
      storage.set(key, Object.fromEntries(entries.slice(-max)));
    },
  };
}
