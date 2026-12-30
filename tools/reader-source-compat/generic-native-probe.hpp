
#pragma once
#include "shared_runtime.hpp"
namespace tsugi_reader_lab::generic_probe {
constexpr char HASH[]="cdb803e573a0d80f59f8cdcc79a20752ef1203c60c90d8346c3347c39b869cab";
constexpr char SIGNER[]="d31a864277e9aaf72510ee0edf09c70db548f9e6955363eb31d7d98d52353c54";
constexpr char PACKAGE[]="eu.kanade.tachiyomi.extension.en.tsugilab";
constexpr int64_t SOURCE=922337203685477000LL;
extern "C" void* tsugi_reader_native_source_child(void*,const wchar_t*,const wchar_t*,HANDLE,const char*,uint64_t,const char*,const wchar_t* const*,size_t,HANDLE*,HANDLE*,HANDLE*)noexcept;
extern "C" int tsugi_reader_native_source_alive(void*)noexcept;
extern "C" int tsugi_reader_native_source_cancel(void*)noexcept;
extern "C" int tsugi_reader_native_source_close(void*,DWORD)noexcept;
extern "C" void tsugi_reader_native_source_free(void*)noexcept;
inline void be(std::string& b,uint64_t v,int n){for(int i=n-1;i>=0;--i)b.push_back((char)(v>>(i*8)));}
inline uint64_t field(const std::string& b,size_t p,size_t n){
    require(n<=8&&p<=b.size()&&n<=b.size()-p,"exact generic field");uint64_t v=0;
    for(size_t i=0;i<n;++i)v=(v<<8)|(unsigned char)b[p+i];return v;
}
inline std::string header(unsigned op,uint64_t seq,int64_t source){
    std::string s;be(s,2,1);be(s,op,1);be(s,seq,8);be(s,static_cast<uint64_t>(source),8);return s;
}
inline std::string frame(const std::string& s){std::string b;be(b,s.size(),4);return b+s;}
class Child{
    void* value_=nullptr;Handle in_,out_,err_;
    std::string diagnostic_;
    void drain(){
        DWORD available=0;
        while(PeekNamedPipe(err_.h,nullptr,0,nullptr,&available,nullptr)&&available){
            char chunk[1024];DWORD got=0;
            require(diagnostic_.size()+available<16384&&ReadFile(err_.h,chunk,(std::min)(available,DWORD(sizeof(chunk))),&got,nullptr)&&got,"bounded generic stderr");
            diagnostic_.append(chunk,got);
        }
    }
public:
    Child(SharedPublicRuntime& runtime,const fs::path& owned,const fs::path& jar,HANDLE pinned,
        const char* scope,const std::vector<const wchar_t*>& cp){
        value_=tsugi_reader_native_source_child(&runtime,owned.c_str(),jar.c_str(),pinned,HASH,9658,scope,cp.data(),cp.size(),&in_.h,&out_.h,&err_.h);
        require(value_&&in_.valid()&&out_.valid()&&err_.valid(),"actual generic native source launch");
    }
    ~Child(){if(value_)tsugi_reader_native_source_free(value_);}
    void send(const std::string& s){
        require(s.size()<=4096,"small bounded generic frame");DWORD n=0;
        require(WriteFile(in_.h,s.data(),(DWORD)s.size(),&n,nullptr)&&n==s.size(),"generic frame write");
    }
    std::string read(size_t n,ULONGLONG deadline){
        std::string s;s.reserve(n);
        while(s.size()<n){
            drain();require(GetTickCount64()<deadline,"generic absolute deadline");
            DWORD available=0;
            if(!PeekNamedPipe(out_.h,nullptr,0,nullptr,&available,nullptr)){
                if(!diagnostic_.empty())std::printf("GENERIC_AUTHORED_DIAGNOSTIC %.*s\n",(int)diagnostic_.size(),diagnostic_.data());
                require(false,"generic unexpected EOF");
            }
            if(available){char chunk[4096];DWORD got=0;
                require(ReadFile(out_.h,chunk,(DWORD)(std::min)((size_t)available,(std::min)(sizeof(chunk),n-s.size())),&got,nullptr)&&got,"generic frame read");
                s.append(chunk,got);
            }else{require(tsugi_reader_native_source_alive(value_)==1,"generic child still alive");Sleep(5);}
        }
        return s;
    }
    std::string recv(){auto deadline=GetTickCount64()+15000;auto n=field(read(4,deadline),0,4);require(n>=19&&n<=2*1024*1024,"generic frame bound");return read((size_t)n,deadline);}
    void clean(){
        in_.reset();
        require(tsugi_reader_native_source_close(value_,10000)==1,"actual generic EOF Job0");
        drain();DWORD n=0;require(!PeekNamedPipe(out_.h,nullptr,0,nullptr,&n,nullptr)&&GetLastError()==ERROR_BROKEN_PIPE&&diagnostic_.empty(),"generic stdout EOF stderr0");
    }
};
inline std::string admission(const std::string& generation,int64_t selected){
    return std::string("{\"package\":\"")+PACKAGE+"\",\"versionCode\":106001,\"versionName\":\"1.6.1\",\"signerSha256\":\""+
        SIGNER+"\",\"entrypoint\":\"tsugi.bench.SyntheticFactory\",\"sourceIds\":[\"-922337203685477000\",\"922337203685477000\"],\"requestedSource\":"+
        (selected?"\""+std::to_string(selected)+"\"":"null")+",\"launchGeneration\":\""+generation+"\"}";
}
inline void inventory(Child& child,const std::string& generation,int64_t source){
    child.send(frame(header(1,1,0)+admission(generation,source)));
    auto f=child.recv();require(f.compare(0,18,header(1,1,0))==0&&field(f,18,1)==1,"exact generic inventory frame");
    auto body=f.substr(19);
    require(body.find("\"launchGeneration\":\""+generation+"\"")!=std::string::npos&&
        body.find("\"package\":\""+std::string(PACKAGE)+"\"")!=std::string::npos&&
        body.find("\"id\":\"922337203685477000\"")!=std::string::npos&&
        body.find("\"id\":\"-922337203685477000\"")!=std::string::npos&&
        body.find("\"capabilities\":[]")!=std::string::npos,"exact generic admitted identity");
}
inline void selected_catalogue(Child& child,int64_t source){
    child.send(frame(header(2,2,source)+R"json({"mode":"popular","page":1,"query":""})json"));
    auto f=child.recv();
    require(f.compare(0,18,header(0x7f,2,source))==0&&field(f,18,1)==4&&field(f,19,1)==1&&field(f,20,1)==2&&field(f,21,8)==1,"exact generic callback scope");
    auto meta=field(f,29,4),body=field(f,33,4);
    require(meta>0&&meta<=32768&&body==0&&f.size()==37+meta,"exact generic authored callback body");
    auto expected=std::string("{\"version\":1,\"seq\":1,\"source\":\"")+std::to_string(source)+"\",\"method\":\"GET\",\"url\":\"https://fixture.example.com/catalogue\",\"headers\":[],\"body_len\":0}";
    require(f.substr(37)==expected,"exact authored virtual request");
    auto reply=header(0x7f,2,source);be(reply,1,1);be(reply,2,1);be(reply,1,8);
    const std::string mime="application/json",response="{\"authored\":true}";
    be(reply,200,2);be(reply,mime.size(),2);be(reply,response.size(),4);reply+=mime+response;
    child.send(frame(reply));
    auto result=child.recv();
    auto title=source==SOURCE?"TSUGI Synthetic Title":"TSUGI Synthetic Other Title";
    require(result.compare(0,18,header(2,2,source))==0&&field(result,18,1)==1&&
        result.find(title)!=std::string::npos&&result.find("\"hasNextPage\":true")!=std::string::npos,"actual generic selected authored catalogue");
}
inline void run(SharedPublicRuntime& runtime,const fs::path& owned,const fs::path& jar,const std::vector<const wchar_t*>& cp){
    Handle file(CreateFileW(jar.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
    require(file.valid()&&digest_file(file.h,9658)==HASH,"exact held authored signed source");
    {Child factory(runtime,owned,jar,file.h,"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",cp);
     inventory(factory,"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",0);factory.clean();}
    {Child a(runtime,owned,jar,file.h,"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",cp);
     inventory(a,"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",SOURCE);selected_catalogue(a,SOURCE);a.clean();}
    {Child b(runtime,owned,jar,file.h,"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",cp);
     inventory(b,"cccccccccccccccccccccccccccccccc",-SOURCE);selected_catalogue(b,-SOURCE);b.clean();}
    std::puts("ACTUAL_GENERIC_SIGNED_AUTHORED_FACTORY_AND_BOTH_SELECTED_CALLBACKS_JOB0_GREEN");
}
}
