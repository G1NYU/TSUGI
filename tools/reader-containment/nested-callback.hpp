#pragma once
// Authored-only Windows nested V2 callback acceptance. No internet transport,
// source credentials, publisher execution or production parser.
#include "ordinary_controller.hpp"
#include <thread>
#include <atomic>
namespace tsugi_reader_lab::nested_lab {
constexpr uint64_t SOURCE=9007199254740995ULL, OUTER=41;
constexpr unsigned OP=2,CALLBACK_OP=0x7f;
constexpr size_t MAX_META=32768,MAX_BODY=262144,MAX_REPLY=16u<<20;
inline void append_be(std::string& b,uint64_t v,int n){for(int i=n-1;i>=0;--i)b.push_back((char)(v>>(i*8)));}
inline uint64_t read_be(const std::string& b,size_t p,size_t n){
  require(n<=8&&p<=b.size()&&n<=b.size()-p,"nested field length");
  uint64_t value=0;for(size_t i=0;i<n;++i)value=(value<<8)|(unsigned char)b[p+i];return value;
}
inline std::string header(unsigned op,uint64_t outer=OUTER,uint64_t source=SOURCE){
  std::string h;append_be(h,2,1);append_be(h,op,1);append_be(h,outer,8);append_be(h,source,8);return h;
}
inline std::string framed(const std::string& data){
  require(data.size()<=MAX_REPLY+164,"nested frame cap");
  std::string out;append_be(out,data.size(),4);out+=data;return out;
}
struct Callback{std::string meta,body;};
inline Callback decode(const std::string& f,uint64_t seq){
  require(seq>0&&seq<=24&&f.size()>=37&&f.compare(0,18,header(CALLBACK_OP))==0&&read_be(f,18,1)==4&&
    read_be(f,19,1)==1&&read_be(f,20,1)==OP&&read_be(f,21,8)==seq,"exact active outer and nested scope");
  const auto m=read_be(f,29,4),b=read_be(f,33,4);
  require(m>0&&m<=MAX_META&&b<=MAX_BODY&&f.size()==37+m+b,"nested body/meta cap");
  return Callback{f.substr(37,(size_t)m),f.substr(37+(size_t)m,(size_t)b)};
}
inline std::string reply(uint64_t seq,unsigned status,const std::string& mime,const std::string& body){
  require(seq>0&&seq<=24&&mime.size()<=128&&body.size()<=MAX_REPLY,"native reply cap");
  auto f=header(CALLBACK_OP);append_be(f,1,1);append_be(f,OP,1);append_be(f,seq,8);
  append_be(f,status,2);append_be(f,mime.size(),2);append_be(f,body.size(),4);f+=mime;f+=body;
  return framed(f);
}
inline std::string meta(uint64_t seq,const std::string& method,const std::string& url,const std::string& headers,size_t body){
  // Exact authored fixture literals only. Never invoke with arbitrary source strings.
  return "{\"version\":1,\"seq\":"+std::to_string(seq)+",\"source\":\"9007199254740995\",\"method\":\""+method+
    "\",\"url\":\""+url+"\",\"headers\":["+headers+"],\"body_len\":"+std::to_string(body)+"}";
}
inline std::string approved_headers(){
  return R"json({"name":"Accept","value":"application/json"},{"name":"Accept-Language","value":"en"},{"name":"X-Requested-With","value":"XMLHttpRequest"})json";
}
inline std::string response_for(const Callback& c,uint64_t seq){
  const auto h=approved_headers();const std::string url="https://fixture.example.com";
  switch(seq){
    case 1:
      require(c.meta==meta(seq,"GET",std::string(url)+"/catalogue?q=Fixture%20Second",h,0)&&c.body.empty(),"exact authored catalogue");
      return reply(seq,200,"application/json",R"json({"title":"Fixture"})json");
    case 2:
      require(c.meta==meta(seq,"POST",std::string(url)+"/search",h+R"json(,{"name":"Content-Type","value":"application/json"})json",22)&&c.body==R"json({"q":"Fixture Second"})json","exact authored post");
      return reply(seq,200,"application/json",R"json({"filtered":true})json");
    case 3:
      require(c.meta==meta(seq,"GET",std::string(url)+"/redirect",h,0)&&c.body.empty(),"exact authored redirect fixture");
      return reply(seq,200,"text/html; charset=utf-8","<p>Fixture redirect</p>");
    case 4:
      require(c.meta==meta(seq,"GET",std::string(url)+"/catalogue?q=Fixture%20Second",R"json({"name":"Authorization","value":"synthetic forbidden"},)json"+h,0)&&c.body.empty(),"exact rejected auth request");
      return reply(seq,0,"","");
    case 5:
      require(c.meta==meta(seq,"GET","https://127.0.0.1/catalogue",h,0)&&c.body.empty(),"exact rejected private endpoint");
      return reply(seq,0,"","");
  }
  require(false,"unexpected authored callback");return {};
}
class Pipes {
  OrdinaryChild& child_;
  Handle in_,out_,err_;
  bool errEnd_=false;
  std::string diagnostic_;
public:
  Pipes(OrdinaryChild& child):child_(child),in_(child.take_stdin()),out_(child.take_stdout()),err_(child.take_stderr()){}
  void drain(){
    while(!errEnd_){
      DWORD n=0;if(!PeekNamedPipe(err_.h,nullptr,0,nullptr,&n,nullptr)){
        require(GetLastError()==ERROR_BROKEN_PIPE,"nested stderr end");errEnd_=true;return;
      }
      if(!n)return;
      require(diagnostic_.size()+n<16384,"nested stderr cap");
      char buf[1024]{};DWORD got=0;require(ReadFile(err_.h,buf,min(n,(DWORD)sizeof(buf)),&got,nullptr)&&got>0,"nested read stderr");diagnostic_.append(buf,got);
    }
  }
  std::string read_exact(size_t n,ULONGLONG deadline){
    std::string b;b.reserve(n);
    while(b.size()<n){
      require(GetTickCount64()<deadline,"nested absolute deadline");
      drain();DWORD a=0;
      if(!PeekNamedPipe(out_.h,nullptr,0,nullptr,&a,nullptr)){
        if(!diagnostic_.empty())std::printf("authored JVM diagnostic=%.*s\n",(int)diagnostic_.size(),diagnostic_.data());
        require(false,"nested unexpected EOF");
      }
      if(a){char buf[4096]{};DWORD got=0;auto take=(DWORD)min((size_t)a,min(sizeof(buf),n-b.size()));
        require(ReadFile(out_.h,buf,take,&got,nullptr)&&got>0,"nested read stdout");b.append(buf,got);}
      else{require(GetTickCount64()<deadline&&WaitForSingleObject(child_.process_handle(),0)==WAIT_TIMEOUT,"nested deadline/exit");Sleep(5);}
    }
    return b;
  }
  std::string read_frame(ULONGLONG deadline){
    auto len=read_be(read_exact(4,deadline),0,4);require(len>=19&&len<=37+MAX_META+MAX_BODY,"nested incoming cap");
    return read_exact((size_t)len,deadline);
  }
  void send_small(const std::string& frame){
    require(frame.size()<=4096,"authored small frame");
    DWORD n=0;require(WriteFile(in_.h,frame.data(),(DWORD)frame.size(),&n,nullptr)&&n==frame.size(),"nested write frame");
  }
  void send_outer(const std::string& mode){send_small(framed(header(OP)+"{\"mode\":\""+mode+"\"}"));}
  void finish(){
    in_.reset();child_.wait_clean(10000);drain();
    DWORD n=0;require(!PeekNamedPipe(out_.h,nullptr,0,nullptr,&n,nullptr)&&GetLastError()==ERROR_BROKEN_PIPE&&errEnd_&&diagnostic_.empty(),"nested exact EOF stderr0");
  }
  void blocked_reply_and_cancel(const std::string& bytes){
    require(bytes.size()>4096,"actual blocked large reply");
    std::atomic<bool> done=false,ok=false;DWORD sent=0;
    std::thread writer([&]{ok=WriteFile(in_.h,bytes.data(),(DWORD)bytes.size(),&sent,nullptr)!=0;done=true;});
    Sleep(200);
    const bool blocked=!done.load();
    // Exact Job owns the only remote reader. No unrelated process or handle.
    child_.cancel();
    if(WaitForSingleObject(writer.native_handle(),2000)!=WAIT_OBJECT_0){
      CancelSynchronousIo(writer.native_handle());
      if(WaitForSingleObject(writer.native_handle(),2000)!=WAIT_OBJECT_0)std::terminate();
    }
    writer.join();
    require(blocked&&done&&!ok&&sent<bytes.size(),"actual blocked write released by exact Job cancellation");
  }
};
inline void run(const VerifiedBundle& bundle,const fs::path& data,PSID sid){
  const auto start=GetTickCount64();
  {
    OrdinaryChild child(bundle,sid,data,AuthoredFixture::NestedV2);Pipes pipes(child);pipes.send_outer("normal");
    const auto deadline=GetTickCount64()+15000;
    for(uint64_t seq=1;seq<=5;++seq){
      auto c=decode(pipes.read_frame(deadline),seq);
      pipes.send_small(response_for(c,seq));
    }
    auto expected=header(OP);expected.push_back(1);expected+="NESTED_ASYNC_NATIVE_MEDIA_HEADERS_OK";
    require(pipes.read_frame(deadline)==expected,"exact final V2 frame and stale callback denial");pipes.finish();
  }
  std::printf("WINDOWS_CONTAINED_NESTED_ASYNC_NATIVE_MEDIA_HEADERS_OK elapsed_ms=%llu\n",(unsigned long long)(GetTickCount64()-start));
  for(const auto mode:{"bad-source","bad-op","bad-seq"}){
    OrdinaryChild child(bundle,sid,data,AuthoredFixture::NestedV2);Pipes pipes(child);pipes.send_outer(mode);
    auto frame=pipes.read_frame(GetTickCount64()+10000);bool rejected=false;
    try{(void)decode(frame,1);}catch(const std::exception&){rejected=true;}
    require(rejected,"wrong scope must reject before any fixture response");child.cancel();
  }
  std::puts("WINDOWS_CONTAINED_WRONG_SCOPE_REAPED_OK");
  {
    OrdinaryChild child(bundle,sid,data,AuthoredFixture::NestedV2);Pipes pipes(child);pipes.send_outer("cancel");
    auto c=decode(pipes.read_frame(GetTickCount64()+10000),1);
    require(c.meta==meta(1,"GET","https://fixture.example.com/catalogue",approved_headers(),0)&&c.body.empty(),"cancel exact pending callback");
    require(WaitForSingleObject(child.process_handle(),0)==WAIT_TIMEOUT,"child awaiting callback");
    child.cancel();
  }
  {
    OrdinaryChild child(bundle,sid,data,AuthoredFixture::NestedV2);Pipes pipes(child);pipes.send_outer("no-read");
    auto c=decode(pipes.read_frame(GetTickCount64()+10000),1);
    require(c.meta==meta(1,"GET","https://fixture.example.com/catalogue","",0)&&c.body.empty(),"blocked exact pending callback");
    std::string body(1024*1024,'x');body.front()='"';body.back()='"';
    pipes.blocked_reply_and_cancel(reply(1,200,"application/json",body));
  }
  std::puts("WINDOWS_CONTAINED_CALLBACK_CANCEL_AND_BLOCKED_PIPE_JOB0_OK");
}
}
