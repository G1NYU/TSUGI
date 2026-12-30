#pragma once
// Private authored Webnex/Weeb Central virtual callback responses only.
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
#if defined(TSUGI_WEBNEX) && !defined(TSUGI_WEEBCENTRAL)
inline constexpr uint64_t SOURCE=319678837350572744ULL;
inline constexpr const char* ORIGIN="https://webnex.cc";
inline constexpr const char* CASE="webnex";
inline constexpr const wchar_t* WCASE=L"webnex";
inline constexpr const char* PACKAGE_SHA="058fcf325badd126e97beb147b34c3567f7862458acb72d76b37b4f78d381bd2";
inline constexpr uint64_t PACKAGE_SIZE=224384;
inline constexpr bool WEBNEX=true;
#elif defined(TSUGI_WEEBCENTRAL) && !defined(TSUGI_WEBNEX)
inline constexpr uint64_t SOURCE=2131019126180322627ULL;
inline constexpr const char* ORIGIN="https://weebcentral.com";
inline constexpr const char* CASE="weebcentral";
inline constexpr const wchar_t* WCASE=L"weebcentral";
inline constexpr const char* PACKAGE_SHA="8a1df26de781dc53814d4fef85697c513eb468d66f2a09d1238892f4c46c66eb";
inline constexpr uint64_t PACKAGE_SIZE=180802;
inline constexpr bool WEBNEX=false;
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
      if(key=="referer")check(value==std::string(ORIGIN)+"/"||value==ORIGIN,"exact virtual referer");
      else if(key=="origin")check(value==ORIGIN,"exact virtual origin");
      else if(key=="cache-control")check(value=="max-age=600"||value=="no-cache","virtual cache control");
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
inline std::string catalogue(bool second,bool more){
  const std::string n=second?"2":"1",title=second?"Fixture Second":"Fixture First";
  const auto cover=std::string(ORIGIN)+"/fixture-cover-"+n+".png";
  if(WEBNEX)return "<!doctype html><html><head><link rel=\"stylesheet\" href=\"/_next/fixture.css\"></head><body><ul><li class=\"card-item\"><a class=\"card-link\" href=\"/manga/fixture-"+n+"\"><span class=\"card-title\">"+title+"</span><img class=\"cover-img\" src=\""+cover+"\"></a></li></ul>"+(more?"<a aria-label=\"Next page\" href=\"/browse?page=2\">Next</a>":"")+"</body></html>";
  return "<article><section><a href=\"/series/fixture-"+n+"/fixture-title-"+n+"\"><picture><source srcset=\""+cover+"\"></picture><div>"+title+"</div></a></section></article>"+(more?"<button>Next</button>":"");
}
inline std::string details(){
  if(WEBNEX)return "<!doctype html><html><head><link rel=\"stylesheet\" href=\"/_next/fixture.css\"></head><body><h1 class=\"series-title\">Fixture First</h1><div class=\"series-top-cover\"><img src=\"/fixture-cover-1.png\"></div><div class=\"series-desc\"><p>Original fixture description.</p></div><ul><li class=\"ch-row\"><a class=\"ch-link\" href=\"/read/fixture-chapter-a\"><span class=\"ch-num\">1</span></a><span class=\"ch-source\">Fixture Team</span><time class=\"ch-time\" datetime=\"2025-01-01T00:00:00Z\"></time></li></ul></body></html>";
  return "<section x-data=\"fixture\"><section><picture><source srcset=\"/fixture-cover-1.png\"></picture><ul><li><strong>Status</strong><a>Ongoing</a></li></ul></section><section><h1>Fixture First</h1><ul><li><strong>Description</strong><p>Original fixture description.</p></li></ul></section></section>";
}
inline const char* chapters="<div x-data=\"fixture\"><a href=\"/chapters/fixture-chapter-a\"><span class=\"flex\"><span>Chapter 1</span></span><img src=\"/official.svg\"><time datetime=\"2025-01-01T00:00:00Z\"></time></a></div>";
inline const char* pages="<section x-data=\"scroll\"><img src=\"/fixture-page-1.png\"><img src=\"/fixture-page-2.png\"></section>";
class Route {
  Purpose purpose_;uint64_t outer_,next_=1;std::set<std::string> visited_;
public:
  Route(Purpose p,uint64_t outer):purpose_(p),outer_(outer){check(outer>0,"exact fixture outer sequence");}
  uint8_t op()const{return purpose_op(purpose_);}
  bool completed()const{return next_==(purpose_==Purpose::Details&&!WEBNEX?3u:2u);}
  std::string handle(std::string_view f){
    check(!completed(),"callback after completed operation");
    auto cb=decode(f,op(),outer_,next_);Metadata m(cb.meta,next_,cb.body.size());m.approved(cb.body.size());
    const std::string origin=ORIGIN;check(m.url.rfind(origin+"/",0)==0,"only exact virtual origin (no network)");
    auto path=m.url.substr(origin.size());
    check(visited_.insert(path).second,"duplicate virtual route");
    std::string body;const char* mime="text/html; charset=utf-8";
    switch(purpose_){
      case Purpose::First:case Purpose::Second:case Purpose::Search:{
        const bool second=purpose_!=Purpose::First,search=purpose_==Purpose::Search;
        std::string expected;
        if(WEBNEX)expected=search?"/browse?q=fixture%20second":purpose_==Purpose::First?"/browse?sort=coverage":"/browse?sort=coverage&page=2";
        else expected=search?"/search/data?text=fixture%20second&limit=32&offset=0&display_mode=Full%20Display":
            "/search/data?text=&sort=Popularity&order=Descending&official=Any&anime=Any&adult=Any&limit=32&offset="+std::string(second?"32":"0")+"&display_mode=Full%20Display";
        check(path==expected,"exact virtual catalogue path/query");body=catalogue(second,!second);break;
      }
      case Purpose::Details:
        if(WEBNEX){check(path=="/manga/fixture-1","exact Webnex chapter metadata");body=details();}
        else if(path=="/series/fixture-1/fixture-title-1")body=details();
        else if(path=="/series/fixture-1/full-chapter-list")body=chapters;
        else throw std::runtime_error("unexpected Weeb Central details route");
        break;
      case Purpose::PagesA:
        check(!WEBNEX&&path=="/chapters/fixture-chapter-a/images?is_prev=False&reading_style=long_strip","exact Weeb Central manifest");body=pages;break;
      case Purpose::ImageA1:case Purpose::ImageA2:
        check(!WEBNEX&&path==(purpose_==Purpose::ImageA1?"/fixture-page-1.png":"/fixture-page-2.png"),"exact Weeb Central image");
        body=hex_bytes(purpose_==Purpose::ImageA1?png1:png2);mime="image/png";break;
    }
    return reply(op(),outer_,next_++,200,mime,body);
  }
};
}
