//! Narrow Windows cross-UAC process and pipe witnesses. No path, URL,
//! command, or arbitrary handle is accepted over the pipe by this layer.
//! The caller separately admits the fixed protected machine install and
//! checks the protocol state. Authentication is a live kernel process
//! handle, not a nonce or untrusted PID alone.
use serde_json::Value;
use std::{ffi::{c_void,OsStr,OsString},io,os::windows::{ffi::{OsStrExt,OsStringExt},io::{AsRawHandle,FromRawHandle,OwnedHandle}},
    path::{Path,PathBuf},ptr::{null,null_mut},time::{Duration,Instant}};

type Result<T> = std::result::Result<T,&'static str>;
const INTEGRITY:&str="update-integrity";
const UNAVAILABLE:&str="update-setup-unavailable";
const BUSY:&str="update-shutdown-blocked";
const TIMEOUT:&str="update-ipc-timeout";
const MAX_FRAME:usize=4096;
const WAIT_OBJECT_0:u32=0;
const WAIT_TIMEOUT:u32=258;
const ERROR_IO_PENDING:i32=997;
const ERROR_PIPE_CONNECTED:i32=535;
const ERROR_PIPE_BUSY:i32=231;
const ERROR_FILE_NOT_FOUND:i32=2;
const FILE_FLAG_OVERLAPPED:u32=0x40000000;
const SECURITY_SQOS_PRESENT:u32=0x00100000;
const SECURITY_IDENTIFICATION:u32=0x00010000;
const SYNCHRONIZE:u32=0x00100000;

#[repr(C)] struct FileTime{low:u32,high:u32}
#[repr(C)] struct SidAndAttributes{sid:*mut c_void,attributes:u32}
#[repr(C)] struct SecurityAttributes{len:u32,descriptor:*mut c_void,inherit:i32}
#[repr(C)] struct Overlapped{internal:usize,internal_high:usize,offset:u32,offset_high:u32,event:*mut c_void}
#[repr(C)] struct ShellExecuteInfo{
    size:u32,mask:u32,hwnd:*mut c_void,verb:*const u16,file:*const u16,parameters:*const u16,
    directory:*const u16,show:i32,instance:*mut c_void,id_list:*mut c_void,class:*const u16,
    class_key:*mut c_void,hot_key:u32,icon:*mut c_void,process:*mut c_void,
}
#[repr(C)] struct ProcessEntry{
    size:u32,usage:u32,pid:u32,heap:usize,module:u32,threads:u32,parent:u32,
    priority:i32,flags:u32,exe:[u16;260],
}
#[link(name="kernel32")]
unsafe extern "system"{
    fn OpenProcess(access:u32,inherit:i32,pid:u32)->*mut c_void;
    fn GetCurrentProcessId()->u32;
    fn GetProcessId(process:*mut c_void)->u32;
    fn GetProcessTimes(process:*mut c_void,creation:*mut FileTime,exit:*mut FileTime,kernel:*mut FileTime,user:*mut FileTime)->i32;
    fn QueryFullProcessImageNameW(process:*mut c_void,flags:u32,path:*mut u16,size:*mut u32)->i32;
    fn WaitForSingleObject(handle:*mut c_void,ms:u32)->u32;
    fn LocalFree(value:*mut c_void)->*mut c_void;
    fn CreateToolhelp32Snapshot(flags:u32,pid:u32)->*mut c_void;
    fn Process32FirstW(snapshot:*mut c_void,row:*mut ProcessEntry)->i32;
    fn Process32NextW(snapshot:*mut c_void,row:*mut ProcessEntry)->i32;
    fn CreateNamedPipeW(name:*const u16,mode:u32,pipe_mode:u32,instances:u32,out_size:u32,in_size:u32,timeout:u32,security:*const SecurityAttributes)->*mut c_void;
    fn CreateFileW(name:*const u16,access:u32,share:u32,security:*const SecurityAttributes,creation:u32,flags:u32,template:*mut c_void)->*mut c_void;
    fn ConnectNamedPipe(pipe:*mut c_void,overlapped:*mut Overlapped)->i32;
    fn GetNamedPipeClientProcessId(pipe:*mut c_void,pid:*mut u32)->i32;
    fn GetNamedPipeServerProcessId(pipe:*mut c_void,pid:*mut u32)->i32;
    fn CreateEventW(security:*const SecurityAttributes,manual:i32,initial:i32,name:*const u16)->*mut c_void;
    fn ReadFile(handle:*mut c_void,buffer:*mut c_void,len:u32,read:*mut u32,overlapped:*mut Overlapped)->i32;
    fn WriteFile(handle:*mut c_void,buffer:*const c_void,len:u32,written:*mut u32,overlapped:*mut Overlapped)->i32;
    fn CancelIoEx(handle:*mut c_void,overlapped:*mut Overlapped)->i32;
    fn GetOverlappedResult(handle:*mut c_void,overlapped:*mut Overlapped,bytes:*mut u32,wait:i32)->i32;
}
#[link(name="advapi32")]
unsafe extern "system"{
    fn OpenProcessToken(process:*mut c_void,access:u32,token:*mut *mut c_void)->i32;
    fn GetTokenInformation(token:*mut c_void,class:i32,buffer:*mut c_void,len:u32,needed:*mut u32)->i32;
    fn IsValidSid(sid:*mut c_void)->i32;
    fn GetSidSubAuthorityCount(sid:*mut c_void)->*mut u8;
    fn GetSidSubAuthority(sid:*mut c_void,index:u32)->*mut u32;
    fn ConvertSidToStringSidW(sid:*mut c_void,text:*mut *mut u16)->i32;
    fn ConvertStringSecurityDescriptorToSecurityDescriptorW(text:*const u16,revision:u32,descriptor:*mut *mut c_void,size:*mut u32)->i32;
}
#[link(name="shell32")]
unsafe extern "system"{fn ShellExecuteExW(info:*mut ShellExecuteInfo)->i32;}
#[link(name="ole32")]
unsafe extern "system"{fn CoInitializeEx(reserved:*mut c_void,mode:u32)->i32;fn CoUninitialize();}

