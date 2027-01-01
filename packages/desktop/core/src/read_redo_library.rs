//! Native-owned, engine-local saved titles and chapter progress. The JVM
//! supplies a reviewed, credential-free locator; renderer calls never supply
//! that locator. The legacy Suwayomi database is not opened by this store.
use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;

use serde::{Deserialize, Serialize};

use crate::read_redo_session::{Chapter, NativeSession, ReplyData, SavedTitle, SessionOutcome, SessionRequest,
    owns_chapter, valid_saved_title, HostError};
use crate::read_runtime::private_storage::CurrentUser;

const VERSION: u32 = 2;
const PREVIOUS_VERSION: u32 = 1;
const ENGINE: &str = "kotatsu-redo";
const MAX_TITLES: usize = 10_000;
const MAX_CHAPTERS: usize = 100_000;
const MAX_BYTES: usize = 32 * 1024 * 1024;
const INVALID: &str = "Invalid saved Redo library data.";
const IO_FAILED: &str = "Could not save Redo library data. Existing reading data was kept.";
const SESSION_CHANGED: &str = "Reading session changed. Open the chapter again.";
const PREVIOUS_LOCATOR: &str = "The source address changed. Your saved entry is preserved; its old locator needs review before reopening.";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Progress {
    pub index: usize,
    pub page_count: usize,
    pub finished: bool,
}

impl Progress {
    fn valid(&self) -> bool {
        (1..=2000).contains(&self.page_count) && self.index < self.page_count
    }

    fn for_count(&self, count: usize) -> Self {
        Self { index: self.index.min(count - 1), page_count: count,
            finished: self.finished && count == self.page_count }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Entry {
    saved: SavedTitle,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    parser_revision: Option<String>,
    in_library: bool,
    updated: u64,
    last_chapter: Option<String>,
    chapters: BTreeMap<String, Progress>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct State {
    version: u32,
    engine: String,
    generation: u64,
    titles: BTreeMap<String, Entry>,
}

/// Public library projection. No private source locator, credentials or URLs.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryRow {
    pub id: String,
    pub title: String,
    pub in_library: bool,
    pub last_chapter: Option<String>,
    pub progress: Option<Progress>,
}

impl State {
    fn empty() -> Self {
        Self { version: VERSION, engine: ENGINE.to_owned(), generation: 0, titles: BTreeMap::new() }
    }

    fn validate(&self, expected_version: u32) -> Result<(), &'static str> {
        if self.version != expected_version || !matches!(expected_version, VERSION | PREVIOUS_VERSION) || self.engine != ENGINE || self.titles.len() > MAX_TITLES {
            return Err(INVALID);
        }
        let mut count = 0usize;
        for (id, entry) in &self.titles {
            let source = id.split(':').next().ok_or(INVALID)?;
            count = count.checked_add(entry.chapters.len()).ok_or(INVALID)?;
            if id != &entry.saved.id || !valid_saved_title(&entry.saved, source)
                || (expected_version == PREVIOUS_VERSION && entry.parser_revision.is_some())
                || entry.parser_revision.as_ref().is_some_and(|pin| pin.len() != 40
                    || !pin.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
                || entry.updated == 0 || entry.updated > self.generation || count > MAX_CHAPTERS
                || (!entry.in_library && entry.chapters.is_empty())
                || entry.last_chapter.as_ref().is_some_and(|id| !entry.chapters.contains_key(id))
                || (entry.last_chapter.is_none() != entry.chapters.is_empty())
                || entry.chapters.iter().any(|(chapter, progress)|
                    !owns_chapter(id, chapter, source) || !progress.valid()) {
                return Err(INVALID);
            }
        }
        Ok(())
    }

    fn touch(&mut self, saved: SavedTitle) -> Result<&mut Entry, &'static str> {
        let source = saved.id.split(':').next().ok_or(INVALID)?;
        if !valid_saved_title(&saved, source) { return Err(INVALID); }
        if self.titles.get(&saved.id).is_some_and(|entry| entry.saved.locator != saved.locator) {
            return Err(INVALID);
        }
        if !self.titles.contains_key(&saved.id) && self.titles.len() >= MAX_TITLES {
            return Err("Redo library title limit reached.");
        }
        self.generation = self.generation.checked_add(1).ok_or(INVALID)?;
        let entry = self.titles.entry(saved.id.clone()).or_insert_with(|| Entry {
            saved: saved.clone(), parser_revision: Some(crate::read_redo::PACKAGE_REVISION.to_owned()),
            in_library: false, updated: 0,
            last_chapter: None, chapters: BTreeMap::new(),
        });
        entry.saved = saved;
        entry.updated = self.generation;
        Ok(entry)
    }
}

fn private_file(path: &Path) -> Result<(), &'static str> {
    CurrentUser::get()?.verify(path, false)
}

