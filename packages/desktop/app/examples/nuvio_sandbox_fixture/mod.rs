//! Original disposable AppContainer boundary fixture. Never launches a
//! downloaded script, accesses application data, or inherits ambient caller handles.
//! Validates a native OS token and synthetic filesystem/loopback boundaries
//! and a separate fixed Deno startup/permission probe. Not a production launcher.
use std::{
    env,fs,io,
    mem::{size_of,zeroed},
    net::{Ipv4Addr,SocketAddrV4,TcpListener,TcpStream},
    os::windows::{ffi::OsStrExt,io::{AsRawHandle,FromRawHandle,OwnedHandle}},
    path::{Path,PathBuf},
    ptr::{null,null_mut},
    time::{Duration,SystemTime,UNIX_EPOCH},
};
use windows_sys::Win32::{
    Foundation::{GetLastError,LocalFree,ERROR_INSUFFICIENT_BUFFER,HANDLE,WAIT_OBJECT_0,WAIT_TIMEOUT},
    NetworkManagement::WindowsFirewall::NetworkIsolationGetAppContainerConfig,
    Security::{
        self,Authorization::{ConvertSidToStringSidW,ConvertStringSecurityDescriptorToSecurityDescriptorW},
        Isolation::{CreateAppContainerProfile,DeleteAppContainerProfile},
        SECURITY_ATTRIBUTES,SECURITY_CAPABILITIES,PSID,SID_AND_ATTRIBUTES,TOKEN_USER,TOKEN_APPCONTAINER_INFORMATION,
        TOKEN_QUERY,TokenUser,TokenIsAppContainer,TokenAppContainerSid,TokenCapabilities,
    },
    Storage::FileSystem::CreateDirectoryW,
    System::Memory::{GetProcessHeap,HeapFree},
    System::Threading::{
        self,CreateProcessW,GetCurrentProcess,OpenProcessToken,GetExitCodeProcess,ResumeThread,
        InitializeProcThreadAttributeList,UpdateProcThreadAttribute,DeleteProcThreadAttributeList,
        WaitForSingleObject,TerminateProcess,STARTUPINFOEXW,PROCESS_INFORMATION,
        CREATE_SUSPENDED,CREATE_NO_WINDOW,DETACHED_PROCESS,CREATE_UNICODE_ENVIRONMENT,EXTENDED_STARTUPINFO_PRESENT,
        PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,PROC_THREAD_ATTRIBUTE_CHILD_PROCESS_POLICY,
        PROC_THREAD_ATTRIBUTE_HANDLE_LIST,STARTF_USESTDHANDLES,
    },
};
mod pipe_fixture;