struct LocalAllocation(*mut c_void);
impl Drop for LocalAllocation{fn drop(&mut self){if !self.0.is_null(){unsafe{LocalFree(self.0);}}}}
fn owned(raw:*mut c_void)->Result<OwnedHandle>{
    if raw.is_null()||raw as isize == -1{return Err(UNAVAILABLE)}
    Ok(unsafe{OwnedHandle::from_raw_handle(raw)})
}
fn raw(handle:&OwnedHandle)->*mut c_void{handle.as_raw_handle()}
fn wide(value:&OsStr)->Result<Vec<u16>>{
    let mut result:Vec<u16>=value.encode_wide().collect();
    if result.contains(&0){return Err(INTEGRITY)}
    result.push(0);Ok(result)
}
fn nonce_valid(nonce:&str)->bool{
    nonce.len()==32&&nonce.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))
}
fn sid_valid(sid:&str)->bool{
    sid.starts_with("S-1-")&&sid.len()<=184&&sid[4..].split('-').all(|part|!part.is_empty()&&part.bytes().all(|b|b.is_ascii_digit()))
}
fn millis(duration:Duration)->u32{duration.as_millis().min((u32::MAX-1) as u128) as u32}
fn remaining(deadline:Instant)->Result<Duration>{deadline.checked_duration_since(Instant::now()).filter(|d|!d.is_zero()).ok_or(TIMEOUT)}
fn token_buffer(token:&OwnedHandle,class:i32)->Result<Vec<usize>>{
    let mut needed=0;
    unsafe{GetTokenInformation(raw(token),class,null_mut(),0,&mut needed);}
    if needed==0||needed>65536{return Err(INTEGRITY)}
    let mut value=vec![0usize;(needed as usize).div_ceil(std::mem::size_of::<usize>())];
    let capacity=value.len()*std::mem::size_of::<usize>();
    let mut actual=0;
    if unsafe{GetTokenInformation(raw(token),class,value.as_mut_ptr().cast(),capacity as u32,&mut actual)}==0||
        actual==0||actual as usize>capacity{return Err(INTEGRITY)}
    Ok(value)
}
fn token_u32(token:&OwnedHandle,class:i32)->Result<u32>{
    let mut v=0u32;let mut size=0;
    if unsafe{GetTokenInformation(raw(token),class,(&mut v as *mut u32).cast(),4,&mut size)}==0||size!=4{return Err(INTEGRITY)}
    Ok(v)
}
fn sid_from_buffer(buffer:&[usize])->Result<*mut c_void>{
    if buffer.len()*std::mem::size_of::<usize>()<std::mem::size_of::<SidAndAttributes>(){return Err(INTEGRITY)}
    let sid=unsafe{(*(buffer.as_ptr().cast::<SidAndAttributes>())).sid};
    if sid.is_null()||unsafe{IsValidSid(sid)}==0{return Err(INTEGRITY)}
    Ok(sid)
}
fn sid_text(sid:*mut c_void)->Result<String>{
    let mut ptr=null_mut();
    if unsafe{ConvertSidToStringSidW(sid,&mut ptr)}==0||ptr.is_null(){return Err(INTEGRITY)}
    let _memory=LocalAllocation(ptr.cast());
    let mut n=0;while n<184&&unsafe{*ptr.add(n)}!=0{n+=1;}
    if n==184{return Err(INTEGRITY)}
    let result=String::from_utf16(unsafe{std::slice::from_raw_parts(ptr,n)}).map_err(|_|INTEGRITY)?;
    if !sid_valid(&result){return Err(INTEGRITY)}Ok(result)
}
fn process_path(handle:&OwnedHandle)->Result<PathBuf>{
    let mut buf=vec![0u16;32768];let mut len=buf.len() as u32;
    if unsafe{QueryFullProcessImageNameW(raw(handle),0,buf.as_mut_ptr(),&mut len)}==0||len==0||len as usize>=buf.len(){return Err(INTEGRITY)}
    Ok(PathBuf::from(OsString::from_wide(&buf[..len as usize])))
}
fn same_image(actual:&Path,expected:&Path)->bool{
    match(actual.canonicalize(),expected.canonicalize()){
        (Ok(a),Ok(b))=>a.as_os_str().to_string_lossy().eq_ignore_ascii_case(&b.as_os_str().to_string_lossy()),
        _=>false,
    }
}
fn process_creation(handle:&OwnedHandle)->Result<u64>{
    let (mut c,mut e,mut k,mut u)=(FileTime{low:0,high:0},FileTime{low:0,high:0},FileTime{low:0,high:0},FileTime{low:0,high:0});
    if unsafe{GetProcessTimes(raw(handle),&mut c,&mut e,&mut k,&mut u)}==0{return Err(INTEGRITY)}
    Ok((c.high as u64)<<32|c.low as u64)
}

