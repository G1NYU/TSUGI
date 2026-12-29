//! Disposable verified extraction. No live application path is accepted and
//! no executable is started. This is a package staging/readback diagnostic,
//! not the persistent replacement transaction or an independent trust check.
use super::*;
use super::version_journal::{JournalStore, PreparationLease, Version};
use super::version_inventory::{Inventory, InventoryFile, retirement_pin, delete_pinned};
use super::machine_storage::{StorageScope, VersionStorage};
use std::{io::Write, os::windows::{ffi::OsStrExt, io::AsRawHandle}};
use windows_sys::Win32::Storage::FileSystem::{BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle};

const STAGE_MARGIN: u64 = 32 * 1024 * 1024;
const STAGE_DIRECTORY_LIMIT: usize = 8192;
const OPEN_REPARSE_POINT: u32 = 0x0020_0000;
const BACKUP_SEMANTICS: u32 = 0x0200_0000;

#[link(name = "kernel32")]
unsafe extern "system" {
    fn GetDiskFreeSpaceExW(directory: *const u16, available: *mut u64,
                          total: *mut u64, total_free: *mut u64) -> i32;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StagingReport {
    pub package: PackageReport,
    pub files: usize,
    pub directories: usize,
    pub tree_sha256: String,
}

pub(super) fn pin_directory(path: &Path) -> Result<File> {
    // No delete sharing: while this handle lives the directory itself cannot
    // be renamed out from under descendant path operations.
    let file = OpenOptions::new().access_mode(0x80).share_mode(3)
        .custom_flags(OPEN_REPARSE_POINT | BACKUP_SEMANTICS)
        .open(path).map_err(|_| "Could not pin staging directory.")?;
    let meta = file.metadata().map_err(|_| "Could not inspect staging directory.")?;
    if !meta.is_dir() || meta.file_attributes() & REPARSE_POINT != 0 {
        return Err("Staging directory is redirected or not an ordinary directory.");
    }
    Ok(file)
}

// Stage write/seal pins deliberately deny deletion and are not opened
// with DELETE access. After releasing one, only a handle whose exact
// filesystem identity still matches the live pin is eligible for disposal.
type FileIdentity = (u32,u32,u32);

fn pinned_identity(file: &File, directory: bool) -> Result<FileIdentity> {
    let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
    // SAFETY: this is an owned live file handle and an initialized out buffer.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle() as _, &mut info) } == 0 ||
        info.dwFileAttributes & REPARSE_POINT != 0 ||
        (!directory && info.nNumberOfLinks != 1) {
        return Err("Could not identify owned staged object.");
    }
    Ok((info.dwVolumeSerialNumber,info.nFileIndexHigh,info.nFileIndexLow))
}

fn verify_stage_owner(user: &VersionStorage, path: &Path, directory: bool, root: bool) -> Result<()> {
    if root { user.verify(path,directory) } else { user.verify_descendant(path,directory) }
}

fn dispose_identity(user:&VersionStorage,path:&Path,identity:FileIdentity,directory:bool,root:bool)->Result<()> {
    let pin = retirement_pin(path,directory)?;
    if pinned_identity(&pin,directory)? != identity { return Err("Owned staged object identity changed."); }
    verify_stage_owner(user,path,directory,root)?;
    delete_pinned(pin)
}

fn dispose_exact(user:&VersionStorage,path:&Path,pin:File,directory:bool,root:bool)->Result<()> {
    let identity=pinned_identity(&pin,directory)?;
    verify_stage_owner(user,path,directory,root)?;
    drop(pin);
    dispose_identity(user,path,identity,directory,root)
}

pub(super) fn pin_local_parent(path: &Path) -> Result<(PathBuf, Vec<File>)> {
    let path = std::path::absolute(path).map_err(|_| "Invalid staging parent.")?;
    let mut current = PathBuf::new();
    let mut pins = Vec::new();
    for component in path.components() {
        match component {
            Component::Prefix(prefix) if matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_)) => {
                current.push(component.as_os_str());
                continue;
            }
            Component::RootDir => current.push(component.as_os_str()),
            Component::Normal(part) if !part.to_string_lossy().contains(':') => current.push(part),
            _ => return Err("Staging requires an ordinary local parent."),
        }
        pins.push(pin_directory(&current)?);
    }
    if pins.is_empty() || current != path { return Err("Invalid staging parent."); }
    Ok((path, pins))
}