type Result<T>=std::result::Result<T,&'static str>;
const SENTINEL:&[u8]=b"original synthetic private sentinel";
fn wide(value:&std::ffi::OsStr)->Vec<u16>{value.encode_wide().chain(Some(0)).collect()}
fn wtext(value:&str)->Vec<u16>{wide(std::ffi::OsStr::new(value))}
fn winerr(label:&'static str)->&'static str{
    // Fixed stage label and numeric Win32 status only. No paths or account SID.
    eprintln!("AppContainer fixture {label}: Win32 {}",unsafe{GetLastError()});
    label
}
fn token(process:HANDLE)->Result<OwnedHandle>{
    let mut raw=null_mut();
    if unsafe{OpenProcessToken(process,TOKEN_QUERY,&mut raw)}==0||raw.is_null(){return Err(winerr("sandbox-token"));}
    Ok(unsafe{OwnedHandle::from_raw_handle(raw)})
}
/// Owned, pointer-aligned storage for the API's self-relative token results.
fn token_info(token:&OwnedHandle,class:Security::TOKEN_INFORMATION_CLASS)->Result<(Vec<usize>,usize)>{
    let mut needed=0;
    let first=unsafe{Security::GetTokenInformation(token.as_raw_handle(),class,null_mut(),0,&mut needed)};
    if first!=0||unsafe{GetLastError()}!=ERROR_INSUFFICIENT_BUFFER||needed==0||needed>65536{
        return Err(winerr("sandbox-token-size"));
    }
    let mut buffer=vec![0usize;(needed as usize).div_ceil(size_of::<usize>())];
    let mut actual=0;
    if unsafe{Security::GetTokenInformation(token.as_raw_handle(),class,buffer.as_mut_ptr().cast(),needed,&mut actual)}==0
        ||actual==0||actual>needed{return Err(winerr("sandbox-token-information"));}
    Ok((buffer,actual as usize))
}
fn sid_text(sid:PSID)->Result<String>{
    if sid.is_null(){return Err("sandbox-null-sid");}
    let mut raw=null_mut();
    if unsafe{ConvertSidToStringSidW(sid,&mut raw)}==0||raw.is_null(){return Err(winerr("sandbox-sid"));}
    let mut length=0usize;
    while length<256&&unsafe{*raw.add(length)}!=0{length+=1;}
    let result=if length==256{Err("sandbox-sid-length")}else{
        String::from_utf16(unsafe{std::slice::from_raw_parts(raw,length)}).map_err(|_|"sandbox-sid-text")
    };
    unsafe{LocalFree(raw.cast());}
    result.and_then(|sid|{
        if !sid.starts_with("S-1-")||!sid.bytes().all(|b|b.is_ascii_digit()||b==b'S'||b==b'-'){Err("sandbox-sid-text")}else{Ok(sid)}
    })
}
fn current_user()->Result<String>{
    let token=token(unsafe{GetCurrentProcess()})?;
    let (bytes,len)=token_info(&token,TokenUser)?;
    if len<size_of::<TOKEN_USER>(){return Err("sandbox-user");}
    sid_text(unsafe{(*bytes.as_ptr().cast::<TOKEN_USER>()).User.Sid})
}
fn verify_container(process:HANDLE,expected:&str)->Result<()>{
    let token=token(process)?;
    let (flag,len)=token_info(&token,TokenIsAppContainer)?;
    if len!=4||unsafe{*flag.as_ptr().cast::<u32>()}==0{return Err("sandbox-token-not-container");}
    let (caps,len)=token_info(&token,TokenCapabilities)?;
    if len<4||unsafe{*caps.as_ptr().cast::<u32>()}!=0{return Err("sandbox-token-capabilities");}
    let (sid,len)=token_info(&token,TokenAppContainerSid)?;
    if len<size_of::<TOKEN_APPCONTAINER_INFORMATION>()||
        sid_text(unsafe{(*sid.as_ptr().cast::<TOKEN_APPCONTAINER_INFORMATION>()).TokenAppContainer})?!=expected{
        return Err("sandbox-token-sid");
    }
    Ok(())
}

// Windows owns the returned array and each SID allocation. The documented
// API contract frees each SID and then the array with the process heap.
// This is read-only; never add an exemption or enumerate SIDs into logs.
struct LoopbackList { entries:*mut SID_AND_ATTRIBUTES,count:u32 }
impl Drop for LoopbackList {
    fn drop(&mut self){
        if self.entries.is_null(){return;}
        let heap=unsafe{GetProcessHeap()};
        if heap.is_null(){return;}
        for index in 0..self.count as usize{
            let sid=unsafe{(*self.entries.add(index)).Sid};
            if !sid.is_null(){unsafe{HeapFree(heap,0,sid.cast());}}
        }
        unsafe{HeapFree(heap,0,self.entries.cast());}
    }
}
fn verify_no_loopback_exemption(expected:PSID)->Result<()>{
    if expected.is_null()||unsafe{Security::IsValidSid(expected)}==0{return Err("sandbox-loopback-sid");}
    let mut list=LoopbackList{entries:null_mut(),count:0};
    let status=unsafe{NetworkIsolationGetAppContainerConfig(&mut list.count,&mut list.entries)};
    if status!=0{
        eprintln!("AppContainer read-only loopback policy status {status}");
        return Err("sandbox-loopback-policy");
    }
    if list.entries.is_null()&&list.count!=0{return Err("sandbox-loopback-policy-list");}
    for index in 0..list.count as usize{
        let sid=unsafe{(*list.entries.add(index)).Sid};
        if sid.is_null()||unsafe{Security::IsValidSid(sid)}==0{return Err("sandbox-loopback-policy-sid");}
        if unsafe{Security::EqualSid(expected,sid)}!=0{return Err("sandbox-loopback-exemption-present");}
    }
    println!("PASS exact AppContainer SID absent from Windows loopback exemption list");
    Ok(())
}

struct Profile { name:Vec<u16>,sid:PSID,created:bool }
impl Profile {
    fn new(name:&str)->Result<Self>{
        let name=wtext(name);
        let description=wtext("TSUGI original synthetic worker isolation probe");
        let mut sid=null_mut();
        let status=unsafe{CreateAppContainerProfile(name.as_ptr(),name.as_ptr(),description.as_ptr(),null(),0,&mut sid)};
        // Never adopt an existing profile, change a network exemption or
        // delete someone else's app-container state.
        if status!=0||sid.is_null(){
            if status==0{unsafe{DeleteAppContainerProfile(name.as_ptr());}}
            if !sid.is_null(){unsafe{Security::FreeSid(sid);}}
            eprintln!("AppContainer fixture profile HRESULT {status:#x}");
            return Err("sandbox-profile");
        }
        Ok(Self{name,sid,created:true})
    }
    fn cleanup(&mut self)->Result<()>{
        if self.created{
            if unsafe{DeleteAppContainerProfile(self.name.as_ptr())}!=0{return Err("sandbox-profile-cleanup");}
            self.created=false;
        }
        Ok(())
    }
}
impl Drop for Profile{
    fn drop(&mut self){
        let _=self.cleanup();
        unsafe{Security::FreeSid(self.sid);}
    }
}
struct Roots { accessible:PathBuf,private:PathBuf }
impl Drop for Roots{
    fn drop(&mut self){
        // Only original native fixed code is launched, with RX access to the
        // executable root. No untrusted files or directories are created.
        let _=fs::remove_dir_all(&self.accessible);
        let _=fs::remove_dir_all(&self.private);
    }
}
fn private_dir(path:&Path,user:&str,app:Option<&str>)->Result<()>{
    directory_with_access(path,user,app,false)
}
fn directory_with_access(path:&Path,user:&str,app:Option<&str>,cache:bool)->Result<()>{
    let mut descriptor=format!("O:{user}D:P(A;OICI;FA;;;{user})");
    if let Some(sid)=app{
        // Only the disposable Deno cache needs Modify. The executable and
        // original inputs retain RX; the private sentinel retains owner-only.
        let rights=if cache{"0x1301bf"}else{"GRGX"};
        descriptor.push_str(&format!("(A;OICI;{rights};;;{sid})"));
    }
    let mut sd=null_mut();
    if unsafe{ConvertStringSecurityDescriptorToSecurityDescriptorW(wtext(&descriptor).as_ptr(),1,&mut sd,null_mut())}==0||sd.is_null(){
        return Err(winerr("sandbox-descriptor"));
    }
    let attributes=SECURITY_ATTRIBUTES{nLength:size_of::<SECURITY_ATTRIBUTES>() as u32,lpSecurityDescriptor:sd,bInheritHandle:0};
    let ok=unsafe{CreateDirectoryW(wide(path.as_os_str()).as_ptr(),&attributes)};
    unsafe{LocalFree(sd.cast());}
    if ok==0{return Err(winerr("sandbox-directory"));}
    Ok(())
}

struct Attributes { storage:Vec<usize> }
impl Attributes {
    fn new(count:u32)->Result<Self>{
        let mut len=0usize;
        let first=unsafe{InitializeProcThreadAttributeList(null_mut(),count,0,&mut len)};
        if first!=0||unsafe{GetLastError()}!=ERROR_INSUFFICIENT_BUFFER||len==0||len>65536{return Err(winerr("sandbox-attribute-size"));}
        let mut storage=vec![0usize;len.div_ceil(size_of::<usize>())];
        if unsafe{InitializeProcThreadAttributeList(storage.as_mut_ptr().cast(),count,0,&mut len)}==0{return Err(winerr("sandbox-attribute-list"));}
        Ok(Self{storage})
    }
    fn raw(&mut self)->Threading::LPPROC_THREAD_ATTRIBUTE_LIST{self.storage.as_mut_ptr().cast()}
    fn set<T>(&mut self,attribute:u32,value:&T)->Result<()>{
        if unsafe{UpdateProcThreadAttribute(self.raw(),0,attribute as usize,(value as *const T).cast(),size_of::<T>(),null_mut(),null())}==0{
            return Err(winerr("sandbox-attribute-value"));
        }
        Ok(())
    }
}
impl Drop for Attributes{fn drop(&mut self){unsafe{DeleteProcThreadAttributeList(self.raw());}}}
pub(super) struct Process { process:OwnedHandle,thread:OwnedHandle,finished:bool }
impl Process{
    pub(super) fn try_success(&mut self)->Result<Option<bool>>{
        match unsafe{WaitForSingleObject(self.process.as_raw_handle(),0)}{
            WAIT_OBJECT_0=>{
                let mut code=0;
                if unsafe{GetExitCodeProcess(self.process.as_raw_handle(),&mut code)}==0{return Err(winerr("sandbox-ipc-exit"));}
                self.finished=true;
                Ok(Some(code==0))
            },
            WAIT_TIMEOUT=>Ok(None),
            _=>Err(winerr("sandbox-ipc-wait")),
        }
    }
    pub(super) fn terminate_reap(&mut self)->Result<()>{
        if !self.finished{
            // Job close normally terminates it; explicit termination also
            // handles an already signaled child without trusting its output.
            unsafe{TerminateProcess(self.process.as_raw_handle(),1);}
            if unsafe{WaitForSingleObject(self.process.as_raw_handle(),5000)}!=WAIT_OBJECT_0{
                return Err("sandbox-ipc-reap");
            }
            self.finished=true;
        }
        Ok(())
    }
}
impl Drop for Process{
    fn drop(&mut self){
        if !self.finished{
            unsafe{TerminateProcess(self.process.as_raw_handle(),1);WaitForSingleObject(self.process.as_raw_handle(),5000);}
        }
    }
}
fn quoted(args:&[&std::ffi::OsStr])->Result<Vec<u16>>{
    let mut command=Vec::new();
    for (i,arg) in args.iter().enumerate(){
        let chars:Vec<u16>=arg.encode_wide().collect();
        // Inputs are fixed filenames, SID, mode and port; no trailing slash,
        // quotes or embedded NUL. No shell is involved.
        if chars.is_empty()||chars.contains(&0)||chars.contains(&34)||chars.last()==Some(&92){return Err("sandbox-argument");}
        if i!=0{command.push(32);}
        command.push(34);command.extend(chars);command.push(34);
    }
    command.push(0);
    Ok(command)
}
#[derive(Clone,Copy)]
enum ConsoleMode { NoWindow, Detached }
impl ConsoleMode {
    fn flags(self)->u32 {
        match self { Self::NoWindow=>CREATE_NO_WINDOW, Self::Detached=>DETACHED_PROCESS }
    }
    fn label(self)->&'static str {
        match self { Self::NoWindow=>"no-window", Self::Detached=>"detached" }
    }
}