/// Retained exact kernel process object. OpenProcess does not grant VM/write,
/// duplicate-handle, terminate, or token-adjust privileges.
pub struct ProcessWitness{
    handle:OwnedHandle,pid:u32,path:PathBuf,user_sid:String,session:u32,elevated:bool,integrity:u32,creation:u64,
}
impl ProcessWitness{
    pub fn open(pid:u32)->Result<Self>{
        if pid==0{return Err(INTEGRITY)}
        let handle=owned(unsafe{OpenProcess(0x1000|SYNCHRONIZE,0,pid)}).map_err(|_|INTEGRITY)?;
        if unsafe{GetProcessId(raw(&handle))}!=pid||unsafe{WaitForSingleObject(raw(&handle),0)}!=WAIT_TIMEOUT{return Err(INTEGRITY)}
        let mut token=null_mut();
        if unsafe{OpenProcessToken(raw(&handle),8,&mut token)}==0{return Err(INTEGRITY)}
        let token=owned(token).map_err(|_|INTEGRITY)?;
        let user=token_buffer(&token,1)?;
        let user_sid=sid_text(sid_from_buffer(&user)?)?;
        let label=token_buffer(&token,25)?;
        let sid=sid_from_buffer(&label)?;
        let n=unsafe{GetSidSubAuthorityCount(sid)};
        if n.is_null()||unsafe{*n}==0{return Err(INTEGRITY)}
        let rid=unsafe{GetSidSubAuthority(sid,(*n-1) as u32)};
        if rid.is_null(){return Err(INTEGRITY)}
        let integrity=unsafe{*rid};
        let session=token_u32(&token,12)?;
        let elevated=match token_u32(&token,20)?{0=>false,1=>true,_=>return Err(INTEGRITY)};
        let path=process_path(&handle)?;
        let creation=process_creation(&handle)?;
        let witness=Self{handle,pid,path,user_sid,session,elevated,integrity,creation};
        if !witness.alive(){return Err(INTEGRITY)}Ok(witness)
    }
    pub fn current()->Result<Self>{Self::open(unsafe{GetCurrentProcessId()})}
    pub fn pid(&self)->u32{self.pid}
    pub fn path(&self)->&Path{&self.path}
    pub fn user_sid(&self)->&str{&self.user_sid}
    pub fn session_id(&self)->u32{self.session}
    pub fn elevated(&self)->bool{self.elevated}
    pub fn integrity_rid(&self)->u32{self.integrity}
    pub fn medium(&self)->bool{!self.elevated&&(0x2000..0x3000).contains(&self.integrity)}
    pub fn creation_time(&self)->u64{self.creation}
    pub fn alive(&self)->bool{(unsafe{WaitForSingleObject(raw(&self.handle),0)})==WAIT_TIMEOUT}
    pub fn wait_exit(&self,timeout:Duration)->Result<()>{
        if unsafe{WaitForSingleObject(raw(&self.handle),millis(timeout))}!=WAIT_OBJECT_0{return Err(BUSY)}
        Ok(())
    }
}
/// Parent PID observation is supplemental only: retain exact process
/// handles, use creation time ordering and path/token identity as well.
pub fn actual_parent(pid:u32)->Result<u32>{
    let snap=owned(unsafe{CreateToolhelp32Snapshot(2,0)}).map_err(|_|INTEGRITY)?;
    let mut row:ProcessEntry=unsafe{std::mem::zeroed()};row.size=std::mem::size_of::<ProcessEntry>() as u32;
    let mut more=unsafe{Process32FirstW(raw(&snap),&mut row)};
    while more!=0{
        if row.pid==pid&&row.parent!=0{return Ok(row.parent)}
        more=unsafe{Process32NextW(raw(&snap),&mut row)};
    }
    Err(INTEGRITY)
}

