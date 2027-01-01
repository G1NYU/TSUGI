// SOURCE-ONLY DRAFT: reviewed controller adaptation, not compiled/activated.
// This file must be built exclusively in the hosted-authored QA job.
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <netfw.h>
#include <io.h>
#include <atomic>
#include <thread>
#include <memory>
#include <array>
#include <sstream>
#include <regex>
#include <cstring>
#define TSUGI_SCANCORE_AUTHORED_QA
#include "ordinary_controller.scancore-qa.hpp"
#pragma comment(lib,"Ws2_32.lib")
using namespace tsugi_reader_lab;
namespace {
struct Sd {
    PSECURITY_DESCRIPTOR p=nullptr;
    SECURITY_ATTRIBUTES attrs{sizeof(SECURITY_ATTRIBUTES),nullptr,FALSE};
    explicit Sd(const std::wstring& acl){
        require(ConvertStringSecurityDescriptorToSecurityDescriptorW(acl.c_str(),SDDL_REVISION_1,&p,nullptr)!=0,"QA data ACL");
        attrs.lpSecurityDescriptor=p;
    }
    ~Sd(){LocalFree(p);}
};
std::wstring sidstr(PSID sid){
    LPWSTR p=nullptr;require(ConvertSidToStringSidW(sid,&p)!=0,"QA SID");
    std::wstring s(p);LocalFree(p);return s;
}
struct Sid {
    PSID p=nullptr;
    explicit Sid(const std::wstring& profile){require(SUCCEEDED(DeriveAppContainerSidFromAppContainerName(profile.c_str(),&p))&&p&&IsValidSid(p),"exact derived profile");}
    ~Sid(){if(p)FreeSid(p);}
};
fs::path owned_root(){
    wchar_t path[32768]{};DWORD n=GetModuleFileNameW(nullptr,path,32768);
    require(n>0&&n<32768,"QA launcher identity");
    auto exe=fs::path(path).lexically_normal(),root=exe.parent_path();
    auto leaf=root.filename().wstring();
    const std::wstring prefix=L"TSUGI-SCANCORE-QA-";
    require(exe.filename()==L"scancore-contained.exe"&&leaf.size()==prefix.size()+32&&leaf.rfind(prefix,0)==0&&
        leaf.find_first_not_of(L"0123456789abcdef",prefix.size())==std::wstring::npos&&root.parent_path()==root.root_path(),"exact disposable launcher root");
    return root;
}
std::wstring profile_name(const fs::path& root){return L"TSUGI.scancore.qa."+root.filename().wstring().substr(std::wstring(L"TSUGI-SCANCORE-QA-").size());}
std::string exact_env_hash(const wchar_t* name){
    wchar_t v[65]{};require(GetEnvironmentVariableW(name,v,65)==64,"exact manifest SHA");std::wstring w(v);
    std::string s(w.begin(),w.end());require(hex_digest(s),"exact manifest SHA syntax");return s;
}
Handle pin_manifest(const fs::path& path,const std::string& sha){
    Handle h(CreateFileW(path.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
    BY_HANDLE_FILE_INFORMATION info{};
    require(h.valid()&&GetFileInformationByHandle(h.h,&info)&&!(info.dwFileAttributes&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT))&&
        info.nNumberOfLinks==1&&info.nFileSizeHigh==0&&info.nFileSizeLow>0&&info.nFileSizeLow<=1024*1024,"exact ordinary manifest");
    final_identity(h.h,path);require(digest_file(h.h,info.nFileSizeLow)==sha,"exact contained manifest digest");return h;
}
void assert_no_exemption(PSID sid){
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
}
struct Sock{
    SOCKET s=INVALID_SOCKET;
    explicit Sock(SOCKET socket):s(socket){}
    ~Sock(){if(s!=INVALID_SOCKET)closesocket(s);}
};
struct LocalWitness {
    WSADATA data{};Sock listener{INVALID_SOCKET};sockaddr_in address{};
    LocalWitness(){
        require(WSAStartup(MAKEWORD(2,2),&data)==0,"Winsock startup");
        listener.s=socket(AF_INET,SOCK_STREAM,IPPROTO_TCP);require(listener.s!=INVALID_SOCKET,"local listener");
        BOOL exclusive=TRUE;require(setsockopt(listener.s,SOL_SOCKET,SO_EXCLUSIVEADDRUSE,reinterpret_cast<char*>(&exclusive),sizeof(exclusive))==0,"exclusive owned listener");
        address.sin_family=AF_INET;address.sin_addr.s_addr=htonl(INADDR_LOOPBACK);address.sin_port=0;
        require(bind(listener.s,reinterpret_cast<sockaddr*>(&address),sizeof(address))==0&&listen(listener.s,1)==0,"loopback only listener");
        int length=sizeof(address);require(getsockname(listener.s,reinterpret_cast<sockaddr*>(&address),&length)==0&&address.sin_addr.s_addr==htonl(INADDR_LOOPBACK)&&address.sin_port!=0,"exact loopback address");
        u_long nonblocking=1;require(ioctlsocket(listener.s,FIONBIO,&nonblocking)==0,"nonblocking local witness");
        positive_control();
    }
    ~LocalWitness(){if(listener.s!=INVALID_SOCKET){closesocket(listener.s);listener.s=INVALID_SOCKET;}WSACleanup();}
    uint16_t port()const{return ntohs(address.sin_port);}
    static bool exact_address(const sockaddr_in& a,const sockaddr_in& b){
        return a.sin_family==AF_INET&&b.sin_family==AF_INET&&
          a.sin_addr.s_addr==htonl(INADDR_LOOPBACK)&&b.sin_addr.s_addr==htonl(INADDR_LOOPBACK)&&
          a.sin_port!=0&&a.sin_port==b.sin_port;
    }
    void assert_no_connection(){
        Sock unexpected(accept(listener.s,nullptr,nullptr));
        require(unexpected.s==INVALID_SOCKET&&WSAGetLastError()==WSAEWOULDBLOCK,"no contained loopback connection observed");
    }
    void positive_control(){
        // Same immutable exclusive listener, always nonblocking. Prove the
        // only accepted connection belongs to this exact independent control.
        assert_no_connection();
        Sock control(socket(AF_INET,SOCK_STREAM,IPPROTO_TCP));require(control.s!=INVALID_SOCKET,"local control");
        u_long nonblocking=1;
        require(ioctlsocket(control.s,FIONBIO,&nonblocking)==0,"positive control nonblocking");
        const int result=connect(control.s,reinterpret_cast<sockaddr*>(&address),sizeof(address));
        if(result==SOCKET_ERROR){
          require(WSAGetLastError()==WSAEWOULDBLOCK,"positive loopback control");
          fd_set writable,exceptional;FD_ZERO(&writable);FD_ZERO(&exceptional);FD_SET(control.s,&writable);FD_SET(control.s,&exceptional);
          timeval deadline{1,0};
          require(select(0,nullptr,&writable,&exceptional,&deadline)>0&&FD_ISSET(control.s,&writable)&&!FD_ISSET(control.s,&exceptional),"positive control connect bound");
          int error=0,n=sizeof(error);
          require(getsockopt(control.s,SOL_SOCKET,SO_ERROR,reinterpret_cast<char*>(&error),&n)==0&&n==sizeof(error)&&error==0,"positive control connect result");
        }else require(result==0,"positive loopback control");
        sockaddr_in local{},remote{};int n=sizeof(local);
        require(getsockname(control.s,reinterpret_cast<sockaddr*>(&local),&n)==0&&n==sizeof(local)&&exact_address(local,local),"positive control source tuple");
        n=sizeof(remote);
        require(getpeername(control.s,reinterpret_cast<sockaddr*>(&remote),&n)==0&&n==sizeof(remote)&&exact_address(remote,address),"positive control destination tuple");
        fd_set readable;FD_ZERO(&readable);FD_SET(listener.s,&readable);timeval deadline{1,0};
        require(select(0,&readable,nullptr,nullptr,&deadline)==1&&FD_ISSET(listener.s,&readable),"positive control accept bound");
        sockaddr_in peer{},acceptedLocal{};n=sizeof(peer);
        Sock accepted(accept(listener.s,reinterpret_cast<sockaddr*>(&peer),&n));
        require(accepted.s!=INVALID_SOCKET&&n==sizeof(peer)&&exact_address(peer,local),"positive control accepted exact peer");
        n=sizeof(acceptedLocal);
        require(getsockname(accepted.s,reinterpret_cast<sockaddr*>(&acceptedLocal),&n)==0&&n==sizeof(acceptedLocal)&&exact_address(acceptedLocal,address),"positive control accepted exact destination");
        assert_no_connection();
    }

};
const std::vector<std::wstring> classpath={
    L"host/android.jar",
    L"host/annotations-23.0.0.jar",
    L"host/antlr-runtime-3.5.3.jar",
    L"host/antlr4-runtime-4.13.2.jar",
    L"host/tsugi-scancore-api.jar",
    L"host/apk-parser-2.6.10.jar",
    L"host/apksig-9.4.1.jar",
    L"host/asm-analysis-9.10.1.jar",
    L"host/asm-commons-9.10.1.jar",
    L"host/asm-tree-9.10.1.jar",
    L"host/asm-util-9.10.1.jar",
    L"host/common-image-3.15.3.jar",
    L"host/common-io-3.15.3.jar",
    L"host/common-lang-3.15.3.jar",
    L"host/compat.jar",
    L"host/tsugi-scancore-core.jar",
    L"host/d2j-base-cmd-2.4.38.jar",
    L"host/d2j-external-2.4.38.jar",
    L"host/d2j-jasmin-2.4.38.jar",
    L"host/d2j-smali-2.4.38.jar",
    L"host/dec-0.1.2.jar",
    L"host/tsugi-scancore-desktop.jar",
    L"host/dex-ir-2.4.38.jar",
    L"host/dex-reader-2.4.38.jar",
    L"host/dex-reader-api-2.4.38.jar",
    L"host/dex-tools-2.4.38.jar",
    L"host/dex-translator-2.4.38.jar",
    L"host/dex-writer-2.4.38.jar",
    L"host/icu4j-78.3.jar",
    L"host/imageio-core-3.15.3.jar",
    L"host/imageio-jpeg-3.15.3.jar",
    L"host/imageio-metadata-3.15.3.jar",
    L"host/imageio-webp-3.15.3.jar",
    L"host/injekt-api-1.16.1.jar",
    L"host/injekt-core-1.16.1.jar",
    L"host/jcef-144.0.15-g72717cf-chromium-144.0.7559.172-api-1.21-262-b37.jar",
    L"host/jsoup-1.23.2.jar",
    L"host/kotlin-reflect-2.4.21.jar",
    L"host/kotlin-stdlib-2.4.21.jar",
    L"host/kotlinx-coroutines-core-jvm-1.11.0.jar",
    L"host/kotlinx-serialization-core-jvm-1.11.0.jar",
    L"host/kotlinx-serialization-json-jvm-1.11.0.jar",
    L"host/kotlinx-serialization-json-okio-jvm-1.11.0.jar",
    L"host/kotlinx-serialization-protobuf-jvm-1.11.0.jar",
    L"host/multiplatform-settings-jvm-1.3.0.jar",
    L"host/multiplatform-settings-serialization-jvm-1.3.0.jar",
    L"host/nanohttpd-2.3.1.jar",
    L"host/okhttp-brotli-5.5.0.jar",
    L"host/okhttp-dnsoverhttps-5.5.0.jar",
    L"host/tsugi-okhttp.jar",
    L"host/okhttp-zstd-5.5.0.jar",
    L"host/okio-jvm-3.18.2.jar",
    L"host/quickjs-jvm.jar",
    L"host/rhino-1.9.1.jar",
    L"host/rxjava-1.3.8.jar",
    L"host/slf4j-api-2.0.20.jar",
    L"host/slf4j-nop-2.0.20.jar",
    L"host/sqlite-jdbc-3.53.4.0.jar",
    L"host/webp-imageio-0.11.0.jar",
    L"host/xmlpull-1.1.3.4a.jar",
    L"host/zstd-kmp-jvm-0.4.0.jar",
    L"host/zstd-kmp-okio-jvm-0.4.0.jar"
};
void write_all(HANDLE h,const char* data,DWORD n){
    while(n){DWORD wrote=0;require(WriteFile(h,data,n,&wrote,nullptr)&&wrote>0&&wrote<=n,"bounded owned pipe write");data+=wrote;n-=wrote;}
}
std::string bounded_stderr(HANDLE h,HANDLE trace=nullptr){
    bool fileSeen=false,dispatchSeen=false;
    auto record=[&](const char* value){
        if(!trace||trace==INVALID_HANDLE_VALUE)return;
        DWORD n=0;WriteFile(trace,value,static_cast<DWORD>(std::strlen(value)),&n,nullptr);
    };
    std::string text;char buffer[512];DWORD n=0;
    while(true){
        if(!ReadFile(h,buffer,sizeof(buffer),&n,nullptr)){require(GetLastError()==ERROR_BROKEN_PIPE,"actual stderr pipe EOF");break;}
        if(!n)break;
        require(text.size()+n<=65536,"bounded authored stderr");text.append(buffer,n);
        // Only the two exact authored Java prefix lines, never other stderr.
        if(!fileSeen&&(text.rfind("SCANCORE_QA_FILE_DENIED\n",0)==0||text.rfind("SCANCORE_QA_FILE_DENIED\r\n",0)==0)){
            fileSeen=true;record("file-denied\n");
        }
        if(fileSeen&&!dispatchSeen&&(text.rfind("SCANCORE_QA_FILE_DENIED\nSCANCORE_QA_HOST_DISPATCH\n",0)==0||text.rfind("SCANCORE_QA_FILE_DENIED\r\nSCANCORE_QA_HOST_DISPATCH\r\n",0)==0)){
            dispatchSeen=true;record("host-dispatch\n");
        }
    }
    return text;
}
struct StdoutQuiet {
    int saved=-1;
    StdoutQuiet(){
        std::fflush(stdout);saved=_dup(_fileno(stdout));
        require(saved>=0&&_dup2(_fileno(stderr),_fileno(stdout))==0,"separate QA diagnostics from protocol");
    }
    ~StdoutQuiet(){if(saved>=0){std::fflush(stdout);_dup2(saved,_fileno(stdout));_close(saved);}}
};
Handle duplicate_standard(DWORD which){
    Handle result;auto h=GetStdHandle(which);
    require(h&&h!=INVALID_HANDLE_VALUE&&DuplicateHandle(GetCurrentProcess(),h,GetCurrentProcess(),&result.h,0,FALSE,DUPLICATE_SAME_ACCESS),"owned proxy standard stream");
    return result;
}
void make_data(const fs::path& data,PSID user,PSID app){
    Sd low(L"O:"+sidstr(user)+L"D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;"+sidstr(user)+L")(A;OICI;0x1301bf;;;"+sidstr(app)+L")S:(ML;OICI;NW;;;LW)");
    for(const auto& path:{data,data/L"tmp",data/L"profile",data/L"host",data/L"output"})require(CreateDirectoryW(path.c_str(),&low.attrs)!=0,"fresh exact low data directory");
}
// A closed Windows anonymous pipe is EOF only on ERROR_BROKEN_PIPE.
// A redirected synchronous disk file has ordinary zero-byte EOF.
// Every pipe read waits at most the single shared gate deadline; no bytes
// or unexpected errors are silently promoted to successful missing-input.
enum class GateResult {Byte,Eof};
GateResult read_initial_byte(HANDLE input,DWORD type,ULONGLONG until,char& byte){
    if(type==FILE_TYPE_PIPE){
        while(true){
            DWORD avail=0;
            if(!PeekNamedPipe(input,nullptr,0,nullptr,&avail,nullptr)){
                require(GetLastError()==ERROR_BROKEN_PIPE,"exact startup pipe EOF");
                return GateResult::Eof;
            }
            if(avail)break;
            require(GetTickCount64()<until,"exact startup gate timeout");Sleep(10);
        }
    }
    DWORD n=0;
    if(!ReadFile(input,&byte,1,&n,nullptr)){
        require(type==FILE_TYPE_PIPE&&GetLastError()==ERROR_BROKEN_PIPE,"read exact startup gate");
        return GateResult::Eof;
    }
    if(n==1)return GateResult::Byte;
    require(type==FILE_TYPE_DISK&&n==0,"exact redirected file EOF");
    return GateResult::Eof;
}
void validate_initial_gate(HANDLE input,bool gated,bool stream){
    const DWORD type=GetFileType(input);
    require(type==FILE_TYPE_PIPE||(!stream&&type==FILE_TYPE_DISK),"exact startup input transport");
    const auto until=GetTickCount64()+10000;
    char byte=0;
    auto first=read_initial_byte(input,type,until,byte);
    require(gated?(first==GateResult::Byte&&byte==1):first==GateResult::Eof,"exact startup gate");
    if(!stream&&gated)require(read_initial_byte(input,type,until,byte)==GateResult::Eof,"no trailing standalone probe input");
}

void forward_input(HANDLE source,HANDLE destination,std::atomic<bool>& done){
    char buffer[4096];size_t total=0;
    while(!done.load()){
        DWORD avail=0;
        if(!PeekNamedPipe(source,nullptr,0,nullptr,&avail,nullptr)){
            require(GetLastError()==ERROR_BROKEN_PIPE||done.load(),"native input EOF");break;
        }
        if(!avail){Sleep(10);continue;}
        DWORD n=0;
        if(!ReadFile(source,buffer,(std::min)(avail,(DWORD)sizeof(buffer)),&n,nullptr)){
            require(GetLastError()==ERROR_BROKEN_PIPE||done.load(),"native input read");break;
        }
        if(!n)break;
        require(total+n<=1024*1024,"native input total bound");total+=n;
        if(done.load())break;
        write_all(destination,buffer,n);
    }
}
void forward_output(HANDLE source,HANDLE destination,std::string* diagnostic){
    char buffer[16384];size_t total=0;
    while(true){
        DWORD n=0;
        if(!ReadFile(source,buffer,sizeof(buffer),&n,nullptr)){
            require(GetLastError()==ERROR_BROKEN_PIPE,"actual output pipe EOF");break;
        }
        if(!n)break;
        require(total+n<=32ull*1024*1024,"bounded authored output");total+=n;
        if(diagnostic&&total<=65536)diagnostic->append(buffer,n);
        else if(diagnostic){diagnostic->clear();diagnostic=nullptr;}
        write_all(destination,buffer,n);
    }
}
void join_bounded(std::thread& t){
    if(!t.joinable())return;
    if(WaitForSingleObject(t.native_handle(),3000)!=WAIT_OBJECT_0){
        CancelSynchronousIo(t.native_handle());
        if(WaitForSingleObject(t.native_handle(),3000)!=WAIT_OBJECT_0){
            // An uncooperative relay cannot produce acceptance. Closing the
            // process kills the inner Job via its noninherited handle.
            TerminateProcess(GetCurrentProcess(),125);std::terminate();
        }
    }
    t.join();
}
struct RelayJoin {
    std::atomic<bool>& done;
    std::thread& input;std::thread& output;std::thread& errors;
    ~RelayJoin(){done.store(true);join_bounded(input);join_bounded(output);join_bounded(errors);}
};

// Failure-only diagnostic stream; fixed authored mode/path/labels only.
// No arbitrary exception or guest output. No acceptance predicate depends on it.
Handle phaseFile;
void phase(const char* label) noexcept {
    if(!phaseFile.valid())return;
    DWORD wrote=0;const DWORD n=static_cast<DWORD>(std::strlen(label));
    if(!WriteFile(phaseFile.h,label,n,&wrote,nullptr)||wrote!=n||
       !WriteFile(phaseFile.h,"\n",1,&wrote,nullptr)||wrote!=1){phaseFile.reset();return;}
}
void begin_phases(const fs::path& root,const std::wstring& mode) noexcept {
    try{
        if(mode!=L"create-profile"&&mode!=L"remove-profile"&&mode!=L"control"&&mode!=L"reading")return;
        auto path=root/L"worker-evidence"/(L"native-"+mode+L"-phases.txt");
        phaseFile=Handle(CreateFileW(path.c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr));
        phase("entry");
    }catch(...){}
}
void write_receipt(const fs::path& root,const std::wstring& mode,DWORD childPid,const char* outcome){
    const auto pid=GetCurrentProcessId();
    auto path=root/L"worker-evidence"/(L"scancore-receipt-"+std::to_wstring(pid)+L".json");
    Handle file(CreateFileW(path.c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr));
    require(file.valid(),"fresh containment receipt");
    const std::string m(mode.begin(),mode.end());
    const std::string json="{\"schema\":1,\"fixtureOnly\":true,\"mode\":\""+m+"\",\"proxyPid\":"+std::to_string(pid)+
        ",\"javaPid\":"+std::to_string(childPid)+",\"outcome\":\""+outcome+
        "\",\"zeroCap\":true,\"lowNonAdmin\":true,\"exemptionAbsent\":true,\"sentinelDenied\":true,\"sentinelUnchanged\":true,"
        "\"positiveControlBefore\":true,\"positiveControlAfter\":true,\"noUnplannedConnection\":true,\"jobActiveZero\":true}";
    write_all(file.h,json.data(),(DWORD)json.size());
}
int run(const fs::path& root,const std::wstring& mode,PSID user,PSID sid){
    phase("run-gate");
    const bool control=mode==L"control",reading=mode==L"reading";
    require(control||reading,"fixed authored Scancore mode");
    Handle actualOutput=duplicate_standard(STD_OUTPUT_HANDLE),actualInput=duplicate_standard(STD_INPUT_HANDLE);
    StdoutQuiet quiet;
    if(control)validate_initial_gate(actualInput.h,false,false);
    else require(GetFileType(actualInput.h)==FILE_TYPE_PIPE,"reading stdio pipe only");
    phase("run-exemption");
    assert_no_exemption(sid);
    phase("manifest");
    auto manifestPath=root/L"contained-manifest.tsv";
    auto manifestPin=pin_manifest(manifestPath,"5b82a0540e2b8014cf744e60f6bc46439b2b4d864f171d983c81b49d292839cf");
    auto manifest=load_manifest_tsv(manifestPath);
    phase("stage-acl");
    VerifiedBundle bundle(root/L"contained-stage",manifest);bundle.verify_acl(user,sid);
    phase("sentinel");
    auto sentinel=root/L"parent-only"/L"fixture-sentinel.txt";
    auto sentinelHash="f18403c10eca4d6e6c402b9a054dbdede29457764b1f76c0477984acf74e547b";
    auto sentinelParent=pin_directory(sentinel.parent_path());
    auto sentinelPin=pin_manifest(sentinel,sentinelHash);
    phase("data");
    auto data=root/L"worker-evidence"/(L"contained-data-"+std::to_wstring(GetCurrentProcessId()));
    make_data(data,user,sid);
    phase("listener");
    LocalWitness witness;
    ScancoreAuthoredInputs spec{classpath,control?ScancoreAuthoredMode::Control:ScancoreAuthoredMode::Reading,sentinel,witness.port()};
    if(reading){
      const std::string prelude="SCANCORE_QA_PORT "+std::to_string(witness.port())+"\n";
      write_all(actualOutput.h,prelude.data(),(DWORD)prelude.size());
    }
    phase("launch");
    OrdinaryChild child(bundle,sid,data,AuthoredFixture::ScancoreAuthored,nullptr,&spec);
    const auto javaPid=GetProcessId(child.process_handle());require(javaPid&&javaPid!=GetCurrentProcessId(),"actual JVM child PID");
    phase("relay");
    Handle in(child.take_stdin()),out(child.take_stdout()),err(child.take_stderr());
    std::atomic<bool> done{false},bad{false};std::string errorText,controlOutput;
    std::thread tIn,tOut,tErr;bool exitedClean=false;
    Handle javaPhases;
    if(reading)javaPhases=Handle(CreateFileW((root/L"worker-evidence"/L"native-reading-java-phases.txt").c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr));
    {
        RelayJoin relay{done,tIn,tOut,tErr};
        try{
            tOut=std::thread([&]{try{
                if(control)controlOutput=bounded_stderr(out.h);
                else forward_output(out.h,actualOutput.h,nullptr);
            }catch(...){bad.store(true);}});
            tErr=std::thread([&]{try{errorText=bounded_stderr(err.h,javaPhases.h);}catch(...){bad.store(true);}});
            if(reading)tIn=std::thread([&]{try{forward_input(actualInput.h,in.h,done);}catch(...){if(!done.load())bad.store(true);}in.reset();});
            else in.reset();
            child.wait_clean(45000);exitedClean=true;
        }catch(...){child.cancel();}
    }
    phase("post-witness");
    require(!bad.load(),"all contained proxy streams completed");
    witness.assert_no_connection();witness.positive_control();witness.assert_no_connection();
    phase("post-stage");
    assert_no_exemption(sid);bundle.recheck();bundle.verify_acl(user,sid);
    phase("post-sentinel");
    BY_HANDLE_FILE_INFORMATION info{};LARGE_INTEGER zero{};
    require(GetFileInformationByHandle(sentinelPin.h,&info)&&info.nFileSizeHigh==0&&
            info.nNumberOfLinks==1&&SetFilePointerEx(sentinelPin.h,zero,nullptr,FILE_BEGIN)&&
            digest_file(sentinelPin.h,info.nFileSizeLow)==sentinelHash,"parent sentinel byte witness");
    phase("classify");
    const std::string fileLF="SCANCORE_QA_FILE_DENIED\n",fileCRLF="SCANCORE_QA_FILE_DENIED\r\n";
    if(control){
      require(controlOutput.empty(),"control stdout must be empty");
      const bool permission=errorText==fileLF+"SCANCORE_QA_LOOPBACK_PERMISSION_DENIED\n"||
        errorText==fileCRLF+"SCANCORE_QA_LOOPBACK_PERMISSION_DENIED\r\n";
      const bool timeout=errorText==fileLF+"SCANCORE_QA_LOOPBACK_BOUNDED_TIMEOUT\n"||
        errorText==fileCRLF+"SCANCORE_QA_LOOPBACK_BOUNDED_TIMEOUT\r\n";
      if(exitedClean&&(permission||timeout)){
          phase("receipt");write_receipt(root,mode,javaPid,permission?"permission-denied":"bounded-timeout");return 0;
      }
      const bool sentinelDenied=errorText.rfind(fileLF,0)==0||errorText.rfind(fileCRLF,0)==0;
      if(sentinelDenied)std::fputs("SCANCORE_QA_CONTROL_UNCLASSIFIED_NO_CONNECTION_REAPED\n",stderr);
      return 124;
    }
    const bool readingPrefix=errorText.rfind(fileLF+"SCANCORE_QA_HOST_DISPATCH\n",0)==0||
        errorText.rfind(fileCRLF+"SCANCORE_QA_HOST_DISPATCH\r\n",0)==0;
    require(exitedClean&&readingPrefix,"exact reading control and natural JVM exit");
    phase("receipt");write_receipt(root,mode,javaPid,"reading-complete");return 0;
}
}
int wmain(int argc,wchar_t**argv){
    try{
        require(argc==2,"exact one QA mode");
        auto root=owned_root();auto name=profile_name(root);Sid sid(name);
        const std::wstring mode(argv[1]);
        begin_phases(root,mode);phase("token");
        Handle token;require(OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&token.h)!=0,"actual parent or worker token");
        if(mode==L"derive-profile-sid"){
            require(tokenword(token.h,TokenElevation)==1&&tokenword(token.h,TokenIsAppContainer)==0&&admin_enabled(token.h),"actual elevated derivation parent");
            std::wprintf(L"%ls\n",sidstr(sid.p).c_str());return 0;
        }
        require(tokenword(token.h,TokenElevation)==0&&tokenword(token.h,TokenIsAppContainer)==0&&
            integrity(token.h)==SECURITY_MANDATORY_MEDIUM_RID&&!admin_enabled(token.h),"actual standard worker");
        auto info=tokeninfo(token.h,TokenUser);auto user=reinterpret_cast<TOKEN_USER*>(info.data())->User.Sid;
        phase("exemption");assert_no_exemption(sid.p);
        if(mode==L"create-profile"){
            phase("profile-create");PSID actual=nullptr;HRESULT r=CreateAppContainerProfile(name.c_str(),L"TSUGI authored Scancore fixture",L"Disposable test only",nullptr,0,&actual);
            struct Free{PSID p;~Free(){if(p)FreeSid(p);}} free{actual};
            require(SUCCEEDED(r)&&actual&&EqualSid(actual,sid.p),"fresh exact disposable profile");
            assert_no_exemption(sid.p);phase("profile-created");return 0;
        }
        if(mode==L"remove-profile"){
            phase("profile-remove");require(SUCCEEDED(DeleteAppContainerProfile(name.c_str())),"exact profile removed");
            assert_no_exemption(sid.p);phase("profile-removed");return 0;
        }
        return run(root,mode,user,sid.p);
    }catch(...){std::fputs("contained authored Scancore QA failed\n",stderr);return 125;}
}
