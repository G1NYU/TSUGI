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
#include <wincrypt.h>
#include <psapi.h>
#include <set>
#include <algorithm>
#pragma comment(lib,"userenv.lib")
#pragma comment(lib,"advapi32.lib")
#pragma comment(lib,"ws2_32.lib")
#pragma comment(lib,"psapi.lib")
namespace fs=std::filesystem;
static void check(bool ok,const char* what) { if(!ok){ std::fprintf(stderr,"%s: Win32=%lu\n",what,GetLastError()); throw std::runtime_error(what); } }
struct Handle { HANDLE h=nullptr; Handle()=default; explicit Handle(HANDLE value):h(value){} ~Handle(){if(h&&h!=INVALID_HANDLE_VALUE)CloseHandle(h);} Handle(const Handle&)=delete; Handle& operator=(const Handle&)=delete; };
struct SD { PSECURITY_DESCRIPTOR p=nullptr; SECURITY_ATTRIBUTES attrs{sizeof(SECURITY_ATTRIBUTES),nullptr,FALSE};
  explicit SD(const std::wstring& acl){check(ConvertStringSecurityDescriptorToSecurityDescriptorW(acl.c_str(),SDDL_REVISION_1,&p,nullptr),"SDDL");attrs.lpSecurityDescriptor=p;}
  ~SD(){LocalFree(p);}
};
// Every pin is a live ordinary path handle. Known files deny write/delete;
// directory LIST_DIRECTORY participates in Windows share-mode arbitration.
static std::unique_ptr<Handle> pin_path(const fs::path& path,bool directory){
  DWORD access=directory?(FILE_LIST_DIRECTORY|FILE_READ_ATTRIBUTES):GENERIC_READ;
  DWORD sharing=directory?(FILE_SHARE_READ|FILE_SHARE_WRITE):FILE_SHARE_READ;
  DWORD flags=FILE_FLAG_OPEN_REPARSE_POINT|(directory?FILE_FLAG_BACKUP_SEMANTICS:0);
  auto h=std::make_unique<Handle>(CreateFileW(path.c_str(),access,sharing,nullptr,OPEN_EXISTING,flags,nullptr));
  check(h->h!=INVALID_HANDLE_VALUE,"pin exact stage object");
  BY_HANDLE_FILE_INFORMATION info{};check(GetFileInformationByHandle(h->h,&info)!=0,"pinned object info");
  check(!(info.dwFileAttributes&FILE_ATTRIBUTE_REPARSE_POINT)&&((info.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY)!=0)==directory&&
    (directory||info.nNumberOfLinks==1),"ordinary single-link file / ordinary directory");
  wchar_t name[32768]{};DWORD len=GetFinalPathNameByHandleW(h->h,name,32768,FILE_NAME_NORMALIZED|VOLUME_NAME_DOS);
  check(len>0&&len<32768,"pinned path identity");
  auto actual=std::wstring(name,len);if(actual.rfind(L"\\\\?\\",0)==0)actual.erase(0,4);
  check(_wcsicmp(fs::path(actual).lexically_normal().c_str(),fs::absolute(path).lexically_normal().c_str())==0,"pinned path changed");
  return h;
}
static void seek_start(HANDLE h){LARGE_INTEGER z{};check(SetFilePointerEx(h,z,nullptr,FILE_BEGIN)!=0,"seek pinned file");}
static std::vector<unsigned char> exact_bytes(HANDLE h,size_t size){
  LARGE_INTEGER n{};check(GetFileSizeEx(h,&n)!=0&&n.QuadPart==(LONGLONG)size,"pinned byte size");
  seek_start(h);std::vector<unsigned char>b(size);DWORD got=0,total=0;
  while(total<size){check(ReadFile(h,b.data()+total,(DWORD)(size-total),&got,nullptr)!=0&&got>0,"read pinned bytes");total+=got;}
  seek_start(h);return b;
}
static std::string sha256(HANDLE h){
  HCRYPTPROV prov=0;HCRYPTHASH hash=0;check(CryptAcquireContextW(&prov,nullptr,nullptr,PROV_RSA_AES,CRYPT_VERIFYCONTEXT)!=0,"SHA provider");
  try{
    check(CryptCreateHash(prov,CALG_SHA_256,0,0,&hash)!=0,"SHA create");
    seek_start(h);unsigned char buf[65536];DWORD got=0;unsigned long long total=0;
    for(;;){check(ReadFile(h,buf,sizeof(buf),&got,nullptr)!=0,"hash pinned file");if(!got)break;
      total+=got;check(total<=256ull*1024*1024&&CryptHashData(hash,buf,got,0)!=0,"hash chunk");}
    unsigned char digest[32]{};DWORD len=sizeof(digest);
    check(CryptGetHashParam(hash,HP_HASHVAL,digest,&len,0)!=0&&len==sizeof(digest),"SHA result");
    static const char hex[]="0123456789abcdef";std::string result;for(auto v:digest){result.push_back(hex[v>>4]);result.push_back(hex[v&15]);}
    CryptDestroyHash(hash);hash=0;CryptReleaseContext(prov,0);prov=0;seek_start(h);return result;
  }catch(...){if(hash)CryptDestroyHash(hash);if(prov)CryptReleaseContext(prov,0);throw;}
}
static constexpr const char* DLL_SHA="9087601589884feb784c3cb78ba69cbda3c74907b6a6f20aaaf8082e34fa1401";
static constexpr const wchar_t* DLL_NAME=L"zstd-kmp.dll";
struct StagePins {
  std::vector<std::unique_ptr<Handle>> handles;
  StagePins(const fs::path& source,const fs::path& stage,bool tampered){
    std::vector<fs::path> chain;
    for(auto p=fs::absolute(stage);;p=p.parent_path()){chain.push_back(p);if(p.parent_path()==p)break;}
    for(auto it=chain.rbegin();it!=chain.rend();++it)handles.push_back(pin_path(*it,true));
    size_t files=0,dirs=0;
    for(const auto part:{L"jre",L"classes",L"libs",L"native"}){
      auto from=source/part,to=stage/part;
      handles.push_back(pin_path(to,true));std::set<std::wstring> expected,actual;
      for(const auto& entry:fs::recursive_directory_iterator(from)){
        auto rel=entry.path().lexically_relative(from);check(!rel.empty()&&rel.native().find(L"..")==std::wstring::npos,"stage relative pin");
        expected.insert(rel.native());auto dst=to/rel;
        if(entry.is_directory()){handles.push_back(pin_path(dst,true));++dirs;}
        else {
          check(entry.is_regular_file()&&++files<=2048,"stage file count");
          auto src=pin_path(entry.path(),false),target=pin_path(dst,false);
          auto sourceDigest=sha256(src->h),targetDigest=sha256(target->h);
          if(std::wstring(part)==L"native"&&rel==DLL_NAME){
            check(sourceDigest==DLL_SHA,"fixed DLL source SHA");
            if(tampered){
              auto original=exact_bytes(src->h,609792),mutant=exact_bytes(target->h,609792);
              original.back()^=1;check(original==mutant&&targetDigest!=DLL_SHA,"exact single-byte negative fixture");
            }else check(targetDigest==DLL_SHA,"fixed DLL stage SHA");
          }else {
            check(sourceDigest==targetDigest,"actual held stage bytes match protected source");
            if(std::wstring(part)==L"libs"&&rel==L"zstd-kmp-jvm-0.4.0.jar")check(targetDigest=="70c169b6fb10c4106cfbdb0ce117838fc4bf29974316860a66185a1392056821","exact codec JAR");
            if(std::wstring(part)==L"libs"&&rel==L"kotlin-stdlib-2.2.20.jar")check(targetDigest=="8836ccffd3585fadda9901244b20d42901d2f3cd581058d8434e2ffabcf3a3e7","exact Kotlin JAR");
          }
          handles.push_back(std::move(target));
        }
      }
      for(const auto& entry:fs::recursive_directory_iterator(to))actual.insert(entry.path().lexically_relative(to).native());
      check(expected==actual,"exact pinned stage inventory");
    }
    Handle write(CreateFileW((stage/L"native"/DLL_NAME).c_str(),GENERIC_WRITE,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr));
    auto writeError=GetLastError();check(write.h==INVALID_HANDLE_VALUE&&writeError==ERROR_SHARING_VIOLATION,"native writer rejected by live pin");
    Handle remove(CreateFileW((stage/L"native").c_str(),DELETE,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_FLAG_BACKUP_SEMANTICS,nullptr));
    auto removeError=GetLastError();check(remove.h==INVALID_HANDLE_VALUE&&removeError==ERROR_SHARING_VIOLATION,"native ancestry delete rejected by live pin");
    std::printf("PINNED_WINDOWS_STAGE_OK files=%zu dirs=%zu negative=%d\n",files,dirs,(int)tampered);std::fflush(stdout);
  }
  StagePins(const StagePins&)=delete;
};
static void one_byte_negative(const fs::path& stage){
  auto path=stage/L"native"/DLL_NAME;
  Handle h(CreateFileW(path.c_str(),GENERIC_READ|GENERIC_WRITE,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr));
  check(h.h!=INVALID_HANDLE_VALUE&&sha256(h.h)==DLL_SHA,"exact disposable stage before negative");
  LARGE_INTEGER last{};last.QuadPart=-1;unsigned char byte=0;DWORD n=0;
  check(SetFilePointerEx(h.h,last,nullptr,FILE_END)!=0&&ReadFile(h.h,&byte,1,&n,nullptr)&&n==1,"read final fixture byte");
  byte^=1;check(SetFilePointerEx(h.h,last,nullptr,FILE_END)!=0&&WriteFile(h.h,&byte,1,&n,nullptr)&&n==1&&FlushFileBuffers(h.h),"one-byte negative fixture");
}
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
static void milestone(const fs::path& root,bool lpac,const char* step){
  // First emit through raw inherited stdout, independent of buffered CRT.
  DWORD written=0;std::string line=std::string("CHILD_STEP ")+step+"\n";
  WriteFile(GetStdHandle(STD_OUTPUT_HANDLE),line.data(),(DWORD)line.size(),&written,nullptr);
  // A second witness uses only the explicitly writable synthetic profile.
  // Never grant extra access for diagnostics.
  const auto file=root/L"data"/(lpac?L"lpac-progress.txt":L"app-progress.txt");
  Handle h(CreateFileW(file.c_str(),FILE_APPEND_DATA,FILE_SHARE_READ|FILE_SHARE_WRITE,nullptr,OPEN_ALWAYS,FILE_ATTRIBUTE_NORMAL,nullptr));
  if(h.h!=INVALID_HANDLE_VALUE)WriteFile(h.h,line.data(),(DWORD)line.size(),&written,nullptr);
}
// Inert PE mapping comparison, never executes DllMain or invokes an export.
static int low_image_probe(const fs::path& root){
  char ping[4]{};DWORD received=0;check(ReadFile(GetStdHandle(STD_INPUT_HANDLE),ping,4,&received,nullptr)!=0&&received==4&&std::string(ping,4)=="PING","low image probe stdin");
  auto good=root/L"native"/DLL_NAME,bad=root/L"data"/L"low-image-probe.dll";
  Handle source(CreateFileW(good.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr));check(source.h!=INVALID_HANDLE_VALUE,"low probe read exact parent-pinned DLL");
  HMODULE positive=LoadLibraryExW(good.c_str(),nullptr,DONT_RESOLVE_DLL_REFERENCES);
  check(positive!=nullptr,"inert protected PE map control");FreeLibrary(positive);
  auto bytes=exact_bytes(source.h,609792);
  Handle file(CreateFileW(bad.c_str(),GENERIC_READ|GENERIC_WRITE|READ_CONTROL,FILE_SHARE_READ,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr));
  check(file.h!=INVALID_HANDLE_VALUE,"create exact low profile probe bytes");
  DWORD n=0;check(WriteFile(file.h,bytes.data(),(DWORD)bytes.size(),&n,nullptr)&&n==bytes.size()&&FlushFileBuffers(file.h),"write inert low profile copy");
  check(exact_bytes(file.h,bytes.size())==bytes,"low probe same bytes");
  PACL label=nullptr;PSECURITY_DESCRIPTOR sd=nullptr;
  DWORD status=GetSecurityInfo(file.h,SE_FILE_OBJECT,LABEL_SECURITY_INFORMATION,nullptr,nullptr,nullptr,&label,&sd);
  bool low=false;
  if(status==ERROR_SUCCESS&&label){
    ACL_SIZE_INFORMATION info{};
    if(GetAclInformation(label,&info,sizeof(info),AclSizeInformation))for(DWORD i=0;i<info.AceCount;i++){
      void* ace=nullptr;if(!GetAce(label,i,&ace))continue;
      auto* header=reinterpret_cast<ACE_HEADER*>(ace);
      if(header->AceType==SYSTEM_MANDATORY_LABEL_ACE_TYPE){
        auto* ml=reinterpret_cast<SYSTEM_MANDATORY_LABEL_ACE*>(ace);PSID sid=&ml->SidStart;
        if(IsValidSid(sid)&&*GetSidSubAuthority(sid,*GetSidSubAuthorityCount(sid)-1)==SECURITY_MANDATORY_LOW_RID)low=true;
      }
    }
  }
  if(sd)LocalFree(sd);check(status==ERROR_SUCCESS&&low,"actual low mandatory label on profile file");
  CloseHandle(file.h);file.h=nullptr;
  HMODULE negative=LoadLibraryExW(bad.c_str(),nullptr,DONT_RESOLVE_DLL_REFERENCES);
  DWORD error=GetLastError();
  if(negative){FreeLibrary(negative);check(false,"low-label inert image unexpectedly mapped");}
  check(error!=ERROR_SUCCESS,"low-label map refusal");
  std::printf("mode=low-image-probe protected=1 lowLabel=1 lowMapDenied=%lu noDllMain=1\n",error);std::fflush(stdout);
  return 0;
}
static int child(int argc,wchar_t**argv){
  check(argc==8,"child args");
  const fs::path root=argv[2];const DWORD pid=std::stoul(argv[3]);const auto port=(unsigned short)std::stoul(argv[4]);
  const std::wstring registry=argv[5], expectedSid=argv[6];
  const bool lpac=std::wstring(argv[7])==L"lpac";
  milestone(root,lpac,"entered");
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
  milestone(root,lpac,"before-stdin");
  char ping[4]{};DWORD received=0;check(ReadFile(GetStdHandle(STD_INPUT_HANDLE),ping,4,&received,nullptr)!=0,"stdin");
  milestone(root,lpac,"after-stdin");
  const bool pipe=received==4&&std::string(ping,4)=="PING";
  milestone(root,lpac,"before-files");
  const DWORD allowed=read_file(root/L"allowed.txt"), privateRead=read_file(root/L"private.txt"), allApps=read_file(root/L"all-apps.txt");
  const DWORD writeStage=try_write_existing(root/L"allowed.txt");
  const DWORD newStage=try_create(root/(lpac?L"off-lpac.txt":L"off-app.txt"));
  const DWORD writeProfile=try_create(root/L"data"/(lpac?L"lpac.txt":L"app.txt"));
  milestone(root,lpac,"before-registry");
  HKEY k=nullptr;const LSTATUS regRead=RegOpenKeyExW(HKEY_CURRENT_USER,registry.c_str(),0,KEY_QUERY_VALUE,&k);
  if(k)RegCloseKey(k);k=nullptr;const LSTATUS regWrite=RegOpenKeyExW(HKEY_CURRENT_USER,registry.c_str(),0,KEY_SET_VALUE,&k);if(k)RegCloseKey(k);
  milestone(root,lpac,"before-process-rights");
  Handle readProcess(OpenProcess(PROCESS_VM_READ,FALSE,pid));DWORD process=readProcess.h?0:GetLastError();
  Handle writeProcess(OpenProcess(PROCESS_VM_WRITE|PROCESS_VM_OPERATION,FALSE,pid));DWORD processWrite=writeProcess.h?0:GetLastError();
  Handle dupProcess(OpenProcess(PROCESS_DUP_HANDLE,FALSE,pid));DWORD processDup=dupProcess.h?0:GetLastError();
  milestone(root,lpac,"before-winsock");
  WSADATA data{};const int winsockInit=WSAStartup(MAKEWORD(2,2),&data);
  int network=0;
  if(winsockInit==0){network=try_connect(port);WSACleanup();}
  else {Socket denied(socket(AF_INET,SOCK_STREAM,IPPROTO_TCP));network=denied.s==INVALID_SOCKET?WSAGetLastError():0;}
  // Exact network codes are printed; a dropped loopback connection is
  // separately proved against the live parent listener before/after this test.
  milestone(root,lpac,"after-winsock");
  milestone(root,lpac,"before-spawn");
  const auto exe=root/L"containment.exe";STARTUPINFOW si{};si.cb=sizeof(si);PROCESS_INFORMATION pi{};
  std::wstring command=quote(exe.wstring())+L" --grandchild";
  BOOL spawned=CreateProcessW(exe.c_str(),command.data(),nullptr,nullptr,FALSE,CREATE_NO_WINDOW,nullptr,root.c_str(),&si,&pi);
  DWORD spawn=spawned?0:GetLastError();if(spawned){CloseHandle(pi.hThread);WaitForSingleObject(pi.hProcess,2000);CloseHandle(pi.hProcess);}
  milestone(root,lpac,"after-spawn");
  std::printf("mode=%s appcontainer=%lu capabilities=%lu elevated=%lu integrity=0x%lx admin=%d sidMatch=%d stdin=%d allowed=%lu private=%lu allApps=%lu stageWrite=%lu stageCreate=%lu dataWrite=%lu registryRead=%ld registryWrite=%ld parentRead=%lu parentWrite=%lu parentDup=%lu winsockInit=%d loopback=%d spawn=%lu\n",
    lpac?"lpac":"appcontainer",app,count,elevated,il,(int)adminEnabled,(int)(actualSid==expectedSid),(int)pipe,allowed,privateRead,allApps,writeStage,newStage,writeProfile,regRead,regWrite,process,processWrite,processDup,winsockInit,network,spawn);
  std::fflush(stdout);
  bool ok=app==1&&count==0&&elevated==0&&il==SECURITY_MANDATORY_LOW_RID&&!adminEnabled&&actualSid==expectedSid&&pipe
    &&allowed==0&&privateRead==ERROR_ACCESS_DENIED&&allApps==(lpac?ERROR_ACCESS_DENIED:0)&&writeStage==ERROR_ACCESS_DENIED&&newStage==ERROR_ACCESS_DENIED
    &&writeProfile==0&&regRead!=ERROR_SUCCESS&&regWrite!=ERROR_SUCCESS&&process==ERROR_ACCESS_DENIED&&processWrite==ERROR_ACCESS_DENIED&&processDup==ERROR_ACCESS_DENIED&&
       ((winsockInit==0&&(network==WSAEACCES||network==WSAETIMEDOUT))||
        (lpac&&(winsockInit==WSAEACCES||winsockInit==WSAEPROVIDERFAILEDINIT||winsockInit==WSASYSNOTREADY||winsockInit==WSASYSCALLFAILURE)&&network==WSANOTINITIALISED))&&spawn!=0;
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
static void run(const fs::path& root,Profile& profile,const std::wstring& registry,unsigned short port,bool lpac,bool javaMode=false,bool tamper=false,bool lowProbe=false,bool reopen=false){
  SECURITY_ATTRIBUTES inherit{sizeof(SECURITY_ATTRIBUTES),nullptr,TRUE};
  Handle inRead,inWrite,outRead,outWrite,errRead,errWrite,decoy;
  check(CreatePipe(&inRead.h,&inWrite.h,&inherit,4096)!=0,"stdin pipe");
  check(CreatePipe(&outRead.h,&outWrite.h,&inherit,4096)!=0,"stdout pipe");
  if(javaMode){check(CreatePipe(&errRead.h,&errWrite.h,&inherit,4096)!=0,"separate Java stderr pipe");check(SetHandleInformation(errRead.h,HANDLE_FLAG_INHERIT,0)!=0,"private Java stderr end");}
  check(SetHandleInformation(inWrite.h,HANDLE_FLAG_INHERIT,0)!=0&&SetHandleInformation(outRead.h,HANDLE_FLAG_INHERIT,0)!=0,"private ends");
  decoy.h=CreateEventW(&inherit,TRUE,FALSE,nullptr);check(decoy.h!=nullptr,"decoy");
  std::vector<HANDLE> inheritOnly={inRead.h,outWrite.h};if(javaMode)inheritOnly.push_back(errWrite.h);SECURITY_CAPABILITIES caps{};caps.AppContainerSid=profile.sid;
  DWORD optout=PROCESS_CREATION_ALL_APPLICATION_PACKAGES_OPT_OUT;
  Attributes a((lpac?3:2)+((javaMode||lowProbe)?1:0));a.add(PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,&caps,sizeof(caps));
  a.add(PROC_THREAD_ATTRIBUTE_HANDLE_LIST,inheritOnly.data(),inheritOnly.size()*sizeof(HANDLE));
  if(lpac)a.add(PROC_THREAD_ATTRIBUTE_ALL_APPLICATION_PACKAGES_POLICY,&optout,sizeof(optout));
  DWORD64 imageMitigations=PROCESS_CREATION_MITIGATION_POLICY_IMAGE_LOAD_NO_LOW_LABEL_ALWAYS_ON|
    PROCESS_CREATION_MITIGATION_POLICY_IMAGE_LOAD_NO_REMOTE_ALWAYS_ON|
    PROCESS_CREATION_MITIGATION_POLICY_IMAGE_LOAD_PREFER_SYSTEM32_ALWAYS_ON;
  if(javaMode||lowProbe)a.add(PROC_THREAD_ATTRIBUTE_MITIGATION_POLICY,&imageMitigations,sizeof(imageMitigations));
  STARTUPINFOEXW si{};si.StartupInfo.cb=sizeof(si);si.StartupInfo.dwFlags=STARTF_USESTDHANDLES;
  si.StartupInfo.hStdInput=inRead.h;si.StartupInfo.hStdOutput=outWrite.h;si.StartupInfo.hStdError=javaMode?errWrite.h:outWrite.h;si.lpAttributeList=a.list;
  Handle job(CreateJobObjectW(nullptr,nullptr));check(job.h!=nullptr,"job");JOBOBJECT_EXTENDED_LIMIT_INFORMATION lim{};
  lim.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE|JOB_OBJECT_LIMIT_ACTIVE_PROCESS;lim.BasicLimitInformation.ActiveProcessLimit=1;
  check(SetInformationJobObject(job.h,JobObjectExtendedLimitInformation,&lim,sizeof(lim))!=0,"job limits");
  auto exe=javaMode?(root/L"jre"/L"bin"/L"java.exe"):(root/L"containment.exe");
  auto line=quote(exe.wstring())+L" --child "+quote(root.wstring())+L" "+std::to_wstring(GetCurrentProcessId())+L" "+std::to_wstring(port)+L" "+quote(registry)+L" "+quote(sidstr(profile.sid))+L" "+(lpac?L"lpac":L"app");
  if(lowProbe)line=quote(exe.wstring())+L" --low-image-probe "+quote(root.wstring());
  if(javaMode){
    const auto temp=(root/L"data").wstring();
    line=quote(exe.wstring())+L" -Xmx96m -XX:-UsePerfData -Djava.awt.headless=true "+
      quote(L"-Djava.io.tmpdir="+temp)+L" "+quote(L"-Duser.home="+temp)+L" -cp "+
      quote((root/L"classes").wstring()+L";"+(root/L"libs"/L"zstd-kmp-jvm-0.4.0.jar").wstring()+L";"+(root/L"libs"/L"kotlin-stdlib-2.2.20.jar").wstring())+
      L" TsugiZstdFixture "+(tamper?L"tampered":L"normal");
  }
  std::printf("launch mode=%s payload=%s\n",lpac?"lpac":"appcontainer",javaMode?"authored-java":"native");std::fflush(stdout);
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
  if(javaMode||lowProbe){
    PROCESS_MITIGATION_IMAGE_LOAD_POLICY policy{};
    check(GetProcessMitigationPolicy(process.h,ProcessImageLoadPolicy,&policy,sizeof(policy))!=0,"actual suspended image mitigation");
    std::printf("WINDOWS_IMAGE_POLICY_NO_LOW_LABEL=%d NO_REMOTE=%d PREFER_SYSTEM32=%d\n",(int)policy.NoLowMandatoryLabelImages,(int)policy.NoRemoteImages,(int)policy.PreferSystem32Images);std::fflush(stdout);
    check(policy.NoLowMandatoryLabelImages&&policy.NoRemoteImages&&policy.PreferSystem32Images,"actual image mitigation flags");
  }
  // Check real kernel object identity before any child code can allocate
  // or recycle handle slots; no arbitrary parent-handle number sent to child.
  using CompareHandles=BOOL (WINAPI*)(HANDLE,HANDLE);
  auto module=GetModuleHandleW(L"kernelbase.dll");check(module!=nullptr,"loaded system KernelBase");
  auto compare=reinterpret_cast<CompareHandles>(GetProcAddress(module,"CompareObjectHandles"));check(compare!=nullptr,"documented CompareObjectHandles export");
  check(compare(inRead.h,inRead.h)&&!compare(inRead.h,outWrite.h),"kernel handle comparison positive/negative controls");
  auto identical=[&](HANDLE expected,bool mustExist){
    Handle duplicate;
    if(!DuplicateHandle(process.h,expected,GetCurrentProcess(),&duplicate.h,0,FALSE,DUPLICATE_SAME_ACCESS)){
      const DWORD error=GetLastError();
      check(!mustExist&&error==ERROR_INVALID_HANDLE,"duplicate child's handle witness");return false;
    }
    return compare(expected,duplicate.h)!=0;
  };
  const bool stdinMatch=identical(inRead.h,true),stdoutMatch=identical(outWrite.h,true),stderrMatch=!javaMode||identical(errWrite.h,true),decoyMatch=identical(decoy.h,false);
  std::printf("pre-resume inherited stdinMatch=%d stdoutMatch=%d stderrMatch=%d decoyMatch=%d\n",(int)stdinMatch,(int)stdoutMatch,(int)stderrMatch,(int)decoyMatch);std::fflush(stdout);
  check(stdinMatch&&stdoutMatch&&stderrMatch&&!decoyMatch,"exact inherited handle-list witness");
  const DWORD resumeCount=ResumeThread(thread.h);
  std::printf("resume prior suspend count=%lu\n",resumeCount);std::fflush(stdout);
  check(resumeCount==1,"ResumeThread exact count");
  CloseHandle(inRead.h);inRead.h=nullptr;CloseHandle(outWrite.h);outWrite.h=nullptr;
  if(javaMode){CloseHandle(errWrite.h);errWrite.h=nullptr;}
  std::string preErrors;
  if(javaMode){
    const char* marker=tamper?"ZSTD_WINDOWS_TAMPER_REFUSED_PRE_LOAD":"ZSTD_WINDOWS_CODEC_ROUNDTRIP_OK";
    const auto deadline=GetTickCount64()+12000;
    while(preErrors.find(marker)==std::string::npos){
      DWORD available=0;
      if(!PeekNamedPipe(errRead.h,nullptr,0,nullptr,&available,nullptr)){
        auto saved=GetLastError();WaitForSingleObject(process.h,1000);DWORD ec=0;GetExitCodeProcess(process.h,&ec);
        std::string startupOut;DWORD count=0;
        while(PeekNamedPipe(outRead.h,nullptr,0,nullptr,&count,nullptr)&&count){
          char buf[1024]{};DWORD got=0;check(startupOut.size()+count<=16384&&ReadFile(outRead.h,buf,min(count,(DWORD)sizeof(buf)),&got,nullptr)&&got>0,"startup stdout diagnostic");startupOut.append(buf,got);
        }
        std::printf("CODEC_STARTUP_EOF=%lu exit=0x%08lx stderr=%zu stdout=%zu\n%.*s\n%.*s\n",saved,ec,preErrors.size(),startupOut.size(),(int)preErrors.size(),preErrors.c_str(),(int)startupOut.size(),startupOut.c_str());std::fflush(stdout);
        check(false,"peek codec proof");
      }
      if(available){char b[1024]{};DWORD got=0;check(preErrors.size()+available<=16384&&ReadFile(errRead.h,b,min(available,(DWORD)sizeof(b)),&got,nullptr)&&got>0,"read codec proof");preErrors.append(b,got);}
      else{
        if(GetTickCount64()>=deadline||WaitForSingleObject(process.h,0)!=WAIT_TIMEOUT){
          DWORD ec=0;GetExitCodeProcess(process.h,&ec);
          std::printf("CODEC_STARTUP_NO_MARKER exit=0x%08lx stderr=%zu\n%.*s\n",ec,preErrors.size(),(int)preErrors.size(),preErrors.c_str());std::fflush(stdout);
          check(false,"codec proof deadline");
        }
        Sleep(20);
      }
    }
    HMODULE modules[512]{};DWORD bytes=0;
    check(EnumProcessModulesEx(process.h,modules,sizeof(modules),&bytes,LIST_MODULES_ALL)!=0&&bytes<=sizeof(modules),"exact child module witness");
    size_t matches=0;
    for(DWORD i=0;i<bytes/sizeof(HMODULE);i++){
      wchar_t path[32768]{};DWORD len=GetModuleFileNameExW(process.h,modules[i],path,32768);
      check(len>0&&len<32768,"child module path");
      fs::path p{std::wstring(path,len)};
      if(_wcsicmp(p.filename().c_str(),DLL_NAME)==0){
        check(_wcsicmp(p.lexically_normal().c_str(),(root/L"native"/DLL_NAME).lexically_normal().c_str())==0,"native module location");
        ++matches;
      }
    }
    check(matches==(tamper?0u:1u),"only exact protected native map or negative no map");
    std::printf("%sPINNED_WINDOWS_MODULE_PATH_OK negative=%d matches=%zu\n",preErrors.c_str(),(int)tamper,matches);std::fflush(stdout);
  }
  const unsigned char inventory[]={0,0,0,18,1,1,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0};
  const void* request=javaMode?(const void*)inventory:(const void*)"PING";
  const DWORD requestSize=javaMode?(DWORD)sizeof(inventory):4;
  DWORD sent=0;check(WriteFile(inWrite.h,request,requestSize,&sent,nullptr)!=0&&sent==requestSize,"parent stdin");
  CloseHandle(inWrite.h);inWrite.h=nullptr;
  // Drain while child runs. Never wait for exit before consuming its pipe.
  constexpr size_t MAX_OUTPUT=16384;
  std::string output,errors=preErrors;
  bool pipeEnded=false,errEnded=!javaMode;
  auto drainOne=[&](HANDLE pipe,std::string& buffer,bool& ended,bool print){
    while(!ended){
      DWORD available=0;
      if(!PeekNamedPipe(pipe,nullptr,0,nullptr,&available,nullptr)){
        auto error=GetLastError();if(error==ERROR_BROKEN_PIPE){ended=true;return;}check(false,"peek stdout");
      }
      if(!available)return;
      check(buffer.size()+available<=MAX_OUTPUT,"bounded child pipe");
      char buf[1024]{};DWORD got=0;
      check(ReadFile(pipe,buf,min(available,(DWORD)sizeof(buf)),&got,nullptr)!=0&&got>0,"drain stdout");
      buffer.append(buf,got);if(print){std::printf("%.*s",(int)got,buf);std::fflush(stdout);}
    }
  };
  auto drain=[&](){drainOne(outRead.h,output,pipeEnded,!javaMode);if(javaMode)drainOne(errRead.h,errors,errEnded,true);};
  const auto deadline=GetTickCount64()+15000;DWORD waited=WAIT_TIMEOUT;
  do {drain();waited=WaitForSingleObject(process.h,20);check(waited==WAIT_OBJECT_0||waited==WAIT_TIMEOUT,"wait child");}
    while(waited==WAIT_TIMEOUT&&GetTickCount64()<deadline);
  drain();
  DWORD code=0;check(GetExitCodeProcess(process.h,&code)!=0,"exit status");
  std::printf("child exit=0x%08lx wait=%lu pipeEnded=%d bytes=%zu\n",code,waited,(int)pipeEnded,output.size());
  // Terminate only our exact disposable one-process Job on timeout.
  if(waited==WAIT_TIMEOUT){
    check(TerminateJobObject(job.h,14)!=0,"terminate timed-out fixture job");
    check(WaitForSingleObject(process.h,5000)==WAIT_OBJECT_0,"fixture job exit");
    drain();
  }
  JOBOBJECT_BASIC_ACCOUNTING_INFORMATION accounting{};
  auto account=[&](){check(QueryInformationJobObject(job.h,JobObjectBasicAccountingInformation,&accounting,sizeof(accounting),nullptr)!=0,"job accounting");};
  const auto jobDeadline=GetTickCount64()+2000;
  do{account();if(accounting.ActiveProcesses==0)break;Sleep(20);}while(GetTickCount64()<jobDeadline);
  const bool naturallyDrained=accounting.ActiveProcesses==0;
  std::printf("job after child exit active=%lu total=%lu naturallyDrained=%d\n",accounting.ActiveProcesses,accounting.TotalProcesses,(int)naturallyDrained);std::fflush(stdout);
  if(!naturallyDrained){
    // Diagnostic names from this exact owned fixture Job only. No foreign
    // process enumeration or termination. Job kill remains fail-closed.
    struct Pids{DWORD assigned;DWORD listed;ULONG_PTR ids[16];} ids{};
    if(QueryInformationJobObject(job.h,JobObjectBasicProcessIdList,&ids,sizeof(ids),nullptr)){
      for(DWORD i=0;i<ids.listed&&i<16;i++){
        Handle p(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,FALSE,(DWORD)ids.ids[i]));
        wchar_t image[1024]{};DWORD len=1024;
        if(p.h&&QueryFullProcessImageNameW(p.h,0,image,&len))
          std::printf("owned job residual image=%ls\n",fs::path(image).filename().c_str());
      }
    }
    check(TerminateJobObject(job.h,15)!=0,"terminate residual fixture job");
    const auto killDeadline=GetTickCount64()+2000;
    do{account();if(accounting.ActiveProcesses==0)break;Sleep(20);}while(GetTickCount64()<killDeadline);
  }
  std::printf("job final active=%lu total=%lu\n",accounting.ActiveProcesses,accounting.TotalProcesses);std::fflush(stdout);
  // Native diagnostic witness in granted profile only; cannot affect pass/fail.
  const auto mark=root/L"data"/(lpac?L"lpac-progress.txt":L"app-progress.txt");
  Handle m(CreateFileW(mark.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr));
  if(m.h!=INVALID_HANDLE_VALUE){char buf[4097]{};DWORD n=0;if(ReadFile(m.h,buf,4096,&n,nullptr)&&n)std::printf("PROFILE_MILESTONES\n%.*s",(int)n,buf);}
  std::fflush(stdout);
  check(waited==WAIT_OBJECT_0&&naturallyDrained&&accounting.ActiveProcesses==0&&code==0&&pipeEnded&&errEnded,"child lifecycle proof");
  if(!javaMode){check(output.find(lowProbe?"mode=low-image-probe protected=1 lowLabel=1 lowMapDenied=":"mode=")!=std::string::npos,"native result");return;}
  if(!tamper)check(errors.find(reopen?"ZSTD_WINDOWS_CACHE_REOPEN_OK":"ZSTD_WINDOWS_CACHE_SAVE_OK")!=std::string::npos,"actual private cache save/reopen witness");
  const std::string expected=R"json({"engine":"hybrid-lab","complete":true,"totalCount":2,"nodes":[{"identity":{"kind":"source","engine":"hybrid-lab","id":"922337203685477000"},"name":"TSUGI Synthetic","lang":"en","supportsLatest":true,"isConfigurable":true,"contentWarning":"SAFE"},{"identity":{"kind":"source","engine":"hybrid-lab","id":"-922337203685477000"},"name":"TSUGI Synthetic Other","lang":"fr","supportsLatest":true,"isConfigurable":true,"contentWarning":"SAFE"}]})json";
  std::string frame;
  const auto length=(unsigned long)(19+expected.size());
  for(int shift=24;shift>=0;shift-=8)frame.push_back((char)((length>>shift)&255));
  const unsigned char replyHeader[]={1,1,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,1};
  frame.append((const char*)replyHeader,sizeof(replyHeader));frame+=expected;
  check(output==frame,"exact authored binary frame");
  std::printf("PASS authored Java inventory mode=%s exact frame=%zu bytes, stderr=%zu bytes, clean EOF\n",lpac?"lpac":"appcontainer",output.size(),errors.size());std::fflush(stdout);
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
// Copy only the already verified authored Java class and pinned JRE into
// the disposable stage. Every object grants exact AppContainer RX, never write.
static void stage_java(const fs::path& source,const fs::path& target,SD& acl){
  BOOL present=FALSE,defaulted=FALSE;PACL dacl=nullptr;
  check(GetSecurityDescriptorDacl(acl.p,&present,&dacl,&defaulted)!=0&&present&&dacl,"Java stage ACL");
  size_t files=0,dirs=0;uint64_t total=0;
  for(const auto part:{L"jre",L"classes",L"libs",L"native"}){
    auto from=source/part,to=target/part;
    auto attributes=GetFileAttributesW(from.c_str());
    check(attributes!=INVALID_FILE_ATTRIBUTES&&(attributes&FILE_ATTRIBUTE_DIRECTORY)&&!(attributes&FILE_ATTRIBUTE_REPARSE_POINT),"exact Java source directory");
    check(CreateDirectoryW(to.c_str(),&acl.attrs)!=0,"Java stage root directory");
    for(const auto& entry:fs::recursive_directory_iterator(from)){
      auto p=entry.path(),rel=p.lexically_relative(from),out=to/rel;
      check(!rel.empty()&&rel.native().find(L"..")==std::wstring::npos,"Java relative path");
      attributes=GetFileAttributesW(p.c_str());check(attributes!=INVALID_FILE_ATTRIBUTES&&!(attributes&FILE_ATTRIBUTE_REPARSE_POINT),"Java stage ordinary object");
      if(attributes&FILE_ATTRIBUTE_DIRECTORY){check(++dirs<=1024&&CreateDirectoryW(out.c_str(),&acl.attrs)!=0,"Java stage directory");}
      else{
        check(entry.is_regular_file()&&++files<=2048,"Java stage file cap");
        const auto size=entry.file_size();check(size<=256ull*1024*1024&&total<=512ull*1024*1024-size,"Java stage byte cap");total+=size;
        check(CopyFileW(p.c_str(),out.c_str(),TRUE)!=0&&fs::file_size(out)==size,"copy pinned runtime file");
        check(SetNamedSecurityInfoW(out.wstring().data(),SE_FILE_OBJECT,DACL_SECURITY_INFORMATION|PROTECTED_DACL_SECURITY_INFORMATION,nullptr,nullptr,dacl,nullptr)==ERROR_SUCCESS,"exact Java file read-only ACL");
      }
    }
  }
  std::printf("Java read-only stage files=%zu dirs=%zu bytes=%llu\n",files,dirs,(unsigned long long)total);std::fflush(stdout);
}
int wmain(int argc,wchar_t**argv){
  try{
    if(argc>1&&std::wstring(argv[1])==L"--grandchild")return 0;
    if(argc>1&&std::wstring(argv[1])==L"--child")return child(argc,argv);
    if(argc==3&&std::wstring(argv[1])==L"--low-image-probe")return low_image_probe(fs::path(argv[2]));
    const bool runJava=argc==3&&std::wstring(argv[1])==L"--java";
    check(argc==1||runJava,"parent launch arguments");
    Handle token;check(OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&token.h)!=0,"parent token");
    auto u=tokeninfo(token.h,TokenUser);auto user=sidstr(reinterpret_cast<TOKEN_USER*>(u.data())->User.Sid);
    const auto elev=tokenword(token.h,TokenElevation),il=integrity(token.h);
    std::printf("parent elevated=%lu integrity=0x%lx admin=%d\n",elev,il,(int)admin_enabled(token.h));std::fflush(stdout);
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
    auto emptyListener=[&](){
      fd_set f;FD_ZERO(&f);FD_SET(listener.s,&f);timeval now{};
      check(select(0,&f,nullptr,nullptr,&now)==0,"no sandbox connection accepted by listener");
    };
    auto hostControl=[&](){
      emptyListener();check(try_connect(ntohs(a.sin_port))==0,"host can connect to same live listener");
      Socket control(accept(listener.s,nullptr,nullptr));check(control.s!=INVALID_SOCKET,"host accept");
      emptyListener();std::puts("host listener positive control; no unexpected connection");
    };
    bool regular=false,lpac=false;
    try{hostControl();run(root.path,profile,registry.path,ntohs(a.sin_port),false);emptyListener();hostControl();regular=true;}catch(const std::exception&){std::puts("REGULAR PROBE FAILED");}
    try{hostControl();run(root.path,profile,registry.path,ntohs(a.sin_port),true);emptyListener();hostControl();lpac=true;}catch(const std::exception&){std::puts("LPAC PROBE FAILED");}
    check(regular&&lpac,"both containment modes");
    check(read_file(root.path/L"data"/L"lpac.txt")==0&&read_file(root.path/L"data"/L"app.txt")==0,"profile writes retained");
    std::puts("PASS: regular AppContainer and LPAC containment, no external traffic or privilege changes.");
    if(runJava){
      auto assets=fs::path(argv[2]);
      stage_java(assets,root.path,rootAcl);
      {
        StagePins pins(assets,root.path,false);
        hostControl();run(root.path,profile,registry.path,ntohs(a.sin_port),false,false,false,true);emptyListener();hostControl();
        run(root.path,profile,registry.path,ntohs(a.sin_port),false,true,false,false,false);emptyListener();hostControl();
        run(root.path,profile,registry.path,ntohs(a.sin_port),false,true,false,false,true);emptyListener();hostControl();
      }
      one_byte_negative(root.path);
      {
        StagePins negative(assets,root.path,true);
        run(root.path,profile,registry.path,ntohs(a.sin_port),false,true,true,false,false);emptyListener();hostControl();
      }
      std::puts("PASS authored Windows zstd codec under actual ordinary zero-capability AppContainer; LPAC Java pending separate proof.");
    }
    return 0;
  }catch(const std::exception&){return 1;}
}