struct ComInit(bool);
impl Drop for ComInit{fn drop(&mut self){if self.0{unsafe{CoUninitialize();}}}}
/// The originating medium-integrity supervisor retains the actual UAC
/// helper process handle. It never requests an elevated child renderer.
pub struct ElevatedProcess{handle:OwnedHandle,pid:u32}
impl ElevatedProcess{
    /// The caller has already pinned the exact admin-protected helper and
    /// its ancestors. Never pass a renderer path or arbitrary arguments.
    pub fn launch(helper:&Path,broker_pid:u32,parent_pid:u32,nonce:&str)->Result<Self>{
        if !helper.is_absolute()||helper.file_name().and_then(OsStr::to_str)!=Some("TsugiMachineUpdater.exe")||
            !nonce_valid(nonce)||broker_pid!=unsafe{GetCurrentProcessId()}||parent_pid==0||parent_pid==broker_pid{return Err(INTEGRITY)}
        if !ProcessWitness::current()?.medium(){return Err(INTEGRITY)}
        let dir=wide(helper.parent().ok_or(INTEGRITY)?.as_os_str())?;
        let file=wide(helper.as_os_str())?;let verb=wide(OsStr::new("runas"))?;
        let params=wide(OsStr::new(&format!("--machine-update {broker_pid} {parent_pid} {nonce}")))?;
        // ShellExecuteEx may invoke shell COM. Respect existing apartment.
        let code=unsafe{CoInitializeEx(null_mut(),2|4)};
        if code<0&&code!=0x80010106u32 as i32{return Err(UNAVAILABLE)}
        let _com=ComInit(code>=0);
        let mut info:ShellExecuteInfo=unsafe{std::mem::zeroed()};
        info.size=std::mem::size_of::<ShellExecuteInfo>() as u32;
        info.mask=0x40|0x100; // NOCLOSEPROCESS, NOASYNC
        info.verb=verb.as_ptr();info.file=file.as_ptr();info.parameters=params.as_ptr();info.directory=dir.as_ptr();
        info.show=0;
        if unsafe{ShellExecuteExW(&mut info)}==0{
            if io::Error::last_os_error().raw_os_error()==Some(1223){return Err("update-authorization-cancelled")}
            return Err(UNAVAILABLE)
        }
        let handle=owned(info.process)?;
        let pid=unsafe{GetProcessId(raw(&handle))};
        if pid==0||!matches!(unsafe{WaitForSingleObject(raw(&handle),0)},WAIT_TIMEOUT){return Err(UNAVAILABLE)}
        // A medium token may be unable to reopen the alternate-admin
        // process. Use the exact handle returned by ShellExecuteEx rather
        // than trusting an argument or reopening an arbitrary elevated PID.
        if let Ok(actual)=process_path(&handle){
            if !same_image(&actual,helper){return Err(INTEGRITY)}
        }
        Ok(Self{handle,pid})
    }
    /// Dedicated diagnostic build only. A real Windows lab host supplies
    /// the already-elevated protected helper PID instead of automating the
    /// UAC secure desktop. Production never opens a caller-supplied PID.
    pub fn from_fixture(pid:u32,expected_helper:&Path)->Result<Self>{
        if option_env!("TSUGI_MACHINE_UPDATE_FIXTURE")!=Some("1") ||
            pid==0||pid==unsafe{GetCurrentProcessId()}||
            !expected_helper.is_absolute()||
            expected_helper.file_name().and_then(OsStr::to_str)!=Some("TsugiMachineUpdater.exe")||
            !ProcessWitness::current()?.medium(){return Err(INTEGRITY)}
        let handle=owned(unsafe{OpenProcess(0x1000|SYNCHRONIZE,0,pid)}).map_err(|_|INTEGRITY)?;
        if unsafe{GetProcessId(raw(&handle))}!=pid||
            unsafe{WaitForSingleObject(raw(&handle),0)}!=WAIT_TIMEOUT||
            !same_image(&process_path(&handle)?,expected_helper){return Err(INTEGRITY)}
        Ok(Self{handle,pid})
    }
    pub fn pid(&self)->u32{self.pid}
    pub fn alive(&self)->bool{(unsafe{WaitForSingleObject(raw(&self.handle),0)})==WAIT_TIMEOUT}
    pub fn wait_exit(&self,timeout:Duration)->Result<()>{
        if unsafe{WaitForSingleObject(raw(&self.handle),millis(timeout))}!=WAIT_OBJECT_0{return Err(BUSY)}Ok(())
    }
}
fn pipe_name(nonce:&str)->Result<Vec<u16>>{
    if !nonce_valid(nonce){return Err(INTEGRITY)}
    wide(OsStr::new(&format!(r"\\.\pipe\TSUGI-machine-update-{nonce}")))
}
fn server_pipe(nonce:&str,caller_sid:&str)->Result<OwnedHandle>{
    if !sid_valid(caller_sid){return Err(INTEGRITY)}
    let name=pipe_name(nonce)?;
    // Explicit caller data/sync/read-attributes rights only: CreateFileW
    // requires FILE_READ_ATTRIBUTES for a genuine cross-account open.
    // GENERIC_WRITE includes
    // FILE_CREATE_PIPE_INSTANCE via the FILE_APPEND_DATA alias.
    let sddl=format!("O:BAD:P(A;;GA;;;SY)(A;;GA;;;BA)(A;;0x00100083;;;{caller_sid})S:(ML;;NW;;;ME)");
    let text=wide(OsStr::new(&sddl))?;
    let mut descriptor=null_mut();
    if unsafe{ConvertStringSecurityDescriptorToSecurityDescriptorW(text.as_ptr(),1,&mut descriptor,null_mut())}==0||
        descriptor.is_null(){return Err(UNAVAILABLE)}
    let _memory=LocalAllocation(descriptor);
    let security=SecurityAttributes{len:std::mem::size_of::<SecurityAttributes>() as u32,descriptor,inherit:0};
    // Duplex, first/single instance, overlapped, local-only byte stream.
    owned(unsafe{CreateNamedPipeW(name.as_ptr(),3|0x00080000|FILE_FLAG_OVERLAPPED,8,1,
        (MAX_FRAME+4) as u32,(MAX_FRAME+4) as u32,0,&security)})
}
fn client_pipe(nonce:&str,deadline:Instant,alive:impl Fn()->bool)->Result<OwnedHandle>{
    let name=pipe_name(nonce)?;
    loop{
        if !alive(){return Err(INTEGRITY)}
        // Never allow an elevated client token to be impersonated by a
        // (potentially spoofed) server; identification only even if peer
        // authentication fails. No server-instance rights requested.
        let handle=unsafe{CreateFileW(name.as_ptr(),0x83|SYNCHRONIZE,0,null(),3,
            FILE_FLAG_OVERLAPPED|SECURITY_SQOS_PRESENT|SECURITY_IDENTIFICATION,null_mut())};
        if !handle.is_null()&&handle as isize != -1{return owned(handle)}
        if !matches!(io::Error::last_os_error().raw_os_error(),Some(ERROR_FILE_NOT_FOUND|ERROR_PIPE_BUSY)){return Err(UNAVAILABLE)}
        std::thread::sleep(remaining(deadline)?.min(Duration::from_millis(25)));
    }
}
fn endpoint_pid(pipe:&OwnedHandle,server:bool)->Result<u32>{
    let mut pid=0;
    let ok=unsafe{if server{GetNamedPipeServerProcessId(raw(pipe),&mut pid)}else{GetNamedPipeClientProcessId(raw(pipe),&mut pid)}};
    if ok==0||pid==0{return Err(INTEGRITY)}Ok(pid)
}
fn bound_peer(pipe:&OwnedHandle,server:bool,expected:u32,alive:impl Fn()->bool)->Result<()>{
    if endpoint_pid(pipe,server)?!=expected||!alive(){return Err(INTEGRITY)}Ok(())
}