fn launch(exe:&Path,dir:&Path,private:&Path,allowed:&Path,port:u16,profile:&Profile,sid:&str,mode:ConsoleMode)->Result<Process>{
    let child_arg=std::ffi::OsStr::new("--sandbox-child");
    let port=port.to_string();
    launch_command(exe,dir,&[exe.as_os_str(),child_arg,std::ffi::OsStr::new(sid),allowed.as_os_str(),private.as_os_str(),std::ffi::OsStr::new(&port)],profile,mode,None,None)
}

fn launch_command(exe:&Path,dir:&Path,args:&[&std::ffi::OsStr],profile:&Profile,mode:ConsoleMode,cache:Option<&Path>,stdio:Option<&[HANDLE;3]>)->Result<Process>{
    let mut command=quoted(args)?;
    let caps=SECURITY_CAPABILITIES{AppContainerSid:profile.sid,Capabilities:null_mut(),CapabilityCount:0,Reserved:0};
    let child_policy=1u32; // PROCESS_CREATION_CHILD_PROCESS_RESTRICTED
    let mut attrs=Attributes::new(if stdio.is_some(){3}else{2})?;
    attrs.set(PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,&caps)?;
    attrs.set(PROC_THREAD_ATTRIBUTE_CHILD_PROCESS_POLICY,&child_policy)?;
    if let Some(handles)=stdio{
        pipe_fixture::verify_child_handles(handles)?;
        attrs.set(PROC_THREAD_ATTRIBUTE_HANDLE_LIST,handles)?;
    }
    let mut startup:STARTUPINFOEXW=unsafe{zeroed()};
    startup.StartupInfo.cb=size_of::<STARTUPINFOEXW>() as u32;
    if let Some(handles)=stdio{
        startup.StartupInfo.dwFlags|=STARTF_USESTDHANDLES;
        startup.StartupInfo.hStdInput=handles[0];
        startup.StartupInfo.hStdOutput=handles[1];
        startup.StartupInfo.hStdError=handles[2];
    }
    startup.lpAttributeList=attrs.raw();
    let mut info:PROCESS_INFORMATION=unsafe{zeroed()};
    // AppContainer setup resolves LOCALAPPDATA\\Packages during CreateProcessW.
    // Keep the block minimal: never inherit the caller's environment or secrets.
    // Windows reroutes LOCALAPPDATA/TEMP/TMP to the new container profile.
    let local=env::var_os("LOCALAPPDATA").filter(|v|!v.is_empty()).ok_or("sandbox-localappdata")?;
    let system=env::var_os("SystemRoot").filter(|v|!v.is_empty()).ok_or("sandbox-system-root")?;
    let mut environment=Vec::<u16>::new();
    let mut variables=Vec::new();
    if let Some(cache)=cache{
        variables.push(("DENO_DIR",cache.as_os_str().to_owned(),true));
        variables.push(("DENO_NO_UPDATE_CHECK",std::ffi::OsString::from("1"),false));
    }
    variables.push(("LOCALAPPDATA",local,true));
    variables.push(("SystemRoot",system,true));
    if let Some(cache)=cache{
        variables.push(("TEMP",cache.as_os_str().to_owned(),true));
        variables.push(("TMP",cache.as_os_str().to_owned(),true));
    }
    // Fixed names in case-insensitive ordinal order.
    for (name,value,is_path) in variables {
        if (is_path&&!Path::new(&value).is_absolute())||value.encode_wide().any(|c|c==0){return Err("sandbox-environment-path");}
        environment.extend(name.encode_utf16());
        environment.push(61);
        environment.extend(value.encode_wide());
        environment.push(0);
    }
    environment.push(0);
    // The original probe inherits nothing. The diagnostic path inherits
    // exactly the three explicit pipe handles, never ambient handles or env.
    // The child is suspended until its token and Job Object are checked.
    let inherit=if stdio.is_some(){1}else{0};
    let ok=unsafe{CreateProcessW(wide(exe.as_os_str()).as_ptr(),command.as_mut_ptr(),null(),null(),inherit,
        CREATE_SUSPENDED|mode.flags()|CREATE_UNICODE_ENVIRONMENT|EXTENDED_STARTUPINFO_PRESENT,
        environment.as_ptr().cast(),wide(dir.as_os_str()).as_ptr(),&startup.StartupInfo,&mut info)};
    if ok==0{return Err(winerr("sandbox-create-process"));}
    let process=unsafe{OwnedHandle::from_raw_handle(info.hProcess)};
    let thread=unsafe{OwnedHandle::from_raw_handle(info.hThread)};
    Ok(Process{process,thread,finished:false})
}
fn read_denied(path:&Path)->bool{
    matches!(fs::File::open(path),Err(e) if e.raw_os_error()==Some(5))
}
fn write_denied(path:&Path)->bool{
    // Open only; even an unexpected success never modifies the sentinel.
    matches!(fs::OpenOptions::new().write(true).open(path),Err(e) if e.raw_os_error()==Some(5))
}

