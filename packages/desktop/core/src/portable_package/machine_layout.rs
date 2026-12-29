//! Machine-wide installation admission. The Windows known folder is the
//! only initial anchor; renderer paths, environment variables, HKCU values
//! and arbitrary custom install paths cannot select an elevated root.
use super::{Result,hex,safe_component};
use super::machine_storage::{MachineStorage,StorageScope,protected_install_pin};
use super::version_layout::{VersionedInstallation,LAUNCHER};
use std::{ffi::c_void,fs::{self,File,OpenOptions},io::Read,
    os::windows::{ffi::{OsStrExt,OsStringExt},fs::OpenOptionsExt,io::AsRawHandle},
    path::{Path,PathBuf,Component,Prefix},ptr::null_mut};
use windows_sys::Win32::System::Registry::{RegGetValueW,HKEY_LOCAL_MACHINE,RRF_RT_REG_SZ};

pub const MACHINE_MARKER:&str=".tsugi-versioned-machine";
pub const MACHINE_MARKER_BYTES:&[u8]=b"TSUGI-VERSIONED-MACHINE-1\n";
pub const MACHINE_GATE:&str=".tsugi-machine-gate";
pub const MACHINE_STATE_DIR:&str=".tsugi-machine-versions";
pub const MACHINE_CACHE_DIR:&str=".tsugi-machine-cache";
pub const MACHINE_UPDATER:&str="TsugiMachineUpdater.exe";
const INSTALL_KEY:&str=r"Software\Microsoft\Windows\CurrentVersion\Uninstall\G1NYU.TSUGI.Windows_is1";
const INVALID:&str="Machine installation protection or registration is invalid.";
const OPEN_REPARSE_POINT:u32=0x0020_0000;
#[link(name="kernel32")]
unsafe extern "system"{
    fn GetFinalPathNameByHandleW(file:*mut c_void,path:*mut u16,size:u32,flags:u32)->u32;
}

#[repr(C)]
struct Guid { d1:u32,d2:u16,d3:u16,d4:[u8;8] }
const PROGRAM_FILES_X64:Guid=Guid{d1:0x6d809377,d2:0x6af0,d3:0x444b,d4:[0x89,0x57,0xa3,0x77,0x3f,0x02,0x20,0x0e]};
#[link(name="shell32")]
unsafe extern "system" {
    fn SHGetKnownFolderPath(folder:*const Guid,flags:u32,token:*mut c_void,path:*mut *mut u16)->i32;
}
#[link(name="ole32")]
unsafe extern "system" { fn CoTaskMemFree(memory:*mut c_void); }
struct FolderAllocation(*mut u16);
impl Drop for FolderAllocation {fn drop(&mut self){if !self.0.is_null(){unsafe{CoTaskMemFree(self.0.cast())}}}}