fn read_state(path: &Path, version: u32) -> Result<Option<State>, &'static str> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() && meta.file_attributes() & 0x400 == 0
            && meta.len() <= MAX_BYTES as u64 => (),
        Ok(_) => return Err(INVALID),
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(IO_FAILED),
    }
    private_file(path)?;
    let file = OpenOptions::new().read(true).share_mode(1).custom_flags(0x00200000)
        .open(path).map_err(|_| IO_FAILED)?;
    let meta = file.metadata().map_err(|_| IO_FAILED)?;
    if !meta.is_file() || meta.file_attributes() & 0x400 != 0 || meta.len() > MAX_BYTES as u64 {
        return Err(INVALID);
    }
    let mut bytes = Vec::new();
    file.take((MAX_BYTES + 1) as u64).read_to_end(&mut bytes).map_err(|_| IO_FAILED)?;
    if bytes.len() > MAX_BYTES { return Err(INVALID); }
    let state: State = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
    state.validate(version)?;
    Ok(Some(state))
}

fn random_id() -> Result<String, &'static str> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|_| IO_FAILED)?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// One writer per dedicated Redo state directory. A failed parse never
/// initializes an empty replacement. Mutations publish only a validated,
/// flushed replacement file, and memory is updated only after publication.
pub struct LibraryStore {
    root: PathBuf,
    state: State,
    _lock: File,
}

