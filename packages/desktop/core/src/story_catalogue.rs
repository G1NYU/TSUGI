//! Bounded, anonymous YouTube discovery for the opt-in Reader story hub.
//! Only fixed search categories, never a renderer-supplied URL or extractor flag.
use serde_json::{Value, json};
use std::{collections::HashSet, path::Path, process::Command};

const MAX_ROWS: usize = 30;
const MAX_BYTES: usize = 2 * 1024 * 1024;

pub(crate) fn search_target(category: &str) -> Result<&'static str, &'static str> {
    match category {
        "reincarnation" => Ok("ytsearch30:AI reincarnation fantasy story full audiobook"),
        "kingdom-building" => Ok("ytsearch30:AI kingdom building fantasy story full audiobook"),
        "stone-age" => Ok("ytsearch30:AI prehistoric stone age survival story full audiobook"),
        _ => Err("Unknown story category."),
    }
}

pub(crate) fn search_command(resolver: &Path, directory: &Path, target: &str) -> Command {
    let mut command = Command::new(resolver);
    command.current_dir(directory).args([
        "--ignore-config", "--no-plugin-dirs", "--no-cache-dir", "--no-cookies",
        "--no-cookies-from-browser", "--no-js-runtimes", "--socket-timeout", "8",
        "--retries", "0", "--extractor-retries", "0", "--encoding", "utf-8",
        "--use-extractors", "youtube:search,youtube", "--flat-playlist", "--lazy-playlist",
        "--playlist-end", "30", "--skip-download", "--dump-json", "--quiet", "--", target,
    ]);
    command
}

fn label(value: &Value, limit: usize) -> Option<&str> {
    let value = value.as_str()?.trim();
    (!value.is_empty() && value.encode_utf16().count() <= limit &&
        !value.chars().any(char::is_control)).then_some(value)
}

pub(crate) fn parse_rows(bytes: &[u8]) -> Result<Value, &'static str> {
    if bytes.len() > MAX_BYTES { return Err("Story catalogue exceeded its size limit."); }
    let mut rows = Vec::new();
    let mut ids = HashSet::new();
    let mut count = 0;
    for line in bytes.split(|&b| b == b'\n').filter(|line| !line.iter().all(u8::is_ascii_whitespace)) {
        count += 1;
        if count > MAX_ROWS || line.len() > 256 * 1024 { return Err("Story catalogue exceeded its row limit."); }
        let item: Value = serde_json::from_slice(line).map_err(|_| "Invalid story catalogue response.")?;
        if !item.is_object() { return Err("Invalid story catalogue response."); }
        if item["is_live"] == true || matches!(item["live_status"].as_str(), Some("is_live" | "is_upcoming" | "post_live")) { continue; }
        let Some(id) = item["id"].as_str().filter(|id| id.len() == 11 &&
            id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, '-' | '_'))) else { continue; };
        // A flat YouTube search result names its extractor in ie_key. Do not
        // turn another provider's identifier into a guessed YouTube video.
        if item["ie_key"].as_str() != Some("Youtube") { continue; }
        let Some(title) = label(&item["title"], 300) else { continue; };
        let Some(creator) = label(&item["channel"], 200).or_else(|| label(&item["uploader"], 200)) else { continue; };
        let Some(duration) = item["duration"].as_f64().filter(|d| d.is_finite() && *d >= 3600.0 && *d <= 36000.0) else { continue; };
        if ids.insert(id.to_owned()) {
            rows.push(json!({"id": id, "title": title, "creator": creator, "duration": duration.round() as u64}));
        }
    }
    Ok(Value::Array(rows))
}

