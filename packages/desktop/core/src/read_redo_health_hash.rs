//! Optional local-observation identity. No timestamp or provider reachability is invented.
use sha2::{Digest,Sha256};
use std::{io::Read,sync::atomic::{AtomicBool,Ordering}};
const MAX_EXE:u64=256*1024*1024;
pub(crate) fn fingerprint(mut exe:impl Read,exe_len:u64,manifest:&str,stopped:&AtomicBool)->Option<String>{
    if stopped.load(Ordering::Acquire)||manifest.len()>64*1024||exe_len==0||exe_len>MAX_EXE{return None}
    let mut hash=Sha256::new();hash.update(b"tsugi-redo-health-v1\0");hash.update((manifest.len() as u64).to_le_bytes());hash.update(manifest.as_bytes());hash.update(exe_len.to_le_bytes());
    let mut remaining=exe_len;let mut buffer=[0;64*1024];
    while remaining>0{if stopped.load(Ordering::Acquire){return None}let n=remaining.min(buffer.len() as u64) as usize;exe.read_exact(&mut buffer[..n]).ok()?;hash.update(&buffer[..n]);remaining-=n as u64;}
    if exe.read(&mut buffer[..1]).ok()?!=0||stopped.load(Ordering::Acquire){return None}
    Some(format!("{:x}",hash.finalize()))
}
#[cfg(test)]mod tests{
    use super::*;
    #[test]fn exact_bytes_bounded_and_cancelled(){let stop=AtomicBool::new(false);let a=fingerprint(&b"exe"[..],3,"manifest",&stop).unwrap();assert_eq!(a.len(),64);assert_eq!(fingerprint(&b"exe"[..],3,"manifest",&stop).as_deref(),Some(a.as_str()));assert_ne!(fingerprint(&b"exe"[..],3,"different",&stop).unwrap(),a);assert_ne!(fingerprint(&b"exf"[..],3,"manifest",&stop).unwrap(),a);assert!(fingerprint(&b"exe"[..],2,"manifest",&stop).is_none());assert!(fingerprint(&b"exe"[..],4,"manifest",&stop).is_none());assert!(fingerprint(&b""[..],MAX_EXE+1,"manifest",&stop).is_none());stop.store(true,Ordering::Release);assert!(fingerprint(&b"exe"[..],3,"manifest",&stop).is_none());}
}
