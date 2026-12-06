//! Native transport for explicit public catalogue lookups.
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{BTreeSet, VecDeque};
use std::io::Read;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use url::Url;

const CATALOGUE: &str = "https://musicbrainz.org/ws/2/";
const LIMIT: usize = 12;
const MAX_BODY: u64 = 256 * 1024;
const CACHE_ROWS: usize = 48;
const TTL: Duration = Duration::from_secs(30 * 60);
const INTERVAL: Duration = Duration::from_millis(1100);

#[derive(Debug, PartialEq, Eq)]
pub enum LookupError {
    Invalid,
    Busy,
    Cancelled,
    Unavailable,
}

/// A single request for the main webview. Dropping the owner cancels outstanding
/// work; a late cancellation can only affect the exact originating request.
#[derive(Default)]
pub struct ViewRequest(Option<(String, Arc<AtomicBool>)>);

impl ViewRequest {
    pub fn replace(&mut self, request: String) -> Arc<AtomicBool> {
        self.cancel();
        let cancelled = Arc::new(AtomicBool::new(false));
        self.0 = Some((request, cancelled.clone()));
        cancelled
    }

    pub fn cancel_exact(&mut self, request: &str) {
        if self.0.as_ref().is_some_and(|(active, _)| active == request) {
            self.cancel();
        }
    }

    fn cancel(&mut self) {
        if let Some((_, flag)) = self.0.take() {
            flag.store(true, Ordering::Release);
        }
    }
}

impl Drop for ViewRequest {
    fn drop(&mut self) {
        self.cancel();
    }
}

pub fn valid_request(request: &str) -> bool {
    request
        .strip_prefix("musicbrainz-")
        .is_some_and(|id| id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit()))
}

fn clean(s: &str) -> Option<&str> {
    let v = s.trim();
    let lower = v.to_ascii_lowercase();
    let local_prefix = v.as_bytes().get(0..3).is_some_and(|p| {
        p[0].is_ascii_alphabetic() && p[1] == b':' && matches!(p[2], b'/' | b'\\')
    });
    (!v.is_empty()
        && v.chars().count() <= 200
        && !s.chars().any(char::is_control)
        && !v.contains("://")
        && !v.starts_with(['/', '\\'])
        && !local_prefix
        && !["file:", "data:", "blob:"]
            .iter()
            .any(|prefix| lower.starts_with(prefix)))
    .then_some(v)
}

fn phrase(s: &str) -> String {
    format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\""))
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case", deny_unknown_fields)]
pub enum Lookup {
    ReleaseGroup {
        title: String,
        artist: String,
    },
    Artist {
        name: String,
    },
    Recording {
        title: String,
        artist: String,
        isrc: Option<String>,
    },
    RecordingCredits {
        id: String,
    },
}

#[derive(Clone, Copy)]
enum Entity {
    ReleaseGroup,
    Artist,
    Recording,
    RecordingCredits,
}

impl Entity {
    fn path(self) -> &'static str {
        match self {
            Self::ReleaseGroup => "release-group",
            Self::Artist => "artist",
            Self::Recording | Self::RecordingCredits => "recording",
        }
    }
    fn results(self) -> &'static str {
        match self {
            Self::ReleaseGroup => "release-groups",
            Self::Artist => "artists",
            Self::Recording => "recordings",
            Self::RecordingCredits => "credits",
        }
    }
}

fn lookup_isrc(input: &str) -> Option<String> {
    if input.len() > 20 || !input.is_ascii() {
        return None;
    }
    let code = input.replace('-', "").to_ascii_uppercase();
    (code.len() == 12
        && code.bytes().enumerate().all(|(i, b)| match i {
            0..=1 => b.is_ascii_uppercase(),
            2..=4 => b.is_ascii_alphanumeric(),
            _ => b.is_ascii_digit(),
        }))
    .then_some(code)
}