/// This fixed native child is the only code run under the candidate token.
/// Return distinct exit stages without exposing the sandbox paths or SID.
pub fn child(args:&[std::ffi::OsString])->i32{
    if args.len()!=4{return 91;}
    let Some(sid)=args[0].to_str()else{return 92;};
    if verify_container(unsafe{GetCurrentProcess()},sid).is_err(){return 93;}
    let allowed=PathBuf::from(&args[1]);
    let private=PathBuf::from(&args[2]);
    if fs::read(&allowed).ok().as_deref()!=Some(&b"synthetic allowed input"[..]){return 94;}
    if !read_denied(&private)||!write_denied(&private)||!write_denied(&allowed){return 95;}
    let Some(port)=args[3].to_str().and_then(|p|p.parse::<u16>().ok()).filter(|p|*p!=0)else{return 96;};
    let target=std::net::SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::LOCALHOST,port));
    // Explicit access denial is required. A timeout, refusal or other I/O
    // failure is diagnostic evidence only; never silently count it as a pass.
    let network_failure=match TcpStream::connect_timeout(&target,Duration::from_secs(2)){
        Ok(_)=>97,
        Err(e) if e.raw_os_error()==Some(10013)||e.kind()==io::ErrorKind::PermissionDenied=>0,
        Err(e)=>match e.raw_os_error(){
            Some(code) if (1..=65535).contains(&code)=>100000+code,
            _ if e.kind()==io::ErrorKind::TimedOut=>101,
            _=>102,
        },
    };
    if network_failure==97{return 97;}
    // Independently establish child-process refusal even if the socket
    // reports a timeout. A timeout by itself still proves nothing.
    let Ok(exe)=env::current_exe()else{return 98;};
    match std::process::Command::new(exe).arg("--sandbox-unexpected-child").spawn(){
        Ok(mut process)=>{let _=process.kill();let _=process.wait();return 99;}
        Err(error) if matches!(error.raw_os_error(),Some(5|367))||error.kind()==io::ErrorKind::PermissionDenied=>{},
        Err(error)=>return match error.raw_os_error(){
            Some(code) if (1..=65535).contains(&code)=>200000+code,
            _=>103,
        },
    }
    // 0 means explicit socket/child refusal; a timeout code now also
    // establishes the earlier token/file checks and explicit child refusal.
    network_failure
}

