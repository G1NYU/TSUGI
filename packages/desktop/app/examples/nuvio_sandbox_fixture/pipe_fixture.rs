//! Research-only, bounded diagnostic standard streams. Child gets precisely
//! stdin/stdout/stderr pipe ends; parent ends are explicitly non-inheritable.
//! Parent attests actual inherited objects before any child code resumes.
use super::*;
use std::{io::{Read,Write},thread};
use windows_sys::Win32::{
    Foundation::{GetHandleInformation,SetHandleInformation,HANDLE_FLAG_INHERIT,ERROR_INVALID_HANDLE,
        DuplicateHandle,CompareObjectHandles,DUPLICATE_SAME_ACCESS},
    System::Pipes::CreatePipe,
};

const LIMIT:usize=8192;
fn pipe_pair()->Result<(OwnedHandle,OwnedHandle)>{
    let attributes=SECURITY_ATTRIBUTES{nLength:size_of::<SECURITY_ATTRIBUTES>() as u32,
        lpSecurityDescriptor:null_mut(),bInheritHandle:1};
    let mut r=null_mut();let mut w=null_mut();
    if unsafe{CreatePipe(&mut r,&mut w,&attributes,4096)}==0{return Err(winerr("sandbox-pipe-create"));}
    let read=unsafe{OwnedHandle::from_raw_handle(r)};
    let write=unsafe{OwnedHandle::from_raw_handle(w)};
    Ok((read,write))
}
fn inheritable(handle:HANDLE)->Result<bool>{
    if handle.is_null(){return Err("sandbox-pipe-null");}
    let mut flags=0u32;
    if unsafe{GetHandleInformation(handle,&mut flags)}==0{return Err(winerr("sandbox-pipe-flags"));}
    Ok(flags&HANDLE_FLAG_INHERIT!=0)
}
fn parent_only(handle:&OwnedHandle)->Result<()>{
    let raw=handle.as_raw_handle();
    if unsafe{SetHandleInformation(raw,HANDLE_FLAG_INHERIT,0)}==0{return Err(winerr("sandbox-pipe-parent"));}
    if inheritable(raw)?{return Err("sandbox-pipe-parent-inheritable");}
    Ok(())
}
pub(super) fn verify_child_handles(handles:&[HANDLE;3])->Result<()>{
    if handles[0]==handles[1]||handles[0]==handles[2]||handles[1]==handles[2]{
        return Err("sandbox-pipe-duplicate");
    }
    for &handle in handles{
        if !inheritable(handle)?{return Err("sandbox-pipe-child-not-inheritable");}
    }
    Ok(())
}

struct Pipes{
    child_in:OwnedHandle,child_out:OwnedHandle,child_err:OwnedHandle,
    parent_in:OwnedHandle,parent_out:OwnedHandle,parent_err:OwnedHandle,
}
impl Pipes{
    fn new()->Result<Self>{
        let (child_in,parent_in)=pipe_pair()?;
        let (parent_out,child_out)=pipe_pair()?;
        let (parent_err,child_err)=pipe_pair()?;
        for handle in [&parent_in,&parent_out,&parent_err]{parent_only(handle)?;}
        Ok(Self{child_in,child_out,child_err,parent_in,parent_out,parent_err})
    }
    fn child_handles(&self)->[HANDLE;3]{
        [self.child_in.as_raw_handle(),self.child_out.as_raw_handle(),self.child_err.as_raw_handle()]
    }
    fn into_parent(self)->(fs::File,fs::File,fs::File){
        let Self{child_in,child_out,child_err,parent_in,parent_out,parent_err}=self;
        // No child-end duplicates survive in the parent after launch.
        drop(child_in);drop(child_out);drop(child_err);
        (fs::File::from(parent_in),fs::File::from(parent_out),fs::File::from(parent_err))
    }
}