fn require_space(available: u64, unpacked: u64) -> Result<()> {
    let needed = unpacked.checked_add(STAGE_MARGIN).ok_or("Staging size exceeds limit.")?;
    if unpacked > MAX_UNPACKED || available < needed {
        return Err("Insufficient disk space for verified package staging.");
    }
    Ok(())
}

fn check_space(parent: &Path, unpacked: u64) -> Result<()> {
    let mut wide: Vec<u16> = parent.as_os_str().encode_wide().collect();
    if wide.contains(&0) { return Err("Invalid staging parent."); }
    wide.push(0);
    let mut available = 0u64;
    // SAFETY: the path is terminated and the output points to a live u64.
    if unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut available, std::ptr::null_mut(), std::ptr::null_mut()) } == 0 {
        return Err("Could not measure free space for verified package staging.");
    }
    require_space(available, unpacked)
}

struct StagedFile {
    file: File,
    bytes: u64,
    digest: String,
}

struct Stage {
    root: PathBuf,
    user: VersionStorage,
    _parent_pins: Vec<File>,
    root_pin: Option<File>,
    directories: BTreeMap<String, Option<File>>,
    files: BTreeMap<String, StagedFile>,
    closed: bool,
}

impl Stage {
    fn new(unpacked: u64) -> Result<Self> {
        Self::new_in(&std::env::temp_dir(), unpacked,StorageScope::CurrentUser)
    }

    fn new_in(parent: &Path, unpacked: u64, scope:StorageScope) -> Result<Self> {
        let (parent, parent_pins) = pin_local_parent(parent)?;
        check_space(&parent, unpacked)?;
        let user = scope.policy().map_err(|_| "Could not identify private staging owner.")?;
        let mut nonce = [0u8; 16];
        getrandom::fill(&mut nonce).map_err(|_| "Could not allocate private staging identity.")?;
        let nonce: String = nonce.iter().map(|b| format!("{b:02x}")).collect();
        let root = parent.join(format!("tsugi-package-stage-{nonce}"));
        if !user.create_root(&root).map_err(|_| "Could not create private staging directory.")? {
            return Err("Staging directory already exists.");
        }
        // Record ownership immediately. Drop only attempts exact empty-dir
        // cleanup when verification/pinning fails during construction.
        let mut stage = Self { root, user, _parent_pins: parent_pins,
            root_pin:None, directories:BTreeMap::new(), files:BTreeMap::new(), closed:false };
        stage.user.verify(&stage.root, true)?;
        stage.root_pin = Some(pin_directory(&stage.root)?);
        Ok(stage)
    }

    fn directory(&mut self, relative: &str) -> Result<()> {
        if relative.is_empty() { return Ok(()); }
        let mut prefix = String::new();
        for part in relative.split('/') {
            if !safe_component(part) { return Err("Unsafe staging directory name."); }
            if !prefix.is_empty() { prefix.push('/'); }
            prefix.push_str(part);
            if let Some(pin) = self.directories.get(&prefix) {
                if pin.is_none() { return Err("Incomplete staging directory."); }
                continue;
            }
            if self.directories.len() >= STAGE_DIRECTORY_LIMIT { return Err("Too many staging directories."); }
            let path = self.root.join(&prefix);
            self.user.create_dir(&path)?;
            self.directories.insert(prefix.clone(), None);
            self.user.verify_descendant(&path, true)?;
            self.directories.insert(prefix.clone(), Some(pin_directory(&path)?));
        }
        Ok(())
    }

    #[cfg(test)]
    fn write_entry(&mut self, entry: &Entry, reader: &mut impl Read, cancel: &AtomicBool) -> Result<()> {
        self.write_entry_capture(entry,reader,cancel,0).map(|_|())
    }

    fn write_entry_capture(&mut self, entry: &Entry, reader: &mut impl Read, cancel: &AtomicBool,
        capture:usize) -> Result<Vec<u8>> {
        canceled(cancel)?;
        let relative = safe_name(&entry.name, entry.directory)?;
        if entry.directory {
            check_empty_entry(entry,reader,cancel)?;
            self.directory(relative)?;
            return Ok(Vec::new());
        }
        self.write_named_file(relative, entry, reader, cancel,capture)
    }