impl LibraryStore {
    /// The caller supplies a dedicated native-owned app-data path, not a
    /// renderer directory. Existing data roots of other engines are untouched.
    pub fn open(root: &Path) -> Result<Self, &'static str> {
        let root = std::path::absolute(root).map_err(|_| IO_FAILED)?;
        let user = CurrentUser::get()?;
        user.create_root(&root)?;
        user.verify(&root, true)?;
        let lock_path = root.join(".library.lock");
        let lock = match OpenOptions::new().read(true).write(true).create_new(true).open(&lock_path) {
            Ok(lock) => lock,
            Err(error) if error.kind() == ErrorKind::AlreadyExists => {
                private_file(&lock_path)?;
                OpenOptions::new().read(true).write(true).custom_flags(0x00200000)
                    .open(&lock_path).map_err(|_| IO_FAILED)?
            }
            Err(_) => return Err(IO_FAILED),
        };
        private_file(&lock_path)?;
        lock.try_lock().map_err(|_| "Redo library is already open.")?;
        // A validated v1 is read only; v2 is written atomically on the first
        // actual mutation. Keep the old file for previous-version rollback.
        let state = match read_state(&root.join("library-v2.json"), VERSION)? {
            Some(state) => state,
            None => {
                let mut state = read_state(&root.join("library-v1.json"), PREVIOUS_VERSION)?
                    .unwrap_or_else(State::empty);
                state.version = VERSION;
                state
            }
        };
        Ok(Self { root, state, _lock: lock })
    }

    fn commit(&mut self, next: State) -> Result<(), &'static str> {
        next.validate(VERSION)?;
        let bytes = serde_json::to_vec(&next).map_err(|_| INVALID)?;
        if bytes.len() > MAX_BYTES { return Err("Redo library storage limit reached."); }
        CurrentUser::get()?.verify(&self.root, true)?;
        let path = self.root.join("library-v2.json");
        match fs::symlink_metadata(&path) {
            Ok(meta) if meta.is_file() && meta.file_attributes() & 0x400 == 0 => private_file(&path)?,
            Ok(_) => return Err(INVALID),
            Err(error) if error.kind() == ErrorKind::NotFound => (),
            Err(_) => return Err(IO_FAILED),
        }
        let stage = self.root.join(format!("library-{}.pending", random_id()?));
        let mut file = OpenOptions::new().write(true).create_new(true)
            .open(&stage).map_err(|_| IO_FAILED)?;
        let written = file.write_all(&bytes).and_then(|_| file.sync_all());
        drop(file);
        let result = (|| {
            written.map_err(|_| IO_FAILED)?;
            private_file(&stage)?;
            // Same-directory replacement: the previous complete state remains
            // in place until the flushed replacement is successfully renamed.
            fs::rename(&stage, &path).map_err(|_| IO_FAILED)
        })();
        if result.is_err() { let _ = fs::remove_file(&stage); }
        result?;
        self.state = next;
        Ok(())
    }

    fn set_library(&mut self, saved: SavedTitle, in_library: bool) -> Result<(), &'static str> {
        if !in_library && !self.state.titles.contains_key(&saved.id) { return Ok(()); }
        if in_library { self.require_compatible(&saved.id)?; }
        let mut next = self.state.clone();
        let id = saved.id.clone();
        let entry = next.touch(saved)?;
        entry.in_library = in_library;
        if !in_library && entry.chapters.is_empty() { next.titles.remove(&id); }
        self.commit(next)
    }

    fn save_progress(&mut self, saved: SavedTitle, chapter: &str, index: usize, count: usize, finished: bool)
        -> Result<Progress, &'static str> {
        self.require_compatible(&saved.id)?;
        let source = saved.id.split(':').next().ok_or(INVALID)?;
        if !owns_chapter(&saved.id, chapter, source) || !(1..=2000).contains(&count)
            || index >= count || (finished && index + 1 != count) { return Err(INVALID); }
        let mut next = self.state.clone();
        let entry = next.touch(saved)?;
        let previously_finished = entry.chapters.get(chapter)
            .is_some_and(|p| p.finished && p.page_count == count);
        let value = Progress { index, page_count: count, finished: finished || previously_finished };
        entry.chapters.insert(chapter.to_owned(), value.clone());
        entry.last_chapter = Some(chapter.to_owned());
        self.commit(next)?;
        Ok(value)
    }

    pub(crate) fn contains(&self, id: &str) -> bool { self.state.titles.contains_key(id) }

    fn seed(&self, id: &str) -> Option<SavedTitle> {
        self.state.titles.get(id).map(|entry| entry.saved.clone())
    }

    fn require_compatible(&self, id: &str) -> Result<(), &'static str> {
        let source = id.split(':').next().ok_or(INVALID)?;
        // Exact inventory delta d036a84e90 -> e933e8844f: old and new
        // domain sets are disjoint. Never guess an origin for a v1 locator.
        // On future revisions review continuity before relaxing this list.
        let changed = matches!(source, "AINZSCANS" | "LUVYAA" | "MANGASORIGINES" |
            "MANGATOP" | "MANGA_SCANTRAD" | "MANHUAUS" | "RIMUSCANS");
        if changed && self.state.titles.get(id).is_some_and(|entry|
            entry.parser_revision.as_deref() != Some(crate::read_redo::PACKAGE_REVISION)) {
            return Err(PREVIOUS_LOCATOR);
        }
        Ok(())
    }

    fn compatible_seed(&self, id: &str) -> Result<Option<SavedTitle>, &'static str> {
        self.require_compatible(id)?;
        Ok(self.seed(id))
    }

    fn resume(&self, id: &str, chapter: &str, count: usize) -> Progress {
        self.state.titles.get(id).and_then(|entry| entry.chapters.get(chapter))
            .map(|p| p.for_count(count))
            .unwrap_or(Progress { index: 0, page_count: count, finished: false })
    }

    /// Project only the selected, compatible title and currently accepted
    /// chapter identities. Keep a missing last marker so the caller can ask
    /// for an explicit new choice instead of guessing. This is read-only.
    pub(crate) fn detail_progress(&self, id: &str, chapters: &[Chapter])
        -> Result<(bool, Option<String>, BTreeMap<String, Progress>), &'static str> {
        self.require_compatible(id)?;
        let source = id.split(':').next().ok_or(INVALID)?;
        if chapters.len() > 10_000 || chapters.iter().any(|chapter| !owns_chapter(id, &chapter.id, source)) {
            return Err(INVALID);
        }
        let Some(entry) = self.state.titles.get(id) else { return Ok((false, None, BTreeMap::new())); };
        let progress = chapters.iter().filter_map(|chapter|
            entry.chapters.get(&chapter.id).map(|p| (chapter.id.clone(), p.clone()))).collect();
        Ok((entry.in_library, entry.last_chapter.clone(), progress))
    }

    /// The library and history share the saved identity, not display-name
    /// matches. Removing a library item does not discard its reading history.
    pub fn rows(&self, library_only: bool) -> Vec<LibraryRow> {
        let mut rows: Vec<_> = self.state.titles.values().filter(|entry| {
            if library_only { entry.in_library } else { entry.last_chapter.is_some() }
        }).collect();
        rows.sort_by(|a, b| b.updated.cmp(&a.updated).then_with(|| a.saved.id.cmp(&b.saved.id)));
        rows.into_iter().map(|entry| LibraryRow {
            id: entry.saved.id.clone(), title: entry.saved.title.clone(), in_library: entry.in_library,
            last_chapter: entry.last_chapter.clone(),
            progress: entry.last_chapter.as_ref().and_then(|id| entry.chapters.get(id)).cloned(),
        }).collect()
    }
}

