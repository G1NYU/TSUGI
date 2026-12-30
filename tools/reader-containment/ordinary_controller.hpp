#pragma once
// Test-only ordinary AppContainer controller. No renderer-facing API, no
// publisher execution, no release packaging. Caller must supply the reviewed
// authored fixture manifest and create an exact per-profile RX stage and
// separate writable disposable data root. This verifies bytes and pins every
// staged file/dir for the active child. Ordinary AppContainer != LPAC.
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <userenv.h>
#include <bcrypt.h>
#include <filesystem>
#include <fstream>
#include <string>
#include <vector>
#include <map>
#include <set>
#include <algorithm>
#include <cstdio>
#include <stdexcept>
#pragma comment(lib,"userenv.lib")
#pragma comment(lib,"advapi32.lib")
#pragma comment(lib,"bcrypt.lib")
namespace tsugi_reader_lab {
namespace fs=std::filesystem;
inline void require(bool ok,const char* message){if(!ok){std::fprintf(stderr,"ordinary-controller: %s Win32=%lu\n",message,GetLastError());throw std::runtime_error(message);}}
struct Handle{
  HANDLE h=nullptr;
  Handle()=default;explicit Handle(HANDLE value):h(value){}
  ~Handle(){reset();}
  Handle(const Handle&)=delete;Handle& operator=(const Handle&)=delete;
  Handle(Handle&& other) noexcept:h(other.release()){}
  Handle& operator=(Handle&& other) noexcept{if(this!=&other){reset();h=other.release();}return *this;}
  void reset(){if(h&&h!=INVALID_HANDLE_VALUE)CloseHandle(h);h=nullptr;}
  HANDLE release(){HANDLE x=h;h=nullptr;return x;}
  bool valid()const{return h&&h!=INVALID_HANDLE_VALUE;}
};
inline std::wstring quote(const std::wstring& value){
  require(value.find(L'"')==std::wstring::npos&&value.find(L'\0')==std::wstring::npos,"owned argument quote");
  return L"\""+value+L"\"";
}
inline bool relative(const std::wstring& s){
  if(s.empty()||s.size()>240||s.front()==L'/'||s.back()==L'/')return false;
  size_t start=0;
  while(start<s.size()){
    size_t end=s.find(L'/',start);if(end==std::wstring::npos)end=s.size();
    auto part=s.substr(start,end-start);if(part.empty()||part==L"."||part==L".."||part.back()==L'.')return false;
    for(wchar_t c:part)if(!((c>=L'a'&&c<=L'z')||(c>=L'A'&&c<=L'Z')||(c>=L'0'&&c<=L'9')||c==L'.'||c==L'-'||c==L'_'||c==L'+'))return false;
    start=end+1;
  }
  return true;
}
inline std::wstring folded(std::wstring v){for(auto& c:v)if(c>=L'A'&&c<=L'Z')c+=L'a'-L'A';return v;}
inline bool hex_digest(const std::string& value){return value.size()==64&&std::all_of(value.begin(),value.end(),[](char c){return(c>='0'&&c<='9')||(c>='a'&&c<='f');});}
inline std::string digest_file(HANDLE file,uint64_t expected){
  struct HashState{BCRYPT_ALG_HANDLE alg=nullptr;BCRYPT_HASH_HANDLE hash=nullptr;std::vector<BYTE> object;~HashState(){if(hash)BCryptDestroyHash(hash);if(alg)BCryptCloseAlgorithmProvider(alg,0);}}state;
  require(BCryptOpenAlgorithmProvider(&state.alg,BCRYPT_SHA256_ALGORITHM,nullptr,0)==0,"SHA algorithm");
  ULONG bytes=0,got=0;require(BCryptGetProperty(state.alg,BCRYPT_OBJECT_LENGTH,(PUCHAR)&bytes,sizeof(bytes),&got,0)==0&&got==sizeof(bytes)&&bytes>0&&bytes<=65536,"SHA object length");
  state.object.resize(bytes);require(BCryptCreateHash(state.alg,&state.hash,state.object.data(),bytes,nullptr,0,0)==0,"SHA hash");
  BYTE buffer[65536];uint64_t total=0;
  while(true){DWORD n=0;require(ReadFile(file,buffer,sizeof(buffer),&n,nullptr)!=0,"verify staged file");if(!n)break;
    require(n<=expected&&total<=expected-n,"staged file length");total+=n;
    require(BCryptHashData(state.hash,buffer,n,0)==0,"SHA update");
  }
  require(total==expected,"exact staged bytes");
  BYTE digest[32];require(BCryptFinishHash(state.hash,digest,sizeof(digest),0)==0,"SHA finish");
  const char* hex="0123456789abcdef";std::string value;value.reserve(64);
  for(auto b:digest){value.push_back(hex[b>>4]);value.push_back(hex[b&15]);}
  return value;
}
struct ManifestEntry{std::wstring relative;uint64_t bytes;std::string sha256;};
// Trusted caller may provide vector directly from the reviewed pinned manifest.
// The TSV helper accepts only exact ASCII paths, decimal bytes, lowercase SHA.
inline std::vector<ManifestEntry> load_manifest_tsv(const fs::path& path){
  std::ifstream input(path,std::ios::binary);require(input.good(),"manifest TSV open");
  std::vector<ManifestEntry> output;std::string line;size_t total=0;
  while(std::getline(input,line)){
    total+=line.size()+1;require(total<=1024*1024&&output.size()<2048&&line.size()<=340,"manifest TSV bounds");
    if(!line.empty()&&line.back()=='\r')line.pop_back();
    auto a=line.find('\t'),b=a==std::string::npos?a:line.find('\t',a+1);
    require(a!=std::string::npos&&b!=std::string::npos&&line.find('\t',b+1)==std::string::npos,"manifest TSV fields");
    const auto pathText=line.substr(0,a),size=line.substr(a+1,b-a-1),hash=line.substr(b+1);
    const std::wstring rel(pathText.begin(),pathText.end());
    require(relative(rel)&&!size.empty()&&size.size()<=12&&std::all_of(size.begin(),size.end(),[](char c){return c>='0'&&c<='9';})&&hex_digest(hash),"manifest entry");
    output.push_back({rel,std::stoull(size),hash});
  }
  require(input.eof()&&!output.empty(),"complete manifest");
  return output;
}
inline Handle pin_directory(const fs::path& path){
  Handle pin(CreateFileW(path.c_str(),FILE_LIST_DIRECTORY|FILE_READ_ATTRIBUTES,FILE_SHARE_READ|FILE_SHARE_WRITE,nullptr,OPEN_EXISTING,FILE_FLAG_BACKUP_SEMANTICS|FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
  require(pin.valid(),"pin staged directory");BY_HANDLE_FILE_INFORMATION info{};
  require(GetFileInformationByHandle(pin.h,&info)!=0&&(info.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY)&&!(info.dwFileAttributes&FILE_ATTRIBUTE_REPARSE_POINT),"ordinary directory");
  return pin;
}
class VerifiedBundle {
  fs::path root_;std::map<std::wstring,ManifestEntry> exact_;std::set<std::wstring> dirs_;
  std::vector<Handle> pinned_;
  void compare_inventory()const{
    std::set<std::wstring> seen,seenDirs;
    for(const auto& item:fs::recursive_directory_iterator(root_)){
      auto rel=item.path().lexically_relative(root_).generic_wstring();require(relative(rel),"staged relative path");
      const auto attr=GetFileAttributesW(item.path().c_str());require(attr!=INVALID_FILE_ATTRIBUTES&&!(attr&FILE_ATTRIBUTE_REPARSE_POINT),"staged ordinary object");
      if(attr&FILE_ATTRIBUTE_DIRECTORY){require(dirs_.count(rel)&&seenDirs.insert(rel).second,"unexpected staged directory");}
      else require(exact_.count(rel)&&seen.insert(rel).second,"unexpected staged file");
    }
    require(seen.size()==exact_.size()&&seenDirs==dirs_,"exact stage inventory");
  }
public:
  VerifiedBundle(const fs::path& root,const std::vector<ManifestEntry>& expected):root_(fs::absolute(root).lexically_normal()){
    require(root.is_absolute()&&root.root_name().native().size()==2&&root.root_name().native().back()==L':'&&!expected.empty()&&expected.size()<=2048,"absolute manifest-owned bundle");
    std::set<std::wstring> aliases;uint64_t total=0;
    for(const auto& item:expected){
      require(relative(item.relative)&&hex_digest(item.sha256)&&item.bytes<=256ull*1024*1024&&total<=512ull*1024*1024-item.bytes,"manifest bounds");
      total+=item.bytes;require(aliases.insert(folded(item.relative)).second&&exact_.emplace(item.relative,item).second,"exact unique manifest identity");
      auto p=fs::path(item.relative).parent_path();while(!p.empty()){
        dirs_.insert(p.generic_wstring());p=p.parent_path();
      }
    }
    require(dirs_.size()<=1024,"manifest directory bound");
    // All ancestors and stage directories deny rename/delete while held.
    std::vector<fs::path> chain;for(auto p=root_;p!=p.root_path();p=p.parent_path())chain.push_back(p);
    for(auto at=chain.rbegin();at!=chain.rend();++at)pinned_.push_back(pin_directory(*at));
    for(auto& d:dirs_)pinned_.push_back(pin_directory(root_/d));
    compare_inventory();
    for(const auto& pair:exact_){
      const auto& item=pair.second;
      Handle file(CreateFileW((root_/item.relative).c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
      require(file.valid(),"pin staged file");BY_HANDLE_FILE_INFORMATION info{};
      require(GetFileInformationByHandle(file.h,&info)!=0&&!(info.dwFileAttributes&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT)),"ordinary pinned file");
      const uint64_t bytes=(uint64_t(info.nFileSizeHigh)<<32)|info.nFileSizeLow;
      require(bytes==item.bytes&&digest_file(file.h,bytes)==item.sha256,"exact staged SHA-256");
      pinned_.push_back(std::move(file));
    }
    compare_inventory();std::printf("verified immutable authored bundle %zu files, %llu bytes\n",exact_.size(),(unsigned long long)total);std::fflush(stdout);
  }
  const fs::path& root()const{return root_;}
  fs::path file(const std::wstring& relative)const{require(exact_.count(relative)==1,"manifest-owned file");return root_/relative;}
  fs::path directory(const std::wstring& relative)const{require(dirs_.count(relative)==1,"manifest-owned directory");return root_/relative;}
  std::string sha(const std::wstring& relative)const{auto it=exact_.find(relative);require(it!=exact_.end(),"manifest owned digest");return it->second.sha256;}
  void recheck()const{compare_inventory();}
};
inline DWORD tokenword(HANDLE token,TOKEN_INFORMATION_CLASS c){
  DWORD value=0,n=0;require(GetTokenInformation(token,c,&value,sizeof(value),&n)!=0,"token flag");return value;
}
inline std::vector<BYTE> tokeninfo(HANDLE t,TOKEN_INFORMATION_CLASS c){
  DWORD n=0;GetTokenInformation(t,c,nullptr,0,&n);require(n>0&&n<=1024*1024,"token info bound");
  std::vector<BYTE> b(n);require(GetTokenInformation(t,c,b.data(),n,&n)!=0,"token info");return b;
}
inline DWORD integrity(HANDLE t){
  auto b=tokeninfo(t,TokenIntegrityLevel);PSID sid=reinterpret_cast<TOKEN_MANDATORY_LABEL*>(b.data())->Label.Sid;
  return *GetSidSubAuthority(sid,*GetSidSubAuthorityCount(sid)-1);
}
inline bool admin_enabled(HANDLE t){
  SID_IDENTIFIER_AUTHORITY nt=SECURITY_NT_AUTHORITY;PSID admin=nullptr;
  require(AllocateAndInitializeSid(&nt,2,SECURITY_BUILTIN_DOMAIN_RID,DOMAIN_ALIAS_RID_ADMINS,0,0,0,0,0,0,&admin)!=0,"admins SID");
  auto b=tokeninfo(t,TokenGroups);auto* g=reinterpret_cast<TOKEN_GROUPS*>(b.data());bool enabled=false;
  for(DWORD i=0;i<g->GroupCount;i++)if(EqualSid(admin,g->Groups[i].Sid)&&(g->Groups[i].Attributes&SE_GROUP_ENABLED))enabled=true;
  FreeSid(admin);return enabled;
}
struct AttributeList {
  std::vector<BYTE> bytes;LPPROC_THREAD_ATTRIBUTE_LIST ptr=nullptr;
  explicit AttributeList(DWORD count){SIZE_T n=0;InitializeProcThreadAttributeList(nullptr,count,0,&n);require(n>0,"attributes size");bytes.resize(n);ptr=(LPPROC_THREAD_ATTRIBUTE_LIST)bytes.data();require(InitializeProcThreadAttributeList(ptr,count,0,&n)!=0,"attributes");}
  ~AttributeList(){if(ptr)DeleteProcThreadAttributeList(ptr);}
  void add(DWORD_PTR k,void* v,SIZE_T n){require(UpdateProcThreadAttribute(ptr,0,k,v,n,nullptr,nullptr)!=0,"attributes entry");}
};
enum class AuthoredFixture { PipeV1, MangoV2 };
class OrdinaryChild {
  // Caller retains the verified immutable bundle and owning AppContainer
  // profile until this object, and all its IO transport handles, are closed.
  const VerifiedBundle& bundle_;
  Handle process_,job_,input_,output_,errors_;
  std::vector<Handle> dataPins_;
  bool finished_=false;
  bool drained(DWORD millis)const{
    const auto until=GetTickCount64()+millis;
    do{
      JOBOBJECT_BASIC_ACCOUNTING_INFORMATION a{};
      if(!QueryInformationJobObject(job_.h,JobObjectBasicAccountingInformation,&a,sizeof(a),nullptr))return false;
      if(a.ActiveProcesses==0)return true;Sleep(20);
    }while(GetTickCount64()<until);
    return false;
  }
  void kill_owned()noexcept{
    if(!job_.valid()||finished_)return;
    TerminateJobObject(job_.h,14);if(process_.valid())WaitForSingleObject(process_.h,2000);
    // Last handle close is still a kernel kill-on-close guard.
  }
public:
  OrdinaryChild(const VerifiedBundle& bundle,PSID exactProfile,const fs::path& privateData,AuthoredFixture fixture):bundle_(bundle){
    require(exactProfile&&IsValidSid(exactProfile)&&privateData.is_absolute(),"exact owned profile");
    Handle token;require(OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&token.h)!=0,"parent token");
    require(tokenword(token.h,TokenElevation)==0&&integrity(token.h)==SECURITY_MANDATORY_MEDIUM_RID&&!admin_enabled(token.h),"genuine non-elevated medium parent");
    const auto bundleName=folded(bundle_.root().lexically_normal().generic_wstring())+L"/";
    const auto dataName=folded(privateData.lexically_normal().generic_wstring())+L"/";
    require(bundleName.rfind(dataName,0)!=0&&dataName.rfind(bundleName,0)!=0,"separate immutable/writable roots");
    dataPins_.push_back(pin_directory(privateData));
    bundle_.recheck();
    const auto java=bundle_.file(L"jre/bin/java.exe");
    std::wstring classpath,mainAndArgs;
    if(fixture==AuthoredFixture::PipeV1){
      classpath=bundle_.directory(L"classes").wstring();mainAndArgs=L"TsugiPipeFixture normal";
    }else{
      classpath=bundle_.file(L"host/tsugi-mango-pipe.jar").wstring()+L";"+bundle_.file(L"host/runtime.jar").wstring()+L";"+bundle_.file(L"host/bcprov.jar").wstring();
      const auto fixtureJar=bundle_.file(L"fixture.jar");
      auto sha=bundle_.sha(L"fixture.jar");
      mainAndArgs=L"mango.host.MainKt tsugi-fixture-pipe "+quote(fixtureJar.wstring())+L" "+std::wstring(sha.begin(),sha.end());
    }
    const auto data=privateData.wstring();const auto tmp=(privateData/L"tmp").wstring(),profile=(privateData/L"profile").wstring();
    dataPins_.push_back(pin_directory(tmp));dataPins_.push_back(pin_directory(profile));
    std::wstring command=quote(java.wstring())+L" -XX:+UseSerialGC -Xmx256m -Xss512k -XX:TieredStopAtLevel=1 -XX:-UsePerfData -Djava.awt.headless=true "+
      quote(L"-Djava.io.tmpdir="+tmp)+L" "+quote(L"-Duser.home="+profile)+L" -cp "+quote(classpath)+L" "+mainAndArgs;
    wchar_t system[32768]{};DWORD wn=GetWindowsDirectoryW(system,32768);require(wn>0&&wn<32768,"system directory");
    const std::wstring win(system);
    std::vector<std::wstring> vars={L"APPDATA="+profile,L"HOME="+profile,L"LOCALAPPDATA="+profile,L"MANGO_HOST_DATA="+data,L"PATH="+(bundle_.directory(L"jre/bin")).wstring()+L";"+win+L"\\System32",L"SystemDrive="+win.substr(0,2),L"SystemRoot="+win,L"TEMP="+tmp,L"TMP="+tmp,L"USERPROFILE="+profile,L"windir="+win};
    std::vector<wchar_t> env;for(const auto& v:vars){env.insert(env.end(),v.begin(),v.end());env.push_back(0);}env.push_back(0);
    SECURITY_ATTRIBUTES inheritable{sizeof(SECURITY_ATTRIBUTES),nullptr,TRUE};
    Handle inputRead,outputWrite,errorWrite,decoy;
    require(CreatePipe(&inputRead.h,&input_.h,&inheritable,4096)&&CreatePipe(&output_.h,&outputWrite.h,&inheritable,4096)&&CreatePipe(&errors_.h,&errorWrite.h,&inheritable,4096),"three pipes");
    require(SetHandleInformation(input_.h,HANDLE_FLAG_INHERIT,0)&&SetHandleInformation(output_.h,HANDLE_FLAG_INHERIT,0)&&SetHandleInformation(errors_.h,HANDLE_FLAG_INHERIT,0),"private parent handles");
    decoy.h=CreateEventW(&inheritable,TRUE,FALSE,nullptr);require(decoy.valid(),"unlisted decoy");
    HANDLE allowed[]={inputRead.h,outputWrite.h,errorWrite.h};
    SECURITY_CAPABILITIES caps{};caps.AppContainerSid=exactProfile; // zero capabilities, ordinary only
    AttributeList attributes(2);attributes.add(PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,&caps,sizeof(caps));attributes.add(PROC_THREAD_ATTRIBUTE_HANDLE_LIST,allowed,sizeof(allowed));
    STARTUPINFOEXW si{};si.StartupInfo.cb=sizeof(si);si.StartupInfo.dwFlags=STARTF_USESTDHANDLES;
    si.StartupInfo.hStdInput=inputRead.h;si.StartupInfo.hStdOutput=outputWrite.h;si.StartupInfo.hStdError=errorWrite.h;si.lpAttributeList=attributes.ptr;
    job_.h=CreateJobObjectW(nullptr,nullptr);require(job_.valid(),"owned job");JOBOBJECT_EXTENDED_LIMIT_INFORMATION lim{};
    lim.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE|JOB_OBJECT_LIMIT_ACTIVE_PROCESS;lim.BasicLimitInformation.ActiveProcessLimit=1;
    require(SetInformationJobObject(job_.h,JobObjectExtendedLimitInformation,&lim,sizeof(lim))!=0,"one process job");
    PROCESS_INFORMATION pi{};
    require(CreateProcessW(java.c_str(),command.data(),nullptr,nullptr,TRUE,EXTENDED_STARTUPINFO_PRESENT|CREATE_SUSPENDED|CREATE_NO_WINDOW|CREATE_UNICODE_ENVIRONMENT,env.data(),bundle_.root().c_str(),&si.StartupInfo,&pi)!=0,"ordinary suspended process");
    process_.h=pi.hProcess;Handle thread(pi.hThread);
    try{
      if(!AssignProcessToJobObject(job_.h,process_.h)){TerminateProcess(process_.h,14);WaitForSingleObject(process_.h,2000);require(false,"assign owned job");}
      Handle childToken;require(OpenProcessToken(process_.h,TOKEN_QUERY,&childToken.h)!=0,"created token");
      auto package=tokeninfo(childToken.h,TokenAppContainerSid),capabilities=tokeninfo(childToken.h,TokenCapabilities);
      require(tokenword(childToken.h,TokenIsAppContainer)==1&&tokenword(childToken.h,TokenElevation)==0&&!admin_enabled(childToken.h)&&integrity(childToken.h)==SECURITY_MANDATORY_LOW_RID&&
        reinterpret_cast<TOKEN_GROUPS*>(capabilities.data())->GroupCount==0&&EqualSid(reinterpret_cast<TOKEN_APPCONTAINER_INFORMATION*>(package.data())->TokenAppContainer,exactProfile),"zero-cap exact low nonadmin child");
      using Compare=BOOL (WINAPI*)(HANDLE,HANDLE);auto module=GetModuleHandleW(L"kernelbase.dll");
      require(module!=nullptr,"loaded KernelBase");auto compare=reinterpret_cast<Compare>(GetProcAddress(module,"CompareObjectHandles"));
      require(compare&&compare(inputRead.h,inputRead.h)&&!compare(inputRead.h,outputWrite.h),"kernel object identity controls");
      auto identical=[&](HANDLE expected,bool mustExist){
        Handle duplicate;if(!DuplicateHandle(process_.h,expected,GetCurrentProcess(),&duplicate.h,0,FALSE,DUPLICATE_SAME_ACCESS)){
          const auto error=GetLastError();require(!mustExist&&error==ERROR_INVALID_HANDLE,"duplicate exact child handle");return false;
        }
        return compare(expected,duplicate.h)!=0;
      };
      require(identical(inputRead.h,true)&&identical(outputWrite.h,true)&&identical(errorWrite.h,true)&&!identical(decoy.h,false),"three inherited exact objects and no decoy");
      bundle_.recheck();
      require(ResumeThread(thread.h)==1,"resume exact suspension");
      std::puts("ordinary fixture process: zero-cap low nonadmin exact AppContainer; three proved pipe handles; decoy absent");std::fflush(stdout);
    }catch(...){kill_owned();throw;}
    // Child-side copies close here, parent owns only its three endpoints.
  }
  OrdinaryChild(const OrdinaryChild&)=delete;OrdinaryChild& operator=(const OrdinaryChild&)=delete;
  ~OrdinaryChild(){kill_owned();}
  // Transfer ownership only once to the bounded framed transport. The
  // controller retains process + Job handles. Caller closes all IO ends.
  HANDLE take_stdin(){require(input_.valid(),"stdin already transferred");return input_.release();}
  HANDLE take_stdout(){require(output_.valid(),"stdout already transferred");return output_.release();}
  HANDLE take_stderr(){require(errors_.valid(),"stderr already transferred");return errors_.release();}
  HANDLE process_handle()const{return process_.h;}
  void cancel(){kill_owned();require(WaitForSingleObject(process_.h,2000)==WAIT_OBJECT_0&&drained(2000),"owned cancellation reaped");finished_=true;}
  void wait_clean(DWORD deadline){
    if(WaitForSingleObject(process_.h,deadline)!=WAIT_OBJECT_0){cancel();require(false,"ordinary fixture timeout");}
    DWORD code=0;require(GetExitCodeProcess(process_.h,&code)!=0,"child exit");
    if(code!=0||!drained(2000)){cancel();require(false,"ordinary fixture unclean exit or Job");}
    finished_=true;std::puts("ordinary fixture process exit0; Job active0 naturally");std::fflush(stdout);
  }
};
} // namespace tsugi_reader_lab