#[cfg(windows)]
mod worker {
    use super::*;
    use crate::{bridge::Outbound, music_resolver::Transfer, player::Emit};
    use std::sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}};
    use std::thread::{self, JoinHandle};
    use std::time::Duration;

    #[derive(Clone, PartialEq, Eq)]
    struct Intent { request: String, category: String }
    pub(crate) struct Searches {
        desired: Arc<Mutex<Option<Intent>>>,
        quit: Arc<AtomicBool>,
        worker: Option<JoinHandle<()>>,
    }
    fn deliver(emit: &Emit, desired: &Mutex<Option<Intent>>, intent: &Intent, outcome: Result<Value, &'static str>) {
        let current = desired.lock().ok().is_some_and(|mut slot| {
            if slot.as_ref() != Some(intent) { return false; }
            *slot = None;
            true
        });
        if !current { return; }
        let (data, error) = match outcome {
            Ok(data) => (Some(data), None),
            Err(error) => (None, Some(error.to_owned())),
        };
        emit(Outbound::YoutubeMusicResult { request: intent.request.clone(), data, error });
    }
    impl Searches {
        pub(crate) fn new(emit: Emit) -> Result<Self, &'static str> {
            let desired: Arc<Mutex<Option<Intent>>> = Arc::new(Mutex::new(None));
            let quit = Arc::new(AtomicBool::new(false));
            let (slot, stopped) = (desired.clone(), quit.clone());
            let worker = thread::Builder::new().name("tsugi-story-catalogue".into()).spawn(move || {
                let mut active: Option<(Intent, Transfer)> = None;
                while !stopped.load(Ordering::Acquire) {
                    let next = match slot.lock() { Ok(slot) => slot.clone(), Err(_) => return };
                    if active.as_ref().map(|(intent, _)| intent) != next.as_ref() {
                        active.take(); // terminate the previous owned subprocess
                        if let Some(intent) = next {
                            if stopped.load(Ordering::Acquire) { break; }
                            // Recheck after dropping an earlier process; a disabled
                            // or replaced request must not launch from a stale slot.
                            if slot.lock().ok().is_some_and(|s| s.as_ref() == Some(&intent)) {
                                match Transfer::start_story_search(&intent.category) {
                                    Ok(transfer) => active = Some((intent, transfer)),
                                    Err(error) => deliver(&emit, &slot, &intent, Err(error)),
                                }
                            }
                        }
                    }
                    if let Some((_, transfer)) = &mut active
                        && let Some(outcome) = transfer.poll().transpose()
                    {
                        let (intent, transfer) = active.take().expect("active story search");
                        drop(transfer);
                        deliver(&emit, &slot, &intent, outcome.and_then(|bytes| parse_rows(&bytes)));
                    }
                    thread::sleep(Duration::from_millis(40));
                }
            }).map_err(|_| "Could not start the story catalogue worker.")?;
            Ok(Self { desired, quit, worker: Some(worker) })
        }
        pub(crate) fn start(&self, request: String, category: String) -> bool {
            if request.is_empty() || request.len() > 100 || search_target(&category).is_err() { return false; }
            self.desired.lock().ok().is_some_and(|mut slot| {
                *slot = Some(Intent { request, category });
                true
            })
        }
        pub(crate) fn cancel(&self, request: &str) {
            if let Ok(mut slot) = self.desired.lock() && slot.as_ref().is_some_and(|i| i.request == request) { *slot = None; }
        }
    }
    impl Drop for Searches {
        fn drop(&mut self) {
            self.quit.store(true, Ordering::Release);
            if let Some(worker) = self.worker.take() { let _ = worker.join(); }
        }
    }
}
#[cfg(windows)]
pub(crate) use worker::Searches;

#[cfg(test)]
mod tests {
    use super::*;
    fn row(id: &str, duration: f64) -> Value {
        json!({"id": id, "ie_key":"Youtube","title":"Example story","channel":"Example creator",
            "duration":duration,"url":"https://example.invalid/private","description":"untrusted"})
    }
    fn bytes(rows: &[Value]) -> Vec<u8> {
        rows.iter().map(|row| row.to_string()).collect::<Vec<_>>().join("\n").into_bytes()
    }
    #[test]
    fn admits_only_bounded_public_long_form_metadata() {
        let valid = row("abcdefghijk", 7200.0);
        let mut upcoming = row("abcdefghijl", 7200.0);
        upcoming["live_status"] = json!("is_upcoming");
        let mut other = row("abcdefghijm", 7200.0);
        other["ie_key"] = json!("Other");
        let parsed = parse_rows(&bytes(&[valid.clone(), valid, upcoming, other,
            row("abcdefghijn",3599.0),row("abcdefghijo",36001.0)])).unwrap();
        assert_eq!(parsed,json!([{"id":"abcdefghijk","title":"Example story","creator":"Example creator","duration":7200}]));
        assert!(parse_rows(&bytes(&vec![row("abcdefghijk",7200.0);31])).is_err());
        assert!(parse_rows(b"not json").is_err());
        assert!(parse_rows(&vec![b' ';MAX_BYTES+1]).is_err());
    }
    #[test]
    fn fixed_categories_never_accept_an_address_or_command() {
        for category in ["reincarnation","kingdom-building","stone-age"] {
            let target = search_target(category).unwrap();
            let command = search_command(Path::new("yt-dlp.exe"),Path::new("."),target);
            let args = command.get_args().map(|v|v.to_string_lossy().into_owned()).collect::<Vec<_>>();
            assert!(args.iter().any(|arg|arg=="--skip-download"));
            assert!(args.iter().any(|arg|arg=="--no-cookies-from-browser"));
            assert!(args.iter().any(|arg|arg=="--no-plugin-dirs"));
            assert_eq!(args.last().map(String::as_str),Some(target));
            assert!(target.starts_with("ytsearch30:"));
        }
        for invalid in ["","https://example.org","--exec","reincarnation\nfoo"] {
            assert!(search_target(invalid).is_err());
        }
    }
}