struct ActiveChapter {
    saved: SavedTitle,
    chapter: String,
    session: String,
    count: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenChapter {
    pub id: String,
    pub session: String,
    pub page_count: usize,
    pub resume: Progress,
}

/// Native coordinator for one source session. A chapter token is generated
/// after the JVM opens a chapter; stale tokens cannot write progress or
/// close a later opening of the same chapter.
pub struct SavedReader {
    session: NativeSession,
    active: Option<ActiveChapter>,
}

fn data(outcome: SessionOutcome, failure: &'static str) -> Result<(ReplyData, Vec<u8>), &'static str> {
    match outcome {
        SessionOutcome::Data { data, image } => Ok((data, image)),
        SessionOutcome::Rejected(reason,status) => Err(match reason {
            HostError::Unsupported => "This source requires a feature Kotatsu Reader does not support.",
            HostError::Timeout => "The Kotatsu source timed out.",
            HostError::EmptyPageManifest => "The Kotatsu source returned no chapter images. The source may have changed.",
            HostError::InvalidPageManifest => "The Kotatsu source returned an invalid chapter page list.",
            HostError::UnsupportedPageLocator => "The Kotatsu source returned an unsupported page image address.",
            HostError::BrowserVerification => "This source requires browser verification.",
            HostError::UnsupportedImageMime => "The Kotatsu source returned an unsupported image format instead of a readable image.",
            HostError::InvalidImage => "The Kotatsu source returned invalid or oversized image data.",
            HostError::HttpStatus => match status {
                Some(401|403|407) => "The Kotatsu source denied access to the request.",
                Some(404|410) => "The requested Kotatsu source content is unavailable.",
                Some(429) => "The Kotatsu source is rate limiting requests. Retry later.",
                Some(500..=599) => "The Kotatsu source is temporarily unavailable.",
                _ => failure,
            },
            HostError::Rejected | HostError::SourceFailed => failure,
        }),
    }
}

impl SavedReader {
    pub fn new(session: NativeSession) -> Self { Self { session, active: None } }

    pub fn is_live(&mut self) -> bool {
        let live = self.session.is_live();
        if !live { self.active = None; }
        live
    }

    fn snapshot(&mut self, id: &str, stopped: &AtomicBool) -> Result<SavedTitle, &'static str> {
        let (ReplyData::Snapshot { saved }, _) = data(self.session.request(
            SessionRequest::Snapshot { id: id.to_owned() }, stopped)?, "Could not prepare this Kotatsu title for saving or reading.")?
            else { return Err(INVALID); };
        Ok(saved)
    }

    pub fn catalogue(&mut self, request: SessionRequest, stopped: &AtomicBool)
        -> Result<ReplyData, &'static str> {
        if !matches!(&request, SessionRequest::First { .. } | SessionRequest::Next) { return Err(INVALID); }
        Ok(data(self.session.request(request, stopped)?, "Could not load this Kotatsu catalogue.")?.0)
    }

