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
#define TSUGI_REDO_DETACHED_QA
#include "ordinary_controller.detached-qa.hpp"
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
    require(exe.filename()==L"redo-contained.exe"&&leaf.size()==46&&leaf.rfind(L"TSUGI-REDO-QA-",0)==0&&
        leaf.find_first_not_of(L"0123456789abcdef",14)==std::wstring::npos&&root.parent_path()==root.root_path(),"exact disposable launcher root");
    return root;
}
std::wstring profile_name(const fs::path& root){return L"TSUGI.redo.qa."+root.filename().wstring().substr(14);}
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
    L"split/host/tsugi-redo-gate.jar",L"split/host/tsugi-redo-host.jar",L"split/host/tsugi-redo-inventory.jar",
    L"split/host/contract.jar",L"split/host/annotation-jvm-1.9.1.jar",L"split/host/annotations-23.0.0.jar",
    L"split/host/collection-jvm-1.5.0.jar",L"split/host/json-20240303.jar",L"split/host/jsoup-1.21.2.jar",
    L"split/host/kotlin-stdlib-2.2.10.jar",L"split/host/kotlinx-coroutines-core-jvm-1.10.2.jar",
    L"split/host/okhttp-jvm-5.1.0.jar",L"split/host/okio-jvm-3.16.0.jar",L"split/packs/bundle-classes.jar"
};
void write_all(HANDLE h,const char* data,DWORD n){
    while(n){DWORD wrote=0;require(WriteFile(h,data,n,&wrote,nullptr)&&wrote>0&&wrote<=n,"bounded owned pipe write");data+=wrote;n-=wrote;}
}
std::string bounded_stderr(HANDLE h){
    std::string text;char buffer[512];DWORD n=0;
    while(true){
        if(!ReadFile(h,buffer,sizeof(buffer),&n,nullptr)){require(GetLastError()==ERROR_BROKEN_PIPE,"actual stderr pipe EOF");break;}
        if(!n)break;
        require(text.size()+n<=65536,"bounded authored stderr");text.append(buffer,n);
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
    for(const auto& path:{data,data/L"tmp",data/L"profile"})require(CreateDirectoryW(path.c_str(),&low.attrs)!=0,"fresh exact low data directory");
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
void write_receipt(const fs::path& root,const std::wstring& mode,DWORD childPid,DWORD expected,const char* outcome){
    const auto pid=GetCurrentProcessId();
    auto path=root/L"worker-evidence"/(L"contained-receipt-"+std::to_wstring(pid)+L".json");
    Handle file(CreateFileW(path.c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr));
    require(file.valid(),"fresh containment receipt");
    std::string m(mode.begin(),mode.end());
    auto json="{\"schema\":2,\"mode\":\""+m+"\",\"proxyPid\":"+std::to_string(pid)+
        ",\"javaPid\":"+std::to_string(childPid)+",\"actualExit\":"+std::to_string(expected)+
        ",\"zeroCap\":true,\"lowNonAdmin\":true,\"exemptionAbsent\":true,\"loopbackOutcome\":\""+outcome+
        "\",\"positiveControlBefore\":true,\"positiveControlAfter\":true,\"noUnplannedConnection\":true,\"jobActiveZero\":true}";
    write_all(file.h,json.data(),(DWORD)json.size());
}
int run(const fs::path& root,const std::wstring& mode,PSID user,PSID sid){
    const bool link=mode==L"link",denied=mode==L"inventory-denied",inventory=mode==L"inventory",session=mode==L"session";
    require(link||denied||inventory||session,"fixed exact detached command");
    Handle actualOutput=duplicate_standard(STD_OUTPUT_HANDLE),actualInput=duplicate_standard(STD_INPUT_HANDLE);
    StdoutQuiet quiet;
    validate_initial_gate(actualInput.h,inventory||session,session);
    assert_no_exemption(sid);
    auto manifestPath=root/L"contained-manifest.tsv";
    auto manifestPin=pin_manifest(manifestPath,exact_env_hash(L"TSUGI_REDO_CONTAINED_MANIFEST_SHA256"));
    auto manifest=load_manifest_tsv(manifestPath);
    auto stage=root/L"contained-stage";
    VerifiedBundle bundle(stage,manifest);bundle.verify_acl(user,sid);
    auto data=root/L"worker-evidence"/(L"contained-data-"+std::to_wstring(GetCurrentProcessId()));
    make_data(data,user,sid);
    LocalWitness witness;
    DetachedRedoInputs spec{classpath,link?RedoProbeMode::Link:session?RedoProbeMode::Session:RedoProbeMode::Inventory,witness.port()};
    OrdinaryChild child(bundle,sid,data,AuthoredFixture::DetachedRedo,nullptr,&spec);
    const auto javaPid=GetProcessId(child.process_handle());require(javaPid&&javaPid!=GetCurrentProcessId(),"actual JVM child PID");
    Handle in(child.take_stdin()),out(child.take_stdout()),err(child.take_stderr());
    std::atomic<bool> done{false},bad{false};std::string errorText,linkOutputText;
    std::thread tIn,tOut,tErr;
    try {
        RelayJoin relay{done,tIn,tOut,tErr};
        try{
            tOut=std::thread([&]{try{forward_output(out.h,actualOutput.h,link?&linkOutputText:nullptr);}catch(...){bad.store(true);}});
            tErr=std::thread([&]{try{errorText=bounded_stderr(err.h);}catch(...){bad.store(true);}});
            if(inventory||session){const char gate=1;write_all(in.h,&gate,1);}
            if(session){
                tIn=std::thread([&]{try{forward_input(actualInput.h,in.h,done);}catch(...){if(!done.load())bad.store(true);}in.reset();});
            }else in.reset();
            child.wait_redo(45000,denied?2:0);
        }catch(...){child.cancel();throw;}
    }catch(...){
        // Both readers have joined. Inspect only bounded authored observations;
        // never relay JVM output or exception text into diagnostics.
        bool reported=false;
        if(!bad.load()){
          const std::array<const char*, 3> phases={"main-entered","arguments-verified","target-dispatch"};
          const std::array<const char*, 16> categories={"permission-getsockopt","permission-select",
            "permission-no-detail","permission-socket","socket-other","denial-receipt","bounded-timeout-receipt",
            "main-socket-timeout","main-socket-exception","main-target-exception","main-reflection-exception",
            "main-linkage-error","main-argument-error","main-state-error","main-security-error","main-other"};
          std::set<std::string> seen;
          // Full-line finite fields only; numeric code is a Java mapped
          // observation, not an actual WSAGetLastError measurement.
          const std::regex wsaPattern(R"(^REDO_QA_WSA_OBSERVATION source=(mapped|unrecognized|unknown) code=([0-9]{1,5}) op=(connect|getsockopt|select|socket|setsocketopt|setsockopt|ioctlsocket|bind|getsockname|getpeername|no-detail|listen|accept|poll|shutdown|send|recv|fast-loopback|bare|unknown) shape=(plain|exact-endpoint) type=(socket|connect|bind|no-route|other) stack=(connect|poll-connect|socket|other)$)");
          std::istringstream lines(errorText);std::string line;
          while(std::getline(lines,line)){
            if(!line.empty()&&line.back()=='\r')line.pop_back();
            std::smatch wsa;
            if(!seen.count("wsa")&&std::regex_match(line,wsa,wsaPattern)){
              const auto code=std::stoul(wsa[2].str());
              const bool unknown=wsa[1]=="unknown";
              if(code<=65535&&((unknown&&code==0&&wsa[3]=="unknown")||(!unknown&&code>0&&wsa[3]!="unknown"))){
                std::fprintf(stderr,"REDO_QA_WSA_OBSERVATION source=%s code=%lu op=%s shape=%s type=%s stack=%s\n",
                  wsa[1].str().c_str(),code,wsa[3].str().c_str(),wsa[4].str().c_str(),wsa[5].str().c_str(),wsa[6].str().c_str());
                seen.insert("wsa");reported=true;
              }
            }
            for(auto phase:phases){
              if(line==std::string("REDO_QA_JAVA_PHASE ")+phase&&seen.insert(phase).second){
                std::fprintf(stderr,"REDO_QA_JAVA_PHASE_OBSERVATION %s\n",phase);reported=true;
              }
            }
            for(auto marker:categories){
              const bool match=std::string(marker)=="denial-receipt"?
                line=="REDO_QA_LOOPBACK_DENIED":std::string(marker)=="bounded-timeout-receipt"?
                line=="REDO_QA_LOOPBACK_BOUNDED_TIMEOUT":line==std::string("REDO_QA_JAVA_FAILURE ")+marker;
              if(match&&seen.insert(marker).second){std::fprintf(stderr,"REDO_QA_JAVA_OBSERVATION %s\n",marker);reported=true;}
            }
          }
          // Fixed JDK launcher headers; no suffix is copied or classified as
          // a denial witness. Link stdout alone is bounded and textual.
          for(const auto* raw:{&errorText,&linkOutputText}){
            std::istringstream startup(*raw);
            while(std::getline(startup,line)){
              if(!line.empty()&&line.back()=='\r')line.pop_back();
              const char* kind=nullptr;
              if(line=="Error occurred during initialization of VM")kind="vm-initialization";
              else if(line=="Error: Could not create the Java Virtual Machine.")kind="vm-create";
              else if(line=="Error: A fatal exception has occurred. Program will exit.")kind="vm-fatal";
              else if(line=="Error: Could not find or load main class ContainedRedoProbe")kind="main-class-not-found";
              else if(line.rfind("Error: A JNI error has occurred,",0)==0)kind="launcher-jni";
              else if(line.rfind("Error: could not open ",0)==0)kind="launcher-open";
              else if(line.rfind("Error: could not find ",0)==0)kind="launcher-find";
              else if(line=="Error: Could not find Java SE Runtime Environment.")kind="launcher-runtime";
              else if(line=="Error: Could not determine application home.")kind="launcher-home";
              else if(line.rfind("Error: Failed to load ",0)==0){
                const auto slash=line.find_last_of("/\\");
                const auto leaf=slash==std::string::npos?std::string():line.substr(slash+1);
                kind=leaf=="jvm.dll"?"launcher-load-jvm":leaf=="java.dll"?"launcher-load-java":"launcher-load";
              }
              else if(line.rfind("Error: missing `",0)==0)kind="launcher-missing";
              else if(line=="Error: could not determine JVM type.")kind="launcher-jvm-type";
              if(kind&&seen.insert(kind).second){std::fprintf(stderr,"REDO_QA_LAUNCHER_OBSERVATION %s\n",kind);reported=true;}
            }
          }
        }
        if(!reported)std::fputs("REDO_QA_JAVA_OBSERVATION unclassified\n",stderr);
        throw;
    }
    require(!bad.load(),"all contained proxy streams completed");
    // Authored stderr must be exactly one successful outcome witness. No raw
    // Java error messages, stack traces or paths are emitted to parent.
    const bool permission=errorText=="REDO_QA_JAVA_PHASE main-entered\nREDO_QA_JAVA_PHASE arguments-verified\nREDO_QA_LOOPBACK_DENIED\nREDO_QA_JAVA_PHASE target-dispatch\n"||
      errorText=="REDO_QA_JAVA_PHASE main-entered\r\nREDO_QA_JAVA_PHASE arguments-verified\r\nREDO_QA_LOOPBACK_DENIED\r\nREDO_QA_JAVA_PHASE target-dispatch\r\n";
    const bool timeout=errorText=="REDO_QA_JAVA_PHASE main-entered\nREDO_QA_JAVA_PHASE arguments-verified\nREDO_QA_LOOPBACK_BOUNDED_TIMEOUT\nREDO_QA_JAVA_PHASE target-dispatch\n"||
      errorText=="REDO_QA_JAVA_PHASE main-entered\r\nREDO_QA_JAVA_PHASE arguments-verified\r\nREDO_QA_LOOPBACK_BOUNDED_TIMEOUT\r\nREDO_QA_JAVA_PHASE target-dispatch\r\n";
    require(permission||timeout,"exact Java loopback outcome receipt");
    // wait_redo already proved exact actual exit and naturally drained Job.
    // A timeout becomes a no-connection witness only after the independent
    // same listener/tuple positive control and empty accept queue.
    witness.assert_no_connection();witness.positive_control();witness.assert_no_connection();
    assert_no_exemption(sid);bundle.recheck();bundle.verify_acl(user,sid);
    write_receipt(root,mode,javaPid,denied?2:0,permission?"permission-denied":"bounded-timeout");
    return denied?2:0;
}
}
int wmain(int argc,wchar_t**argv){
    try{
        require(argc==2,"exact one QA mode");
        auto root=owned_root();auto name=profile_name(root);Sid sid(name);
        const std::wstring mode(argv[1]);
        Handle token;require(OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&token.h)!=0,"actual parent or worker token");
        if(mode==L"derive-profile-sid"){
            require(tokenword(token.h,TokenElevation)==1&&tokenword(token.h,TokenIsAppContainer)==0&&admin_enabled(token.h),"actual elevated derivation parent");
            std::wprintf(L"%ls\n",sidstr(sid.p).c_str());return 0;
        }
        require(tokenword(token.h,TokenElevation)==0&&tokenword(token.h,TokenIsAppContainer)==0&&
            integrity(token.h)==SECURITY_MANDATORY_MEDIUM_RID&&!admin_enabled(token.h),"actual standard worker");
        auto info=tokeninfo(token.h,TokenUser);auto user=reinterpret_cast<TOKEN_USER*>(info.data())->User.Sid;
        assert_no_exemption(sid.p);
        if(mode==L"create-profile"){
            PSID actual=nullptr;HRESULT r=CreateAppContainerProfile(name.c_str(),L"TSUGI authored Redo fixture",L"Disposable test only",nullptr,0,&actual);
            struct Free{PSID p;~Free(){if(p)FreeSid(p);}} free{actual};
            require(SUCCEEDED(r)&&actual&&EqualSid(actual,sid.p),"fresh exact disposable profile");
            assert_no_exemption(sid.p);return 0;
        }
        if(mode==L"remove-profile"){
            require(SUCCEEDED(DeleteAppContainerProfile(name.c_str())),"exact profile removed");
            assert_no_exemption(sid.p);return 0;
        }
        return run(root,mode,user,sid.p);
    }catch(...){std::fputs("contained authored QA failed\n",stderr);return 125;}
}