pub fn canonical_root()->Result<PathBuf>{
    let mut raw=null_mut();
    let code=unsafe{SHGetKnownFolderPath(&PROGRAM_FILES_X64,0,null_mut(),&mut raw)};
    let _memory=FolderAllocation(raw);
    if code<0||raw.is_null(){return Err(INVALID)}
    let mut n=0;
    while n<32768&&unsafe{*raw.add(n)}!=0{n+=1;}
    if n==0||n==32768{return Err(INVALID)}
    let folder=PathBuf::from(std::ffi::OsString::from_wide(unsafe{std::slice::from_raw_parts(raw,n)}));
    if !folder.is_absolute(){return Err(INVALID)}
    Ok(folder.join("TSUGI"))
}
fn wide(s:&std::ffi::OsStr)->Vec<u16>{s.encode_wide().chain([0]).collect()}
fn registry_location()->Result<Option<PathBuf>>{
    let key=wide(std::ffi::OsStr::new(INSTALL_KEY));
    let name=wide(std::ffi::OsStr::new("InstallLocation"));
    let mut buffer=vec![0u16;32768];let mut bytes=(buffer.len()*2) as u32;
    let status=unsafe{RegGetValueW(HKEY_LOCAL_MACHINE,key.as_ptr(),name.as_ptr(),
        RRF_RT_REG_SZ|0x0001_0000,null_mut(),buffer.as_mut_ptr().cast(),&mut bytes)};
    if status==2{return Ok(None)}
    if status!=0||bytes<2||bytes as usize>buffer.len()*2||bytes%2!=0{return Err(INVALID)}
    let units=&buffer[..bytes as usize/2];
    let end=units.iter().position(|v|*v==0).ok_or(INVALID)?;
    if end==0||units[end..].iter().any(|v|*v!=0){return Err(INVALID)}
    Ok(Some(PathBuf::from(std::ffi::OsString::from_wide(&units[..end]))))
}
pub fn same_path(a:&Path,b:&Path)->bool{
    match(a.canonicalize(),b.canonicalize()){
        (Ok(a),Ok(b))=>a.as_os_str().to_string_lossy().eq_ignore_ascii_case(&b.as_os_str().to_string_lossy()),
        _=>false,
    }
}
/// Hold every local ancestor with no delete sharing and verify actual
/// protected owner/effective ACL. The volume root may allow creation of
/// unrelated sibling folder names, but never deletion/replacement of the
/// Program Files anchor or security-descriptor changes.
fn pin_ancestors(path:&Path)->Result<Vec<File>>{
    let absolute=std::path::absolute(path).map_err(|_|INVALID)?;
    let mut pins=Vec::new();let mut current=PathBuf::new();
    for component in absolute.components(){
        match component {
            Component::Prefix(prefix) if matches!(prefix.kind(),Prefix::Disk(_)|Prefix::VerbatimDisk(_))=>{
                current.push(component.as_os_str());continue
            },
            Component::RootDir=>current.push(component.as_os_str()),
            Component::Normal(name) if name.to_str().is_some_and(safe_component)=>current.push(name),
            _=>return Err(INVALID),
        }
        let volume_root=pins.is_empty();
        pins.push(protected_install_pin(&current,true,volume_root)?);
    }
    if pins.is_empty()||current!=absolute{return Err(INVALID)}
    Ok(pins)
}
fn read_pin(root:&Path,name:&str,limit:usize,expected:Option<&[u8]>)->Result<(File,Vec<u8>)>{
    if !safe_component(name){return Err(INVALID)}
    let mut pin=OpenOptions::new().read(true).share_mode(1).custom_flags(OPEN_REPARSE_POINT)
        .open(root.join(name)).map_err(|_|INVALID)?;
    super::machine_storage::verify_protected_install_handle(&pin,false,false)?;
    let mut bytes=Vec::new();
    (&mut pin).take(limit as u64+1).read_to_end(&mut bytes).map_err(|_|INVALID)?;
    if bytes.len()>limit||expected.is_some_and(|value|value!=bytes){return Err(INVALID)}
    Ok((pin,bytes))
}
fn verify_tree(root:&Path,count:&mut usize,depth:u8)->Result<()>{
    if depth>32{return Err(INVALID)}
    let _pin=protected_install_pin(root,true,false)?;
    for item in fs::read_dir(root).map_err(|_|INVALID)?{
        let item=item.map_err(|_|INVALID)?;
        let name=item.file_name();
        if !name.to_str().is_some_and(safe_component){return Err(INVALID)}
        *count+=1;if *count>20000{return Err(INVALID)}
        let metadata=fs::symlink_metadata(item.path()).map_err(|_|INVALID)?;
        if metadata.is_dir(){verify_tree(&item.path(),count,depth+1)?}
        else {let _file=protected_install_pin(&item.path(),false,false)?;}
    }
    Ok(())
}
/// Existing root admission, without creating/adopting state.
fn verify_root_tree(root:&Path,strict_state:bool)->Result<Vec<File>>{
    let pins=pin_ancestors(root)?;
    let mut count=0usize;
    for item in fs::read_dir(root).map_err(|_|INVALID)?{
        let item=item.map_err(|_|INVALID)?;
        let name=item.file_name();
        let name=name.to_str().filter(|v|safe_component(v)).ok_or(INVALID)?;
        let path=item.path();
        if [MACHINE_STATE_DIR,MACHINE_CACHE_DIR].contains(&name){
            // Machine-owned directories are separately opened and
            // authenticated by exact state/cache inventory operations.
            if !strict_state{return Err(INVALID)}
            MachineStorage.verify(&path,true)?;
            continue
        }
        if name==MACHINE_GATE{
            MachineStorage.verify_descendant(&path,false)?;
            if fs::metadata(&path).map_err(|_|INVALID)?.len()!=0{return Err(INVALID)}
            continue
        }
        let meta=fs::symlink_metadata(&path).map_err(|_|INVALID)?;
        if meta.is_dir(){verify_tree(&path,&mut count,1)?}
        else {let _pin=protected_install_pin(&path,false,false)?;}
        count+=1;if count>20000{return Err(INVALID)}
    }
    Ok(pins)
}
fn exact_registered(root:&Path)->Result<()>{
    let registered=registry_location()?.ok_or(INVALID)?;
    if !same_path(&registered,root){return Err(INVALID)}
    Ok(())
}

