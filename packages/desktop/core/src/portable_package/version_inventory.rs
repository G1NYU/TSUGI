//! Exact owned inventory for retention/retirement of verified installed stages.
//! Paths are relative to one authenticated private stage and bound to the
//! journal's tree digest. Nobody recursively removes a version directory.
use super::{hex, safe_name, hash, Result, MAX_UNPACKED, MAX_ENTRIES, MAX_ENTRY};
use super::staging::{pin_local_parent, pin_directory};
use super::version_journal::{JournalStore, PreparationLease, Version};
use super::machine_storage::VersionStorage;
#[cfg(test)]
use crate::read_runtime::private_storage::CurrentUser;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::{BTreeMap, BTreeSet}, ffi::c_void, fs::{self, File, OpenOptions},
    io::{Read, Write}, os::windows::{fs::{MetadataExt, OpenOptionsExt}, io::AsRawHandle}, path::{Path, PathBuf},
    sync::atomic::AtomicBool};

const MAX_MANIFEST: u64 = 2 * 1024 * 1024;
const MAX_DIRS: usize = 8192;
const OPEN_REPARSE_POINT: u32 = 0x0020_0000;
const REPARSE_POINT: u32 = 0x400;
const BACKUP_SEMANTICS: u32 = 0x0200_0000;
const DELETE: u32 = 0x0001_0000;
const GENERIC_READ: u32 = 0x8000_0000;
const FILE_READ_ATTRIBUTES: u32 = 0x80;

#[link(name = "kernel32")]
unsafe extern "system" {
    fn SetFileInformationByHandle(
        file: *mut c_void, class: i32, info: *mut c_void, size: u32
    ) -> i32;
}

// Acquire DELETE access on the original verified handle; never reopen by
// pathname after verifying and releasing it. Disallow delete/write sharing.
pub(super) fn retirement_pin(path: &Path, directory: bool) -> Result<File> {
    let access = DELETE | if directory { FILE_READ_ATTRIBUTES|0x00020000 } else { GENERIC_READ };
    let flags = OPEN_REPARSE_POINT | if directory { BACKUP_SEMANTICS } else { 0 };
    let file = OpenOptions::new().access_mode(access).share_mode(if directory {3} else {1})
        .custom_flags(flags).open(path).map_err(|_| "Could not pin retired stage entry.")?;
    let meta = file.metadata().map_err(|_| "Could not inspect retired stage entry.")?;
    if meta.file_attributes() & REPARSE_POINT != 0 ||
        if directory { !meta.is_dir() } else { !meta.is_file() } {
        return Err("Redirected or invalid retired stage entry.");
    }
    Ok(file)
}

