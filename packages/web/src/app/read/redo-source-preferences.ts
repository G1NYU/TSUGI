import type { EngineSource, EngineSourceInventory } from '@/lib/hosts/shell/reader-engines';
const STORAGE_KEY = 'tsugi-kotatsu-saved-sources-v1';
const REPOSITORY = 'https://github.com/Kotatsu-Redo/kotatsu-parsers-redo';
const LIMIT = 4096;
export type SavedRedoSource = { engine: 'kotatsu-redo'; repository: typeof REPOSITORY; revision: string; id: string; binding: string; name: string; lang: string };
const hex = (value: unknown, length: number): value is string => typeof value === 'string' && value.length === length && /^[a-f0-9]+$/.test(value);
function valid(value: unknown): value is SavedRedoSource {
  if (!value || typeof value !== 'object') return false;
  const row = value as SavedRedoSource;
  return row.engine === 'kotatsu-redo' && row.repository === REPOSITORY && hex(row.revision,40) && hex(row.binding,64)
    && typeof row.id === 'string' && /^[A-Z_][A-Z_0-9]{3,255}$/.test(row.id)
    && typeof row.name === 'string' && !!row.name.trim() && row.name.length <= 512
    && typeof row.lang === 'string' && row.lang.length <= 64;
}
export function readSavedRedoSources(): SavedRedoSource[] | null {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    if (!Array.isArray(data) || data.length > LIMIT || !data.every(valid) || new Set(data.map(row=>row.id)).size !== data.length) return null;
    return data;
  } catch { return null; }
}
export function sourceSelection(inventory: EngineSourceInventory | null, source: EngineSource): SavedRedoSource | null {
  if (!inventory || inventory.engine !== 'kotatsu-redo' || !inventory.complete || !inventory.nodes.some(row=>row === source)
      || source.identity.engine !== 'kotatsu-redo' || source.identity.kind !== 'source' || source.desktopReadable !== true || source.upstreamBroken || source.pageSupport==='viewer-required') return null;
  const result = {engine:'kotatsu-redo',repository:REPOSITORY,revision:inventory.revision,id:source.identity.id,binding:source.sourceBinding,name:source.name,lang:source.lang};
  return valid(result) ? result : null;
}
export function boundRedoSource(inventory: EngineSourceInventory | null, saved: SavedRedoSource) {
  if (!inventory || inventory.engine !== 'kotatsu-redo' || !inventory.complete || !hex(inventory.revision,40)) return undefined;
  return inventory.nodes.find(row=> row.identity.engine===saved.engine && row.identity.kind==='source' && row.identity.id===saved.id &&
    row.sourceBinding===saved.binding && row.lang===saved.lang);
}
export function currentRedoSource(inventory:EngineSourceInventory|null,saved:SavedRedoSource,statuses?:ReadonlyMap<string,'readable'|'unavailable'|'unverified'>) {
  const source=boundRedoSource(inventory,saved);
  return source&&source.desktopReadable===true&&!source.upstreamBroken&&source.pageSupport!=='viewer-required'&&statuses?.get(saved.id)!=='unavailable'?source:undefined;
}
export function storeSavedRedoSources(previous: SavedRedoSource[] | null, row: SavedRedoSource, add: boolean): SavedRedoSource[] | null {
  if (!previous || !valid(row)) return null;
  const current = readSavedRedoSources();
  if (!current || JSON.stringify(current)!==JSON.stringify(previous)) return null;
  const next = add ? [...previous.filter(old=>old.id!==row.id), row] : previous.filter(old=>old.id!==row.id || old.binding!==row.binding);
  if (next.length>LIMIT) return null;
  try {
    const value=JSON.stringify(next); localStorage.setItem(STORAGE_KEY,value);
    return localStorage.getItem(STORAGE_KEY)===value ? next : null;
  } catch { return null; }
}
