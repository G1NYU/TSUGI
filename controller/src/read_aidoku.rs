//! Aidoku community Reader seam. A directory entry/save is never proof a source can read pages.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
const INDEX: &[u8] = include_bytes!("read_aidoku_community.json");
const REVISION: &str = "5f4cb9ba6ef62510b961b0a624e94f6fa3719ffd657861b4906aa1f024c785dd";
const INVALID: &str = "Aidoku source identity is invalid.";
const IO: &str = "Aidoku source storage is unavailable; existing data is unchanged.";
const MAX_INDEX: usize = 256 * 1024;
#[derive(Debug, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum AidokuAction {
    Directory,
    SavedSources,
    SaveSource {
        source: String,
    },
    RemoveSource {
        source: String,
    },
    Catalogue {
        source: String,
        query: String,
    },
    Details {
        source: String,
        series: String,
    },
    Chapters {
        source: String,
        series: String,
    },
    OpenChapter {
        source: String,
        series: String,
        chapter: String,
    },
    Page {
        session: String,
        index: usize,
    },
    Close {
        session: String,
    },
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CommunityIndex {
    name: String,
    sources: Vec<CommunitySource>,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CommunitySource {
    id: String,
    name: String,
    version: u32,
    languages: Vec<String>,
    content_rating: u8,
    min_app_version: Option<String>,
    #[serde(rename = "baseURL")]
    base_url: String,
    #[serde(rename = "downloadURL")]
    download_url: String,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    id: String,
    name: String,
    version: u32,
    languages: Vec<String>,
    content_rating: u8,
    min_app_version: Option<String>,
    source_host: String,
    #[serde(skip)]
    origin: String,
    review_required: bool,
    capability: &'static str,
    saved: bool,
}
#[derive(Clone, Copy)]
struct PackagePin {
    id: &'static str,
    version: u32,
    archive: &'static str,
    wasm: &'static str,
}
const PINS: [PackagePin; 5] = [
    PackagePin {
        id: "en.ezmanga",
        version: 2,
        archive: "30a31b68a090772397960310b54d6016b9bb7b5cba1eec79a41fa6b0153799cd",
        wasm: "b0b7b336e2b19975b7262989a0ae6f7b5f5b1753c2de6053e7fdc04d6e551617",
    },
    PackagePin {
        id: "en.qiscans",
        version: 2,
        archive: "9f8a1c618e48cb193a0efc2f547bf50f162e2fc1fd753201b04b34a1ee93b242",
        wasm: "fb927fdf7879c7ac44135adf4aa809e45e9bd42190f9b8e306ca57fa74b2ed6a",
    },
    PackagePin {
        id: "en.atsumaru",
        version: 5,
        archive: "eafc46b0e861d2cda0d9992d37b931d51dd782788871e6b74af207d0a1ebe310",
        wasm: "02b23ad7a240faadba71029091d4937a89056e1df563fde1c60ae17d58614f81",
    },
    PackagePin {
        id: "en.baetoon",
        version: 1,
        archive: "42dd2151b88c75cab8c575c3e31c8eab9bede1aa1abe1f2431359de8a64c02f1",
        wasm: "7bdcde269708c25f3a3c2e551968bcc24770f7581bae34db7933f46e8e8a2464",
    },
    PackagePin {
        id: "en.mangak",
        version: 2,
        archive: "8414618b565bbcb3a4bc1f5ee41a48c15421b0cd0fc27d855d76422560115df8",
        wasm: "2a5ae275ccce820a70feaec68665061dc84e7804c702a3eb7d7fae4d13c7530d",
    },
];
fn sha(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn valid_id(id: &str) -> bool {
    (1..=96).contains(&id.len())
        && id.bytes().all(|x| {
            x.is_ascii_lowercase() || x.is_ascii_digit() || matches!(x, b'.' | b'_' | b'-')
        })
        && id.contains('.')
}
fn text(value: &str, max: usize) -> bool {
    !value.is_empty() && value.len() <= max && !value.chars().any(|c| c.is_control())
}
pub(crate) fn reviewed_fixture_wasm(id: &str, version: u32) -> Option<&'static str> {
    pin(id, version).map(|p| p.wasm)
}
fn pin(id: &str, version: u32) -> Option<PackagePin> {
    PINS.into_iter()
        .find(|p| p.id == id && p.version == version)
}
fn directory() -> Result<BTreeMap<String, Entry>, &'static str> {
    if INDEX.len() > MAX_INDEX || sha(INDEX) != REVISION {
        return Err(INVALID);
    }
    let input: CommunityIndex = serde_json::from_slice(INDEX).map_err(|_| INVALID)?;
    if input.name != "Aidoku Community Sources" || input.sources.len() != 224 {
        return Err(INVALID);
    }
    let mut result = BTreeMap::new();
    for s in input.sources {
        let origin = url::Url::parse(&s.base_url).map_err(|_| INVALID)?;
        let host = origin.host_str().ok_or(INVALID)?;
        if !valid_id(&s.id)
            || !text(&s.name, 128)
            || s.version == 0
            || s.content_rating > 2
            || s.languages.is_empty()
            || s.languages.len() > 128
            || s.languages.iter().any(|l| !text(l, 32))
            || s.min_app_version.as_ref().is_some_and(|v| !text(v, 32))
            || s.download_url != format!("sources/{}-v{}.aix", s.id, s.version)
            || !matches!(origin.scheme(), "https" | "http")
            || !origin.username().is_empty()
            || origin.password().is_some()
            || origin.port().is_some()
            || origin.query().is_some()
            || origin.fragment().is_some()
            || !matches!(origin.host(), Some(url::Host::Domain(_)))
        {
            return Err(INVALID);
        }
        let capability = if pin(&s.id, s.version).is_some() {
            "fixture-verified"
        } else {
            "directory-only"
        };
        let entry = Entry {
            id: s.id.clone(),
            name: s.name,
            version: s.version,
            languages: s.languages,
            content_rating: s.content_rating,
            min_app_version: s.min_app_version,
            source_host: host.into(),
            origin: origin.origin().ascii_serialization(),
            review_required: false,
            capability,
            saved: false,
        };
        if result.insert(s.id, entry).is_some() {
            return Err(INVALID);
        }
    }
    Ok(result)
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct SavedIdentity {
    id: String,
    version: u32,
    origin: String,
}
impl SavedIdentity {
    fn current(e: &Entry) -> Self {
        Self {
            id: e.id.clone(),
            version: e.version,
            origin: e.origin.clone(),
        }
    }
    fn valid(&self) -> bool {
        valid_id(&self.id)
            && self.version > 0
            && self.origin.len() <= 256
            && url::Url::parse(&self.origin).is_ok_and(|u| {
                matches!(u.scheme(), "https" | "http")
                    && matches!(u.host(), Some(url::Host::Domain(_)))
                    && u.origin().ascii_serialization() == self.origin
            })
    }
    fn matches(&self, e: &Entry) -> bool {
        self == &Self::current(e)
    }
}
#[derive(Clone, Default)]
struct Saved {
    ids: BTreeMap<String, SavedIdentity>,
}
impl Saved {
    fn empty() -> Self {
        Self::default()
    }
    fn valid(&self) -> bool {
        self.ids.len() <= 4096
            && self
                .ids
                .iter()
                .all(|(id, record)| id == &record.id && record.valid())
    }
}
struct Directory {
    entries: BTreeMap<String, Entry>,
    saved: Saved,
}
impl Directory {
    fn open(saved: Saved) -> Result<Self, &'static str> {
        if !saved.valid() {
            return Err(INVALID);
        }
        Ok(Self {
            entries: directory()?,
            saved,
        })
    }
    fn items(&self, saved_only: bool) -> Value {
        let items = self
            .entries
            .values()
            .filter(|e| !saved_only || self.saved.ids.contains_key(&e.id))
            .cloned()
            .map(|mut e| {
                e.saved = self.saved.ids.contains_key(&e.id);
                e.review_required = self.saved.ids.get(&e.id).is_some_and(|s| !s.matches(&e));
                e
            })
            .collect::<Vec<_>>();
        let held=self.saved.ids.values().filter(|s|self.entries.get(&s.id).is_none_or(|e|!s.matches(e))).map(|s|json!({"id":s.id,"savedVersion":s.version,"reason":if self.entries.contains_key(&s.id){"identity-changed"}else{"source-missing"}})).collect::<Vec<_>>();
        json!({"engine":"aidoku","items":items,"heldSources":held,"revision":REVISION,"runtime":"not-admitted","liveVerified":0})
    }
    fn action(
        &mut self,
        action: AidokuAction,
        commit: impl FnOnce(&SavedIdentity, bool) -> Result<(), &'static str>,
    ) -> Result<Value, &'static str> {
        let (source, save) = match action {
            AidokuAction::Directory => return Ok(self.items(false)),
            AidokuAction::SavedSources => return Ok(self.items(true)),
            AidokuAction::SaveSource { source } => (source, true),
            AidokuAction::RemoveSource { source } => (source, false),
            AidokuAction::Catalogue { source, query } => {
                if !text(&query, 256) {
                    return Err(INVALID);
                }
                return self.unavailable(&source);
            }
            AidokuAction::Details { source, series }
            | AidokuAction::Chapters { source, series } => {
                if !text(&series, 512) {
                    return Err(INVALID);
                }
                return self.unavailable(&source);
            }
            AidokuAction::OpenChapter {
                source,
                series,
                chapter,
            } => {
                if !text(&series, 512) || !text(&chapter, 512) {
                    return Err(INVALID);
                }
                return self.unavailable(&source);
            }
            AidokuAction::Page { .. } | AidokuAction::Close { .. } => {
                return Ok(
                    json!({"engine":"aidoku","status":"unavailable","reason":"no-active-contained-session"}),
                );
            }
        };
        let mut next = self.saved.clone();
        if save {
            let entry = self.entries.get(&source).ok_or(INVALID)?;
            if let Some(record) = next.ids.get(&source) {
                // Saved old identity must be removed explicitly before re-adding.
                if !record.matches(entry) {
                    return Err(
                        "Saved Aidoku source changed; remove the held source before re-adding.",
                    );
                }
            } else {
                let record = SavedIdentity::current(entry);
                next.ids.insert(source, record.clone());
                if !next.valid() {
                    return Err(INVALID);
                }
                commit(&record, true)?;
            }
        } else if let Some(record) = next.ids.remove(&source) {
            commit(&record, false)?;
        } else if !self.entries.contains_key(&source) {
            return Err(INVALID);
        }
        self.saved = next;
        Ok(self.items(true))
    }
    fn unavailable(&self, source: &str) -> Result<Value, &'static str> {
        let entry = self.entries.get(source).ok_or(INVALID)?;
        let reason = if self.saved.ids.get(source).is_none() {
            "source-not-saved"
        } else if self
            .saved
            .ids
            .get(source)
            .is_some_and(|s| !s.matches(entry))
        {
            "saved-identity-changed"
        } else if pin(source, entry.version).is_some() {
            "contained-runtime-not-admitted"
        } else {
            "package-abi-not-reviewed"
        };
        Ok(json!({"engine":"aidoku","status":"requires-review","reason":reason,"source":source}))
    }
}
// Exact identity before compiled code can even become a worker input. A community
// index entry alone never authorizes arbitrary executable archive or network access.
#[cfg(any(all(test, windows), feature = "native-reader-experiment"))]
pub fn validate_reviewed_aix(
    source: &str,
    version: u32,
    bytes: &[u8],
) -> Result<Vec<u8>, &'static str> {
    use std::io::{Cursor, Read};
    const MAX_AIX: usize = 8 * 1024 * 1024;
    const MAX_WASM: usize = 4 * 1024 * 1024;
    let p = pin(source, version).ok_or(INVALID)?;
    if bytes.len() > MAX_AIX || sha(bytes) != p.archive {
        return Err(INVALID);
    }
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| INVALID)?;
    if archive.len() > 128 {
        return Err(INVALID);
    }
    let mut names = BTreeSet::new();
    for i in 0..archive.len() {
        let f = archive.by_index(i).map_err(|_| INVALID)?;
        let n = f.name();
        if f.enclosed_name().is_none() || n.contains('\\') || !names.insert(n.to_string()) {
            return Err(INVALID);
        }
    }
    let mut metadata = Vec::new();
    archive
        .by_name("Payload/source.json")
        .map_err(|_| INVALID)?
        .take(65537)
        .read_to_end(&mut metadata)
        .map_err(|_| INVALID)?;
    if metadata.len() > 65536 {
        return Err(INVALID);
    }
    let m: Value = serde_json::from_slice(&metadata).map_err(|_| INVALID)?;
    if m["info"]["id"].as_str() != Some(source)
        || m["info"]["version"].as_u64() != Some(u64::from(version))
    {
        return Err(INVALID);
    }
    let mut wasm = Vec::new();
    archive
        .by_name("Payload/main.wasm")
        .map_err(|_| INVALID)?
        .take((MAX_WASM + 1) as u64)
        .read_to_end(&mut wasm)
        .map_err(|_| INVALID)?;
    if wasm.len() > MAX_WASM || !wasm.starts_with(b"\0asm\x01\0\0\0") || sha(&wasm) != p.wasm {
        return Err(INVALID);
    }
    Ok(wasm)
}
#[cfg(all(windows, feature = "native-reader"))]
mod storage {
    use super::*;
    use crate::read_native_state::storage::{
        RootPin, delete_pinned, pin_root, pinned_file, publish_pinned, verify_file_handle,
    };
    use crate::read_runtime::private_storage::CurrentUser;
    use std::{
        fs::{self, File, OpenOptions},
        io::{ErrorKind, Read, Write},
        os::windows::fs::OpenOptionsExt,
        path::{Path, PathBuf},
    };
    const MAX_MARKERS: usize = 8192;
    fn filename(id: &str) -> String {
        format!("{}.source.json", sha(id.as_bytes()))
    }
    fn marker(path: &Path, record: &SavedIdentity) -> bool {
        let name = filename(&record.id);
        path.file_name().and_then(|n| n.to_str()) == Some(name.as_str())
    }
    fn get_record(file: &mut File) -> Result<SavedIdentity, &'static str> {
        verify_file_handle(file, true)?;
        let mut bytes = Vec::new();
        file.take(4097).read_to_end(&mut bytes).map_err(|_| IO)?;
        if bytes.len() > 4096 {
            return Err(INVALID);
        }
        let record: SavedIdentity = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
        if !record.valid() {
            return Err(INVALID);
        }
        Ok(record)
    }
    // One writer, all ancestors/root held without delete sharing. Each new save
    // is published by the exact stage handle, never by reopening a filename.
    pub struct AidokuController {
        root: PathBuf,
        directory: Directory,
        _root_pin: RootPin,
        _root_acl: File,
        _lock: File,
    }
    impl AidokuController {
        pub fn open(root: &Path) -> Result<Self, &'static str> {
            let root = std::path::absolute(root).map_err(|_| IO)?;
            let parent = pin_root(root.parent().ok_or(IO)?)?;
            let user = CurrentUser::get()?;
            user.create_root(&root)?;
            let root_pin = pin_root(&root)?;
            drop(parent);
            let root_acl = OpenOptions::new()
                .access_mode(0x0002_0080)
                .share_mode(3)
                .custom_flags(0x0220_0000)
                .open(&root)
                .map_err(|_| IO)?;
            user.verify_root_handle(&root_acl)?;
            let lock_path = root.join(".sources.lock");
            let lock = OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .share_mode(0)
                .custom_flags(0x0020_0000)
                .open(&lock_path)
                .map_err(|_| IO)?;
            verify_file_handle(&lock, true)?;
            lock.try_lock().map_err(|_| IO)?;
            let mut saved = Saved::empty();
            for (i, item) in fs::read_dir(&root).map_err(|_| IO)?.enumerate() {
                if i >= MAX_MARKERS {
                    return Err(INVALID);
                }
                let item = item.map_err(|_| IO)?;
                let name = item.file_name();
                let n = name.to_str().ok_or(INVALID)?;
                if n == ".sources.lock" {
                    continue;
                }
                // A failed/interrupted stage remains inert, never a saved source.
                if n.strip_suffix(".pending")
                    .is_some_and(|x| x.len() == 32 && x.bytes().all(|b| b.is_ascii_hexdigit()))
                {
                    continue;
                }
                if !n.ends_with(".source.json") {
                    return Err(INVALID);
                }
                let mut file = pinned_file(&item.path(), false, true)?;
                let record = get_record(&mut file)?;
                if !marker(&item.path(), &record)
                    || saved.ids.insert(record.id.clone(), record).is_some()
                {
                    return Err(INVALID);
                }
            }
            Ok(Self {
                root,
                directory: Directory::open(saved)?,
                _root_pin: root_pin,
                _root_acl: root_acl,
                _lock: lock,
            })
        }
        pub fn execute(&mut self, action: AidokuAction) -> Result<Value, &'static str> {
            let root = &self.root;
            let root_acl = &self._root_acl;
            self.directory.action(action, |record, save| {
                CurrentUser::get()?.verify_root_handle(root_acl)?;
                let path = root.join(filename(&record.id));
                if save {
                    match fs::symlink_metadata(&path) {
                        Err(e) if e.kind() == ErrorKind::NotFound => (),
                        _ => return Err(INVALID),
                    }
                    let mut r = [0u8; 16];
                    getrandom::fill(&mut r).map_err(|_| IO)?;
                    let temp = root.join(format!(
                        "{}.pending",
                        r.iter().map(|b| format!("{b:02x}")).collect::<String>()
                    ));
                    let bytes = serde_json::to_vec(record).map_err(|_| IO)?;
                    let mut f = OpenOptions::new()
                        .read(true)
                        .write(true)
                        .access_mode(0xC001_0000)
                        .create_new(true)
                        .share_mode(0)
                        .custom_flags(0x0020_0000)
                        .open(&temp)
                        .map_err(|_| IO)?;
                    verify_file_handle(&f, true)?;
                    if f.write_all(&bytes).and_then(|_| f.sync_all()).is_err() {
                        let _ = delete_pinned(&f);
                        return Err(IO);
                    }
                    verify_file_handle(&f, true)?;
                    if let Err(e) = publish_pinned(&f, &path) {
                        let _ = delete_pinned(&f);
                        return Err(e);
                    }
                    Ok(())
                } else {
                    let mut file = pinned_file(&path, true, true)?;
                    if get_record(&mut file)? != *record {
                        return Err(INVALID);
                    }
                    delete_pinned(&file)?;
                    drop(file);
                    Ok(())
                }
            })
        }
    }
}
#[cfg(all(windows, feature = "native-reader"))]
pub use storage::AidokuController;
#[cfg(all(windows, not(feature = "native-reader")))]
pub struct AidokuController;
#[cfg(all(windows, not(feature = "native-reader")))]
impl AidokuController {
    pub fn open(_: &std::path::Path) -> Result<Self, &'static str> {
        Err("Aidoku native Reader is unavailable in this build.")
    }
    pub fn execute(&mut self, _: AidokuAction) -> Result<Value, &'static str> {
        Err("Aidoku native Reader is unavailable in this build.")
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn directory_and_save_do_not_claim_live() {
        let mut d = Directory::open(Saved::empty()).unwrap();
        assert_eq!(d.items(false)["items"].as_array().unwrap().len(), 224);
        let save = || AidokuAction::SaveSource {
            source: "en.qiscans".into(),
        };
        assert!(d.action(save(), |_, _| Err(IO)).is_err());
        assert!(d.items(true)["items"].as_array().unwrap().is_empty());
        let a = d.action(save(), |_, _| Ok(())).unwrap();
        assert_eq!(a["items"][0]["capability"], "fixture-verified");
        let refusal = d
            .action(
                AidokuAction::Catalogue {
                    source: "en.qiscans".into(),
                    query: "fiction".into(),
                },
                |_, _| panic!(),
            )
            .unwrap();
        assert_eq!(refusal["reason"], "contained-runtime-not-admitted");
        #[cfg(any(windows, feature = "native-reader-experiment"))]
        assert!(validate_reviewed_aix("en.qiscans", 2, b"unknown package").is_err());
    }
    #[test]
    fn old_or_unknown_source_saved_identity_is_held_without_rebinding() {
        let mut saved = Saved::empty();
        let old = SavedIdentity {
            id: "en.qiscans".into(),
            version: 1,
            origin: "https://old.example".into(),
        };
        let unknown = SavedIdentity {
            id: "en.unlisted-fixture".into(),
            version: 1,
            origin: "https://unknown.example".into(),
        };
        saved.ids.insert(old.id.clone(), old.clone());
        saved.ids.insert(unknown.id.clone(), unknown.clone());
        let mut d = Directory::open(saved).unwrap();
        let list = d.items(true);
        assert_eq!(list["heldSources"].as_array().unwrap().len(), 2);
        assert_eq!(list["items"][0]["reviewRequired"], true);
        assert!(
            d.action(
                AidokuAction::SaveSource {
                    source: old.id.clone()
                },
                |_, _| panic!()
            )
            .is_err()
        );
        assert_eq!(
            d.action(
                AidokuAction::Catalogue {
                    source: old.id.clone(),
                    query: "sample".into()
                },
                |_, _| panic!()
            )
            .unwrap()["reason"],
            "saved-identity-changed"
        );
        assert!(
            d.action(
                AidokuAction::RemoveSource {
                    source: unknown.id.clone()
                },
                |record, save| {
                    assert_eq!(record, &unknown);
                    assert!(!save);
                    Ok(())
                }
            )
            .is_ok()
        );
        assert_eq!(d.items(true)["heldSources"].as_array().unwrap().len(), 1);
    }
    #[test]
    fn no_renderer_route_url() {
        assert!(serde_json::from_value::<AidokuAction>(json!({"kind":"catalogue","source":"en.qiscans","query":"sample","url":"https://invalid.example"})).is_err());
    }
}
