#pragma once
// Source-only native seam. Public release-pinned runtime bytes may be shared
// by zero-cap Reader AppContainers; publisher JARs/data never enter this root.
// The actual actor remains fixture-only until native integration and tests pass.
#include "ordinary_controller.hpp"
#include "persistent_generation.hpp"
#include <memory>

namespace tsugi_reader_lab {
inline void validate_public_runtime_manifest(const std::vector<ManifestEntry>& expected,const std::string& manifestSha){
    require(hex_digest(manifestSha),"exact release runtime digest");
    require(!expected.empty()&&expected.size()<=1025,"bounded public runtime inventory");
    size_t manifestRows=0;uint64_t total=0;std::set<std::wstring> aliases;
    for(const auto& row:expected){
        auto rel=row.relative;
        require(relative(rel)&&hex_digest(row.sha256)&&row.bytes<=256ull*1024*1024&&total<=512ull*1024*1024-row.bytes&&aliases.insert(folded(rel)).second,"public runtime file row");total+=row.bytes;
        if(rel==L"manifest.json"){
            require(row.bytes>0&&row.bytes<=1024*1024&&row.sha256==manifestSha,"release-pinned manifest bytes");++manifestRows;
            continue;
        }
        auto foldedPath=folded(rel);
        require((rel.rfind(L"jre/",0)==0||rel.rfind(L"host/",0)==0||rel.rfind(L"licenses/",0)==0)&&
        foldedPath.find(L"fixture.jar")==std::wstring::npos&&foldedPath!=L"host/runtime.jar","public thin runtime inventory only");
    }
    require(manifestRows==1,"one held release manifest");
}
enum class RuntimeRole { Mango, Scancore };
inline void validate_scancore_classpath(const std::vector<ManifestEntry>& expected,const std::vector<std::wstring>& cp){
    require(!cp.empty()&&cp.size()<=128,"bounded exact Scancore classpath");
    std::set<std::wstring> jars,aliases;
    for(const auto& row:expected){
        const auto lower=folded(row.relative);
        if(lower.rfind(L"host/",0)==0&&lower.size()>=4&&lower.substr(lower.size()-4)==L".jar"){
            require(row.relative.rfind(L"host/",0)==0&&row.relative.size()>=4&&row.relative.substr(row.relative.size()-4)==L".jar"&&
                lower!=L"host/agent.jar"&&lower!=L"host/okhttp-jvm-5.5.0.jar"&&lower!=L"host/api.jar"&&lower!=L"host/core.jar"&&lower!=L"host/desktop.jar"&&
                jars.insert(row.relative).second&&aliases.insert(lower).second,"exclusive source-built Scancore JAR");
        }
    }
    std::set<std::wstring> seen,cpAliases;
    for(const auto& path:cp)require(relative(path)&&jars.count(path)==1&&seen.insert(path).second&&cpAliases.insert(folded(path)).second,"manifest-owned exact Scancore classpath");
    require(seen==jars&&seen.count(L"host/tsugi-scancore-api.jar")==1&&seen.count(L"host/tsugi-scancore-core.jar")==1&&
        seen.count(L"host/tsugi-scancore-desktop.jar")==1&&seen.count(L"host/tsugi-okhttp.jar")==1,"complete exclusive Scancore classpath roles");
}
class SharedPublicRuntime {
    PSID all_packages_=nullptr;
    Handle owner_root_;
    std::unique_ptr<VerifiedBundle> bytes_;
    fs::path root_;
    const RuntimeRole role_;
    const std::string manifestSha_;
    const std::vector<std::wstring> scancoreClasspath_;
    static PSID public_runtime_sid(){
        PSID sid=nullptr;
        require(ConvertStringSidToSidW(L"S-1-15-2-1",&sid)!=0,"public runtime AppContainer packages SID");
        return sid;
    }
public:
    // The Rust caller supplies only the manifest verified against the release
    // build pin; expected includes a synthesized manifest.json row. No source
    // package/data or fixture may ever be in this list. Root is a native-owned
    // manifest-addressed published stage, not a path from the renderer.
    SharedPublicRuntime(const fs::path& root,const std::vector<ManifestEntry>& expected,
                        const std::string& manifestSha,RuntimeRole role=RuntimeRole::Mango,
                        const std::vector<std::wstring>& cp={}):root_(root),role_(role),manifestSha_(manifestSha),scancoreClasspath_(cp){
        validate_public_runtime_manifest(expected,manifestSha);
        if(role_==RuntimeRole::Scancore)validate_scancore_classpath(expected,scancoreClasspath_);
        else require(scancoreClasspath_.empty(),"Mango has no Scancore classpath");
        auto candidate=std::make_unique<VerifiedBundle>(root_,expected);
        // Keep the entire canonical bundle pinned, including the manifest.
        // exact_acl checks only user/SYSTEM/Admin/AAP, AAP RX, no inherited or
        // write/delete/change-owner/change-DACL rights on any held object.
        PSID sid=public_runtime_sid();
        struct SidFree{PSID p;~SidFree(){if(p)LocalFree(p);}}guard{sid};
        Handle token;require(OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&token.h)!=0,"runtime owner token");
        require(tokenword(token.h,TokenElevation)==0&&tokenword(token.h,TokenIsAppContainer)==0&&
            integrity(token.h)==SECURITY_MANDATORY_MEDIUM_RID&&!admin_enabled(token.h),"ordinary native runtime owner");
        auto info=tokeninfo(token.h,TokenUser);auto user=reinterpret_cast<TOKEN_USER*>(info.data())->User.Sid;
        owner_root_=pin_directory(root_.parent_path());verify_host_root(owner_root_.h,user);
        candidate->verify_acl(user,sid);
        all_packages_=sid;guard.p=nullptr;bytes_=std::move(candidate);
    }
    SharedPublicRuntime(const SharedPublicRuntime&)=delete;
    SharedPublicRuntime& operator=(const SharedPublicRuntime&)=delete;
    ~SharedPublicRuntime(){bytes_.reset();if(all_packages_)LocalFree(all_packages_);}
    void verify_retained()const{
        Handle token;require(OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&token.h)!=0,"runtime owner token");
        require(tokenword(token.h,TokenElevation)==0&&tokenword(token.h,TokenIsAppContainer)==0&&
            integrity(token.h)==SECURITY_MANDATORY_MEDIUM_RID&&!admin_enabled(token.h),"ordinary native runtime owner");
        auto info=tokeninfo(token.h,TokenUser);auto user=reinterpret_cast<TOKEN_USER*>(info.data())->User.Sid;
        verify_host_root(owner_root_.h,user);bytes_->recheck();bytes_->verify_acl(user,all_packages_);
    }
    // Callers use only fixed manifest-owned Java/agent/classpath paths.
    const VerifiedBundle& bundle()const{return *bytes_;}
    const fs::path& root()const{return root_;}
    RuntimeRole role()const{return role_;}
    const std::string& manifest_sha()const{return manifestSha_;}
    const std::vector<std::wstring>& scancore_classpath()const{
        require(role_==RuntimeRole::Scancore,"exact Scancore runtime role");return scancoreClasspath_;
    }
};
} // namespace tsugi_reader_lab