fn catalogue_endpoint(lookup: &Lookup) -> Option<(Url, Entity)> {
    let (query, entity) = match lookup {
        Lookup::ReleaseGroup { title, artist } => (
            format!(
                "releasegroup:{} AND artistname:{}",
                phrase(clean(title)?),
                phrase(clean(artist)?)
            ),
            Entity::ReleaseGroup,
        ),
        Lookup::Artist { name } => (format!("artist:{}", phrase(clean(name)?)), Entity::Artist),
        Lookup::Recording {
            title,
            artist,
            isrc,
        } => {
            let (title, artist) = (clean(title)?, clean(artist)?);
            let query = match isrc {
                Some(code) => format!("isrc:{}", lookup_isrc(code)?),
                None => format!(
                    "recording:{} AND artistname:{}",
                    phrase(title),
                    phrase(artist)
                ),
            };
            (query, Entity::Recording)
        }
        Lookup::RecordingCredits { id } => {
            if !valid_mbid(id) {
                return None;
            }
            let mut url = Url::parse(CATALOGUE)
                .ok()?
                .join(&format!("recording/{}", id.to_ascii_lowercase()))
                .ok()?;
            url.query_pairs_mut()
                .append_pair("fmt", "json")
                .append_pair("inc", "artist-rels+work-rels+work-level-rels");
            return Some((url, Entity::RecordingCredits));
        }
    };
    let mut url = Url::parse(CATALOGUE).ok()?.join(entity.path()).ok()?;
    url.query_pairs_mut()
        .append_pair("query", &query)
        .append_pair("fmt", "json")
        .append_pair("limit", "12");
    Some((url, entity))
}

#[cfg(test)]
fn endpoint(title: &str, artist: &str) -> Option<Url> {
    catalogue_endpoint(&Lookup::ReleaseGroup {
        title: title.into(),
        artist: artist.into(),
    })
    .map(|(url, _)| url)
}

fn valid_mbid(v: &str) -> bool {
    v.len() == 36
        && v.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
}

fn mbid(value: &Value) -> Option<&str> {
    value.as_str().filter(|v| valid_mbid(v))
}

fn project_credits(result: &Value, requested_id: &str) -> Option<Value> {
    // Core relationship UUIDs are documented by MusicBrainz. Only production
    // on this recording and writing on its explicitly linked work can appear.
    const PRODUCTION: &str = "5c0ceac3-feb4-41f0-868d-dc06f6e27fc0";
    const PERFORMANCE: &str = "a3005666-a872-32c3-ad06-98af558e99b0";
    const COMPOSER: &str = "d59d99ea-23d4-4a80-b066-edca32ee158f";
    const LYRICIST: &str = "3e48faba-ec01-47fd-8e89-30e81161661c";
    const WRITER: &str = "a255bca1-b157-4518-9108-7b147dc3fc68";
    const MAX_CREDITS: usize = 32;
    let id = mbid(&result["id"])?;
    if !id.eq_ignore_ascii_case(requested_id) {
        return None;
    }
    let edges = result["relations"]
        .as_array()
        .filter(|edges| edges.len() <= 256)?;
    let mut seen = BTreeSet::new();
    let mut credits = Vec::new();
    let mut add = |edge: &Value, role: &str, work: Option<(&str, &str)>| {
        if credits.len() >= MAX_CREDITS || edge["target-type"].as_str() != Some("artist") {
            return;
        }
        let Some(artist) = mbid(&edge["artist"]["id"]) else {
            return;
        };
        let Some(name) = edge["target-credit"]
            .as_str()
            .and_then(clean)
            .or_else(|| edge["artist"]["name"].as_str().and_then(clean))
        else {
            return;
        };
        if !seen.insert((
            role.to_owned(),
            artist.to_ascii_lowercase(),
            work.map(|(id, _)| id.to_ascii_lowercase()),
        )) {
            return;
        }
        let mut row = json!({"artistId":artist,"name":name,"role":role});
        if let Some((id, title)) = work {
            row["work"] = json!({"id":id,"title":title});
        }
        credits.push(row);
    };
    for edge in edges {
        if edge["type-id"].as_str() == Some(PRODUCTION) {
            add(edge, "production", None);
        }
    }
    for edge in edges {
        if edge["type-id"].as_str() != Some(PERFORMANCE)
            || edge["target-type"].as_str() != Some("work")
        {
            continue;
        }
        let work = &edge["work"];
        let (Some(work_id), Some(title), Some(links)) = (
            mbid(&work["id"]),
            work["title"].as_str().and_then(clean),
            work["relations"]
                .as_array()
                .filter(|rows| rows.len() <= 256),
        ) else {
            continue;
        };
        for link in links {
            let role = match link["type-id"].as_str() {
                Some(COMPOSER) => "composer",
                Some(LYRICIST) => "lyricist",
                Some(WRITER) => "writer",
                _ => continue,
            };
            add(link, role, Some((work_id, title)));
        }
    }
    Some(json!({"id":id,"credits":credits}))
}

