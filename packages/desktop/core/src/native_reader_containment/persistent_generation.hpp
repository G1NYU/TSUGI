#pragma once
#include "ordinary_controller.hpp"
namespace tsugi_reader_lab {
// The fixture root is the existing CurrentUser::create_root owner-only
// directory. Check its actual held object again, not a path ACL snapshot.
inline void verify_host_root(HANDLE h,PSID user){
 PSID owner=nullptr;PACL acl=nullptr;PSECURITY_DESCRIPTOR sd=nullptr;
 auto status=GetSecurityInfo(h,SE_FILE_OBJECT,OWNER_SECURITY_INFORMATION|DACL_SECURITY_INFORMATION,&owner,nullptr,&acl,nullptr,&sd);
 struct Release{PSECURITY_DESCRIPTOR p;~Release(){if(p)LocalFree(p);}}release{sd};
 require(status==ERROR_SUCCESS&&owner&&EqualSid(owner,user)&&acl&&acl->AceCount==1,"native host root exact owner-only ACL");
 SECURITY_DESCRIPTOR_CONTROL control{};DWORD revision=0;
 require(GetSecurityDescriptorControl(sd,&control,&revision)&&(control&SE_DACL_PROTECTED)&&(control&SE_DACL_PRESENT),"native host root protected DACL");
 void* raw=nullptr;require(GetAce(acl,0,&raw)!=0,"native host root ACE");
 auto* ace=static_cast<ACCESS_ALLOWED_ACE*>(raw);
 require(ace->Header.AceType==ACCESS_ALLOWED_ACE_TYPE&&ace->Header.AceFlags==(OBJECT_INHERIT_ACE|CONTAINER_INHERIT_ACE)&&
         ace->Mask==FILE_ALL_ACCESS&&EqualSid(&ace->SidStart,user),"native host root exact current-user rights");
}
// Full 256-bit manifest digest, lowercase base32 (no padding). Compact
// filesystem key avoids classic Win32 path limits without dropping digest
// bits or introducing case-sensitive aliases on Windows.
inline std::wstring generation_key(const char* manifestSha){
 require(manifestSha&&hex_digest(manifestSha),"exact lowercase manifest key");
 auto nibble=[](char c)->unsigned{return c<='9'?unsigned(c-'0'):unsigned(c-'a'+10);};
 const wchar_t alphabet[]=L"abcdefghijklmnopqrstuvwxyz234567";
 uint32_t accumulator=0;unsigned bits=0;std::wstring key;key.reserve(52);
 for(size_t i=0;i<64;i+=2){
   accumulator=(accumulator<<8)|(nibble(manifestSha[i])<<4)|nibble(manifestSha[i+1]);bits+=8;
   while(bits>=5){bits-=5;key+=alphabet[(accumulator>>bits)&31];}
 }
 if(bits)key+=alphabet[(accumulator<<(5-bits))&31];
 require(key.size()==52,"complete compact 256-bit generation key");return key;
}

// Both authored and production public-byte stages use the same tested
// no-replace persistent generation algorithm. Caller owns exact manifest,
// source pins, native root pins and ACL. No path deletion/repair.
template<typename StageAcl>
inline void publish_generation(const fs::path& source,const fs::path& stage,const fs::path& pending,
  const std::vector<ManifestEntry>& manifest,StageAcl& readAcl,PSID user,PSID accessSid,
  uint32_t& phase,uint64_t& copied_bytes,bool& recovered_pending){
   BOOL present=FALSE,defaulted=FALSE;PACL dacl=nullptr;
   require(GetSecurityDescriptorDacl(readAcl.p,&present,&dacl,&defaulted)!=0&&present&&dacl,"stage DACL");
   const DWORD exists=GetFileAttributesW(stage.c_str());
   if(exists==INVALID_FILE_ATTRIBUTES){
     const auto error=GetLastError();require(error==ERROR_FILE_NOT_FOUND||error==ERROR_PATH_NOT_FOUND,"generation lookup failed");
     // First use only. Build at the exact manifest-addressed pending name,
     // publish atomically without replacement, then verify every byte at the
     // final name. After interruption a complete pending generation may be
     // verified and adopted; an incomplete one is refused (no endless copies,
     // no implicit deletion or repair).
     phase=5;
     // pending and stage names supplied by the native full-digest generation key.
     const DWORD pendingAttributes=GetFileAttributesW(pending.c_str());
     if(pendingAttributes==INVALID_FILE_ATTRIBUTES){
       const auto error=GetLastError();require(error==ERROR_FILE_NOT_FOUND||error==ERROR_PATH_NOT_FOUND,"pending generation lookup failed");
       require(CreateDirectoryW(pending.c_str(),&readAcl.attrs)!=0,"fresh immutable generation staging root");
       auto pending_pin=pin_directory(pending);
       std::set<fs::path> dirs{pending};
       for(auto& e:manifest){
         auto to=pending/e.relative,from=source/e.relative;
         std::vector<fs::path> chain;
         for(auto p=to.parent_path();p!=pending;p=p.parent_path())chain.push_back(p);
         phase=6;
         for(auto i=chain.rbegin();i!=chain.rend();i++)if(dirs.insert(*i).second){
           require(CreateDirectoryW(i->c_str(),&readAcl.attrs)!=0,"fresh stage directory");
         }
         phase=7;
         if(!CopyFileW(from.c_str(),to.c_str(),TRUE)){
           const DWORD error=GetLastError();
           const DWORD sourceAttributes=GetFileAttributesW(from.c_str()),parentAttributes=GetFileAttributesW(to.parent_path().c_str());
           std::fprintf(stderr,"fixture generation copy refused: code=%lu source_chars=%zu target_chars=%zu parent_chars=%zu source_exists=%d parent_exists=%d\n",error,from.native().size(),to.native().size(),to.parent_path().native().size(),sourceAttributes!=INVALID_FILE_ATTRIBUTES,parentAttributes!=INVALID_FILE_ATTRIBUTES);
           SetLastError(error);require(false,"copy exact staged fixture file");
         }
         copied_bytes+=e.bytes;
         phase=8;
         require(SetNamedSecurityInfoW(to.wstring().data(),SE_FILE_OBJECT,DACL_SECURITY_INFORMATION|PROTECTED_DACL_SECURITY_INFORMATION,nullptr,nullptr,dacl,nullptr)==ERROR_SUCCESS,"protected staged fixture file ACL");
       }
       pending_pin.reset();
     }else{
       phase=16;
       require((pendingAttributes&FILE_ATTRIBUTE_DIRECTORY)&&!(pendingAttributes&FILE_ATTRIBUTE_REPARSE_POINT),"interrupted pending generation ordinary root");
       // Verify before adopting a previously interrupted pending directory.
       // Release its pins only for the atomic move, then verify the final
       // actual object again; no executable uses the temporary path.
       auto prior=std::make_unique<VerifiedBundle>(pending,manifest);
       prior->verify_acl(user,accessSid);prior.reset();recovered_pending=true;
     }
     phase=15;
     require(MoveFileExW(pending.c_str(),stage.c_str(),MOVEFILE_WRITE_THROUGH)!=0,"publish new generation without replacement");
   }else{
     // Existing generation is never modified, copied over, or silently
     // repaired. Exact byte, ACL, inventory and real held file-ID checks below
     // must all pass again before each new app's first use.
     require((exists&FILE_ATTRIBUTE_DIRECTORY)&&!(exists&FILE_ATTRIBUTE_REPARSE_POINT),"existing generation ordinary root");
   }

}
}