    fn write_named_file(&mut self, relative: &str, entry: &Entry, reader: &mut impl Read, cancel: &AtomicBool,
        capture:usize) -> Result<Vec<u8>> {
        if let Some((parent, _)) = relative.rsplit_once('/') { self.directory(parent)?; }
        if self.files.contains_key(relative) { return Err("Duplicate staged file."); }
        let path = self.root.join(relative);
        let file = self.user.create_file(&path,true,1).map_err(|_| "Could not exclusively create staged file.")?;
        // Keep the original file handle throughout extraction/readback. Other
        // processes cannot write or delete it while staged verification runs.
        self.files.insert(relative.to_owned(), StagedFile{file, bytes:entry.size, digest:String::new()});
        self.user.verify_descendant(&path, false)?;
        let staged = self.files.get_mut(relative).expect("recorded staged file");
        let mut buffer = [0u8; 64 * 1024];
        let mut limited = reader.take(entry.size + 1);
        let mut count = 0u64;
        let mut crc = crc32fast::Hasher::new();
        let mut digest = Sha256::new();
        let mut prefix=Vec::with_capacity(capture.min(entry.size as usize));
        loop {
            canceled(cancel)?;
            let n = limited.read(&mut buffer).map_err(|_| "Could not decode staged package entry.")?;
            if n == 0 { break; }
            count += n as u64;
            if count > entry.size { return Err("Staged entry exceeded declared size."); }
            staged.file.write_all(&buffer[..n]).map_err(|_| "Could not write staged package (disk may be full).")?;
            crc.update(&buffer[..n]);
            digest.update(&buffer[..n]);
            let keep=n.min(capture.saturating_sub(prefix.len()));
            prefix.extend_from_slice(&buffer[..keep]);
        }
        if count != entry.size || crc.finalize() != entry.crc { return Err("Staged entry size or CRC disagrees."); }
        staged.digest = format!("{:x}", digest.finalize());
        Ok(prefix)
    }

    fn verify_inventory(&self, cancel: &AtomicBool, verify_acl: bool) -> Result<()> {
        self.user.verify(&self.root, true)?;
        if self.root_pin.is_none() { return Err("Staging root is not pinned."); }
        let mut seen_files = BTreeSet::new();
        let mut seen_dirs = BTreeSet::new();
        // Scan only known directories, never recurse into an unreviewed path.
        for directory in std::iter::once("").chain(self.directories.keys().map(String::as_str)) {
            canceled(cancel)?;
            let folder = self.root.join(directory);
            for item in fs::read_dir(folder).map_err(|_| "Could not review staged directory.")? {
                canceled(cancel)?;
                let item = item.map_err(|_| "Could not review staged entry.")?;
                let name = item.file_name().into_string().map_err(|_| "Unexpected staged entry name.")?;
                let relative = if directory.is_empty() { name } else { format!("{directory}/{name}") };
                let meta = fs::symlink_metadata(item.path()).map_err(|_| "Could not inspect staged entry.")?;
                if meta.file_attributes() & REPARSE_POINT != 0 { return Err("Redirected staged entry."); }
                if meta.is_dir() && self.directories.get(&relative).is_some_and(Option::is_some) {
                    if verify_acl { self.user.verify_descendant(&item.path(), true)?; }
                    if !seen_dirs.insert(relative) { return Err("Duplicate staged directory."); }
                } else if meta.is_file() && self.files.contains_key(&relative) {
                    if verify_acl { self.user.verify_descendant(&item.path(), false)?; }
                    if !seen_files.insert(relative) { return Err("Duplicate staged file."); }
                } else { return Err("Unexpected staged content."); }
            }
        }
        if seen_files.len() != self.files.len() || seen_dirs.len() != self.directories.len() {
            return Err("Staged inventory is incomplete.");
        }
        Ok(())
    }