fn projection(result: &Value, entity: Entity) -> Option<Value> {
    let rows = result[entity.results()].as_array()?;
    let count = result["count"].as_u64()?;
    if result["offset"].as_u64()? != 0 || rows.len() > LIMIT || count < rows.len() as u64 {
        return None;
    }
    let rows = rows
        .iter()
        .map(|row| {
            let id = mbid(&row["id"])?;
            if matches!(entity, Entity::Artist) {
                let name = row["name"].as_str().and_then(clean)?;
                return Some(json!({"id":id,"name":name}));
            }
            let title = row["title"].as_str().and_then(clean)?;
            let credits = row["artist-credit"]
                .as_array()
                .filter(|rows| !rows.is_empty() && rows.len() <= 16)?;
            let credits = credits
                .iter()
                .map(|credit| {
                    let artist = &credit["artist"];
                    Some(json!({
                        "name":credit["name"].as_str().and_then(clean),
                        "artist":{"id":mbid(&artist["id"])?,
                                  "name":artist["name"].as_str().and_then(clean)?}
                    }))
                })
                .collect::<Option<Vec<_>>>()?;
            let mut projected = json!({"id":id,"title":title,"artist-credit":credits});
            if matches!(entity, Entity::Recording) {
                if let Some(isrcs) = row["isrcs"].as_array().filter(|rows| rows.len() <= 32) {
                    projected["isrcs"] = json!(
                        isrcs
                            .iter()
                            .filter_map(|value| value.as_str().and_then(lookup_isrc))
                            .collect::<Vec<_>>()
                    );
                }
            }
            Some(projected)
        })
        .collect::<Vec<_>>();
    let mut result = json!({"count":count,"offset":0});
    result[entity.results()] = json!(rows);
    Some(result)
}

#[cfg(test)]
fn projected(result: &Value) -> Option<Value> {
    projection(result, Entity::ReleaseGroup)
}

#[derive(Default)]
struct State {
    last: Option<Instant>,
    active: bool,
    cache: VecDeque<(Url, Instant, Value)>,
}
static STATE: OnceLock<Mutex<State>> = OnceLock::new();

pub struct Request {
    url: Url,
    entity: Entity,
    state: &'static Mutex<State>,
}

impl Drop for Request {
    fn drop(&mut self) {
        if let Ok(mut state) = self.state.lock() {
            state.active = false;
        }
    }
}

pub enum Admission {
    Cached(Value),
    Start(Request),
}

/// Reserve the sole live request before a native worker is spawned.
#[cfg(test)]
fn admit(title: &str, artist: &str) -> Result<Admission, LookupError> {
    admit_catalogue(&Lookup::ReleaseGroup {
        title: title.into(),
        artist: artist.into(),
    })
}

pub fn admit_catalogue(lookup: &Lookup) -> Result<Admission, LookupError> {
    let (url, entity) = catalogue_endpoint(lookup).ok_or(LookupError::Invalid)?;
    let global = STATE.get_or_init(|| Mutex::new(State::default()));
    let mut state = global.lock().map_err(|_| LookupError::Unavailable)?;
    let now = Instant::now();
    state
        .cache
        .retain(|(_, at, _)| now.saturating_duration_since(*at) < TTL);
    if let Some((_, _, value)) = state.cache.iter().find(|(key, _, _)| key == &url) {
        return Ok(Admission::Cached(value.clone()));
    }
    if state.active
        || state
            .last
            .is_some_and(|last| now.saturating_duration_since(last) < INTERVAL)
    {
        return Err(LookupError::Busy);
    }
    state.active = true;
    state.last = Some(now);
    Ok(Admission::Start(Request {
        url,
        entity,
        state: global,
    }))
}