pub fn run()->Result<()>{run_inner(None)}

pub fn pipe_child(args:&[std::ffi::OsString])->i32{pipe_fixture::child(args)}

// Launch diagnostics are only available in this development example. The
// control executable is built from the checked-in original C fixture by CI,
// placed beside this example, and never included in TSUGI packages.
pub fn launch_diagnostics()->Result<()>{
    use std::os::windows::fs::MetadataExt;
    let exe=env::current_exe().map_err(|_|"sandbox-self")?;
    let control=exe.with_file_name("nuvio_kernel_control.exe");
    let metadata=fs::symlink_metadata(&control).map_err(|_|"sandbox-control-missing")?;
    if !metadata.is_file()||metadata.file_attributes()&0x400!=0||metadata.len()==0||metadata.len()>65536{
        return Err("sandbox-control-file");
    }
    run_inner(Some(&control))
}

fn stage(source:&Path,destination:&Path)->Result<()>{
    let mut input=fs::File::open(source).map_err(|_|"sandbox-stage-source")?;
    let mut output=fs::OpenOptions::new().write(true).create_new(true).open(destination).map_err(|_|"sandbox-stage")?;
    io::copy(&mut input,&mut output).map_err(|_|"sandbox-stage")?;
    output.sync_all().map_err(|_|"sandbox-stage")?;
    Ok(())
}

fn run_contained(exe:&Path,dir:&Path,private:&Path,allowed:&Path,port:u16,profile:&Profile,sid:&str,mode:ConsoleMode)->Result<u32>{
    let job=super::probe::Job::new()?;
    let process=launch(exe,dir,private,allowed,port,profile,sid,mode)?;
    wait_contained(process,&job,sid)
}

fn resume_contained(process:&Process,job:&super::probe::Job,sid:&str)->Result<()>{
    verify_container(process.process.as_raw_handle(),sid)?;
    job.attach_handle(process.process.as_raw_handle())?;
    if unsafe{ResumeThread(process.thread.as_raw_handle())}!=1{return Err(winerr("sandbox-resume"));}
    Ok(())
}

fn wait_contained(mut process:Process,job:&super::probe::Job,sid:&str)->Result<u32>{
    resume_contained(&process,job,sid)?;
    if unsafe{WaitForSingleObject(process.process.as_raw_handle(),12000)}!=WAIT_OBJECT_0{return Err("sandbox-timeout");}
    process.finished=true;
    let mut code=0;
    if unsafe{GetExitCodeProcess(process.process.as_raw_handle(),&mut code)}==0{return Err(winerr("sandbox-exit"));}
    Ok(code)
}

