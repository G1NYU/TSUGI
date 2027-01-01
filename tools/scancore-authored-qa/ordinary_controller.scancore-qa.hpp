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
#include <aclapi.h>
#include <sddl.h>
#include <winnt.h>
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
    auto stem=part.substr(0,part.find(L'.'));for(auto& c:stem)if(c>=L'A'&&c<=L'Z')c+=L'a'-L'A';
    if(stem==L"con"||stem==L"prn"||stem==L"aux"||stem==L"nul"||(stem.size()==4&&(stem.substr(0,3)==L"com"||stem.substr(0,3)==L"lpt")&&stem[3]>=L'1'&&stem[3]<=L'9'))return false;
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
inline void final_identity(HANDLE h,const fs::path& path){
  wchar_t name[32768]{};DWORD n=GetFinalPathNameByHandleW(h,name,32768,FILE_NAME_NORMALIZED|VOLUME_NAME_DOS);
  require(n>0&&n<32768,"canonical final path");
  auto expected=L"\\\\?\\"+fs::path(path.lexically_normal()).make_preferred().wstring();
  require(CompareStringOrdinal(name,(int)n,expected.c_str(),(int)expected.size(),TRUE)==CSTR_EQUAL,"exact final path (no alias/reparse)");
}
inline void exact_acl(HANDLE h,PSID user,PSID app,bool writable){
  PSID owner=nullptr;PACL acl=nullptr;PSECURITY_DESCRIPTOR sd=nullptr;
  DWORD rc=GetSecurityInfo(h,SE_FILE_OBJECT,OWNER_SECURITY_INFORMATION|DACL_SECURITY_INFORMATION,&owner,nullptr,&acl,nullptr,&sd);
  struct Free{PSECURITY_DESCRIPTOR p;~Free(){if(p)LocalFree(p);}}guard{sd};
  require(rc==ERROR_SUCCESS&&owner&&EqualSid(owner,user)&&acl,"exact stage/data owner and DACL");
  SECURITY_DESCRIPTOR_CONTROL control{};DWORD revision=0;
  require(GetSecurityDescriptorControl(sd,&control,&revision)&& (control&SE_DACL_PROTECTED),"protected stage/data DACL");
  BYTE sy[SECURITY_MAX_SID_SIZE]{},ba[SECURITY_MAX_SID_SIZE]{};DWORD sn=sizeof(sy),bn=sizeof(ba);
  require(CreateWellKnownSid(WinLocalSystemSid,nullptr,sy,&sn)&&CreateWellKnownSid(WinBuiltinAdministratorsSid,nullptr,ba,&bn),"trusted ACL SID");
  DWORD seen=0;
  for(DWORD i=0;i<acl->AceCount;i++){
    void* raw=nullptr;require(GetAce(acl,i,&raw),"ACL entry");auto* ace=(ACCESS_ALLOWED_ACE*)raw;
    require(ace->Header.AceType==ACCESS_ALLOWED_ACE_TYPE&&!(ace->Header.AceFlags&(INHERIT_ONLY_ACE|INHERITED_ACE)),"explicit allow only");
    PSID sid=&ace->SidStart;DWORD flag=EqualSid(sid,user)?1:EqualSid(sid,sy)?2:EqualSid(sid,ba)?4:EqualSid(sid,app)?8:0;
    require(flag&&!(seen&flag),"exact ACL principals");seen|=flag;
    GENERIC_MAPPING mapping{FILE_GENERIC_READ,FILE_GENERIC_WRITE,FILE_GENERIC_EXECUTE,FILE_ALL_ACCESS};
    DWORD mask=ace->Mask;MapGenericMask(&mask,&mapping);
    const DWORD appMask=writable?(FILE_GENERIC_READ|FILE_GENERIC_WRITE|FILE_GENERIC_EXECUTE|DELETE):(FILE_GENERIC_READ|FILE_GENERIC_EXECUTE);
    require(mask==(flag==8?appMask:FILE_ALL_ACCESS),"exact ACL rights");
  }
  require(seen==15,"all and only four exact principals");
  if(writable){
    PACL label=nullptr;PSECURITY_DESCRIPTOR sdLabel=nullptr;
    DWORD labelRc=GetSecurityInfo(h,SE_FILE_OBJECT,LABEL_SECURITY_INFORMATION,nullptr,nullptr,nullptr,&label,&sdLabel);
    Free labelGuard{sdLabel};require(labelRc==ERROR_SUCCESS&&label&&label->AceCount==1,"explicit low mandatory label");
    void* raw=nullptr;require(GetAce(label,0,&raw),"label entry");auto* ml=(SYSTEM_MANDATORY_LABEL_ACE*)raw;
    PSID labelSid=&ml->SidStart;require(ml->Header.AceType==SYSTEM_MANDATORY_LABEL_ACE_TYPE&&ml->Mask==SYSTEM_MANDATORY_LABEL_NO_WRITE_UP&&IsValidSid(labelSid)&&*GetSidSubAuthority(labelSid,*GetSidSubAuthorityCount(labelSid)-1)==SECURITY_MANDATORY_LOW_RID,"exact low label");
  }
}
inline Handle pin_directory(const fs::path& path,bool writable=true){
  Handle pin(CreateFileW(path.c_str(),FILE_LIST_DIRECTORY|FILE_READ_ATTRIBUTES|READ_CONTROL,FILE_SHARE_READ|(writable?FILE_SHARE_WRITE:0),nullptr,OPEN_EXISTING,FILE_FLAG_BACKUP_SEMANTICS|FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
  require(pin.valid(),"pin staged directory");BY_HANDLE_FILE_INFORMATION info{};
  require(GetFileInformationByHandle(pin.h,&info)!=0&&(info.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY)&&!(info.dwFileAttributes&FILE_ATTRIBUTE_REPARSE_POINT),"ordinary directory");final_identity(pin.h,path);
  return pin;
}
class VerifiedBundle {
  fs::path root_;std::map<std::wstring,ManifestEntry> exact_;std::set<std::wstring> dirs_;
  std::vector<Handle> pinned_;
  std::vector<size_t> stagePins_;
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
    require(root==root.lexically_normal()&&root.is_absolute()&&root.root_name().native().size()==2&&root.root_name().native().back()==L':'&&!expected.empty()&&expected.size()<=2048,"absolute manifest-owned bundle");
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
    for(auto at=chain.rbegin();at!=chain.rend();++at){
      bool stage=*at==root_;if(stage)stagePins_.push_back(pinned_.size());pinned_.push_back(pin_directory(*at,!stage));
    }
    std::set<std::wstring> dirAliases;for(auto& d:dirs_){require(dirAliases.insert(folded(d)).second,"casefold unique stage directory");stagePins_.push_back(pinned_.size());pinned_.push_back(pin_directory(root_/d,false));}
    compare_inventory();
    for(const auto& pair:exact_){
      const auto& item=pair.second;
      Handle file(CreateFileW((root_/item.relative).c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
      require(file.valid(),"pin staged file");BY_HANDLE_FILE_INFORMATION info{};
      require(GetFileInformationByHandle(file.h,&info)!=0&&!(info.dwFileAttributes&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT))&&info.nNumberOfLinks==1,"ordinary single-link pinned file");final_identity(file.h,root_/item.relative);
      const uint64_t bytes=(uint64_t(info.nFileSizeHigh)<<32)|info.nFileSizeLow;
      require(bytes==item.bytes&&digest_file(file.h,bytes)==item.sha256,"exact staged SHA-256");
      stagePins_.push_back(pinned_.size());pinned_.push_back(std::move(file));
    }
    compare_inventory();std::printf("verified immutable authored bundle %zu files, %llu bytes\n",exact_.size(),(unsigned long long)total);std::fflush(stdout);
  }
  const fs::path& root()const{return root_;}
  fs::path file(const std::wstring& relative)const{require(exact_.count(relative)==1,"manifest-owned file");return root_/relative;}
  fs::path directory(const std::wstring& relative)const{require(dirs_.count(relative)==1,"manifest-owned directory");return root_/relative;}
  std::string sha(const std::wstring& relative)const{auto it=exact_.find(relative);require(it!=exact_.end(),"manifest owned digest");return it->second.sha256;}
  void recheck()const{compare_inventory();}
  void verify_acl(PSID user,PSID app)const{for(size_t i:stagePins_)exact_acl(pinned_[i].h,user,app,false);}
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
enum class AuthoredFixture { PipeV1, MangoV2, MangoCallbackV2, PipeNoRead, PipeStall, NativeSourceV2
#ifdef TSUGI_READER_SHARED_RUNTIME_QA
, SharedProbe
#endif
#ifdef TSUGI_REDO_DETACHED_QA
, DetachedRedo
#endif
#ifdef TSUGI_SCANCORE_AUTHORED_QA
, ScancoreAuthored
#endif
};
// Private native wrapper owns this value from sealed native approval; it
// receives no renderer paths and never includes arbitrary command arguments.
struct NativeSourceInputs {
    const VerifiedBundle& source;
    const std::vector<std::wstring>& runtimeClasspath;
    std::wstring jarRelative;
};
#ifdef TSUGI_READER_SHARED_RUNTIME_QA
struct SharedProbeInputs {
    // All paths constructed by the disposable native test worker. Both
    // bundle objects remain held; no arbitrary production command seam.
    const VerifiedBundle& source;
    const std::vector<std::wstring>& runtimeClasspath;
    fs::path peerJar,peerData,privateSentinel;
};
#endif
#ifdef TSUGI_REDO_DETACHED_QA
enum class RedoProbeMode { Link, Inventory, Session };
struct DetachedRedoInputs {
    const std::vector<std::wstring>& classpath;
    RedoProbeMode mode;
    uint16_t port;
};
#endif
#ifdef TSUGI_SCANCORE_AUTHORED_QA
// Controlled fixture-only launcher; no renderer or arbitrary command entry.
enum class ScancoreAuthoredMode { Control, Reading };
struct ScancoreAuthoredInputs {
    const std::vector<std::wstring>& classpath;
    ScancoreAuthoredMode mode;
    fs::path sentinel;
    uint16_t port;
};
#endif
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
    if(!drained(2000))std::fputs("owned Job failed to report active=0 before kill-on-close guard\n",stderr);
    // Last handle close is still a kernel kill-on-close guard.
  }
public:
  OrdinaryChild(const VerifiedBundle& bundle,PSID exactProfile,const fs::path& privateData,AuthoredFixture fixture,const NativeSourceInputs* admitted=nullptr
#ifdef TSUGI_READER_SHARED_RUNTIME_QA
    ,const SharedProbeInputs* probe=nullptr
#endif
#ifdef TSUGI_REDO_DETACHED_QA
    ,const DetachedRedoInputs* redo=nullptr
#endif
#ifdef TSUGI_SCANCORE_AUTHORED_QA
    ,const ScancoreAuthoredInputs* scancore=nullptr
#endif
    ):bundle_(bundle){
    require(exactProfile&&IsValidSid(exactProfile)&&privateData.is_absolute(),"exact owned profile");
    Handle token;require(OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&token.h)!=0,"parent token");
    require(tokenword(token.h,TokenElevation)==0&&tokenword(token.h,TokenIsAppContainer)==0&&integrity(token.h)==SECURITY_MANDATORY_MEDIUM_RID&&!admin_enabled(token.h),"genuine non-elevated medium parent");
    auto parentUser=tokeninfo(token.h,TokenUser);auto user=reinterpret_cast<TOKEN_USER*>(parentUser.data())->User.Sid;
    const DWORD session=tokenword(token.h,TokenSessionId);require(session!=0,"interactive parent session");
    require((fixture==AuthoredFixture::NativeSourceV2)==(admitted!=nullptr),"exact native source launch mode");
#ifdef TSUGI_READER_SHARED_RUNTIME_QA
    require((fixture==AuthoredFixture::SharedProbe)==(probe!=nullptr)&&!(admitted&&probe),"exact QA probe mode");
    const bool shared=admitted||probe;
#else
    const bool shared=admitted!=nullptr;
#endif
#ifdef TSUGI_REDO_DETACHED_QA
    require((fixture==AuthoredFixture::DetachedRedo)==(redo!=nullptr)&&!(redo&&shared),"exact detached Redo QA mode");
#endif
#ifdef TSUGI_SCANCORE_AUTHORED_QA
    require((fixture==AuthoredFixture::ScancoreAuthored)==(scancore!=nullptr)&&!(scancore&&shared),"exact Scancore authored QA mode");
#ifdef TSUGI_REDO_DETACHED_QA
    require(!(scancore&&redo),"exclusive fixture mode");
#endif
#endif
    PSID runtimeSid=nullptr;
    struct SidFree{PSID p;~SidFree(){if(p)LocalFree(p);}}sidGuard{nullptr};
    if(shared){
        require(ConvertStringSidToSidW(L"S-1-15-2-1",&runtimeSid)!=0,"public runtime SID");
        sidGuard.p=runtimeSid;
        bundle_.verify_acl(user,runtimeSid);
        if(admitted){admitted->source.verify_acl(user,exactProfile);admitted->source.recheck();}
#ifdef TSUGI_READER_SHARED_RUNTIME_QA
        if(probe){probe->source.verify_acl(user,exactProfile);probe->source.recheck();}
#endif
    }else bundle_.verify_acl(user,exactProfile);
    const auto bundleName=folded(bundle_.root().lexically_normal().generic_wstring())+L"/";
    const auto dataName=folded(privateData.lexically_normal().generic_wstring())+L"/";
    require(bundleName.rfind(dataName,0)!=0&&dataName.rfind(bundleName,0)!=0,"separate immutable/writable roots");
    require(privateData==privateData.lexically_normal()&&privateData.root_name().native().size()==2,"canonical data root");
    std::vector<fs::path> chain;for(auto p=privateData;p!=p.root_path();p=p.parent_path())chain.push_back(p);
    for(auto at=chain.rbegin();at!=chain.rend();++at)dataPins_.push_back(pin_directory(*at));
    exact_acl(dataPins_.back().h,user,exactProfile,true);
    bundle_.recheck();
    const auto java=bundle_.file(L"jre/bin/java.exe");
    std::wstring classpath,mainAndArgs,agentArg;
    if(admitted){
        auto sourceName=folded(admitted->source.root().generic_wstring())+L"/";
        require(sourceName.rfind(bundleName,0)!=0&&bundleName.rfind(sourceName,0)!=0&&sourceName.rfind(dataName,0)!=0&&dataName.rfind(sourceName,0)!=0,"separate native source immutable/private roots");
        require(!admitted->runtimeClasspath.empty()&&admitted->runtimeClasspath.size()<=128,"exact thin native classpath");
        std::set<std::wstring> unique;
        for(auto& path:admitted->runtimeClasspath){
            require(relative(path)&&path.rfind(L"host/",0)==0&&unique.insert(folded(path)).second,"manifest-owned native classpath");
            if(!classpath.empty())classpath+=L";";classpath+=bundle_.file(path).wstring();
        }
        const auto agent=bundle_.file(L"host/agent.jar");
        require(unique.count(L"host/agent.jar")==1,"exact native terminal agent");
        agentArg=quote(L"-javaagent:"+agent.wstring())+L" ";
        const auto jar=admitted->source.file(admitted->jarRelative);
        const auto sha=admitted->source.sha(admitted->jarRelative);
        mainAndArgs=L"mango.host.MainKt tsugi-native-reader-pipe "+quote(jar.wstring())+L" "+std::wstring(sha.begin(),sha.end());
    }else
#ifdef TSUGI_READER_SHARED_RUNTIME_QA
    if(probe){
        require(!probe->runtimeClasspath.empty()&&probe->runtimeClasspath.size()<=128,"exact thin probe classpath");
        std::set<std::wstring> unique;
        for(auto& path:probe->runtimeClasspath){
            require(relative(path)&&path.rfind(L"host/",0)==0&&unique.insert(folded(path)).second,"exact thin probe classpath path");
            if(!classpath.empty())classpath+=L";";classpath+=bundle_.file(path).wstring();
        }
        const auto own=probe->source.file(L"probe.jar");
        classpath+=L";"+own.wstring();
        mainAndArgs=L"TsugiSharedRuntimeProbe "+quote(bundle_.root().wstring())+L" "+
            quote(own.wstring())+L" "+quote(privateData.wstring())+L" "+
            quote(probe->peerJar.wstring())+L" "+quote(probe->peerData.wstring())+L" "+
            quote(probe->privateSentinel.wstring());
    }else
#endif
#ifdef TSUGI_REDO_DETACHED_QA
    if(redo){
      // Only the independently reviewed 14-JAR detached pack and the
      // exact authored class directory may enter the QA classpath.
      require(redo->classpath.size()==14&&redo->port>0,"exact detached Redo QA inputs");
      classpath=bundle_.directory(L"qa-classes").wstring();
      std::set<std::wstring> unique;
      for(const auto& path:redo->classpath){
        require(relative(path)&&path.rfind(L"split/",0)==0&&path.size()>4&&path.substr(path.size()-4)==L".jar"&&unique.insert(folded(path)).second,"exact detached Redo QA classpath");
        classpath+=L";"+bundle_.file(path).wstring();
      }
      const wchar_t* mode=nullptr;
      switch(redo->mode){
        case RedoProbeMode::Link:mode=L"link";break;
        case RedoProbeMode::Inventory:mode=L"inventory";break;
        case RedoProbeMode::Session:mode=L"session";break;
      }
      require(mode!=nullptr,"fixed detached Redo QA mode");
      mainAndArgs=L"ContainedRedoProbe "+std::wstring(mode)+L" "+std::to_wstring(redo->port);
    }else
#endif
#ifdef TSUGI_SCANCORE_AUTHORED_QA
    if(scancore){
      // Exact staged public runtime21 jars + separately pinned terminal
      // override and authored probe; explicitly no wildcard/classpath input.
      require(!scancore->classpath.empty()&&scancore->classpath.size()<=128&&scancore->port>0,"exact authored Scancore inputs");
      require(scancore->sentinel.is_absolute()&&scancore->sentinel==scancore->sentinel.lexically_normal()&&
              scancore->sentinel.filename()==L"fixture-sentinel.txt","exact parent-only authored sentinel");
      classpath=bundle_.directory(L"qa-classes").wstring()+L";"+bundle_.file(L"terminal-override.jar").wstring();
      std::set<std::wstring> unique;
      for(const auto& path:scancore->classpath){
        require(relative(path)&&path.rfind(L"host/",0)==0&&path.size()>4&&path.substr(path.size()-4)==L".jar"&&unique.insert(folded(path)).second,"exact authored Scancore classpath");
        classpath+=L";"+bundle_.file(path).wstring();
      }
      // Fixture JAR is loaded via the exact verified native fixture owner
      // command, never added to classpath or selected by the renderer.
      bundle_.file(L"fixture/testext.jar");
      const wchar_t* mode=nullptr;
      switch(scancore->mode){case ScancoreAuthoredMode::Control:mode=L"control";break;case ScancoreAuthoredMode::Reading:mode=L"reading";break;}
      require(mode!=nullptr,"fixed Scancore authored mode");
      mainAndArgs=L"ContainedScancoreProbe "+std::wstring(mode)+L" "+quote(privateData.wstring())+L" "+
          quote(scancore->sentinel.wstring())+L" "+std::to_wstring(scancore->port);
    }else
#endif
    if(fixture!=AuthoredFixture::MangoV2&&fixture!=AuthoredFixture::MangoCallbackV2){
      classpath=bundle_.directory(L"classes").wstring();mainAndArgs=L"TsugiPipeFixture "+std::wstring(fixture==AuthoredFixture::PipeNoRead?L"no-read":fixture==AuthoredFixture::PipeStall?L"stall":L"normal");
    }else{
      classpath=bundle_.file(L"host/tsugi-mango-pipe.jar").wstring()+L";"+bundle_.file(L"host/runtime.jar").wstring()+L";"+bundle_.file(L"host/bcprov.jar").wstring();
      const auto fixtureJar=bundle_.file(L"fixture.jar");
      auto sha=bundle_.sha(L"fixture.jar");
      if(fixture==AuthoredFixture::MangoCallbackV2){
        const auto agent=bundle_.file(L"host/agent.jar");
        classpath+=L";"+agent.wstring();agentArg=quote(L"-javaagent:"+agent.wstring())+L" ";
      }
      mainAndArgs=L"mango.host.MainKt "+std::wstring(fixture==AuthoredFixture::MangoCallbackV2?L"tsugi-fixture-callback-pipe ":L"tsugi-fixture-pipe ")+quote(fixtureJar.wstring())+L" "+std::wstring(sha.begin(),sha.end());
    }
    const auto data=privateData.wstring();const auto tmp=(privateData/L"tmp").wstring(),profile=(privateData/L"profile").wstring();
    dataPins_.push_back(pin_directory(tmp));exact_acl(dataPins_.back().h,user,exactProfile,true);dataPins_.push_back(pin_directory(profile));exact_acl(dataPins_.back().h,user,exactProfile,true);
    std::wstring command=quote(java.wstring())+L" -XX:+UseSerialGC -Xmx256m -Xss512k -XX:TieredStopAtLevel=1 -XX:-UsePerfData -Djava.awt.headless=true "+
      quote(L"-Djava.io.tmpdir="+tmp)+L" "+quote(L"-Duser.home="+profile)+L" "+agentArg+L"-cp "+quote(classpath)+L" "+mainAndArgs;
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
    ULONG64 mitigations=PROCESS_CREATION_MITIGATION_POLICY_IMAGE_LOAD_NO_REMOTE_ALWAYS_ON|PROCESS_CREATION_MITIGATION_POLICY_IMAGE_LOAD_NO_LOW_LABEL_ALWAYS_ON|PROCESS_CREATION_MITIGATION_POLICY_IMAGE_LOAD_PREFER_SYSTEM32_ALWAYS_ON;
    AttributeList attributes(3);attributes.add(PROC_THREAD_ATTRIBUTE_MITIGATION_POLICY,&mitigations,sizeof(mitigations));attributes.add(PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,&caps,sizeof(caps));attributes.add(PROC_THREAD_ATTRIBUTE_HANDLE_LIST,allowed,sizeof(allowed));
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
      auto package=tokeninfo(childToken.h,TokenAppContainerSid),capabilities=tokeninfo(childToken.h,TokenCapabilities),childUser=tokeninfo(childToken.h,TokenUser);
      require(EqualSid(reinterpret_cast<TOKEN_USER*>(childUser.data())->User.Sid,user)&&tokenword(childToken.h,TokenSessionId)==session,"exact same user SID and session");
      PROCESS_MITIGATION_IMAGE_LOAD_POLICY imagePolicy{};
      require(GetProcessMitigationPolicy(process_.h,ProcessImageLoadPolicy,&imagePolicy,sizeof(imagePolicy))&&imagePolicy.NoRemoteImages&&imagePolicy.NoLowMandatoryLabelImages&&imagePolicy.PreferSystem32Images,"actual image load mitigation flags");
      std::puts("actual mitigation: NoRemote=1 NoLowLabel=1 PreferSystem32=1; same user SID/session");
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
      if(admitted){bundle_.verify_acl(user,runtimeSid);admitted->source.recheck();admitted->source.verify_acl(user,exactProfile);}
#ifdef TSUGI_READER_SHARED_RUNTIME_QA
      if(probe){bundle_.verify_acl(user,runtimeSid);probe->source.recheck();probe->source.verify_acl(user,exactProfile);}
#endif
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
#ifdef TSUGI_REDO_DETACHED_QA
  // Test-only missing startup gate expects 2, not arbitrary success.
  void wait_redo(DWORD deadline,DWORD expected){
    require(expected==0||expected==2,"exact detached test expected exit");
    if(WaitForSingleObject(process_.h,deadline)!=WAIT_OBJECT_0){cancel();require(false,"ordinary detached fixture timeout");}
    DWORD code=0;require(GetExitCodeProcess(process_.h,&code)!=0,"actual detached child exit");
    if(code!=expected||!drained(2000)){
      // Observation before cancellation; never change the acceptance predicate.
      JOBOBJECT_BASIC_ACCOUNTING_INFORMATION active{};
      const BOOL queried=QueryInformationJobObject(job_.h,JobObjectBasicAccountingInformation,&active,sizeof(active),nullptr);
      std::fprintf(stderr,"REDO_QA_CHILD_STATUS reason=%s expected=%lu actual=%lu queried=%u active=%lu\n",
        code!=expected?"wrong-exit":"not-drained",expected,code,queried?1u:0u,queried?active.ActiveProcesses:0ul);
      cancel();require(false,"ordinary detached fixture wrong exit or active Job");
    }
    finished_=true;std::fprintf(stderr,"ordinary detached fixture actual exit %lu; Job active0 naturally\n",code);
  }
#endif
  void wait_clean(DWORD deadline){
    if(WaitForSingleObject(process_.h,deadline)!=WAIT_OBJECT_0){cancel();require(false,"ordinary fixture timeout");}
    DWORD code=0;require(GetExitCodeProcess(process_.h,&code)!=0,"child exit");
    if(code!=0||!drained(2000)){cancel();require(false,"ordinary fixture unclean exit or Job");}
    finished_=true;std::puts("ordinary fixture process exit0; Job active0 naturally");std::fflush(stdout);
  }
};
} // namespace tsugi_reader_lab
