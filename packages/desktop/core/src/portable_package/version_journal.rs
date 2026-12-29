//! Durable state-machine vocabulary for a versioned Windows installation.
//!
//! The active version is never changed until the independently verified
//! candidate actually starts. A pending launch is a trial owned by the
//! update transaction, not the normal launcher's default. If that owner
//! dies, normal startup still has the last committed version.
//!
//! The journal is deliberately not a package trust oracle: the caller must
//! retain the verified stage and lock before beginning or confirming a trial.
use serde::{Deserialize, Serialize};
use super::{hex, Result};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, tag = "layout", rename_all = "kebab-case")]
pub enum Version {
    /// The current in-place Setup layout, retained for the migration release.
    Legacy { commit: String },
    /// A private, independently verified stage; only safe fixed-format
    /// identifiers are ever used to derive its directory path.
    Staged {
        commit: String,
        nonce: String,
        package_sha256: String,
        tree_sha256: String,
    },
}

impl Version {
    fn valid(&self) -> bool {
        match self {
            Self::Legacy { commit } => hex(commit, 40),
            Self::Staged { commit, nonce, package_sha256, tree_sha256 } =>
                hex(commit, 40) && hex(nonce, 32) &&
                hex(package_sha256, 64) && hex(tree_sha256, 64),
        }
    }

