//! Local video authority comes only from the user's Windows file picker.
//! The renderer receives an expiring, single-use grant, never a filesystem path.
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use aiostreams_desktop_core::{playback, player::Player};

pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 100 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn media_file(path: &Path) -> Option<PathBuf> {
    let canonical = path.canonicalize().ok()?;
    if !canonical.is_file() || !canonical.extension()?.to_str().is_some_and(|ext| matches!(ext.to_ascii_lowercase().as_str(), "mp4" | "mkv" | "webm" | "mov" | "avi" | "m4v" | "mpg" | "mpeg" | "ts" | "m2ts")) { return None; }
    // Reject devices, alternate streams, UNC and other network paths.
    let s = canonical.to_str()?.strip_prefix(r"\\?\")?;
    let b = s.as_bytes();
    if b.len() < 4 || !b[0].is_ascii_alphabetic() || b[1] != b':' || b[2] != b'\\' || s[2..].contains(':') { return None; }
    Some(canonical)
}

pub struct Grant { id: String, path: PathBuf, created: Instant }
impl Grant {
    fn new(id: String, path: PathBuf) -> Option<Self> {
        if !valid_id(&id) { return None; }
        Some(Self { id, path: media_file(&path)?, created: Instant::now() })
    }
    pub fn name(&self) -> Option<String> { self.path.file_name()?.to_str().map(str::to_owned) }
    fn consume(self, id: &str) -> Option<PathBuf> {
        if self.id != id || self.created.elapsed() > Duration::from_secs(120) { return None; }
        let current = media_file(&self.path)?;
        (current == self.path).then_some(current)
    }
}

pub fn choose(owner: isize, request: String, hint: &str) -> Option<Grant> {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::UI::Controls::Dialogs::{GetOpenFileNameW, OPENFILENAMEW, OFN_DONTADDTORECENT, OFN_FILEMUSTEXIST, OFN_NOCHANGEDIR, OFN_NODEREFERENCELINKS, OFN_PATHMUSTEXIST};
    if !valid_id(&request) { return None; }
    let filter = "Video files\0*.mp4;*.mkv;*.webm;*.mov;*.avi;*.m4v;*.mpg;*.mpeg;*.ts;*.m2ts\0\0".encode_utf16().collect::<Vec<_>>();
    let title = "Choose a local video\0".encode_utf16().collect::<Vec<_>>();
    let mut path = vec![0u16; 32768];
    let hint = hint.trim_matches('"');
    // Prefill only a conventional absolute local path; no shell/device/UNC hint.
    let b = hint.as_bytes();
    if b.len() >= 4 && hint.len() <= 4096 && b[0].is_ascii_alphabetic() && b[1] == b':' && matches!(b[2], b'\\' | b'/') && !hint.chars().any(|c| c.is_control()) && !hint[2..].contains(':') {
        let hint = hint.encode_utf16().collect::<Vec<_>>();
        path[..hint.len()].copy_from_slice(&hint);
    }
    let mut dialog = OPENFILENAMEW { lStructSize: std::mem::size_of::<OPENFILENAMEW>() as u32,
        hwndOwner: owner as _, lpstrFilter: filter.as_ptr(), lpstrTitle: title.as_ptr(),
        lpstrFile: path.as_mut_ptr(), nMaxFile: path.len() as u32,
        Flags: OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR | OFN_DONTADDTORECENT | OFN_NODEREFERENCELINKS,
        ..Default::default() };
    // Fixed buffers outlive this modal Win32 API call, which the user must confirm.
    if unsafe { GetOpenFileNameW(&mut dialog) } == 0 { return None; }
    let length = path.iter().position(|unit| *unit == 0)?;
    if length == 0 { return None; }
    Grant::new(request, OsString::from_wide(&path[..length]).into())
}

pub fn open(player: Option<&Player>, grant: Option<Grant>, id: &str) -> bool {
    (|| {
        let path = grant?.consume(id)?;
        let p = player?;
        let url = path.to_str()?.to_owned();
        let load = playback::Load { url: url.clone(), headers: Default::default(), start_ms: 0.0,
            append: false, live: false, audio_languages: Vec::new(), subtitle_languages: Vec::new(), subtitle_mode: playback::SubtitleMode::Default };
        p.load(&load, &|candidate| candidate == url.as_str()).ok()?;
        p.stop_music_audio();
        Some(())
    })().is_some()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_video_grant_only_accepts_exact_local_video_and_expires() {
        let root=std::env::temp_dir().join(format!("tsugi-local-video-{}",std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let path=root.join("original.mp4");std::fs::write(&path,b"fixture only").unwrap();
        let non_video=root.join("private.txt");std::fs::write(&non_video,b"fixture only").unwrap();
        assert!(Grant::new("valid".into(),non_video).is_none());
        assert!(Grant::new("invalid/path".into(),path.clone()).is_none());
        let grant=Grant::new("valid".into(),path.clone()).unwrap();assert_eq!(grant.name().as_deref(),Some("original.mp4"));assert!(grant.consume("foreign").is_none());
        let mut grant=Grant::new("valid".into(),path.clone()).unwrap();grant.created-=Duration::from_secs(121);assert!(grant.consume("valid").is_none());
        assert_eq!(Grant::new("valid".into(),path.clone()).unwrap().consume("valid"),path.canonicalize().ok());
        let grant=Grant::new("valid".into(),path.clone()).unwrap();std::fs::remove_file(path).unwrap();assert!(grant.consume("valid").is_none());
        let _=std::fs::remove_dir_all(root);
    }
}