/// Read-only first Setup check: canonical Program Files only; absent fresh
/// root is allowed, but an unregistered existing root is not adopted.
pub fn setup_preflight()->Result<()>{
    let root=canonical_root()?;
    let _anchor=pin_ancestors(root.parent().ok_or(INVALID)?)?;
    let registered=registry_location()?;
    match fs::symlink_metadata(&root){
        Err(e) if e.kind()==std::io::ErrorKind::NotFound&&registered.is_none()=>Ok(()),
        Ok(_) => {
            if registered.is_none(){
                // An interrupted fresh Setup may have created only its
                // exact protected root and gate. No payload or unknown
                // content can be adopted in this recovery exception.
                MachineStorage.verify(&root,true)?;
                let entries=fs::read_dir(&root).map_err(|_|INVALID)?
                    .collect::<std::io::Result<Vec<_>>>().map_err(|_|INVALID)?;
                if entries.len()>1||entries.first().is_some_and(|entry|entry.file_name()!=MACHINE_GATE){return Err(INVALID)}
                if !entries.is_empty(){
                    MachineStorage.verify_descendant(&root.join(MACHINE_GATE),false)?;
                    if fs::metadata(root.join(MACHINE_GATE)).map_err(|_|INVALID)?.len()!=0{return Err(INVALID)}
                }
                return Ok(())
            }
            exact_registered(&root)?;
            let marker=root.join(MACHINE_MARKER).exists();
            let _pins=verify_root_tree(&root,marker)?;
            if marker{let _=read_pin(&root,MACHINE_MARKER,MACHINE_MARKER_BYTES.len(),Some(MACHINE_MARKER_BYTES))?;}
            Ok(())
        },
        _=>Err(INVALID),
    }
}
/// Setup creates only the absent canonical root and the exact machine
/// gate. Existing canonical legacy roots must be independently secure.
pub fn setup_initialize()->Result<()>{
    setup_preflight()?;
    let root=canonical_root()?;
    let _anchor=pin_ancestors(root.parent().ok_or(INVALID)?)?;
    if !root.exists(){
        if !MachineStorage.create_root(&root)?{return Err(INVALID)}
        MachineStorage.verify(&root,true)?;
    }
    let _pins=verify_root_tree(&root,root.join(MACHINE_MARKER).exists())?;
    let gate=root.join(MACHINE_GATE);
    match MachineStorage.create_file(&gate,true,1|2){
        Ok(file)=>{file.sync_all().map_err(|_|INVALID)?;},
        Err(e) if e.kind()==std::io::ErrorKind::AlreadyExists=>{},
        Err(_)=>return Err(INVALID),
    }
    MachineStorage.verify_descendant(&gate,false)?;
    if fs::metadata(gate).map_err(|_|INVALID)?.len()!=0{return Err(INVALID)}
    Ok(())
}
/// All installed application instances retain this read-only shared gate.
/// A maintenance/update controller must prove the exclusive handoff before
/// changing selected state. Never grant the ordinary user write authority.
pub fn shared_gate(root:&Path)->Result<File>{
    if !same_path(root,&canonical_root()?){return Err(INVALID)}
    let file=OpenOptions::new().read(true).share_mode(1|2).custom_flags(OPEN_REPARSE_POINT)
        .open(root.join(MACHINE_GATE)).map_err(|_|INVALID)?;
    MachineStorage.verify_handle(&file,false,true)?;
    if file.metadata().map_err(|_|INVALID)?.len()!=0{return Err(INVALID)}
    Ok(file)
}
pub fn exclusive_gate(root:&Path)->Result<File>{
    if !same_path(root,&canonical_root()?){return Err(INVALID)}
    let file=OpenOptions::new().read(true).write(true).share_mode(0).custom_flags(OPEN_REPARSE_POINT)
        .open(root.join(MACHINE_GATE)).map_err(|_|"Another machine installation session or maintenance is active.")?;
    MachineStorage.verify_handle(&file,false,true)?;
    if file.metadata().map_err(|_|INVALID)?.len()!=0{return Err(INVALID)}
    Ok(file)
}
/// Only a duplicate of the actual elevated Setup parent's existing
/// writable gate handle authorizes maintenance. Sharing violation alone is
/// NOT evidence: a standard user may hold an exclusive read-only handle.
pub fn verify_maintenance_gate(root:&Path,file:&File)->Result<()>{
    if !same_path(root,&canonical_root()?){return Err(INVALID)}
    MachineStorage.verify_handle(file,false,true)?;
    if file.metadata().map_err(|_|INVALID)?.len()!=0{return Err(INVALID)}
    let mut buffer=vec![0u16;32768];
    let len=unsafe{GetFinalPathNameByHandleW(file.as_raw_handle(),buffer.as_mut_ptr(),buffer.len() as u32,0)} as usize;
    if len==0||len>=buffer.len(){return Err(INVALID)}
    let actual=PathBuf::from(std::ffi::OsString::from_wide(&buffer[..len]));
    let expected=root.join(MACHINE_GATE);
    // Compare canonical root with the fixed single filename. A held gate
    // may deny reopening by path, so canonicalize only its parent.
    if actual.file_name()!=expected.file_name()||!actual.parent().is_some_and(|p|same_path(p,root)){return Err(INVALID)}
    // FlushFileBuffers is a zero-byte mutation-free proof of a writable
    // handle. A standard read-only handle cannot satisfy it.
    file.sync_all().map_err(|_|INVALID)?;
    setup_gate_held(root)
}
fn setup_gate_held(root:&Path)->Result<()>{
    MachineStorage.verify_descendant(&root.join(MACHINE_GATE),false)?;
    match OpenOptions::new().read(true).share_mode(1|2).custom_flags(OPEN_REPARSE_POINT).open(root.join(MACHINE_GATE)){
        Err(e) if e.raw_os_error()==Some(32)=>Ok(()),
        _=>Err(INVALID)
    }
}
/// Renderer/runtime metadata separately establishes machine compatibility;
/// protocol 1's user-staged clients remain unaffected.
/// Secure machine-owned cache for the independent official download.
/// Every existing descendant is checked under its exact machine policy;
/// the elevated helper must also set its default token owner to BA before
/// the legacy transfer creates inherited objects inside this protected root.
pub fn prepare_cache_root(root:&Path)->Result<PathBuf>{
    if !same_path(root,&canonical_root()?){return Err(INVALID)}
    exact_registered(root)?;
    let _pins=pin_ancestors(root)?;
    let cache=root.join(MACHINE_CACHE_DIR);
    MachineStorage.create_root(&cache)?;
    MachineStorage.verify(&cache,true)?;
    fn children(path:&Path,depth:u8,count:&mut usize)->Result<()>{
        if depth>8{return Err(INVALID)}
        for entry in fs::read_dir(path).map_err(|_|INVALID)?{
            let entry=entry.map_err(|_|INVALID)?;
            if !entry.file_name().to_str().is_some_and(safe_component){return Err(INVALID)}
            *count+=1;if *count>4096{return Err(INVALID)}
            let path=entry.path();
            let directory=fs::symlink_metadata(&path).map_err(|_|INVALID)?.is_dir();
            MachineStorage.verify_descendant(&path,directory)?;
            if directory{children(&path,depth+1,count)?}
        }
        Ok(())
    }
    children(&cache,0,&mut 0)?;
    Ok(cache)
}

