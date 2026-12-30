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
struct Profile {
 std::wstring name;PSID sid=nullptr;
 explicit Profile(const wchar_t* n):name(n){
   phase=1;
   require(name.size()==46&&name.rfind(L"TSUGI.fixture.",0)==0&&name.find_first_not_of(L"0123456789abcdef",14)==std::wstring::npos,"owned random fixture profile name");
   // Fail rather than opening a pre-existing, potentially unrelated profile.
   phase=2;
   require(SUCCEEDED(CreateAppContainerProfile(name.c_str(),L"TSUGI authored Reader fixture",L"Disposable synthetic test only",nullptr,0,&sid)),"create exact fixture profile");
 }
 ~Profile(){if(sid){FreeSid(sid);DeleteAppContainerProfile(name.c_str());}}
};
struct Entry{const wchar_t* relative;uint64_t size;const char* sha;};
struct Generation {
 Profile profile; fs::path stage;
 std::wstring dataAcl;
 std::vector<ManifestEntry> manifest;
 std::unique_ptr<VerifiedBundle> verified;
 Generation(const wchar_t* name,const fs::path& source,const fs::path& target,const Entry* entries,size_t count):profile(name),stage(target){
   phase=3;
   require(entries&&count>0&&count<=1024&&source.is_absolute()&&stage.is_absolute(),"fixture generation parameters");
   Handle token;require(OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&token.h)!=0,"parent token");
   require(tokenword(token.h,TokenElevation)==0&&tokenword(token.h,TokenIsAppContainer)==0&&integrity(token.h)==SECURITY_MANDATORY_MEDIUM_RID&&!admin_enabled(token.h),"genuine non-elevated medium parent");
   auto info=tokeninfo(token.h,TokenUser);auto user=reinterpret_cast<TOKEN_USER*>(info.data())->User.Sid;
   auto u=sidstr(user),app=sidstr(profile.sid);
   auto base=L"O:"+u+L"D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;"+u+L")";
   Sd readAcl(base+L"(A;OICI;GRGX;;;"+app+L")");
   dataAcl=base+L"(A;OICI;0x1301bf;;;"+app+L")S:(ML;OICI;NW;;;LW)";
   BOOL present=FALSE,defaulted=FALSE;PACL dacl=nullptr;
   require(GetSecurityDescriptorDacl(readAcl.p,&present,&dacl,&defaulted)!=0&&present&&dacl,"stage DACL");
   std::set<std::wstring> aliases;uint64_t total=0;
   for(size_t i=0;i<count;i++){
     auto e=entries[i];require(e.relative&&e.sha&&relative(e.relative)&&hex_digest(e.sha)&&e.size<=256ull*1024*1024&&total<=512ull*1024*1024-e.size,"owned manifest bounds");
     total+=e.size;require(aliases.insert(folded(e.relative)).second,"unique fixture manifest");
     manifest.push_back({e.relative,e.size,e.sha});
   }
   require(source!=stage&&source==source.lexically_normal()&&stage==stage.lexically_normal(),"exact different stage");
   // Parent is native-owned and pinned; no replacement or transfer of preexisting roots.
   phase=4;
   auto parent=pin_directory(stage.parent_path());
   try{
     phase=5;
     require(CreateDirectoryW(stage.c_str(),&readAcl.attrs)!=0,"fresh immutable stage");
     std::set<fs::path> dirs{stage};
     for(auto& e:manifest){
       auto to=stage/e.relative,from=source/e.relative;
       std::vector<fs::path> chain;
       for(auto p=to.parent_path();p!=stage;p=p.parent_path())chain.push_back(p);
       phase=6;
       for(auto i=chain.rbegin();i!=chain.rend();i++)if(dirs.insert(*i).second){
         require(CreateDirectoryW(i->c_str(),&readAcl.attrs)!=0,"fresh stage directory");
       }
       phase=7;
       require(CopyFileW(from.c_str(),to.c_str(),TRUE)!=0,"copy exact staged fixture file");
       phase=8;
       require(SetNamedSecurityInfoW(to.wstring().data(),SE_FILE_OBJECT,DACL_SECURITY_INFORMATION|PROTECTED_DACL_SECURITY_INFORMATION,nullptr,nullptr,dacl,nullptr)==ERROR_SUCCESS,"protected staged fixture file ACL");
     }
     phase=9;
     verified=std::make_unique<VerifiedBundle>(stage,manifest);
     phase=10;verified->verify_acl(user,profile.sid);
   }catch(...){cleanup();throw;}
 }
 void cleanup()noexcept{
   verified.reset();
   // Disposable QA profile owns this stage. Leave on disk for explicit whole-profile
   // teardown by the test harness; never delete through a name after releasing pins.
 }
 ~Generation(){cleanup();}
};
struct Child {
 std::unique_ptr<OrdinaryChild> owned;
 explicit Child(Generation& generation,const fs::path& data){
   phase=11;auto parent=pin_directory(data.parent_path());Sd acl(generation.dataAcl);
   phase=12;
   require(CreateDirectoryW(data.c_str(),&acl.attrs)!=0,"fresh low writable host data");
   require(CreateDirectoryW((data/L"tmp").c_str(),&acl.attrs)!=0&&CreateDirectoryW((data/L"profile").c_str(),&acl.attrs)!=0,"fresh host tmp/profile");
   phase=13;owned=std::make_unique<OrdinaryChild>(*generation.verified,generation.profile.sid,data,AuthoredFixture::MangoV2);
 }
};
}
extern "C" void* tsugi_reader_generation(const wchar_t* name,const wchar_t* source,const wchar_t* stage,const Entry* entries,size_t count)noexcept{
 try{return new Generation(name,source,stage,entries,count);}catch(...){return nullptr;}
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
