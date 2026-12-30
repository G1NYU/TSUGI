#pragma once
// Private contained Komga fixture ONLY. Include after ordinary_controller.hpp.
#include "komga-callback-fixture.hpp"
#include "ordinary_controller.hpp"
#include <memory>
namespace tsugi_reader_lab::komga_lab {
using namespace tsugi_komga_fixture;
inline void contains(std::string_view text,std::string_view literal){
  check(text.find(literal)!=std::string_view::npos,"Komga fixture exact returned field");
}
// Test-only extraction of exact returned raw object; never reconstruct a
// chapter or page locator from title/number and never dispatch a URL directly.
inline void number_field(const std::string& text,const std::string& key,std::string_view expected,std::string_view alternate=""){
  const std::string prefix="\""+key+"\":";auto at=text.find(prefix);check(at!=std::string::npos,"Komga fixture missing numeric field");
  at+=prefix.size();auto end=at;while(end<text.size()&&((text[end]>='0'&&text[end]<='9')||text[end]=='.'||text[end]=='-'))++end;
  auto value=std::string_view(text).substr(at,end-at);check(end<text.size()&&(text[end]==','||text[end]=='}'||text[end]==']')&&(value==expected||(!alternate.empty()&&value==alternate)),"Komga fixture numeric field");
}
inline std::string object_at(const std::string& text,size_t& pos){
  check(pos<text.size()&&text[pos]=='{',"Komga fixture object expected");
  auto start=pos;size_t depth=0;bool quoted=false,escaped=false;
  for(;pos<text.size();++pos){
    char c=text[pos];
    if(quoted){if(escaped)escaped=false;else if(c=='\\')escaped=true;else if(c=='"')quoted=false;continue;}
    if(c=='"'){quoted=true;continue;}
    if(c=='{'){++depth;check(depth<=64,"Komga fixture JSON depth");}
    else if(c=='}'){check(depth>0,"Komga fixture JSON object close");if(--depth==0){++pos;return text.substr(start,pos-start);}}
  }
  throw std::runtime_error("Komga fixture truncated JSON object");
}
inline std::vector<std::string> object_array(const std::string& text,const std::string& key){
  auto prefix="\""+key+"\":[";
  auto pos=text.find(prefix);check(pos!=std::string::npos,"Komga fixture array");pos+=prefix.size();
  std::vector<std::string> rows;
  while(pos<text.size()&&text[pos]!=']'){
    if(!rows.empty()){check(text[pos]==',',"Komga fixture array separator");++pos;}
    check(rows.size()<16,"Komga fixture row limit");
    rows.push_back(object_at(text,pos));
  }
  check(pos<text.size()&&text[pos]==']',"Komga fixture array end");return rows;
}
inline std::string object_field(const std::string& text,const std::string& key){
  auto prefix="\""+key+"\":";
  auto pos=text.find(prefix);check(pos!=std::string::npos,"Komga fixture object field");pos+=prefix.size();
  return object_at(text,pos);
}
class Transport {
  OrdinaryChild& child_;
  Handle in_,out_,err_;
  bool err_end_=false;
  std::string diagnostics_;
  uint64_t outer_=0;
  void drain(){
    while(!err_end_){
      DWORD available=0;
      if(!PeekNamedPipe(err_.h,nullptr,0,nullptr,&available,nullptr)){
        require(GetLastError()==ERROR_BROKEN_PIPE,"Komga fixture stderr end");err_end_=true;return;
      }
      if(!available)return;
      require(diagnostics_.size()+available<=16384,"Komga fixture stderr cap");
      char buf[1024]{};DWORD got=0;
      require(ReadFile(err_.h,buf,min(available,(DWORD)sizeof(buf)),&got,nullptr)&&got>0,"Komga fixture drain stderr");
      diagnostics_.append(buf,got);
    }
  }
  std::string read_exact(size_t n,ULONGLONG deadline){
    std::string bytes;bytes.reserve(n);
    while(bytes.size()<n){
      require(GetTickCount64()<deadline,"Komga fixture absolute response deadline");
      drain();DWORD available=0;
      if(!PeekNamedPipe(out_.h,nullptr,0,nullptr,&available,nullptr)){
        if(!diagnostics_.empty())std::printf("Komga fixture bounded host diagnostic=%.*s\n",(int)diagnostics_.size(),diagnostics_.data());
        require(false,"Komga fixture premature stdout EOF");
      }
      if(available){
        char buf[4096]{};DWORD got=0;auto take=(DWORD)min((size_t)available,min(sizeof(buf),n-bytes.size()));
        require(ReadFile(out_.h,buf,take,&got,nullptr)&&got>0,"Komga fixture read stdout");bytes.append(buf,got);
      }else{require(WaitForSingleObject(child_.process_handle(),0)==WAIT_TIMEOUT,"Komga fixture premature child exit");Sleep(5);}
    }
    return bytes;
  }
  std::string read_frame(ULONGLONG deadline){
    auto length=get_be(read_exact(4,deadline),0,4);
    // Exact fixture responses are small; callback requests are also bounded.
    require(length>=19&&length<=37+MAX_META+MAX_BODY,"Komga fixture incoming frame limit");
    return read_exact((size_t)length,deadline);
  }
  void send(const std::string& bytes){
    // All owned native requests and authored replies fit proven pipe buffer.
    // The independently accepted nested Windows proof covers the cancellation
    // of genuinely blocked large writes; never generalize this fixture limit.
    require(bytes.size()<=4096,"Komga fixture small frame");
    DWORD wrote=0;require(WriteFile(in_.h,bytes.data(),(DWORD)bytes.size(),&wrote,nullptr)&&wrote==bytes.size(),"Komga fixture send");
  }
public:
  Transport(OrdinaryChild& child):child_(child),in_(child.take_stdin()),out_(child.take_stdout()),err_(child.take_stderr()){}
  ~Transport(){if(!diagnostics_.empty())std::printf("Komga fixture bounded host diagnostic=%.*s\n",(int)diagnostics_.size(),diagnostics_.data());}
  std::string inventory(){
    ++outer_;send(request(1,outer_,0,""));
    auto bytes=read_frame(GetTickCount64()+15000);
    require(bytes.substr(0,18)==header(1,outer_,0)&&get_be(bytes,18,1)==1,"Komga fixture inventory exact outer frame, no callback");
    return bytes.substr(19);
  }
  std::string invoke(Purpose purpose,const std::string& raw){
    ++outer_;Route route(purpose,outer_);
    send(request(route.op(),outer_,SOURCE,raw));
    const auto deadline=GetTickCount64()+15000;
    for(;;){
      auto f=read_frame(deadline);
      if(f.substr(0,18)==header(CALLBACK_OP,outer_,SOURCE)){
        try{send(route.handle(f));}catch(const std::runtime_error& e){std::printf("Komga fixture native route refused (op=%u outer=%llu): %s\n",(unsigned)route.op(),(unsigned long long)outer_,e.what());throw;}
      }else{
        const auto kind=route.op()==5?2:1;
        require(route.completed()&&f.substr(0,18)==header(route.op(),outer_,SOURCE)
          &&get_be(f,18,1)==(uint64_t)kind&&f.size()>19,"Komga fixture exact response and route ledger");
        return f.substr(19);
      }
    }
  }
  void reject_cover(){
    ++outer_;send(request(5,outer_,SOURCE,R"json({"cover":"https://forbidden.invalid/cover.png"})json"));
    auto f=read_frame(GetTickCount64()+15000);
    require(f.substr(0,18)==header(5,outer_,SOURCE)&&get_be(f,18,1)==3&&f.substr(19)==R"json({"error":"source-request-failed"})json","Komga fixture unsupported cover refused before callback");
  }
  void finish(){
    in_.reset();child_.wait_clean(10000);drain();
    DWORD n=0;require(!PeekNamedPipe(out_.h,nullptr,0,nullptr,&n,nullptr)&&GetLastError()==ERROR_BROKEN_PIPE&&err_end_&&diagnostics_.empty(),"Komga fixture exact EOF/stderr0/Job0");
  }
};
inline std::string find_chapter(const std::vector<std::string>& chapters,char letter){
  auto url=std::string("\"url\":\"https://fixture.invalid/api/v1/books/s1-")+letter+"\"";
  std::string found;
  for(const auto& row:chapters){
    if(row.find(url)!=std::string::npos){check(found.empty(),"Komga fixture duplicate raw chapter");found=row;}
  }
  check(!found.empty(),"Komga fixture missing exact chapter");
  number_field(found,"chapterNumber","1","1.0");
  contains(found,std::string("\"scanlator\":\"Fixture Translator ")+letter+"\"");
  number_field(found,"dateUpload","1735689600000");
  return found;
}
inline void run(const VerifiedBundle& bundle,const fs::path& data,PSID sid){
  const auto start=GetTickCount64();
  OrdinaryChild child(bundle,sid,data,AuthoredFixture::KomgaV2);
  Transport pipe(child);
  auto inventory=object_array(pipe.inventory(),"sources");
  require(inventory.size()==3,"Komga fixture exact source inventory count");
  for(const auto& expected:std::vector<std::pair<std::string,std::string>>{
    {"4508733312114627536","Komga"},{"8074481155021144106","Komga (2)"},{"5132811728275817394","Komga (3)"}}){
    size_t matches=0;
    for(const auto& row:inventory){
      if(row.find("\"id\":\""+expected.first+"\"")==std::string::npos)continue;
      contains(row,"\"name\":\""+expected.second+"\"");contains(row,"\"lang\":\"all\"");
      contains(row,"\"supportsLatest\":true");
      if(expected.first=="4508733312114627536")contains(row,"\"baseUrl\":\"https://fixture.invalid\"");
      else contains(row,"\"baseUrl\":\"\"");
      ++matches;
    }
    require(matches==1,"Komga fixture exact factory ID/name/lang");
  }
  std::printf("WINDOWS_CONTAINED_KOMGA_EXACT_FACTORY_OK cold_ms=%llu\n",(unsigned long long)(GetTickCount64()-start));
  auto first=pipe.invoke(Purpose::First,R"json({"mode":"popular","page":1})json");
  auto titles=object_array(first,"mangas");require(titles.size()==1,"Komga fixture first title");
  contains(titles[0],"\"title\":\"Fixture First\"");contains(titles[0],"\"url\":\"https://fixture.invalid/api/v1/series/s1\"");contains(first,"\"hasNextPage\":true");
  auto second=pipe.invoke(Purpose::Second,R"json({"mode":"popular","page":2})json");
  auto next=object_array(second,"mangas");require(next.size()==1,"Komga fixture second title");
  contains(next[0],"\"title\":\"Fixture Second\"");contains(next[0],"\"url\":\"https://fixture.invalid/api/v1/series/s2\"");contains(second,"\"hasNextPage\":false");
  auto search=pipe.invoke(Purpose::Search,R"json({"mode":"search","page":1,"query":"fixture second"})json");
  auto hits=object_array(search,"mangas");require(hits.size()==1,"Komga fixture search result");
  contains(hits[0],"\"title\":\"Fixture Second\"");contains(hits[0],"\"url\":\"https://fixture.invalid/api/v1/series/s2\"");
  std::puts("WINDOWS_CONTAINED_KOMGA_CATALOGUE_PAGINATION_SEARCH_OK");
  auto detail=pipe.invoke(Purpose::Details,"{\"manga\":"+titles[0]+",\"chapters\":[],\"fetchDetails\":true,\"fetchChapters\":true}");
  auto manga=object_field(detail,"manga");
  contains(manga,"\"url\":\"https://fixture.invalid/api/v1/series/s1\"");
  auto chapters=object_array(detail,"chapters");require(chapters.size()==2,"Komga fixture exact two chapters");
  for(char letter:{'A','B'}){
    auto chapter=find_chapter(chapters,letter);
    auto manifest=pipe.invoke(letter=='A'?Purpose::PagesA:Purpose::PagesB,"{\"chapter\":"+chapter+"}");
    auto pages=object_array(manifest,"pages");require(pages.size()==2,"Komga fixture exact two pages");
    for(size_t i=0;i<pages.size();++i){
      auto base=std::string("\"imageUrl\":\"https://fixture.invalid/api/v1/books/s1-")+letter+"/pages/"+std::to_string(i+1)+"\"";
      contains(pages[i],base);number_field(pages[i],"index",std::to_string(i+1));
      auto purpose=letter=='A'?(i==0?Purpose::ImageA1:Purpose::ImageA2):(i==0?Purpose::ImageB1:Purpose::ImageB2);
      auto bytes=pipe.invoke(purpose,"{\"page\":"+pages[i]+"}");
      require(bytes==hex_bytes(i==0?png1:png2),"Komga fixture authentic original authored exact page bytes");
    }
  }
  std::puts("WINDOWS_CONTAINED_KOMGA_DUPLICATE_CHAPTER_SCANLATOR_PAGE_BYTES_OK");
  pipe.reject_cover();
  std::puts("WINDOWS_CONTAINED_KOMGA_UNAPPROVED_COVER_REFUSED_NO_CALLBACK");
  pipe.finish();
  std::printf("WINDOWS_CONTAINED_KOMGA_VIRTUAL_CALLBACK_JOB0_OK total_ms=%llu\n",(unsigned long long)(GetTickCount64()-start));
}
}