// The trusted parent checks the suspended process's actual handle table.
// Never make the confined child reference a deliberately invalid handle:
// strict handle mitigation can terminate it with STATUS_INVALID_HANDLE.
fn duplicate_from(process:HANDLE,raw:HANDLE)->Result<Option<OwnedHandle>>{
    let mut copy=null_mut();
    let ok=unsafe{DuplicateHandle(process,raw,GetCurrentProcess(),&mut copy,0,0,DUPLICATE_SAME_ACCESS)};
    if ok==0{
        let error=unsafe{GetLastError()};
        if error==ERROR_INVALID_HANDLE{return Ok(None);}
        eprintln!("AppContainer pipe handle inspection Win32 {error}");
        return Err("sandbox-pipe-inspect");
    }
    if copy.is_null(){return Err("sandbox-pipe-inspect-null");}
    Ok(Some(unsafe{OwnedHandle::from_raw_handle(copy)}))
}
fn attest_handles(process:HANDLE,handles:&[HANDLE;3],omitted:Option<HANDLE>)->Result<()>{
    let mut flags=0u32;
    let ok=unsafe{Threading::GetProcessMitigationPolicy(process,Threading::ProcessStrictHandleCheckPolicy,
        (&mut flags as *mut u32).cast(),size_of::<u32>())};
    if ok!=0{println!("Suspended child strict handle check enabled: {}",flags&1!=0);}
    else{eprintln!("Strict handle policy query Win32 {}",unsafe{GetLastError()});}
    // Positive controls: each exact listed value must identify the same
    // kernel object, not merely some handle allocated at that number.
    for &raw in handles{
        let copy=duplicate_from(process,raw)?.ok_or("sandbox-pipe-missing-inherited")?;
        if unsafe{CompareObjectHandles(raw,copy.as_raw_handle())}==0{
            return Err("sandbox-pipe-inherited-object");
        }
    }
    if let Some(raw)=omitted{
        if let Some(copy)=duplicate_from(process,raw)?{
            if unsafe{CompareObjectHandles(raw,copy.as_raw_handle())}!=0{
                return Err("sandbox-pipe-ambient-inherited");
            }
            // Inheritance preserves the handle value; a different object
            // at that value is not an inherited reference to the sentinel.
            println!("Omitted handle value refers to a different kernel object");
        }else{
            println!("Omitted inheritable handle absent from suspended child");
        }
    }
    println!("PASS exact listed pipe object identities in suspended child");
    Ok(())
}

pub(super) struct Capture{pub(super) exit:u32,pub(super) stdout:Vec<u8>,pub(super) stderr:Vec<u8>}
pub(super) fn collect(input:fs::File)->Result<Vec<u8>>{
    let mut bytes=Vec::new();
    input.take(LIMIT as u64+1).read_to_end(&mut bytes).map_err(|_|"sandbox-pipe-read")?;
    if bytes.len()>LIMIT{return Err("sandbox-pipe-output-limit");}
    Ok(bytes)
}
pub(super) fn capture(exe:&Path,dir:&Path,args:&[&std::ffi::OsStr],
    profile:&Profile,sid:&str,cache:Option<&Path>,omitted:Option<HANDLE>)->Result<Capture>{
    let pipes=Pipes::new()?;
    let handles=pipes.child_handles();
    let job=super::super::probe::Job::new()?;
    let process=launch_command(exe,dir,args,profile,ConsoleMode::Detached,cache,Some(&handles))?;
    verify_container(process.process.as_raw_handle(),sid)?;
    attest_handles(process.process.as_raw_handle(),&handles,omitted)?;
    let (input,stdout,stderr)=pipes.into_parent();
    // Diagnostics are fixed code, require EOF, and accept no caller input.
    drop(input);
    let reader=thread::spawn(move||collect(stdout));
    let errors=thread::spawn(move||collect(stderr));
    let exit=wait_contained(process,&job,sid);
    drop(job);
    // Reap the child before joining bounded readers. No raw child content
    // reaches application logs; only the research reporter below may emit
    // scrubbed diagnostics from pinned Deno's fixed original control.
    let stdout=reader.join().map_err(|_|"sandbox-pipe-reader")?;
    let stderr=errors.join().map_err(|_|"sandbox-pipe-stderr")?;
    Ok(Capture{exit:exit?,stdout:stdout?,stderr:stderr?})
}

pub(super) struct Duplex{
    pub(super) process:Process,
    pub(super) job:super::super::probe::Job,
    pub(super) input:fs::File,
    pub(super) output:fs::File,
    pub(super) stderr:fs::File,
}
pub(super) fn spawn_duplex(exe:&Path,dir:&Path,args:&[&std::ffi::OsStr],
    profile:&Profile,sid:&str,cache:&Path)->Result<Duplex>{
    let pipes=Pipes::new()?;
    let handles=pipes.child_handles();
    let job=super::super::probe::Job::new()?;
    let process=launch_command(exe,dir,args,profile,ConsoleMode::Detached,Some(cache),Some(&handles))?;
    verify_container(process.process.as_raw_handle(),sid)?;
    attest_handles(process.process.as_raw_handle(),&handles,None)?;
    let (input,output,stderr)=pipes.into_parent();
    // Fixed bootstrap waits on the first bounded frame. Source is sent
    // only by the supervisor after this exact-token/Job resume succeeds.
    resume_contained(&process,&job,sid)?;
    Ok(Duplex{process,job,input,output,stderr})
}

