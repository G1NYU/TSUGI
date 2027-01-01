//! QA-only standard-account AppContainer controller. No provider traffic.
use anyhow::{Context, Result, bail, ensure};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{
    ffi::{OsStr, OsString},
    fs::{self, File},
    io::{Read, Write},
    mem::{size_of, zeroed},
    net::{TcpListener, TcpStream},
    os::windows::{
        ffi::{OsStrExt, OsStringExt},
        fs::{MetadataExt,OpenOptionsExt},
        io::{AsRawHandle, FromRawHandle},
    },
    path::{Path, PathBuf},
    ptr::{null, null_mut},
    sync::atomic::{AtomicU8,AtomicUsize,Ordering},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use windows_sys::Win32::{
    Foundation::*,
    Security::{Authorization::{ConvertSidToStringSidW, GetSecurityInfo, SE_FILE_OBJECT}, Isolation::*, *},
    Storage::FileSystem::{
        BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_REPARSE_POINT, GetFileInformationByHandle,
    },
    System::{Com::CoTaskMemFree, Diagnostics::Debug::{GetErrorMode,SetErrorMode,SEM_FAILCRITICALERRORS,SEM_NOGPFAULTERRORBOX}, JobObjects::*, Pipes::CreatePipe, Threading::*},
    UI::Shell::{FOLDERID_LocalAppData, GetUserProfileDirectoryW, SHGetKnownFolderPath},
};
fn wide(s: impl AsRef<OsStr>) -> Vec<u16> {
    s.as_ref().encode_wide().chain([0]).collect()
}
fn sha(p: &Path) -> Result<String> {
    let b = fs::read(p).context("prestage worker digest read")?;
    Ok(format!("{:x}", Sha256::digest(&b)))
}
fn check(ok: i32, label: &str) -> Result<()> {
    if ok == 0 {
        bail!("{label}: {}", std::io::Error::last_os_error());
    }
    Ok(())
}
fn hresult(hr: i32, label: &str) -> Result<()> {
    ensure!(hr == 0, "{label}: HRESULT 0x{:08x}", hr as u32);
    Ok(())
}
struct Handle(HANDLE);
impl Handle {
    fn new(h: HANDLE, label: &str) -> Result<Self> {
        ensure!(
            !h.is_null() && h != INVALID_HANDLE_VALUE,
            "{label}: {}",
            std::io::Error::last_os_error()
        );
        Ok(Self(h))
    }
    fn into_file(mut self) -> File {
        let h = self.0;
        self.0 = null_mut();
        unsafe { File::from_raw_handle(h) }
    }
}
impl Drop for Handle {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                CloseHandle(self.0);
            }
        }
    }
}
// Only token-derived profile paths are used. Start-Process can leave inherited
// environment variables pointing at a different user's profile.
struct StandardUserPaths {
    profile: PathBuf,
    local_appdata: PathBuf,
    sid: String,
    inherited_local_appdata_matches: bool,
}
fn same_profile_path(a:&Path,b:&Path)->bool{
    a.is_absolute()&&b.is_absolute()&&a.to_str().zip(b.to_str()).is_some_and(|(x,y)|x.eq_ignore_ascii_case(y))
}
fn plain_profile_dir(path:&Path)->Result<()> {
    ensure!(path.is_absolute()&&!path.components().any(|c|matches!(c,std::path::Component::ParentDir|std::path::Component::CurDir)),"prestage token profile path shape");
    for p in path.ancestors(){
      let md=fs::symlink_metadata(p).context("prestage token profile path metadata")?;
      ensure!(md.is_dir()&&md.file_attributes()&FILE_ATTRIBUTE_REPARSE_POINT==0,"prestage token profile reparse refusal");
    }
    Ok(())
}
fn token_user_sid_text(t:&Handle)->Result<String>{
    unsafe{
      let user=token_data(t,TokenUser)?;
      let sid=(*(user.as_ptr().cast::<TOKEN_USER>())).User.Sid;
      ensure!(!sid.is_null()&&IsValidSid(sid)!=0,"prestage token user SID");
      let mut ptr=null_mut();
      check(ConvertSidToStringSidW(sid,&mut ptr),"prestage token user SID string")?;
      let n=(0..256).find(|i|*ptr.add(*i)==0);
      let result=n.context("prestage token user SID length").and_then(|n|String::from_utf16(std::slice::from_raw_parts(ptr,n)).context("prestage token user SID format"));
      LocalFree(ptr.cast());result
    }
}
impl StandardUserPaths{
    fn current()->Result<Self>{
      unsafe{
        // The current controller was already shown to have a genuine standard
        // process token. Explicit own-token lookup, no admin impersonation.
        let mut h=null_mut();
        check(OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY|TOKEN_IMPERSONATE|TOKEN_DUPLICATE,&mut h),"prestage token profile open")?;
        let t=Handle::new(h,"prestage token profile handle")?;
        let sid=token_user_sid_text(&t)?;
        let mut n=0u32;
        let first=GetUserProfileDirectoryW(t.0,null_mut(),&mut n);
        ensure!(first==0&&GetLastError()==ERROR_INSUFFICIENT_BUFFER&&(2..=32768).contains(&n),"prestage token profile length");
        let mut raw=vec![0u16;n as usize];
        check(GetUserProfileDirectoryW(t.0,raw.as_mut_ptr(),&mut n),"prestage token profile lookup")?;
        let end=raw.iter().position(|c|*c==0).context("prestage token profile termination")?;
        let profile=PathBuf::from(OsString::from_wide(&raw[..end]));
        let expected=profile.join("AppData").join("Local");
        let mut ptr=null_mut();
        let hr=SHGetKnownFolderPath(&FOLDERID_LocalAppData,0,t.0,&mut ptr);
        let result=if hr!=0 {Err(anyhow::anyhow!("prestage token known local folder: HRESULT 0x{:08x}",hr as u32))}else if ptr.is_null(){Err(anyhow::anyhow!("prestage token known local folder pointer"))}else{
          let n=(0..32768).find(|i|*ptr.add(*i)==0).context("prestage token known local folder length");
          n.map(|n|PathBuf::from(OsString::from_wide(std::slice::from_raw_parts(ptr,n))))
        };
        if !ptr.is_null(){CoTaskMemFree(ptr.cast());}
        let local_appdata=result?;
        // This is a newly-created disposable profile: no redirected folders or
        // inherited environment path accepted. The admin wrapper independently
        // requires the same exact token SID/profile/local folder before granting.
        ensure!(same_profile_path(&local_appdata,&expected),"prestage token known local folder mismatch");
        plain_profile_dir(&profile)?;plain_profile_dir(&local_appdata)?;
        let inherited_local_appdata_matches=std::env::var_os("LOCALAPPDATA").is_some_and(|x|same_profile_path(Path::new(&x),&local_appdata));
        Ok(Self{profile,local_appdata,sid,inherited_local_appdata_matches})
      }
    }
    fn verify_file_owner(&self,file:&File,staged:bool)->Result<()>{
      let labels=if staged {
          ("prestage staged token SID changed","prestage staged owner query","prestage staged owner mismatch","prestage staged owner identity","prestage staged owner link refusal")
      }else{
          ("prestage sentinel token SID changed","prestage sentinel owner query","prestage sentinel owner mismatch","prestage sentinel file identity","prestage sentinel link refusal")
      };
      unsafe{
        let token=token(GetCurrentProcess())?;
        ensure!(token_user_sid_text(&token)?==self.sid,"{}",labels.0);
        let user=token_data(&token,TokenUser)?;
        let expected=(*(user.as_ptr().cast::<TOKEN_USER>())).User.Sid;
        let mut owner=null_mut();let mut desc=null_mut();
        let code=GetSecurityInfo(file.as_raw_handle(),SE_FILE_OBJECT,OWNER_SECURITY_INFORMATION,&mut owner,null_mut(),null_mut(),null_mut(),&mut desc);
        let same=code==0&&!owner.is_null()&&!expected.is_null()&&IsValidSid(owner)!=0&&EqualSid(owner,expected)!=0;
        if !desc.is_null(){LocalFree(desc.cast());}
        if code!=0 {bail!("{}: {}",labels.1,std::io::Error::from_raw_os_error(code as i32));}
        ensure!(same,"{}",labels.2);
        let mut info:BY_HANDLE_FILE_INFORMATION=zeroed();
        check(GetFileInformationByHandle(file.as_raw_handle(),&mut info),labels.3)?;
        ensure!(info.nNumberOfLinks==1&&info.dwFileAttributes&FILE_ATTRIBUTE_REPARSE_POINT==0,"{}",labels.4);
        Ok(())
      }
    }
}
struct Profile {
    name: Vec<u16>,
    sid: PSID,
    root: PathBuf,
    data: PathBuf,
    local_appdata: PathBuf,
    sid_text: String,
    safe: bool,
    deleted: bool,
}
impl Profile {
    fn create(user:&StandardUserPaths) -> Result<Self> {
        unsafe {
            let name = wide(format!(
                "Tsugi.AidokuQA.{}.{}",
                std::process::id(),
                SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos()
            ));
            let mut sid = null_mut();
            hresult(
                CreateAppContainerProfile(
                    name.as_ptr(),
                    name.as_ptr(),
                    name.as_ptr(),
                    null(),
                    0,
                    &mut sid,
                ),
                "create unique AppContainer (never reuse)",
            )?;
            let mut p = Self {
                name,
                sid,
                root: PathBuf::new(),
                data: PathBuf::new(),
                local_appdata:user.local_appdata.clone(),
                sid_text: String::new(),
                safe: false,
                deleted: false,
            };
            let mut ss = null_mut();
            check(ConvertSidToStringSidW(sid, &mut ss), "string SID")?;
            let n = (0..256).find(|i| *ss.add(*i) == 0).context("SID length")?;
            p.sid_text = String::from_utf16(std::slice::from_raw_parts(ss, n))?;
            let mut folder = null_mut();
            let hr = GetAppContainerFolderPath(ss, &mut folder);
            LocalFree(ss.cast());
            if hr!=0 {if !folder.is_null(){CoTaskMemFree(folder.cast());}hresult(hr,"profile folder")?;}
            ensure!(!folder.is_null(),"profile folder pointer");
            let found=(0..32768).find(|i| *folder.add(*i)==0).context("profile path length");
            let returned=found.map(|n|PathBuf::from(OsString::from_wide(std::slice::from_raw_parts(folder,n))));
            CoTaskMemFree(folder.cast());
            let returned=returned?;
            ensure!(returned.is_absolute(),"profile path not absolute");
            let moniker=String::from_utf16(&p.name[..p.name.len()-1])?;
            let (root,data)=exact_profile_layout(&user.local_appdata,&moniker,std::process::id(),&returned)?;
            check_profile_layout(&root,&data,&returned)?;
            p.root=root;p.data=data;
            p.safe = true;
            Ok(p)
        }
    }
    fn verify_layout(&self)->Result<()>{
        let moniker=String::from_utf16(&self.name[..self.name.len()-1])?;
        let (root,data)=exact_profile_layout(&self.local_appdata,&moniker,std::process::id(),&self.data)?;
        ensure!(root==self.root&&data==self.data,"unexpected profile root");
        check_profile_layout(&root,&data,&self.data)
    }
    fn cleanup(&mut self) -> Result<()> {
        ensure!(self.safe,"uncertain worker exit; preserve owned profile");
        self.safe=false;
        self.verify_layout()?;
        unsafe {
            hresult(
                DeleteAppContainerProfile(self.name.as_ptr()),
                "delete exact AppContainer profile",
            )?;
        }
        self.deleted = true;
        ensure!(!self.root.try_exists().context("profile root cleanup check")?&&!self.data.try_exists().context("profile data cleanup check")?,"owned profile root not deleted");
        Ok(())
    }
}
impl Drop for Profile {
    fn drop(&mut self) {
        unsafe {
            if self.safe && !self.deleted {
                if self.cleanup().is_err(){eprintln!("QA profile cleanup refused");}
            }
            FreeSid(self.sid);
        }
    }
}
struct Attr {
    ptr: LPPROC_THREAD_ATTRIBUTE_LIST,
    _storage: Vec<usize>,
}
impl Attr {
    fn new() -> Result<Self> {
        unsafe {
            let mut n = 0;
            InitializeProcThreadAttributeList(null_mut(), 3, 0, &mut n);
            ensure!(n > 0 && n <= 65536, "attribute storage size");
            let mut storage = vec![0usize; n.div_ceil(size_of::<usize>())];
            let ptr = storage.as_mut_ptr().cast();
            check(
                InitializeProcThreadAttributeList(ptr, 3, 0, &mut n),
                "init attributes",
            )?;
            Ok(Self {
                ptr,
                _storage: storage,
            })
        }
    }
    fn set<T>(&self, key: u32, v: &T) -> Result<()> {
        unsafe {
            check(
                UpdateProcThreadAttribute(
                    self.ptr,
                    0,
                    key as usize,
                    (v as *const T).cast(),
                    size_of::<T>(),
                    null_mut(),
                    null(),
                ),
                "set process attribute",
            )
        }
    }
}
impl Drop for Attr {
    fn drop(&mut self) {
        unsafe { DeleteProcThreadAttributeList(self.ptr) }
    }
}
fn pipe(child_read: bool) -> Result<(Handle, Handle)> {
    unsafe {
        let attr = SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: null_mut(),
            bInheritHandle: 1,
        };
        let (mut r, mut w) = (null_mut(), null_mut());
        check(CreatePipe(&mut r, &mut w, &attr, 4096), "create pipe")?;
        let r = Handle::new(r, "read pipe")?;
        let w = Handle::new(w, "write pipe")?;
        if child_read {
            check(
                SetHandleInformation(w.0, HANDLE_FLAG_INHERIT, 0),
                "parent pipe noninheritable",
            )?;
            Ok((r, w))
        } else {
            check(
                SetHandleInformation(r.0, HANDLE_FLAG_INHERIT, 0),
                "parent pipe noninheritable",
            )?;
            Ok((w, r))
        }
    }
}
fn token(proc: HANDLE) -> Result<Handle> {
    let mut h = null_mut();
    unsafe {
        check(
            OpenProcessToken(proc, TOKEN_QUERY, &mut h),
            "query process token",
        )?;
    }
    Handle::new(h, "token")
}
fn token_data(token: &Handle, class: TOKEN_INFORMATION_CLASS) -> Result<Vec<usize>> {
    unsafe {
        let mut size = 0;
        GetTokenInformation(token.0, class, null_mut(), 0, &mut size);
        ensure!(size > 0 && size <= 65536, "token size");
        let mut mem = vec![0usize; (size as usize).div_ceil(size_of::<usize>())];
        check(
            GetTokenInformation(token.0, class, mem.as_mut_ptr().cast(), size, &mut size),
            "token info",
        )?;
        Ok(mem)
    }
}
fn parent_unprivileged() -> Result<()> {
    unsafe {
        let t = token(GetCurrentProcess())?;
        let b = token_data(&t, TokenElevation)?;
        ensure!(
            (*(b.as_ptr().cast::<TOKEN_ELEVATION>())).TokenIsElevated == 0,
            "refuse elevated controller"
        );
        let mut admin_sid = [0usize; 16];
        let mut len = (admin_sid.len() * size_of::<usize>()) as u32;
        check(
            CreateWellKnownSid(
                WinBuiltinAdministratorsSid,
                null_mut(),
                admin_sid.as_mut_ptr().cast(),
                &mut len,
            ),
            "admin SID",
        )?;
        let groups = token_data(&t, TokenGroups)?;
        let g = groups.as_ptr().cast::<TOKEN_GROUPS>();
        let count = (*g).GroupCount as usize;
        let first = (*g).Groups.as_ptr();
        let start = first as usize - groups.as_ptr() as usize;
        ensure!(
            count <= 1024
                && start
                    .checked_add(count * size_of::<SID_AND_ATTRIBUTES>())
                    .is_some_and(|end| end <= groups.len() * size_of::<usize>()),
            "token group buffer"
        );
        for row in std::slice::from_raw_parts(first, count) {
            ensure!(IsValidSid(row.Sid) != 0, "invalid returned group SID");
            ensure!(
                EqualSid(row.Sid, admin_sid.as_mut_ptr().cast()) == 0,
                "refuse administrator group token"
            );
        }
        Ok(())
    }
}
fn validate_child(proc: HANDLE, sid: PSID, job: HANDLE) -> Result<()> {
    unsafe {
        let t = token(proc)?;
        let ac = token_data(&t, TokenIsAppContainer)?;
        ensure!(*ac.as_ptr().cast::<u32>() == 1, "not AppContainer");
        let actual = token_data(&t, TokenAppContainerSid)?;
        let sid_actual =
            (*actual.as_ptr().cast::<TOKEN_APPCONTAINER_INFORMATION>()).TokenAppContainer;
        ensure!(
            !sid_actual.is_null() && EqualSid(sid, sid_actual) != 0,
            "wrong AppContainer SID"
        );
        let capabilities = token_data(&t, TokenCapabilities)?;
        ensure!(
            (*capabilities.as_ptr().cast::<TOKEN_GROUPS>()).GroupCount == 0,
            "unexpected capabilities"
        );
        let il = token_data(&t, TokenIntegrityLevel)?;
        let label = (*il.as_ptr().cast::<TOKEN_MANDATORY_LABEL>()).Label.Sid;
        ensure!(!label.is_null(), "integrity SID");
        let count = *GetSidSubAuthorityCount(label);
        ensure!(
            count > 0 && *GetSidSubAuthority(label, count as u32 - 1) <= 0x1000,
            "unexpected integrity level"
        );
        let mut in_job = 0;
        check(IsProcessInJob(proc, job, &mut in_job), "job membership")?;
        ensure!(in_job != 0, "not in exact job");
        Ok(())
    }
}
fn job() -> Result<Handle> {
    unsafe {
        let j = Handle::new(CreateJobObjectW(null(), null()), "create job")?;
        let mut lim: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
        lim.BasicLimitInformation.ActiveProcessLimit = 1;
        lim.BasicLimitInformation.PerJobUserTimeLimit = 20_000_000;
        lim.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_ACTIVE_PROCESS
            | JOB_OBJECT_LIMIT_PROCESS_MEMORY
            | JOB_OBJECT_LIMIT_JOB_MEMORY
            | JOB_OBJECT_LIMIT_JOB_TIME
            | JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        lim.ProcessMemoryLimit = 128 * 1024 * 1024;
        lim.JobMemoryLimit = 128 * 1024 * 1024;
        check(
            SetInformationJobObject(
                j.0,
                JobObjectExtendedLimitInformation,
                (&lim as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            ),
            "bound worker job",
        )?;
        Ok(j)
    }
}
fn bounded_read(mut f: File) -> Result<Vec<u8>> {
    let mut b = Vec::new();
    Read::by_ref(&mut f).take(262145).read_to_end(&mut b)?;
    ensure!(b.len() <= 262144, "bounded pipe overflow");
    Ok(b)
}
fn quote(s: &OsStr) -> Result<String> {
    let s = s.to_str().context("non-UTF8 controlled QA path")?;
    ensure!(
        !s.contains(['"', '\0', '\r', '\n']) && !s.ends_with('\\'),
        "unsafe argument"
    );
    Ok(format!("\"{s}\""))
}
fn exact_profile_layout(local:&Path,moniker:&str,pid:u32,returned:&Path)->Result<(PathBuf,PathBuf)>{
    let prefix=format!("Tsugi.AidokuQA.{pid}.");
    let suffix=moniker.strip_prefix(&prefix).context("unexpected profile moniker")?;
    ensure!(!suffix.is_empty()&&suffix.len()<=40&&suffix.bytes().all(|c|c.is_ascii_digit()),"unexpected profile moniker");
    let root=local.join("Packages").join(moniker);
    let ac=root.join("AC");
    let data=if same_profile_path(returned,&root){root.clone()}else if same_profile_path(returned,&ac){ac}else{bail!("unexpected profile root")};
    Ok((root,data))
}
fn check_profile_layout(root:&Path,data:&Path,returned:&Path)->Result<()>{
    // Do not open arbitrary API output: exact own moniker root/AC layout selection ran first.
    ensure!(same_profile_path(returned,data),"unexpected profile root");
    for path in returned.ancestors().chain(data.ancestors()).chain(root.ancestors()){
        let md=fs::symlink_metadata(path).context(if path==root{"prestage profile root metadata"}else{"prestage profile ancestor metadata"})?;
        ensure!(md.is_dir()&&md.file_attributes()&FILE_ATTRIBUTE_REPARSE_POINT==0,"profile root is not a plain directory");
    }
    // Case-insensitive Windows lexical compare alone is not a directory identity witness.
    let actual=fs::canonicalize(returned).context("prestage profile returned canonicalize")?;
    let expected=fs::canonicalize(data).context("prestage profile data canonicalize")?;
    ensure!(actual==expected,"unexpected profile root");
    Ok(())
}
fn check_file(path: &Path, expected: &str,user:&StandardUserPaths) -> Result<File> {
    let md = fs::symlink_metadata(path).context("prestage staged file metadata")?;
    ensure!(
        md.is_file() && md.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0,
        "not a plain staged file"
    );
    let mut f=fs::OpenOptions::new().read(true).share_mode(1).custom_flags(0x00200000).open(path).context("prestage staged file open")?;
    let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { zeroed() };
    check(
        unsafe { GetFileInformationByHandle(f.as_raw_handle(), &mut info) },
        "staged file identity",
    )?;
    ensure!(info.nNumberOfLinks==1&&info.dwFileAttributes&FILE_ATTRIBUTE_REPARSE_POINT==0,"unexpected staged hardlink");
    user.verify_file_owner(&f,true)?;
    let mut bytes = Vec::new();
    Read::by_ref(&mut f)
        .take(64 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes).context("prestage staged file read")?;
    ensure!(
        bytes.len() <= 64 * 1024 * 1024 && format!("{:x}", Sha256::digest(&bytes)) == expected,
        "staged binary identity"
    );
    Ok(f)
}
// QA-only disposable standard-account controller. Microsoft documents
// these two process error-mode bits as inherited by child processes and
// suppressing critical-error dialogs/WER. Preserve every preexisting bit,
// change no system setting, and restore/verify on every normal return.
const QA_ERROR_FLAGS:u32=SEM_FAILCRITICALERRORS|SEM_NOGPFAULTERRORBOX;
struct QaErrorMode{old:u32,restored:bool}
impl QaErrorMode{
    fn enter()->Result<Self>{
        unsafe{
            let before=GetErrorMode();
            let old=SetErrorMode(before|QA_ERROR_FLAGS);
            let mode=Self{old,restored:false};
            ensure!(old==before,"QA error mode changed during setup");
            mode.verify()?;
            Ok(mode)
        }
    }
    fn verify(&self)->Result<()>{
        ensure!(!self.restored&&unsafe{GetErrorMode()}==self.old|QA_ERROR_FLAGS,"QA error mode not exact");
        Ok(())
    }
    fn previously_set(&self)->bool{self.old&QA_ERROR_FLAGS==QA_ERROR_FLAGS}
    fn restore(&mut self)->Result<()>{
        unsafe{SetErrorMode(self.old);}
        self.restored=unsafe{GetErrorMode()}==self.old;
        ensure!(self.restored,"QA error mode restoration failed");
        Ok(())
    }
}
impl Drop for QaErrorMode{
    fn drop(&mut self){if !self.restored{unsafe{SetErrorMode(self.old);}}}
}
fn stage_gate(
    profile: &Profile,
    app: &Path,
    sha: &str,
    role: &str,
    requests: &Path,
    grants: &Path,
    user:&StandardUserPaths,
    sentinel:&Path,
    error_mode:&QaErrorMode,
) -> Result<()> {
    error_mode.verify()?;
    let name = String::from_utf16(&profile.name[..profile.name.len() - 1])?;
    let request = json!({"format":1,"fixture_only":true,"role":role,"profile_name":name,"profile_sid":profile.sid_text,"profile_root":profile.root,"profile_data":profile.data,"staged_owner_verified":true,"staged_path":app,"staged_sha256":sha,"token_user_sid":user.sid,"token_profile_path":user.profile,"token_local_appdata":user.local_appdata,"inherited_local_appdata_matches":user.inherited_local_appdata_matches,"sentinel_path":sentinel,"sentinel_owner_verified":true,"qa_error_mode_exact":true,"qa_error_mode_preexisting":error_mode.previously_set()});
    let temp = requests.join(format!("{role}.tmp"));
    let dest = requests.join(format!("{role}.json"));
    ensure!(!dest.try_exists().context("prestage request path check")?, "request collision");
    let mut file = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&temp).context("prestage request temporary create")?;
    file.write_all(&serde_json::to_vec(&request)?).context("prestage request temporary write")?;
    file.sync_all().context("prestage request temporary sync")?;
    drop(file);
    fs::rename(&temp, &dest).context("prestage request publish")?;
    let grant = grants.join(format!("{role}.json"));
    let until = std::time::Instant::now() + Duration::from_secs(30);
    while !grant.try_exists()? {
        ensure!(std::time::Instant::now() < until, "firewall gate timeout");
        thread::sleep(Duration::from_millis(100));
    }
    let mut bytes = vec![];
    File::open(grant)?.take(4097).read_to_end(&mut bytes)?;
    ensure!(bytes.len() <= 4096, "firewall grant oversized");
    let result: serde_json::Value = serde_json::from_slice(&bytes)?;
    ensure!(
        result["request"] == request
            && result["rule"]
                .as_str()
                .is_some_and(|x| x.starts_with("TsugiAidokuQA-") && x.len() <= 128),
        "firewall grant mismatch"
    );
    profile.verify_layout()?;
    check_file(app,sha,user)?;
    Ok(())
}
// Windows AppContainer process creation requires LOCALAPPDATA in an
// explicit minimal environment, to derive the container's own redirected
// LocalAppData. Supply only the independently verified standard-token path;
// never inherit the controller's environment value. No filesystem grant.
fn minimal_child_environment(system_root:&str,local:&Path,temp:&Path)->Result<Vec<u16>>{
    let mut env=Vec::new();
    for (name,value) in [
        ("LOCALAPPDATA",local.as_os_str()),
        ("SystemRoot",OsStr::new(system_root)),
        ("TEMP",temp.as_os_str()),
        ("TMP",temp.as_os_str()),
    ] {
        ensure!(Path::new(value).is_absolute() && !value.encode_wide().any(|c|c==0),"invalid exact child environment");
        let mut item=OsString::from(name);item.push("=");item.push(value);
        env.extend(wide(item));
    }
    env.push(0);
    Ok(env)
}
const PROBE_MARKERS:[&[u8];5]=[
    b"QA-PROBE enter\n",b"QA-PROBE args\n",b"QA-PROBE env\n",
    b"QA-PROBE file\n",b"QA-PROBE net\n",
];
fn probe_phase(n:u8)->&'static str{
    match n{0=>"before-entry",1=>"entry",2=>"arguments",3=>"environment",4=>"protected-file",5=>"loopback",_=>"invalid"}
}
// The trusted, separately pinned probe only. No Wasm/guest output is used
// as diagnostic text. Parse the exact ordered prefix after Job reap, require
// every marker for success, then retain the original strict final JSON check.
fn probe_payload<'a>(mut bytes:&'a [u8],progress:&AtomicU8)->Result<&'a [u8]>{
    ensure!(bytes.len()<=1024,"probe output bound");
    for (i,marker) in PROBE_MARKERS.iter().enumerate(){
        bytes=bytes.strip_prefix(*marker).context("probe milestone sequence")?;
        progress.fetch_max((i+1) as u8,Ordering::Release);
    }
    Ok(bytes)
}
// Only the exact pinned QA probe uses this trace. The worker's original
// binary pipe protocol is untouched. No raw child bytes leave this process.
#[derive(Default)]
struct ProbeTrace {
    phase:AtomicU8,
    pipe:AtomicU8,
    bytes:AtomicUsize,
}
impl ProbeTrace{
    fn pipe_state(&self)->&'static str{
        match self.pipe.load(Ordering::Acquire){
            0=>"not-started",1=>"reading",2=>"eof",3=>"io-error",4=>"oversize",_=>"unknown"
        }
    }
    fn byte_state(&self)->&'static str{
        match self.bytes.load(Ordering::Acquire){0=>"empty",1..=14=>"partial",15..=1024=>"received",_=>"oversize"}
    }
}
const LOADER_CONTROL_MARKER:&[u8]=b"QA-LOADER-CONTROL entry\n";
fn loader_control_payload(bytes:&[u8])->Result<&[u8]>{
    ensure!(bytes==LOADER_CONTROL_MARKER,"loader control marker mismatch");
    Ok(bytes)
}
fn read_probe_output(mut reader:File,trace:&ProbeTrace,loader_control:bool)->Result<Vec<u8>>{
    trace.pipe.store(1,Ordering::Release);
    let mut bytes=Vec::new();let mut buf=[0u8;128];
    loop{
        match reader.read(&mut buf){
            Ok(0)=>{trace.pipe.store(2,Ordering::Release);break;}
            Ok(n)=>{
                if bytes.len()+n>1024{
                    trace.bytes.store(1025,Ordering::Release);
                    trace.pipe.store(4,Ordering::Release);
                    bail!("probe output bound");
                }
                bytes.extend_from_slice(&buf[..n]);trace.bytes.store(bytes.len(),Ordering::Release);
                if loader_control {
                    if bytes.starts_with(LOADER_CONTROL_MARKER){trace.phase.store(1,Ordering::Release);}
                } else {
                    let _=probe_payload(&bytes,&trace.phase); // partial prefix is not success
                }
            }
            Err(e)=>{trace.pipe.store(3,Ordering::Release);return Err(e.into());}
        }
    }
    if loader_control{
        Ok(loader_control_payload(&bytes)?.to_vec())
    }else{
        Ok(probe_payload(&bytes,&trace.phase)?.to_vec())
    }
}
fn cpu_bucket(kernel:FILETIME,user:FILETIME)->&'static str{
    fn ticks(t:FILETIME)->u64{(u64::from(t.dwHighDateTime)<<32)|u64::from(t.dwLowDateTime)}
    match ticks(kernel).saturating_add(ticks(user)){
        0=>"zero",1..=99_999=>"lt10ms",100_000..=999_999=>"lt100ms",
        1_000_000..=9_999_999=>"lt1s",_=>"ge1s"
    }
}
unsafe fn cpu_sample(handle:HANDLE,primary_thread:bool)->&'static str{
    unsafe{
        let(mut created,mut exited,mut kernel,mut user)=(zeroed(),zeroed(),zeroed(),zeroed());
        let ok=if primary_thread{GetThreadTimes(handle,&mut created,&mut exited,&mut kernel,&mut user)}
            else{GetProcessTimes(handle,&mut created,&mut exited,&mut kernel,&mut user)};
        if ok==0{"unavailable"}else{cpu_bucket(kernel,user)}
    }
}
unsafe fn handle_state(handle:HANDLE,primary_thread:bool)->&'static str{
    unsafe{
        let mut code=0;
        let ok=if primary_thread{GetExitCodeThread(handle,&mut code)}else{GetExitCodeProcess(handle,&mut code)};
        if ok==0{"unknown"}else if code==259{"active"}else{"exited"}
    }
}
unsafe fn checkpoint_job(job:HANDLE)->&'static str{
    unsafe{
        let mut info:JOBOBJECT_BASIC_ACCOUNTING_INFORMATION=zeroed();
        let ok=QueryInformationJobObject(job,JobObjectBasicAccountingInformation,
            (&mut info as *mut JOBOBJECT_BASIC_ACCOUNTING_INFORMATION).cast(),
            size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32,null_mut());
        if ok==0{"unknown"}else if info.ActiveProcesses==1&&info.TotalProcesses==1{"one-active"}
        else if info.ActiveProcesses==0&&info.TotalProcesses==1{"one-exited"}else{"other"}
    }
}
fn launch<T: Send + 'static>(
    exe: &Path,
    expected_sha: &str,
    args: &[OsString],
    exchange: impl FnOnce(File, File) -> Result<T> + Send + 'static,
    expected_cancel: bool,
    decoy: HANDLE,
    role: &str,
    requests: &Path,
    grants: &Path,
    user:&StandardUserPaths,
    sentinel:&Path,
    probe_progress:Option<&ProbeTrace>,
    error_mode:&QaErrorMode,
) -> Result<Option<T>> {
    ensure!(
        expected_sha.len() == 64
            && expected_sha.bytes().all(|c| c.is_ascii_hexdigit())
            && sha(exe)? == expected_sha,
        "worker identity mismatch"
    );
    let mut profile = Profile::create(user)?;
    let app=profile.data.join("fixture-worker.exe");
    ensure!(!app.try_exists().context("prestage worker path check")?, "fresh owned scratch executable exists");
    let mut out = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&app).context("prestage worker stage create")?;
    std::io::copy(&mut File::open(exe).context("prestage worker input open")?, &mut out).context("prestage worker stage copy")?;
    out.sync_all().context("prestage worker stage sync")?;
    drop(out);
    let staged_pin=check_file(&app,expected_sha,user)?;
    stage_gate(&profile, &app, expected_sha, role, requests, grants,user,sentinel,error_mode)?;
    let (stdin, write) = pipe(true)?;
    let (stdout, read) = pipe(false)?;
    let (stderr, errors) = pipe(false)?;
    let handles = [stdin.0, stdout.0, stderr.0];
    ensure!(!handles.contains(&decoy), "decoy on allowlist");
    let capability = SECURITY_CAPABILITIES {
        AppContainerSid: profile.sid,
        Capabilities: null_mut(),
        CapabilityCount: 0,
        Reserved: 0,
    };
    let attrs = Attr::new()?;
    attrs.set(PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES, &capability)?;
    attrs.set(PROC_THREAD_ATTRIBUTE_HANDLE_LIST, &handles)?;
    let restrict = 1u32;
    attrs.set(PROC_THREAD_ATTRIBUTE_CHILD_PROCESS_POLICY, &restrict)?;
    let mut cmd = quote(app.as_os_str())?;
    for a in args {
        cmd.push(' ');
        cmd.push_str(&quote(a)?);
    }
    let mut command = wide(cmd);
    let cwd=wide(&profile.data);
    let application = wide(&app);
    // The verified standard-token LocalAppData is the input to Windows'
    // AppContainer redirection; TEMP/TMP remain our owned profile scratch.
    let system_root = std::env::var("SystemRoot").context("SystemRoot")?;
    let temp=profile.data.join("Temp");
    fs::create_dir_all(&temp).context("owned child temp create")?;
    plain_profile_dir(&temp)?;
    let env=minimal_child_environment(&system_root,&user.local_appdata,&temp)?;
    let j = job()?;
    error_mode.verify()?;
    unsafe {
        let mut si: STARTUPINFOEXW = zeroed();
        si.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
        si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
        si.StartupInfo.hStdInput = stdin.0;
        si.StartupInfo.hStdOutput = stdout.0;
        si.StartupInfo.hStdError = stderr.0;
        si.lpAttributeList = attrs.ptr;
        let mut pi: PROCESS_INFORMATION = zeroed();
        check(
            CreateProcessW(
                application.as_ptr(),
                command.as_mut_ptr(),
                null(),
                null(),
                1,
                CREATE_SUSPENDED
                    | EXTENDED_STARTUPINFO_PRESENT
                    | DETACHED_PROCESS
                    | CREATE_UNICODE_ENVIRONMENT,
                env.as_ptr().cast(),
                cwd.as_ptr(),
                &si.StartupInfo,
                &mut pi,
            ),
            "create suspended zero-cap AppContainer",
        )?;
        profile.safe = false;
        let proc = Handle::new(pi.hProcess, "worker process")?;
        let th = Handle::new(pi.hThread, "worker thread")?;
        // Assign before any worker instruction can execute. A failed gate kills the suspended process directly.
        let gate = (|| -> Result<()> {
            check(AssignProcessToJobObject(j.0, proc.0), "assign exact job")?;
            validate_child(proc.0, profile.sid, j.0)?;
            // Inspect the suspended child's handle slot before startup can reuse it.
            let mut copy = null_mut();
            if DuplicateHandle(proc.0, decoy, GetCurrentProcess(), &mut copy, 0, 0, DUPLICATE_SAME_ACCESS) != 0 {
                drop(Handle(copy));
                bail!("decoy handle slot occupied");
            }
            ensure!(GetLastError() == ERROR_INVALID_HANDLE, "decoy exclusion unverified");
            Ok(())
        })();
        if let Err(e) = gate {
            TerminateProcess(proc.0, 1);
            let _ = WaitForSingleObject(proc.0, 5000);
            return Err(e);
        }
        drop(stdin);
        drop(stdout);
        drop(stderr);
        let write_file = write.into_file();
        let read_file = read.into_file();
        let errors_file = errors.into_file();
        let exchange_thread = thread::spawn(move || exchange(write_file, read_file));
        let error_reader = thread::spawn(move || bounded_read(errors_file));
        let previous_suspend=ResumeThread(th.0);
        let resumed=previous_suspend==1;
        let wait=if resumed{WaitForSingleObject(proc.0,5000)}else{WAIT_FAILED};
        let completed=resumed&&wait==WAIT_OBJECT_0;
        // A timeout is irrevocably a failure. Only the exact trusted probe,
        // not a source worker, can be observed for another bounded 8 seconds
        // when there was no first marker and the exact Job is still owned.
        // Never retry, start another process, extend operation acceptance, or
        // alter the original Job, network, CPU, handle, or cleanup gates.
        let mut checkpoint=None;
        if resumed&&wait==WAIT_TIMEOUT&&role=="probe" {
            if let Some(trace)=probe_progress{
                let phase=probe_phase(trace.phase.load(Ordering::Acquire));
                let pipe=trace.pipe_state();let bytes=trace.byte_state();
                let proc_cpu=cpu_sample(proc.0,false);let thread_cpu=cpu_sample(th.0,true);
                let proc_state=handle_state(proc.0,false);let thread_state=handle_state(th.0,true);
                let job_state=checkpoint_job(j.0);
                let late=if phase=="before-entry"&&proc_state=="active"&&thread_state=="active"&&job_state=="one-active"{
                    match WaitForSingleObject(proc.0,8000){
                        WAIT_OBJECT_0=>"exited",WAIT_TIMEOUT=>"still-running",WAIT_FAILED=>"wait-failed",_=>"unexpected"
                    }
                }else{"not-observed"};
                checkpoint=Some((phase,pipe,bytes,proc_cpu,thread_cpu,proc_state,thread_state,job_state,late));
            }
        }
        if !completed {
            TerminateJobObject(j.0, 1);
            ensure!(
                WaitForSingleObject(proc.0, 5000) == WAIT_OBJECT_0,
                "cannot verify worker exit"
            );
        }
        let mut exit = 0;
        check(GetExitCodeProcess(proc.0, &mut exit), "worker exit")?;
        let mut info: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = zeroed();
        check(
            QueryInformationJobObject(
                j.0,
                JobObjectBasicAccountingInformation,
                (&mut info as *mut JOBOBJECT_BASIC_ACCOUNTING_INFORMATION).cast(),
                size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32,
                null_mut(),
            ),
            "job accounting",
        )?;
        ensure!(
            info.ActiveProcesses == 0 && info.TotalProcesses == 1,
            "unexpected process lifetime"
        );
        profile.safe = true;
        let reply = exchange_thread
            .join()
            .map_err(|_| anyhow::anyhow!("exchange panic"))?;
        let err = error_reader
            .join()
            .map_err(|_| anyhow::anyhow!("stderr reader panic"))??;
        drop(staged_pin);
        profile.cleanup()?;
        // A nonzero wait result is never success. Only emit fixed labels after
        // exact process/Job accounting and profile cleanup. The probe milestone
        // means last completed operation, not a passed containment receipt.
        if !completed {
            let reason=if previous_suspend==u32::MAX{"resume-failed"}
                else if !resumed{"unexpected-suspend-count"}
                else if wait==WAIT_TIMEOUT{"wait-timeout"}
                else if wait==WAIT_FAILED{"wait-failed"}
                else{"unexpected-wait-result"};
            if let Some(progress)=probe_progress{
                let final_phase=probe_phase(progress.phase.load(Ordering::Acquire));
                if let Some((phase,pipe,bytes,proc_cpu,thread_cpu,proc_state,thread_state,job_state,late))=checkpoint{
                    bail!("probe contained deadline: {reason}: {final_phase}: checkpoint={phase},{pipe},{bytes},{proc_cpu},{thread_cpu},{proc_state},{thread_state},{job_state},{late}");
                }
                let kind=if role=="loader-control"{"loader control"}else{"probe"};
                bail!("{kind} contained deadline: {reason}: {final_phase}");
            }
            bail!("worker did not exit within contained deadline: {reason}");
        }
        if expected_cancel {
            ensure!(exit != 0 && reply.is_err(), "expected cancellation/refusal");
        } else {
            if exit!=0 || !err.is_empty() || reply.is_err(){
                if let Some(progress)=probe_progress{
                    // Exact trusted probe only, after verified process exit,
                    // sole Job accounting and profile cleanup. The DWORD is
                    // from GetExitCodeProcess on our own process handle, not
                    // guest text or a reconstruction of stderr. No paths or
                    // raw pipe bytes. Preserve the existing failure decision.
                    let phase=probe_phase(progress.phase.load(Ordering::Acquire));
                    let pipe=progress.pipe_state();let bytes=progress.byte_state();
                    let proc_cpu=cpu_sample(proc.0,false);let thread_cpu=cpu_sample(th.0,true);
                    let stderr=match err.len(){0=>"empty",1..=1024=>"small",_=>"large"};
                    let response=if reply.is_ok(){"parsed"}else{"invalid"};
                    let kind=if role=="loader-control"{"loader control"}else{"probe"};
                    bail!("{kind} did not complete successfully: {phase}: child=0x{exit:08x},{pipe},{bytes},{proc_cpu},{thread_cpu},{stderr},{response},job-reaped-0-of-1");
                }
                bail!("worker did not complete successfully");
            }
        }
        ensure!(
            WaitForSingleObject(decoy, 0) == WAIT_TIMEOUT,
            "decoy handle inherited"
        );
        if expected_cancel {
            Ok(None)
        } else {
            Ok(Some(reply?))
        }
    }
}
struct OwnedSentinel(PathBuf);
pub fn main() -> Result<()> {
    parent_unprivileged()?;
    let mut error_mode=QaErrorMode::enter()?;
    let result=run(&error_mode);
    // Always check restoration, including failed probe/worker/cleanup paths.
    // The final success receipt cannot be printed before exact restoration.
    error_mode.restore()?;
    let mut receipt=result?;
    receipt["qa_error_mode_restored"]=json!(true);
    println!("{}",receipt);
    Ok(())
}
fn run(error_mode:&QaErrorMode) -> Result<serde_json::Value> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    ensure!(
        args.len() == 11,
        "usage: controller worker worker_sha probe probe_sha atsumaru.aix baetoon.aix mangak.aix requests grants loader_control loader_control_sha"
    );
    let worker = PathBuf::from(&args[0]).canonicalize().context("prestage worker path canonicalize")?;
    let worker_sha = args[1].to_str().context("worker SHA")?;
    let probe = PathBuf::from(&args[2]).canonicalize().context("prestage probe path canonicalize")?;
    let probe_sha = args[3].to_str().context("probe SHA")?;
    let loader_control=PathBuf::from(&args[9]).canonicalize().context("loader control path")?;
    let loader_control_sha=args[10].to_str().context("loader control SHA")?;
    // The decoy is deliberately inheritable but excluded from HANDLE_LIST.
    let a = SECURITY_ATTRIBUTES {
        nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
        lpSecurityDescriptor: null_mut(),
        bInheritHandle: 1,
    };
    let decoy = Handle::new(unsafe { CreateEventW(&a, 1, 0, null()) }, "decoy event")?;
    let user=StandardUserPaths::current()?;
    let sentinel_path = user.local_appdata.join(format!(
            "TsugiAidokuQA-{}-{}.txt",
            std::process::id(),
            SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos()
        ));
    let mut f = fs::OpenOptions::new()
        .create_new(true)
        .read(true)
        .write(true)
        .open(&sentinel_path).context("prestage sentinel create")?;
    user.verify_file_owner(&f,false)?;
    let sentinel = OwnedSentinel(sentinel_path);
    let requests = PathBuf::from(&args[7]).canonicalize().context("prestage requests path canonicalize")?;
    let grants = PathBuf::from(&args[8]).canonicalize().context("prestage grants path canonicalize")?;
    f.write_all(b"original isolated QA sentinel").context("prestage sentinel write")?;
    drop(f);
    ensure!(
        fs::read(&sentinel.0).context("prestage sentinel read")? == b"original isolated QA sentinel",
        "parent sentinel preflight"
    );
    let listener = TcpListener::bind("127.0.0.1:0").context("prestage loopback bind")?;
    let addr = listener.local_addr().context("prestage loopback address")?;
    let ordinary = TcpStream::connect_timeout(&addr, Duration::from_secs(1)).context("prestage loopback connect")?;
    let (ordinary_accept, _) = listener.accept().context("prestage loopback accept")?;
    drop(ordinary);
    drop(ordinary_accept);
    listener.set_nonblocking(true).context("prestage loopback nonblocking")?;
    // Differential startup-only canary: no CRT, no guest, no network,
    // no filesystem or permission requests. Exactly the same launch path
    // and gates as the real probe. Its success cannot substitute for any
    // original protected-file/loopback/handle/source acceptance assertion.
    let control_progress=std::sync::Arc::new(ProbeTrace::default());
    let control_reader=control_progress.clone();
    let control=launch(
        &loader_control,loader_control_sha,&[],move |write,read|{
            drop(write);read_probe_output(read,&control_reader,true)
        },false,decoy.0,"loader-control",&requests,&grants,&user,&sentinel.0,
        Some(&control_progress),error_mode
    )?.context("loader control result missing")?;
    ensure!(control==LOADER_CONTROL_MARKER,"loader control marker mismatch");
    let probe_args = [
        sentinel.0.as_os_str().to_os_string(),
        OsString::from(addr.port().to_string()),
    ];
    let progress=std::sync::Arc::new(ProbeTrace::default());
    let reader_progress=progress.clone();
    let result = launch(
        &probe,
        probe_sha,
        &probe_args,
        move |write, read| {
            drop(write);
            read_probe_output(read,&reader_progress,false)
        },
        false,
        decoy.0,
        "probe",
        &requests,
        &grants,
        &user,
        &sentinel.0,
        Some(&progress),
        error_mode,
    )?;
    let probe_json: serde_json::Value = serde_json::from_slice(&result.context("probe reply")?)?;
    let timed_out = probe_json["connect_timeout"] == true;
    let child_id = probe_json["pid"].as_u64().context("missing probe pid")?;
    ensure!(
        probe_json == json!({"protected_file_denied":true,"connect_timeout":timed_out,"pid":child_id,"redirected_local_appdata":true,"qa_error_mode_inherited":true}),
        "sandbox proof failed"
    );
    // A silent drop requires independent Windows filtering evidence from the admin-only grant directory.
    if timed_out {
        let proof = grants.join("probe-wfp");
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        while !proof.try_exists()? {
            ensure!(std::time::Instant::now() < deadline, "missing WFP denial");
            thread::sleep(Duration::from_millis(100));
        }
        ensure!(fs::read_to_string(proof)? == format!("{child_id} {}", addr.port()), "wrong WFP denial");
    }
    let probe_json = json!({"protected_file_denied":true,"loopback_denied":true,"wfp_denial_verified":timed_out,"redirected_local_appdata":true,"qa_error_mode_inherited":true});
    ensure!(
        listener
            .accept()
            .is_err_and(|e| e.kind() == std::io::ErrorKind::WouldBlock),
        "unexpected loopback callback"
    );
    let mut real_receipts = Vec::new();
    for (index, source, version, role) in [
        (4, "en.atsumaru", 5, "atsumaru"),
        (5, "en.baetoon", 1, "baetoon"),
        (6, "en.mangak", 2, "mangak"),
    ] {
        let package = PathBuf::from(&args[index]).canonicalize()?;
        let result = crate::fixture::run_case(
            source,
            version,
            &package,
            |wasm, plan, addr, scope, expected| {
                let reached = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
                launch(
                    &worker,
                    worker_sha,
                    &[],
                    move |input, output| {
                        crate::fixture::exchange(
                            input, output, wasm, plan, addr, scope, expected, false, reached,
                        )
                    },
                    false,
                    decoy.0,
                    role,
                    &requests,
                    &grants,
        &user,
        &sentinel.0,
                    None,
                    error_mode,
                )?
                .context("missing contained result")
            },
        )?;
        real_receipts.push(result);
    }
    let package = PathBuf::from(&args[5]).canonicalize()?;
    let reached = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let before = reached.clone();
    crate::fixture::cancel_case(
        "en.baetoon",
        1,
        &package,
        |wasm, plan, addr, scope, expected| {
            let result = launch(
                &worker,
                worker_sha,
                &[],
                move |input, output| {
                    crate::fixture::exchange(
                        input, output, wasm, plan, addr, scope, expected, true, before,
                    )
                },
                true,
                decoy.0,
                "cancel-baetoon",
                &requests,
                &grants,
        &user,
        &sentinel.0,
                None,
                error_mode,
            )?;
            ensure!(result.is_none(), "unexpected cancellation success");
            Ok(())
        },
    )?;
    ensure!(
        reached.load(std::sync::atomic::Ordering::Acquire),
        "cancellation before actual callback"
    );
    ensure!(
        fs::read(&sentinel.0)? == b"original isolated QA sentinel",
        "sentinel modified"
    );
    fs::remove_file(&sentinel.0)?;
    ensure!(!sentinel.0.try_exists()?, "original sentinel cleanup");
    Ok(json!({"probe":probe_json,"real_sources":real_receipts,"cancelled_after_actual_callback":true,"exact_3_handles":true,"zero_capability_token":true,"job_single_process_reaped":true,"profile_deleted":true,"exact_profile_layout":true,"staged_owner_verified":true,"exact_token_profile":true,"sentinel_owner_verified":true,"inherited_local_appdata_matches":user.inherited_local_appdata_matches,"provider_requests":0,"qa_error_mode_preexisting":error_mode.previously_set(),"loader_control_passed":true}))
}

