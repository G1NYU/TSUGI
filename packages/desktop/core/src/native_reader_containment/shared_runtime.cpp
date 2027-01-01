// Narrow FFI for the native-only held public runtime, not source execution.
#include "shared_runtime.hpp"
#include "persistent_generation.hpp"
using namespace tsugi_reader_lab;
namespace {
struct Entry{const wchar_t* relative;uint64_t size;const char* sha;};
struct Sd{
    PSECURITY_DESCRIPTOR p=nullptr;SECURITY_ATTRIBUTES attrs{sizeof(SECURITY_ATTRIBUTES),nullptr,FALSE};
    explicit Sd(const std::wstring& acl){require(ConvertStringSecurityDescriptorToSecurityDescriptorW(acl.c_str(),SDDL_REVISION_1,&p,nullptr)!=0,"public runtime ACL");attrs.lpSecurityDescriptor=p;}
    ~Sd(){LocalFree(p);}
};
std::wstring sidstr(PSID sid){LPWSTR p=nullptr;require(ConvertSidToStringSidW(sid,&p)!=0,"public runtime owner SID");std::wstring s(p);LocalFree(p);return s;}
std::vector<ManifestEntry> rows(const Entry* entries,size_t count){
    require(entries&&count>1&&count<=1025,"bounded runtime admission");
    std::vector<ManifestEntry> manifest;
    for(size_t i=0;i<count;++i){
        require(entries[i].relative&&entries[i].sha,"exact runtime manifest row");
        manifest.push_back({entries[i].relative,entries[i].size,entries[i].sha});
    }
    return manifest;
}
}
extern "C" void* tsugi_reader_shared_runtime_open(const wchar_t* root,const char* manifestSha,const Entry* entries,size_t count)noexcept{
    try{
        require(root&&manifestSha,"exact native runtime root");
        return new SharedPublicRuntime(root,rows(entries,count),manifestSha);
    }catch(...){return nullptr;}
}
namespace {
void* prepare_runtime(const wchar_t* packageRoot,const wchar_t* ownedRoot,const char* manifestSha,const Entry* entries,size_t count,
                      RuntimeRole role,const std::vector<std::wstring>& cp)noexcept{
    try{
        require(packageRoot&&ownedRoot&&manifestSha,"native public runtime inputs");
        const fs::path source(packageRoot),root(ownedRoot);
        require(source.is_absolute()&&root.is_absolute()&&source==source.lexically_normal()&&root==root.lexically_normal()&&root.filename()==(role==RuntimeRole::Scancore?L"reader-scancore-runtime":L"reader-runtime"),"native canonical runtime roots");
        if(role==RuntimeRole::Scancore)require(source.filename()==L"reader-scancore-runtime"&&scancore_path_component(source.wstring())&&
            scancore_path_component(root.wstring()),"fixed installed Scancore runtime root");
        auto a=folded(source.generic_wstring())+L"/",b=folded(root.generic_wstring())+L"/";
        require(a.rfind(b,0)!=0&&b.rfind(a,0)!=0,"disjoint install/owned runtime roots");
        auto key=generation_key(manifestSha);
        auto stage=root/(L"g-"+key),pending=root/(L"p-"+key);
        auto manifest=rows(entries,count);
        // Path limits and complete public-only manifest shape before copy.
        validate_public_runtime_manifest(manifest,manifestSha);
        if(role==RuntimeRole::Scancore)validate_scancore_classpath(manifest,cp);
        else require(cp.empty(),"Mango has no Scancore classpath");
        for(auto& row:manifest){
            require((source/row.relative).native().size()<MAX_PATH&&(pending/row.relative).native().size()<MAX_PATH&&
                (pending/row.relative).parent_path().native().size()<MAX_PATH-12,"public runtime path exceeds reviewed Windows limit");
        }
        Handle token;require(OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&token.h)!=0,"runtime owner token");
        require(tokenword(token.h,TokenElevation)==0&&tokenword(token.h,TokenIsAppContainer)==0&&
            integrity(token.h)==SECURITY_MANDATORY_MEDIUM_RID&&!admin_enabled(token.h),"ordinary native runtime owner");
        auto info=tokeninfo(token.h,TokenUser);auto user=reinterpret_cast<TOKEN_USER*>(info.data())->User.Sid;
        auto root_pin=pin_directory(root);verify_host_root(root_pin.h,user);
        // Only first publication needs the package bytes pinned for copy.
        // On restart the release-pinned manifest and complete final held
        // stage are independently verified; no repeated runtime hash/copy
        // of the install source is needed.
        std::unique_ptr<VerifiedBundle> sourcePins;
        auto attributes=GetFileAttributesW(stage.c_str());
        if(attributes==INVALID_FILE_ATTRIBUTES){
            auto error=GetLastError();require(error==ERROR_FILE_NOT_FOUND||error==ERROR_PATH_NOT_FOUND,"runtime stage lookup");
            sourcePins=std::make_unique<VerifiedBundle>(source,manifest);
        }
        PSID sid=nullptr;require(ConvertStringSidToSidW(L"S-1-15-2-1",&sid)!=0,"public runtime SID");
        struct SidFree{PSID p;~SidFree(){if(p)LocalFree(p);}}guard{sid};
        auto u=sidstr(user);
        Sd acl(L"O:"+u+L"D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;"+u+L")(A;OICI;GRGX;;;S-1-15-2-1)");
        uint32_t phase=0;uint64_t copied=0;bool recovered=false;
        publish_generation(source,stage,pending,manifest,acl,user,sid,phase,copied,recovered);
        verify_host_root(root_pin.h,user);
        auto result=std::make_unique<SharedPublicRuntime>(stage,manifest,manifestSha,role,cp);
        std::printf("public runtime generation copied_bytes=%llu recovered=%d\n",(unsigned long long)copied,recovered);
        return result.release();
    }catch(...){return nullptr;}
}
}
extern "C" void* tsugi_reader_shared_runtime_prepare(const wchar_t* packageRoot,const wchar_t* ownedRoot,const char* manifestSha,const Entry* entries,size_t count)noexcept{
    return prepare_runtime(packageRoot,ownedRoot,manifestSha,entries,count,RuntimeRole::Mango,{});
}
extern "C" void* tsugi_reader_scancore_runtime_prepare(const wchar_t* packageRoot,const wchar_t* ownedRoot,const char* manifestSha,const Entry* entries,size_t count,
    const wchar_t* const* paths,size_t pathCount)noexcept{
    try{
        require(paths&&pathCount>0&&pathCount<=128,"bounded fixed Scancore classpath input");
        std::vector<std::wstring> cp;cp.reserve(pathCount);
        for(size_t i=0;i<pathCount;++i){require(paths[i],"Scancore classpath input");cp.emplace_back(paths[i]);}
        return prepare_runtime(packageRoot,ownedRoot,manifestSha,entries,count,RuntimeRole::Scancore,cp);
    }catch(...){return nullptr;}
}
extern "C" int tsugi_reader_shared_runtime_verify(void* value)noexcept{
    try{if(!value)return 0;auto* runtime=static_cast<SharedPublicRuntime*>(value);require(runtime->role()==RuntimeRole::Mango,"exact Mango runtime role");runtime->verify_retained();return 1;}catch(...){return 0;}
}
extern "C" void tsugi_reader_shared_runtime_free(void* value)noexcept{
    auto* runtime=static_cast<SharedPublicRuntime*>(value);if(runtime&&runtime->role()==RuntimeRole::Mango)delete runtime;
}
extern "C" int tsugi_reader_scancore_runtime_verify(void* value)noexcept{
    try{if(!value)return 0;auto* runtime=static_cast<SharedPublicRuntime*>(value);
        require(runtime->role()==RuntimeRole::Scancore,"exact Scancore runtime role");runtime->verify_retained();return 1;
    }catch(...){return 0;}
}
extern "C" void tsugi_reader_scancore_runtime_free(void* value)noexcept{
    auto* runtime=static_cast<SharedPublicRuntime*>(value);if(runtime&&runtime->role()==RuntimeRole::Scancore)delete runtime;
}
