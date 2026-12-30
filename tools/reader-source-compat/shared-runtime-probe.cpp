
#ifndef TSUGI_READER_SHARED_RUNTIME_QA
#error "Compile the disposable probe and shared runtime with the exact QA macro"
#endif
#include "ordinary_controller.hpp"
#include "shared_runtime.hpp"
#include "shared_probe_pins.hpp"
#include "generic-native-probe.hpp" // generated from exact independently pinned final artifact
#include <iostream>

using namespace tsugi_reader_lab;
struct CEntry{const wchar_t* relative;uint64_t size;const char* sha;};
extern "C" void* tsugi_reader_shared_runtime_prepare(const wchar_t*,const wchar_t*,const char*,const CEntry*,size_t)noexcept;
namespace {
struct Sd {
    PSECURITY_DESCRIPTOR p=nullptr;
    SECURITY_ATTRIBUTES attrs{sizeof(SECURITY_ATTRIBUTES),nullptr,FALSE};
    explicit Sd(const std::wstring& acl){
        require(ConvertStringSecurityDescriptorToSecurityDescriptorW(acl.c_str(),SDDL_REVISION_1,&p,nullptr)!=0,"probe ACL");
        attrs.lpSecurityDescriptor=p;
    }
    ~Sd(){LocalFree(p);}
};
std::wstring sidstr(PSID sid){
    LPWSTR p=nullptr;require(ConvertSidToStringSidW(sid,&p)!=0,"probe SID");
    std::wstring text(p);LocalFree(p);return text;
}
struct Profile {
    PSID sid=nullptr;
    explicit Profile(const std::wstring& name){
        PSID actual=nullptr;
        auto hr=CreateAppContainerProfile(name.c_str(),L"TSUGI authored runtime boundary",L"Disposable test only",nullptr,0,&actual);
        struct Guard{PSID p;~Guard(){if(p)FreeSid(p);}}guard{actual};
        require(SUCCEEDED(DeriveAppContainerSidFromAppContainerName(name.c_str(),&sid))&&sid,"derived probe profile");
        require((SUCCEEDED(hr)&&actual&&EqualSid(actual,sid))||hr==HRESULT_FROM_WIN32(ERROR_ALREADY_EXISTS),"exact probe profile");
    }
    ~Profile(){if(sid)FreeSid(sid);}
};
void mkdir(const fs::path& path,Sd& acl){require(CreateDirectoryW(path.c_str(),&acl.attrs)!=0,"fresh probe directory");}
void copy(const fs::path& from,const fs::path& to,Sd& acl){
    require(CopyFileW(from.c_str(),to.c_str(),TRUE)!=0,"fresh probe copy");
    BOOL present=FALSE,defaulted=FALSE;PACL dacl=nullptr;
    require(GetSecurityDescriptorDacl(acl.p,&present,&dacl,&defaulted)&&present&&dacl,"probe DACL");
    require(SetNamedSecurityInfoW(to.wstring().data(),SE_FILE_OBJECT,DACL_SECURITY_INFORMATION|PROTECTED_DACL_SECURITY_INFORMATION,
        nullptr,nullptr,dacl,nullptr)==ERROR_SUCCESS,"exact probe file DACL");
}
uint64_t publish(const fs::path& original,const fs::path& stage,const std::vector<ManifestEntry>& entries,Sd& acl){
    mkdir(stage,acl);std::set<fs::path> dirs{stage};uint64_t copied=0;
    for(auto& e:entries){
        auto to=stage/e.relative;
        std::vector<fs::path> chain;
        for(auto p=to.parent_path();p!=stage;p=p.parent_path())chain.push_back(p);
        for(auto i=chain.rbegin();i!=chain.rend();++i)if(dirs.insert(*i).second)mkdir(*i,acl);
        copy(original/e.relative,to,acl);copied+=e.bytes;
    }
    return copied;
}
void sentinel(const fs::path& path,Sd& acl){
    Handle h(CreateFileW(path.c_str(),GENERIC_WRITE,0,&acl.attrs,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr));
    require(h.valid(),"fresh authored sentinel");DWORD written=0;
    require(WriteFile(h.h,"authored",8,&written,nullptr)&&written==8,"authored sentinel bytes");
}
std::string read_pipe(HANDLE h,size_t limit){
    std::string result;char buffer[512];DWORD n=0;
    while(ReadFile(h,buffer,sizeof(buffer),&n,nullptr)&&n){
        require(result.size()+n<=limit,"bounded probe evidence");result.append(buffer,n);
    }
    require(GetLastError()==ERROR_BROKEN_PIPE||n==0,"probe pipe EOF");return result;
}
void exercise(const SharedPublicRuntime& runtime,const VerifiedBundle& source,PSID sid,
              const fs::path& data,const fs::path& peerJar,const fs::path& peerData,const fs::path& nativePrivate){
    runtime.verify_retained();
    std::vector<std::wstring> cp;
    for(auto p:shared_probe_pins::classpath)cp.emplace_back(p);
    SharedProbeInputs inputs{source,cp,peerJar,peerData,nativePrivate};
    OrdinaryChild child(runtime.bundle(),sid,data,AuthoredFixture::SharedProbe,nullptr,&inputs);
    Handle in(child.take_stdin()),out(child.take_stdout()),err(child.take_stderr());
    in.reset();
    try{child.wait_clean(15000);}catch(...){
        DWORD code=0;GetExitCodeProcess(child.process_handle(),&code);
        auto output=read_pipe(out.h,4096);auto stderrText=read_pipe(err.h,4096);
        std::printf("AUTHORED_SHARED_PROBE_EXIT=%lu stdout_bytes=%zu stderr_bytes=%zu\n",code,output.size(),stderrText.size());
        // Disposable authored fixture only, no publisher or user profile.
        if(!output.empty())std::printf("AUTHORED_SHARED_PROBE_OUTPUT %.*s\n",(int)output.size(),output.data());
        if(!stderrText.empty())std::printf("AUTHORED_SHARED_PROBE_DIAGNOSTIC %.*s\n",(int)stderrText.size(),stderrText.data());
        throw;
    }
    // Exact fixture emits under 4 KiB total, so waiting before read cannot
    // deadlock the pipe; timeout fails and kills the owned Job if it does.
    auto evidence=read_pipe(out.h,4096);auto stderrText=read_pipe(err.h,4096);
    require(stderrText.empty(),"no probe stderr");
    const char* labels[]={"runtime-create","runtime-write","runtime-delete","runtime-rename","runtime-write-dac","runtime-write-owner","own-jar-write","peer-jar-read","peer-jar-write","peer-jar-delete","peer-data-read","peer-data-write","peer-data-delete","peer-data-create","native-private-read"};
    for(auto label:labels)require(evidence.find(std::string("DENIED ")+label+"\n")!=std::string::npos||evidence.find(std::string("DENIED ")+label+"\r\n")!=std::string::npos,"exact probe denial");
    require(evidence.find("SHARED_RUNTIME_SOURCE_BOUNDARY_GREEN")!=std::string::npos,"exact authored probe completed");
    std::cout<<evidence<<std::flush;
}
}
// Root is an exact native-owned disposable worker-temp child. Input roots are
// read-only independently downloaded verified artifacts, not arbitrary paths.
int wmain(int argc,wchar_t**argv){
    try{
        require(argc==6,"probe arguments");
        const fs::path original(argv[1]),probeOriginal(argv[2]),root(argv[3]),authoredJar(argv[5]);
        const std::wstring mode(argv[4]);require(mode==L"first"||mode==L"reuse","exact probe mode");
        require(root.is_absolute()&&root==root.lexically_normal()&&root.filename()==L"shared-runtime-probe","owned probe root");
        Handle token;require(OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&token.h)!=0,"standard probe token");
        require(tokenword(token.h,TokenElevation)==0&&tokenword(token.h,TokenIsAppContainer)==0&&integrity(token.h)==SECURITY_MANDATORY_MEDIUM_RID&&!admin_enabled(token.h),"genuine standard probe parent");
        auto info=tokeninfo(token.h,TokenUser);auto user=reinterpret_cast<TOKEN_USER*>(info.data())->User.Sid;
        auto base=L"O:"+sidstr(user)+L"D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;"+sidstr(user)+L")";
        Sd privateAcl(base);
        auto u=sidstr(user);Sd rootAcl(L"O:"+u+L"D:P(A;OICI;FA;;;"+u+L")");
        if(mode==L"first")mkdir(root,rootAcl);
        auto rootPin=pin_directory(root);verify_host_root(rootPin.h,user);
        // Exact per-run root identity and explicit independent A/B source
        // profile names generated from the actual root file ID.
        FILE_ID_INFO id{};require(GetFileInformationByHandleEx(rootPin.h,FileIdInfo,&id,sizeof(id)),"native root file ID");
        const wchar_t* digits=L"0123456789abcdef";std::wstring tag;
        for(BYTE b:id.FileId.Identifier){tag+=digits[b>>4];tag+=digits[b&15];}
        Profile a(L"TSUGI.shared.qa."+tag+L".a"),b(L"TSUGI.shared.qa."+tag+L".b");
        require(!EqualSid(a.sid,b.sid),"distinct actual source AppContainer SIDs");
        Sd jarA(base+L"(A;OICI;GRGX;;;"+sidstr(a.sid)+L")");
        Sd jarB(base+L"(A;OICI;GRGX;;;"+sidstr(b.sid)+L")");
        Sd dataA(base+L"(A;OICI;0x1301bf;;;"+sidstr(a.sid)+L")S:(ML;OICI;NW;;;LW)");
        Sd dataB(base+L"(A;OICI;0x1301bf;;;"+sidstr(b.sid)+L")S:(ML;OICI;NW;;;LW)");
        const auto runtimeParent=root/L"reader-runtime",runtimeRoot=runtimeParent/shared_probe_pins::generation,sourceA=root/L"source-a",sourceB=root/L"source-b",writableA=root/L"data-a",writableB=root/L"data-b",nativePrivate=root/L"native-private";
        // Source and runtime expected inventories are compiled from independent
        // exact reviewed build receipts. The original bytes stay pinned.
        std::vector<ManifestEntry> entries=shared_probe_pins::runtime_manifest();
        std::vector<ManifestEntry> probe=shared_probe_pins::probe_manifest();
        VerifiedBundle jarInput(probeOriginal,probe);
        const auto readerSources=root/L"reader-sources";
        if(mode==L"first"){
            mkdir(runtimeParent,rootAcl);mkdir(readerSources,rootAcl);
            publish(probeOriginal,sourceA,probe,jarA);publish(probeOriginal,sourceB,probe,jarB);
            mkdir(writableA,dataA);mkdir(writableA/L"tmp",dataA);mkdir(writableA/L"profile",dataA);
            mkdir(writableB,dataB);mkdir(writableB/L"tmp",dataB);mkdir(writableB/L"profile",dataB);
            sentinel(writableA/L"peer-sentinel",dataA);sentinel(writableB/L"peer-sentinel",dataB);sentinel(nativePrivate,privateAcl);
        }
        std::vector<CEntry> rows;
        for(auto& row:entries)rows.push_back({row.relative.c_str(),row.bytes,row.sha256.c_str()});
        std::unique_ptr<SharedPublicRuntime> runtime(static_cast<SharedPublicRuntime*>(tsugi_reader_shared_runtime_prepare(original.c_str(),runtimeParent.c_str(),shared_probe_pins::manifest_sha,rows.data(),rows.size())));
        require(bool(runtime),"actual shared runtime publication/reuse");
        VerifiedBundle sa(sourceA,probe),sb(sourceB,probe);sa.verify_acl(user,a.sid);sb.verify_acl(user,b.sid);
        auto stage=pin_directory(runtimeRoot,false);FILE_ID_INFO runtimeId{};
        require(GetFileInformationByHandleEx(stage.h,FileIdInfo,&runtimeId,sizeof(runtimeId)),"runtime stage ID");
        std::wstring fileTag;for(BYTE byte:runtimeId.FileId.Identifier){fileTag+=digits[byte>>4];fileTag+=digits[byte&15];}
        std::wcout<<L"runtime_file_id="<<fileTag<<std::endl;
        exercise(*runtime,sa,a.sid,writableA,sourceB/L"probe.jar",writableB,nativePrivate);
        exercise(*runtime,sb,b.sid,writableB,sourceA/L"probe.jar",writableA,nativePrivate);
        exercise(*runtime,sa,a.sid,writableA,sourceB/L"probe.jar",writableB,nativePrivate);
        runtime->verify_retained();sa.recheck();sb.recheck();
        std::vector<const wchar_t*> cp;for(auto p:shared_probe_pins::classpath)cp.push_back(p);
        generic_probe::run(*runtime,readerSources,authoredJar,cp);
        // Confirm exact untouched peer/native sentinel bytes after all three
        // real children have reached Job0. No false successful denial.
        for(auto path:{writableA/L"peer-sentinel",writableB/L"peer-sentinel",nativePrivate}){
            std::ifstream read(path,std::ios::binary);std::string value((std::istreambuf_iterator<char>(read)),{});
            require(value=="authored","exact untouched peer/native sentinel");
        }
        std::puts("A_B_A_SHARED_RUNTIME_JOB0_GREEN");return 0;
    }catch(const std::exception&){std::puts("SHARED_RUNTIME_PROBE_REFUSED");return 1;}
}
