// Authored-only standard-account smoke for the exact actual app's native ABI.
// Same original bundle file/dir share pins as Rust; never launches publisher.
#include "../../packages/desktop/core/src/native_reader_containment/wrapper.cpp"
#include <array>
#include <psapi.h>
#pragma comment(lib,"psapi.lib")
namespace {
std::wstring token_name(){
 BYTE random[16]{};require(BCryptGenRandom(nullptr,random,sizeof(random),BCRYPT_USE_SYSTEM_PREFERRED_RNG)==0,"random owned fixture identity");
 std::wstring out;for(auto b:random){out+=L"0123456789abcdef"[b>>4];out+=L"0123456789abcdef"[b&15];}return out;
}
Handle source_dir(const fs::path& path){
 Handle h(CreateFileW(path.c_str(),FILE_LIST_DIRECTORY|FILE_READ_ATTRIBUTES,FILE_SHARE_READ|FILE_SHARE_WRITE,nullptr,OPEN_EXISTING,
    FILE_FLAG_BACKUP_SEMANTICS|FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
 require(h.valid(),"Rust-equivalent source directory pin");BY_HANDLE_FILE_INFORMATION info{};
 require(GetFileInformationByHandle(h.h,&info)&& (info.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY)&&!(info.dwFileAttributes&FILE_ATTRIBUTE_REPARSE_POINT),"source directory ordinary");return h;
}
Handle source_file(const fs::path& path){
 Handle h(CreateFileW(path.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
 require(h.valid(),"Rust-equivalent original source file pin");BY_HANDLE_FILE_INFORMATION info{};
 require(GetFileInformationByHandle(h.h,&info)&& !(info.dwFileAttributes&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT)),"source file ordinary");return h;
}
std::string read_exact(HANDLE out,HANDLE err,size_t n,ULONGLONG deadline){
 std::string bytes;bytes.reserve(n);
 while(bytes.size()<n){
  DWORD available=0;require(GetTickCount64()<deadline,"inventory deadline");
  DWORD diagnostic=0;
  if(PeekNamedPipe(err,nullptr,0,nullptr,&diagnostic,nullptr))require(diagnostic==0,"authored host diagnostic stream empty");
  require(PeekNamedPipe(out,nullptr,0,nullptr,&available,nullptr)!=0,"inventory pipe");
  if(!available){Sleep(10);continue;}
  char buffer[4096];DWORD read=0;DWORD take=(DWORD)(std::min)({(size_t)available,sizeof(buffer),n-bytes.size()});
  require(ReadFile(out,buffer,take,&read,nullptr)&&read>0,"inventory bytes");
  bytes.append(buffer,read);
 }
 return bytes;
}
}
namespace {
const char* pinned_manifest="53059cc6ab249d61b77b2bf861b640f92610f571307e4006ccbff15003078ee6";
using GenPtr=std::unique_ptr<void,decltype(&tsugi_reader_generation_free)>;
std::wstring file_id(const fs::path& path){
 auto pin=pin_directory(path);FILE_ID_INFO info{};
 require(GetFileInformationByHandleEx(pin.h,FileIdInfo,&info,sizeof(info))!=0,"stage file ID witness");
 return hex(info.FileId.Identifier,sizeof(info.FileId.Identifier));
}
void set_dacl(const fs::path& path,PACL acl){
 require(SetNamedSecurityInfoW(path.wstring().data(),SE_FILE_OBJECT,DACL_SECURITY_INFORMATION|PROTECTED_DACL_SECURITY_INFORMATION,nullptr,nullptr,acl,nullptr)==ERROR_SUCCESS,"explicit synthetic test ACL changed");
}
struct SavedDacl{
 PSECURITY_DESCRIPTOR sd=nullptr;PACL acl=nullptr;fs::path path;
 explicit SavedDacl(fs::path p):path(std::move(p)){
  require(GetNamedSecurityInfoW(path.wstring().data(),SE_FILE_OBJECT,DACL_SECURITY_INFORMATION,nullptr,nullptr,&acl,nullptr,&sd)==ERROR_SUCCESS&&acl&&sd,"save exact disposable ACL");
 }
 void restore(){set_dacl(path,acl);}
 ~SavedDacl(){if(sd)LocalFree(sd);}
};
PACL descriptor_dacl(Sd& sd){
 BOOL present=FALSE,defaulted=FALSE;PACL acl=nullptr;
 require(GetSecurityDescriptorDacl(sd.p,&present,&acl,&defaulted)!=0&&present&&acl,"test DACL");
 return acl;
}
void actual_inventory(Generation& generation,const fs::path& hostRoot){
  const auto cold=GetTickCount64();
  auto data=hostRoot/(L"host-"+token_name());HANDLE input=nullptr,output=nullptr,errors=nullptr;
  std::unique_ptr<void,decltype(&tsugi_reader_child_free)> child(tsugi_reader_child(&generation,data.c_str(),&input,&output,&errors),tsugi_reader_child_free);
  require(child!=nullptr,"actual exact contained child");
  Handle in(input),out(output),err(errors);
  const std::array<unsigned char,22> request{0,0,0,18,2,1,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0};
  DWORD wrote=0;require(WriteFile(in.h,request.data(),request.size(),&wrote,nullptr)&&wrote==request.size(),"exact inventory request");
  auto deadline=GetTickCount64()+15000;auto prefix=read_exact(out.h,err.h,4,deadline);
  uint32_t size=0;for(unsigned char c:prefix)size=(size<<8)|c;require(size>19&&size<=2*1024*1024+19,"bounded typed frame");
  auto response=read_exact(out.h,err.h,size,deadline);
  require(response[0]==2&&response[1]==1&&response[9]==1&&response[18]==1,"exact V2 inventory header");
  for(size_t i=2;i<18;i++)if(i!=9)require(response[i]==0,"exact V2 seq/source witness");
  auto body=response.substr(19);
  require(body.find("922337203685477000")!=std::string::npos&&body.find("-922337203685477000")!=std::string::npos&&body.find("cover-by-manga")!=std::string::npos,"exact authored inventory data");
  require(tsugi_reader_child_alive(child.get())==1,"owned child alive after inventory");
  PROCESS_MEMORY_COUNTERS_EX memory{};memory.cb=sizeof(memory);
  auto* native=static_cast<Child*>(child.get());
  require(GetProcessMemoryInfo(native->owned->process_handle(),reinterpret_cast<PROCESS_MEMORY_COUNTERS*>(&memory),sizeof(memory))!=0,"actual contained process memory");
  std::printf("GENERATION_INVENTORY elapsed_ms=%llu working_set_bytes=%llu private_bytes=%llu\n",
    (unsigned long long)(GetTickCount64()-cold),(unsigned long long)memory.WorkingSetSize,(unsigned long long)memory.PrivateUsage);
  in.reset();require(tsugi_reader_child_close(child.get(),2000)==1,"owned clean EOF and Job0");child.reset();

  std::puts("PERSISTENT_GENERATION_ACTUAL_INVENTORY_JOB0_OK");
}
}
int wmain(int argc,wchar_t**argv){
 try{
  require(argc==6&&std::wstring(argv[1])==L"--mango","fixture smoke arguments");
  std::wstring mode=argv[5];
  require(mode==L"first"||mode==L"reuse"||mode==L"recover"||mode==L"wrong-manifest"||mode==L"bad-root-acl"||mode==L"bad-stage-acl"||mode==L"bad-bytes"||mode==L"bad-pending"||mode==L"long-path","exact fixture diagnostic mode");
  auto root=fs::absolute(argv[2]).lexically_normal();auto entries=load_manifest_tsv(argv[3]);
  require(entries.size()==256,"exact manifest entries");
  std::vector<Handle> pins;
  std::vector<fs::path> chain;for(auto p=root;p!=p.root_path();p=p.parent_path())chain.push_back(p);
  for(auto i=chain.rbegin();i!=chain.rend();i++)pins.push_back(source_dir(*i));
  std::set<fs::path> dirs;
  for(auto&entry:entries){for(auto p=fs::path(entry.relative).parent_path();!p.empty();p=p.parent_path())dirs.insert(p);}
  for(auto& dir:dirs)pins.push_back(source_dir(root/dir));
  pins.push_back(source_file(root/L"manifest.json"));
  LARGE_INTEGER manifestSize{};require(GetFileSizeEx(pins.back().h,&manifestSize)&&manifestSize.QuadPart>0&&manifestSize.QuadPart<=1024*1024,"manifest exact bounds");
  require(digest_file(pins.back().h,manifestSize.QuadPart)=="53059cc6ab249d61b77b2bf861b640f92610f571307e4006ccbff15003078ee6","exact original pinned manifest digest");
  for(auto& entry:entries){
    auto file=source_file(root/entry.relative);LARGE_INTEGER size{};
    require(GetFileSizeEx(file.h,&size)&&uint64_t(size.QuadPart)==entry.bytes,"exact source bytes before stage");pins.push_back(std::move(file));
  }
  std::printf("RUST_EQUIVALENT_ORIGINAL_PINS_OK count=%zu\n",pins.size());std::fflush(stdout);

  auto hostRoot=fs::absolute(argv[4]).lexically_normal();
  require(hostRoot.filename()==L"reader-host"&&hostRoot.parent_path().filename().wstring().rfind(L"TSUGI-native-reader-fixture-",0)==0,"exact disposable native root");
  Handle token;require(OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&token.h)!=0,"standard parent token");
  auto info=tokeninfo(token.h,TokenUser);auto user=reinterpret_cast<TOKEN_USER*>(info.data())->User.Sid;
  auto who=sidstr(user);Sd rootAcl(L"O:"+who+L"D:P(A;OICI;FA;;;"+who+L")");
  if(mode==L"first"||mode==L"long-path"){require(CreateDirectoryW(hostRoot.c_str(),&rootAcl.attrs)!=0,"fresh exact CurrentUser-style native host root");}
  std::vector<Entry> raw;for(auto& e:entries)raw.push_back({e.relative.c_str(),e.bytes,e.sha256.c_str()});
  const auto key=generation_key(pinned_manifest);
  require(key==L"kmczzrvlesowdn33fp4gdnsa7etbb5lrgb7eabwmx7yvaayhr3ta","independent exact full-digest base32 witness");
  const auto stage=hostRoot/(L"g-"+key),pending=hostRoot/(L"p-"+key);
  auto make=[&](const char* hash){return GenPtr(tsugi_reader_generation(root.c_str(),hostRoot.c_str(),hash,raw.data(),raw.size()),tsugi_reader_generation_free);};
  if(mode==L"long-path"){
    auto bad=make(pinned_manifest);
    require(!bad&&tsugi_reader_last_phase()==17&&GetFileAttributesW(stage.c_str())==INVALID_FILE_ATTRIBUTES&&GetFileAttributesW(pending.c_str())==INVALID_FILE_ATTRIBUTES,"unsupported long profile refused before any stage/copy");
    std::puts("PERSISTENT_LONG_PROFILE_EXPLICITLY_REFUSED");return 0;
  }
  if(mode==L"wrong-manifest"){
    auto id=file_id(stage);std::string wrong(64,'0');auto bad=make(wrong.c_str());
    require(!bad&&file_id(stage)==id&&GetFileAttributesW(pending.c_str())==INVALID_FILE_ATTRIBUTES,"wrong manifest rejected without generation changes");
    std::puts("PERSISTENT_WRONG_MANIFEST_REFUSED");return 0;
  }
  if(mode==L"bad-root-acl"||mode==L"bad-stage-acl"){
    // Disposable own fixture only. Intentionally add an extra Everyone read
    // ACE, require refusal, then restore the exact saved descriptor.
    auto target=mode==L"bad-root-acl"?hostRoot:stage;SavedDacl prior(target);
    std::wstring changed;
    if(mode==L"bad-root-acl")changed=L"O:"+who+L"D:P(A;OICI;FA;;;"+who+L")(A;;GR;;;WD)";
    else{
      auto rootPin=pin_directory(hostRoot);auto name=stable_profile_name(rootPin.h,user);
      PSID sid=nullptr;require(SUCCEEDED(DeriveAppContainerSidFromAppContainerName(name.c_str(),&sid))&&sid,"diagnostic derived profile SID");
      auto app=sidstr(sid);FreeSid(sid);
      changed=L"O:"+who+L"D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;"+who+L")(A;OICI;GRGX;;;"+app+L")(A;;GR;;;WD)";
    }
    Sd badAcl(changed);set_dacl(target,descriptor_dacl(badAcl));
    auto bad=make(pinned_manifest);prior.restore();
    require(!bad,"weakened ACL rejected before child");
    std::puts(mode==L"bad-root-acl"?"PERSISTENT_ROOT_ACL_REFUSED":"PERSISTENT_STAGE_ACL_REFUSED");return 0;
  }
  if(mode==L"bad-bytes"){
    auto id=file_id(stage);
    Handle file(CreateFileW((stage/L"licenses/NOTICE-Mango").c_str(),GENERIC_READ|GENERIC_WRITE,0,nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
    BYTE b=0;DWORD n=0;LARGE_INTEGER zero{};
    require(file.valid()&&ReadFile(file.h,&b,1,&n,nullptr)&&n==1&&SetFilePointerEx(file.h,zero,nullptr,FILE_BEGIN),"owned disposable file tamper");
    b^=0x40;require(WriteFile(file.h,&b,1,&n,nullptr)&&n==1&&FlushFileBuffers(file.h),"same-size disposable file tamper");file.reset();
    auto bad=make(pinned_manifest);
    require(!bad&&file_id(stage)==id&&GetFileAttributesW(pending.c_str())==INVALID_FILE_ATTRIBUTES,"same-size tampered generation refused, not recopied");
    std::puts("PERSISTENT_STAGE_BYTES_REFUSED_NO_REPLACEMENT");return 0;
  }
  if(mode==L"recover"||mode==L"bad-pending"){
    require(GetFileAttributesW(pending.c_str())==INVALID_FILE_ATTRIBUTES,"no existing pending generation before controlled restart");
    require(MoveFileExW(stage.c_str(),pending.c_str(),MOVEFILE_WRITE_THROUGH)!=0,"owned test interrupted atomic publication");
    auto id=file_id(pending);
    auto gen=make(pinned_manifest);
    if(mode==L"bad-pending"){
      require(!gen&&file_id(pending)==id&&GetFileAttributesW(stage.c_str())==INVALID_FILE_ATTRIBUTES,"damaged pending refused with no recopy or deletion");
      std::puts("PERSISTENT_INTERRUPTED_DAMAGED_PENDING_REFUSED");return 0;
    }
    require(gen!=nullptr,"complete pending recovered");
    auto& generation=*static_cast<Generation*>(gen.get());
    require(generation.copied_bytes==0&&generation.recovered_pending&&file_id(stage)==id,"same complete pending object recovered without copy");
    std::printf("GENERATION_WITNESS mode=%ls pid=%lu profile=%ls stage_id=%ls copied=%llu\n",mode.c_str(),GetCurrentProcessId(),generation.profile->name.c_str(),id.c_str(),(unsigned long long)generation.copied_bytes);
    actual_inventory(generation,hostRoot);return 0;
  }
  const auto start=GetTickCount64();
  auto gen=make(pinned_manifest);
  if(!gen){std::printf("PERSISTENT_GENERATION_REFUSED_PHASE=%u\n",tsugi_reader_last_phase());return 2;}
  auto& generation=*static_cast<Generation*>(gen.get());
  const auto id=file_id(stage);
  require(!generation.recovered_pending&&generation.copied_bytes==(mode==L"first"?199626003ull:0ull),"truthful stage copy/reuse witness");
  std::printf("GENERATION_WITNESS mode=%ls pid=%lu profile=%ls stage_id=%ls copied=%llu\n",mode.c_str(),GetCurrentProcessId(),generation.profile->name.c_str(),id.c_str(),(unsigned long long)generation.copied_bytes);
  std::printf("GENERATION_READY measured_ms=%llu\n",(unsigned long long)(GetTickCount64()-start));
  actual_inventory(generation,hostRoot);
  return 0;
 }catch(const std::exception&){std::printf("PERSISTENT_GENERATION_SMOKE_REFUSED_PHASE=%u\n",tsugi_reader_last_phase());return 4;}
}
