#pragma once
// Private authored virtual Komga callback responses only.
// This file has NO network, process, filesystem, credential, or extension loader API.
#include <cstdint>
#include <string>
#include <string_view>
#include <map>
#include <set>
#include <stdexcept>
#include <algorithm>
namespace tsugi_komga_fixture {
inline constexpr uint64_t SOURCE=4508733312114627536ULL;
inline constexpr const char* ORIGIN="https://fixture.invalid";
inline constexpr size_t MAX_META=32768,MAX_BODY=262144,MAX_REPLY=16u<<20;
inline constexpr uint8_t CALLBACK_OP=0x7f;
inline void check(bool result,const char* why){if(!result)throw std::runtime_error(why);}
inline void put_be(std::string& b,uint64_t value,int n){for(int i=n-1;i>=0;--i)b.push_back((char)(value>>(8*i)));}
inline uint64_t get_be(std::string_view b,size_t p,size_t n){
  check(n<=8&&p<=b.size()&&n<=b.size()-p,"Komga fixture frame bounds");
  uint64_t value=0;for(size_t i=0;i<n;++i)value=(value<<8)|(unsigned char)b[p+i];return value;
}
inline std::string header(uint8_t op,uint64_t outer,uint64_t source){
  std::string h;put_be(h,2,1);put_be(h,op,1);put_be(h,outer,8);put_be(h,source,8);return h;
}
inline std::string frame(std::string body){
  check(body.size()<=MAX_REPLY+164,"Komga fixture frame limit");
  std::string out;put_be(out,body.size(),4);out+=body;return out;
}
inline std::string request(uint8_t op,uint64_t outer,uint64_t source,const std::string& raw){
  check(raw.size()<=65536-18,"Komga fixture request cap");
  return frame(header(op,outer,source)+raw);
}
inline std::string reply(uint8_t op,uint64_t outer,uint64_t seq,unsigned status,std::string_view mime,std::string_view body){
  check(outer>0&&seq>0&&seq<=24&&mime.size()<=128&&body.size()<=MAX_REPLY,"Komga fixture reply cap");
  auto f=header(CALLBACK_OP,outer,SOURCE);put_be(f,1,1);put_be(f,op,1);put_be(f,seq,8);
  put_be(f,status,2);put_be(f,mime.size(),2);put_be(f,body.size(),4);f+=mime;f+=body;
  return frame(std::move(f));
}
struct Callback{std::string_view meta,body;};
inline Callback decode(std::string_view input,uint8_t op,uint64_t outer,uint64_t seq){
  check(outer>0&&seq>0&&seq<=24&&input.size()>=37&&input.substr(0,18)==header(CALLBACK_OP,outer,SOURCE)
    &&get_be(input,18,1)==4&&get_be(input,19,1)==1&&get_be(input,20,1)==op&&get_be(input,21,8)==seq,
    "Komga fixture wrong callback scope");
  auto m=get_be(input,29,4),b=get_be(input,33,4);
  check(m>0&&m<=MAX_META&&b<=MAX_BODY&&input.size()==37+m+b,"Komga fixture callback length");
  return {input.substr(37,(size_t)m),input.substr(37+(size_t)m,(size_t)b)};
}
// Strict parser for the *exact owned Java callback encoder*, not production JSON.
// It admits only the known key order and printable ASCII header/URL fields.
// No dynamic parser lookup, no ignored extra keys, no duplicate headers.
class Metadata {
  std::string_view raw_;size_t pos_=0;
  bool maybe(std::string_view word){if(raw_.substr(pos_,word.size())!=word)return false;pos_+=word.size();return true;}
  void take(std::string_view word){check(maybe(word),"Komga fixture unexpected metadata schema");}
  static unsigned hex(char c){
    if(c>='0'&&c<='9')return (unsigned)(c-'0');
    if(c>='a'&&c<='f')return (unsigned)(c-'a'+10);
    if(c>='A'&&c<='F')return (unsigned)(c-'A'+10);
    throw std::runtime_error("Komga fixture malformed escape");
  }
  std::string string(){
    take("\"");std::string out;
    while(pos_<raw_.size()){
      unsigned char c=(unsigned char)raw_[pos_++];
      if(c=='"')return out;
      if(c=='\\'){
        check(pos_<raw_.size(),"Komga fixture truncated escape");char e=raw_[pos_++];
        if(e=='"'||e=='\\')c=(unsigned char)e;
        else if(e=='u'){
          check(pos_+4<=raw_.size(),"Komga fixture short escape");unsigned value=0;
          for(int i=0;i<4;i++)value=(value<<4)|hex(raw_[pos_++]);
          check(value>=32&&value<=126,"Komga fixture non-ASCII escape");c=(unsigned char)value;
        }else throw std::runtime_error("Komga fixture unexpected escape");
      }
      check(c>=32&&c<=126&&out.size()<8192,"Komga fixture field limit");
      out.push_back((char)c);
    }
    throw std::runtime_error("Komga fixture unterminated string");
  }
  static std::string lower(std::string s){
    for(auto& c:s)if(c>='A'&&c<='Z')c=(char)(c+'a'-'A');return s;
  }
public:
  std::string method,url;std::map<std::string,std::string> headers;
  Metadata(std::string_view raw,uint64_t seq,size_t body):raw_(raw){
    check(raw.size()<=MAX_META,"Komga fixture metadata cap");
    take("{\"version\":1,\"seq\":");take(std::to_string(seq));
    take(",\"source\":");check(string()==std::to_string(SOURCE),"Komga fixture metadata source");
    take(",\"method\":");method=string();
    take(",\"url\":");url=string();
    take(",\"headers\":[");
    if(!maybe("]")){
      do{
        check(headers.size()<24,"Komga fixture header count");
        take("{\"name\":");auto key=lower(string());take(",\"value\":");auto value=string();take("}");
        check(!key.empty()&&key.size()<=64&&value.size()<=4096&&headers.emplace(key,value).second,"Komga fixture invalid duplicate header");
      }while(maybe(","));
      take("]");
    }
    take(",\"body_len\":");take(std::to_string(body));take("}");
    check(pos_==raw_.size(),"Komga fixture trailing metadata");
  }
  const std::string* field(const char* key)const{auto at=headers.find(key);return at==headers.end()?nullptr:&at->second;}
  void approved(size_t body)const{
    const auto api=field("x-api-key"),ua=field("user-agent");
    check(api&&*api=="fixture-local-throwaway"&&ua&&ua->rfind("TachiyomiKomga/",0)==0&&ua->size()<=128,"Komga fixture exact synthetic auth/UA");
    for(const auto& [key,value]:headers){
      if(key=="x-api-key"||key=="user-agent")continue;
      if(key=="referer")check(value=="https://fixture.invalid/"||value=="https://fixture.invalid","Komga fixture virtual referer");
      else if(key=="origin")check(value==ORIGIN,"Komga fixture virtual origin");
      else if(key=="content-type")check(method=="POST"&&(value=="application/json"||value=="application/json; charset=utf-8"),"Komga fixture JSON type");
      else if(key=="content-length")check(value==std::to_string(body),"Komga fixture body length header");
      else if(key=="cache-control")check(value=="max-age=600"||value=="no-cache","Komga fixture cache header");
      // Browser presentation headers are inert fixture metadata, never sent anywhere.
      else if(key=="accept"||key=="accept-encoding"||key=="accept-language"||key=="x-requested-with"
        ||key=="sec-fetch-site"||key=="sec-fetch-mode"||key=="sec-fetch-dest"||key=="sec-fetch-user"
        ||key=="sec-ch-ua"||key=="sec-ch-ua-mobile"||key=="sec-ch-ua-platform"){check(value.size()<=256,"Komga fixture presentation header");}
      else throw std::runtime_error("Komga fixture unexpected header (no forwarding)");
    }
    if(method=="POST")check(field("content-type")&&body>0&&body<=65536,"Komga fixture POST cap");
    else check(method=="GET"&&body==0,"Komga fixture unexpected method/body");
  }
};

inline constexpr const char* catalogue_first=R"json({"content":[{"id":"s1","libraryId":"fixture-library","name":"Fixture First","created":"2025-01-01T00:00:00Z","lastModified":"2025-01-01T00:00:00Z","fileLastModified":"2025-01-01T00:00:00Z","booksCount":2,"metadata":{"status":"ONGOING","created":"2025-01-01T00:00:00Z","lastModified":"2025-01-01T00:00:00Z","title":"Fixture First","titleSort":"Fixture First","summary":"Original synthetic title","summaryLock":false,"readingDirection":"LEFT_TO_RIGHT","readingDirectionLock":false,"publisher":"Fixture","publisherLock":false,"ageRating":null,"ageRatingLock":false,"language":"en","languageLock":false,"genres":["Fixture"],"genresLock":false,"tags":[],"tagsLock":false},"booksMetadata":{"authors":[{"name":"Fixture Writer","role":"writer"}],"tags":[],"releaseDate":"2025-01-01","summary":"Original fixture","summaryNumber":"1","created":"2025-01-01T00:00:00Z","lastModified":"2025-01-01T00:00:00Z"}}],"empty":false,"first":true,"last":false,"number":0,"numberOfElements":1,"size":1,"totalElements":2,"totalPages":2})json";
inline constexpr const char* catalogue_second=R"json({"content":[{"id":"s2","libraryId":"fixture-library","name":"Fixture Second","created":"2025-01-01T00:00:00Z","lastModified":"2025-01-01T00:00:00Z","fileLastModified":"2025-01-01T00:00:00Z","booksCount":2,"metadata":{"status":"ONGOING","created":"2025-01-01T00:00:00Z","lastModified":"2025-01-01T00:00:00Z","title":"Fixture Second","titleSort":"Fixture Second","summary":"Original synthetic title","summaryLock":false,"readingDirection":"LEFT_TO_RIGHT","readingDirectionLock":false,"publisher":"Fixture","publisherLock":false,"ageRating":null,"ageRatingLock":false,"language":"en","languageLock":false,"genres":["Fixture"],"genresLock":false,"tags":[],"tagsLock":false},"booksMetadata":{"authors":[{"name":"Fixture Writer","role":"writer"}],"tags":[],"releaseDate":"2025-01-01","summary":"Original fixture","summaryNumber":"1","created":"2025-01-01T00:00:00Z","lastModified":"2025-01-01T00:00:00Z"}}],"empty":false,"first":false,"last":true,"number":1,"numberOfElements":1,"size":1,"totalElements":2,"totalPages":2})json";
inline constexpr const char* search_second=R"json({"content":[{"id":"s2","libraryId":"fixture-library","name":"Fixture Second","created":"2025-01-01T00:00:00Z","lastModified":"2025-01-01T00:00:00Z","fileLastModified":"2025-01-01T00:00:00Z","booksCount":2,"metadata":{"status":"ONGOING","created":"2025-01-01T00:00:00Z","lastModified":"2025-01-01T00:00:00Z","title":"Fixture Second","titleSort":"Fixture Second","summary":"Original synthetic title","summaryLock":false,"readingDirection":"LEFT_TO_RIGHT","readingDirectionLock":false,"publisher":"Fixture","publisherLock":false,"ageRating":null,"ageRatingLock":false,"language":"en","languageLock":false,"genres":["Fixture"],"genresLock":false,"tags":[],"tagsLock":false},"booksMetadata":{"authors":[{"name":"Fixture Writer","role":"writer"}],"tags":[],"releaseDate":"2025-01-01","summary":"Original fixture","summaryNumber":"1","created":"2025-01-01T00:00:00Z","lastModified":"2025-01-01T00:00:00Z"}}],"empty":false,"first":true,"last":true,"number":0,"numberOfElements":1,"size":1,"totalElements":1,"totalPages":1})json";
inline constexpr const char* details=R"json({"id":"s1","libraryId":"fixture-library","name":"Fixture First","created":"2025-01-01T00:00:00Z","lastModified":"2025-01-01T00:00:00Z","fileLastModified":"2025-01-01T00:00:00Z","booksCount":2,"metadata":{"status":"ONGOING","created":"2025-01-01T00:00:00Z","lastModified":"2025-01-01T00:00:00Z","title":"Fixture First","titleSort":"Fixture First","summary":"Original synthetic title","summaryLock":false,"readingDirection":"LEFT_TO_RIGHT","readingDirectionLock":false,"publisher":"Fixture","publisherLock":false,"ageRating":null,"ageRatingLock":false,"language":"en","languageLock":false,"genres":["Fixture"],"genresLock":false,"tags":[],"tagsLock":false},"booksMetadata":{"authors":[{"name":"Fixture Writer","role":"writer"}],"tags":[],"releaseDate":"2025-01-01","summary":"Original fixture","summaryNumber":"1","created":"2025-01-01T00:00:00Z","lastModified":"2025-01-01T00:00:00Z"}})json";
inline constexpr const char* chapters=R"json({"content":[{"id":"s1-A","seriesId":"s1","seriesTitle":"Fixture First","name":"Fixture Edition A","number":1,"created":"2025-01-01T00:00:00Z","lastModified":"2025-01-01T00:00:00Z","fileLastModified":"2025-01-01T00:00:00Z","sizeBytes":150,"size":"fixture","media":{"status":"READY","mediaType":"application/zip","pagesCount":2},"metadata":{"title":"Fixture Edition A","titleLock":false,"summary":"Original fixture","summaryLock":false,"number":"1","numberLock":false,"numberSort":1,"numberSortLock":false,"releaseDate":"2025-01-01","releaseDateLock":false,"authors":[{"name":"Fixture Translator A","role":"translator"}],"authorsLock":false,"tags":[],"tagsLock":false}},{"id":"s1-B","seriesId":"s1","seriesTitle":"Fixture First","name":"Fixture Edition B","number":1,"created":"2025-01-01T00:00:00Z","lastModified":"2025-01-01T00:00:00Z","fileLastModified":"2025-01-01T00:00:00Z","sizeBytes":150,"size":"fixture","media":{"status":"READY","mediaType":"application/zip","pagesCount":2},"metadata":{"title":"Fixture Edition B","titleLock":false,"summary":"Original fixture","summaryLock":false,"number":"1","numberLock":false,"numberSort":1,"numberSortLock":false,"releaseDate":"2025-01-01","releaseDateLock":false,"authors":[{"name":"Fixture Translator B","role":"translator"}],"authorsLock":false,"tags":[],"tagsLock":false}}],"empty":false,"first":true,"last":false,"number":0,"numberOfElements":2,"size":1,"totalElements":2,"totalPages":2})json";
inline constexpr const char* pages=R"json([{"number":1,"fileName":"001.png","mediaType":"image/png"},{"number":2,"fileName":"002.png","mediaType":"image/png"}])json";
inline constexpr const char* png1="89504e470d0a1a0a0000000d49484452000000020000000108020000007b40e8dd00000012494441547801010700f8ff001446641446640499017d6c9a11bd0000000049454e44ae426082";
inline constexpr const char* png2="89504e470d0a1a0a0000000d49484452000000020000000108020000007b40e8dd00000012494441547801010700f8ff0064461464461405d9017deb1fdff40000000049454e44ae426082";

inline std::string hex_bytes(std::string_view s){
  check(s.size()%2==0,"Komga fixture malformed known PNG");
  auto hex=[](char c)->unsigned{if(c>='0'&&c<='9')return c-'0';if(c>='a'&&c<='f')return c-'a'+10;throw std::runtime_error("fixture hex");};
  std::string out;for(size_t i=0;i<s.size();i+=2)out.push_back((char)((hex(s[i])<<4)|hex(s[i+1])));return out;
}
enum class Purpose{First,Second,Search,Details,PagesA,ImageA1,ImageA2,PagesB,ImageB1,ImageB2};
inline uint8_t purpose_op(Purpose p){
  switch(p){
    case Purpose::First:case Purpose::Second:case Purpose::Search:return 2;
    case Purpose::Details:return 3;
    case Purpose::PagesA:case Purpose::PagesB:return 4;
    default:return 5;
  }
}
class Route {
  Purpose purpose_;uint64_t outer_,next_=1;std::set<std::string> visited_;
  bool expected_body(std::string_view raw,bool search)const{
    // Exact known kotlinx serialization shapes; only optional null defaults
    // are equivalent for this source's authored query, no extra conditions.
    for(const auto deleted:{R"json({"operator":"isFalse"})json",R"json({"operator":"isFalse","value":null})json"}){
      std::string start="{\"condition\":{\"allOf\":[{\"deleted\":"+std::string(deleted)+"}]}";
      if(search){if(raw==start+",\"fullTextSearch\":\"fixture second\"}")return true;}
      else if(raw==start+"}"||raw==start+",\"fullTextSearch\":null}")return true;
    }
    return false;
  }
public:
  Route(Purpose p,uint64_t outer):purpose_(p),outer_(outer){check(outer>0,"Komga fixture outer sequence");}
  uint8_t op()const{return purpose_op(purpose_);}
  bool completed()const{return next_==(purpose_==Purpose::Details?3u:2u);}
  std::string handle(std::string_view f){
    check(!completed(),"Komga fixture callback after completed operation");
    auto cb=decode(f,op(),outer_,next_);Metadata m(cb.meta,next_,cb.body.size());m.approved(cb.body.size());
    const std::string origin=ORIGIN;check(m.url.rfind(origin+"/",0)==0,"Komga fixture only virtual origin");
    auto path=m.url.substr(origin.size());
    check(visited_.insert(path).second,"Komga fixture duplicate route");
    std::string_view body;std::string image;const char* mime="application/json";
    switch(purpose_){
      case Purpose::First:
      case Purpose::Second:{
        const auto page=purpose_==Purpose::First?"0":"1";
        std::string prefix="/api/v1/series/list?page="+std::string(page)+"&sort=metadata.titleSort";
        check(m.method=="POST"&&(path==prefix+"%2Casc"||path==prefix+",asc")&&expected_body(cb.body,false),"Komga fixture exact popular page");
        body=purpose_==Purpose::First?catalogue_first:catalogue_second;break;
      }
      case Purpose::Search:
        check(m.method=="POST"&&path=="/api/v1/series/list?page=0"&&expected_body(cb.body,true),"Komga fixture exact search");
        body=search_second;break;
      case Purpose::Details:
        check(m.method=="GET","Komga fixture details GET");
        if(path=="/api/v1/series/s1")body=details;
        else if(path=="/api/v1/series/s1/books?unpaged=true&media_status=READY&deleted=false")body=chapters;
        else throw std::runtime_error("Komga fixture unexpected details route");
        break;
      case Purpose::PagesA:
      case Purpose::PagesB:
        check(m.method=="GET"&&path==(purpose_==Purpose::PagesA?"/api/v1/books/s1-A/pages":"/api/v1/books/s1-B/pages"),"Komga fixture exact chapter manifest");
        body=pages;break;
      case Purpose::ImageA1:case Purpose::ImageA2:case Purpose::ImageB1:case Purpose::ImageB2:{
        bool a=purpose_==Purpose::ImageA1||purpose_==Purpose::ImageA2;
        bool first=purpose_==Purpose::ImageA1||purpose_==Purpose::ImageB1;
        std::string expected="/api/v1/books/s1-"+std::string(a?"A":"B")+"/pages/"+(first?"1":"2");
        check(m.method=="GET"&&path==expected,"Komga fixture exact page image");
        image=hex_bytes(first?png1:png2);body=image;mime="image/png";break;
      }
    }
    return reply(op(),outer_,next_++,200,mime,body);
  }
};
}
