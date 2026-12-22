//! Short-lived, one-use capabilities for files explicitly opened from Explorer.
use std::collections::BTreeMap;
use std::fs::{File, symlink_metadata};
use std::io::Read;
use std::os::windows::fs::MetadataExt;
use std::path::{Component, Path, Prefix};
use std::time::{Duration, Instant};

use aiostreams_desktop_core::bridge::Outbound;

const MAX_BYTES: u64 = 128 * 1024 * 1024;
const MAX_PENDING: usize = 8;
const TTL: Duration = Duration::from_secs(90);
const REPARSE_POINT: u32 = 0x400;

fn audio_mime(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "mp3" => Some("audio/mpeg"),
        "m4a" => Some("audio/mp4"),
        "flac" => Some("audio/flac"),
        "wav" => Some("audio/wav"),
        "ogg" | "opus" => Some("audio/ogg"),
        "aac" => Some("audio/aac"),
        _ => None,
    }
}

fn ordinary_part(value: &std::ffi::OsStr) -> bool {
    let value = value.to_string_lossy();
    if value.contains(':') { return false; }
    let base = value.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    let port = base.strip_prefix("COM").or_else(|| base.strip_prefix("LPT"));
    !matches!(base.as_str(), "CON" | "CONIN$" | "CONOUT$" | "PRN" | "AUX" | "NUL")
        && !port.is_some_and(|number| matches!(number, "0"|"1"|"2"|"3"|"4"|"5"|"6"|"7"|"8"|"9"|"¹"|"²"|"³"))
}

/// Accept literal drive paths, including extended-length paths. Never interpret
/// shell URLs, UNC shares, device filenames, or NTFS alternate data streams.
pub fn is_audio_argument(path: &Path) -> bool {
    let mut parts = path.components();
    matches!(parts.next(), Some(Component::Prefix(prefix))
        if matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_)))
        && matches!(parts.next(), Some(Component::RootDir))
        && parts.all(|part| matches!(part, Component::Normal(value) if ordinary_part(value)))
        && audio_mime(path).is_some()
}

fn local_drive(path: &Path) -> bool {
    let Some(Component::Prefix(prefix)) = path.components().next() else { return false; };
    let (Prefix::Disk(drive) | Prefix::VerbatimDisk(drive)) = prefix.kind() else { return false; };
    let root = [u16::from(drive), u16::from(b':'), u16::from(b'\\'), 0];
    let kind = unsafe { windows_sys::Win32::Storage::FileSystem::GetDriveTypeW(root.as_ptr()) };
    matches!(kind, 2 | 3 | 5 | 6) // removable, fixed, optical, RAM disk; not mapped network shares
}

struct Grant {
    file: File,
    mime: &'static str,
    expires: Instant,
}

#[derive(Default)]
pub struct Inbox {
    grants: BTreeMap<String, Grant>,
    pending: Vec<(String, String)>,
    ready: bool,
}

impl Inbox {
    fn prune(&mut self, now: Instant) {
        self.grants.retain(|_, grant| now < grant.expires);
        self.pending.retain(|(token, _)| self.grants.contains_key(token));
    }

    pub fn receive(&mut self, path: &Path) -> Option<Outbound> {
        self.prune(Instant::now());
        if self.grants.len() >= MAX_PENDING || (!is_audio_argument(path) || !local_drive(path)) {
            return None;
        }
        let name = path.file_name()?.to_string_lossy().into_owned();
        let mime = audio_mime(path)?;
        if symlink_metadata(path).ok()?.file_attributes() & REPARSE_POINT != 0 {
            return None;
        }
        let canonical = path.canonicalize().ok()?;
        if !is_audio_argument(&canonical) || !local_drive(&canonical) {
            return None;
        }
        // Rust opens Windows files with read/write/delete sharing. Retain the
        // read-only handle, not a path that could resolve to a different file.
        let file = File::open(canonical).ok()?;
        let meta = file.metadata().ok()?;
        if !meta.is_file() || meta.file_attributes() & REPARSE_POINT != 0 ||
            !(1..=MAX_BYTES).contains(&meta.len()) {
            return None;
        }
        let mut bytes = [0; 16];
        getrandom::fill(&mut bytes).ok()?;
        let token = bytes.iter().map(|byte| format!("{byte:02x}")).collect::<String>();
        self.grants.insert(token.clone(), Grant { file, mime, expires: Instant::now()+TTL });
        if self.ready {
            return Some(Outbound::MusicOpenedFile { token, name });
        }
        self.pending.push((token, name));
        None
    }

    pub fn ready(&mut self) -> Vec<Outbound> {
        self.ready = true;
        self.prune(Instant::now());
        self.pending.drain(..).map(|(token, name)| Outbound::MusicOpenedFile { token, name }).collect()
    }

    pub fn page_loading(&mut self) {
        if self.ready {
            self.grants.clear();
        }
        self.ready = false;
    }

    pub fn take(&mut self, token: &str) -> Option<(&'static str, File)> {
        self.prune(Instant::now());
        let grant = self.grants.remove(token)?;
        Some((grant.mime, grant.file))
    }
}

pub fn read_grant(mime: &'static str, file: File) -> Option<(&'static str, Vec<u8>)> {
    let mut data = Vec::new();
    file.take(MAX_BYTES + 1).read_to_end(&mut data).ok()?;
    (1..=MAX_BYTES).contains(&(data.len() as u64)).then_some((mime, data))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_typed_local_audio_paths_are_eligible() {
        for yes in [r"C:\some 日本語\song.FLAC", r"\\?\E:\long folder\later.m4a"] {
            assert!(is_audio_argument(Path::new(yes)), "{yes}");
        }
        for no in [
            r"song.mp3", r"X:song.mp3", r"\\server\share\song.mp3",
            r"\\?\UNC\server\share\song.mp3", r"\\.\C:\song.mp3",
            r"\\?\GLOBALROOT\Device\HarddiskVolume1\song.mp3",
            r"C:\secret:fake.mp3", r"C:\foo\..\song.mp3", r"C:\track.exe", r"C:\COM1.mp3",
        ] {
            assert!(!is_audio_argument(Path::new(no)), "{no}");
        }
    }

    #[test]
    fn queued_open_uses_an_opaque_single_read_grant() {
        let root = std::env::temp_dir().join(format!("tsugi-music-open-{}", std::process::id()));
        let folder = root.join("a".repeat(120)).join("b".repeat(120));
        std::fs::create_dir_all(&folder).unwrap();
        let path = folder.join("日本語 recording.wav");
        assert!(path.as_os_str().len()>260);
        std::fs::write(&path, b"fixture").unwrap();
        let mut inbox = Inbox::default();
        assert!(inbox.receive(&path).is_none());
        let items = inbox.ready();
        let [Outbound::MusicOpenedFile { token, name }] = items.as_slice() else { panic!("no file"); };
        assert_eq!(token.len(), 32);
        assert_eq!(name.as_str(), path.file_name().unwrap().to_string_lossy().as_ref());
        std::fs::remove_file(&path).unwrap(); // do not prevent Windows file management
        let (mime, file) = inbox.take(token).unwrap();
        assert_eq!(read_grant(mime,file), Some(("audio/wav", b"fixture".to_vec())));
        assert!(inbox.take(token).is_none());
        std::fs::remove_dir_all(root).unwrap();
    }
}