    fn verify_contents(&mut self, cancel: &AtomicBool) -> Result<String> {
        self.verify_inventory(cancel,true)?;
        let mut tree = Sha256::new();
        tree.update(b"tsugi-package-stage-v1");
        for relative in self.directories.keys() {
            tree.update(b"d"); tree.update((relative.len() as u64).to_be_bytes()); tree.update(relative.as_bytes());
        }
        for (relative, staged) in &mut self.files {
            canceled(cancel)?;
            let meta = staged.file.metadata().map_err(|_| "Could not inspect staged file.")?;
            if !meta.is_file() || meta.file_attributes() & REPARSE_POINT != 0 ||
                meta.len() != staged.bytes || !hex(&staged.digest, 64) ||
                hash(&mut staged.file, staged.bytes, cancel)? != staged.digest {
                return Err("Staged file readback differs from verified package.");
            }
            tree.update(b"f"); tree.update((relative.len() as u64).to_be_bytes()); tree.update(relative.as_bytes());
            tree.update(staged.bytes.to_be_bytes()); tree.update(staged.digest.as_bytes());
        }
        Ok(format!("{:x}", tree.finalize()))
    }

    // Individual FlushFileBuffers calls are mandatory before exposing a
    // prepared version. They are independent on these private write-pinned
    // files, so issue bounded concurrent requests rather than serially
    // waiting for each file's storage round trip. Every worker is joined
    // before sealing, and any cancellation/failure leaves no ready stage.
    fn flush_files(&self, cancel: &AtomicBool) -> Result<()> {
        canceled(cancel)?;
        let files: Vec<_> = self.files.values().map(|file| &file.file).collect();
        let concurrency = files.len().min(8);
        if concurrency == 0 { return Ok(()); }
        std::thread::scope(|scope| {
            let mut workers = Vec::with_capacity(concurrency);
            let mut outcome = Ok(());
            for lane in 0..concurrency {
                let files = &files;
                match std::thread::Builder::new().spawn_scoped(scope, move || {
                    for file in files.iter().skip(lane).step_by(concurrency) {
                        canceled(cancel)?;
                        file.sync_all().map_err(|_| "Could not flush staged package file.")?;
                    }
                    Ok(())
                }) {
                    Ok(worker) => workers.push(worker),
                    Err(_) => {
                        outcome = Err("Could not schedule staged package flush.");
                        break;
                    }
                }
            }
            for worker in workers {
                if let Err(error) = worker.join().unwrap_or(Err("Staged package flush worker failed.")) {
                    outcome = Err(error);
                }
            }
            outcome
        })
    }

    /// Convert writable extraction handles into read-only deny-write/delete
    /// handles before the candidate can be launched. The bridging handle
    /// denies delete while the original writer is released; full readback
    /// happens after every final read-only pin is acquired, so modified
    /// bytes during the access transition cannot become verified.
    fn seal(&mut self, cancel: &AtomicBool) -> Result<String> {
        self.flush_files(cancel)?;
        for (relative, staged) in &mut self.files {
            canceled(cancel)?;
            let path = self.root.join(relative);
            let bridge = OpenOptions::new().read(true).share_mode(3)
                .custom_flags(OPEN_REPARSE_POINT).open(&path)
                .map_err(|_| "Could not seal staged file.")?;
            staged.file = bridge;
            let pinned = OpenOptions::new().read(true).share_mode(1)
                .custom_flags(OPEN_REPARSE_POINT).open(&path)
                .map_err(|_| "Could not pin sealed staged file.")?;
            staged.file = pinned;
        }
        self.verify_contents(cancel)
    }

    fn installed_marker(&mut self, cancel: &AtomicBool) -> Result<()> {
        // This is the single deterministic conversion of the verified
        // portable layout into the existing native installed layout. The
        // package's .portable entry was verified but never extracted.
        let bytes = b"TSUGI-INSTALLATION-1\n";
        let name = ".tsugi-installed";
        let entry = Entry { name:name.into(), directory:false, flags:0, method:0,
            crc:crc32fast::hash(bytes), compressed:bytes.len() as u64,
            size:bytes.len() as u64, offset:0, data:0 };
        self.write_named_file(name, &entry, &mut &bytes[..], cancel,0).map(|_|())
    }

