#pragma once
// Source-only native seam. Public release-pinned runtime bytes may be shared
// by zero-cap Reader AppContainers; publisher JARs/data never enter this root.
// The actual actor remains fixture-only until native integration and tests pass.
#include "ordinary_controller.hpp"
#include <memory>

namespace tsugi_reader_lab {
class SharedPublicRuntime {
    PSID all_packages_=nullptr;
    std::unique_ptr<VerifiedBundle> bytes_;
    fs::path root_;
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
                        const std::string& manifestSha):root_(root){
        require(hex_digest(manifestSha),"exact release runtime digest");
        size_t manifestRows=0;
        for(const auto& row:expected){
            auto rel=row.relative;
            if(rel==L"manifest.json"){
                require(row.bytes>0&&row.bytes<=1024*1024&&row.sha256==manifestSha,"release-pinned manifest bytes");++manifestRows;
                continue;
            }
            auto foldedPath=folded(rel);
            require((rel.rfind(L"jre/",0)==0||rel.rfind(L"host/",0)==0||rel.rfind(L"licenses/",0)==0)&&
                foldedPath.find(L"fixture.jar")==std::wstring::npos&&foldedPath!=L"host/runtime.jar","public thin runtime inventory only");
        }
        require(manifestRows==1,"one held release manifest");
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
        bytes_->recheck();bytes_->verify_acl(user,all_packages_);
    }
    // Callers use only fixed manifest-owned Java/agent/classpath paths.
    const VerifiedBundle& bundle()const{return *bytes_;}
    const fs::path& root()const{return root_;}
};
} // namespace tsugi_reader_lab