    pub fn details(&mut self, id: &str, store: &LibraryStore, stopped: &AtomicBool)
        -> Result<ReplyData, &'static str> {
        // Saved titles use the private reviewed locator in a fresh JVM;
        // unsaved titles must have been obtained through its catalogue.
        let request = match store.compatible_seed(id)? {
            Some(saved) => SessionRequest::Restore { saved },
            None => SessionRequest::Details { id: id.to_owned() },
        };
        let details = data(self.session.request(request, stopped)?, "Could not load this Kotatsu series or chapter list.")?.0;
        self.active = None;
        Ok(details)
    }

    pub fn cover(&mut self, id: &str, store: &LibraryStore, stopped: &AtomicBool)
        -> Result<(ReplyData, Vec<u8>), &'static str> {
        data(self.session.request(SessionRequest::Cover { id:id.to_owned(), saved:store.compatible_seed(id)? }, stopped)?, "Could not load this Kotatsu cover.")
    }

    pub fn set_library(&mut self, id: &str, in_library: bool, store: &mut LibraryStore, stopped: &AtomicBool)
        -> Result<(), &'static str> {
        let saved = if !in_library {
            match store.seed(id) {
                Some(saved) => saved,
                None => return Ok(()),
            }
        } else {
            // Never accept a locator from the renderer. The ID must be
            // present in this source session or previously saved natively.
            match store.compatible_seed(id)? {
                Some(saved) => saved,
                None => self.snapshot(id, stopped)?,
            }
        };
        store.set_library(saved, in_library)
    }

    pub fn open_chapter(&mut self, id: &str, chapter: &str, store: &LibraryStore, stopped: &AtomicBool)
        -> Result<OpenChapter, &'static str> {
        store.require_compatible(id)?;
        let source = id.split(':').next().ok_or(INVALID)?;
        if !owns_chapter(id, chapter, source) { return Err(INVALID); }
        let saved = self.snapshot(id, stopped)?;
        let session = format!("redo-{}", random_id()?);
        let (ReplyData::Chapter { count, .. }, _) = data(self.session.request(
            SessionRequest::Chapter { manga_id: id.to_owned(), id: chapter.to_owned() }, stopped)?, "Could not open this Kotatsu chapter.")?
            else { return Err(INVALID); };
        let resume = store.resume(id, chapter, count);
        self.active = Some(ActiveChapter { saved, chapter: chapter.to_owned(), session: session.clone(), count });
        Ok(OpenChapter { id: chapter.to_owned(), session, page_count: count, resume })
    }

    fn active(&self, chapter: &str, session: &str) -> Result<&ActiveChapter, &'static str> {
        self.active.as_ref().filter(|active| active.chapter == chapter && active.session == session)
            .ok_or(SESSION_CHANGED)
    }

    pub fn page(&mut self, chapter: &str, session: &str, index: usize, stopped: &AtomicBool)
        -> Result<(ReplyData, Vec<u8>), &'static str> {
        if index >= self.active(chapter, session)?.count { return Err(INVALID); }
        data(self.session.request(SessionRequest::Page { chapter_id: chapter.to_owned(), index }, stopped)?, "Could not load this Kotatsu page.")
    }

    pub fn progress(&mut self, chapter: &str, session: &str, index: usize, finished: bool,
        store: &mut LibraryStore, stopped: &AtomicBool) -> Result<Progress, &'static str> {
        // Progress is local storage, but authority still belongs to the
        // current live chapter session. A dead worker cannot authorize a
        // delayed renderer message, even if its old token still matches.
        if stopped.load(std::sync::atomic::Ordering::Acquire) || !self.session.is_live() {
            self.active = None;
            return Err(SESSION_CHANGED);
        }
        let active = self.active(chapter, session)?;
        store.save_progress(active.saved.clone(), chapter, index, active.count, finished)
    }

    pub fn close_chapter(&mut self, chapter: &str, session: &str, stopped: &AtomicBool)
        -> Result<bool, &'static str> {
        if self.active(chapter, session).is_err() { return Ok(false); }
        data(self.session.request(SessionRequest::CloseChapter { id: chapter.to_owned() }, stopped)?, "Could not close this Kotatsu chapter.")?;
        self.active = None;
        Ok(true)
    }

    pub(crate) fn has_open_chapter(&self) -> bool { self.active.is_some() }

    pub(crate) fn shutdown_for_update(&mut self) -> Result<(), &'static str> {
        self.session.shutdown_for_update()
    }

    pub(crate) fn update_exit_observed(&mut self) -> bool {
        self.session.update_exit_observed()
    }

    pub fn shutdown(&mut self, stopped: &AtomicBool) -> Result<(), &'static str> {
        self.active = None;
        data(self.session.request(SessionRequest::Shutdown, stopped)?, "Could not close the Kotatsu reader.")?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parser_rejections_report_stage_without_exposing_provider_data() {
        let stage = "Could not load this Kotatsu catalogue.";
        assert_eq!(data(SessionOutcome::Rejected(HostError::Rejected,None), stage).unwrap_err(), stage);
        assert_eq!(data(SessionOutcome::Rejected(HostError::SourceFailed,None), stage).unwrap_err(), stage);
        assert_eq!(data(SessionOutcome::Rejected(HostError::Unsupported,None), stage).unwrap_err(),
            "This source requires a feature Kotatsu Reader does not support.");
        assert_eq!(data(SessionOutcome::Rejected(HostError::Timeout,None), stage).unwrap_err(),
            "The Kotatsu source timed out.");
    }

    #[test]
    fn specific_page_and_manifest_failures_keep_safe_closed_messages() {
        let stage="Could not load this Kotatsu page.";
        for (error,status,expected) in [
            (HostError::EmptyPageManifest,None,"The Kotatsu source returned no chapter images. The source may have changed."),
            (HostError::InvalidPageManifest,None,"The Kotatsu source returned an invalid chapter page list."),
            (HostError::UnsupportedPageLocator,None,"The Kotatsu source returned an unsupported page image address."),
            (HostError::BrowserVerification,None,"This source requires browser verification."),
            (HostError::UnsupportedImageMime,None,"The Kotatsu source returned an unsupported image format instead of a readable image."),
            (HostError::InvalidImage,None,"The Kotatsu source returned invalid or oversized image data."),
            (HostError::HttpStatus,Some(403),"The Kotatsu source denied access to the request."),
            (HostError::HttpStatus,Some(404),"The requested Kotatsu source content is unavailable."),
            (HostError::HttpStatus,Some(429),"The Kotatsu source is rate limiting requests. Retry later."),
            (HostError::HttpStatus,Some(503),"The Kotatsu source is temporarily unavailable."),
        ]{assert_eq!(data(SessionOutcome::Rejected(error,status),stage).unwrap_err(),expected);}
    }
    struct TestRoot(PathBuf);
    impl TestRoot {
        fn new() -> Self {
            Self(std::env::temp_dir().join(format!("tsugi-redo-library-{}", random_id().unwrap())))
        }
    }
    impl Drop for TestRoot {
        fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
    }

    fn fixture() -> SavedTitle {
        SavedTitle { id: "MANGADEX:42".into(), title: "Original fixture".into(),
            locator: "10000000-0000-4000-8000-000000000001".into(), cover_locator: None }
    }

    #[test]
    fn library_progress_is_atomic_and_survives_reopen() {
        let root = TestRoot::new();
        let saved = fixture();
        let chapter = "MANGADEX:42:71";
        {
            let mut store = LibraryStore::open(&root.0).unwrap();
            assert!(LibraryStore::open(&root.0).is_err());
            store.set_library(saved.clone(), true).unwrap();
            assert_eq!(store.rows(true).len(), 1);
            store.save_progress(saved.clone(), chapter, 8, 10, false).unwrap();
            assert!(store.save_progress(saved.clone(), "MANGADEX:43:71", 0, 10, false).is_err());
            assert!(store.save_progress(saved.clone(), chapter, 10, 10, false).is_err());
            assert!(store.save_progress(saved.clone(), chapter, 1, 10, true).is_err());
            let mut wrong = saved.clone();
            wrong.locator = "10000000-0000-4000-8000-000000000002".into();
            assert!(store.set_library(wrong, true).is_err());
            assert_eq!(store.rows(false)[0].progress.as_ref().unwrap().index, 8);
        }
        {
            let mut store = LibraryStore::open(&root.0).unwrap();
            assert_eq!(store.seed(&saved.id), Some(saved.clone()));
            assert_eq!(store.resume(&saved.id, chapter, 5).index, 4);
            store.save_progress(saved.clone(), chapter, 9, 10, true).unwrap();
            store.save_progress(saved.clone(), chapter, 0, 10, false).unwrap();
            assert!(store.resume(&saved.id, chapter, 10).finished);
            assert!(!store.resume(&saved.id, chapter, 11).finished);
            store.set_library(saved.clone(), false).unwrap();
            assert!(store.rows(true).is_empty());
            assert_eq!(store.rows(false)[0].id, saved.id);
            assert!(!serde_json::to_string(&store.rows(false)).unwrap().contains(&saved.locator));
        }
        let reopened = LibraryStore::open(&root.0).unwrap();
        assert_eq!(reopened.rows(false).len(), 1);
        assert!(reopened.rows(true).is_empty());
        assert_eq!(reopened.seed(&saved.id), Some(saved));
    }

    #[test]
    fn detail_progress_is_exact_bounded_read_only_and_survives_reopen() {
        let root = TestRoot::new();
        let saved = fixture();
        let row = |id: &str, number, volume| Chapter { id: id.into(), title: None,
            number: Some(number), volume: Some(volume), branch: None, scanlator: None };
        let current = [row("MANGADEX:42:71", 1.0, 1), row("MANGADEX:42:72", 1.0, 1),
            row("MANGADEX:42:73", 1.0, 2)];
        {
            let mut store = LibraryStore::open(&root.0).unwrap();
            store.set_library(saved.clone(), true).unwrap();
            store.save_progress(saved.clone(), "MANGADEX:42:71", 2, 3, true).unwrap();
            store.save_progress(saved.clone(), "MANGADEX:42:73", 0, 3, false).unwrap();
            store.save_progress(saved.clone(), "MANGADEX:42:74", 0, 3, false).unwrap();
            let other = SavedTitle { id:"MANGADEX:43".into(), locator:"10000000-0000-4000-8000-000000000002".into(), ..saved.clone() };
            store.save_progress(other, "MANGADEX:43:71", 2, 3, true).unwrap();
        }
        let mut store = LibraryStore::open(&root.0).unwrap();
        let generation = store.state.generation;
        let (in_library, last, progress) = store.detail_progress(&saved.id, &current).unwrap();
        assert!(in_library);
        assert_eq!(last.as_deref(), Some("MANGADEX:42:74"));
        assert_eq!(progress.keys().map(String::as_str).collect::<Vec<_>>(), ["MANGADEX:42:71", "MANGADEX:42:73"]);
        assert!(progress["MANGADEX:42:71"].finished);
        assert!(!progress["MANGADEX:42:73"].finished);
        assert_eq!(store.state.generation, generation);
        assert!(store.detail_progress(&saved.id, &[row("MANGADEX:43:71", 1.0, 1)]).is_err());
        let pinned = SavedTitle { id:"AINZSCANS:42".into(), locator:"/original/series".into(), ..saved };
        store.set_library(pinned.clone(), true).unwrap();
        store.state.titles.get_mut(&pinned.id).unwrap().parser_revision = None;
        assert_eq!(store.detail_progress(&pinned.id, &[]).unwrap_err(), PREVIOUS_LOCATOR);
    }

    #[test]
    fn v1_disjoint_domain_records_remain_unmodified_and_only_old_identity_is_guarded() {
        let root = TestRoot::new();
        drop(LibraryStore::open(&root.0).unwrap()); // establish the private native directory
        let mut v1 = State::empty();
        v1.version = PREVIOUS_VERSION;
        let sources = ["AINZSCANS", "LUVYAA", "MANGASORIGINES", "MANGATOP",
            "MANGA_SCANTRAD", "MANHUAUS", "RIMUSCANS", "WEBNEX"];
        for source in sources {
            let saved = SavedTitle { id: format!("{source}:42"), title: "Original fixture".into(),
                locator: "/original/series".into(), cover_locator: None };
            v1.touch(saved.clone()).unwrap().in_library = true;
            let entry = v1.titles.get_mut(&saved.id).unwrap();
            entry.parser_revision = None;
            let chapter = format!("{source}:42:71");
            entry.last_chapter = Some(chapter.clone());
            entry.chapters.insert(chapter, Progress { index: 1, page_count: 3, finished: false });
        }
        v1.validate(PREVIOUS_VERSION).unwrap();
        let data = serde_json::to_vec(&v1).unwrap();
        let path = root.0.join("library-v1.json");
        fs::write(&path, &data).unwrap();
        let mut store = LibraryStore::open(&root.0).unwrap();
        assert_eq!(store.rows(true).len(), sources.len());
        assert_eq!(store.rows(false).len(), sources.len());
        for source in &sources[..7] {
            let id = format!("{source}:42");
            let saved = store.seed(&id).unwrap();
            assert_eq!(store.compatible_seed(&id).unwrap_err(), PREVIOUS_LOCATOR);
            assert_eq!(store.set_library(saved.clone(), true).unwrap_err(), PREVIOUS_LOCATOR);
            assert_eq!(store.save_progress(saved, &format!("{id}:71"), 2, 3, true).unwrap_err(), PREVIOUS_LOCATOR);
        }
        assert!(store.compatible_seed("WEBNEX:42").unwrap().is_some());
        assert!(!root.0.join("library-v2.json").exists());
        let current = SavedTitle { id: "MANGASORIGINES:43".into(), title: "New fixture".into(),
            locator: "/new/series".into(), cover_locator: None };
        store.set_library(current.clone(), true).unwrap();
        assert_eq!(store.compatible_seed(&current.id).unwrap(), Some(current.clone()));
        assert_eq!(store.rows(true).len(), sources.len() + 1);
        assert_eq!(fs::read(&path).unwrap(), data);
        drop(store);
        let mut reopened = LibraryStore::open(&root.0).unwrap();
        assert_eq!(reopened.compatible_seed(&current.id).unwrap(), Some(current));
        assert_eq!(reopened.compatible_seed("MANGASORIGINES:42").unwrap_err(), PREVIOUS_LOCATOR);
        // Explicit library removal remains available and does not erase history.
        let old = reopened.seed("MANGASORIGINES:42").unwrap();
        reopened.set_library(old, false).unwrap();
        assert!(reopened.rows(false).iter().any(|r| r.id == "MANGASORIGINES:42"));
        assert_eq!(fs::read(&path).unwrap(), data);
    }

    #[test]
    fn invalid_existing_state_is_not_silently_replaced() {
        let root = TestRoot::new();
        {
            let mut store = LibraryStore::open(&root.0).unwrap();
            store.set_library(fixture(), true).unwrap();
        }
        let path = root.0.join("library-v2.json");
        let original = fs::read(&path).unwrap();
        let mut corrupted: serde_json::Value = serde_json::from_slice(&original).unwrap();
        corrupted["engine"] = serde_json::json!("suwayomi");
        let bytes = serde_json::to_vec(&corrupted).unwrap();
        fs::write(&path, &bytes).unwrap();
        assert!(LibraryStore::open(&root.0).is_err());
        assert_eq!(fs::read(&path).unwrap(), bytes);
        fs::write(&path, original).unwrap();
        assert_eq!(LibraryStore::open(&root.0).unwrap().rows(true).len(), 1);
    }
}