    fn cleanup(&mut self) -> Result<()> {
        if self.closed { return Ok(()); }
        self.closed = true;
        // No recursive delete. Only files created exclusively by this Stage
        // and empty directories created by this Stage are ever removed.
        // Keep parent/ancestor pins until their child cleanup is complete.
        let mut failed = false;
        for (relative, staged) in std::mem::take(&mut self.files) {
            let path = self.root.join(relative);
            if dispose_exact(&self.user,&path,staged.file,false,false).is_err() { failed = true; }
        }
        for (relative, pin) in std::mem::take(&mut self.directories).into_iter().rev() {
            let path = self.root.join(relative);
            // No initial pin means identity could not be established.
            if pin.is_none_or(|pin|dispose_exact(&self.user,&path,pin,true,false).is_err()) { failed = true; }
        }
        if self.root_pin.take().is_none_or(|pin|dispose_exact(&self.user,&self.root,pin,true,true).is_err()) { failed = true; }
        if failed { Err("Private staging cleanup incomplete; no unreviewed content removed.") } else { Ok(()) }
    }
}

impl Drop for Stage {
    fn drop(&mut self) {
        if self.cleanup().is_err() { log::warn!("Private package staging cleanup incomplete."); }
    }
}

fn check_empty_entry(entry:&Entry,reader:&mut impl Read,cancel:&AtomicBool)->Result<()>{
    canceled(cancel)?;
    let mut buffer=[0u8;1];
    if entry.size!=0||entry.crc!=crc32fast::hash(&[])||
        reader.read(&mut buffer).map_err(|_|"Could not decode empty staged package entry.")?!=0{
        return Err("Empty staged package entry size or CRC disagrees.");
    }
    Ok(())
}

fn extract_source<R: Read + Seek>(mut source: R, expected_bytes: u64, expected_sha256: &str,
    expected_commit: &str, cancel: &AtomicBool, installed: Option<&PreparationLease>) -> Result<(Stage, StagingReport)> {
    // Authenticate the COMPLETE compressed package and review every header,
    // path, bound and required inventory before creating private files.
    // Instead of decoding all bytes then decoding again, validate each
    // entry's CRC/size and PE/build identity during its only extraction.
    // No staged path is exposed or executable until all entries seal and
    // the complete inventory readback succeeds.
    let (package,entries,legacy)=review_package(&mut source,expected_bytes,expected_sha256,expected_commit,cancel)?;
    let unpacked=package.unpacked_bytes;
    let mut archive = ZipArchive::new(&mut source).map_err(|_| "Could not reopen verified package.")?;
    if archive.len() != entries.len() { return Err("Verified package index changed."); }
    let mut stage = match installed {
        Some(lease) => Stage::new_in(lease.root(),unpacked,lease.scope())?,
        None => Stage::new(unpacked)?,
    };
    for (index, entry) in entries.iter().enumerate() {
        canceled(cancel)?;
        let mut file = archive.by_index(index).map_err(|_| "Could not reopen verified entry.")?;
        let method = if entry.method == 0 { CompressionMethod::Stored } else { CompressionMethod::Deflated };
        if file.name() != entry.name || file.size() != entry.size ||
            file.compressed_size() != entry.compressed || file.crc32() != entry.crc ||
            file.compression() != method || file.is_dir() != entry.directory || file.data_start() != Some(entry.data) {
            return Err("Staging entry differs from reviewed ZIP index.");
        }
        let prefix=if installed.is_none()||entry.name!=".portable"{
            stage.write_entry_capture(entry,&mut file,cancel,entry_capture(entry))?
        }else{
            // The sole deterministic installed-layout conversion skips
            // writing the original zero-length portable marker; still read
            // and check the actual entry, exactly as read-only verification.
            check_empty_entry(entry,&mut file,cancel)?;
            Vec::new()
        };
        entry_identity(entry,&prefix,expected_commit,legacy)?;
    }
    let tree_sha256 = if installed.is_some() {
        stage.installed_marker(cancel)?;
        stage.seal(cancel)?
    } else { stage.verify_contents(cancel)? };
    let report = StagingReport { package, files:stage.files.len(), directories:stage.directories.len(), tree_sha256 };
    Ok((stage, report))
}

pub(super) fn probe_source<R: Read + Seek>(source: R, expected_bytes: u64, expected_sha256: &str,
    expected_commit: &str, cancel: &AtomicBool) -> Result<StagingReport> {
    let (mut stage, report) = extract_source(source, expected_bytes, expected_sha256, expected_commit, cancel, None)?;
    stage.cleanup()?;
    Ok(report)
}

