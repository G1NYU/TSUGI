import type { EngineSource } from '@/lib/hosts/shell/reader-engines';
import type { RedoCommunityRegion } from '@/lib/hosts/shell/reading';

export const COMMUNITY_REGIONS = ['EU','NA','LATAM','APAC','SOUTH_ASIA','MENA','AFRICA','OTHER'] as const;
export const COMMUNITY_MIN_SAMPLES=10;
const DAY=86400;
export type SearchSignal={sourceId:string;stability:number;samples:number};
export type CommunitySearchSnapshot={region:RedoCommunityRegion;generatedAt:number;fetchedAt:number;stale:boolean;sources:SearchSignal[]};
const exact=(row:Record<string,unknown>,keys:string[])=>Object.keys(row).length===keys.length&&keys.every(key=>Object.prototype.hasOwnProperty.call(row,key));
function record(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Community search signal unavailable');return value as Record<string,unknown>;}
export function communitySnapshotCurrent(snapshot:CommunitySearchSnapshot,now:number){return Number.isSafeInteger(now)&&snapshot.generatedAt<=snapshot.fetchedAt&&snapshot.fetchedAt<=now&&now-snapshot.generatedAt<DAY&&now-snapshot.fetchedAt<DAY;}
export function parseCommunitySearchSnapshot(value:unknown,region:RedoCommunityRegion,now:number):CommunitySearchSnapshot {
  const row=record(value);
  if(!exact(row,['region','generatedAt','fetchedAt','stale','sources'])||row.region!==region||!COMMUNITY_REGIONS.includes(region)||
    !Number.isSafeInteger(row.generatedAt)||Number(row.generatedAt)<0||!Number.isSafeInteger(row.fetchedAt)||Number(row.fetchedAt)<0||typeof row.stale!=='boolean'||!Array.isArray(row.sources)||row.sources.length>4096)throw Error('Community search signal unavailable');
  const seen=new Set<string>();
  const sources=row.sources.map(value=>{const signal=record(value);
    if(!exact(signal,['sourceId','stability','samples'])||typeof signal.sourceId!=='string'||!/^[A-Z_][A-Z_0-9]{3,255}$/.test(signal.sourceId)||seen.has(signal.sourceId)||
      typeof signal.stability!=='number'||!Number.isFinite(signal.stability)||signal.stability<0||signal.stability>1||!Number.isSafeInteger(signal.samples)||Number(signal.samples)<1||Number(signal.samples)>2147483647)throw Error('Community search signal unavailable');
    seen.add(signal.sourceId);return {sourceId:signal.sourceId,stability:signal.stability,samples:Number(signal.samples)};});
  const snapshot={region,generatedAt:Number(row.generatedAt),fetchedAt:Number(row.fetchedAt),stale:row.stale,sources};
  if(!communitySnapshotCurrent(snapshot,now))throw Error('Community search signal unavailable');
  return snapshot;
}
export function communitySignalIndex(snapshot:CommunitySearchSnapshot|null,now:number){return new Map(snapshot&&communitySnapshotCurrent(snapshot,now)?snapshot.sources.map(row=>[row.sourceId,row] as const):[]);}
// Caller supplies the existing filtered eligible/readable set. This ordering
// cannot admit a source or change its reading-health status.
export function rankCommunitySources(rows:readonly EngineSource[],signals:ReadonlyMap<string,SearchSignal>):EngineSource[]{
  const known=(row:EngineSource)=>row.identity.engine==='kotatsu-redo'&&row.identity.kind==='source'&&row.desktopReadable===true&&!row.upstreamBroken?signals.get(row.identity.id):undefined;
  return rows.slice().sort((a,b)=>{const sa=known(a),sb=known(b),ka=!!sa&&sa.samples>=COMMUNITY_MIN_SAMPLES,kb=!!sb&&sb.samples>=COMMUNITY_MIN_SAMPLES;
    if(ka!==kb)return ka?-1:1;
    if(ka&&kb)return sb!.stability-sa!.stability||sb!.samples-sa!.samples||a.name.localeCompare(b.name)||a.identity.id.localeCompare(b.identity.id);
    return a.name.localeCompare(b.name)||a.identity.id.localeCompare(b.identity.id);});
}
