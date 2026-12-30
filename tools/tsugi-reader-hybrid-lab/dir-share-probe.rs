use std::{fs::OpenOptions,os::windows::fs::OpenOptionsExt,path::Path};
fn open(path:&Path,access:u32,share:u32)->std::io::Result<std::fs::File>{
    OpenOptions::new().access_mode(access).share_mode(share).custom_flags(0x02200000).open(path)
}
fn main(){
    let root=std::env::temp_dir().join(format!("tsugi-dir-share-probe-{}",std::process::id()));
    std::fs::create_dir(&root).unwrap();
    for access in [0x80,0x81,0x80000000]{
        let pin=open(&root,access,3).unwrap();
        let delete=open(&root,0x10000,7);
        println!("PIN_ACCESS=0x{access:x} DELETE_OPEN_BLOCKED={} ERROR={:?}",delete.is_err(),delete.as_ref().err().and_then(|e|e.raw_os_error()));
        drop(delete);drop(pin);
        assert!(open(&root,0x10000,7).is_ok());
    }
    let pin=open(&root,0x81,3).unwrap();let probe=open(&root,0x10000,7);
    assert_eq!(probe.unwrap_err().raw_os_error(),Some(32));drop(pin);
    std::fs::remove_dir(root).unwrap();
    println!("DIR_LIST_READ_EXACT_SHARE_DENY_DELETE_OK");
}