/// Verify, extract, read back and remove a package in private temporary
/// storage. The source is opened once with write/delete sharing denied.
/// Accepts no installation or destination path; never installs or executes.
pub fn probe_stage_package(path: &Path, expected_bytes: u64, expected_sha256: &str,
                           expected_commit: &str, cancel: &AtomicBool) -> Result<StagingReport> {
    probe_source(open_package(path)?,expected_bytes,expected_sha256,expected_commit,cancel)
}

/// Owns the independently verified immutable installed candidate and all
/// ancestor/file pins. The future update controller must keep this object
/// alive from preparation through proof of actual application startup.
/// Failed/cancelled preparation only removes exact objects this stage created.
pub struct PreparedVersion {
    stage: Stage,
    report: StagingReport,
    version: Version,
    manifest: PathBuf,
    manifest_pin: Option<File>,
}

impl Drop for PreparedVersion {
    fn drop(&mut self) {
        if self.stage.closed { return; }
        // Failed trial may leave a locked stage; retain its exact inventory
        // for explicit review rather than losing ownership evidence.
        if self.stage.cleanup().is_ok() {
            if let Some(pin)=self.manifest_pin.take() {
                if dispose_exact(&self.stage.user,&self.manifest,pin,false,false).is_err(){
                    log::warn!("Private package staging manifest retained after cleanup.");
                }
            }
        }
    }
}

impl PreparedVersion {
    /// Keep a stranded known stage intact if an exact trial process cannot
    /// be proven exited. Its inventory stays available for later retirement.
    pub fn preserve(mut self) { self.stage.closed = true; }

    pub fn version(&self) -> &Version { &self.version }
    pub fn report(&self) -> &StagingReport { &self.report }
    pub fn executable(&self) -> PathBuf { self.stage.root.join("current").join("Tsugi.exe") }

    /// Final exact shape check immediately before process creation. Every
    /// known byte remains protected by sealed read-only deny-write/delete
    /// handles since full hash readback; reject any inserted unknown name.
    pub fn verify_for_launch(&self) -> Result<()> {
        self.stage.verify_inventory(&AtomicBool::new(false),false)
    }

    /// Commit only after the controller receives proof of readiness from
    /// the exact launched process. Disarm deletion *before* attempting
    /// atomic commit: a failed/ambiguous commit or panic must never remove
    /// the now possibly-active version. Unknown/uncommitted stages are left
    /// for separately authenticated cleanup, not recursively deleted.
    pub fn confirm(mut self, store: &JournalStore, transaction: &str, launched: &Version) -> Result<()> {
        // A live child has reached readiness. Preserve its payload before
        // any fallible journal/ownership step; retirement is separate.
        self.stage.closed = true;
        if self.stage.root.parent() != Some(store.root()) || launched != &self.version {
            return Err("Started candidate does not match the verified stage.");
        }
        let prior = store.load()?.ok_or("Missing version journal.")?;
        let mut next = prior.clone();
        next.confirm(transaction, launched)?;
        self.stage.closed = true;
        store.replace(Some(&prior), &next)
    }
}

pub(super) fn prepare_source<R: Read + Seek>(source: R, expected_bytes: u64,
    expected_sha256: &str, expected_commit: &str, cancel: &AtomicBool,
    lease: &PreparationLease) -> Result<PreparedVersion> {
    let (stage, report) = extract_source(source, expected_bytes, expected_sha256,
        expected_commit, cancel, Some(lease))?;
    let nonce = stage.root.file_name().and_then(|v| v.to_str())
        .and_then(|v| v.strip_prefix("tsugi-package-stage-"))
        .filter(|v| hex(v, 32)).ok_or("Invalid verified stage identity.")?.to_owned();
    let version = Version::Staged { commit:report.package.source_commit.clone(), nonce,
        package_sha256:report.package.sha256.clone(), tree_sha256:report.tree_sha256.clone() };
    let inventory = Inventory { version:version.clone(),
        directories:stage.directories.keys().cloned().collect(),
        files:stage.files.iter().map(|(path,file)| InventoryFile {path:path.clone(),bytes:file.bytes,digest:file.digest.clone()}).collect() };
    let manifest = inventory.write(lease)?;
    // Bind cancellation cleanup to this exact verified manifest handle too.
    let mut manifest_pin=OpenOptions::new().read(true).share_mode(1).custom_flags(OPEN_REPARSE_POINT)
        .open(&manifest).map_err(|_|"Could not pin installed stage inventory.")?;
    stage.user.verify_descendant(&manifest,false)?;
    let expected=serde_json::to_vec(&inventory).map_err(|_|"Could not encode installed stage inventory.")?;
    let mut recorded=Vec::new();
    (&mut manifest_pin).take(expected.len() as u64+1).read_to_end(&mut recorded)
        .map_err(|_|"Could not read installed stage inventory.")?;
    if recorded!=expected || pinned_identity(&manifest_pin,false).is_err(){
        return Err("Installed stage inventory changed during preparation.");
    }
    Ok(PreparedVersion { stage, report, version, manifest, manifest_pin:Some(manifest_pin) })
}

