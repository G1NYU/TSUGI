import { describe, expect, it } from 'vitest';
import { canInstallReaderExtension, canUpdateReaderExtension, checkedNativeExtensionResult, checkedSourcePermission, checkedSourceRevocation } from '../src/app/read/native-reader-registry';

const row = { isInstalled:false, isObsolete:false, storeIndexUrl:'https://repository.example.invalid/index.pb' };
const identifier='922337203685477000';
const available = {metadataOrigins:['https://metadata.example.invalid'],mediaOrigins:[],capabilities:15,operations:['popular','search','details','pages']};
const permission = {source:identifier,package:'org.tsugi.fixture',versionCodeLong:'106001',artifactSha256:'a'.repeat(64),catalogSha256:'b'.repeat(64),status:'review-required',reason:null,available,approved:null,networkPolicyVerified:false};

describe('native Reader registry UI contract',()=>{
  it('blocks metadata-only, untrusted, conflicting, obsolete and unknown native admission, retaining legacy behavior',()=>{
    for(const admission of ['metadata-only','untrusted','ambiguous','owned-elsewhere','obsolete','installed',undefined] as const)
      expect(canInstallReaderExtension({...row,admission},true)).toBe(false);
    expect(canInstallReaderExtension({...row,admission:'review-required'},true)).toBe(true);
    expect(canInstallReaderExtension({...row,admission:'review-required',storeIndexUrl:null},true)).toBe(false);
    expect(canInstallReaderExtension(row,false)).toBe(true);
    expect(canUpdateReaderExtension({...row,isInstalled:true,hasUpdate:true,admission:'installed'},true)).toBe(true);
    expect(canUpdateReaderExtension({...row,isInstalled:true,hasUpdate:true,admission:'owned-elsewhere'},true)).toBe(false);
    expect(canUpdateReaderExtension({...row,isInstalled:true,hasUpdate:true,isObsolete:true},false)).toBe(false);
  });
  it('does not interpret cancellation or unrelated native results as installation',()=>{
    expect(checkedNativeExtensionResult({status:'cancelled'},'org.tsugi.fixture','install').status).toBe('cancelled');
    expect(checkedNativeExtensionResult({status:'installed',package:'org.tsugi.fixture',action:'update',versionName:'1.6.1',versionCodeLong:'106001'},'org.tsugi.fixture','update').status).toBe('installed');
    expect(()=>checkedNativeExtensionResult({status:'installed',package:'org.other',action:'update',versionName:'1.6.1',versionCodeLong:'106001'},'org.tsugi.fixture','update')).toThrow();
  });
  it('accepts only exact source permission identity and coherent reviewed operations',()=>{
    expect(checkedSourcePermission(permission,identifier).available.operations).not.toContain('image');
    for(const bad of [{...permission,source:'922337203685477001'},{...permission,available:{...available,metadataOrigins:['https://metadata.example.invalid/private']}},
      {...permission,available:{...available,capabilities:31}},{...permission,available:{...available,operations:['popular','popular']}},
      {...permission,status:'approved',approved:{...available,mediaOrigins:['https://other.invalid']}},
      {...permission,status:'review-required',networkPolicyVerified:true}]) expect(()=>checkedSourcePermission(bad,identifier)).toThrow();
    expect(checkedSourcePermission({...permission,status:'approved',approved:available},identifier).networkPolicyVerified).toBe(false);
    expect(checkedSourceRevocation({status:'revoked',source:identifier,revoked:true},identifier).revoked).toBe(true);
    expect(()=>checkedSourceRevocation({status:'revoked',source:'1',revoked:true},identifier)).toThrow();
  });
});