#[cfg(test)]
mod profile_layout_tests{
 use super::*;
 #[test]
 fn exact_generated_profile_root_or_ac_only(){
   // Exact one-test hosted job: no other test changes this process mode.
   let original=unsafe{GetErrorMode()};
   let mut mode=QaErrorMode::enter().unwrap();
   assert_eq!(mode.old,original);
   assert_eq!(unsafe{GetErrorMode()},original|QA_ERROR_FLAGS);
   assert_eq!(mode.previously_set(),original&QA_ERROR_FLAGS==QA_ERROR_FLAGS);
   mode.restore().unwrap();
   assert_eq!(unsafe{GetErrorMode()},original);
   assert!(mode.verify().is_err());
   let local=Path::new(r"C:\Users\fixture\AppData\Local");
   let moniker="Tsugi.AidokuQA.42.123456";
   let root=local.join("Packages").join(moniker);
   let ac=root.join("AC");
   assert_eq!(exact_profile_layout(local,moniker,42,&root).unwrap(),(root.clone(),root.clone()));
   assert_eq!(exact_profile_layout(local,moniker,42,&ac).unwrap(),(root.clone(),ac.clone()));
   for invalid in [root.join("AC").join("Temp"),root.join("Other"),root.join("..").join(moniker).join("AC"),local.join("Packages").join("Tsugi.AidokuQA.43.123456").join("AC"),PathBuf::from(r"C:\Users\runneradmin\AppData\Local\Packages\Tsugi.AidokuQA.42.123456\AC")]{assert!(exact_profile_layout(local,moniker,42,&invalid).is_err());}
   assert!(exact_profile_layout(local,moniker,43,&ac).is_err());
   assert!(exact_profile_layout(local,"Tsugi.AidokuQA.42..",42,&ac).is_err());
   let block=minimal_child_environment(r"C:\Windows",local,&ac.join("Temp")).unwrap();
   let expected=[
       format!("LOCALAPPDATA={}",local.display()),
       r"SystemRoot=C:\Windows".to_owned(),
       format!("TEMP={}",ac.join("Temp").display()),
       format!("TMP={}",ac.join("Temp").display()),
   ].iter().flat_map(|x|wide(x)).chain([0]).collect::<Vec<_>>();
   assert_eq!(block,expected);
   assert!(minimal_child_environment("relative",local,&ac.join("Temp")).is_err());
   assert!(minimal_child_environment(r"C:\Windows",Path::new("relative"),&ac.join("Temp")).is_err());
   assert!(minimal_child_environment(r"C:\Windows",local,Path::new("relative")).is_err());
   assert!(minimal_child_environment("C:\\Windows\0extra",local,&ac.join("Temp")).is_err());
   let mut output=PROBE_MARKERS.concat();output.extend_from_slice(b"{}");
   let progress=AtomicU8::new(0);
   assert_eq!(probe_payload(&output,&progress).unwrap(),b"{}");
   assert_eq!(progress.load(Ordering::Acquire),PROBE_MARKERS.len() as u8);
   for n in 0..PROBE_MARKERS.len(){
       progress.store(0,Ordering::Release);
       let truncated=PROBE_MARKERS[..n].concat();
       assert!(probe_payload(&truncated,&progress).is_err());
       assert_eq!(progress.load(Ordering::Acquire),n as u8);
   }
   progress.store(0,Ordering::Release);
   let wrong=[PROBE_MARKERS[0],PROBE_MARKERS[2],PROBE_MARKERS[1]].concat();
   assert!(probe_payload(&wrong,&progress).is_err());
   assert_eq!(progress.load(Ordering::Acquire),1);
   progress.store(0,Ordering::Release);
   assert!(probe_payload(&vec![b'x';1025],&progress).is_err());
   assert_eq!(probe_phase(progress.load(Ordering::Acquire)),"before-entry");
   assert_eq!(loader_control_payload(LOADER_CONTROL_MARKER).unwrap(),LOADER_CONTROL_MARKER);
   for invalid in [b"".as_slice(),b"QA-LOADER-CONTROL entry".as_slice(),b"QA-LOADER-CONTROL entry\nextra".as_slice(),PROBE_MARKERS[0]]{
       assert!(loader_control_payload(invalid).is_err());
   }
   let trace=ProbeTrace::default();
   assert_eq!(trace.pipe_state(),"not-started");assert_eq!(trace.byte_state(),"empty");
   trace.pipe.store(1,Ordering::Release);trace.bytes.store(14,Ordering::Release);
   assert_eq!(trace.pipe_state(),"reading");assert_eq!(trace.byte_state(),"partial");
   trace.bytes.store(15,Ordering::Release);assert_eq!(trace.byte_state(),"received");
   trace.bytes.store(1025,Ordering::Release);assert_eq!(trace.byte_state(),"oversize");
   let zero=FILETIME{dwLowDateTime:0,dwHighDateTime:0};
   assert_eq!(cpu_bucket(zero,zero),"zero");
   for (ticks,want) in [(1,"lt10ms"),(99_999,"lt10ms"),(100_000,"lt100ms"),(1_000_000,"lt1s"),(10_000_000,"ge1s")]{
       assert_eq!(cpu_bucket(FILETIME{dwLowDateTime:ticks,dwHighDateTime:0},zero),want);
   }
 }
}