    fn same_slot(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::Legacy { .. }, Self::Legacy { .. }) => true,
            (Self::Staged { nonce:a, .. }, Self::Staged { nonce:b, .. }) => a == b,
            _ => false,
        }
    }

    pub fn commit(&self) -> &str {
        match self {
            Self::Legacy { commit } | Self::Staged { commit, .. } => commit,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Trial {
    transaction: String,
    target: Version,
    #[serde(default,skip_serializing_if="Option::is_none")]
    machine: Option<MachineTrialOwner>,
}

/// Numeric process handles are never serialized. The protected machine
/// journal binds the exact original ordinary broker and then the exact
/// launched child by immutable kernel process identity, not secret nonce.
#[derive(Debug,Clone,PartialEq,Eq,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MachineTrialOwner {
    pub broker_pid:u32,
    pub broker_created:u64,
    pub session:u32,
    pub user_sid:String,
    pub child:Option<MachineTrialChild>,
}
#[derive(Debug,Clone,PartialEq,Eq,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MachineTrialChild {pub pid:u32,pub created:u64}
impl MachineTrialOwner {
    fn valid(&self)->bool{
        self.broker_pid>0&&self.broker_created>0&&self.session>0&&
        self.user_sid.len()<=184&&self.user_sid.starts_with("S-1-")&&
        self.user_sid[4..].split('-').all(|v|!v.is_empty()&&v.bytes().all(|b|b.is_ascii_digit()))&&
        self.child.as_ref().is_none_or(|v|v.pid>0&&v.pid!=self.broker_pid&&v.created>=self.broker_created)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Journal {
    format: u8,
    active: Version,
    previous: Option<Version>,
    trial: Option<Trial>,
}

impl Journal {
    pub fn migration(legacy: Version) -> Result<Self> {
        if !matches!(legacy, Version::Legacy { .. }) || !legacy.valid() {
            return Err("Invalid installed version identity.");
        }
        Ok(Self { format: 1, active: legacy, previous: None, trial: None })
    }

    pub fn decode(bytes: &[u8]) -> Result<Self> {
        if bytes.len() > 4096 { return Err("Version journal exceeds size limit."); }
        let journal: Self = serde_json::from_slice(bytes)
            .map_err(|_| "Invalid version journal.")?;
        if !journal.valid() { return Err("Invalid version journal."); }
        Ok(journal)
    }

    pub fn encode(&self) -> Result<Vec<u8>> {
        if !self.valid() { return Err("Invalid version journal."); }
        serde_json::to_vec(self).map_err(|_| "Could not encode version journal.")
    }

    fn valid(&self) -> bool {
        self.format == 1 && self.active.valid() &&
        self.previous.as_ref().is_none_or(|v| v.valid() && v.commit() != self.active.commit() && !v.same_slot(&self.active)) &&
        self.trial.as_ref().is_none_or(|t| hex(&t.transaction, 32) &&
            t.target.valid() && matches!(t.target, Version::Staged { .. }) &&
            t.machine.as_ref().is_none_or(MachineTrialOwner::valid) &&
            t.target.commit() != self.active.commit() && !t.target.same_slot(&self.active) &&
            self.previous.as_ref().is_none_or(|v| v.commit() != t.target.commit() && !v.same_slot(&t.target)))
    }

    /// The only selection ordinary launch may use, including recovery after
    /// a terminated updater. Uncommitted trials must never auto-promote.
    pub fn active(&self) -> &Version { &self.active }
    pub fn previous(&self) -> Option<&Version> { self.previous.as_ref() }
    pub fn has_trial(&self)->bool { self.trial.is_some() }
    pub(super) fn references(&self, version: &Version) -> bool {
        self.active.same_slot(version) ||
            self.previous.as_ref().is_some_and(|v| v.same_slot(version)) ||
            self.trial.as_ref().is_some_and(|t| t.target.same_slot(version))
    }

    /// The exclusive update owner selects an exact verified candidate. The
    /// independent release check is responsible for preventing downgrades.
    pub fn begin(&mut self, transaction: String, target: Version) -> Result<()> {
        if self.trial.is_some() || !hex(&transaction, 32) || !target.valid() ||
            !matches!(target, Version::Staged { .. }) ||
            target.commit() == self.active.commit() || target.same_slot(&self.active) ||
            self.previous.as_ref().is_some_and(|v| v.commit() == target.commit() || v.same_slot(&target))
        {
            return Err("Invalid or conflicting version trial.");
        }
        self.trial = Some(Trial { transaction, target, machine:None });
        Ok(())
    }

    pub fn begin_machine(&mut self,transaction:String,target:Version,owner:MachineTrialOwner)->Result<()>{
        if !owner.valid()||owner.child.is_some(){return Err("Invalid machine trial owner.")}
        self.begin(transaction,target)?;
        self.trial.as_mut().expect("begun trial").machine=Some(owner);
        Ok(())
    }
    pub fn machine_trial_owner(&self,transaction:&str)->Result<&MachineTrialOwner>{
        self.trial.as_ref().filter(|v|v.transaction==transaction).and_then(|v|v.machine.as_ref())
            .ok_or("Machine trial owner is not authenticated.")
    }
    pub fn bind_machine_child(&mut self,transaction:&str,child:MachineTrialChild)->Result<()>{
        let owner=self.trial.as_mut().filter(|v|v.transaction==transaction).and_then(|v|v.machine.as_mut())
            .ok_or("Machine trial owner is not authenticated.")?;
        if owner.child.is_some()||child.pid==0||child.pid==owner.broker_pid||child.created<owner.broker_created{
            return Err("Invalid or conflicting machine trial child.")
        }
        owner.child=Some(child);
        Ok(())
    }
    pub fn trial(&self, transaction: &str) -> Result<&Version> {
        self.trial.as_ref().filter(|t| t.transaction == transaction)
            .map(|t| &t.target).ok_or("Version trial does not belong to this transaction.")
    }

    /// Only call after a trusted launch-readiness acknowledgment from the
    /// exact new child, while its immutable stage remains verified.
    pub fn confirm(&mut self, transaction: &str, launched: &Version) -> Result<()> {
        if self.trial(transaction)? != launched ||
            self.trial.as_ref().and_then(|v|v.machine.as_ref()).is_some_and(|v|v.child.is_none()) {
            return Err("Started version differs from verified trial.");
        }
        let target = self.trial.take().expect("checked trial").target;
        self.previous = Some(std::mem::replace(&mut self.active, target));
        Ok(())
    }

    /// Rollback is a journal change only: the previous committed payload
    /// has never been copied over or removed.
    pub fn abandon(&mut self, transaction: &str) -> Result<()> {
        self.trial(transaction)?;
        self.trial = None;
        Ok(())
    }

    /// A new exclusive owner may clear a stranded trial after it has proven
    /// the former update owner/child has exited. No files are removed here.
    pub fn recover_abandoned(&mut self) { self.trial = None; }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn legacy() -> Version { Version::Legacy { commit: "a".repeat(40) } }
    fn staged(commit: char) -> Version {
        Version::Staged {
            commit: commit.to_string().repeat(40), nonce: commit.to_string().repeat(32),
            package_sha256: "e".repeat(64), tree_sha256: "f".repeat(64),
        }
    }
    fn token() -> String { "1".repeat(32) }

    #[test]
    fn machine_trial_must_bind_exact_child_before_commit(){
        let mut state=Journal::migration(legacy()).unwrap();
        let owner=MachineTrialOwner{broker_pid:10,broker_created:100,session:2,
            user_sid:"S-1-5-21-123".into(),child:None};
        state.begin_machine(token(),staged('b'),owner.clone()).unwrap();
        assert_eq!(state.machine_trial_owner(&token()).unwrap(),&owner);
        assert!(state.confirm(&token(),&staged('b')).is_err());
        assert!(state.bind_machine_child(&token(),MachineTrialChild{pid:10,created:110}).is_err());
        assert!(state.bind_machine_child(&token(),MachineTrialChild{pid:11,created:99}).is_err());
        state.bind_machine_child(&token(),MachineTrialChild{pid:11,created:120}).unwrap();
        assert!(state.bind_machine_child(&token(),MachineTrialChild{pid:12,created:121}).is_err());
        let decoded=Journal::decode(&state.encode().unwrap()).unwrap();
        assert_eq!(decoded.machine_trial_owner(&token()).unwrap().child.as_ref().unwrap().pid,11);
        state.confirm(&token(),&staged('b')).unwrap();
        assert_eq!(state.active(),&staged('b'));
    }

    #[test]
    fn trial_is_never_the_default_on_restart() {
        let mut state = Journal::migration(legacy()).unwrap();
        state.begin(token(), staged('b')).unwrap();
        let mut restarted = Journal::decode(&state.encode().unwrap()).unwrap();
        assert_eq!(restarted.active(), &legacy());
        assert_eq!(restarted.trial(&token()).unwrap(), &staged('b'));
        restarted.recover_abandoned();
        assert_eq!(restarted.active(), &legacy());
        assert!(restarted.trial(&token()).is_err());
    }

    #[test]
    fn exact_acknowledgment_promotes_and_retains_previous() {
        let mut state = Journal::migration(legacy()).unwrap();
        state.begin(token(), staged('b')).unwrap();
        assert!(state.confirm(&"2".repeat(32), &staged('b')).is_err());
        assert!(state.confirm(&token(), &staged('c')).is_err());
        assert_eq!(state.active(), &legacy());
        state.confirm(&token(), &staged('b')).unwrap();
        assert_eq!(state.active(), &staged('b'));
        assert_eq!(state.previous(), Some(&legacy()));
        assert!(state.confirm(&token(), &staged('b')).is_err());
        assert_eq!(Journal::decode(&state.encode().unwrap()).unwrap(), state);
    }

    #[test]
    fn refuses_wrong_owner_conflicts_and_reuse() {
        let mut state = Journal::migration(legacy()).unwrap();
        assert!(state.begin(token(), staged('a')).is_err());
        assert!(state.begin(token(), staged('/')).is_err());
        assert!(state.begin("../escape".into(), staged('b')).is_err());
        state.begin(token(), staged('b')).unwrap();
        assert!(state.begin("2".repeat(32), staged('c')).is_err());
        assert!(state.abandon("old").is_err());
        state.abandon(&token()).unwrap();
        assert_eq!(state.active(), &legacy());
    }

    #[test]
    fn malformed_or_oversized_state_is_refused() {
        assert!(Journal::decode(&[b' '; 4097]).is_err());
        let state = Journal::migration(legacy()).unwrap();
        let mut value: serde_json::Value = serde_json::from_slice(&state.encode().unwrap()).unwrap();
        value["format"] = 2.into();
        assert!(Journal::decode(&serde_json::to_vec(&value).unwrap()).is_err());
        value["format"] = 1.into();
        value["active"]["commit"] = "../malicious".into();
        assert!(Journal::decode(&serde_json::to_vec(&value).unwrap()).is_err());
    }
}

// The on-disk journal is owned by a private, pre-admitted version-state
// directory under the stable install root. This layer does not decide whether
// a manually chosen directory is a TSUGI install, nor whether a stage is trusted.
use super::machine_storage::{StorageScope, VersionStorage};
#[cfg(test)]
use crate::read_runtime::private_storage::CurrentUser;
use super::staging::pin_local_parent;
use std::{fs::{self, File, OpenOptions}, io::{Read, Write},
    os::windows::{ffi::OsStrExt, fs::{MetadataExt, OpenOptionsExt}},
    path::{Path, PathBuf}};

const JOURNAL: &str = "active-version.json";
const LOCK: &str = "version-transaction.lock";
const PREPARATION_LOCK: &str = "version-preparation.lock";
const OPEN_REPARSE_POINT: u32 = 0x0020_0000;
const REPARSE_POINT: u32 = 0x400;
const MOVEFILE_REPLACE_EXISTING: u32 = 1;
const MOVEFILE_WRITE_THROUGH: u32 = 8;

#[link(name = "kernel32")]
unsafe extern "system" {
    fn MoveFileExW(existing: *const u16, destination: *const u16, flags: u32) -> i32;
}

/// Holds a cross-process file lock and ancestor pins. The private root is
/// supplied by the trusted installation locator, never renderer input.
pub struct JournalStore {
    root: PathBuf,
    user: VersionStorage,
    scope: StorageScope,
    _pins: Vec<File>,
    _lock: Option<File>,
}

pub struct PreparationLease {
    root:PathBuf,
    scope: StorageScope,
    _pins:Vec<File>,
    _lock:File,
}
impl PreparationLease {
    pub(super) fn root(&self)->&Path { &self.root }
    pub(super) fn scope(&self)->StorageScope {self.scope}
}

impl JournalStore {
    /// This does not create/adopt the root. Migration must create and
    /// authenticate the private version-state root separately.
    pub fn open(root: &Path) -> Result<Self> {
        Self::open_scoped(root,StorageScope::CurrentUser,true)
    }

    /// The machine launcher may read only. It never creates or locks (writes)
    /// any machine state and cannot mutate selection through this store.
    pub(super) fn open_scoped(root:&Path,scope:StorageScope,writable:bool)->Result<Self>{
        let (root, pins) = pin_local_parent(root)?;
        let user = scope.policy()?;
        user.verify(&root, true)?;
        let lock = if writable { Some(open_lock(&root,&user,LOCK)?) } else {None};
        Ok(Self {root,user,scope,_pins:pins,_lock:lock})
    }
    pub(super) fn scope(&self)->StorageScope {self.scope}
    pub(super) fn require_writer(&self)->Result<()> {
        self._lock.as_ref().map(|_|()).ok_or("Read-only version state cannot be modified.")
    }

    pub(super) fn root(&self) -> &Path { &self.root }

    /// Separate private lock for preparation. The controller may release
    /// its launch-selection lock while transfer/READY waits without allowing
    /// a second preparation controller to stage for the same installation.
    pub fn preparation_lease(&self) -> Result<PreparationLease> {
        self.require_writer()?;
        let (root,pins)=pin_local_parent(&self.root)?;
        let lock=open_lock(&root,&self.user,PREPARATION_LOCK)?;
        Ok(PreparationLease{root,scope:self.scope,_pins:pins,_lock:lock})
    }

    pub fn load(&self) -> Result<Option<Journal>> {
        let path = self.root.join(JOURNAL);
        // Machine readers may observe the old or the complete new durable
        // record while the privileged writer atomically replaces it.
        // Never block the writer's CAS with a read-only machine handle.
        let share=if self.scope==StorageScope::Machine{1|4}else{1};
        let file = match OpenOptions::new().read(true).share_mode(share)
            .custom_flags(OPEN_REPARSE_POINT).open(&path)
        {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err("Could not open version journal."),
        };
        self.user.verify_opened(&path,&file,false)?;
        let meta = file.metadata().map_err(|_| "Could not inspect version journal.")?;
        if !meta.is_file() || meta.len() > 4096 || meta.file_attributes() & REPARSE_POINT != 0 {
            return Err("Invalid version journal file.");
        }
        let mut bytes = Vec::new();
        file.take(4097).read_to_end(&mut bytes).map_err(|_| "Could not read version journal.")?;
        Journal::decode(&bytes).map(Some)
    }

    /// Compare-and-replace while retaining the exclusive cross-process
    /// lock. Flush the complete replacement before same-volume rename.
    /// No active record is ever edited in place. A failure leaves either
    /// the complete old record or complete new record, not mixed fields.
    pub fn replace(&self, expected: Option<&Journal>, next: &Journal) -> Result<()> {
        self.require_writer()?;
        if self.load()?.as_ref() != expected { return Err("Version journal changed."); }
        let bytes = next.encode()?;
        let mut nonce = [0u8; 16];
        getrandom::fill(&mut nonce).map_err(|_| "Could not allocate version transaction identity.")?;
        let nonce: String = nonce.iter().map(|b| format!("{b:02x}")).collect();
        let temp = self.root.join(format!("journal-{nonce}.tmp"));
        let target = self.root.join(JOURNAL);
        let file = self.user.create_file(&temp,false,1)
            .map_err(|_| "Could not create version journal replacement.")?;
        let result = (|| {
            let mut file = file;
            self.user.verify_opened(&temp,&file,false)?;
            file.write_all(&bytes).and_then(|_| file.sync_all())
                .map_err(|_| "Could not flush version journal replacement.")?;
            drop(file);
            // Do not truncate or unlink the prior journal. Rename atomically
            // inside its pinned local private directory, and request write-through.
            let source = wide(&temp)?;
            let destination = wide(&target)?;
            let flags = MOVEFILE_WRITE_THROUGH |
                if expected.is_some() { MOVEFILE_REPLACE_EXISTING } else { 0 };
            // SAFETY: paths are NUL-terminated live local wide strings.
            if unsafe { MoveFileExW(source.as_ptr(), destination.as_ptr(), flags) } == 0 {
                return Err("Could not atomically replace version journal.");
            }
            Ok(())
        })();
        // Only the exact exclusively created temporary pathname is eligible;
        // never recurse, remove unknown content, or remove the active record.
        if result.is_err() && self.user.verify_descendant(&temp, false).is_ok() {
            let _ = fs::remove_file(&temp);
        }
        result
    }
}

fn open_lock(root:&Path,user:&VersionStorage,name:&str)->Result<File>{
        let lock_path = root.join(name);
        let lock = match user.create_file(&lock_path,true,3)
        {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                user.verify_descendant(&lock_path, false)?;
                OpenOptions::new().read(true).write(true).share_mode(3)
                    .custom_flags(OPEN_REPARSE_POINT).open(&lock_path)
                    .map_err(|_| "Could not open version transaction lock.")?
            },
            Err(_) => return Err("Could not create version transaction lock."),
        };
        user.verify_descendant(&lock_path, false)?;
        let meta = lock.metadata().map_err(|_| "Could not inspect version transaction lock.")?;
        if !meta.is_file() || meta.len() != 0 || meta.file_attributes() & REPARSE_POINT != 0 {
            return Err("Invalid version transaction lock.");
        }
        lock.try_lock().map_err(|_| "Another version transaction is active.")?;

        Ok(lock)
}

fn wide(path: &Path) -> Result<Vec<u16>> {
    let mut result: Vec<u16> = path.as_os_str().encode_wide().collect();
    if result.contains(&0) { return Err("Invalid version journal path."); }
    result.push(0);
    Ok(result)
}

#[cfg(test)]
mod disk_tests {
    use super::*;
    #[test]
    #[ignore = "requires actual elevated Windows test token"]
    fn machine_journal_writer_and_readonly_selection_do_not_share_write_authority(){
        let mut nonce=[0u8;16];getrandom::fill(&mut nonce).unwrap();
        let name=nonce.iter().map(|b|format!("{b:02x}")).collect::<String>();
        let root=std::env::temp_dir().join(format!("tsugi-machine-journal-{name}"));
        let policy=StorageScope::Machine.policy().unwrap();
        assert!(policy.create_root(&root).unwrap());
        let original=Journal::migration(Version::Legacy{commit:"a".repeat(40)}).unwrap();
        {
            let writer=JournalStore::open_scoped(&root,StorageScope::Machine,true).unwrap();
            writer.replace(None,&original).unwrap();
            let reader=JournalStore::open_scoped(&root,StorageScope::Machine,false).unwrap();
            assert_eq!(reader.load().unwrap(),Some(original.clone()));
            assert!(reader.replace(Some(&original),&original).is_err());
            assert!(reader.preparation_lease().is_err());
            assert!(JournalStore::open_scoped(&root,StorageScope::CurrentUser,true).is_err());
            policy.verify_descendant(&root.join(JOURNAL),false).unwrap();
            policy.verify_descendant(&root.join(LOCK),false).unwrap();
        }
        fs::remove_file(root.join(JOURNAL)).unwrap();
        fs::remove_file(root.join(LOCK)).unwrap();
        fs::remove_dir(&root).unwrap();
    }
    #[test]
    fn exclusive_owner_durable_replace_and_interrupted_trial() {
        let mut nonce = [0u8; 16];
        getrandom::fill(&mut nonce).unwrap();
        let name: String = nonce.iter().map(|b| format!("{b:02x}")).collect();
        let root = std::env::temp_dir().join(format!("tsugi-version-journal-test-{name}"));
        let user = CurrentUser::get().unwrap();
        assert!(user.create_root(&root).unwrap());
        {
            let store = JournalStore::open(&root).unwrap();
            assert!(JournalStore::open(&root).is_err());
            assert!(store.load().unwrap().is_none());
            let legacy = Version::Legacy { commit: "a".repeat(40) };
            let old = Journal::migration(legacy.clone()).unwrap();
            store.replace(None, &old).unwrap();
            assert!(store.replace(None, &old).is_err());
            let mut trial = old.clone();
            let candidate = Version::Staged { commit: "b".repeat(40), nonce: "c".repeat(32),
                package_sha256: "d".repeat(64), tree_sha256: "e".repeat(64) };
            trial.begin("f".repeat(32), candidate).unwrap();
            store.replace(Some(&old), &trial).unwrap();
            assert!(store.replace(Some(&old), &old).is_err());
            assert_eq!(store.load().unwrap().unwrap().active(), &legacy);
            // Drop this owner with its trial uncommitted (crash-equivalent
            // lock release). Fresh launch selects previous active version.
        }
        {
            let store = JournalStore::open(&root).unwrap();
            let stranded = store.load().unwrap().unwrap();
            assert!(matches!(stranded.active(), Version::Legacy { .. }));
            let mut recovered = stranded.clone();
            recovered.recover_abandoned();
            store.replace(Some(&stranded), &recovered).unwrap();
            assert_eq!(store.load().unwrap(), Some(recovered));
        }
        fs::remove_file(root.join(JOURNAL)).unwrap();
        fs::remove_file(root.join(LOCK)).unwrap();
        fs::remove_dir(&root).unwrap();
    }
}