pub(super) fn delete_pinned(file: File) -> Result<()> {
    // FileDispositionInfo (4) takes FILE_DISPOSITION_INFO, a BOOLEAN.
    // SAFETY: the live owned handle has DELETE access, and info is an
    // initialized one-byte structure for the duration of this call.
    let mut delete_file = 1u8;
    if unsafe { SetFileInformationByHandle(file.as_raw_handle(), 4,
        (&mut delete_file as *mut u8).cast(), 1) } == 0 {
        return Err("Retired stage cleanup incomplete; unknown or locked content preserved.");
    }
    drop(file);
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct InventoryFile {
    pub(super) path: String,
    pub(super) bytes: u64,
    pub(super) digest: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Inventory {
    pub(super) version: Version,
    pub(super) directories: Vec<String>,
    pub(super) files: Vec<InventoryFile>,
}

fn stage_id(version: &Version) -> Result<&str> {
    match version {
        Version::Staged { nonce, .. } if hex(nonce, 32) => Ok(nonce),
        _ => Err("Invalid installed stage identity."),
    }
}

fn manifest_path(store: &JournalStore, version: &Version) -> Result<PathBuf> {
    Ok(store.root().join(format!("stage-{}.json",stage_id(version)?)))
}

pub(super) fn stage_root(store: &JournalStore, version: &Version) -> Result<PathBuf> {
    Ok(store.root().join(format!("tsugi-package-stage-{}",stage_id(version)?)))
}

impl Inventory {
    fn validate(&self, version: &Version) -> Result<()> {
        if &self.version != version || self.files.is_empty() || self.files.len() > MAX_ENTRIES ||
            self.directories.len() > MAX_DIRS {
            return Err("Invalid installed stage inventory.");
        }
        let Version::Staged { commit, nonce, package_sha256, tree_sha256 } = version else {
            return Err("Invalid installed stage identity.");
        };
        if !hex(commit,40) || !hex(nonce,32) || !hex(package_sha256,64) || !hex(tree_sha256,64) {
            return Err("Invalid installed stage identity.");
        }
        let mut dirs = BTreeSet::new();
        let mut aliases = BTreeSet::new();
        let mut tree = Sha256::new();
        tree.update(b"tsugi-package-stage-v1");
        let mut previous: Option<&str> = None;
        for path in &self.directories {
            if safe_name(&format!("{path}/"),true).is_err() ||
                previous.is_some_and(|p| p >= path.as_str()) ||
                !aliases.insert(path.to_ascii_lowercase()) ||
                path.rsplit_once('/').is_some_and(|(parent,_)| !dirs.contains(parent)) {
                return Err("Invalid installed stage directory.");
            }
            dirs.insert(path.as_str());
            previous = Some(path);
            tree.update(b"d"); tree.update((path.len() as u64).to_be_bytes()); tree.update(path.as_bytes());
        }
        previous = None;
        let mut total = 0u64;
        let mut marker = false;
        let mut executable = false;
        for row in &self.files {
            let path = row.path.as_str();
            let installed_marker = path == ".tsugi-installed";
            if (!installed_marker && (path == ".portable" || safe_name(path,false).is_err())) ||
                previous.is_some_and(|p| p >= path) || !aliases.insert(path.to_ascii_lowercase()) ||
                path.rsplit_once('/').is_some_and(|(parent,_)| !dirs.contains(parent)) ||
                !hex(&row.digest,64) || row.bytes > MAX_ENTRY {
                return Err("Invalid installed stage file.");
            }
            if installed_marker {
                let bytes = b"TSUGI-INSTALLATION-1\n";
                if row.bytes != bytes.len() as u64 || row.digest != format!("{:x}",Sha256::digest(bytes)) {
                    return Err("Invalid installed stage marker.");
                }
                marker = true;
            }
            executable |= path == "current/Tsugi.exe";
            total = total.checked_add(row.bytes).filter(|n| *n <= MAX_UNPACKED+64)
                .ok_or("Installed stage inventory is too large.")?;
            previous = Some(path);
            tree.update(b"f"); tree.update((path.len() as u64).to_be_bytes()); tree.update(path.as_bytes());
            tree.update(row.bytes.to_be_bytes()); tree.update(row.digest.as_bytes());
        }
        if !marker || !executable || format!("{:x}",tree.finalize()) != *tree_sha256 {
            return Err("Installed stage inventory does not match verified tree.");
        }
        Ok(())
    }

    pub(super) fn write(&self, lease: &PreparationLease) -> Result<PathBuf> {
        self.validate(&self.version)?;
        let path = lease.root().join(format!("stage-{}.json",stage_id(&self.version)?));
        let bytes = serde_json::to_vec(self).map_err(|_| "Could not encode installed stage inventory.")?;
        if bytes.len() as u64 > MAX_MANIFEST { return Err("Installed stage inventory is too large."); }
        let user = lease.scope().policy()?;
        let mut file = user.create_file(&path,false,1)
            .map_err(|_| "Could not exclusively create installed stage inventory.")?;
        let result = user.verify_descendant(&path,false).and_then(|_| {
            file.write_all(&bytes).and_then(|_|file.sync_all()).map_err(|_| "Could not flush installed stage inventory.")
        });
        drop(file);
        if result.is_err() && user.verify_descendant(&path,false).is_ok() { let _ = fs::remove_file(&path); }
        result.map(|_| path)
    }

    fn read_at(path: &Path, mut file: File, user:&VersionStorage) -> Result<(Self, File)> {
        user.verify_opened(path,&file,false)?;
        let meta = file.metadata().map_err(|_| "Could not inspect installed stage inventory.")?;
        if !meta.is_file() || meta.file_attributes() & REPARSE_POINT != 0 || meta.len() > MAX_MANIFEST {
            return Err("Invalid installed stage inventory file.");
        }
        let mut bytes = Vec::new();
        (&mut file).take(MAX_MANIFEST+1).read_to_end(&mut bytes).map_err(|_| "Could not read installed stage inventory.")?;
        if bytes.len() as u64 > MAX_MANIFEST { return Err("Installed stage inventory is too large."); }
        let inventory: Self = serde_json::from_slice(&bytes).map_err(|_|"Invalid installed stage inventory.")?;
        inventory.validate(&inventory.version)?;
        Ok((inventory,file))
    }

    fn read(store: &JournalStore, version: &Version) -> Result<Self> {
        let path = manifest_path(store,version)?;
        let file = OpenOptions::new().read(true).share_mode(1).custom_flags(OPEN_REPARSE_POINT)
            .open(&path).map_err(|_| "Could not open installed stage inventory.")?;
        let (inventory, _pin) = Self::read_at(&path,file,&store.scope().policy()?)?;
        if &inventory.version != version { return Err("Installed stage inventory identity differs."); }
        Ok(inventory)
    }

}

/// Read-only launch pin for a previously committed installed stage. A
/// launch still validates its executable against the exact durable tree's
/// inventory, plus the installed marker and source identity. The update
/// trial itself keeps the entire tree immutable through readiness.
fn pin_known_file(path: &Path, row: &InventoryFile, user: &VersionStorage) -> Result<File> {
    let mut file = OpenOptions::new().read(true).share_mode(1).custom_flags(OPEN_REPARSE_POINT)
        .open(path).map_err(|_|"Could not pin committed stage file.")?;
    user.verify_opened(path,&file,false)?;
    let meta = file.metadata().map_err(|_|"Could not inspect committed stage file.")?;
    if !meta.is_file() || meta.file_attributes() & REPARSE_POINT != 0 || meta.len() != row.bytes ||
        hash(&mut file,row.bytes,&AtomicBool::new(false))? != row.digest {
        return Err("Committed stage file differs from verified inventory.");
    }
    Ok(file)
}

pub(super) fn pin_committed_executable(store: &JournalStore, version: &Version) -> Result<(PathBuf, File, Vec<File>)> {
    let inventory = Inventory::read(store,version)?;
    let root = stage_root(store,version)?;
    let (parent, mut pins) = pin_local_parent(&root.join("current"))?;
    let user = store.scope().policy()?;
    user.verify(&root,true)?;
    user.verify_descendant(&parent,true)?;
    // Ordinary installed startup retains the existing same-user trust
    // boundary. Verify the complete authenticated manifest's shape, private
    // ownership and sizes; critical executable/identity bytes are hashed.
    // The update trial itself keeps ALL independently hashed bytes pinned.
    let dirs:BTreeSet<_>=inventory.directories.iter().map(String::as_str).collect();
    let files:BTreeMap<_,_>=inventory.files.iter().map(|r|(r.path.as_str(),r.bytes)).collect();
    let mut seen_dirs=BTreeSet::new();
    let mut seen_files=BTreeSet::new();
    for relative in std::iter::once("").chain(dirs.iter().copied()){
        if !relative.is_empty(){
            let directory=root.join(relative);
            pins.push(pin_directory(&directory)?);
            user.verify_descendant(&directory,true)?;
        }
        for item in fs::read_dir(root.join(relative)).map_err(|_|"Could not inspect committed stage inventory.")?{
            let item=item.map_err(|_|"Could not inspect committed stage entry.")?;
            let name=item.file_name().into_string().map_err(|_|"Unknown committed stage path.")?;
            let path=if relative.is_empty(){name}else{format!("{relative}/{name}")};
            let meta=fs::symlink_metadata(item.path()).map_err(|_|"Could not inspect committed stage entry.")?;
            if meta.file_attributes()&REPARSE_POINT!=0{return Err("Redirected committed stage entry.")}
            if meta.is_dir()&&dirs.contains(path.as_str()){seen_dirs.insert(path);}
            else if meta.is_file()&&files.get(path.as_str())==Some(&meta.len()){
                user.verify_descendant(&item.path(),false)?;
                seen_files.insert(path);
            }else{return Err("Committed stage contains unexpected or changed content.")}
        }
    }
    if seen_dirs.len()!=dirs.len()||seen_files.len()!=files.len(){return Err("Committed stage inventory is incomplete.")}
    for name in [".tsugi-installed","BUILD-INFO.json"] {
        let row = inventory.files.iter().find(|r| r.path == name).ok_or("Missing staged identity file.")?;
        pins.push(pin_known_file(&root.join(name),row,&user)?);
    }
    if crate::release_check::local_identity(&root).1.as_deref() != Some(version.commit()) ||
        root.join(".portable").exists() {
        return Err("Committed installed stage identity differs.");
    }
    let path = parent.join("Tsugi.exe");
    let row = inventory.files.iter().find(|r| r.path == "current/Tsugi.exe").ok_or("Missing staged executable.")?;
    let file = pin_known_file(&path,row,&user)?;
    Ok((path,file,pins))
}

/// Pending machine trial only: the elevated transaction holds the full
/// immutable package's verified sealed handles and an exclusive writer
/// lock. The ordinary supervisor revalidates the exact critical executable
/// and identities without a second full-tree hash/ACL pass after closure.
pub(super) fn pin_machine_trial_executable(store:&JournalStore,version:&Version)->Result<(PathBuf,File,Vec<File>)>{
    if store.scope()!=super::machine_storage::StorageScope::Machine{return Err("Machine trial requires protected state.")}
    let inventory=Inventory::read(store,version)?;
    let root=stage_root(store,version)?;
    let (parent,mut pins)=pin_local_parent(&root.join("current"))?;
    let user=store.scope().policy()?;
    user.verify(&root,true)?;
    user.verify_descendant(&parent,true)?;
    for name in [".tsugi-installed","BUILD-INFO.json"]{
        let row=inventory.files.iter().find(|r|r.path==name).ok_or("Missing staged identity file.")?;
        pins.push(pin_known_file(&root.join(name),row,&user)?);
    }
    if crate::release_check::local_identity(&root).1.as_deref()!=Some(version.commit())||
        root.join(".portable").exists(){return Err("Committed installed stage identity differs.")}
    let path=parent.join("Tsugi.exe");
    let row=inventory.files.iter().find(|r|r.path=="current/Tsugi.exe").ok_or("Missing staged executable.")?;
    let file=pin_known_file(&path,row,&user)?;
    Ok((path,file,pins))
}

/// Enumerate only independently validated, exact recorded stage identities.
/// Unrelated entries are never adopted or deleted. Malformed inventory names
/// or missing stage roots require manual repair rather than guessing ownership.
pub fn recorded_versions(store: &JournalStore) -> Result<Vec<Version>> {
    let user = store.scope().policy()?;
    let mut versions = BTreeMap::new();
    for entry in fs::read_dir(store.root()).map_err(|_|"Could not inspect recorded stages.")? {
        let entry = entry.map_err(|_|"Could not inspect recorded stages.")?;
        let name = entry.file_name();
        let Some(name) = name.to_str() else { return Err("Unknown version state entry."); };
        let Some(token) = name.strip_prefix("stage-") else { continue; };
        let nonce = token.strip_suffix(".json").filter(|v| hex(v,32))
            .ok_or("Malformed installed stage manifest name.")?;
        let path = entry.path();
        let file = OpenOptions::new().read(true).share_mode(1).custom_flags(OPEN_REPARSE_POINT)
            .open(&path).map_err(|_|"Could not open recorded stage manifest.")?;
        let (inventory, _pin) = Inventory::read_at(&path,file,&user)?;
        if stage_id(&inventory.version)? != nonce {
            return Err("Recorded stage identity differs from manifest name.");
        }
        let stage = stage_root(store,&inventory.version)?;
        let _dir = pin_directory(&stage)?;
        user.verify(&stage,true)?;
        if versions.insert(nonce.to_owned(),inventory.version).is_some() {
            return Err("Duplicate recorded stage identity.");
        }
    }
    Ok(versions.into_values().collect())
}

struct RetirementPins {
    files: Vec<File>,
    directories: BTreeMap<String,File>,
    root_pin: File,
    manifest_pin: File,
}

fn retirement_preflight(store: &JournalStore, version: &Version, cancel: &AtomicBool) -> Result<RetirementPins> {
    let manifest = manifest_path(store,version)?;
    let (inventory, manifest_pin) = Inventory::read_at(&manifest,retirement_pin(&manifest,false)?,&store.scope().policy()?)?;
    if &inventory.version != version { return Err("Installed stage inventory identity differs."); }
    let root = stage_root(store,version)?;
    // JournalStore already pins the private root and all ancestors. Pin the
    // exact child directory with DELETE access, without a drop/reopen window.
    let root_pin = retirement_pin(&root,true)?;
    let user = store.scope().policy()?;
    user.verify(&root,true)?;
    let mut directories = BTreeMap::<String,File>::new();
    for relative in &inventory.directories {
        super::canceled(cancel)?;
        let path = root.join(relative);
        let pin = retirement_pin(&path,true)?;
        user.verify_opened(&path,&pin,true)?;
        directories.insert(relative.clone(),pin);
    }
    // Complete exact inventory preflight before removing any file. Unknown
    // content causes refusal before the first deletion. Removal still uses
    // only these known files and empty dirs if an entry appears afterward.
    let expected_files: BTreeSet<_> = inventory.files.iter().map(|r|r.path.as_str()).collect();
    let expected_dirs: BTreeSet<_> = inventory.directories.iter().map(String::as_str).collect();
    let mut seen_files = BTreeSet::new();
    let mut seen_dirs = BTreeSet::new();
    for relative in std::iter::once("").chain(expected_dirs.iter().copied()) {
        for entry in fs::read_dir(root.join(relative)).map_err(|_|"Could not inspect retired stage inventory.")? {
            super::canceled(cancel)?;
            let entry = entry.map_err(|_|"Could not inspect retired stage inventory.")?;
            let name = entry.file_name().into_string().map_err(|_|"Unexpected retired stage path.")?;
            let path = if relative.is_empty() { name } else { format!("{relative}/{name}") };
            let meta = fs::symlink_metadata(entry.path()).map_err(|_|"Could not inspect retired stage entry.")?;
            if meta.file_attributes() & REPARSE_POINT != 0 { return Err("Redirected retired stage entry."); }
            if meta.is_file() && expected_files.contains(path.as_str()) { seen_files.insert(path); }
            else if meta.is_dir() && expected_dirs.contains(path.as_str()) { seen_dirs.insert(path); }
            else { return Err("Unknown retired stage content; nothing removed."); }
        }
    }
    if seen_files.len() != expected_files.len() || seen_dirs.len() != expected_dirs.len() {
        return Err("Retired stage inventory is incomplete; nothing removed.");
    }
    let mut files = Vec::new();
    for row in &inventory.files {
        super::canceled(cancel)?;
        let path = root.join(&row.path);
        let mut file = retirement_pin(&path,false)?;
        user.verify_descendant(&path,false)?;
        let meta = file.metadata().map_err(|_| "Could not inspect retired stage file.")?;
        if !meta.is_file() || meta.len() != row.bytes || meta.file_attributes() & REPARSE_POINT != 0 ||
            hash(&mut file,row.bytes,cancel)? != row.digest {
            return Err("Retired stage differs from verified inventory; nothing removed.");
        }
        files.push(file);
    }
    Ok(RetirementPins { files, directories, root_pin, manifest_pin })
}

/// Non-mutating exact inventory proof used by repair/uninstall even for
/// referenced stages. Final retirement independently repeats this preflight.
pub fn verify_retirable(store: &JournalStore, version: &Version, cancel: &AtomicBool) -> Result<()> {
    retirement_preflight(store,version,cancel).map(drop)
}

/// Remove only an explicitly retired candidate with an exact previously
/// recorded tree; retain active, rollback and trial versions. Tampered,
/// redirected or unfamiliar content is never recursively deleted.
pub fn retire(store: &JournalStore, version: &Version, cancel: &AtomicBool) -> Result<()> {
    store.require_writer()?;
    let journal = store.load()?.ok_or("Missing version journal.")?;
    if journal.references(version) { return Err("Installed version is still referenced."); }
    let RetirementPins { files, directories, root_pin, manifest_pin } =
        retirement_preflight(store,version,cancel)?;
    // Keep parent directory pins while unlinking exact known files. Do not
    // cancel halfway through a transaction once deletion has started.
    for file in files { delete_pinned(file)?; }
    for (_,pin) in directories.into_iter().rev() { delete_pinned(pin)?; }
    delete_pinned(root_pin)?;
    delete_pinned(manifest_pin)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::super::version_journal::Journal;

    fn private_root() -> PathBuf {
        let mut nonce = [0u8;16];
        getrandom::fill(&mut nonce).unwrap();
        let name: String = nonce.iter().map(|b|format!("{b:02x}")).collect();
        let root = std::env::temp_dir().join(format!("tsugi-retirement-test-{name}"));
        assert!(CurrentUser::get().unwrap().create_root(&root).unwrap());
        root
    }

    #[test]
    fn retirement_pin_denies_name_swap_and_deletes_only_bound_object() {
        let root = private_root();
        let path = root.join("original.bin");
        let replacement = root.join("replacement.bin");
        fs::write(&path,b"verified").unwrap();
        fs::write(&replacement,b"preserve").unwrap();
        let file = retirement_pin(&path,false).unwrap();
        assert!(fs::rename(&replacement,&path).is_err());
        assert!(fs::remove_file(&path).is_err());
        delete_pinned(file).unwrap();
        assert!(!path.exists());
        fs::rename(&replacement,&path).unwrap();
        assert_eq!(fs::read(&path).unwrap(),b"preserve");
        let dir = root.join("known-dir");
        fs::create_dir(&dir).unwrap();
        let dir_pin = retirement_pin(&dir,true).unwrap();
        assert!(fs::rename(&dir,root.join("moved")).is_err());
        fs::write(dir.join("unknown"),b"preserve").unwrap();
        assert!(delete_pinned(dir_pin).is_err());
        assert_eq!(fs::read(dir.join("unknown")).unwrap(),b"preserve");
        fs::remove_file(dir.join("unknown")).unwrap();
        fs::remove_dir(&dir).unwrap();
        fs::remove_file(&path).unwrap();
        fs::remove_dir(&root).unwrap();
    }

    #[test]
    fn recorded_versions_checks_nonce_and_retirement_preflight_preserves_unknown() {
        let root = private_root();
        let cancel = AtomicBool::new(false);
        let user = CurrentUser::get().unwrap();
        let store = JournalStore::open(&root).unwrap();
        let original = Journal::migration(Version::Legacy {commit:"a".repeat(40)}).unwrap();
        store.replace(None,&original).unwrap();
        let nonce = "1".repeat(32);
        let stage = root.join(format!("tsugi-package-stage-{nonce}"));
        assert!(user.create_root(&stage).unwrap());
        fs::create_dir(stage.join("current")).unwrap();
        let directories = vec!["current".to_owned()];
        let data: [(&str,&[u8]);2] = [
            (".tsugi-installed",b"TSUGI-INSTALLATION-1\n"),
            ("current/Tsugi.exe",b"verified fixture"),
        ];
        let mut files = Vec::new();
        let mut tree = Sha256::new();
        tree.update(b"tsugi-package-stage-v1");
        tree.update(b"d"); tree.update(7u64.to_be_bytes()); tree.update(b"current");
        for (path,bytes) in data {
            fs::write(stage.join(path),bytes).unwrap();
            let digest = format!("{:x}",Sha256::digest(bytes));
            tree.update(b"f"); tree.update((path.len() as u64).to_be_bytes()); tree.update(path.as_bytes());
            tree.update((bytes.len() as u64).to_be_bytes()); tree.update(digest.as_bytes());
            files.push(InventoryFile {path:path.into(),bytes:bytes.len() as u64,digest});
        }
        let version = Version::Staged {commit:"b".repeat(40),nonce:nonce.clone(),
            package_sha256:"c".repeat(64),tree_sha256:format!("{:x}",tree.finalize())};
        let inventory = Inventory {version:version.clone(),directories,files};
        let lease=store.preparation_lease().unwrap();
        let manifest = inventory.write(&lease).unwrap();
        assert_eq!(recorded_versions(&store).unwrap(),vec![version.clone()]);
        let bad_manifest = root.join(format!("stage-{}.json","2".repeat(32)));
        fs::copy(&manifest,&bad_manifest).unwrap();
        assert!(recorded_versions(&store).is_err());
        fs::remove_file(&bad_manifest).unwrap();
        fs::write(stage.join("current/unknown"),b"preserve").unwrap();
        assert!(verify_retirable(&store,&version,&cancel).is_err());
        assert!(retire(&store,&version,&cancel).is_err());
        assert_eq!(fs::read(stage.join("current/unknown")).unwrap(),b"preserve");
        assert!(stage.join("current/Tsugi.exe").exists());
        fs::remove_file(stage.join("current/unknown")).unwrap();
        verify_retirable(&store,&version,&cancel).unwrap();
        retire(&store,&version,&cancel).unwrap();
        assert!(!stage.exists());
        assert!(!manifest.exists());
        assert!(recorded_versions(&store).unwrap().is_empty());
        drop(lease);
        drop(store);
        fs::remove_file(root.join("version-preparation.lock")).unwrap();
        fs::remove_file(root.join("active-version.json")).unwrap();
        fs::remove_file(root.join("version-transaction.lock")).unwrap();
        fs::remove_dir(root).unwrap();
    }
}
