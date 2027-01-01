
#include "shared_runtime.hpp"
#include <memory>
#include <cstring>
using namespace tsugi_reader_lab;
namespace {
struct Sd{
    PSECURITY_DESCRIPTOR p=nullptr;SECURITY_ATTRIBUTES attrs{sizeof(SECURITY_ATTRIBUTES),nullptr,FALSE};
    explicit Sd(const std::wstring& acl){require(ConvertStringSecurityDescriptorToSecurityDescriptorW(acl.c_str(),SDDL_REVISION_1,&p,nullptr)!=0,"native source ACL");attrs.lpSecurityDescriptor=p;}
    ~Sd(){LocalFree(p);}
};
std::wstring sidstr(PSID sid){LPWSTR p=nullptr;require(ConvertSidToStringSidW(sid,&p)!=0,"source SID");std::wstring out(p);LocalFree(p);return out;}
std::wstring source_profile(HANDLE root,PSID user,const std::string& scope){
    FILE_ID_INFO id{};require(GetFileInformationByHandleEx(root,FileIdInfo,&id,sizeof(id)),"native source root file identity");
    auto n=GetLengthSid(user);require(IsValidSid(user)&&n>=8&&n<=SECURITY_MAX_SID_SIZE&&hex_digest(scope),"native source root identity");
    constexpr char domain[]="TSUGI.native.reader.source.profile.v1";
    struct HashState{BCRYPT_ALG_HANDLE alg=nullptr;BCRYPT_HASH_HANDLE hash=nullptr;std::vector<BYTE> object;~HashState(){if(hash)BCryptDestroyHash(hash);if(alg)BCryptCloseAlgorithmProvider(alg,0);}}state;
    require(BCryptOpenAlgorithmProvider(&state.alg,BCRYPT_SHA256_ALGORITHM,nullptr,0)==0,"source profile SHA");
    ULONG bytes=0,got=0;require(BCryptGetProperty(state.alg,BCRYPT_OBJECT_LENGTH,reinterpret_cast<PUCHAR>(&bytes),sizeof(bytes),&got,0)==0&&got==sizeof(bytes)&&bytes&&bytes<=65536,"source profile object");
    state.object.resize(bytes);require(BCryptCreateHash(state.alg,&state.hash,state.object.data(),bytes,nullptr,0,0)==0,"source profile hash");
    auto add=[&](const void* p,size_t size){require(BCryptHashData(state.hash,const_cast<PUCHAR>(reinterpret_cast<const UCHAR*>(p)),static_cast<ULONG>(size),0)==0,"source profile hash input");};
    add(domain,sizeof(domain));add(&n,sizeof(n));add(user,n);add(&id.VolumeSerialNumber,sizeof(id.VolumeSerialNumber));add(id.FileId.Identifier,sizeof(id.FileId.Identifier));add(scope.data(),scope.size());
    BYTE hash[32]{};require(BCryptFinishHash(state.hash,hash,sizeof(hash),0)==0,"source profile digest");
    const wchar_t* digits=L"0123456789abcdef";std::wstring name=L"TSUGI.reader.";
    for(size_t i=0;i<16;++i){name+=digits[hash[i]>>4];name+=digits[hash[i]&15];}
    return name;
}
struct Profile {
    PSID sid=nullptr;
    explicit Profile(const std::wstring& name){
        PSID derived=nullptr,created=nullptr;
        struct Guard{PSID& p;~Guard(){if(p)FreeSid(p);}}guard{derived},guard2{created};
        require(SUCCEEDED(DeriveAppContainerSidFromAppContainerName(name.c_str(),&derived))&&derived&&IsValidSid(derived),"derive exact native source profile");
        auto hr=CreateAppContainerProfile(name.c_str(),L"TSUGI Reader source",L"Isolated Reader source profile",nullptr,0,&created);
        require((SUCCEEDED(hr)&&created&&EqualSid(created,derived))||hr==HRESULT_FROM_WIN32(ERROR_ALREADY_EXISTS),"create or reuse exact native source profile");
        sid=derived;derived=nullptr;
    }
    ~Profile(){if(sid)FreeSid(sid);}
};
#ifdef TSUGI_SCANCORE_NATIVE_QA
void fixture_assert_no_exemption(PSID sid){
    // Read-only official Windows API. Never call SetAppContainerConfig.
    HMODULE module=LoadLibraryExW(L"FirewallAPI.dll",nullptr,LOAD_LIBRARY_SEARCH_SYSTEM32);
    require(module!=nullptr,"loopback configuration API");
    struct Dll{HMODULE h;~Dll(){FreeLibrary(h);}} dll{module};
    using Query=DWORD(WINAPI*)(DWORD*,PSID_AND_ATTRIBUTES*);
    auto query=reinterpret_cast<Query>(GetProcAddress(module,"NetworkIsolationGetAppContainerConfig"));
    require(query!=nullptr,"loopback configuration API symbol");
    DWORD count=0;PSID_AND_ATTRIBUTES sids=nullptr;
    DWORD rc=query(&count,&sids);
    struct Allocation{DWORD count;PSID_AND_ATTRIBUTES rows;~Allocation(){if(rows){for(DWORD i=0;i<count;i++)HeapFree(GetProcessHeap(),0,rows[i].Sid);HeapFree(GetProcessHeap(),0,rows);}}} memory{count,sids};
    require(rc==ERROR_SUCCESS&&count<=100000&&(!count||sids),"actual loopback configuration");
    for(DWORD i=0;i<count;i++)require(IsValidSid(sids[i].Sid)&&!EqualSid(sid,sids[i].Sid),"no exact profile loopback exemption");
    std::puts("authored native exact profile has no loopback exemption");std::fflush(stdout);
}
#endif
bool same_file(HANDLE a,HANDLE b){
    FILE_ID_INFO x{},y{};
    return GetFileInformationByHandleEx(a,FileIdInfo,&x,sizeof(x))&&GetFileInformationByHandleEx(b,FileIdInfo,&y,sizeof(y))&&
        x.VolumeSerialNumber==y.VolumeSerialNumber&&!std::memcmp(x.FileId.Identifier,y.FileId.Identifier,sizeof(x.FileId.Identifier));
}
struct SourceChild{
    Handle root_pin,original;
    std::vector<Handle> original_dirs;
    std::unique_ptr<Profile> profile;
    std::unique_ptr<VerifiedBundle> source;
    const RuntimeRole role;
    std::filesystem::path stagedJar;
    std::unique_ptr<OrdinaryChild> child;
    SourceChild(SharedPublicRuntime& runtime,const fs::path& ownedRoot,const fs::path& jar,HANDLE borrowed,
                const char* sha,uint64_t size,const char* scope,const wchar_t* const* cp,size_t cpCount,RuntimeRole expected=RuntimeRole::Mango)
                :role(expected){
        require(runtime.role()==role,"exact held runtime role");
        const auto scancore=role==RuntimeRole::Scancore;
        require(sha&&scope&&hex_digest(sha)&&hex_digest(scope)&&size>0&&size<=32ull*1024*1024&&
            (scancore?(!cp&&cpCount==0):(cp&&cpCount>0&&cpCount<=128)),"sealed native source input");
        auto name=std::wstring(sha,sha+64)+L".jar";
        require(ownedRoot.is_absolute()&&jar.is_absolute()&&ownedRoot==ownedRoot.lexically_normal()&&jar==jar.lexically_normal()&&
            ownedRoot.filename()==(scancore?L"reader-scancore-sources":L"reader-sources")&&jar.filename()==name&&borrowed&&borrowed!=INVALID_HANDLE_VALUE,"exact native source path");
        auto key=generation_key(scope);
        auto stage=ownedRoot/(L"g-"+key),pending=ownedRoot/(L"p-"+key),data=ownedRoot/(L"d-"+key);
        require(jar.native().size()<MAX_PATH&&(pending/name).native().size()<MAX_PATH&&
            (pending/name).parent_path().native().size()<MAX_PATH-12&&(data/L"profile").native().size()<MAX_PATH-12,"native source path limit");
        auto rootName=folded(ownedRoot.generic_wstring())+L"/",jarName=folded(jar.parent_path().generic_wstring())+L"/",
            runtimeName=folded(runtime.root().generic_wstring())+L"/";
        require(rootName.rfind(jarName,0)!=0&&jarName.rfind(rootName,0)!=0&&rootName.rfind(runtimeName,0)!=0&&runtimeName.rfind(rootName,0)!=0,"disjoint native source/runtime roots");
        Handle token;require(OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&token.h)!=0,"native source owner token");
        require(tokenword(token.h,TokenElevation)==0&&tokenword(token.h,TokenIsAppContainer)==0&&integrity(token.h)==SECURITY_MANDATORY_MEDIUM_RID&&!admin_enabled(token.h),"ordinary native source owner");
        auto info=tokeninfo(token.h,TokenUser);auto user=reinterpret_cast<TOKEN_USER*>(info.data())->User.Sid;
        root_pin=pin_directory(ownedRoot);verify_host_root(root_pin.h,user);
        // Bind native registry approval to the actual held source object,
        // independently open exact path and compare FileId; no shared seek.
        std::vector<fs::path> chain;
        for(auto p=jar.parent_path();p!=p.root_path();p=p.parent_path())chain.push_back(p);
        for(auto i=chain.rbegin();i!=chain.rend();++i)original_dirs.push_back(pin_directory(*i));
        original=Handle(CreateFileW(jar.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
        BY_HANDLE_FILE_INFORMATION fi{};
        require(original.valid()&&GetFileInformationByHandle(original.h,&fi)&&!(fi.dwFileAttributes&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT))&&
            fi.nNumberOfLinks==1&&same_file(original.h,borrowed)&&((uint64_t(fi.nFileSizeHigh)<<32)|fi.nFileSizeLow)==size,"exact held admitted JAR identity");
        final_identity(original.h,jar);require(digest_file(original.h,size)==sha,"exact held admitted JAR digest");
        profile=std::make_unique<Profile>(source_profile(root_pin.h,user,scope));
#ifdef TSUGI_SCANCORE_NATIVE_QA
        if(scancore)fixture_assert_no_exemption(profile->sid);
#endif
        auto u=sidstr(user),app=sidstr(profile->sid);
        auto base=L"O:"+u+L"D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;"+u+L")";
        Sd readAcl(base+L"(A;OICI;GRGX;;;"+app+L")");
        Sd dataAcl(base+L"(A;OICI;0x1301bf;;;"+app+L")S:(ML;OICI;NW;;;LW)");
        std::vector<ManifestEntry> manifest{{name,size,sha}};
        uint32_t phase=0;uint64_t copied=0;bool recovered=false;
        publish_generation(jar.parent_path(),stage,pending,manifest,readAcl,user,profile->sid,phase,copied,recovered);
        source=std::make_unique<VerifiedBundle>(stage,manifest);source->verify_acl(user,profile->sid);
        stagedJar=source->file(name); // exact native-held stage, never original registry path or child echo
        auto exists=GetFileAttributesW(data.c_str());
        if(exists==INVALID_FILE_ATTRIBUTES){
            auto error=GetLastError();require(error==ERROR_FILE_NOT_FOUND||error==ERROR_PATH_NOT_FOUND,"native low data lookup");
            require(CreateDirectoryW(data.c_str(),&dataAcl.attrs)&&CreateDirectoryW((data/L"tmp").c_str(),&dataAcl.attrs)&&
                CreateDirectoryW((data/L"profile").c_str(),&dataAcl.attrs),"fresh source-specific low data");
        }else require((exists&FILE_ATTRIBUTE_DIRECTORY)&&!(exists&FILE_ATTRIBUTE_REPARSE_POINT),"existing source-specific low data");
        // OrdinaryChild pins and verifies the actual low root/tmp/profile
        // ACL, exact source stage, shared runtime, process and pipe ownership.
        runtime.verify_retained();verify_host_root(root_pin.h,user);
        std::vector<std::wstring> classpath;
        if(scancore)classpath=runtime.scancore_classpath();
        else for(size_t i=0;i<cpCount;++i){require(cp[i],"native classpath");classpath.emplace_back(cp[i]);}
        NativeSourceInputs input{*source,classpath,name};
        child=std::make_unique<OrdinaryChild>(runtime.bundle(),profile->sid,data,
            scancore?AuthoredFixture::NativeScancoreV2:AuthoredFixture::NativeSourceV2,&input);
    }
};
}
extern "C" int tsugi_reader_same_held_file(HANDLE a,HANDLE b)noexcept{return same_file(a,b)?1:0;}
extern "C" void* tsugi_reader_native_source_child(void* runtime,const wchar_t* root,const wchar_t* jar,HANDLE borrowed,const char* sha,
    uint64_t size,const char* scope,const wchar_t* const* classpath,size_t count,HANDLE* in,HANDLE* out,HANDLE* err)noexcept{
    try{
        require(runtime&&root&&jar&&in&&out&&err,"exact native source child arguments");
        auto value=std::make_unique<SourceChild>(*static_cast<SharedPublicRuntime*>(runtime),root,jar,borrowed,sha,size,scope,classpath,count);
        Handle a(value->child->take_stdin()),b(value->child->take_stdout()),c(value->child->take_stderr());
        require(a.valid()&&b.valid()&&c.valid(),"exact transferred pipes");
        *in=a.release();*out=b.release();*err=c.release();return value.release();
    }catch(...){return nullptr;}
}
// Exact dedicated path: no argv, main, classpath, environment or runtime
// selection parameter. Held Scancore runtime already owns the ordered CP.
extern "C" void* tsugi_reader_scancore_source_child(void* runtime,const wchar_t* root,const wchar_t* jar,HANDLE borrowed,const char* sha,
    uint64_t size,const char* scope,const char* runtimeSha,wchar_t* staged,size_t stagedCap,HANDLE* in,HANDLE* out,HANDLE* err)noexcept{
    try{
        require(runtime&&root&&jar&&runtimeSha&&staged&&stagedCap==MAX_PATH&&in&&out&&err,"exact Scancore source child arguments");
        auto* held=static_cast<SharedPublicRuntime*>(runtime);
        require(held->role()==RuntimeRole::Scancore&&held->manifest_sha()==runtimeSha,"exact held Scancore runtime identity");
        auto value=std::make_unique<SourceChild>(*held,root,jar,borrowed,sha,size,scope,nullptr,0,RuntimeRole::Scancore);
        const auto path=value->stagedJar.native();require(!path.empty()&&path.size()<stagedCap,"bounded staged Scancore JAR path");
        Handle a(value->child->take_stdin()),b(value->child->take_stdout()),c(value->child->take_stderr());
        require(a.valid()&&b.valid()&&c.valid(),"exact transferred Scancore pipes");
        std::copy(path.begin(),path.end(),staged);staged[path.size()]=L'\0';
        *in=a.release();*out=b.release();*err=c.release();return value.release();
    }catch(...){return nullptr;}
}
namespace {
SourceChild* role_child(void* value,RuntimeRole role)noexcept{
    auto* child=static_cast<SourceChild*>(value);return child&&child->role==role?child:nullptr;
}
int source_alive(void* value,RuntimeRole role)noexcept{
    auto* child=role_child(value,role);return child&&WaitForSingleObject(child->child->process_handle(),0)==WAIT_TIMEOUT?1:0;
}
int source_cancel(void* value,RuntimeRole role)noexcept{
    try{auto* child=role_child(value,role);if(!child)return 0;child->child->cancel();return 1;}catch(...){return 0;}
}
int source_close(void* value,DWORD wait,RuntimeRole role)noexcept{
    try{auto* child=role_child(value,role);if(!child)return 0;child->child->wait_clean(wait);return 1;}catch(...){return 0;}
}
}
extern "C" int tsugi_reader_native_source_alive(void* value)noexcept{return source_alive(value,RuntimeRole::Mango);}
extern "C" int tsugi_reader_native_source_cancel(void* value)noexcept{return source_cancel(value,RuntimeRole::Mango);}
extern "C" int tsugi_reader_native_source_close(void* value,DWORD wait)noexcept{return source_close(value,wait,RuntimeRole::Mango);}
extern "C" void tsugi_reader_native_source_free(void* value)noexcept{delete role_child(value,RuntimeRole::Mango);}
extern "C" int tsugi_reader_scancore_source_alive(void* value)noexcept{return source_alive(value,RuntimeRole::Scancore);}
extern "C" int tsugi_reader_scancore_source_cancel(void* value)noexcept{return source_cancel(value,RuntimeRole::Scancore);}
extern "C" int tsugi_reader_scancore_source_close(void* value,DWORD wait)noexcept{return source_close(value,wait,RuntimeRole::Scancore);}
extern "C" void tsugi_reader_scancore_source_free(void* value)noexcept{delete role_child(value,RuntimeRole::Scancore);}

#ifdef TSUGI_SCANCORE_NATIVE_QA
extern "C" int tsugi_reader_scancore_fixture_no_loopback(void* value)noexcept{
    try{auto* child=role_child(value,RuntimeRole::Scancore);require(child&&child->profile,"exact fixture child profile");fixture_assert_no_exemption(child->profile->sid);return 1;}catch(...){return 0;}
}
#endif
