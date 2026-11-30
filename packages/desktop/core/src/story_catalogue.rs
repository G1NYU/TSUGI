//! Bounded, anonymous YouTube discovery for the opt-in Reader story hub.
//! Fixed themes, literal YouTube search queries, and exact single-video IDs; no arbitrary URLs or extractor flags.
use serde_json::{Value, json};
use std::{collections::HashSet, path::Path, process::Command};

const MAX_ROWS: usize = 100;
const MAX_BYTES: usize = 2 * 1024 * 1024;
const REFERENCE_VIDEO_IDS: &str = include_str!("story_reference_ids.txt");

fn reference_video(id: &str) -> bool {
    REFERENCE_VIDEO_IDS.lines().any(|reference| reference == id)
}

/// Positive title evidence of narrative/visual-fiction tropes. This is a
/// discovery heuristic, not an AI-authorship or frame-analysis classifier.
/// The actual resolver separately requires picture and audio.
fn story_title_matches(id: &str, title: &str) -> bool {
    if reference_video(id) { return true; }
    let title = title.to_lowercase();
    let unrelated = ["how to make", "how to create", "how to generate",
        "ai video generator", "ai animation tutorial", "ai story tutorial",
        "prompt engineering", "relaxing music", "sleep music", "ambient music",
        "audiobook tutorial", "audiobook production", "full course"];
    if unrelated.iter().any(|term| title.contains(*term)) { return false; }
    let signals = ["manhwa", "manhua", "manga recap", "anime recap", "novel recap",
        "webnovel", "web novel", "reincarnat", "transmigrat", "isekai", "reborn",
        "kingdom build", "empire build", "built an empire", "stone age", "prehistoric",
        "apocalypse", "survival game", "cultivation", "leveling", "levelling", "litrpg",
        "lit rpg", "system awak", "cheat system", "motion comic", "animated story",
        "illustrated story", "ai story", "ai-generated story", "ai anime", "ai animation",
        "fantasy story", "full story", "story compilation", "story recap"];
    signals.iter().any(|term| title.contains(*term))
}

#[derive(Clone, Copy)]
enum StoryRequest<'a> { Theme(&'static str), Search(&'a str), Import(&'a str) }

fn video_id(id: &str) -> bool {
    id.len() == 11 && id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

fn parse_request(value: &str) -> Result<StoryRequest<'_>, &'static str> {
    if let Some(query) = value.strip_prefix("search:") {
        let query = query.trim();
        if query.is_empty() || query.encode_utf16().count() > 240 || query.chars().any(char::is_control) {
            return Err("Invalid story search.");
        }
        return Ok(StoryRequest::Search(query));
    }
    if let Some(id) = value.strip_prefix("import:") {
        return if video_id(id) { Ok(StoryRequest::Import(id)) } else { Err("Invalid YouTube video ID.") };
    }
    let theme = match value {
        "reincarnation" => "reincarnated reborn isekai full story manhwa recap",
        "kingdom-building" => "kingdom building empire lord territory full story manhwa recap",
        "stone-age" => "stone age prehistoric survival illustrated full story",
        "apocalypse" => "zombie apocalypse survival game full story manhwa recap",
        "system-progression" => "system leveling cultivation progression fantasy manhwa full story",
        "visual-stories" => "AI animated illustrated fantasy story manhwa manhua recap full compilation",
        _ => return Err("Unknown story category."),
    };
    Ok(StoryRequest::Theme(theme))
}

pub(crate) fn search_target(value: &str) -> Result<String, &'static str> {
    Ok(match parse_request(value)? {
        StoryRequest::Theme(query) | StoryRequest::Search(query) => format!("ytsearch{MAX_ROWS}:{query}"),
        StoryRequest::Import(id) => format!("https://www.youtube.com/watch?v={id}"),
    })
}