pub(super) fn child(args:&[std::ffi::OsString])->i32{
    if args.len()!=1{return 81;}
    let Some(sid)=args[0].to_str()else{return 82;};
    if verify_container(unsafe{GetCurrentProcess()},sid).is_err(){return 83;}
    // Only valid stdio operations happen in the child; the parent already
    // attested the three inherited and the omitted sentinel objects.
    let mut byte=[0u8;1];
    if !matches!(io::stdin().read(&mut byte),Ok(0)){return 86;}
    if io::stdout().write_all(b"synthetic stdout").and_then(|_|io::stdout().flush()).is_err(){return 87;}
    if io::stderr().write_all(b"synthetic stderr").and_then(|_|io::stderr().flush()).is_err(){return 88;}
    53
}
pub(super) fn native_control(dir:&Path,profile:&Profile,sid:&str)->Result<()>{
    let exe=dir.join("synthetic-pipe-probe.exe");
    stage(&env::current_exe().map_err(|_|"sandbox-self")?,&exe)?;
    // Both ends are inheritable, but neither is in the explicit handle
    // list. The parent checks the actual suspended child handle table.
    let (sentinel,_unused)=pipe_pair()?;
    if !inheritable(sentinel.as_raw_handle())?{return Err("sandbox-pipe-sentinel-control");}
    let args=[exe.as_os_str(),std::ffi::OsStr::new("--sandbox-pipe-child"),std::ffi::OsStr::new(sid)];
    let result=capture(&exe,dir,&args,profile,sid,None,Some(sentinel.as_raw_handle()))?;
    if !inheritable(sentinel.as_raw_handle())?{return Err("sandbox-pipe-sentinel-control");}
    println!("Native exact standard-handle fixture exit {}",result.exit);
    if result.exit!=53||result.stdout.as_slice()!=b"synthetic stdout"||result.stderr.as_slice()!=b"synthetic stderr"{
        return Err("sandbox-pipe-allowlist");
    }
    println!("PASS isolated stdin EOF, stdout, stderr and omitted inheritable handle");
    Ok(())
}

// Research diagnostic only. Report an exact bounded error where possible,
// but remove known runner paths, nonprinting characters and any remaining
// path-bearing or URL-bearing lines. No provider/user data is ever supplied.
fn scrub(text:&str,roots:&Roots,runtime:&Path)->String{
    let mut safe=text.replace('\\',"/");
    let mut paths=vec![roots.accessible.clone(),roots.private.clone(),env::temp_dir()];
    if let Some(parent)=runtime.parent(){paths.push(parent.to_path_buf());}
    for key in ["LOCALAPPDATA","SystemRoot","USERPROFILE"]{
        if let Some(path)=env::var_os(key){if !path.is_empty(){paths.push(PathBuf::from(path));}}
    }
    // Longest paths first so replacing a parent does not strand a suffix.
    paths.sort_by_key(|path|std::cmp::Reverse(path.as_os_str().len()));
    for path in paths{
        let needle=path.to_string_lossy().replace('\\',"/");
        if needle.len()<4{continue;}
        loop{
            let Some(at)=safe.to_ascii_lowercase().find(&needle.to_ascii_lowercase())else{break;};
            safe.replace_range(at..at+needle.len(),"<fixture-path>");
        }
    }
    safe
}
pub(super) fn report(label:&str,capture:&Capture,roots:&Roots,runtime:&Path){
    println!("Confined Deno {label} exit {} ({:#010x}); stdout {} bytes; stderr {} bytes",
        capture.exit,capture.exit,capture.stdout.len(),capture.stderr.len());
    if capture.stderr.is_empty(){return;}
    let text=String::from_utf8_lossy(&capture.stderr);
    let lower=text.to_ascii_lowercase();
    for (needle,stage) in [
        ("access is denied","access denied"),("permission denied","permission denied"),
        ("os error 5","Win32 access denied"),("os error 6","Win32 invalid handle"),
        ("cannot find","missing path or resource"),("cache","cache"),
        ("failed to initialize","initialization"),("module not found","module not found"),
        ("unexpected argument","CLI argument"),("invalid handle","invalid handle"),
        ("notcapable","Deno permission"),
    ]{
        if lower.contains(needle){println!("Deno diagnostic class: {stage}");}
    }
    let safe=scrub(&text,roots,runtime);
    for line in safe.lines().take(8){
        // Never emit remaining absolute paths, URLs or arbitrary SID text.
        if line.contains(":/")||line.contains("//")||line.contains("S-1-"){
            println!("Deno diagnostic: [path-bearing line omitted]");continue;
        }
        let clean:String=line.chars().filter(|c|!c.is_control()).take(320).collect();
        if !clean.is_empty(){println!("Deno diagnostic: {clean}");}
    }
}
