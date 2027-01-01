import type {SourceMetadata} from './source-metadata';
import type {RegistryExtension} from './native-reader-registry';

// Renderer presentation gate only. Actual install, permission and network authority
// remain native; ordinary Sources refreshes installed registry metadata.
export const SCANCORE_REPO='https://github.com/keiyoushi/extensions/raw/repo/index.pb';
export const SCANCORE_SOURCE_ID='279282683217001983';
const PACKAGE='eu.kanade.tachiyomi.extension.all.peppercarrot';
const SCOPE='peppercarrot-en-episode-1';
type ExactPackage={pkgName:string;versionName:string;versionCodeLong?:string;storeIndexUrl?:string|null;isObsolete:boolean;isInstalled:boolean};
type Candidate=ExactPackage&RegistryExtension&{nativeRoutes?:string|null;nativePageEvidence?:string;nativeScancoreScope?:string};
function exactPackage(row:ExactPackage|undefined|null){return !!row&&row.pkgName===PACKAGE&&row.versionName==='1.6.2'&&row.versionCodeLong==='106002'&&row.storeIndexUrl===SCANCORE_REPO&&!row.isObsolete;}
export function isReviewedScancoreExtension(row:Candidate){return exactPackage(row)&&row.nativeRoutes==='pages'&&row.nativePageEvidence==='live-exact-scope'&&row.nativeScancoreScope===SCOPE&&(row.isInstalled?row.admission==='installed':row.admission==='review-required');}
export function isReviewedScancoreSource(row:SourceMetadata){return row.id===SCANCORE_SOURCE_ID&&row.lang==='all'&&exactPackage(row.extension)&&row.extension?.isInstalled===true&&row.networkPolicyVerified===true&&row.nativePopularSupported===true&&row.nativePageEvidence==='live-exact-scope'&&row.nativeScancoreScope===SCOPE;}
export function findReviewedScancoreSource(rows:readonly SourceMetadata[]){const matches=rows.filter(row=>row.id===SCANCORE_SOURCE_ID);return matches.length===1&&isReviewedScancoreSource(matches[0])?matches[0]:undefined;}
export function checkedScancoreCatalogue(value:unknown){if(!value||typeof value!=='object')return false;const result=value as {mangas?:unknown;hasNextPage?:unknown};return result.hasNextPage===false&&Array.isArray(result.mangas)&&result.mangas.length<=1&&result.mangas.every(row=>!!row&&typeof row==='object'&&row.sourceId===SCANCORE_SOURCE_ID&&Object.hasOwn(row,'scancoreCover'));}
