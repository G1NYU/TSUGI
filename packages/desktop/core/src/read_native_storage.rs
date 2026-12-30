//! User-scope private Reader storage pins. Windows is the production target;
//! the Unix branch is only a disposable lab filesystem implementation.
use super::Result;
use std::{fs::{self,File,OpenOptions},path::{Component,Path,PathBuf}};

pub(crate) struct RootPin {path:PathBuf,_directories:Vec<File>}
impl RootPin {pub(crate) fn path(&self)->&Path {&self.path}}
fn ordinary(meta:&fs::Metadata,dir:bool)->bool{
    if meta.file_type().is_symlink()||meta.is_dir()!=dir||(!dir&&!meta.is_file()){return false;}
    #[cfg(windows)] {use std::os::windows::fs::MetadataExt;if meta.file_attributes()&0x400!=0{return false;}}
    true
}
pub(crate) fn pin_root(path:&Path)->Result<RootPin>{
    if !path.is_absolute()||path.components().any(|c|matches!(c,Component::CurDir|Component::ParentDir)){
        return Err("Reader storage must use an absolute ordinary directory.");
    }
    #[cfg(windows)]{
        use std::{os::windows::fs::OpenOptionsExt,path::Prefix};
        if !matches!(path.components().next(),Some(Component::Prefix(p)) if matches!(p.kind(),Prefix::Disk(_)|Prefix::VerbatimDisk(_))){
            return Err("Reader storage must use a local drive.");
        }
        let mut dirs=Vec::new();
        let ancestry=path.ancestors().filter(|p|p.has_root()).collect::<Vec<_>>();
        for p in ancestry.into_iter().rev(){
            // Hold each exact directory without FILE_SHARE_DELETE so no ancestor can be replaced.
            let f=OpenOptions::new().access_mode(0x81).share_mode(3).custom_flags(0x0220_0000).open(p)
                .map_err(|_|"Reader storage directory unavailable.")?;
            if !ordinary(&f.metadata().map_err(|_|"Reader storage directory unavailable.")?,true){
                return Err("Reader storage directory is redirected.");
            }
            dirs.push(f);
        }
        if dirs.is_empty(){return Err("Reader storage directory unavailable.");}
        Ok(RootPin{path:path.to_path_buf(),_directories:dirs})
    }
    #[cfg(not(windows))]{
        let mut dirs=Vec::new();
        let ancestry=path.ancestors().collect::<Vec<_>>();
        for p in ancestry.into_iter().rev(){
            if !ordinary(&fs::symlink_metadata(p).map_err(|_|"Reader storage directory unavailable.")?,true){
                return Err("Reader storage directory is redirected.");
            }
            dirs.push(File::open(p).map_err(|_|"Reader storage directory unavailable.")?);
        }
        Ok(RootPin{path:path.to_path_buf(),_directories:dirs})
    }
}
fn check_existing(path:&Path)->Result<()>{
    match fs::symlink_metadata(path){
        Ok(m) if ordinary(&m,false)=>Ok(()),
        Ok(_)=>Err("Reader storage file is redirected."),
        Err(e) if e.kind()==std::io::ErrorKind::NotFound=>Ok(()),
        Err(_)=>Err("Reader storage file unavailable."),
    }
}
pub(crate) struct ProfileLock{_root:RootPin,_lock:File,db_pin:Option<File>,private:bool}
impl ProfileLock{
    pub(crate) fn acquire(path:&Path,private:bool)->Result<Self>{
        let root=pin_root(path.parent().ok_or("Reader storage path unavailable.")?)?;
        let name=path.file_name().and_then(|n|n.to_str()).ok_or("Invalid Reader storage filename.")?;
        if name.is_empty()||name.contains(':')||name.ends_with('.')||name.ends_with(' '){return Err("Invalid Reader storage filename.");}
        let lock=root.path.join(format!("{name}.lock"));check_existing(&lock)?;
        let mut options=OpenOptions::new();
        options.read(true).write(true).create(true).truncate(false);
        #[cfg(windows)] {use std::os::windows::fs::OpenOptionsExt; options.share_mode(0).custom_flags(0x0020_0000);}
        let lock=options.open(lock).map_err(|_|"Reader metadata is already open or unavailable.")?;
        if !ordinary(&lock.metadata().map_err(|_|"Reader metadata lock unavailable.")?,false){return Err("Reader metadata lock redirected.");}
        verify_file_handle(&lock,private)?;
        lock.try_lock().map_err(|_|"Reader metadata is already open.")?;
        // Never reinterpret WAL/SHM sidecars: this store uses rollback journals only.
        for suffix in ["-wal","-shm"]{
            match fs::symlink_metadata(root.path.join(format!("{name}{suffix}"))){
                Err(e) if e.kind()==std::io::ErrorKind::NotFound=>{},
                _=>return Err("Unexpected Reader metadata sidecar; no files were changed."),
            }
        }
        let journal=root.path.join(format!("{name}-journal"));
        check_existing(&journal)?;
        if journal.exists(){let f=db_file(&journal,private)?;drop(f);} // allow SQLite's own crash recovery
        check_existing(path)?;
        let db_pin=if path.exists(){let mut f=db_file(path,private)?;verify_db_header(&mut f)?;Some(f)}else{
            if journal.exists(){return Err("Unexpected Reader recovery journal; no database was created.");}
            None
        };
        Ok(Self{_root:root,_lock:lock,db_pin,private})
    }
    pub(crate) fn bind_db(&mut self,path:&Path)->Result<()> {
        if self.db_pin.is_none(){self.db_pin=Some(db_file(path,self.private)?);}
        verify_file_handle(self.db_pin.as_ref().ok_or("Reader metadata pin unavailable.")?,self.private)
    }
}
/// Refuse foreign existing DBs before SQLite is allowed to recover any journal.
fn verify_db_header(file:&mut File)->Result<()> {
    use std::io::{Read,Seek};
    let mut h=[0u8;100];
    file.rewind().and_then(|_|file.read_exact(&mut h)).map_err(|_|"Unrecognized existing Reader database header.")?;
    file.rewind().map_err(|_|"Reader database header unavailable.")?;
    if &h[..16]!=b"SQLite format 3\0"||h[18]!=1||h[19]!=1
        ||u32::from_be_bytes(h[60..64].try_into().unwrap())!=1
        ||u32::from_be_bytes(h[68..72].try_into().unwrap())!=0x54535547 {
        return Err("Unrecognized existing Reader database header; no recovery attempted.");
    }
    Ok(())
}
/// Main SQLite file must allow SQLite's own writes but deny deletion/rename.
fn db_file(path:&Path,private:bool)->Result<File>{
    check_existing(path)?;
    let mut options=OpenOptions::new();options.read(true);
    #[cfg(windows)] {use std::os::windows::fs::OpenOptionsExt; options.share_mode(3).custom_flags(0x0020_0000);}
    let f=options.open(path).map_err(|_|"Reader metadata file unavailable.")?;
    verify_file_handle(&f,private)?;Ok(f)
}
pub(crate) fn verify_file_handle(f:&File,private:bool)->Result<()>{
    if !ordinary(&f.metadata().map_err(|_|"Reader storage file unavailable.")?,false){return Err("Reader storage file redirected.");}
    #[cfg(windows)] if links(f)?!=1{return Err("Reader storage file has unexpected hard links.");}
    #[cfg(all(windows,feature="native-reader-experiment"))] if private {
        crate::read_runtime::private_storage::CurrentUser::get()?.verify_descendant_handle(f,false)?;
    }
    #[cfg(not(all(windows,feature="native-reader-experiment")))] let _=private;
    Ok(())
}
pub(crate) fn pinned_file(path:&Path,rename:bool,private:bool)->Result<File>{
    check_existing(path)?;
    let mut options=OpenOptions::new();options.read(true);
    #[cfg(windows)] {use std::os::windows::fs::OpenOptionsExt;
        // Exact no-follow read handle. Only publication needs DELETE access;
        // deny all other writers/deleters for the handle's lifetime.
        options.share_mode(1).custom_flags(0x0020_0000);
        if rename{options.access_mode(0x8000_0000|0x0001_0000);}
    }
    #[cfg(not(windows))] let _=rename;
    let file=options.open(path).map_err(|_|"Reader archive unavailable.")?;
    verify_file_handle(&file,private)?;
    Ok(file)
}
#[cfg(windows)]
fn links(file:&File)->Result<u32>{
    use std::{ffi::c_void,os::windows::io::AsRawHandle};
    #[repr(C)] struct Time{low:u32,high:u32}
    #[repr(C)] struct Info{attributes:u32,created:Time,accessed:Time,written:Time,volume:u32,high:u32,low:u32,links:u32,index_high:u32,index_low:u32}
    #[link(name="kernel32")]
    unsafe extern "system" {fn GetFileInformationByHandle(handle:*mut c_void,info:*mut Info)->i32;}
    // SAFETY: fields are plain u32s; handle is borrowed and output points to live aligned memory.
    let mut i:Info=unsafe{std::mem::zeroed()};
    if unsafe{GetFileInformationByHandle(file.as_raw_handle(),&mut i)}==0{return Err("Reader archive identity unavailable.");}
    Ok(i.links)
}
#[cfg(windows)]
pub(crate) fn publish_pinned(file:&File,destination:&Path)->Result<()>{
    use std::{ffi::c_void,os::windows::{ffi::OsStrExt,io::AsRawHandle},mem};
    #[repr(C)] struct RenameInfo{replace:u32,root:*mut c_void,name_len:u32,name:[u16;1]}
    #[link(name="kernel32")]
    unsafe extern "system" {fn SetFileInformationByHandle(handle:*mut c_void,class:u32,info:*mut c_void,len:u32)->i32;}
    let wide:Vec<u16>=destination.as_os_str().encode_wide().collect();
    if wide.is_empty()||wide.len()>32766||wide.contains(&0){return Err("Invalid Reader archive publication path.");}
    let name_offset=mem::offset_of!(RenameInfo,name);
    let len=name_offset+wide.len()*2+2;
    let mut backing=vec![0usize;len.div_ceil(mem::size_of::<usize>())];
    let ptr=backing.as_mut_ptr().cast::<RenameInfo>();
    // SAFETY: usize allocation aligns the C struct; enough zeroed storage for
    // fixed fields, path and terminator; no replacement, exact held source handle.
    unsafe{
        (*ptr).replace=0;(*ptr).root=std::ptr::null_mut();(*ptr).name_len=(wide.len()*2) as u32;
        std::ptr::copy_nonoverlapping(wide.as_ptr(),backing.as_mut_ptr().cast::<u8>().add(name_offset).cast::<u16>(),wide.len());
        if SetFileInformationByHandle(file.as_raw_handle(),3,ptr.cast(),len as u32)==0{return Err("Reader archive publication failed without replacing files.");}
    }
    Ok(())
}