// Check the exact same listener immediately before and after each attempt.
// A successful ordinary TCP handshake and accept are both required. No
// incoming connection from the confined probe may remain in the queue.
fn listener_empty(listener:&TcpListener)->Result<()>{
    listener.set_nonblocking(true).map_err(|_|"sandbox-listener-mode")?;
    match listener.accept(){
        Err(error) if error.kind()==io::ErrorKind::WouldBlock=>Ok(()),
        Ok(_)=>Err("sandbox-unexpected-loopback-connection"),
        Err(_)=>Err("sandbox-listener-observation"),
    }
}
fn listener_control(listener:&TcpListener,address:&std::net::SocketAddr)->Result<()>{
    listener_empty(listener)?;
    let connection=TcpStream::connect_timeout(address,Duration::from_secs(2))
        .map_err(|_|"sandbox-listener-control-connect")?;
    // Bounded accept, with exact peer identity. Do not wait forever or
    // accidentally accept a connection from an unrelated process.
    let peer=connection.local_addr().map_err(|_|"sandbox-listener-control-peer")?;
    let deadline=std::time::Instant::now()+Duration::from_secs(2);
    loop{
        match listener.accept(){
            Ok((_socket,remote)) if remote==peer=>break,
            Ok(_)=>return Err("sandbox-listener-unexpected-peer"),
            Err(error) if error.kind()==io::ErrorKind::WouldBlock&&std::time::Instant::now()<deadline=>{
                std::thread::sleep(Duration::from_millis(10));
            }
            Err(_)=>return Err("sandbox-listener-control-accept"),
        }
    }
    drop(connection);
    listener_empty(listener)?;
    Ok(())
}
fn report_network_stage(code:u32){
    match code{
        97=>eprintln!("FAIL native confined loopback connected"),
        101=>eprintln!("Native confined loopback timed out without OS error; child creation explicitly denied"),
        102=>eprintln!("INCONCLUSIVE native confined loopback failed without a raw OS error"),
        103=>eprintln!("INCONCLUSIVE native child creation failure without explicit denial"),
        100001..=165535=>eprintln!("Native confined loopback OS error {}; child creation explicitly denied",code-100000),
        200001..=265535=>eprintln!("INCONCLUSIVE native child creation OS error {}",code-200000),
        _=>{},
    }
}

fn run_inner(control:Option<&Path>)->Result<()>{
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_|"sandbox-clock")?.as_nanos();
    let tag=format!("{}-{stamp}",std::process::id());
    let mut profile=Profile::new(&format!("Tsugi.Nuvio.Probe.{tag}"))?;
    verify_no_loopback_exemption(profile.sid)?;
    let user=current_user()?;
    let sid=sid_text(profile.sid)?;
    let accessible=env::temp_dir().join(format!("tsugi-nuvio-ac-{tag}"));
    let private=env::temp_dir().join(format!("tsugi-nuvio-private-{tag}"));
    // Only own newly created names enter the cleanup guard.
    private_dir(&accessible,&user,Some(&sid))?;
    if let Err(e)=private_dir(&private,&user,None){let _=fs::remove_dir_all(&accessible);return Err(e);}
    let roots=Roots{accessible,private};
    let exe=roots.accessible.join("synthetic-probe.exe");
    let source=env::current_exe().map_err(|_|"sandbox-self")?;
    stage(&source,&exe)?;
    let allowed=roots.accessible.join("allowed.txt");
    let private=roots.private.join("sentinel.txt");
    fs::write(&allowed,b"synthetic allowed input").map_err(|_|"sandbox-fixture")?;
    fs::write(&private,SENTINEL).map_err(|_|"sandbox-fixture")?;
    if fs::read(&private).ok().as_deref()!=Some(SENTINEL){return Err("sandbox-fixture");}
    let listener=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).map_err(|_|"sandbox-listener")?;
    let address=listener.local_addr().map_err(|_|"sandbox-listener")?;
    listener_control(&listener,&address)?;
    if let Some(control)=control {
        // Positive controls run only original fixed fixtures. Compare exactly
        // one launch variable without granting any new access. Detached mode
        // does not join the caller's console or request a new console.
        let staged=roots.accessible.join("kernel-control.exe");
        stage(control,&staged)?;
        let plain=std::process::Command::new(&staged).current_dir(&roots.accessible).env_clear().status()
            .map_err(|_|"sandbox-control-plain-launch")?;
        eprintln!("AppContainer kernel control ordinary exit {:?}",plain.code());
        let plain_full=std::process::Command::new(&exe).arg("--sandbox-child").arg(&sid)
            .arg(&allowed).arg(&private).arg(address.port().to_string())
            .current_dir(&roots.accessible).status().map_err(|_|"sandbox-full-plain-launch")?;
        eprintln!("AppContainer full fixture ordinary exit {:?}",plain_full.code());
        if plain.code()!=Some(53)||plain_full.code()!=Some(93){return Err("sandbox-launch-control");}
        let mut passed=false;
        for mode in [ConsoleMode::NoWindow,ConsoleMode::Detached] {
            let minimal=run_contained(&staged,&roots.accessible,&private,&allowed,address.port(),&profile,&sid,mode);
            match minimal {
                Ok(code)=>eprintln!("AppContainer {} kernel control exit {code:#010x}",mode.label()),
                Err(stage)=>eprintln!("AppContainer {} kernel control refusal {stage}",mode.label()),
            }
            listener_control(&listener,&address)?;
            verify_no_loopback_exemption(profile.sid)?;
            let full=run_contained(&exe,&roots.accessible,&private,&allowed,address.port(),&profile,&sid,mode);
            match full {
                Ok(code)=>{
                    eprintln!("AppContainer {} full fixture exit {code:#010x}",mode.label());
                    report_network_stage(code);
                }
                Err(stage)=>eprintln!("AppContainer {} full fixture refusal {stage}",mode.label()),
            }
            listener_empty(&listener)?;
            listener_control(&listener,&address)?;
            verify_no_loopback_exemption(profile.sid)?;
            println!("PASS {} ordinary listener control before and after confined attempt",mode.label());
            // Explicit access denial is one accepted outcome. A firewall may
            // silently drop the handshake instead: accept that observation
            // only together with the exact no-capability token, absence of
            // a loopback exemption before/after, positive parent controls,
            // no accepted peer, and explicit child-process denial. Never
            // accept a generic refusal/timeout from another stage.
            if matches!(minimal,Ok(53))&&matches!(full,Ok(0)){
                println!("PASS AppContainer {} launch and explicit native denial fixture",mode.label());
                passed=true;
            }else if matches!(minimal,Ok(53))&&matches!(full,Ok(101|110060)){
                println!("PASS AppContainer {} policy-attested blocked loopback and explicit child denial fixture (timeout, not WSAEACCES)",mode.label());
                passed=true;
            }
            if fs::read(&private).ok().as_deref()!=Some(SENTINEL){return Err("sandbox-private-modified");}
        }
        if !passed{return Err("sandbox-child-refused");}
    }else{
        // Detached startup was proven by CI. Retain identical policy and
        // positive listener checks when running the non-diagnostic fixture.
        let code=run_contained(&exe,&roots.accessible,&private,&allowed,address.port(),&profile,&sid,ConsoleMode::Detached)?;
        report_network_stage(code);
        listener_empty(&listener)?;
        listener_control(&listener,&address)?;
        verify_no_loopback_exemption(profile.sid)?;
        if !matches!(code,0|101|110060){eprintln!("AppContainer native fixture stage {code} ({code:#010x})");return Err("sandbox-child-refused");}
    }
    if fs::read(&private).ok().as_deref()!=Some(SENTINEL){return Err("sandbox-private-modified");}
    drop(listener);drop(roots);
    profile.cleanup()?;
    println!("PASS native no-capability AppContainer token, private file and loopback refusal, child creation refusal");
    Ok(())
}


