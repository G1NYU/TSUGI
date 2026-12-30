// Authored-fixture-only native C ABI. Exact reviewed controller remains unchanged.
#include "ordinary_controller.hpp"
#include <memory>
#include <cstring>
using namespace tsugi_reader_lab;
namespace {
// Fixed non-sensitive phase codes only, not paths or exception text.
thread_local uint32_t phase=0;
struct Sd {
 PSECURITY_DESCRIPTOR p=nullptr;
 SECURITY_ATTRIBUTES attrs{sizeof(SECURITY_ATTRIBUTES),nullptr,FALSE};
 explicit Sd(const std::wstring& acl){require(ConvertStringSecurityDescriptorToSecurityDescriptorW(acl.c_str(),SDDL_REVISION_1,&p,nullptr)!=0,"fixture SDDL");attrs.lpSecurityDescriptor=p;}
 ~Sd(){LocalFree(p);}
};
std::wstring sidstr(PSID sid){LPWSTR p=nullptr;require(ConvertSidToStringSidW(sid,&p)!=0,"fixture SID");std::wstring s(p);LocalFree(p);return s;}
// The fixture root is the existing CurrentUser::create_root owner-only
// directory. Check its actual held object again, not a path ACL snapshot.
void verify_host_root(HANDLE h,PSID user){
 PSID owner=nullptr;PACL acl=nullptr;PSECURITY_DESCRIPTOR sd=nullptr;
 auto status=GetSecurityInfo(h,SE_FILE_OBJECT,OWNER_SECURITY_INFORMATION|DACL_SECURITY_INFORMATION,&owner,nullptr,&acl,nullptr,&sd);
 struct Release{PSECURITY_DESCRIPTOR p;~Release(){if(p)LocalFree(p);}}release{sd};
 require(status==ERROR_SUCCESS&&owner&&EqualSid(owner,user)&&acl&&acl->AceCount==1,"native host root exact owner-only ACL");
 SECURITY_DESCRIPTOR_CONTROL control{};DWORD revision=0;
 require(GetSecurityDescriptorControl(sd,&control,&revision)&&(control&SE_DACL_PROTECTED)&&(control&SE_DACL_PRESENT),"native host root protected DACL");
 void* raw=nullptr;require(GetAce(acl,0,&raw)!=0,"native host root ACE");
 auto* ace=static_cast<ACCESS_ALLOWED_ACE*>(raw);
 require(ace->Header.AceType==ACCESS_ALLOWED_ACE_TYPE&&ace->Header.AceFlags==(OBJECT_INHERIT_ACE|CONTAINER_INHERIT_ACE)&&
         ace->Mask==FILE_ALL_ACCESS&&EqualSid(&ace->SidStart,user),"native host root exact current-user rights");
}
std::wstring hex(const BYTE* bytes,size_t n){
 const wchar_t* digits=L"0123456789abcdef";std::wstring out;out.reserve(n*2);
 for(size_t i=0;i<n;i++){out+=digits[bytes[i]>>4];out+=digits[bytes[i]&15];}return out;
}
// Full 256-bit manifest digest, lowercase base32 (no padding). Compact
// filesystem key avoids classic Win32 path limits without dropping digest
// bits or introducing case-sensitive aliases on Windows.
std::wstring generation_key(const char* manifestSha){
 require(manifestSha&&hex_digest(manifestSha),"exact lowercase manifest key");
 auto nibble=[](char c)->unsigned{return c<='9'?unsigned(c-'0'):unsigned(c-'a'+10);};
 const wchar_t alphabet[]=L"abcdefghijklmnopqrstuvwxyz234567";
 uint32_t accumulator=0;unsigned bits=0;std::wstring key;key.reserve(52);
 for(size_t i=0;i<64;i+=2){
   accumulator=(accumulator<<8)|(nibble(manifestSha[i])<<4)|nibble(manifestSha[i+1]);bits+=8;
   while(bits>=5){bits-=5;key+=alphabet[(accumulator>>bits)&31];}
 }
 if(bits)key+=alphabet[(accumulator<<(5-bits))&31];
 require(key.size()==52,"complete compact 256-bit generation key");return key;
}
// Stable per actual owned host root and Windows user, not a renderer
// identifier, mutable path name, source ID supplied by a caller, or credential.
std::wstring stable_profile_name(HANDLE root,PSID user){
 FILE_ID_INFO info{};
 require(GetFileInformationByHandleEx(root,FileIdInfo,&info,sizeof(info))!=0,"native host root stable file identity");
 require(IsValidSid(user)!=0,"native host root user SID");
 const auto sidBytes=GetLengthSid(user);require(sidBytes>=8&&sidBytes<=SECURITY_MAX_SID_SIZE,"native host root SID length");
 const char domain[]="TSUGI.authored.reader.fixture.profile.v1";
 std::vector<BYTE> witness;
 auto append=[&](const void* p,size_t n){auto first=static_cast<const BYTE*>(p);witness.insert(witness.end(),first,first+n);};
 append(domain,sizeof(domain));append(&sidBytes,sizeof(sidBytes));append(user,sidBytes);
 append(&info.VolumeSerialNumber,sizeof(info.VolumeSerialNumber));append(info.FileId.Identifier,sizeof(info.FileId.Identifier));
 struct HashState{BCRYPT_ALG_HANDLE alg=nullptr;BCRYPT_HASH_HANDLE hash=nullptr;std::vector<BYTE> object;~HashState(){if(hash)BCryptDestroyHash(hash);if(alg)BCryptCloseAlgorithmProvider(alg,0);}}state;
 require(BCryptOpenAlgorithmProvider(&state.alg,BCRYPT_SHA256_ALGORITHM,nullptr,0)==0,"profile identity SHA-256");
 ULONG bytes=0,got=0;
 require(BCryptGetProperty(state.alg,BCRYPT_OBJECT_LENGTH,reinterpret_cast<PUCHAR>(&bytes),sizeof(bytes),&got,0)==0&&got==sizeof(bytes)&&bytes>0&&bytes<=65536,"profile identity SHA object");
 state.object.resize(bytes);
 require(BCryptCreateHash(state.alg,&state.hash,state.object.data(),bytes,nullptr,0,0)==0&&
         BCryptHashData(state.hash,witness.data(),static_cast<ULONG>(witness.size()),0)==0,"profile identity SHA update");
 BYTE hash[32]{};require(BCryptFinishHash(state.hash,hash,sizeof(hash),0)==0,"profile identity SHA-256 digest");
 return L"TSUGI.fixture."+hex(hash,16);
}
struct Profile {
 std::wstring name;PSID sid=nullptr;
 explicit Profile(std::wstring n):name(std::move(n)){
   phase=1;
   require(name.size()==46&&name.rfind(L"TSUGI.fixture.",0)==0&&name.find_first_not_of(L"0123456789abcdef",14)==std::wstring::npos,"owned stable fixture profile name");
   // The exact name is derived from a held private root FileId and current
   // user. The OS must attest the same derived SID on initial creation.
   PSID derived=nullptr,created=nullptr;
   struct SidGuard{PSID& p;~SidGuard(){if(p)FreeSid(p);}}derivedGuard{derived},createdGuard{created};
   require(SUCCEEDED(DeriveAppContainerSidFromAppContainerName(name.c_str(),&derived))&&derived&&IsValidSid(derived),"derive stable fixture AppContainer SID");
   phase=2;
   auto hr=CreateAppContainerProfile(name.c_str(),L"TSUGI authored Reader fixture",L"Disposable synthetic test only",nullptr,0,&created);
   if(SUCCEEDED(hr)){require(created&&EqualSid(created,derived),"created exact derived AppContainer SID");}
   else require(hr==HRESULT_FROM_WIN32(ERROR_ALREADY_EXISTS),"create or reuse exact fixture profile");
   sid=derived;derived=nullptr;
 }
 // Stable OS profile is retained across app processes. Explicit future
 // reviewed uninstall/cleanup owns removal; never delete an existing profile
 // during ordinary app shutdown. No runtime secrets in this authored fixture.
 ~Profile(){if(sid)FreeSid(sid);}
};
struct Entry{const wchar_t* relative;uint64_t size;const char* sha;};
struct Generation {
 Handle root_pin;
 std::unique_ptr<Profile> profile;
 fs::path stage;
 std::wstring dataAcl;
 std::vector<ManifestEntry> manifest;
 std::unique_ptr<VerifiedBundle> verified;
 uint64_t copied_bytes=0;
 bool recovered_pending=false;
 bool callback_fixture=false;
 Generation(const fs::path& source,const fs::path& hostRoot,const char* manifestSha,const Entry* entries,size_t count){
   const auto started=GetTickCount64();
   phase=3;
   // This private fixture accepts only the exact independently verified
   // pruned package manifest. The Rust caller also deserializes and pins it.
   const bool direct=manifestSha&&std::string(manifestSha)=="53059cc6ab249d61b77b2bf861b640f92610f571307e4006ccbff15003078ee6"&&count==256;
   callback_fixture=manifestSha&&std::string(manifestSha)=="f6aa80cabc79b2612c8a1f0c351df633cd4cb48d0f1ed071fd9fea02b30a7a4e"&&count==258;
   require((direct||callback_fixture)&&entries&&source.is_absolute()&&hostRoot.is_absolute()&&source==source.lexically_normal()&&hostRoot==hostRoot.lexically_normal()&&hostRoot.filename()==L"reader-host"&&source!=hostRoot,"exact fixture manifest generation");
   Handle token;require(OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&token.h)!=0,"parent token");
   require(tokenword(token.h,TokenElevation)==0&&tokenword(token.h,TokenIsAppContainer)==0&&integrity(token.h)==SECURITY_MANDATORY_MEDIUM_RID&&!admin_enabled(token.h),"genuine non-elevated medium parent");
   auto info=tokeninfo(token.h,TokenUser);auto user=reinterpret_cast<TOKEN_USER*>(info.data())->User.Sid;
   phase=17;
   require(hostRoot.native().size()<MAX_PATH-12&&(source/L"manifest.json").native().size()<MAX_PATH,"native fixture root/source manifest path exceeds reviewed Windows limit");
   phase=3;
   // Independently bind the exact source manifest hash; Rust owns all original
   // source path pins and typed entry admission throughout this constructor.
   Handle sourceManifest(CreateFileW((source/L"manifest.json").c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
   BY_HANDLE_FILE_INFORMATION mi{};
   require(sourceManifest.valid()&&GetFileInformationByHandle(sourceManifest.h,&mi)&&!(mi.dwFileAttributes&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT))&&mi.nFileSizeHigh==0&&mi.nFileSizeLow>0&&mi.nFileSizeLow<=1024*1024,"exact original manifest object");
   require(digest_file(sourceManifest.h,mi.nFileSizeLow)==manifestSha,"exact original manifest digest");
   phase=4;
   root_pin=pin_directory(hostRoot);verify_host_root(root_pin.h,user);
   const auto key=generation_key(manifestSha);
   stage=hostRoot/(L"g-"+key);
   std::set<std::wstring> aliases;uint64_t total=0;
   for(size_t i=0;i<count;i++){
     auto e=entries[i];require(e.relative&&e.sha&&relative(e.relative)&&hex_digest(e.sha)&&e.size<=256ull*1024*1024&&total<=512ull*1024*1024-e.size,"owned manifest bounds");
     total+=e.size;require(aliases.insert(folded(e.relative)).second,"unique fixture manifest");
     manifest.push_back({e.relative,e.size,e.sha});
   }
   const auto sourceName=folded(source.generic_wstring())+L"/";
   const auto hostName=folded(hostRoot.generic_wstring())+L"/";
   require(sourceName.rfind(hostName,0)!=0&&hostName.rfind(sourceName,0)!=0,"disjoint native source and stage roots");
   // Report only numeric path geometry, never user paths. The old literal
   // hex component could push an otherwise valid bundle past MAX_PATH.
   size_t oldLongest=0,compactLongest=0,compactDirLongest=0,sourceLongest=0;
   const auto oldPending=hostRoot/(L".pending-"+std::wstring(manifestSha,manifestSha+64));
   const auto compactPending=hostRoot/(L"p-"+key);
   for(auto& e:manifest){
     oldLongest=(std::max)(oldLongest,(oldPending/e.relative).native().size());
     auto target=compactPending/e.relative;
     compactLongest=(std::max)(compactLongest,target.native().size());
     compactDirLongest=(std::max)(compactDirLongest,target.parent_path().native().size());
     sourceLongest=(std::max)(sourceLongest,(source/e.relative).native().size());
   }
   std::printf("manifest generation path geometry: old_hex_max_chars=%zu compact_max_chars=%zu compact_dir_max_chars=%zu source_max_chars=%zu\n",oldLongest,compactLongest,compactDirLongest,sourceLongest);
   // Explicitly refuse before creating an OS profile, pending stage or
   // copying any bytes when the exact native-owned profile is too long for
   // the currently reviewed DOS-path controller. No global path policy.
   phase=17;
   require(compactLongest<MAX_PATH&&compactDirLongest<MAX_PATH-12&&sourceLongest<MAX_PATH,"manifest generation path exceeds reviewed Windows limit");
   profile=std::make_unique<Profile>(stable_profile_name(root_pin.h,user));
   auto u=sidstr(user),app=sidstr(profile->sid);
   auto base=L"O:"+u+L"D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;"+u+L")";
   Sd readAcl(base+L"(A;OICI;GRGX;;;"+app+L")");
   dataAcl=base+L"(A;OICI;0x1301bf;;;"+app+L")S:(ML;OICI;NW;;;LW)";
   BOOL present=FALSE,defaulted=FALSE;PACL dacl=nullptr;
   require(GetSecurityDescriptorDacl(readAcl.p,&present,&dacl,&defaulted)!=0&&present&&dacl,"stage DACL");
   const DWORD exists=GetFileAttributesW(stage.c_str());
   if(exists==INVALID_FILE_ATTRIBUTES){
     const auto error=GetLastError();require(error==ERROR_FILE_NOT_FOUND||error==ERROR_PATH_NOT_FOUND,"generation lookup failed");
     // First use only. Build at the exact manifest-addressed pending name,
     // publish atomically without replacement, then verify every byte at the
     // final name. After interruption a complete pending generation may be
     // verified and adopted; an incomplete one is refused (no endless copies,
     // no implicit deletion or repair).
     phase=5;
     const auto pending=hostRoot/(L"p-"+key);
     const DWORD pendingAttributes=GetFileAttributesW(pending.c_str());
     if(pendingAttributes==INVALID_FILE_ATTRIBUTES){
       const auto error=GetLastError();require(error==ERROR_FILE_NOT_FOUND||error==ERROR_PATH_NOT_FOUND,"pending generation lookup failed");
       require(CreateDirectoryW(pending.c_str(),&readAcl.attrs)!=0,"fresh immutable generation staging root");
       auto pending_pin=pin_directory(pending);
       std::set<fs::path> dirs{pending};
       for(auto& e:manifest){
         auto to=pending/e.relative,from=source/e.relative;
         std::vector<fs::path> chain;
         for(auto p=to.parent_path();p!=pending;p=p.parent_path())chain.push_back(p);
         phase=6;
         for(auto i=chain.rbegin();i!=chain.rend();i++)if(dirs.insert(*i).second){
           require(CreateDirectoryW(i->c_str(),&readAcl.attrs)!=0,"fresh stage directory");
         }
         phase=7;
         if(!CopyFileW(from.c_str(),to.c_str(),TRUE)){
           const DWORD error=GetLastError();
           const DWORD sourceAttributes=GetFileAttributesW(from.c_str()),parentAttributes=GetFileAttributesW(to.parent_path().c_str());
           std::fprintf(stderr,"fixture generation copy refused: code=%lu source_chars=%zu target_chars=%zu parent_chars=%zu source_exists=%d parent_exists=%d\n",error,from.native().size(),to.native().size(),to.parent_path().native().size(),sourceAttributes!=INVALID_FILE_ATTRIBUTES,parentAttributes!=INVALID_FILE_ATTRIBUTES);
           SetLastError(error);require(false,"copy exact staged fixture file");
         }
         copied_bytes+=e.bytes;
         phase=8;
         require(SetNamedSecurityInfoW(to.wstring().data(),SE_FILE_OBJECT,DACL_SECURITY_INFORMATION|PROTECTED_DACL_SECURITY_INFORMATION,nullptr,nullptr,dacl,nullptr)==ERROR_SUCCESS,"protected staged fixture file ACL");
       }
       pending_pin.reset();
     }else{
       phase=16;
       require((pendingAttributes&FILE_ATTRIBUTE_DIRECTORY)&&!(pendingAttributes&FILE_ATTRIBUTE_REPARSE_POINT),"interrupted pending generation ordinary root");
       // Verify before adopting a previously interrupted pending directory.
       // Release its pins only for the atomic move, then verify the final
       // actual object again; no executable uses the temporary path.
       auto prior=std::make_unique<VerifiedBundle>(pending,manifest);
       prior->verify_acl(user,profile->sid);prior.reset();recovered_pending=true;
     }
     phase=15;
     require(MoveFileExW(pending.c_str(),stage.c_str(),MOVEFILE_WRITE_THROUGH)!=0,"publish new generation without replacement");
   }else{
     // Existing generation is never modified, copied over, or silently
     // repaired. Exact byte, ACL, inventory and real held file-ID checks below
     // must all pass again before each new app's first use.
     require((exists&FILE_ATTRIBUTE_DIRECTORY)&&!(exists&FILE_ATTRIBUTE_REPARSE_POINT),"existing generation ordinary root");
   }
   phase=9;
   verified=std::make_unique<VerifiedBundle>(stage,manifest);
   phase=10;verified->verify_acl(user,profile->sid);
   std::printf("immutable authored generation %s copied_bytes=%llu ready_ms=%llu\n",
       copied_bytes?"published":recovered_pending?"recovered":"reused",(unsigned long long)copied_bytes,(unsigned long long)(GetTickCount64()-started));std::fflush(stdout);
 }
 // RAII drops the held generation before the root pin and never performs
 // unchecked pathname deletion. The host data root is separate.
};
struct Child {
 std::unique_ptr<OrdinaryChild> owned;
 explicit Child(Generation& generation,const fs::path& data){
   phase=11;
   auto name=data.filename().wstring();
   require(data.is_absolute()&&data==data.lexically_normal()&&data.parent_path()==generation.stage.parent_path()&&
      name.size()==37&&name.rfind(L"host-",0)==0&&name.find_first_not_of(L"0123456789abcdef",5)==std::wstring::npos,"exact separate owned low host data path");
   auto parent=pin_directory(data.parent_path());
   Handle token;require(OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&token.h)!=0,"parent token");
   auto info=tokeninfo(token.h,TokenUser);auto user=reinterpret_cast<TOKEN_USER*>(info.data())->User.Sid;
   verify_host_root(parent.h,user);verify_host_root(generation.root_pin.h,user);
   require(stable_profile_name(generation.root_pin.h,user)==generation.profile->name,"same stable owned profile identity on host wake");
   Sd acl(generation.dataAcl);
   phase=12;
   require(CreateDirectoryW(data.c_str(),&acl.attrs)!=0,"fresh low writable host data");
   require(CreateDirectoryW((data/L"tmp").c_str(),&acl.attrs)!=0&&CreateDirectoryW((data/L"profile").c_str(),&acl.attrs)!=0,"fresh host tmp/profile");
   phase=13;owned=std::make_unique<OrdinaryChild>(*generation.verified,generation.profile->sid,data,generation.callback_fixture?AuthoredFixture::MangoCallbackV2:AuthoredFixture::MangoV2);
 }
};
}
extern "C" void* tsugi_reader_generation(const wchar_t* source,const wchar_t* hostRoot,const char* manifestSha,const Entry* entries,size_t count)noexcept{
 try{return new Generation(source,hostRoot,manifestSha,entries,count);}catch(...){return nullptr;}
}
extern "C" uint32_t tsugi_reader_last_phase()noexcept{return phase;}
extern "C" void tsugi_reader_generation_free(void* value)noexcept{delete static_cast<Generation*>(value);}
extern "C" void* tsugi_reader_child(void* value,const wchar_t* data,HANDLE* in,HANDLE* out,HANDLE* err)noexcept{
 try{
   auto child=std::make_unique<Child>(*static_cast<Generation*>(value),data);
   phase=14;
   Handle a(child->owned->take_stdin()),b(child->owned->take_stdout()),c(child->owned->take_stderr());
   *in=a.release();*out=b.release();*err=c.release();return child.release();
 }catch(...){return nullptr;}
}
extern "C" int tsugi_reader_child_alive(void* value)noexcept{
 return WaitForSingleObject(static_cast<Child*>(value)->owned->process_handle(),0)==WAIT_TIMEOUT?1:0;
}
extern "C" int tsugi_reader_child_cancel(void* value)noexcept{
 try{static_cast<Child*>(value)->owned->cancel();return 1;}catch(...){return 0;}
}
extern "C" int tsugi_reader_child_close(void* value,DWORD wait)noexcept{
 try{static_cast<Child*>(value)->owned->wait_clean(wait);return 1;}catch(...){return 0;}
}
extern "C" void tsugi_reader_child_free(void* value)noexcept{delete static_cast<Child*>(value);}
