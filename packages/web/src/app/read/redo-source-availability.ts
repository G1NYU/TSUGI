import type { EngineSourceInventory } from '@/lib/hosts/shell/reader-engines';
import { redoDirectoryHealth } from './redo-directory-health';
import { localRedoHealthReceipts } from './redo-local-health';

export function nativeRedoStatuses(inventory:EngineSourceInventory|null) {
  const now=Date.now();
  return redoDirectoryHealth(inventory,inventory?.nodes??[],localRedoHealthReceipts(inventory,now),now).statuses;
}
export function nativeRedoStatus(inventory:EngineSourceInventory|null,sourceId:string) {
  return nativeRedoStatuses(inventory).get(sourceId)??'unverified';
}