pub(crate) fn search_command(resolver: &Path, directory: &Path, target: &str) -> Command {
    let mut command = Command::new(resolver);
    command.current_dir(directory).args([
        "--ignore-config", "--no-plugin-dirs", "--no-cache-dir", "--no-cookies",
        "--no-cookies-from-browser", "--no-js-runtimes", "--socket-timeout", "8",
        "--retries", "0", "--extractor-retries", "0", "--encoding", "utf-8",
        "--use-extractors", "youtube:search,youtube", "--skip-download", "--quiet",
    ]);
    if target.starts_with("https://www.youtube.com/watch?v=") {
        // Resolve only the canonical single-video metadata. No downloads or playlists.
        command.args(["--no-playlist", "--ignore-no-formats-error", "--print",
            "%(.{id,title,channel,uploader,duration,extractor_key,live_status,is_live,availability})j"]);
    } else {
        command.args(["--flat-playlist", "--lazy-playlist", "--playlist-end", "100", "--dump-json"]);
    }
    command.args(["--", target]);
    command
}

fn label(value: &Value, limit: usize) -> Option<&str> {
    let value = value.as_str()?.trim();
    (!value.is_empty() && value.encode_utf16().count() <= limit &&
        !value.chars().any(char::is_control)).then_some(value)
}