/// One overlapped operation owns its event, buffer and OVERLAPPED until
/// completion. Cancellation is drained before returning so no kernel IO
/// can access stack/buffer memory after any timeout, failure or disconnect.
fn operation(handle:&OwnedHandle,deadline:Instant,connect:bool,start:impl FnOnce(*mut Overlapped)->i32)->Result<u32>{
    let event=owned(unsafe{CreateEventW(null(),1,0,null())})?;
    let mut overlapped=Overlapped{internal:0,internal_high:0,offset:0,offset_high:0,event:raw(&event)};
    let mut count=0;
    if start(&mut overlapped)!=0{
        if connect{return Ok(0)}
        if unsafe{GetOverlappedResult(raw(handle),&mut overlapped,&mut count,0)}!=0{return Ok(count)}
        return Err(UNAVAILABLE)
    }
    match io::Error::last_os_error().raw_os_error(){
        Some(ERROR_PIPE_CONNECTED) if connect=>return Ok(0),
        Some(ERROR_IO_PENDING)=>{},
        _=>return Err(UNAVAILABLE),
    }
    let status=unsafe{WaitForSingleObject(raw(&event),remaining(deadline).map(millis).unwrap_or(0))};
    if status==WAIT_OBJECT_0{
        if unsafe{GetOverlappedResult(raw(handle),&mut overlapped,&mut count,0)}!=0{return Ok(count)}
        return Err(UNAVAILABLE)
    }
    // CancelIoEx may race natural completion. In either case drain the
    // specific operation with wait=true before the stack/event is dropped.
    unsafe{CancelIoEx(raw(handle),&mut overlapped);GetOverlappedResult(raw(handle),&mut overlapped,&mut count,1);}
    if status==WAIT_TIMEOUT{Err(TIMEOUT)}else{Err(UNAVAILABLE)}
}