/// Prepare only under an exclusively locked, previously admitted private
/// version-state root. Source and digest come from the trusted release check.
pub fn prepare_version(path: &Path, expected_bytes: u64, expected_sha256: &str,
    expected_commit: &str, cancel: &AtomicBool, lease: &PreparationLease) -> Result<PreparedVersion> {
    prepare_source(open_package(path)?, expected_bytes, expected_sha256, expected_commit, cancel, lease)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    fn entry(name: &str, data: &[u8]) -> Entry {
        Entry {name:name.into(), directory:false, flags:0, method:0, crc:crc32fast::hash(data),
            compressed:data.len() as u64, size:data.len() as u64, offset:0, data:0}
    }

    #[test]
    #[ignore="isolated Windows QA with exact pinned private B payload; requires actual elevated runner"]
    fn actual_machine_fixture_b_full_stage_and_cancel(){
        use crate::portable_package::{machine_layout,version_journal::Journal};
        let zip=PathBuf::from(std::env::var_os("TSUGI_MACHINE_B_ZIP").unwrap());
        let bytes=fs::metadata(&zip).unwrap().len();
        let archive=zip::ZipArchive::new(File::open(&zip).unwrap()).unwrap();
        let expected_files=archive.file_names().filter(|name|!name.ends_with('/')).count();
        assert_eq!(expected_files,904);
        drop(archive);
        let digest="41a35e8b940bf5607409d50ede49b471ceb80b76b6a7b52d95f70f57da74db4d";
        let commit="41673b240ebc852c5c89d0a4efc19b92c616d569";
        let mut nonce=[0u8;16];getrandom::fill(&mut nonce).unwrap();
        let suffix=nonce.iter().map(|b|format!("{b:02x}")).collect::<String>();
        let root=machine_layout::canonical_root().unwrap().parent().unwrap().join(format!("TSUGI-machine-stage-qa-{suffix}"));
        let policy=StorageScope::Machine.policy().unwrap();
        assert!(policy.create_root(&root).unwrap());
        policy.verify(&root,true).unwrap();
        let store=JournalStore::open_scoped(&root,StorageScope::Machine,true).unwrap();
        let baseline=Journal::migration(Version::Legacy{commit:"a".repeat(40)}).unwrap();
        store.replace(None,&baseline).unwrap();
        let lease=store.preparation_lease().unwrap();
        let now=std::time::Instant::now();
        let cancel=AtomicBool::new(false);
        let stage=prepare_version(&zip,bytes,digest,commit,&cancel,&lease).unwrap();
        assert_eq!(stage.version().commit(),commit);
        assert_eq!(stage.report().files,expected_files);
        let exe=stage.executable();
        let package=exe.parent().unwrap().parent().unwrap();
        assert_eq!(machine_layout::machine_protocol(package),Some(1));
        assert_eq!(crate::release_check::local_identity(package).0.as_deref(),Some("1.1.11"));
        stage.verify_for_launch().unwrap();
        assert_eq!(store.load().unwrap(),Some(baseline.clone()));
        eprintln!("MACHINE_B_FULL_STAGE_OK files={} bytes={} stage_ms={}",stage.report().files,bytes,now.elapsed().as_millis());
        drop(stage);
        assert!(super::super::version_inventory::recorded_versions(&store).unwrap().is_empty());
        assert_eq!(store.load().unwrap(),Some(baseline));
        drop(lease);drop(store);
        for name in ["active-version.json","version-transaction.lock","version-preparation.lock"]{
            fs::remove_file(root.join(name)).unwrap();
        }
        fs::remove_dir(&root).unwrap();
        eprintln!("MACHINE_B_EXACT_CANCEL_CLEANUP_OK");
    }

    #[test]
    fn bounded_flush_cancellation_cannot_seal_a_stage() {
        let cancel=AtomicBool::new(false);
        let mut stage=Stage::new(32).unwrap();
        let root=stage.root.clone();
        let bytes=b"fixture";
        stage.write_entry(&entry("current/web/fixture.txt",bytes),&mut Cursor::new(bytes),&cancel).unwrap();
        cancel.store(true, std::sync::atomic::Ordering::Release);
        assert!(stage.seal(&cancel).is_err());
        drop(stage);
        assert!(!root.exists());
    }

    #[test]
    fn stage_checks_free_space_before_creating_files() {
        assert!(require_space(STAGE_MARGIN+10,10).is_ok());
        assert!(require_space(STAGE_MARGIN+9,10).is_err());
        assert!(require_space(u64::MAX,MAX_UNPACKED+1).is_err());
    }

    #[test]
    fn staging_checks_readback_and_cleans_exact_created_files() {
        let mut stage=Stage::new(16).unwrap();
        let root=stage.root.clone();
        let cancel=AtomicBool::new(false);
        let bytes=b"fixture";
        stage.write_entry(&entry("current/web/fixture.txt",bytes),&mut Cursor::new(bytes),&cancel).unwrap();
        let digest=stage.verify_contents(&cancel).unwrap();
        assert_eq!(digest.len(),64);
        assert_eq!(stage.verify_contents(&cancel).unwrap(),digest);
        let staged=stage.files.get_mut("current/web/fixture.txt").unwrap();
        staged.file.seek(SeekFrom::Start(0)).unwrap();
        staged.file.write_all(b"corrupt").unwrap();
        staged.file.sync_all().unwrap();
        assert!(stage.verify_contents(&cancel).is_err());
        stage.cleanup().unwrap();
        assert!(!root.exists());
    }

    #[test]
    fn cancellation_disposal_refuses_same_name_replacement_after_pin_release() {
        let mut stage=Stage::new(16).unwrap();
        let root=stage.root.clone();
        let original=root.join("original");
        let saved=root.join("saved");
        fs::write(&original,b"owned").unwrap();
        let pin=OpenOptions::new().read(true).share_mode(1).custom_flags(OPEN_REPARSE_POINT)
            .open(&original).unwrap();
        let identity=pinned_identity(&pin,false).unwrap();
        drop(pin);
        fs::rename(&original,&saved).unwrap();
        fs::write(&original,b"unknown replacement").unwrap();
        assert!(dispose_identity(&stage.user,&original,identity,false,false).is_err());
        assert_eq!(fs::read(&original).unwrap(),b"unknown replacement");
        assert_eq!(fs::read(&saved).unwrap(),b"owned");
        let pin=OpenOptions::new().read(true).share_mode(1).custom_flags(OPEN_REPARSE_POINT)
            .open(&saved).unwrap();
        dispose_exact(&stage.user,&saved,pin,false,false).unwrap();
        assert!(!saved.exists());
        fs::remove_file(&original).unwrap();
        stage.cleanup().unwrap();
        assert!(!root.exists());
    }

    #[test]
    fn cancellation_and_unexpected_content_do_not_delete_unreviewed_files() {
        let mut stage=Stage::new(16).unwrap();
        let root=stage.root.clone();
        let cancel=AtomicBool::new(false);
        stage.write_entry(&entry("current/fixture.txt",b"owned"),&mut Cursor::new(b"owned"),&cancel).unwrap();
        cancel.store(true,Ordering::Relaxed);
        assert!(stage.write_entry(&entry("current/another.txt",b"new"),&mut Cursor::new(b"new"),&cancel).is_err());
        assert!(!root.join("current/another.txt").exists());
        cancel.store(false,Ordering::Relaxed);
        fs::write(root.join("unexpected.txt"),b"preserve").unwrap();
        assert!(stage.verify_contents(&cancel).is_err());
        assert!(stage.cleanup().is_err());
        assert_eq!(fs::read(root.join("unexpected.txt")).unwrap(),b"preserve");
        assert!(!root.join("current").exists());
        fs::remove_file(root.join("unexpected.txt")).unwrap();
        fs::remove_dir(root).unwrap();
    }
}