#[cfg(all(windows,feature="native-reader"))]
pub(crate) fn delete_pinned(file:&File)->Result<()>{
    use std::{ffi::c_void,os::windows::io::AsRawHandle};
    #[link(name="kernel32")]
    unsafe extern "system" {fn SetFileInformationByHandle(handle:*mut c_void,class:u32,info:*mut c_void,len:u32)->i32;}
    // FILE_DISPOSITION_INFO contains one BOOLEAN. DELETE access and sharing
    // were established by pinned_file; this marks only the held exact file.
    let mut delete=1u8;
    if unsafe{SetFileInformationByHandle(file.as_raw_handle(),4,(&mut delete as *mut u8).cast(),1)}==0{
        return Err("Reader archive could not be removed.");
    }
    Ok(())
}

#[cfg(all(test,windows))]
mod tests{
    use super::*;
    #[test]
    fn exact_windows_ancestry_and_no_clobber_file_identity(){
        let dir=super::super::tests::TestDir::new();
        let actual=dir.path().join("actual");fs::create_dir(&actual).unwrap();
        fs::create_dir(actual.join("nested")).unwrap();
        let alias=dir.path().join("junction");
        let p=std::process::Command::new("cmd").arg("/C").arg("mklink").arg("/J").arg(&alias).arg(&actual).status().unwrap();
        assert!(p.success());
        assert!(pin_root(&alias.join("nested")).is_err());
        fs::remove_dir(&alias).unwrap();
        // A metadata-only READ_ATTRIBUTES handle is insufficient: use real
        // directory LIST access and verify both directions of the share gate.
        use std::os::windows::fs::OpenOptionsExt;
        let delete_open=|path:&Path|OpenOptions::new().access_mode(0x0001_0000)
            .share_mode(7).custom_flags(0x0220_0000).open(path);
        let nested=actual.join("nested");
        for path in [&actual,&nested] {
            let pre=delete_open(path).unwrap();
            assert!(pin_root(&nested).is_err());
            drop(pre);
        }
        let pins=pin_root(&nested).unwrap();
        for path in [&actual,&nested] {
            assert_eq!(delete_open(path).unwrap_err().raw_os_error(),Some(32));
        }
        let stage=pins.path().join(".stage.bin");let dest=pins.path().join("dest.bin");
        fs::write(&stage,b"exact fixture").unwrap();fs::write(&dest,b"unknown keep").unwrap();
        let f=pinned_file(&stage,true,false).unwrap();
        assert!(fs::write(&stage,b"mutated").is_err());
        assert!(fs::rename(&stage,actual.join("raced.bin")).is_err());
        assert!(publish_pinned(&f,&dest).is_err());
        assert_eq!(fs::read(&dest).unwrap(),b"unknown keep");
        let fresh=nested.join("verified.bin");
        publish_pinned(&f,&fresh).unwrap();
        drop(f);
        assert!(!stage.exists());
        assert_eq!(fs::read(&fresh).unwrap(),b"exact fixture");
        let link=nested.join("unexpected-hardlink.bin");fs::hard_link(&fresh,&link).unwrap();
        assert!(pinned_file(&fresh,false,false).is_err());
        assert_eq!(fs::read(&link).unwrap(),b"exact fixture");
    }
}