pub struct Pipe{
    handle:OwnedHandle,peer:OwnedHandle,peer_pid:u32,peer_is_server:bool,
    send_lock:std::sync::Mutex<()>,recv_lock:std::sync::Mutex<()>,
}
impl Pipe{
    fn bound(handle:OwnedHandle,peer:&OwnedHandle,peer_pid:u32,peer_is_server:bool)->Result<Self>{
        let peer=peer.try_clone().map_err(|_|INTEGRITY)?;
        let pipe=Self{handle,peer,peer_pid,peer_is_server,send_lock:std::sync::Mutex::new(()),recv_lock:std::sync::Mutex::new(())};
        if !pipe.peer_alive(){return Err(INTEGRITY)}Ok(pipe)
    }
    /// Recheck before any security-critical phase. The pipe retains the
    /// exact originally authenticated process object even if the caller's
    /// own witness is dropped. A duplicated endpoint cannot keep an exited
    /// peer alive. Terminal acknowledgements can still be drained after
    /// orderly exit; no privilege mutation may rely on a dead peer.
    pub fn peer_alive(&self)->bool{
        (unsafe{WaitForSingleObject(raw(&self.peer),0)})==WAIT_TIMEOUT&&
            endpoint_pid(&self.handle,self.peer_is_server).ok()==Some(self.peer_pid)
    }
    pub fn serve(nonce:&str,caller:&ProcessWitness,timeout:Duration)->Result<Self>{
        let current=ProcessWitness::current()?;
        if !current.elevated()||current.integrity_rid()<0x3000||!caller.medium()||
            current.session_id()!=caller.session_id()||!caller.alive(){return Err(INTEGRITY)}
        let handle=server_pipe(nonce,caller.user_sid())?;
        let deadline=Instant::now()+timeout;
        operation(&handle,deadline,true,|overlapped|unsafe{ConnectNamedPipe(raw(&handle),overlapped)})?;
        bound_peer(&handle,false,caller.pid(),||caller.alive())?;
        Self::bound(handle,&caller.handle,caller.pid(),false)
    }
    pub fn connect(nonce:&str,helper:&ElevatedProcess,timeout:Duration)->Result<Self>{
        let current=ProcessWitness::current()?;
        if !current.medium(){return Err(INTEGRITY)}
        let handle=client_pipe(nonce,Instant::now()+timeout,||helper.alive())?;
        bound_peer(&handle,true,helper.pid(),||helper.alive())?;
        Self::bound(handle,&helper.handle,helper.pid(),true)
    }
    fn write_all(&self,mut bytes:&[u8],deadline:Instant)->Result<()>{
        while !bytes.is_empty(){
            remaining(deadline)?;
            let n=operation(&self.handle,deadline,false,|ol|unsafe{
                WriteFile(raw(&self.handle),bytes.as_ptr().cast(),bytes.len() as u32,null_mut(),ol)
            })? as usize;
            if n==0||n>bytes.len(){return Err(INTEGRITY)}
            bytes=&bytes[n..];
        }
        Ok(())
    }
    fn read_exact(&self,mut bytes:&mut[u8],deadline:Instant)->Result<()>{
        while !bytes.is_empty(){
            remaining(deadline)?;
            let n=operation(&self.handle,deadline,false,|ol|unsafe{
                ReadFile(raw(&self.handle),bytes.as_mut_ptr().cast(),bytes.len() as u32,null_mut(),ol)
            })? as usize;
            if n==0||n>bytes.len(){return Err(INTEGRITY)}
            bytes=&mut bytes[n..];
        }
        Ok(())
    }
    pub fn send(&self,value:&Value,timeout:Duration)->Result<()>{
        let _frame=self.send_lock.try_lock().map_err(|_|INTEGRITY)?;
        let body=serde_json::to_vec(value).map_err(|_|INTEGRITY)?;
        if body.is_empty()||body.len()>MAX_FRAME{return Err(INTEGRITY)}
        let deadline=Instant::now()+timeout;
        // One frame is never interleaved by this synchronous endpoint.
        self.write_all(&(body.len() as u32).to_le_bytes(),deadline)?;
        self.write_all(&body,deadline)
    }
    pub fn recv(&self,timeout:Duration)->Result<Value>{
        let _frame=self.recv_lock.try_lock().map_err(|_|INTEGRITY)?;
        let deadline=Instant::now()+timeout;
        let mut header=[0u8;4];self.read_exact(&mut header,deadline)?;
        let size=u32::from_le_bytes(header) as usize;
        if size==0||size>MAX_FRAME{return Err(INTEGRITY)}
        let mut bytes=vec![0u8;size];self.read_exact(&mut bytes,deadline)?;
        serde_json::from_slice(&bytes).map_err(|_|INTEGRITY)
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    use serde_json::json;
    #[link(name="advapi32")]
    unsafe extern "system"{
        fn ImpersonateNamedPipeClient(pipe:*mut c_void)->i32;
        fn RevertToSelf()->i32;
        fn OpenThreadToken(thread:*mut c_void,access:u32,open_as_self:i32,token:*mut *mut c_void)->i32;
    }
    #[link(name="kernel32")]
    unsafe extern "system"{fn GetCurrentThread()->*mut c_void;}
    fn nonce()->String{
        let mut b=[0u8;16];getrandom::fill(&mut b).unwrap();b.iter().map(|v|format!("{v:02x}")).collect()
    }
    fn pair()->(Pipe,Pipe){
        let now=ProcessWitness::current().unwrap();let token=nonce();
        let server=server_pipe(&token,now.user_sid()).unwrap();
        assert!(server_pipe(&token,now.user_sid()).is_err(),"existing server must reject first-instance spoof");
        let client=client_pipe(&token,Instant::now()+Duration::from_secs(3),||true).unwrap();
        operation(&server,Instant::now()+Duration::from_secs(3),true,|ol|unsafe{ConnectNamedPipe(raw(&server),ol)}).unwrap();
        assert_eq!(bound_peer(&server,false,now.pid()+1,||true),Err(INTEGRITY),"wrong endpoint rejected");
        assert_eq!(bound_peer(&client,true,now.pid(),||false),Err(INTEGRITY),"stale endpoint rejected");
        bound_peer(&server,false,now.pid(),||now.alive()).unwrap();
        bound_peer(&client,true,now.pid(),||now.alive()).unwrap();
        (Pipe::bound(server,&now.handle,now.pid(),false).unwrap(),Pipe::bound(client,&now.handle,now.pid(),true).unwrap())
    }
    #[test]fn exact_process_witness_and_bounded_parent(){
        let one=ProcessWitness::current().unwrap();let two=ProcessWitness::open(one.pid()).unwrap();
        assert_eq!(one.creation_time(),two.creation_time());assert_eq!(one.path(),std::env::current_exe().unwrap());
        assert_eq!(one.user_sid(),two.user_sid());assert_eq!(one.session_id(),two.session_id());
        assert!(actual_parent(one.pid()).unwrap()>0);
        assert!(ProcessWitness::open(0).is_err());assert!(one.wait_exit(Duration::from_millis(10)).is_err());
        assert!(ElevatedProcess::from_fixture(one.pid(),one.path()).is_err());
    }
    #[test]
    #[ignore="requires elevated Windows test token for explicit BA-owned server"]
    fn local_authenticated_pipe_frames_and_identification_only(){
        assert!(ProcessWitness::current().unwrap().elevated());
        let (server,client)=pair();let timeout=Duration::from_secs(3);
        assert!(server.peer_alive()&&client.peer_alive());
        let guard=client.send_lock.lock().unwrap();
        assert_eq!(client.send(&json!(1),timeout),Err(INTEGRITY));drop(guard);
        client.send(&json!({"phase":"ready"}),timeout).unwrap();
        assert_eq!(server.recv(timeout).unwrap(),json!({"phase":"ready"}));
        // Opening a client must cap impersonation at Identification. The
        // server cannot use this handle to acquire a privileged client's
        // impersonation-level token, even before endpoint authentication.
        assert_ne!(unsafe{ImpersonateNamedPipeClient(raw(&server.handle))},0);
        struct Revert;
        impl Drop for Revert{fn drop(&mut self){assert_ne!(unsafe{RevertToSelf()},0);}}
        let revert=Revert;let mut p=null_mut();
        assert_ne!(unsafe{OpenThreadToken(GetCurrentThread(),8,1,&mut p)},0);
        let token=owned(p).unwrap();
        assert_eq!(token_u32(&token,9).unwrap(),1,"SecurityIdentification only");
        drop(revert);
        server.send(&json!({"phase":"permit"}),timeout).unwrap();
        assert_eq!(client.recv(timeout).unwrap(),json!({"phase":"permit"}));
        assert_eq!(client.send(&json!("x".repeat(MAX_FRAME+1)),timeout),Err(INTEGRITY));
        assert_eq!(server.recv(Duration::from_millis(35)),Err(TIMEOUT));
        // Timed out overlapped read is cancelled/drained; another works.
        client.send(&json!(1),timeout).unwrap();assert_eq!(server.recv(timeout).unwrap(),json!(1));
        client.write_all(&((MAX_FRAME+1) as u32).to_le_bytes(),Instant::now()+timeout).unwrap();
        assert_eq!(server.recv(timeout),Err(INTEGRITY));
    }
}
