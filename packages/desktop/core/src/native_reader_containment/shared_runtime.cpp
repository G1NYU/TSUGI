// Narrow FFI for the native-only held public runtime, not source execution.
#include "shared_runtime.hpp"
using namespace tsugi_reader_lab;
namespace {
struct Entry{const wchar_t* relative;uint64_t size;const char* sha;};
}
extern "C" void* tsugi_reader_shared_runtime_open(const wchar_t* root,const char* manifestSha,const Entry* entries,size_t count)noexcept{
    try{
        require(root&&manifestSha&&entries&&count>1&&count<=1025,"bounded runtime admission");
        std::vector<ManifestEntry> manifest;
        for(size_t i=0;i<count;++i){
            require(entries[i].relative&&entries[i].sha,"exact runtime manifest row");
            manifest.push_back({entries[i].relative,entries[i].size,entries[i].sha});
        }
        return new SharedPublicRuntime(root,manifest,manifestSha);
    }catch(...){return nullptr;}
}
extern "C" int tsugi_reader_shared_runtime_verify(void* value)noexcept{
    try{if(!value)return 0;static_cast<SharedPublicRuntime*>(value)->verify_retained();return 1;}catch(...){return 0;}
}
extern "C" void tsugi_reader_shared_runtime_free(void* value)noexcept{delete static_cast<SharedPublicRuntime*>(value);}
