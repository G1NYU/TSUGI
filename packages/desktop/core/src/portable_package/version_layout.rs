//! Windows stable-launcher layout admission. The in-place Setup layout
//! remains a valid legacy version. Fast updates are enabled only by a
//! current-user Setup marker; portable and all-user installs are unchanged.
use super::{hex, Result};
use super::staging::pin_local_parent;
use super::version_inventory::pin_committed_executable;
use super::version_journal::{Journal, JournalStore, Version};
use super::machine_storage::StorageScope;
use std::{fs::{self, File, OpenOptions}, io::Read,
    os::windows::fs::{MetadataExt, OpenOptionsExt}, path::{Path, PathBuf}};

// Protocol 1: the stable launcher remains the migration build; fast payloads
// must preserve compatible profile data for the previous-version rollback.
// A future incompatible profile migration or controller protocol requires
// a separately validated full Setup, not a fast version-pointer trial.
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
    if crate::release_check::launcher_protocol(&root)!=Some(1){return None}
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
    scope: StorageScope,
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
        if crate::release_check::launcher_protocol(&root)!=Some(1){return Err("Stable launcher protocol requires official Setup migration.")}
        let legacy_commit = crate::release_check::local_identity(&root).1.ok_or("Invalid legacy installed identity.")?;
        Self::open_scoped(root,legacy_commit,pins,StorageScope::CurrentUser,true,true)
    }

    /// The caller has pinned and independently admitted its installation
    /// root and trusted metadata. Read-only machine launch never initializes
    /// state or creates locks, even if a stale journal is absent.
    pub(super) fn open_scoped(root:PathBuf,legacy_commit:String,pins:Vec<File>,
        scope:StorageScope,writable:bool,initialize:bool)->Result<Self>{
        let state = root.join(match scope{
            StorageScope::CurrentUser=>STATE_DIR,
            StorageScope::Machine=>super::machine_layout::MACHINE_STATE_DIR,
        });
        let user=scope.policy()?;
        if initialize{
            if !writable{return Err("Read-only version state cannot be initialized.")}
            user.create_root(&state)?;
        }
        user.verify(&state,true)?;
        let journal=JournalStore::open_scoped(&state,scope,writable)?;
        if journal.load()?.is_none(){
            if !initialize{return Err("Missing installed version journal.")}
            for item in fs::read_dir(&state).map_err(|_|"Could not inspect new version state root.")? {
                if item.map_err(|_|"Could not inspect new version state root.")?.file_name() != "version-transaction.lock" {
                    return Err("Unrecognized version state; manual repair is required.");
                }
            }
            journal.replace(None,&Journal::migration(Version::Legacy {commit:legacy_commit.clone()})?)?;
        }
        Ok(Self{root,journal,legacy_commit,scope,_root_pins:pins})
    }

    pub fn root(&self) -> &Path { &self.root }
    pub fn journal(&self) -> &JournalStore { &self.journal }

    /// Called only from the registered Setup maintenance mode, under its
    /// exclusive launch gate. The new legacy payload is already installed.
    /// Reset the selection atomically, then retire only independently
    /// verified owned stages. Damaged/unknown material is preserved.
    pub fn commit_setup(&self)->Result<()> {
        let prior=self.journal.load()?.ok_or("Missing installed version journal.")?;
        let next=Journal::migration(Version::Legacy{commit:self.legacy_commit.clone()})?;
        if prior!=next{self.journal.replace(Some(&prior),&next)?;}
        let cancel=std::sync::atomic::AtomicBool::new(false);
        let versions=match super::version_inventory::recorded_versions(&self.journal){
            Ok(versions)=>versions,
            Err(_)=>{log::warn!("TSUGI manual repair retained unrecognized version state.");return Ok(())}
        };
        for version in versions {
            if super::version_inventory::retire(&self.journal,&version,&cancel).is_err(){
                log::warn!("TSUGI manual repair retained an unverified retired stage.");
            }
        }
        Ok(())
    }

    /// Explicit uninstallation is the sole path that may retire active and
    /// rollback versions. Preflight every exact authenticated inventory
    /// before resetting selection. Unknown or damaged files fail closed.
    pub fn uninstall_versions(self)->Result<()> {
        let preparation=self.journal.preparation_lease()?;
        let versions=super::version_inventory::recorded_versions(&self.journal)?;
        let cancel=std::sync::atomic::AtomicBool::new(false);
        let state=self.journal.root().to_path_buf();
        let user=self.scope.policy()?;
        let mut allowed=std::collections::BTreeSet::from(["active-version.json".to_owned(),"version-transaction.lock".to_owned(),"version-preparation.lock".to_owned()]);
        for version in &versions{
            super::version_inventory::verify_retirable(&self.journal,version,&cancel)?;
            if let Version::Staged{nonce,..}=version{
                allowed.insert(format!("stage-{nonce}.json"));
                allowed.insert(format!("tsugi-package-stage-{nonce}"));
            }
        }
        for item in fs::read_dir(&state).map_err(|_|"Could not inspect version state during uninstall.")?{
            let name=item.map_err(|_|"Could not inspect version state during uninstall.")?.file_name().into_string().map_err(|_|"Unknown version state preserved.")?;
            if !allowed.contains(&name){return Err("Unknown version state preserved; nothing removed.")}
        }
        let prior=self.journal.load()?.ok_or("Missing installed version journal.")?;
        let fallback=Journal::migration(Version::Legacy{commit:self.legacy_commit.clone()})?;
        if prior!=fallback{self.journal.replace(Some(&prior),&fallback)?;}
        for version in &versions{super::version_inventory::retire(&self.journal,version,&cancel)?;}
        let (_, _parent_pins)=pin_local_parent(&self.root)?;
        drop(preparation);
        drop(self);
        let root_pin=super::version_inventory::retirement_pin(&state,true)?;
        user.verify(&state,true)?;
        let mut files=Vec::new();
        for name in ["active-version.json","version-transaction.lock","version-preparation.lock"]{
            let path=state.join(name);
            if name=="version-preparation.lock"&&!path.exists(){continue}
            let mut file=super::version_inventory::retirement_pin(&path,false)?;
            user.verify_descendant(&path,false)?;
            if name=="active-version.json"{
                let mut bytes=Vec::new();
                (&mut file).take(4097).read_to_end(&mut bytes).map_err(|_|"Could not verify final version journal.")?;
                if Journal::decode(&bytes)?!=fallback{return Err("Version journal changed during uninstall.")}
            }else if file.metadata().map_err(|_|"Could not inspect version lock.")?.len()!=0{
                return Err("Invalid owned version lock.")
            }
            files.push(file);
        }
        for file in files{super::version_inventory::delete_pinned(file)?;}
        super::version_inventory::delete_pinned(root_pin)
    }

    /// Only the exact pending machine trial may be launched by the
    /// originating unelevated supervisor. The ordinary launcher never calls
    /// this with a transaction supplied by a renderer or command line.
    pub fn trial_executable(&self,transaction:&str)->Result<LaunchPin>{
        if self.scope!=StorageScope::Machine{return Err("Machine trial requires machine state.")}
        let state=self.journal.load()?.ok_or("Missing installed version journal.")?;
        let (path,file,pins)=super::version_inventory::pin_machine_trial_executable(&self.journal,state.trial(transaction)?)?;
        Ok(LaunchPin{path,_file:file,_pins:pins})
    }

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