/// Retire only the exact machine-owned transfer cache hierarchy on
/// explicit uninstall. Unknown names, links, altered full ZIPs and
/// unavailable handles leave the cache untouched.
pub fn retire_cache(root:&Path)->Result<()>{
    use sha2::{Digest,Sha256};
    if !same_path(root,&canonical_root()?){return Err(INVALID)}
    exact_registered(root)?;
    let cache=root.join(MACHINE_CACHE_DIR);
    if !cache.exists(){return Ok(())}
    let _anchor=pin_ancestors(root)?;
    let policy=MachineStorage;
    let cache_pin=super::version_inventory::retirement_pin(&cache,true)?;
    policy.verify_handle(&cache_pin,true,false)?;
    let rows=fs::read_dir(&cache).map_err(|_|INVALID)?
        .collect::<std::io::Result<Vec<_>>>().map_err(|_|INVALID)?;
    if rows.is_empty(){return super::version_inventory::delete_pinned(cache_pin)}
    if rows.len()!=1||rows[0].file_name()!="tsugi-updates"{return Err(INVALID)}
    let update_dir=cache.join("tsugi-updates");
    let update_pin=super::version_inventory::retirement_pin(&update_dir,true)?;
    policy.verify_handle(&update_pin,true,true)?;
    let mut files=Vec::new();let mut directories=Vec::new();
    for row in fs::read_dir(&update_dir).map_err(|_|INVALID)?{
        let row=row.map_err(|_|INVALID)?;
        let name=row.file_name();
        let name=name.to_str().ok_or(INVALID)?;
        let (tag,digest)=name.strip_prefix("portable-").and_then(|v|v.rsplit_once('-')).ok_or(INVALID)?;
        if !crate::release_check::tag(tag)||!hex(digest,64){return Err(INVALID)}
        let directory=row.path();
        let pin=super::version_inventory::retirement_pin(&directory,true)?;
        policy.verify_handle(&pin,true,true)?;
        for entry in fs::read_dir(&directory).map_err(|_|INVALID)?{
            let entry=entry.map_err(|_|INVALID)?;
            let name=entry.file_name();
            let name=name.to_str().ok_or(INVALID)?;
            let path=entry.path();
            let mut file=super::version_inventory::retirement_pin(&path,false)?;
            policy.verify_handle(&file,false,true)?;
            let size=file.metadata().map_err(|_|INVALID)?.len();
            match name{
                "transfer.lock" if size==0=>{},
                "resume.json" if size<=64*1024=>{},
                "portable.part" if size<=2*1024*1024*1024=>{},
                "Tsugi-windows-x64.zip" if size>0&&size<=2*1024*1024*1024=>{
                    let mut hasher=Sha256::new();let mut buffer=[0u8;64*1024];
                    loop{let n=file.read(&mut buffer).map_err(|_|INVALID)?;if n==0{break}hasher.update(&buffer[..n]);}
                    if format!("{:x}",hasher.finalize())!=digest{return Err(INVALID)}
                },
                _=>return Err(INVALID)
            }
            files.push(file);
            if files.len()>4096{return Err(INVALID)}
        }
        directories.push(pin);
        if directories.len()>1024{return Err(INVALID)}
    }
    for file in files{super::version_inventory::delete_pinned(file)?;}
    for dir in directories{super::version_inventory::delete_pinned(dir)?;}
    super::version_inventory::delete_pinned(update_pin)?;
    super::version_inventory::delete_pinned(cache_pin)
}

