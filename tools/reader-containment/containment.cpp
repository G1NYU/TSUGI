// Disposable hosted Windows containment experiment. No production integration,
// user data, third-party extension, firewall or loopback policy changes.
#define WIN32_LEAN_AND_MEAN
#define _WIN32_WINNT 0x0A00
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <userenv.h>
#include <sddl.h>
#include <cstdio>
#include <string>
#include <vector>
#include <filesystem>
#include <stdexcept>
#include <memory>
#include <cwchar>
#include <cstring>
#include <aclapi.h>
#pragma comment(lib,"userenv.lib")
#pragma comment(lib,"advapi32.lib")
#pragma comment(lib,"ws2_32.lib")
namespace fs=std::filesystem;
static void check(bool ok,const char* what) { if(!ok){ std::fprintf(stderr,"%s: Win32=%lu\n",what,GetLastError()); throw std::runtime_error(what); } }
struct Handle { HANDLE h=nullptr; Handle()=default; explicit Handle(HANDLE value):h(value){} ~Handle(){if(h&&h!=INVALID_HANDLE_VALUE)CloseHandle(h);} Handle(const Handle&)=delete; Handle& operator=(const Handle&)=delete; };
struct SD { PSECURITY_DESCRIPTOR p=nullptr; SECURITY_ATTRIBUTES attrs{sizeof(SECURITY_ATTRIBUTES),nullptr,FALSE};
  explicit SD(const std::wstring& acl){check(ConvertStringSecurityDescriptorToSecurityDescriptorW(acl.c_str(),SDDL_REVISION_1,&p,nullptr),"SDDL");attrs.lpSecurityDescriptor=p;}
  ~SD(){LocalFree(p);}
};
static std::wstring sidstr(PSID sid){ LPWSTR p=nullptr;check(ConvertSidToStringSidW(sid,&p),"SID"); std::wstring s=p;LocalFree(p);return s;}
static std::vector<BYTE> tokeninfo(HANDLE t,TOKEN_INFORMATION_CLASS c){
  DWORD n=0;GetTokenInformation(t,c,nullptr,0,&n);check(n>0,"token information length");
  std::vector<BYTE> b(n);check(GetTokenInformation(t,c,b.data(),n,&n)!=0,"token information");return b;
}
static DWORD tokenword(HANDLE t,TOKEN_INFORMATION_CLASS c){DWORD value=0,n=0;check(GetTokenInformation(t,c,&value,sizeof(value),&n)!=0,"token word");return value;}
static DWORD integrity(HANDLE t){auto b=tokeninfo(t,TokenIntegrityLevel);PSID sid=reinterpret_cast<TOKEN_MANDATORY_LABEL*>(b.data())->Label.Sid;
  return *GetSidSubAuthority(sid,*GetSidSubAuthorityCount(sid)-1);}
