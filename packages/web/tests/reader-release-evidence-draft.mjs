import {createHash} from 'node:crypto';

// TEST-ONLY schema proposal. Never load this from production or seed installed
// profiles from a fixture report. The release system must independently verify
// the native process, report attestation and package integrity before use.
export const MAX_AGE_MS=7*24*60*60*1000;
const hex=(value,length)=>typeof value==='string'&&value.length===length&&/^[a-f0-9]+$/.test(value);
const fresh=(value,now)=>Number.isSafeInteger(value)&&value>=0&&value<=now&&now-value<MAX_AGE_MS;
const id=value=>typeof value==='string'&&/^[A-Z_][A-Z_0-9]{3,255}$/.test(value);
const hash=value=>createHash('sha256').update(value).digest('hex');
export const evidenceDigest=value=>hash(JSON.stringify(value));
const publicAuthorization=new Set(['openly-licensed','public-domain','publisher-authorized-public-sample']);
const releaseKeys=['releaseSourceSha','nativeExecutableSha256','parserRevision','runtimeRevision'];
const validRelease=value=>hex(value?.releaseSourceSha,40)&&hex(value?.nativeExecutableSha256,64)&&hex(value?.parserRevision,40)&&hex(value?.runtimeRevision,64);
const matchRelease=(value,context)=>validRelease(value)&&validRelease(context)&&releaseKeys.every(key=>value[key]===context[key]);

/** A positive candidate requires actual native process report provenance plus
 * an independent trusted CI attestation over the report bytes. An attestation
 * verifier is supplied by the release pipeline, never by arbitrary JSON. */
export async function buildReleaseEvidenceDraft(report,context,verifyReportAttestation){
  if(!(context?.inventory instanceof Map)||!matchRelease(report,context)||report.schemaVersion!==1||report.scope!=='authorized-native-release-assessment'||typeof verifyReportAttestation!=='function'||!Array.isArray(report.records)||report.records.length>10000)throw Error('Release evidence context is not verified.');
  const digest=evidenceDigest(report),attested=await verifyReportAttestation(digest);
  if(!attested?.verified||attested.reportSha256!==digest||attested.workflowRef!==context.trustedWorkflowRef||attested.releaseSourceSha!==context.releaseSourceSha||attested.nativeExecutableSha256!==context.nativeExecutableSha256)throw Error('Evidence report attestation is not verified.');
  const counts=new Map();for(const record of report.records)counts.set(record?.sourceId,(counts.get(record?.sourceId)??0)+1);
  const entries=[];
  for(const record of report.records){
    const source=context.inventory.get(record?.sourceId), count=record?.pageCount;
    if(counts.get(record?.sourceId)!==1||!id(record?.sourceId)||!source||source.identity?.engine!=='kotatsu-redo'||source.identity.kind!=='source'||source.desktopReadable!==true||source.upstreamBroken||source.pageSupport==='viewer-required'||!hex(record.sourceBinding,64)||source.sourceBinding!==record.sourceBinding||record.revision!==context.parserRevision||record.runtimeRevision!==context.runtimeRevision||record.nativeExecutableSha256!==context.nativeExecutableSha256)continue;
    if(record.evidenceLayer!=='native-ipc'||record.liveProviderEvidence!==true||record.publicNoAccount!==true||!publicAuthorization.has(record.authorization)||record.finalStatus!=='readable'||record.assessmentError||record.deterministicFailureObserved||!fresh(record.assessedAt,context.now))continue;
    if(!['inventoryListed','catalogueLoaded','catalogueCoverDecoded','detailCoverDecoded','chapterListLoaded','chapterOpened','saveCloseConfirmed','distinctResumePainted'].every(key=>record[key]===true)||!Number.isSafeInteger(count)||count<3||count>128||!Array.isArray(record.paintedPages)||![0,Math.floor(count/2),count-1].every(index=>record.paintedPages.includes(index)))continue;
    if(typeof record.chapterId!=='string'||!record.chapterId.startsWith(record.sourceId+':')||!/^[-]?\d{1,19}:[-]?\d{1,19}$/.test(record.chapterId.slice(record.sourceId.length+1))||record.mangaId!==record.chapterId.slice(0,record.chapterId.lastIndexOf(':')))continue;
    entries.push({sourceId:record.sourceId,sourceBinding:record.sourceBinding,checkedAt:record.assessedAt,sampleHash:hash(JSON.stringify([record.sourceId,record.mangaId,record.chapterId])),evidence:'authorized-native-public-sample'});
  }
  entries.sort((a,b)=>a.sourceId.localeCompare(b.sourceId));
  return {schemaVersion:1,...Object.fromEntries(releaseKeys.map(key=>[key,context[key]])),platform:'windows-x64',reportSha256:digest,entries};
}

/** Draft offline lookup: trustedManifestSha256 comes from the independently
 * authenticated release package metadata (not a sibling unsigned file).
 * Local negative receipt and static capability always take precedence. */
export function releaseSeedStatus(manifest,context,source,localStatus){
  if(source?.identity?.engine!=='kotatsu-redo'||source.identity.kind!=='source'||source.desktopReadable!==true||source.upstreamBroken||source.pageSupport==='viewer-required'||localStatus==='unavailable')return 'unavailable';
  if(localStatus==='readable')return 'local-readable';
  if(!manifest||typeof manifest!=='object'||!context.releasePackageVerified||!hex(context.trustedManifestSha256,64)||evidenceDigest(manifest)!==context.trustedManifestSha256||!matchRelease(manifest,context)||manifest.schemaVersion!==1||manifest.platform!=='windows-x64'||!hex(manifest.reportSha256,64)||!Array.isArray(manifest.entries)||manifest.entries.length>10000)return 'unverified';
  const matches=manifest.entries.filter(row=>row?.sourceId===source.identity.id);
  if(matches.length!==1)return 'unverified';const row=matches[0];
  if(row.sourceBinding!==source.sourceBinding||!hex(row.sourceBinding,64)||!hex(row.sampleHash,64)||row.evidence!=='authorized-native-public-sample'||!fresh(row.checkedAt,context.now))return 'unverified';
  return 'release-reference-readable';
}