/// A live privileged writer with a pending journal blocks normal launch.
/// An abandoned trial without any writer cannot promote itself and ordinary
/// startup can still select the previous committed payload.
pub fn pending_writer(root:&Path)->Result<bool>{
    let lock=root.join(MACHINE_STATE_DIR).join("version-transaction.lock");
    MachineStorage.verify_descendant(&lock,false)?;
    match OpenOptions::new().read(true).share_mode(0).custom_flags(OPEN_REPARSE_POINT).open(lock){
        Ok(_)=>Ok(false),
        Err(e) if e.raw_os_error()==Some(32)=>Ok(true),
        _=>Err(INVALID),
    }
}
pub fn machine_protocol(root:&Path)->Option<u64>{
    let (_,bytes)=read_pin(root,"BUILD-INFO.json",64*1024,None).ok()?;
    let value:serde_json::Value=serde_json::from_slice(&bytes).ok()?;
    value["machine_launcher_protocol"].as_u64()
}
/// Recognize a package root only if derived from the running executable's
/// fixed legacy or exact machine-stage layout, never a renderer path.
pub fn locate(package_root:&Path)->Option<PathBuf>{
    let root=canonical_root().ok()?;
    let direct=same_path(package_root,&root);
    let staged=package_root.file_name().and_then(|v|v.to_str())
        .and_then(|v|v.strip_prefix("tsugi-package-stage-")).is_some_and(|n|hex(n,32))&&
        package_root.parent().is_some_and(|v|v.file_name().and_then(|v|v.to_str())==Some(MACHINE_STATE_DIR)
        &&v.parent().is_some_and(|v|same_path(v,&root)));
    if !direct&&!staged{return None}
    exact_registered(&root).ok()?;
    read_pin(&root,MACHINE_MARKER,MACHINE_MARKER_BYTES.len(),Some(MACHINE_MARKER_BYTES)).ok()?;
    Some(root)
}
/// Read-only launch or privileged writer. This never trusts a per-user
/// registry path. An orphaned pending trial is never ordinary selection.
pub fn open(writable:bool,initialize:bool)->Result<VersionedInstallation>{
    open_inner(writable,initialize,true)
}
/// Valid only after established protected Setup/initial controller
/// admission, while holding the machine shared/exclusive gate. No ordinary
/// process can modify the admitted directory tree. Avoid rewalking the
/// complete legacy payload after the old window has closed.
pub fn open_fast(writable:bool)->Result<VersionedInstallation>{
    open_inner(writable,false,false)
}
fn open_inner(writable:bool,initialize:bool,full:bool)->Result<VersionedInstallation>{
    let root=canonical_root()?;
    exact_registered(&root)?;
    let mut pins=if full{verify_root_tree(&root,true)?}else{
        let mut pins=pin_ancestors(&root)?;
        MachineStorage.verify_descendant(&root.join(MACHINE_GATE),false)?;
        MachineStorage.verify(&root.join(MACHINE_STATE_DIR),true)?;
        pins.push(protected_install_pin(&root.join("current"),true,false)?);
        pins.push(protected_install_pin(&root.join("current").join("Tsugi.exe"),false,false)?);
        pins
    };
    pins.push(read_pin(&root,MACHINE_MARKER,MACHINE_MARKER_BYTES.len(),Some(MACHINE_MARKER_BYTES))?.0);
    pins.push(read_pin(&root,".tsugi-installed",32,Some(b"TSUGI-INSTALLATION-1\n"))?.0);
    pins.push(protected_install_pin(&root.join(LAUNCHER),false,false)?);
    pins.push(protected_install_pin(&root.join(MACHINE_UPDATER),false,false)?);
    let (build,bytes)=read_pin(&root,"BUILD-INFO.json",64*1024,None)?;
    let value:serde_json::Value=serde_json::from_slice(&bytes).map_err(|_|INVALID)?;
    if value["machine_launcher_protocol"]!=1||value["launcher_protocol"]!=1||
        root.join(".portable").exists()||root.join(super::version_layout::MARKER).exists(){return Err(INVALID)}
    pins.push(build);
    let legacy_commit=crate::release_check::local_identity(&root).1.ok_or(INVALID)?;
    VersionedInstallation::open_scoped(root,legacy_commit,pins,StorageScope::Machine,writable,initialize)
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    #[ignore="requires dedicated, actually elevated disposable Windows runner without TSUGI install"]
    fn machine_canonical_root_gate_creation_and_readonly_preflight(){
        let root=canonical_root().unwrap();
        assert!(!root.exists()&&registry_location().unwrap().is_none(),"dedicated pristine runner");
        setup_preflight().unwrap();
        setup_initialize().unwrap();
        MachineStorage.verify(&root,true).unwrap();
        setup_preflight().unwrap(); // safe interrupted-fresh retry
        let gate=shared_gate(&root).unwrap();
        assert!(exclusive_gate(&root).is_err());
        assert!(verify_maintenance_gate(&root,&gate).is_err());
        drop(gate);
        let gate=exclusive_gate(&root).unwrap();
        verify_maintenance_gate(&root,&gate).unwrap();
        drop(gate);
        // Inno also retains DELETE on this same handle for exact disposal.
        let setup=OpenOptions::new().access_mode(0xc0010000).share_mode(0)
            .custom_flags(OPEN_REPARSE_POINT).open(root.join(MACHINE_GATE)).unwrap();
        verify_maintenance_gate(&root,&setup).unwrap();
        verify_root_tree(&root,false).unwrap();
        drop(setup);
        assert!(setup_gate_held(&root).is_err());
        std::fs::remove_file(root.join(MACHINE_GATE)).unwrap();
        std::fs::remove_dir(root).unwrap();
    }
}
