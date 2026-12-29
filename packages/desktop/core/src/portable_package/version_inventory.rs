//! Exact owned inventory for retention/retirement of verified installed stages.
//! Paths are relative to one authenticated private stage and bound to the
//! journal's tree digest. Nobody recursively removes a version directory.
use super::{hex, safe_name, hash, Result, MAX_UNPACKED, MAX_ENTRIES, MAX_ENTRY};
use super::staging::{pin_local_parent, pin_directory};
use super::version_journal::{JournalStore, Version};
use crate::read_runtime::private_storage::CurrentUser;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::{BTreeMap, BTreeSet}, fs::{self, File, OpenOptions},
    io::{Read, Write}, os::windows::fs::{MetadataExt, OpenOptionsExt}, path::{Path, PathBuf},
    sync::atomic::AtomicBool};

const MAX_MANIFEST: u64 = 2 * 1024 * 1024;
const MAX_DIRS: usize = 8192;
const OPEN_REPARSE_POINT: u32 = 0x0020_0000;
const REPARSE_POINT: u32 = 0x400;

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

    pub(super) fn write(&self, store: &JournalStore) -> Result<PathBuf> {
        self.validate(&self.version)?;
        let path = manifest_path(store,&self.version)?;
        let bytes = serde_json::to_vec(self).map_err(|_| "Could not encode installed stage inventory.")?;
        if bytes.len() as u64 > MAX_MANIFEST { return Err("Installed stage inventory is too large."); }
        let user = CurrentUser::get()?;
        let mut file = OpenOptions::new().write(true).create_new(true).share_mode(1)
            .custom_flags(OPEN_REPARSE_POINT).open(&path)
            .map_err(|_| "Could not exclusively create installed stage inventory.")?;
        let result = user.verify_descendant(&path,false).and_then(|_| {
            file.write_all(&bytes).and_then(|_|file.sync_all()).map_err(|_| "Could not flush installed stage inventory.")
        });
        drop(file);
        if result.is_err() && user.verify_descendant(&path,false).is_ok() { let _ = fs::remove_file(&path); }
        result.map(|_| path)
    }

    fn read(store: &JournalStore, version: &Version) -> Result<Self> {
        let path = manifest_path(store,version)?;
        let file = OpenOptions::new().read(true).share_mode(1).custom_flags(OPEN_REPARSE_POINT)
            .open(&path).map_err(|_| "Could not open installed stage inventory.")?;
        CurrentUser::get()?.verify_descendant(&path,false)?;
        let meta = file.metadata().map_err(|_| "Could not inspect installed stage inventory.")?;
        if !meta.is_file() || meta.file_attributes() & REPARSE_POINT != 0 || meta.len() > MAX_MANIFEST {
            return Err("Invalid installed stage inventory file.");
        }
        let mut bytes = Vec::new();
        file.take(MAX_MANIFEST+1).read_to_end(&mut bytes).map_err(|_| "Could not read installed stage inventory.")?;
        if bytes.len() as u64 > MAX_MANIFEST { return Err("Installed stage inventory is too large."); }
        let inventory: Self = serde_json::from_slice(&bytes).map_err(|_|"Invalid installed stage inventory.")?;
        inventory.validate(version)?;
        Ok(inventory)
    }
}

/// Read-only launch pin for a previously committed installed stage. A
/// launch still validates its executable against the exact durable tree's
/// inventory, plus the installed marker and source identity. The update
/// trial itself keeps the entire tree immutable through readiness.
fn pin_known_file(path: &Path, row: &InventoryFile, user: &CurrentUser) -> Result<File> {
    let mut file = OpenOptions::new().read(true).share_mode(1).custom_flags(OPEN_REPARSE_POINT)
        .open(path).map_err(|_|"Could not pin committed stage file.")?;
    user.verify_descendant(path,false)?;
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
    let user = CurrentUser::get()?;
    user.verify(&root,true)?;
    user.verify_descendant(&parent,true)?;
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

/// Remove only an explicitly retired candidate with an exact previously
/// recorded tree; retain active, rollback and trial versions. Tampered,
/// redirected or unfamiliar content is never recursively deleted.
pub fn retire(store: &JournalStore, version: &Version, cancel: &AtomicBool) -> Result<()> {
    let journal = store.load()?.ok_or("Missing version journal.")?;
    if journal.references(version) { return Err("Installed version is still referenced."); }
    let inventory = Inventory::read(store,version)?;
    let root = stage_root(store,version)?;
    let (root, root_pins) = pin_local_parent(&root)?;
    let user = CurrentUser::get()?;
    user.verify(&root,true)?;
    let mut directories = BTreeMap::<String,File>::new();
    for relative in &inventory.directories {
        super::canceled(cancel)?;
        let path = root.join(relative);
        let pin = pin_directory(&path)?;
        user.verify_descendant(&path,true)?;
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
        let mut file = OpenOptions::new().read(true).share_mode(1).custom_flags(OPEN_REPARSE_POINT)
            .open(&path).map_err(|_| "Retired stage file is unavailable.")?;
        user.verify_descendant(&path,false)?;
        let meta = file.metadata().map_err(|_| "Could not inspect retired stage file.")?;
        if !meta.is_file() || meta.len() != row.bytes || meta.file_attributes() & REPARSE_POINT != 0 ||
            hash(&mut file,row.bytes,cancel)? != row.digest {
            return Err("Retired stage differs from verified inventory; nothing removed.");
        }
        files.push((path,file));
    }
    // Keep parent directory pins while unlinking exact known files. Do not
    // cancel halfway through a transaction once deletion has started.
    for (path,file) in files {
        drop(file);
        fs::remove_file(path).map_err(|_|"Retired stage cleanup incomplete.")?;
    }
    for (relative,pins) in directories.into_iter().rev() {
        drop(pins);
        fs::remove_dir(root.join(relative)).map_err(|_|"Retired stage cleanup incomplete; unknown content preserved.")?;
    }
    drop(root_pins);
    fs::remove_dir(&root).map_err(|_|"Retired stage cleanup incomplete; unknown content preserved.")?;
    let manifest = manifest_path(store,version)?;
    user.verify_descendant(&manifest,false)?;
    fs::remove_file(manifest).map_err(|_|"Could not remove retired stage inventory.")?;
    Ok(())
}