fn parse_rows(bytes: &[u8], request: &str) -> Result<Value, &'static str> {
    let request = parse_request(request)?;
    let is_theme = matches!(request, StoryRequest::Theme(_));
    let max_rows = if matches!(request, StoryRequest::Import(_)) { 1 } else { MAX_ROWS };
    if bytes.len() > MAX_BYTES { return Err("Story catalogue exceeded its size limit."); }
    let mut rows = Vec::new();
    let mut ids = HashSet::new();
    let mut count = 0;
    for line in bytes.split(|&b| b == b'\n').filter(|line| !line.iter().all(u8::is_ascii_whitespace)) {
        count += 1;
        if count > max_rows || line.len() > 256 * 1024 { return Err("Story catalogue exceeded its row limit."); }
        let item: Value = serde_json::from_slice(line).map_err(|_| "Invalid story catalogue response.")?;
        if !item.is_object() { return Err("Invalid story catalogue response."); }
        if item["is_live"] == true || matches!(item["live_status"].as_str(), Some("is_live" | "is_upcoming" | "post_live")) { continue; }
        let Some(id) = item["id"].as_str().filter(|id| video_id(id)) else { continue; };
        // Flat search entries use ie_key; resolved video metadata uses extractor_key.
        match request {
            StoryRequest::Import(expected) => {
                if id != expected || item["extractor_key"].as_str() != Some("Youtube") {
                    return Err("YouTube returned a different video.");
                }
            }
            _ => { if item["ie_key"].as_str() != Some("Youtube") { continue; } }
        }
        if matches!(item["availability"].as_str(), Some("private" | "needs_auth" | "premium_only" | "subscriber_only")) { continue; }
        let Some(title) = label(&item["title"], 300) else { continue; };
        // Apply keyword heuristics only to curated themes, never user-directed queries.
        if is_theme && !story_title_matches(id, title) { continue; }
        let Some(creator) = label(&item["channel"], 200).or_else(|| label(&item["uploader"], 200)) else { continue; };
        let Some(duration) = item["duration"].as_f64().filter(|d| d.is_finite() && *d >= 3600.0 && *d <= 36000.0) else { continue; };
        if ids.insert(id.to_owned()) {
            rows.push(json!({"id": id, "title": title, "creator": creator, "duration": duration.round() as u64}));
        }
    }
    // Keep provider order within each group; reference IDs rank first
    // when the search actually returns them with valid public metadata.
    if is_theme { rows.sort_by_key(|row| !row["id"].as_str().is_some_and(reference_video)); }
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
                        deliver(&emit, &slot, &intent, outcome.and_then(|bytes| parse_rows(&bytes, &intent.category)));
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
        json!({"id": id, "ie_key":"Youtube","title":"Example illustrated story","channel":"Example creator",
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
            row("abcdefghijn",3599.0),row("abcdefghijo",36001.0)]), "visual-stories").unwrap();
        assert_eq!(parsed,json!([{"id":"abcdefghijk","title":"Example illustrated story","creator":"Example creator","duration":7200}]));
        assert!(parse_rows(&bytes(&vec![row("abcdefghijk",7200.0);101]), "visual-stories").is_err());
        assert!(parse_rows(b"not json", "visual-stories").is_err());
        assert!(parse_rows(&vec![b' ';MAX_BYTES+1], "visual-stories").is_err());
    }
    #[test]
    fn reference_examples_and_visual_narrative_signals_drive_discovery() {
        let refs: Vec<_> = REFERENCE_VIDEO_IDS.lines().collect();
        assert_eq!(refs.len(), 41);
        assert_eq!(refs.iter().copied().collect::<HashSet<_>>().len(), 41);
        assert!(refs.iter().all(|id|id.len()==11 && id.bytes().all(|b|b.is_ascii_alphanumeric() || matches!(b,b'-'|b'_'))));
        assert!(story_title_matches("oPvh1TMswr8", "Title without genre metadata"));
        assert!(story_title_matches("vaTqngvMjy0", "Title without genre metadata"));
        for title in ["I Built an Empire | Manhwa Recap", "Reincarnated as a Farmer",
            "After 10 Years in a Zombie Apocalypse", "AI animated story compilation"] {
            assert!(story_title_matches("abcdefghijk",title), "{title}");
        }
        for title in ["How to make an AI animated story", "AI video generator full course",
            "10 hours of relaxing music", "Unrelated long documentary"] {
            assert!(!story_title_matches("abcdefghijk",title), "{title}");
        }
        let mut reference = row("oPvh1TMswr8", 7200.0);
        reference["title"] = json!("Title without genre metadata");
        let mut irrelevant = row("abcdefghijl", 7200.0);
        irrelevant["title"] = json!("AI animation tutorial");
        let result = parse_rows(&bytes(&[row("abcdefghijk",7200.0),irrelevant,reference.clone()]), "visual-stories").unwrap();
        assert_eq!(result.as_array().unwrap().len(),2);
        assert_eq!(result[0]["id"],"oPvh1TMswr8");
        reference["duration"] = json!(3599.0);
        assert_eq!(parse_rows(&bytes(&[reference]), "visual-stories").unwrap(),json!([]));
    }
    #[test]
    fn fixed_categories_never_accept_an_address_or_command() {
        for category in ["reincarnation","kingdom-building","stone-age","apocalypse","system-progression","visual-stories"] {
            let target = search_target(category).unwrap();
            let command = search_command(Path::new("yt-dlp.exe"),Path::new("."),&target);
            let args = command.get_args().map(|v|v.to_string_lossy().into_owned()).collect::<Vec<_>>();
            assert!(args.iter().any(|arg|arg=="--skip-download"));
            assert!(args.iter().any(|arg|arg=="--no-cookies-from-browser"));
            assert!(args.iter().any(|arg|arg=="--no-plugin-dirs"));
            assert_eq!(args.last().map(String::as_str),Some(target.as_str()));
            assert!(target.starts_with("ytsearch100:"));
        }
        for invalid in ["","https://example.org","--exec","reincarnation\nfoo"] {
            assert!(search_target(invalid).is_err());
        }
    }
    #[test]
    fn explicit_query_preserves_provider_order_and_chapter_titles() {
        let query = "search:The Wandering Emperor Chapter 37";
        assert_eq!(search_target(query).unwrap(), "ytsearch100:The Wandering Emperor Chapter 37");
        let mut chapter = row("abcdefghijk", 7200.0);
        chapter["title"] = json!("The Wandering Emperor Chapter 37");
        let mut next = row("oPvh1TMswr8", 7200.0);
        next["title"] = json!("Chapter 38");
        let parsed = parse_rows(&bytes(&[chapter.clone(), next, row("abcdefghijl",3599.0)]),query).unwrap();
        assert_eq!(parsed[0]["id"], "abcdefghijk");
        assert_eq!(parsed[1]["id"], "oPvh1TMswr8");
        assert_eq!(parsed.as_array().unwrap().len(),2);
        assert_eq!(parse_rows(&bytes(&[chapter]),"visual-stories").unwrap(),json!([]));
        for bad in ["search:", "search:  ", "search:chapter\n--exec", "import:../../etc/passwd", "import:https://example.org"] {
            assert!(search_target(bad).is_err());
        }
        assert!(search_target(&format!("search:{}", "x".repeat(241))).is_err());
        let target = search_target("search:--exec https://example.org").unwrap();
        let command = search_command(Path::new("yt-dlp.exe"), Path::new("."), &target);
        let args = command.get_args().map(|v| v.to_string_lossy().into_owned()).collect::<Vec<_>>();
        assert_eq!(&args[args.len()-2..], &["--".to_owned(),target]);
        assert!(!args.iter().any(|arg| arg == "--exec"));
        let mut candidates = (0..45).map(|i| row(&format!("v{i:010}"),3599.0)).collect::<Vec<_>>();
        candidates.push(row("abcdefghijk",7200.0));
        assert_eq!(parse_rows(&bytes(&candidates),query).unwrap().as_array().unwrap().len(),1);
    }

    #[test]
    fn import_requires_exact_single_youtube_video_metadata() {
        let request = "import:abcdefghijk";
        let target = search_target(request).unwrap();
        assert_eq!(target,"https://www.youtube.com/watch?v=abcdefghijk");
        let command = search_command(Path::new("yt-dlp.exe"),Path::new("."),&target);
        let args = command.get_args().map(|v| v.to_string_lossy().into_owned()).collect::<Vec<_>>();
        for required in ["--no-playlist","--skip-download","--no-cookies","--print"] {
            assert!(args.iter().any(|arg| arg==required));
        }
        assert!(!args.iter().any(|arg| arg=="--dump-json" || arg=="--flat-playlist"));
        let mut metadata = row("abcdefghijk",7200.0);
        metadata.as_object_mut().unwrap().remove("ie_key");
        metadata["extractor_key"] = json!("Youtube");
        metadata["title"] = json!("The Wandering Emperor Chapter 37");
        metadata["availability"] = json!("public");
        let parsed = parse_rows(&bytes(&[metadata.clone()]),request).unwrap();
        assert_eq!(parsed[0]["id"],"abcdefghijk");
        assert!(parsed[0].get("url").is_none());
        assert!(parse_rows(&bytes(&[metadata.clone(),metadata.clone()]),request).is_err());
        assert!(parse_rows(&bytes(&[metadata.clone()]),"import:abcdefghijl").is_err());
        let mut foreign = metadata.clone(); foreign["extractor_key"] = json!("Other");
        assert!(parse_rows(&bytes(&[foreign]),request).is_err());
        for duration in [3599.0,36001.0] {
            let mut invalid = metadata.clone(); invalid["duration"] = json!(duration);
            assert_eq!(parse_rows(&bytes(&[invalid]),request).unwrap(),json!([]));
        }
        metadata["availability"] = json!("needs_auth");
        assert_eq!(parse_rows(&bytes(&[metadata]),request).unwrap(),json!([]));
    }


    /// Opt-in external metadata smoke only. Ordinary CI is deterministic.
    /// Report rejection predicates, not raw provider responses or URLs.
    #[cfg(windows)]
    #[test]
    #[ignore = "requires live anonymous YouTube access and bundled music tools"]
    fn live_story_search_and_import_metadata() {
        use crate::music_resolver::Transfer;
        use std::{thread, time::Duration};

        fn request(intent: &str) -> Result<Value, &'static str> {
            let mut transfer = Transfer::start_story_search(intent)?;
            let bytes = loop {
                match transfer.poll()? {
                    Some(bytes) => break bytes,
                    None => thread::sleep(Duration::from_millis(40)),
                }
            };
            drop(transfer);
            if let Some(expected) = intent.strip_prefix("import:") {
                let mut count = 0usize;
                for line in bytes.split(|&b| b == b'\n').filter(|line| !line.iter().all(u8::is_ascii_whitespace)) {
                    count += 1;
                    // No raw titles, creator names, URLs, cookies, or provider
                    // error strings in CI. Only admission predicates.
                    if count == 1 && let Ok(item) = serde_json::from_slice::<Value>(line) {
                        let duration = item["duration"].as_f64();
                        println!("Live import predicates: exact_id={} youtube_extractor={} title_valid={} creator_valid={} duration_seconds={:?} duration_valid={} restricted_availability={} live_or_upcoming={}",
                            item["id"].as_str() == Some(expected),
                            item["extractor_key"].as_str() == Some("Youtube"),
                            label(&item["title"],300).is_some(),
                            label(&item["channel"],200).or_else(||label(&item["uploader"],200)).is_some(),
                            duration,
                            duration.is_some_and(|d|d.is_finite()&&(3600.0..=36000.0).contains(&d)),
                            matches!(item["availability"].as_str(),Some("private"|"needs_auth"|"premium_only"|"subscriber_only")),
                            item["is_live"] == true || matches!(item["live_status"].as_str(),Some("is_live"|"is_upcoming"|"post_live")));
                    }
                }
                println!("Live import metadata record count: {count}");
            }
            parse_rows(&bytes, intent)
        }

        // The original first maintainer reference remains in the probe,
        // even if it is now unavailable. Two additional original references
        // distinguish one stale/out-of-window video from general failure.
        let mut admitted = None;
        for (index,id) in REFERENCE_VIDEO_IDS.lines().take(3).enumerate() {
            println!("Checking original reference {}",index+1);
            match request(&format!("import:{id}")) {
                Ok(rows) => {
                    let rows = rows.as_array().expect("Imported catalogue is not an array");
                    if rows.len()==1 && rows[0]["id"].as_str()==Some(id) {
                        println!("PASS exact original reference {} metadata",index+1);
                        if admitted.is_none(){admitted=Some(rows[0].clone());}
                    }else{
                        println!("Original reference {} not admitted",index+1);
                    }
                }
                Err(error)=>println!("Original reference {} resolver refused: {error}",index+1),
            }
        }

        // Exercise explicit search even when all three original references
        // fail admission. Use actual provider output, never a fixture.
        let query = if let Some(row)=admitted.as_ref() {
            let title=row["title"].as_str().expect("Imported title missing");
            if title.encode_utf16().count()<=240{title.to_owned()}else{title.chars().take(120).collect()}
        }else{
            "kingdom building manhwa recap full story".to_owned()
        };
        let found=request(&format!("search:{query}"))
            .expect("Live explicit title search resolver failed");
        let results=found.as_array().expect("Search catalogue is not an array");
        println!("Live explicit search admitted {} long-form results",results.len());
        assert!(!results.is_empty(),"YouTube returned no admissible long-form search results");
        assert!(results.iter().all(|row|row["duration"].as_u64().is_some_and(|d|(3600..=36000).contains(&d))));
        if let Some(row)=admitted {
            let id=row["id"].as_str().expect("Imported identity missing");
            assert!(results.iter().any(|candidate|candidate["id"].as_str()==Some(id)),
                "Literal title query did not return the admitted original reference");
            println!("PASS live explicit YouTube title search found the exact imported original reference");
        }else{
            // Distinguish functional live search/import from acceptance of
            // the maintainer's original reference set. Do not hide the latter.
            let id=results[0]["id"].as_str().expect("Search result identity missing");
            let imported=request(&format!("import:{id}"))
                .expect("Live search-result import resolver failed");
            assert!(imported.as_array().is_some_and(|rows|rows.len()==1&&rows[0]["id"].as_str()==Some(id)),
                "Live search result could not be imported by exact identity");
            println!("PASS live explicit search and exact import of a current provider result");
            panic!("Original-reference acceptance remains open: none of the first three original examples were admitted");
        }
    }

}