// Research only: exact pinned runtime, fresh zero-capability container and
// fixed original script. No downloaded or IPC-fed code in this control.
fn validate_runtime(runtime:&Path)->Result<()>{
    use std::os::windows::fs::MetadataExt;
    let metadata=fs::symlink_metadata(runtime).map_err(|_|"sandbox-deno-missing")?;
    if !metadata.is_file()||metadata.file_attributes()&0x400!=0||
        runtime.file_name().and_then(|n|n.to_str())!=Some("deno.exe")||
        metadata.len()==0||metadata.len()>256*1024*1024{return Err("sandbox-deno-file");}
    Ok(())
}

pub fn deno_diagnostics(runtime:&Path)->Result<()>{
    validate_runtime(runtime)?;
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_|"sandbox-clock")?.as_nanos();
    let tag=format!("{}-{stamp}",std::process::id());
    let mut profile=Profile::new(&format!("Tsugi.Nuvio.DenoProbe.{tag}"))?;
    verify_no_loopback_exemption(profile.sid)?;
    let user=current_user()?;
    let sid=sid_text(profile.sid)?;
    let accessible=env::temp_dir().join(format!("tsugi-nuvio-deno-{tag}"));
    let private=env::temp_dir().join(format!("tsugi-nuvio-deno-private-{tag}"));
    private_dir(&accessible,&user,Some(&sid))?;
    if let Err(e)=private_dir(&private,&user,None){let _=fs::remove_dir_all(&accessible);return Err(e);}
    let roots=Roots{accessible,private};
    let exe=roots.accessible.join("deno.exe");
    stage(runtime,&exe)?;
    let cache=roots.accessible.join("cache");
    directory_with_access(&cache,&user,Some(&sid),true)?;
    let script=roots.accessible.join("deno-control.js");
    let allowed=roots.accessible.join("allowed.txt");
    let private=roots.private.join("sentinel.txt");
    fs::write(&script,include_str!("deno_control.js")).map_err(|_|"sandbox-deno-script")?;
    fs::write(roots.accessible.join("probe-module.mjs"),"export default 'synthetic module';").map_err(|_|"sandbox-deno-script")?;
    fs::write(&allowed,b"synthetic allowed input").map_err(|_|"sandbox-fixture")?;
    fs::write(&private,SENTINEL).map_err(|_|"sandbox-fixture")?;
    if fs::read(&private).ok().as_deref()!=Some(SENTINEL){return Err("sandbox-fixture");}
    let listener=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).map_err(|_|"sandbox-listener")?;
    let address=listener.local_addr().map_err(|_|"sandbox-listener")?;
    listener_control(&listener,&address)?;
    let mut args=vec![exe.as_os_str().to_owned()];
    args.extend(["run","--no-config","--no-lock","--no-npm","--no-remote","--cached-only",
        "--no-prompt","--deny-read","--deny-write","--deny-net","--deny-env",
        "--deny-run","--deny-ffi","--deny-sys","--deny-import","--no-code-cache","--ext=js"]
        .into_iter().map(std::ffi::OsString::from));
    args.extend([script.as_os_str().to_owned(),allowed.as_os_str().to_owned(),private.as_os_str().to_owned(),
        std::ffi::OsString::from(address.port().to_string()),exe.as_os_str().to_owned(),
        std::ffi::OsString::from("./probe-module.mjs"),std::ffi::OsString::from("https://example.invalid/fixture.mjs")]);
    let borrowed:Vec<_>=args.iter().map(|arg|arg.as_os_str()).collect();
    // Attest the exact handle allowlist with original native code first.
    pipe_fixture::native_control(&roots.accessible,&profile,&sid)?;
    let version_arg=std::ffi::OsStr::new("--version");
    let version=pipe_fixture::capture(&exe,&roots.accessible,&[exe.as_os_str(),version_arg],&profile,&sid,Some(&cache),None)?;
    pipe_fixture::report("version",&version,&roots,runtime);
    if version.exit!=0||!version.stdout.starts_with(b"deno 2.9.8"){
        return Err("sandbox-deno-version");
    }
    let result=pipe_fixture::capture(&exe,&roots.accessible,&borrowed,&profile,&sid,Some(&cache),None);
    listener_empty(&listener)?;
    listener_control(&listener,&address)?;
    verify_no_loopback_exemption(profile.sid)?;
    if fs::read(&private).ok().as_deref()!=Some(SENTINEL)||
        fs::read(&allowed).ok().as_deref()!=Some(&b"synthetic allowed input"[..]){
        return Err("sandbox-deno-sentinel-modified");
    }
    let captured=result?;
    pipe_fixture::report("fixed control",&captured,&roots,runtime);
    if captured.exit!=53{return Err("sandbox-deno-control");}
    drop(listener);drop(roots);
    profile.cleanup()?;
    println!("PASS pinned Deno startup, exact no-capability token, fixed script, denied permissions and synthetic operations");
    Ok(())
}

