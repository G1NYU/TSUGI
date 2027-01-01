import assert from 'node:assert/strict';
import {test} from 'node:test';
import {assessAuthorizedNativeSources} from './reader-native-source-assessment.mjs';
import {buildReleaseEvidenceDraft,evidenceDigest,releaseSeedStatus,MAX_AGE_MS} from './reader-release-evidence-draft.mjs';
const sourceId='AUTHORED_SCHEMA_CASE',sourceBinding='b'.repeat(64),now=Date.now();
const source={identity:{engine:'kotatsu-redo',kind:'source',id:sourceId},sourceBinding,desktopReadable:true};
const context={releaseSourceSha:'a'.repeat(40),nativeExecutableSha256:'c'.repeat(64),parserRevision:'d'.repeat(40),runtimeRevision:'e'.repeat(64),trustedWorkflowRef:'fixture-schema-only',inventory:new Map([[sourceId,source]]),now};
// Fabricated schema assertions only. No actual provider, process or release evidence.
const fakeNativeRecord={sourceId,sourceBinding,revision:context.parserRevision,runtimeRevision:context.runtimeRevision,nativeExecutableSha256:context.nativeExecutableSha256,evidenceLayer:'native-ipc',liveProviderEvidence:true,publicNoAccount:true,authorization:'openly-licensed',finalStatus:'readable',assessedAt:now,inventoryListed:true,catalogueLoaded:true,catalogueCoverDecoded:true,detailCoverDecoded:true,chapterListLoaded:true,chapterOpened:true,saveCloseConfirmed:true,distinctResumePainted:true,pageCount:3,paintedPages:[0,1,2],chapterId:sourceId+':42:71',mangaId:sourceId+':42'};
const report=records=>({schemaVersion:1,scope:'authorized-native-release-assessment',releaseSourceSha:context.releaseSourceSha,nativeExecutableSha256:context.nativeExecutableSha256,parserRevision:context.parserRevision,runtimeRevision:context.runtimeRevision,records});
const attested=async digest=>({verified:true,reportSha256:digest,workflowRef:context.trustedWorkflowRef,releaseSourceSha:context.releaseSourceSha,nativeExecutableSha256:context.nativeExecutableSha256});
test('requires independent trusted report attestation and exact release context',async()=>{
 await assert.rejects(buildReleaseEvidenceDraft(report([fakeNativeRecord]),context,async()=>({verified:false})));
 await assert.rejects(buildReleaseEvidenceDraft({...report([fakeNativeRecord]),parserRevision:'f'.repeat(40)},context,attested));
 const result=await buildReleaseEvidenceDraft(report([fakeNativeRecord]),context,attested);assert.equal(result.entries.length,1);assert.equal(result.entries[0].sourceId,sourceId);assert.ok(!JSON.stringify(result).includes(fakeNativeRecord.chapterId));
});
test('synthetic, private-account, missing proof, stale and ambiguous observations do not produce a seed',async()=>{
 for(const change of [{evidenceLayer:'authored-renderer-bridge'},{liveProviderEvidence:false},{publicNoAccount:false},{authorization:'owner-authorized'},{finalStatus:'unavailable'},{deterministicFailureObserved:true},{catalogueCoverDecoded:false},{detailCoverDecoded:false},{paintedPages:[0,1]},{distinctResumePainted:false},{sourceBinding:'f'.repeat(64)},{nativeExecutableSha256:'f'.repeat(64)},{assessedAt:now-MAX_AGE_MS}]){
  const result=await buildReleaseEvidenceDraft(report([{...fakeNativeRecord,...change}]),context,attested);assert.deepEqual(result.entries,[]);
 }
 assert.deepEqual((await buildReleaseEvidenceDraft(report([fakeNativeRecord,fakeNativeRecord]),context,attested)).entries,[]);
});
test('offline package integrity, exact current binding, expiry and local negative receipt control seed lookup',async()=>{
 const manifest=await buildReleaseEvidenceDraft(report([fakeNativeRecord]),context,attested);
 const trusted={...context,releasePackageVerified:true,trustedManifestSha256:evidenceDigest(manifest)};
 assert.equal(releaseSeedStatus(manifest,trusted,source,'unverified'),'release-reference-readable');
 assert.equal(releaseSeedStatus(manifest,trusted,source,'unavailable'),'unavailable');
 assert.equal(releaseSeedStatus(manifest,trusted,{...source,pageSupport:'viewer-required'},'local-readable'),'unavailable');
 assert.equal(releaseSeedStatus(manifest,{...trusted,releasePackageVerified:false},source,'unverified'),'unverified');
 assert.equal(releaseSeedStatus(manifest,{...trusted,runtimeRevision:'f'.repeat(64)},source,'unverified'),'unverified');
 assert.equal(releaseSeedStatus(manifest,trusted,{...source,sourceBinding:'f'.repeat(64)},'unverified'),'unverified');
 assert.equal(releaseSeedStatus(manifest,{...trusted,now:now+MAX_AGE_MS},source,'unverified'),'unverified');
 assert.equal(releaseSeedStatus({...manifest,entries:[]},trusted,source,'unverified'),'unverified');
 assert.equal(releaseSeedStatus(null,trusted,source,'unverified'),'unverified');
});

test('native orchestrator rejects unapproved or ambiguous descriptors before opening any profile',async()=>{
 const releaseContext={releaseSourceSha:context.releaseSourceSha,nativeExecutableSha256:context.nativeExecutableSha256,parserRevision:context.parserRevision,runtimeRevision:context.runtimeRevision};let opened=0;
 const descriptor={sourceId,sourceBinding,revision:context.parserRevision,runtimeRevision:context.runtimeRevision,authorization:'owner-authorized',title:'Controlled schema title',pageCount:3,chapterId:sourceId+':42:71'};
 const openDisposablePage=async()=>{opened++;throw Error('not actually launched');},verifyNativeHost=async()=>null;
 for(const descriptors of [[],[descriptor,descriptor],[{...descriptor,authorization:'unspecified'}],[{...descriptor,chapterId:'WRONG:42:71'}],[{...descriptor,pageCount:500}]])await assert.rejects(assessAuthorizedNativeSources({descriptors,releaseContext,openDisposablePage,verifyNativeHost}));assert.equal(opened,0);
});
