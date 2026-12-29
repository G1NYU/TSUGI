//! Windows stable-launcher layout admission. The in-place Setup layout
//! remains a valid legacy version. Fast updates are enabled only by a
//! current-user Setup marker; portable and all-user installs are unchanged.
use super::{hex, Result};
use super::staging::pin_local_parent;
use super::version_inventory::pin_committed_executable;
use super::version_journal::{Journal, JournalStore, Version};
use crate::read_runtime::private_storage::CurrentUser;
use std::{fs::{self, File, OpenOptions}, io::Read,
    os::windows::fs::{MetadataExt, OpenOptionsExt}, path::{Path, PathBuf}};

pub const LAUNCHER: &str = "TsugiLauncher.exe";
pub const STATE_DIR: &str = ".tsugi-versions";
pub const MARKER: &str = ".tsugi-versioned-user";
pub const MARKER_BYTES: &[u8] = b"TSUGI-VERSIONED-USER-1\n";
const OPEN_REPARSE_POINT: u32 = 0x0020_0000;
const REPARSE_POINT: u32 = 0x400;

fn pin_file(path: &Path) -> Result<File> {
    let file = OpenOptions::new().read(true).share_mode(1).custom_flags(OPEN_REPARSE_POINT)
        .open(path).map_err(|_| "Could not pin installed layout file.")?;
    let meta = file.metadata().map_err(|_|"Could not inspect installed layout file.")?;
    if !meta.is_file() || meta.file_attributes() & REPARSE_POINT != 0 {
        return Err("Redirected or invalid installed layout file.");
    }
    Ok(file)
}

fn marker(root: &Path, file: &str, expected: &[u8]) -> Result<File> {
    let mut pin = pin_file(&root.join(file))?;
    let mut content = Vec::new();
    (&mut pin).take(expected.len() as u64 + 1).read_to_end(&mut content)
        .map_err(|_| "Could not read installed layout marker.")?;
    if content != expected { return Err("Installed layout marker differs."); }
    Ok(pin)
}

/// A package-root path comes from the running executable, never from the
/// renderer. A staged root's stable root is a fixed two-level parent, not a
/// user-supplied path. Return None for normal portable/all-user installations.
pub fn locate(package_root: &Path) -> Option<PathBuf> {
    let stable = match (package_root.file_name()?.to_str()?, package_root.parent()) {
        (name, Some(parent)) if name.strip_prefix("tsugi-package-stage-").is_some_and(|v| hex(v,32))
            && parent.file_name().and_then(|v|v.to_str()) == Some(STATE_DIR) => parent.parent()?.to_path_buf(),
        _ => package_root.to_path_buf(),
    };
    let (root, _pins) = pin_local_parent(&stable).ok()?;
    let _marker = marker(&root,MARKER,MARKER_BYTES).ok()?;
    let _installed = marker(&root,".tsugi-installed",b"TSUGI-INSTALLATION-1\n").ok()?;
    let _launcher = pin_file(&root.join(LAUNCHER)).ok()?;
    if root.join(".portable").exists() { return None; }
    Some(root)
}

pub struct LaunchPin {
    path: PathBuf,
    _file: File,
    _pins: Vec<File>,
}
impl LaunchPin {
    pub fn path(&self) -> &Path { &self.path }
}

pub struct VersionedInstallation {
    root: PathBuf,
    journal: JournalStore,
    legacy_commit: String,
    _root_pins: Vec<File>,
}

impl VersionedInstallation {
    /// Only call after verifying the stable root's registration/scope in the
    /// launcher. Create a private state root with owner-only ACL, never
    /// adopt a public folder or an unknown half-created installation.
    pub fn open(root: &Path) -> Result<Self> {
        let (root, mut pins) = pin_local_parent(root)?;
        pins.push(marker(&root,MARKER,MARKER_BYTES)?);
        pins.push(marker(&root,".tsugi-installed",b"TSUGI-INSTALLATION-1\n")?);
        pins.push(pin_file(&root.join(LAUNCHER))?);
        pins.push(pin_file(&root.join("BUILD-INFO.json"))?);
        if root.join(".portable").exists() { return Err("Portable installations use their existing update flow."); }
        let legacy_commit = crate::release_check::local_identity(&root).1.ok_or("Invalid legacy installed identity.")?;
        let state = root.join(STATE_DIR);
        let user = CurrentUser::get()?;
        user.create_root(&state)?;
        user.verify(&state,true)?;
        let journal = JournalStore::open(&state)?;
        if journal.load()?.is_none() {
            for item in fs::read_dir(&state).map_err(|_|"Could not inspect new version state root.")? {
                if item.map_err(|_|"Could not inspect new version state root.")?.file_name() != "version-transaction.lock" {
                    return Err("Unrecognized version state; manual repair is required.");
                }
            }
            journal.replace(None,&Journal::migration(Version::Legacy {commit:legacy_commit.clone()})?)?;
        }
        Ok(Self {root,journal,legacy_commit,_root_pins:pins})
    }

    pub fn root(&self) -> &Path { &self.root }
    pub fn journal(&self) -> &JournalStore { &self.journal }

    /// The active record always remains the last committed version. A
    /// pending launch cannot be selected here, even after an interrupted update.
    pub fn active_executable(&self) -> Result<LaunchPin> {
        let state = self.journal.load()?.ok_or("Missing installed version journal.")?;
        match state.active() {
            Version::Legacy {commit} => {
                if commit != &self.legacy_commit { return Err("Legacy Setup identity changed; repair the launcher."); }
                let (parent,pins) = pin_local_parent(&self.root.join("current"))?;
                let path = parent.join("Tsugi.exe");
                let file = pin_file(&path)?;
                Ok(LaunchPin {path,_file:file,_pins:pins})
            },
            version @ Version::Staged { .. } => {
                let (path,file,pins) = pin_committed_executable(&self.journal,version)?;
                Ok(LaunchPin {path,_file:file,_pins:pins})
            }
        }
    }
}