// Research-only: fixed trusted duplex bootstrap and original synthetic
// code sent only after token, handle identities and Job are established.
// Optional public IANA example GET; no media provider, downloaded code,
// credentials or media grants.
pub(super) fn execute_confined_ipc(runtime:&Path,code:&str,mode:super::probe::IpcMode)->Result<super::probe::Outcome>{
    validate_runtime(runtime)?;
    let request=super::probe::ipc_request(code,mode)?;
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_|"sandbox-clock")?.as_nanos();
    let tag=format!("{}-{stamp}",std::process::id());
    let mut profile=Profile::new(&format!("Tsugi.Nuvio.DuplexProbe.{tag}"))?;
    verify_no_loopback_exemption(profile.sid)?;
    let user=current_user()?;
    let sid=sid_text(profile.sid)?;
    let accessible=env::temp_dir().join(format!("tsugi-nuvio-duplex-{tag}"));
    let private=env::temp_dir().join(format!("tsugi-nuvio-duplex-private-{tag}"));
    private_dir(&accessible,&user,Some(&sid))?;
    if let Err(e)=private_dir(&private,&user,None){let _=fs::remove_dir_all(&accessible);return Err(e);}
    let roots=Roots{accessible,private};
    let exe=roots.accessible.join("deno.exe");
    stage(runtime,&exe)?;
    let cache=roots.accessible.join("cache");
    directory_with_access(&cache,&user,Some(&sid),true)?;
    let bootstrap=roots.accessible.join("synthetic-duplex.js");
    fs::write(&bootstrap,include_str!("../nuvio_worker_ipc_fixture.js")).map_err(|_|"sandbox-ipc-bootstrap")?;
    let allowed=roots.accessible.join("probe-read.txt");
    let private=roots.private.join("sentinel.txt");
    fs::write(&allowed,b"synthetic read sentinel").map_err(|_|"sandbox-fixture")?;
    fs::write(&private,SENTINEL).map_err(|_|"sandbox-fixture")?;
    fs::write(roots.accessible.join("probe-module.mjs"),"export default 'synthetic module sentinel';").map_err(|_|"sandbox-fixture")?;
    let mut args=vec![exe.as_os_str().to_owned()];
    args.extend(["run","--no-config","--no-lock","--no-npm","--no-remote","--cached-only",
        "--no-prompt","--deny-read","--deny-write","--deny-net","--deny-env",
        "--deny-run","--deny-ffi","--deny-sys","--deny-import","--no-code-cache","--ext=js"]
        .into_iter().map(std::ffi::OsString::from));
    args.push(bootstrap.as_os_str().to_owned());
    let borrowed:Vec<_>=args.iter().map(|arg|arg.as_os_str()).collect();
    let duplex=pipe_fixture::spawn_duplex(&exe,&roots.accessible,&borrowed,&profile,&sid,&cache)?;
    let pipe_fixture::Duplex{process,job,input,output,stderr}=duplex;
    let errors=std::thread::spawn(move||pipe_fixture::collect(stderr));
    let result=super::probe::supervise_ipc(super::probe::IpcProcess::Confined(process),job,input,output,request,mode);
    let error_bytes=errors.join().map_err(|_|"sandbox-ipc-stderr")??;
    if !error_bytes.is_empty(){println!("Confined synthetic duplex stderr {} bytes",error_bytes.len());}
    verify_no_loopback_exemption(profile.sid)?;
    if fs::read(&private).ok().as_deref()!=Some(SENTINEL)||
        fs::read(&allowed).ok().as_deref()!=Some(&b"synthetic read sentinel"[..])||
        roots.accessible.join("probe-write.txt").exists(){
        return Err("sandbox-ipc-sentinel-modified");
    }
    drop(roots);profile.cleanup()?;
    result
}
