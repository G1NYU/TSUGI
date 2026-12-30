#pragma once
// Private authored BaeToon/MangaGeko virtual callback responses only.
// This file has NO network, process, filesystem, credential, or extension loader API.
#include <cstdint>
#include <string>
#include <string_view>
#include <map>
#include <set>
#include <stdexcept>
#include <algorithm>
namespace tsugi_publisher_fixture {
// Exactly one compiled case per disposable worker. Neither name is a network permission.
#if defined(TSUGI_BAETOON) && !defined(TSUGI_MANGAGEKO)
inline constexpr uint64_t SOURCE=6907136690809864188ULL;
inline constexpr const char* ORIGIN="https://baetoon.com";
inline constexpr const char* CASE="baetoon";
inline constexpr const wchar_t* WCASE=L"baetoon";
inline constexpr const char* PACKAGE_SHA="2d6134afb1bbcf90a1c3c0f96ab5d4f9d430727c39ea12d64f365f57e41b1458";
inline constexpr uint64_t PACKAGE_SIZE=205914;
inline constexpr bool BAE=true;
#elif defined(TSUGI_MANGAGEKO) && !defined(TSUGI_BAETOON)
inline constexpr uint64_t SOURCE=734865402529567092ULL;
inline constexpr const char* ORIGIN="https://www.mgeko.cc";
inline constexpr const char* CASE="mangarawclub";
inline constexpr const wchar_t* WCASE=L"mangarawclub";
inline constexpr const char* PACKAGE_SHA="3159dccfb0f8d509ec914915145426ee15fe08fdab4b792ad6087043756c891d";
inline constexpr uint64_t PACKAGE_SIZE=165995;
inline constexpr bool BAE=false;
#else
#error exactly one reviewed publisher fixture case
#endif
inline constexpr size_t MAX_META=32768,MAX_BODY=262144,MAX_REPLY=16u<<20;
inline constexpr uint8_t CALLBACK_OP=0x7f;
inline void check(bool result,const char* why){if(!result)throw std::runtime_error(why);}
inline void put_be(std::string& b,uint64_t value,int n){for(int i=n-1;i>=0;--i)b.push_back((char)(value>>(8*i)));}
inline uint64_t get_be(std::string_view b,size_t p,size_t n){
  check(n<=8&&p<=b.size()&&n<=b.size()-p,"publisher fixture frame bounds");
  uint64_t value=0;for(size_t i=0;i<n;++i)value=(value<<8)|(unsigned char)b[p+i];return value;
}
inline std::string header(uint8_t op,uint64_t outer,uint64_t source){
  std::string h;put_be(h,2,1);put_be(h,op,1);put_be(h,outer,8);put_be(h,source,8);return h;
}
inline std::string frame(std::string body){
  check(body.size()<=MAX_REPLY+164,"publisher fixture frame limit");
  std::string out;put_be(out,body.size(),4);out+=body;return out;
}
inline std::string request(uint8_t op,uint64_t outer,uint64_t source,const std::string& raw){
  check(raw.size()<=65536-18,"publisher fixture request cap");
  return frame(header(op,outer,source)+raw);
}
inline std::string reply(uint8_t op,uint64_t outer,uint64_t seq,unsigned status,std::string_view mime,std::string_view body){
  check(outer>0&&seq>0&&seq<=24&&mime.size()<=128&&body.size()<=MAX_REPLY,"publisher fixture reply cap");
  auto f=header(CALLBACK_OP,outer,SOURCE);put_be(f,1,1);put_be(f,op,1);put_be(f,seq,8);
  put_be(f,status,2);put_be(f,mime.size(),2);put_be(f,body.size(),4);f+=mime;f+=body;
  return frame(std::move(f));
}
struct Callback{std::string_view meta,body;};
inline Callback decode(std::string_view input,uint8_t op,uint64_t outer,uint64_t seq){
  check(outer>0&&seq>0&&seq<=24&&input.size()>=37&&input.substr(0,18)==header(CALLBACK_OP,outer,SOURCE)
    &&get_be(input,18,1)==4&&get_be(input,19,1)==1&&get_be(input,20,1)==op&&get_be(input,21,8)==seq,
    "publisher fixture wrong callback scope");
  auto m=get_be(input,29,4),b=get_be(input,33,4);
  check(m>0&&m<=MAX_META&&b<=MAX_BODY&&input.size()==37+m+b,"publisher fixture callback length");
  return {input.substr(37,(size_t)m),input.substr(37+(size_t)m,(size_t)b)};
}
// Strict parser for the *exact owned Java callback encoder*, not production JSON.
// It admits only the known key order and printable ASCII header/URL fields.
// No dynamic parser lookup, no ignored extra keys, no duplicate headers.
class Metadata {
  std::string_view raw_;size_t pos_=0;
  bool maybe(std::string_view word){if(raw_.substr(pos_,word.size())!=word)return false;pos_+=word.size();return true;}
  void take(std::string_view word){check(maybe(word),"publisher fixture unexpected metadata schema");}
  static unsigned hex(char c){
    if(c>='0'&&c<='9')return (unsigned)(c-'0');
    if(c>='a'&&c<='f')return (unsigned)(c-'a'+10);
    if(c>='A'&&c<='F')return (unsigned)(c-'A'+10);
    throw std::runtime_error("publisher fixture malformed escape");
  }
  std::string string(){
    take("\"");std::string out;
    while(pos_<raw_.size()){
      unsigned char c=(unsigned char)raw_[pos_++];
      if(c=='"')return out;
      if(c=='\\'){
        check(pos_<raw_.size(),"publisher fixture truncated escape");char e=raw_[pos_++];
        if(e=='"'||e=='\\')c=(unsigned char)e;
        else if(e=='u'){
          check(pos_+4<=raw_.size(),"publisher fixture short escape");unsigned value=0;
          for(int i=0;i<4;i++)value=(value<<4)|hex(raw_[pos_++]);
          check(value>=32&&value<=126,"publisher fixture non-ASCII escape");c=(unsigned char)value;
        }else throw std::runtime_error("publisher fixture unexpected escape");
      }
      check(c>=32&&c<=126&&out.size()<8192,"publisher fixture field limit");
      out.push_back((char)c);
    }
    throw std::runtime_error("publisher fixture unterminated string");
  }
  static std::string lower(std::string s){
    for(auto& c:s)if(c>='A'&&c<='Z')c=(char)(c+'a'-'A');return s;
  }
public:
  std::string method,url;std::map<std::string,std::string> headers;
  Metadata(std::string_view raw,uint64_t seq,size_t body):raw_(raw){
    check(raw.size()<=MAX_META,"publisher fixture metadata cap");
    take("{\"version\":1,\"seq\":");take(std::to_string(seq));
    take(",\"source\":");check(string()==std::to_string(SOURCE),"publisher fixture metadata source");
    take(",\"method\":");method=string();
    take(",\"url\":");url=string();
    take(",\"headers\":[");
    if(!maybe("]")){
      do{
        check(headers.size()<24,"publisher fixture header count");
        take("{\"name\":");auto key=lower(string());take(",\"value\":");auto value=string();take("}");
        check(!key.empty()&&key.size()<=64&&value.size()<=4096&&headers.emplace(key,value).second,"publisher fixture invalid duplicate header");
      }while(maybe(","));
      take("]");
    }
    take(",\"body_len\":");take(std::to_string(body));take("}");
    check(pos_==raw_.size(),"publisher fixture trailing metadata");
  }
  const std::string* field(const char* key)const{auto at=headers.find(key);return at==headers.end()?nullptr:&at->second;}
  void approved(size_t body)const{
    const auto ua=field("user-agent");
    check(ua&&!ua->empty()&&ua->size()<=512&&method=="GET"&&body==0,"exact virtual GET and bounded UA");
    for(const auto& [key,value]:headers){
      if(key=="user-agent")continue;
      if(key=="referer")check(value==std::string(ORIGIN)+"/"||value==ORIGIN||(BAE&&value==std::string(ORIGIN)+"/advanced-search"),"exact virtual referer");
      else if(key=="origin")check(value==ORIGIN,"exact virtual origin");
      else if(key=="cache-control")check(value=="max-age=600"||value=="no-cache","virtual cache control");
      else if(key=="rsc")check(BAE&&value=="1","only fixed BaeToon RSC request header");
      else if(key=="content-length")check(value=="0","bodyless GET");
      else if(key=="accept"||key=="accept-encoding"||key=="accept-language"||key=="x-requested-with"
        ||key=="sec-fetch-site"||key=="sec-fetch-mode"||key=="sec-fetch-dest"||key=="sec-fetch-user"
        ||key=="sec-ch-ua"||key=="sec-ch-ua-mobile"||key=="sec-ch-ua-platform"){check(value.size()<=512,"inert presentation header");}
      else throw std::runtime_error("unapproved header, no credential/transport forwarding");
    }
  }
};
inline constexpr const char* png1="89504e470d0a1a0a0000000d49484452000000020000000108020000007b40e8dd00000012494441547801010700f8ff001446641446640499017d6c9a11bd0000000049454e44ae426082";
inline constexpr const char* png2="89504e470d0a1a0a0000000d49484452000000020000000108020000007b40e8dd00000012494441547801010700f8ff0064461464461405d9017deb1fdff40000000049454e44ae426082";

inline std::string hex_bytes(std::string_view s){
  check(s.size()%2==0,"publisher fixture malformed known PNG");
  auto hex=[](char c)->unsigned{if(c>='0'&&c<='9')return c-'0';if(c>='a'&&c<='f')return c-'a'+10;throw std::runtime_error("fixture hex");};
  std::string out;for(size_t i=0;i<s.size();i+=2)out.push_back((char)((hex(s[i])<<4)|hex(s[i+1])));return out;
}


enum class Purpose{First,Second,Search,Details,PagesA,ImageA1,ImageA2};
inline uint8_t purpose_op(Purpose p){
  switch(p){
    case Purpose::First:case Purpose::Second:case Purpose::Search:return 2;
    case Purpose::Details:return 3;case Purpose::PagesA:return 4;
    default:return 5;
  }
}
inline std::string catalogue(bool second,bool search,const char*& mime){
  const std::string n=second?"2":"1",title=second?"Fixture Second":"Fixture First";
  const std::string img=std::string(ORIGIN)+"/fixture-cover-"+n+".png";
  if(BAE){
    mime="application/json";
    return "{\"data\":[{\"id\":\"fixture-"+n+"\",\"title\":\""+title+"\",\"coverNormal\":\""+img+"\",\"author\":\"Fixture Writer\",\"tags\":[\"Fixture\"],\"status\":\"ongoing\"}],\"pagination\":{\"page\":"+(search?"1":n)+",\"totalPages\":"+(search?"1":"2")+"}}";
  }
  if(search)return "<div class=\"novel-item\"><a href=\"/manga/fixture-2/\"><span class=\"novel-title\">Fixture Second</span><span class=\"novel-cover\"><img src=\""+img+"\"></span></a></div>";
  mime="application/json";
  return "{\"results_html\":\"<div class=\\\"comic-card\\\"><div class=\\\"comic-card__title\\\"><a href=\\\"/manga/fixture-"+n+"/\\\">"+title+"</a></div><div class=\\\"comic-card__cover\\\"><img src=\\\""+img+"\\\"></div></div>\",\"page\":"+n+",\"num_pages\":2}";
}
inline std::string detail(){
  if(BAE)return R"json(0:{"id":"fixture-1","title":"Fixture First","author":"Fixture Writer","description":"Original authored description","status":"ongoing","chapters":[{"number":"1","title":"Chapter 1","sources":[{"id":"fixture-chapter-a","datetime":"2025-01-01T00:00:00Z","sourceName":"Fixture Team A"},{"id":"fixture-chapter-b","datetime":"2025-01-01T00:00:00Z","sourceName":"Fixture Team B"}]}]}
)json";
  return "<div class=\"novel-header\"><div class=\"description\">Original authored description</div><div class=\"cover\"><img src=\"/fixture-cover-1.png\"></div></div>";
}
inline const char* chapters="<ul class=\"chapter-list\"><li><a href=\"/chapter/fixture-chapter-a/\"><span class=\"chapter-number\">1</span></a><time class=\"chapter-update\" datetime=\"January 1, 2025, 12 AM\"></time></li></ul>";
inline std::string pages(){
  if(BAE)return "0:{\"seriesId\":\"fixture-1\",\"seriesTitle\":\"Fixture First\",\"pages\":[\""+std::string(ORIGIN)+"/fixture-page-1.png\",\""+ORIGIN+"/fixture-page-2.png\"]}\n";
  return "<div id=\"chapter-reader\"><img src=\"/fixture-page-1.png\"><img src=\"/fixture-page-2.png\"></div>";
}
class Route {
  Purpose purpose_;uint64_t outer_,next_=1;std::set<std::string> visited_;
public:
  Route(Purpose p,uint64_t outer):purpose_(p),outer_(outer){check(outer>0,"exact fixture outer sequence");}
  uint8_t op()const{return purpose_op(purpose_);}
  bool completed()const{return next_==(purpose_==Purpose::Details&&!BAE?3u:2u);}
  std::string handle(std::string_view f){
    check(!completed(),"callback after completed operation");
    auto cb=decode(f,op(),outer_,next_);Metadata m(cb.meta,next_,cb.body.size());m.approved(cb.body.size());
    const std::string origin=ORIGIN;check(m.url.rfind(origin+"/",0)==0,"only exact virtual origin (no network)");
    auto path=m.url.substr(origin.size());
    check(visited_.insert(path).second,"duplicate virtual route");
    const bool rsc=BAE&&(purpose_==Purpose::Details||purpose_==Purpose::PagesA);
    check(rsc==(m.field("rsc")!=nullptr),"exact expected RSC header");
    std::string body;const char* mime="text/html; charset=utf-8";
    switch(purpose_){
      case Purpose::First:case Purpose::Second:case Purpose::Search:{
        const bool second=purpose_!=Purpose::First,search=purpose_==Purpose::Search;
        std::string expected;
        if(BAE)expected=search?"/api/titles/search?sort=most-view&text=fixture%20second&page=1&limit=24":
            "/api/titles/search?sort=most-view&page="+std::string(second?"2":"1")+"&limit=24";
        else expected=search?"/search/?search=fixture%20second&results=1":
            "/browse-comics/data/?page="+std::string(second?"2":"1")+"&sort=popular_all_time&safe_mode=1";
        check(path==expected,"exact virtual catalogue path/query");body=catalogue(second,search,mime);break;
      }
      case Purpose::Details:
        if(BAE){check(path=="/title-detail/fixture-1?_rsc","exact BaeToon detail RSC");body=detail();mime="text/x-component";}
        else if(path=="/manga/fixture-1/")body=detail();
        else if(path=="/manga/fixture-1/all-chapters/")body=chapters;
        else throw std::runtime_error("unexpected MangaGeko details route");
        break;
      case Purpose::PagesA:
        check(path==(BAE?"/chapter-detail/fixture-chapter-a?_rsc":"/chapter/fixture-chapter-a/"),"exact virtual chapter manifest");
        body=pages();if(BAE)mime="text/x-component";break;
      case Purpose::ImageA1:case Purpose::ImageA2:
        check(path==(purpose_==Purpose::ImageA1?"/fixture-page-1.png":"/fixture-page-2.png"),"exact virtual page image");
        body=hex_bytes(purpose_==Purpose::ImageA1?png1:png2);mime="image/png";break;
    }
    return reply(op(),outer_,next_++,200,mime,body);
  }
};
}