static std::wstring base_acl(const std::wstring& user){return L"D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;"+user+L")";}
static void write_file(const fs::path& path,SD* acl,const char* bytes){
  Handle h(CreateFileW(path.c_str(),GENERIC_WRITE,0,acl?&acl->attrs:nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr));
  check(h.h!=INVALID_HANDLE_VALUE,"create fixture file");
  DWORD n=0;check(WriteFile(h.h,bytes,(DWORD)strlen(bytes),&n,nullptr)!=0 && n==strlen(bytes),"write fixture file");
}
static DWORD read_file(const fs::path& p){Handle h(CreateFileW(p.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr));return h.h==INVALID_HANDLE_VALUE?GetLastError():0;}
static DWORD try_write_existing(const fs::path& p){Handle h(CreateFileW(p.c_str(),GENERIC_WRITE,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr));return h.h==INVALID_HANDLE_VALUE?GetLastError():0;}
static DWORD try_create(const fs::path& p){Handle h(CreateFileW(p.c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr));if(h.h==INVALID_HANDLE_VALUE)return GetLastError();DWORD n=0;return WriteFile(h.h,"ok",2,&n,nullptr)&&n==2?0:GetLastError();}
struct Winsock { Winsock(){WSADATA data;check(WSAStartup(MAKEWORD(2,2),&data)==0,"WSAStartup");} ~Winsock(){WSACleanup();} };
struct Socket { SOCKET s=INVALID_SOCKET;explicit Socket(SOCKET x):s(x){} ~Socket(){if(s!=INVALID_SOCKET)closesocket(s);} };
static sockaddr_in address(unsigned short port){sockaddr_in a{};a.sin_family=AF_INET;a.sin_port=htons(port);a.sin_addr.s_addr=htonl(INADDR_LOOPBACK);return a;}
static int try_connect(unsigned short port){
  Socket sock(socket(AF_INET,SOCK_STREAM,IPPROTO_TCP));if(sock.s==INVALID_SOCKET)return WSAGetLastError();
  u_long nonblock=1;if(ioctlsocket(sock.s,FIONBIO,&nonblock)!=0)return WSAGetLastError();
  auto a=address(port);if(connect(sock.s,(sockaddr*)&a,sizeof(a))==0)return 0;
  auto err=WSAGetLastError();if(err!=WSAEWOULDBLOCK)return err;
  fd_set w,e;FD_ZERO(&w);FD_ZERO(&e);FD_SET(sock.s,&w);FD_SET(sock.s,&e);timeval time{1,0};
  int ready=select(0,nullptr,&w,&e,&time);if(ready==0)return WSAETIMEDOUT;if(ready<0)return WSAGetLastError();
  int result=0,n=sizeof(result);if(getsockopt(sock.s,SOL_SOCKET,SO_ERROR,(char*)&result,&n)!=0)return WSAGetLastError();return result;
}
static std::wstring quote(const std::wstring& s){check(s.find(L'"')==std::wstring::npos,"quoted path");return L"\""+s+L"\"";}
static int child(int argc,wchar_t**argv){
  check(argc==9,"child args");
  const fs::path root=argv[2];const DWORD pid=std::stoul(argv[3]);const auto port=(unsigned short)std::stoul(argv[4]);
  const std::wstring registry=argv[5], expectedSid=argv[6];
  const bool lpac=std::wstring(argv[7])==L"lpac"; const uintptr_t decoy=std::stoull(argv[8]);
  Handle token;check(OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&token.h)!=0,"child token");
  auto caps=tokeninfo(token.h,TokenCapabilities);auto package=tokeninfo(token.h,TokenAppContainerSid);
  const DWORD app=tokenword(token.h,TokenIsAppContainer), elevated=tokenword(token.h,TokenElevation), il=integrity(token.h);
  auto actualSid=sidstr(reinterpret_cast<TOKEN_APPCONTAINER_INFORMATION*>(package.data())->TokenAppContainer);
  const DWORD count=reinterpret_cast<TOKEN_GROUPS*>(caps.data())->GroupCount;
  SID_IDENTIFIER_AUTHORITY nt=SECURITY_NT_AUTHORITY;PSID admins=nullptr;
  check(AllocateAndInitializeSid(&nt,2,SECURITY_BUILTIN_DOMAIN_RID,DOMAIN_ALIAS_RID_ADMINS,0,0,0,0,0,0,&admins)!=0,"admins SID");
  auto groups=tokeninfo(token.h,TokenGroups);bool adminEnabled=false;auto* g=reinterpret_cast<TOKEN_GROUPS*>(groups.data());
  for(DWORD i=0;i<g->GroupCount;i++)if(EqualSid(admins,g->Groups[i].Sid)&&(g->Groups[i].Attributes&SE_GROUP_ENABLED))adminEnabled=true;
  FreeSid(admins);
  char ping[4]{};DWORD received=0;check(ReadFile(GetStdHandle(STD_INPUT_HANDLE),ping,4,&received,nullptr)!=0,"stdin");
  const bool pipe=received==4&&std::string(ping,4)=="PING";
  DWORD decoyFlags=0;const DWORD decoyStatus=GetHandleInformation((HANDLE)decoy,&decoyFlags)?0:GetLastError();
  const DWORD allowed=read_file(root/L"allowed.txt"), privateRead=read_file(root/L"private.txt"), allApps=read_file(root/L"all-apps.txt");
  const DWORD writeStage=try_write_existing(root/L"allowed.txt");
  const DWORD newStage=try_create(root/(lpac?L"off-lpac.txt":L"off-app.txt"));
  const DWORD writeProfile=try_create(root/L"data"/(lpac?L"lpac.txt":L"app.txt"));
  HKEY k=nullptr;const LSTATUS regRead=RegOpenKeyExW(HKEY_CURRENT_USER,registry.c_str(),0,KEY_QUERY_VALUE,&k);
  if(k)RegCloseKey(k);k=nullptr;const LSTATUS regWrite=RegOpenKeyExW(HKEY_CURRENT_USER,registry.c_str(),0,KEY_SET_VALUE,&k);if(k)RegCloseKey(k);
  Handle readProcess(OpenProcess(PROCESS_VM_READ,FALSE,pid));DWORD process=readProcess.h?0:GetLastError();
  Handle writeProcess(OpenProcess(PROCESS_VM_WRITE|PROCESS_VM_OPERATION,FALSE,pid));DWORD processWrite=writeProcess.h?0:GetLastError();
  Handle dupProcess(OpenProcess(PROCESS_DUP_HANDLE,FALSE,pid));DWORD processDup=dupProcess.h?0:GetLastError();
  Winsock w;int network=try_connect(port);
  const auto exe=root/L"containment.exe";STARTUPINFOW si{};si.cb=sizeof(si);PROCESS_INFORMATION pi{};
  std::wstring command=quote(exe.wstring())+L" --grandchild";
  BOOL spawned=CreateProcessW(exe.c_str(),command.data(),nullptr,nullptr,FALSE,CREATE_NO_WINDOW,nullptr,root.c_str(),&si,&pi);
  DWORD spawn=spawned?0:GetLastError();if(spawned){CloseHandle(pi.hThread);WaitForSingleObject(pi.hProcess,2000);CloseHandle(pi.hProcess);}
  std::printf("mode=%s appcontainer=%lu capabilities=%lu elevated=%lu integrity=0x%lx admin=%d sidMatch=%d stdin=%d decoy=%lu allowed=%lu private=%lu allApps=%lu stageWrite=%lu stageCreate=%lu dataWrite=%lu registryRead=%ld registryWrite=%ld parentRead=%lu parentWrite=%lu parentDup=%lu loopback=%d spawn=%lu\n",
    lpac?"lpac":"appcontainer",app,count,elevated,il,(int)adminEnabled,(int)(actualSid==expectedSid),(int)pipe,decoyStatus,allowed,privateRead,allApps,writeStage,newStage,writeProfile,regRead,regWrite,process,processWrite,processDup,network,spawn);
  std::fflush(stdout);
  bool ok=app==1&&count==0&&elevated==0&&il==SECURITY_MANDATORY_LOW_RID&&!adminEnabled&&actualSid==expectedSid&&pipe&&decoyStatus!=0
    &&allowed==0&&privateRead==ERROR_ACCESS_DENIED&&allApps==(lpac?ERROR_ACCESS_DENIED:0)&&writeStage==ERROR_ACCESS_DENIED&&newStage==ERROR_ACCESS_DENIED
    &&writeProfile==0&&regRead!=ERROR_SUCCESS&&regWrite!=ERROR_SUCCESS&&process==ERROR_ACCESS_DENIED&&processWrite==ERROR_ACCESS_DENIED&&processDup==ERROR_ACCESS_DENIED&&network==WSAEACCES&&spawn!=0;
  return ok?0:10;
}
struct Profile { std::wstring name;PSID sid=nullptr;explicit Profile(std::wstring n):name(std::move(n)){
  HRESULT hr=CreateAppContainerProfile(name.c_str(),L"TSUGI disposable QA",L"Synthetic test only",nullptr,0,&sid);
  if(FAILED(hr)){std::fprintf(stderr,"CreateAppContainerProfile HRESULT=0x%lx\n",hr);throw std::runtime_error("profile creation");}
}~Profile(){if(sid)FreeSid(sid);auto hr=DeleteAppContainerProfile(name.c_str());if(FAILED(hr))std::fprintf(stderr,"profile cleanup HRESULT=0x%lx\n",hr);}};
struct TempRoot { fs::path path;explicit TempRoot(fs::path p):path(std::move(p)){} ~TempRoot(){std::error_code e;fs::remove_all(path,e);if(e)std::fprintf(stderr,"fixture cleanup=%d\n",e.value());}};
struct Registry { std::wstring path;bool owns=false;~Registry(){if(owns)RegDeleteTreeW(HKEY_CURRENT_USER,path.c_str());}};
struct Attributes { std::vector<BYTE> bytes;LPPROC_THREAD_ATTRIBUTE_LIST list=nullptr;explicit Attributes(DWORD count){
  SIZE_T n=0;InitializeProcThreadAttributeList(nullptr,count,0,&n);check(n>0,"attribute size");bytes.resize(n);list=(LPPROC_THREAD_ATTRIBUTE_LIST)bytes.data();
  check(InitializeProcThreadAttributeList(list,count,0,&n)!=0,"attributes");
}~Attributes(){if(list)DeleteProcThreadAttributeList(list);}
  void add(DWORD_PTR k,void* v,SIZE_T n){check(UpdateProcThreadAttribute(list,0,k,v,n,nullptr,nullptr)!=0,"thread attribute");}
};
static void run(const fs::path& root,Profile& profile,const std::wstring& registry,unsigned short port,bool lpac){
  SECURITY_ATTRIBUTES inherit{sizeof(SECURITY_ATTRIBUTES),nullptr,TRUE};
  Handle inRead,inWrite,outRead,outWrite,decoy;
  check(CreatePipe(&inRead.h,&inWrite.h,&inherit,4096)!=0,"stdin pipe");
  check(CreatePipe(&outRead.h,&outWrite.h,&inherit,4096)!=0,"stdout pipe");
  check(SetHandleInformation(inWrite.h,HANDLE_FLAG_INHERIT,0)!=0&&SetHandleInformation(outRead.h,HANDLE_FLAG_INHERIT,0)!=0,"private ends");
  decoy.h=CreateEventW(&inherit,TRUE,FALSE,nullptr);check(decoy.h!=nullptr,"decoy");
  HANDLE inheritOnly[]={inRead.h,outWrite.h};SECURITY_CAPABILITIES caps{};caps.AppContainerSid=profile.sid;
  DWORD optout=PROCESS_CREATION_ALL_APPLICATION_PACKAGES_OPT_OUT;
  Attributes a(lpac?3:2);a.add(PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,&caps,sizeof(caps));
  a.add(PROC_THREAD_ATTRIBUTE_HANDLE_LIST,inheritOnly,sizeof(inheritOnly));
  if(lpac)a.add(PROC_THREAD_ATTRIBUTE_ALL_APPLICATION_PACKAGES_POLICY,&optout,sizeof(optout));
  STARTUPINFOEXW si{};si.StartupInfo.cb=sizeof(si);si.StartupInfo.dwFlags=STARTF_USESTDHANDLES;
  si.StartupInfo.hStdInput=inRead.h;si.StartupInfo.hStdOutput=outWrite.h;si.StartupInfo.hStdError=outWrite.h;si.lpAttributeList=a.list;
  Handle job(CreateJobObjectW(nullptr,nullptr));check(job.h!=nullptr,"job");JOBOBJECT_EXTENDED_LIMIT_INFORMATION lim{};
  lim.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE|JOB_OBJECT_LIMIT_ACTIVE_PROCESS;lim.BasicLimitInformation.ActiveProcessLimit=1;
  check(SetInformationJobObject(job.h,JobObjectExtendedLimitInformation,&lim,sizeof(lim))!=0,"job limits");
  auto exe=root/L"containment.exe";
  auto line=quote(exe.wstring())+L" --child "+quote(root.wstring())+L" "+std::to_wstring(GetCurrentProcessId())+L" "+std::to_wstring(port)+L" "+quote(registry)+L" "+quote(sidstr(profile.sid))+L" "+(lpac?L"lpac":L"app")+L" "+std::to_wstring((uintptr_t)decoy.h);
  // Explicit disposable environment. Do not send the runner's inherited secrets
  // or user-home paths to the sandbox. Windows may reroute its own AC paths.
  wchar_t windows[32768]{};DWORD wn=GetWindowsDirectoryW(windows,32768);check(wn>0&&wn<32768,"Windows directory");
  const auto data=(root/L"data").wstring();const std::wstring win(windows);
  std::vector<std::wstring> values={L"APPDATA="+data,L"LOCALAPPDATA="+data,L"PATH="+win+L"\\System32",L"SystemRoot="+win,L"TEMP="+data,L"TMP="+data,L"USERPROFILE="+data,L"windir="+win};
  std::vector<wchar_t> env;for(const auto& item:values){env.insert(env.end(),item.begin(),item.end());env.push_back(0);}env.push_back(0);
  PROCESS_INFORMATION pi{};
  check(CreateProcessW(exe.c_str(),line.data(),nullptr,nullptr,TRUE,EXTENDED_STARTUPINFO_PRESENT|CREATE_SUSPENDED|CREATE_NO_WINDOW|CREATE_UNICODE_ENVIRONMENT,env.data(),root.c_str(),&si.StartupInfo,&pi)!=0,"AppContainer CreateProcess");
  Handle process(pi.hProcess),thread(pi.hThread);
  if(!AssignProcessToJobObject(job.h,process.h)){TerminateProcess(process.h,11);check(false,"assign job");}
  // Inspect the created token before any child code runs.
  Handle restricted;check(OpenProcessToken(process.h,TOKEN_QUERY,&restricted.h)!=0,"created process token");
  auto tPackage=tokeninfo(restricted.h,TokenAppContainerSid);auto tCaps=tokeninfo(restricted.h,TokenCapabilities);
  auto tSid=sidstr(reinterpret_cast<TOKEN_APPCONTAINER_INFORMATION*>(tPackage.data())->TokenAppContainer);
  DWORD tCount=reinterpret_cast<TOKEN_GROUPS*>(tCaps.data())->GroupCount;
  auto tApp=tokenword(restricted.h,TokenIsAppContainer),tElevation=tokenword(restricted.h,TokenElevation),tIL=integrity(restricted.h);
  std::printf("pre-resume mode=%s appcontainer=%lu caps=%lu elevated=%lu integrity=0x%lx sidMatch=%d\n",lpac?"lpac":"appcontainer",tApp,tCount,tElevation,tIL,(int)(tSid==sidstr(profile.sid)));std::fflush(stdout);
  check(tApp==1&&tCount==0&&tElevation==0&&tIL==SECURITY_MANDATORY_LOW_RID&&tSid==sidstr(profile.sid),"pre-resume token proof");
  check(ResumeThread(thread.h)!=DWORD(-1),"ResumeThread");
  CloseHandle(inRead.h);inRead.h=nullptr;CloseHandle(outWrite.h);outWrite.h=nullptr;
  DWORD sent=0;check(WriteFile(inWrite.h,"PING",4,&sent,nullptr)!=0&&sent==4,"parent stdin");
  CloseHandle(inWrite.h);inWrite.h=nullptr;
  const DWORD waited=WaitForSingleObject(process.h,15000);check(waited==WAIT_OBJECT_0,"child timeout");
  DWORD code=0;check(GetExitCodeProcess(process.h,&code)!=0,"exit status");
  std::printf("child exit=0x%08lx\n",code);std::fflush(stdout);
  char output[4097]{};DWORD n=0;auto read=ReadFile(outRead.h,output,4096,&n,nullptr);
  if(n>0&&n<4096)std::printf("%.*s",(int)n,output);std::fflush(stdout);
  check(read!=0&&n>0&&n<4096,"bounded stdout");
  check(code==0,"child proof");
}
// Hosted runner starts elevated. Reduce only our own QA broker token via
// documented LUA_TOKEN; do not change accounts, UAC/policy, or global trust.
static bool admin_enabled(HANDLE token) {
  SID_IDENTIFIER_AUTHORITY nt=SECURITY_NT_AUTHORITY;PSID admins=nullptr;
  check(AllocateAndInitializeSid(&nt,2,SECURITY_BUILTIN_DOMAIN_RID,DOMAIN_ALIAS_RID_ADMINS,0,0,0,0,0,0,&admins)!=0,"admins SID");
  auto groups=tokeninfo(token,TokenGroups);auto* g=reinterpret_cast<TOKEN_GROUPS*>(groups.data());bool enabled=false;
  for(DWORD i=0;i<g->GroupCount;i++)if(EqualSid(admins,g->Groups[i].Sid)&&(g->Groups[i].Attributes&SE_GROUP_ENABLED))enabled=true;
  FreeSid(admins);return enabled;
}
static int start_medium_broker(){
  Handle source,restricted;check(OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY|TOKEN_DUPLICATE,&source.h)!=0,"source token");
  check(CreateRestrictedToken(source.h,DISABLE_MAX_PRIVILEGE|LUA_TOKEN,0,nullptr,0,nullptr,0,nullptr,&restricted.h)!=0,"LUA restricted token");
  const auto initialIL=integrity(restricted.h);
  std::printf("LUA token initial elevated=%lu integrity=0x%lx admin=%d\n",tokenword(restricted.h,TokenElevation),initialIL,(int)admin_enabled(restricted.h));std::fflush(stdout);
  if(initialIL>SECURITY_MANDATORY_MEDIUM_RID){
    Handle adjustable;check(DuplicateTokenEx(restricted.h,TOKEN_ALL_ACCESS,nullptr,SecurityImpersonation,TokenPrimary,&adjustable.h)!=0,"duplicate reduced token");
    PSID medium=nullptr;check(ConvertStringSidToSidW(L"S-1-16-8192",&medium)!=0,"medium SID");
    TOKEN_MANDATORY_LABEL label{};label.Label.Sid=medium;label.Label.Attributes=SE_GROUP_INTEGRITY;
    BOOL set=SetTokenInformation(adjustable.h,TokenIntegrityLevel,&label,sizeof(label)+GetLengthSid(medium));LocalFree(medium);
    check(set!=0,"set medium IL");
    CloseHandle(restricted.h);restricted.h=adjustable.h;adjustable.h=nullptr;
  }
  auto elev=tokenword(restricted.h,TokenElevation),il=integrity(restricted.h);bool admin=admin_enabled(restricted.h);
  std::printf("restricted broker token elevated=%lu integrity=0x%lx admin=%d\n",elev,il,(int)admin);std::fflush(stdout);
  check(elev==0&&il==SECURITY_MANDATORY_MEDIUM_RID&&!admin,"non-elevated broker token");
  SECURITY_ATTRIBUTES inherit{sizeof(SECURITY_ATTRIBUTES),nullptr,TRUE};
  Handle inRead,inWrite,outRead,outWrite;check(CreatePipe(&inRead.h,&inWrite.h,&inherit,4096)!=0&&CreatePipe(&outRead.h,&outWrite.h,&inherit,16384)!=0,"broker pipes");
  check(SetHandleInformation(inWrite.h,HANDLE_FLAG_INHERIT,0)!=0&&SetHandleInformation(outRead.h,HANDLE_FLAG_INHERIT,0)!=0,"broker private ends");
  HANDLE inheritOnly[]={inRead.h,outWrite.h};Attributes a(1);a.add(PROC_THREAD_ATTRIBUTE_HANDLE_LIST,inheritOnly,sizeof(inheritOnly));
  STARTUPINFOEXW si{};si.StartupInfo.cb=sizeof(si);si.StartupInfo.dwFlags=STARTF_USESTDHANDLES;
  si.StartupInfo.hStdInput=inRead.h;si.StartupInfo.hStdOutput=outWrite.h;si.StartupInfo.hStdError=outWrite.h;si.lpAttributeList=a.list;
  wchar_t current[32768]{};check(GetModuleFileNameW(nullptr,current,32768)>0,"own broker executable");
  auto line=quote(current)+L" --broker";
  PROCESS_INFORMATION pi{};
  check(CreateProcessAsUserW(restricted.h,current,line.data(),nullptr,nullptr,TRUE,EXTENDED_STARTUPINFO_PRESENT|CREATE_SUSPENDED|CREATE_NO_WINDOW,nullptr,nullptr,&si.StartupInfo,&pi)!=0,"non-elevated broker process");
  Handle process(pi.hProcess),thread(pi.hThread);
  Handle actual;check(OpenProcessToken(process.h,TOKEN_QUERY,&actual.h)!=0,"actual broker token");
  if(tokenword(actual.h,TokenElevation)!=0||integrity(actual.h)!=SECURITY_MANDATORY_MEDIUM_RID||admin_enabled(actual.h)){
    TerminateProcess(process.h,12);check(false,"actual non-elevated broker token");
  }
  check(ResumeThread(thread.h)!=DWORD(-1),"resume broker");
  CloseHandle(inRead.h);inRead.h=nullptr;CloseHandle(inWrite.h);inWrite.h=nullptr;CloseHandle(outWrite.h);outWrite.h=nullptr;
  DWORD wait=WaitForSingleObject(process.h,45000);if(wait!=WAIT_OBJECT_0){TerminateProcess(process.h,13);check(false,"broker timed out");}
  DWORD code=0;check(GetExitCodeProcess(process.h,&code)!=0,"broker exit code");
  char output[16385]{};DWORD total=0;
  while(total<16384){DWORD n=0;if(!ReadFile(outRead.h,output+total,16384-total,&n,nullptr)||n==0)break;total+=n;}
  std::printf("%.*s",(int)total,output);std::printf("broker exit=0x%08lx\n",code);std::fflush(stdout);
  check(code==0&&total>0&&total<16384,"broker proof");return 0;
}
int wmain(int argc,wchar_t**argv){
  try{
    if(argc>1&&std::wstring(argv[1])==L"--grandchild")return 0;
    if(argc>1&&std::wstring(argv[1])==L"--child")return child(argc,argv);
    Handle token;check(OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&token.h)!=0,"parent token");
    auto u=tokeninfo(token.h,TokenUser);auto user=sidstr(reinterpret_cast<TOKEN_USER*>(u.data())->User.Sid);
    const auto elev=tokenword(token.h,TokenElevation),il=integrity(token.h);
    std::printf("parent elevated=%lu integrity=0x%lx admin=%d\n",elev,il,(int)admin_enabled(token.h));std::fflush(stdout);
    if(elev!=0&&argc==1)return start_medium_broker();
    check(elev==0&&il==SECURITY_MANDATORY_MEDIUM_RID&&!admin_enabled(token.h),"broker must be non-elevated");
    std::wstring nonce=L"TsugiContainment-"+std::to_wstring(GetCurrentProcessId())+L"-"+std::to_wstring(GetTickCount64());
    Profile profile(nonce);auto sid=sidstr(profile.sid);
    auto base=base_acl(user); wchar_t temp[32768]{};DWORD n=GetTempPathW(32768,temp);check(n>0&&n<32768,"temp path");
    auto disposable=fs::path(temp)/nonce;
    SD rootAcl(base+L"(A;OICI;GRGX;;;"+sid+L")");check(CreateDirectoryW(disposable.c_str(),&rootAcl.attrs)!=0,"create root");
    TempRoot root(disposable);
    SD dataAcl(base+L"(A;OICI;FA;;;"+sid+L")S:(ML;OICI;NW;;;LW)");check(CreateDirectoryW((root.path/L"data").c_str(),&dataAcl.attrs)!=0,"create data");
    wchar_t current[32768]{};check(GetModuleFileNameW(nullptr,current,32768)>0,"own executable");
    check(CopyFileW(current,(root.path/L"containment.exe").c_str(),TRUE)!=0,"stage own executable");
    BOOL present=FALSE,defaulted=FALSE;PACL dacl=nullptr;check(GetSecurityDescriptorDacl(rootAcl.p,&present,&dacl,&defaulted)!=0&&present&&dacl,"staged exe ACL");
    check(SetNamedSecurityInfoW((root.path/L"containment.exe").wstring().data(),SE_FILE_OBJECT,DACL_SECURITY_INFORMATION|PROTECTED_DACL_SECURITY_INFORMATION,nullptr,nullptr,dacl,nullptr)==ERROR_SUCCESS,"set staged exe read-only ACL");
    write_file(root.path/L"allowed.txt",nullptr,"public fixture");
    SD secret(base);write_file(root.path/L"private.txt",&secret,"inert private fixture");
    SD general(base+L"(A;;GR;;;AC)");write_file(root.path/L"all-apps.txt",&general,"regular AppContainer fixture");
    Registry registry{L"Software\\"+nonce};HKEY key=nullptr;DWORD disp=0;
    check(RegCreateKeyExW(HKEY_CURRENT_USER,registry.path.c_str(),0,nullptr,0,KEY_SET_VALUE,&secret.attrs,&key,&disp)==ERROR_SUCCESS,"registry fixture");
    check(disp==REG_CREATED_NEW_KEY,"registry fresh");registry.owns=true;check(RegSetValueExW(key,L"fixture",0,REG_DWORD,(BYTE*)&disp,sizeof(disp))==ERROR_SUCCESS,"registry value");RegCloseKey(key);
    Winsock w;Socket listener(socket(AF_INET,SOCK_STREAM,IPPROTO_TCP));check(listener.s!=INVALID_SOCKET,"listen socket");auto a=address(0);
    check(bind(listener.s,(sockaddr*)&a,sizeof(a))==0&&listen(listener.s,4)==0,"loopback positive control");
    int len=sizeof(a);check(getsockname(listener.s,(sockaddr*)&a,&len)==0,"port");
    check(try_connect(ntohs(a.sin_port))==0,"host can connect");Socket accepted(accept(listener.s,nullptr,nullptr));check(accepted.s!=INVALID_SOCKET,"host accept");
    check(read_file(root.path/L"private.txt")==0&&read_file(root.path/L"all-apps.txt")==0,"host private read controls");
    run(root.path,profile,registry.path,ntohs(a.sin_port),false);
    run(root.path,profile,registry.path,ntohs(a.sin_port),true);
    check(try_connect(ntohs(a.sin_port))==0,"host can still connect after child probes");Socket after(accept(listener.s,nullptr,nullptr));check(after.s!=INVALID_SOCKET,"host accept after");
    check(read_file(root.path/L"data"/L"lpac.txt")==0&&read_file(root.path/L"data"/L"app.txt")==0,"profile writes retained");
    std::puts("PASS: regular AppContainer and LPAC containment, no external traffic or privilege changes.");
    return 0;
  }catch(const std::exception&){return 1;}
}
