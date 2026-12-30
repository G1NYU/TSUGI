// Standalone authored route proof; no publisher, host, network or filesystem.
#include "komga-callback-fixture.hpp"
#include <iostream>
using namespace tsugi_komga_fixture;
static std::string meta(uint64_t seq,std::string method,std::string url,std::string body,std::string extra=""){
  auto h=std::string(R"json({"name":"User-Agent","value":"TachiyomiKomga/fixture"},{"name":"Referer","value":"https://fixture.invalid/"},{"name":"X-API-Key","value":"fixture-local-throwaway"})json");
  if(method=="POST")h+=R"json(,{"name":"Content-Type","value":"application/json; charset=utf-8"})json";
  h+=extra;
  return "{\"version\":1,\"seq\":"+std::to_string(seq)+",\"source\":\""+std::to_string(SOURCE)+"\",\"method\":\""+method+
    "\",\"url\":\""+url+"\",\"headers\":["+h+"],\"body_len\":"+std::to_string(body.size())+"}";
}
static std::string callback(uint8_t op,uint64_t outer,uint64_t seq,const std::string& method,const std::string& url,const std::string& body="",const std::string& extra="",uint64_t source=SOURCE){
  auto m=meta(seq,method,url,body,extra);auto out=header(CALLBACK_OP,outer,source);
  put_be(out,4,1);put_be(out,1,1);put_be(out,op,1);put_be(out,seq,8);put_be(out,m.size(),4);put_be(out,body.size(),4);
  return out+m+body;
}
static void accepted(Route& route,uint64_t outer,uint64_t seq,const std::string& method,const std::string& path,std::string_view expected,std::string_view mime,const std::string& body=""){
  auto f=callback(route.op(),outer,seq,method,std::string(ORIGIN)+path,body);
  auto reply=route.handle(f);
  check(get_be(reply,0,4)==reply.size()-4&&reply.substr(4,18)==header(CALLBACK_OP,outer,SOURCE),"authored reply header");
  check(get_be(reply,22,1)==1&&get_be(reply,23,1)==route.op()&&get_be(reply,24,8)==seq&&get_be(reply,32,2)==200,"authored reply scope/status");
  auto m=get_be(reply,34,2),b=get_be(reply,36,4);
  check(m==mime.size()&&b==expected.size()&&reply.size()==40+m+b&&reply.substr(40,m)==mime&&reply.substr(40+m,b)==expected,"authored reply exact bytes");
}
template<typename F>static void rejected(F f){bool bad=false;try{f();}catch(const std::runtime_error&){bad=true;}check(bad,"fixture negative accepted");}
int main(){
  const auto condition=R"json({"condition":{"allOf":[{"deleted":{"operator":"isFalse"}}]}})json";
  const auto search=R"json({"condition":{"allOf":[{"deleted":{"operator":"isFalse"}}]},"fullTextSearch":"fixture second"})json";
  Route first(Purpose::First,1);accepted(first,1,1,"POST","/api/v1/series/list?page=0&sort=metadata.titleSort%2Casc",catalogue_first,"application/json",condition);check(first.completed(),"first route");
  rejected([&]{first.handle(callback(2,1,2,"POST",std::string(ORIGIN)+"/api/v1/series/list?page=0&sort=metadata.titleSort%2Casc",condition));});
  Route second(Purpose::Second,2);accepted(second,2,1,"POST","/api/v1/series/list?page=1&sort=metadata.titleSort%2Casc",catalogue_second,"application/json",condition);
  Route q(Purpose::Search,3);accepted(q,3,1,"POST","/api/v1/series/list?page=0",search_second,"application/json",search);
  Route detail(Purpose::Details,4);accepted(detail,4,1,"GET","/api/v1/series/s1/books?unpaged=true&media_status=READY&deleted=false",chapters,"application/json");
  check(!detail.completed(),"details premature completion");accepted(detail,4,2,"GET","/api/v1/series/s1",details,"application/json");check(detail.completed(),"details complete");
  uint64_t outer=5;
  for(auto p:{Purpose::PagesA,Purpose::ImageA1,Purpose::ImageA2,Purpose::PagesB,Purpose::ImageB1,Purpose::ImageB2}){
    Route r(p,outer);
    auto a=p==Purpose::PagesA||p==Purpose::ImageA1||p==Purpose::ImageA2;
    auto manifest=p==Purpose::PagesA||p==Purpose::PagesB;
    auto one=p==Purpose::ImageA1||p==Purpose::ImageB1;
    auto path=std::string("/api/v1/books/s1-")+(a?"A":"B")+"/pages"+(manifest?"":one?"/1":"/2");
    auto data=manifest?std::string(pages):hex_bytes(one?png1:png2);
    accepted(r,outer,1,"GET",path,data,manifest?"application/json":"image/png");check(r.completed(),"route done");++outer;
  }
  std::string good=std::string(ORIGIN)+"/api/v1/series/list?page=0&sort=metadata.titleSort%2Casc";
  rejected([&]{Route r(Purpose::First,11);r.handle(callback(2,12,1,"POST",good,condition));});
  rejected([&]{Route r(Purpose::First,11);r.handle(callback(2,11,2,"POST",good,condition));});
  rejected([&]{Route r(Purpose::First,11);r.handle(callback(2,11,1,"POST",good,condition,"",SOURCE+1));});
  rejected([&]{Route r(Purpose::First,11);r.handle(callback(2,11,1,"POST","https://example.com/api/v1/series/list?page=0",condition));});
  rejected([&]{Route r(Purpose::First,11);r.handle(callback(2,11,1,"POST",good,condition,R"json(,{"name":"Authorization","value":"not-allowed"})json"));});
  rejected([&]{Route r(Purpose::First,11);r.handle(callback(2,11,1,"POST",good,condition,R"json(,{"name":"X-API-Key","value":"duplicate"})json"));});
  rejected([&]{Route r(Purpose::First,11);r.handle(callback(2,11,1,"POST",good,"{\"other\":1}"));});
  rejected([&]{Route r(Purpose::Details,11);r.handle(callback(3,11,1,"GET",std::string(ORIGIN)+"/api/v1/series/s1"));r.handle(callback(3,11,2,"GET",std::string(ORIGIN)+"/api/v1/series/s1"));});
  std::cout<<"AUTHORED_KOMGA_VIRTUAL_ROUTER_EXACT_SCOPE_NO_NETWORK_OK\n";
}