impl Request {
    pub fn run(self, cancelled: impl Fn() -> bool) -> Result<Value, LookupError> {
        if cancelled() {
            return Err(LookupError::Cancelled);
        }
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(7)))
            .max_redirects(0)
            .build()
            .into();
        // Use the actual HTTP start time, not just worker reservation time.
        self.state
            .lock()
            .map_err(|_| LookupError::Unavailable)?
            .last = Some(Instant::now());
        let reply = agent
            .get(self.url.as_str())
            .header("User-Agent", "TSUGI/0.1 (+https://github.com/G1NYU/TSUGI)")
            .header("Accept", "application/json")
            .call()
            .map_err(|_| LookupError::Unavailable)?;
        if reply.status() != 200 {
            return Err(LookupError::Unavailable);
        }
        let mut bytes = Vec::new();
        reply
            .into_body()
            .into_reader()
            .take(MAX_BODY + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| LookupError::Unavailable)?;
        if cancelled() {
            return Err(LookupError::Cancelled);
        }
        if bytes.len() as u64 > MAX_BODY {
            return Err(LookupError::Unavailable);
        }
        let raw: Value = serde_json::from_slice(&bytes).map_err(|_| LookupError::Unavailable)?;
        let data = match self.entity {
            Entity::RecordingCredits => {
                project_credits(&raw, self.url.path().rsplit('/').next().unwrap_or_default())
            }
            _ => projection(&raw, self.entity),
        }
        .ok_or(LookupError::Unavailable)?;
        if let Ok(mut state) = self.state.lock() {
            if cancelled() {
                return Err(LookupError::Cancelled);
            }
            if state.cache.len() >= CACHE_ROWS {
                state.cache.pop_front();
            }
            state
                .cache
                .push_back((self.url.clone(), Instant::now(), data.clone()));
        }
        Ok(data)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn credits_are_bounded_to_the_exact_recording_and_public_relationship_ids() {
        let rec = "056e4f3e-d505-4dad-8ec1-d04f521cbb56";
        let artist = "aa997ea0-2936-40bd-884d-3af8a0e064dc";
        let work = "26f43f59-e34c-457a-b309-657613aa4c7e";
        let (url, kind) = catalogue_endpoint(&Lookup::RecordingCredits { id: rec.into() }).unwrap();
        assert!(matches!(kind, Entity::RecordingCredits));
        assert_eq!(url.host_str(), Some("musicbrainz.org"));
        assert_eq!(url.path(), format!("/ws/2/recording/{rec}"));
        assert_eq!(
            url.query_pairs().find(|(k, _)| k == "inc").unwrap().1,
            "artist-rels+work-rels+work-level-rels"
        );
        assert!(
            catalogue_endpoint(&Lookup::RecordingCredits {
                id: "../artist".into()
            })
            .is_none()
        );
        let producer = json!({"target-type":"artist","type-id":"5c0ceac3-feb4-41f0-868d-dc06f6e27fc0", "target-credit":"Producer alias",
            "artist":{"id":artist,"name":"Canonical","annotation":"private fixture"}});
        let data = json!({"id":rec,"relations":[producer,producer,
            {"target-type":"artist","type":"producer","artist":{"id":artist,"name":"Unverified label"}},
            {"target-type":"work","type-id":"a3005666-a872-32c3-ad06-98af558e99b0","work":{"id":work,"title":"Exact work",
             "relations":[{"target-type":"artist","type-id":"d59d99ea-23d4-4a80-b066-edca32ee158f","artist":{"id":artist,"name":"Composer name"}},
             {"target-type":"url","type-id":"a255bca1-b157-4518-9108-7b147dc3fc68","url":{"resource":"https://ignored.example"}}]}}
        ]});
        assert!(project_credits(&data, work).is_none());
        assert_eq!(
            project_credits(&data, rec).unwrap(),
            json!({"id":rec,"credits":[
                {"artistId":artist,"name":"Producer alias","role":"production"},
                {"artistId":artist,"name":"Composer name","role":"composer","work":{"id":work,"title":"Exact work"}}
            ]})
        );
        assert_eq!(
            project_credits(&json!({"id":rec,"relations":[]}), rec).unwrap(),
            json!({"id":rec,"credits":[]})
        );
    }

    #[test]
    fn catalogue_queries_are_bounded_by_entity_and_retain_only_public_fields() {
        let artist = Lookup::Artist {
            name: "Artist name".into(),
        };
        let (url, kind) = catalogue_endpoint(&artist).unwrap();
        assert_eq!(url.path(), "/ws/2/artist");
        assert_eq!(
            url.query_pairs().next().unwrap().1,
            "artist:\"Artist name\""
        );
        let result = projection(&json!({"count":1,"offset":0,"artists":[
            {"id":"056e4f3e-d505-4dad-8ec1-d04f521cbb56","name":"Artist name","password":"ignored"}
        ]}), kind).unwrap();
        assert!(result["artists"][0].get("password").is_none());
        let track = Lookup::Recording {
            title: "Test song".into(),
            artist: "Artist name".into(),
            isrc: Some("US-ABC-26-12345".into()),
        };
        let (url, _) = catalogue_endpoint(&track).unwrap();
        assert_eq!(url.path(), "/ws/2/recording");
        assert_eq!(url.query_pairs().next().unwrap().1, "isrc:USABC2612345");
        assert!(
            catalogue_endpoint(&Lookup::Recording {
                title: "Test song".into(),
                artist: "Artist name".into(),
                isrc: Some("x?query=forged".into())
            })
            .is_none()
        );
    }

    #[test]
    fn exact_view_cancellation_cannot_cancel_a_new_lookup() {
        let mut view = ViewRequest::default();
        let old = view.replace("old".into());
        let next = view.replace("new".into());
        assert!(old.load(Ordering::Acquire));
        view.cancel_exact("old");
        assert!(!next.load(Ordering::Acquire));
        view.cancel_exact("new");
        assert!(next.load(Ordering::Acquire));
        let active = view.replace("live".into());
        drop(view);
        assert!(active.load(Ordering::Acquire));
        assert!(valid_request(
            "musicbrainz-f0123456789abcdef0123456789abcde"
        ));
        assert!(!valid_request("musicbrainz-../../forged"));
    }

    #[test]
    fn public_inputs_never_change_destination_or_query_shape() {
        let url = endpoint("Back \"in\" Black", "AC/DC").unwrap();
        assert_eq!(
            url.origin().ascii_serialization(),
            "https://musicbrainz.org"
        );
        assert_eq!(
            url.query_pairs().next().unwrap().1,
            "releasegroup:\"Back \\\"in\\\" Black\" AND artistname:\"AC/DC\""
        );
        for bad in [
            "https://example.test/a",
            "C:/Music/file",
            "/home/name/demo.flac",
            "file:private",
            "\\\\share\\library",
            "a\nb",
        ] {
            assert!(endpoint(bad, "artist").is_none());
        }
    }

    #[test]
    fn projection_keeps_counts_for_ambiguous_search_and_discards_other_fields() {
        let input = json!({"count":33,"offset":0,"release-groups":[{"id":"aa997ea0-2936-40bd-884d-3af8a0e064dc",
            "title":"Random Access Memories","url":"not retained",
            "artist-credit":[{"artist":{"id":"056e4f3e-d505-4dad-8ec1-d04f521cbb56","name":"Daft Punk"}}]}]});
        let data = projected(&input).unwrap();
        assert_eq!(data["count"], 33);
        assert!(data["release-groups"][0].get("url").is_none());
        assert_eq!(
            data["release-groups"][0]["artist-credit"][0]["artist"]["name"],
            "Daft Punk"
        );
    }

    #[test]
    fn native_admission_is_bounded_even_before_the_worker_starts() {
        let Admission::Start(request) = admit("Back in Black", "AC/DC").unwrap() else {
            panic!("expected native reservation")
        };
        assert!(matches!(
            admit("Random Access Memories", "Daft Punk"),
            Err(LookupError::Busy)
        ));
        assert_eq!(request.run(|| true), Err(LookupError::Cancelled));
        assert!(matches!(
            admit("Random Access Memories", "Daft Punk"),
            Err(LookupError::Busy)
        ));
    }
}
