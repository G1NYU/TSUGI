//! Access policy for immutable machine-wide TSUGI updater state.
//! This is deliberately separate from the current-user reading/profile policy.
//! Never grant an unelevated account, including an alternate admin credential's
//! normal token, ownership or write access to machine update files.
use super::{Result, staging::pin_local_parent};
use std::{ffi::c_void, fs::{File, OpenOptions},
    os::windows::{ffi::OsStrExt, fs::{MetadataExt, OpenOptionsExt}, io::AsRawHandle},
    path::Path, ptr::null_mut};
use windows_sys::Win32::Storage::FileSystem::{BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle};

const INVALID: &str = "Machine updater storage is not protected.";
const FILE_ALL_ACCESS: u32 = 0x001f01ff;
const FILE_READ_EXECUTE: u32 = 0x001200a9;
const READ_CONTROL: u32 = 0x00020000;
const FILE_READ_ATTRIBUTES: u32 = 0x80;
const OPEN_REPARSE_POINT: u32 = 0x00200000;
const BACKUP_SEMANTICS: u32 = 0x02000000;
const REPARSE_POINT: u32 = 0x400;
const OWNER_AND_DACL: u32 = 5;
const WELL_KNOWN_SYSTEM: i32 = 22;
const WELL_KNOWN_ADMINISTRATORS: i32 = 26;
const WELL_KNOWN_USERS: i32 = 27;
// SDDL owner is BA, rather than the initiating admin's ordinary account SID.
// No generic-write/read-only-owner exceptions, no authentication-user ACE.
const MACHINE_DACL: &str = "O:BAD:P(A;OICI;FA;;;BA)(A;OICI;FA;;;SY)(A;OICI;FRFX;;;BU)";

#[repr(C)]
struct SecurityAttributes {
    length: u32,
    descriptor: *mut c_void,
    inherit: i32,
}
#[repr(C)]
struct Acl {
    revision: u8,
    reserved: u8,
    size: u16,
    count: u16,
    reserved2: u16,
}
#[repr(C)]
struct AllowedAce {
    kind: u8,
    flags: u8,
    size: u16,
    mask: u32,
    sid_start: u32,
}

#[link(name = "kernel32")]
unsafe extern "system" {
    fn LocalFree(memory: *mut c_void) -> *mut c_void;
    fn CreateDirectoryW(path: *const u16, attributes: *const SecurityAttributes) -> i32;
}
#[link(name = "advapi32")]
unsafe extern "system" {
    fn ConvertStringSecurityDescriptorToSecurityDescriptorW(text: *const u16, revision: u32, descriptor: *mut *mut c_void, size: *mut u32) -> i32;
    fn GetSecurityInfo(handle: *mut c_void, object: i32, info: u32, owner: *mut *mut c_void, group: *mut *mut c_void, dacl: *mut *mut Acl, sacl: *mut *mut Acl, descriptor: *mut *mut c_void) -> u32;
    fn GetSecurityDescriptorControl(descriptor: *mut c_void, control: *mut u16, revision: *mut u32) -> i32;
    fn GetAce(acl: *mut Acl, index: u32, ace: *mut *mut c_void) -> i32;
    fn IsWellKnownSid(sid: *mut c_void, kind: i32) -> i32;
}
struct LocalAllocation(*mut c_void);
impl Drop for LocalAllocation {
    fn drop(&mut self) {
        if !self.0.is_null() { unsafe { LocalFree(self.0); } }
    }
}

/// A policy type, not proof that a path is trusted. The machine installation
/// admission layer must supply the fixed, protected Program Files root.
/// All operations separately pin the actual file or directory and verify ACL.
#[derive(Clone, Copy)]
pub(super) struct MachineStorage;
impl MachineStorage {
    /// Does not adopt a pre-existing directory; verify it separately.
    pub(super) fn create_root(&self, path: &Path) -> Result<bool> {
        let parent = path.parent().ok_or(INVALID)?;
        let (_, _pins) = pin_local_parent(parent)?;
        let mut raw = null_mut();
        let text: Vec<u16> = MACHINE_DACL.encode_utf16().chain([0]).collect();
        if unsafe { ConvertStringSecurityDescriptorToSecurityDescriptorW(text.as_ptr(),1,&mut raw,null_mut()) } == 0 || raw.is_null() {
            return Err(INVALID);
        }
        let _allocation = LocalAllocation(raw);
        let attributes = SecurityAttributes {
            length: std::mem::size_of::<SecurityAttributes>() as u32,
            descriptor: raw, inherit: 0,
        };
        let mut name: Vec<u16> = path.as_os_str().encode_wide().collect();
        if name.contains(&0) { return Err(INVALID); }
        name.push(0);
        if unsafe { CreateDirectoryW(name.as_ptr(), &attributes) } != 0 { Ok(true) }
        else if std::io::Error::last_os_error().raw_os_error() == Some(183) { Ok(false) }
        else { Err(INVALID) }
    }

    pub(super) fn verify(&self, path: &Path, directory: bool) -> Result<()> {
        self.verify_policy(path,directory,false)
    }
    pub(super) fn verify_descendant(&self, path: &Path, directory: bool) -> Result<()> {
        self.verify_policy(path,directory,true)
    }

