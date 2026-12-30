// Authored-only standard-account smoke for the exact actual app's native ABI.
// Same original bundle file/dir share pins as Rust; never launches publisher.
#define UNICODE
#define _UNICODE
#include "../../packages/desktop/core/src/native_reader_containment/wrapper.cpp"
#include <array>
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
int wmain(int argc,wchar_t**argv){
 try{
  require(argc==4&&std::wstring(argv[1])==L"--mango","fixture smoke arguments");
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
  wchar_t temp[32768]{};DWORD len=GetEnvironmentVariableW(L"TEMP",temp,32768);require(len>0&&len<32768,"owned standard temp");
  auto profileRoot=fs::path(temp)/ (L"TSUGI-native-reader-fixture-"+token_name());
  require(CreateDirectoryW(profileRoot.c_str(),nullptr)!=0,"fresh disposable profile root");
  auto parent=profileRoot/L"native-reader-host-fixtures";
  Handle token;require(OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&token.h)!=0,"standard parent token");
  auto info=tokeninfo(token.h,TokenUser);auto user=reinterpret_cast<TOKEN_USER*>(info.data())->User.Sid;
  auto who=sidstr(user);Sd acl(L"O:"+who+L"D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;"+who+L")");
  require(CreateDirectoryW(parent.c_str(),&acl.attrs)!=0,"native owned host fixture root");
  const auto stage=parent/(L"stage-"+token_name()),data=parent/(L"host-"+token_name());
  std::vector<Entry> raw;
  for(auto& e:entries)raw.push_back({e.relative.c_str(),e.bytes,e.sha256.c_str()});
  auto name=L"TSUGI.fixture."+token_name();
  std::unique_ptr<void,decltype(&tsugi_reader_generation_free)> generation(tsugi_reader_generation(name.c_str(),root.c_str(),stage.c_str(),raw.data(),raw.size()),tsugi_reader_generation_free);
  if(!generation){std::printf("WRAPPER_GENERATION_REFUSED_PHASE=%u\n",tsugi_reader_last_phase());return 2;}
  std::puts("WRAPPER_GENERATION_WITH_ORIGINAL_PINS_OK");std::fflush(stdout);
  HANDLE input=nullptr,output=nullptr,errors=nullptr;
  std::unique_ptr<void,decltype(&tsugi_reader_child_free)> child(tsugi_reader_child(generation.get(),data.c_str(),&input,&output,&errors),tsugi_reader_child_free);
  if(!child){std::printf("WRAPPER_CHILD_REFUSED_PHASE=%u\n",tsugi_reader_last_phase());return 3;}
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
  in.reset();require(tsugi_reader_child_close(child.get(),2000)==1,"owned clean EOF and Job0");child.reset();
  std::puts("WRAPPER_ACTUAL_STANDARD_CONTAINED_INVENTORY_JOB0_OK");return 0;
 }catch(const std::exception&){std::printf("WRAPPER_SMOKE_REFUSED_PHASE=%u\n",tsugi_reader_last_phase());return 4;}
}