    fn verify_policy(&self, path: &Path, directory: bool, descendant: bool) -> Result<()> {
        let pin = OpenOptions::new().access_mode(READ_CONTROL|FILE_READ_ATTRIBUTES)
            .share_mode(1|2).custom_flags(OPEN_REPARSE_POINT|BACKUP_SEMANTICS)
            .open(path).map_err(|_|INVALID)?;
        self.verify_handle(&pin,directory,descendant)
    }

    /// Check the exact already-held handle rather than trusting path ACLs.
    /// No writable owner, null DACL, reparse object, noncanonical ACE,
    /// extra ACE, or linked ordinary file is accepted.
    pub(super) fn verify_handle(&self, pin: &File, directory: bool, descendant: bool) -> Result<()> {
        let metadata = pin.metadata().map_err(|_|INVALID)?;
        if metadata.file_attributes()&REPARSE_POINT!=0 ||
            (directory && !metadata.is_dir()) || (!directory && !metadata.is_file()) { return Err(INVALID); }
        let mut file_info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
        if unsafe { GetFileInformationByHandle(pin.as_raw_handle() as _,&mut file_info) }==0 ||
            (!directory && file_info.nNumberOfLinks!=1) { return Err(INVALID); }
        let mut owner = null_mut();
        let mut acl = null_mut();
        let mut raw = null_mut();
        let status = unsafe { GetSecurityInfo(pin.as_raw_handle(),1,OWNER_AND_DACL,
            &mut owner,null_mut(),&mut acl,null_mut(),&mut raw) };
        let _allocation = LocalAllocation(raw);
        if status!=0 || raw.is_null() || owner.is_null() || acl.is_null() { return Err(INVALID); }
        if unsafe { IsWellKnownSid(owner,WELL_KNOWN_ADMINISTRATORS) }==0 &&
            unsafe { IsWellKnownSid(owner,WELL_KNOWN_SYSTEM) }==0 { return Err(INVALID); }
        let mut control=0;
        let mut revision=0;
        if unsafe { GetSecurityDescriptorControl(raw,&mut control,&mut revision) }==0 ||
            control&0x0004==0 || (!descendant && control&0x1000==0) ||
            unsafe { (*acl).count }!=3 { return Err(INVALID); }
        let mut found = 0u8;
        for i in 0..3 {
            let mut raw_ace=null_mut();
            if unsafe { GetAce(acl,i,&mut raw_ace) }==0 || raw_ace.is_null() { return Err(INVALID); }
            let ace=raw_ace.cast::<AllowedAce>();
            let valid=unsafe {
                (*ace).kind==0 && (*ace).size>=16 &&
                if directory { (*ace).flags==3 || (descendant && (*ace).flags==19) }
                else { (*ace).flags==0 || (descendant && (*ace).flags==16) }
            };
            if !valid { return Err(INVALID); }
            let sid=unsafe { std::ptr::addr_of_mut!((*ace).sid_start).cast() };
            let mask=unsafe { (*ace).mask };
            let item=if unsafe { IsWellKnownSid(sid,WELL_KNOWN_ADMINISTRATORS) }!=0 && mask==FILE_ALL_ACCESS {1}
                else if unsafe { IsWellKnownSid(sid,WELL_KNOWN_SYSTEM) }!=0 && mask==FILE_ALL_ACCESS {2}
                else if unsafe { IsWellKnownSid(sid,WELL_KNOWN_USERS) }!=0 && mask==FILE_READ_EXECUTE {4}
                else {return Err(INVALID)};
            if found&item!=0 { return Err(INVALID); }
            found|=item;
        }
        if found!=7 { return Err(INVALID); }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires an actual elevated Windows test token; run explicitly in dedicated Windows QA"]
    fn machine_policy_creates_protected_root_and_rejects_noncanonical_acl() {
        let suffix = (0..16).map(|_| format!("{:02x}", rand_byte())).collect::<String>();
        let root = std::env::temp_dir().join(format!("tsugi-machine-acl-{suffix}"));
        let policy=MachineStorage;
        assert!(policy.create_root(&root).expect("elevated machine fixture root"));
        policy.verify(&root,true).expect("machine owner/DACL");
        let file=root.join("ordinary.bin");
        std::fs::write(&file,b"fixture").unwrap();
        policy.verify_descendant(&file,false).expect("inherited protected file");
        let child=root.join("child");
        std::fs::create_dir(&child).unwrap();
        policy.verify_descendant(&child,true).expect("inherited protected directory");
        let alias=root.join("linked.bin");
        std::fs::hard_link(&file,&alias).unwrap();
        assert!(policy.verify_descendant(&file,false).is_err(),"hardlinked file must fail");
        std::fs::remove_file(alias).unwrap();
        policy.verify_descendant(&file,false).unwrap();
        assert!(policy.verify(&child,true).is_err(),"inherited child cannot be adopted as a protected root");
        std::fs::remove_dir(child).unwrap();
        std::fs::remove_file(file).unwrap();
        std::fs::remove_dir(root).unwrap();
        let other=std::env::temp_dir().join(format!("tsugi-machine-acl-user-{suffix}"));
        std::fs::create_dir(&other).unwrap();
        assert!(policy.verify(&other,true).is_err(),"ordinary inherited ACL must fail closed");
        std::fs::remove_dir(other).unwrap();
    }
    fn rand_byte()->u8{
        let mut b=[0];getrandom::fill(&mut b).unwrap();b[0]
    }
}
