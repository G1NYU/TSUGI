//! Website metadata is untrusted. Only explicit HTTPS, same-origin navigation
//! and bounded, reviewable card metadata leave the isolated browser.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use url::{Host, Url};

const MAX_CAPTURE: usize = 512 * 1024;
const MAX_CARDS: usize = 80;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CaptureMode { #[default] Shelf, Chapters }

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case", deny_unknown_fields)]
pub enum Action {
    Open { scope: String, source: String, home: String, url: String, bounds: Bounds },
    Bounds { scope: String, source: String, bounds: Bounds },
    Navigate { scope: String, source: String, expected_page: String, url: String },
    Capture { scope: String, source: String, #[serde(default)] mode: CaptureMode, #[serde(default)] expected_page: Option<String> },
    CapturePages { scope: String, source: String, expected_page: String },
    CancelPageCapture { scope: String, source: String, capture_request: String },
    ReadPage { scope: String, source: String, session: String, index: usize },
    ClosePages { scope: String, source: String, session: String },
    Back { scope: String, source: String },
    Close { scope: String, source: String },
    Forget { scope: String, source: String, home: String },
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Bounds { pub x: f64, pub y: f64, pub width: f64, pub height: f64 }
impl Bounds {
    pub fn valid(self) -> bool {
        [self.x,self.y,self.width,self.height].iter().all(|n| n.is_finite())
            && self.x >= 0.0 && self.y >= 0.01 && self.width >= 0.1 && self.height >= 0.1
            && self.x + self.width <= 1.00001 && self.y + self.height <= 1.00001
    }
}
pub fn valid_request(request: &str) -> bool {
    !request.is_empty() && request.len() <= 100 && request.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}
pub fn valid_scope(scope: &str, source: &str) -> bool {
    let scope_ok = scope == "read" || scope.strip_prefix("anime-").is_some_and(|id| {
        !id.is_empty() && id.len() <= 10 && id.bytes().all(|b| b.is_ascii_digit()) && id.parse::<u32>().is_ok()
    });
    scope_ok && source.len() == 32 && source.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}
pub fn public_url(raw: &str) -> Option<Url> {
    if raw.len() > 2048 || raw.chars().any(|c| c.is_control()) { return None; }
    let url = Url::parse(raw).ok()?;
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() || url.port_or_known_default() != Some(443) { return None; }
    let Host::Domain(host) = url.host()? else { return None; };
    let host = host.trim_end_matches('.');
    if !host.contains('.') || host.ends_with(".localhost") || host.ends_with(".local") || host.ends_with(".internal") || host.ends_with(".lan") || host.ends_with(".invalid") { return None; }
    // Never persist obvious credentials, signed media links, or OAuth callbacks.
    if url.query_pairs().any(|(key, _)| {
        let key = key.to_ascii_lowercase();
        ["token","password","secret","signature","credential","authorization","session","cookie","api_key","apikey","access_key","auth","code"].iter().any(|part| key.contains(part))
    }) { return None; }
    if url.fragment().is_some_and(|fragment| {
        let f = fragment.to_ascii_lowercase();
        ["token=","password=","secret=","authorization=","code="].iter().any(|part| f.contains(part))
    }) { return None; }
    Some(url)
}
pub fn permits_navigation(origin: &Url, raw: &str) -> bool {
    raw.len() <= 8192 && Url::parse(raw).is_ok_and(|url| url.scheme() == "https" && url.username().is_empty() && url.password().is_none() && url.origin() == origin.origin())
}
pub fn same_origin(origin: &Url, raw: &str) -> Option<Url> {
    let url = public_url(raw)?;
    (url.origin() == origin.origin()).then_some(url)
}
/// Explicit navigation never reuses a browser whose current page has changed.
/// No request is made here; the existing isolated child navigates only on demand.
pub fn selected_navigation(home:&Url,current:&str,expected:&str,target:&str)->Result<Url,&'static str>{
    let current=same_origin(home,current).ok_or("The selected page is still opening or the website changed pages. Wait for it or reopen the selected title.")?;
    if current.as_str()!=expected {return Err("The selected page is still opening or the website changed pages. Wait for it or reopen the selected title.");}
    let target=same_origin(home,target).ok_or("The chapter must belong to this website.")?;
    if sign_in_route(&target){return Err("Open this website directly to sign in.");}
    Ok(target)
}
/// Passive cover images may use the selected site's child host or the exact
/// public cover CDN witnessed for Mangago. No other external host is allowed.
fn cover_url(origin: &Url, raw: &str) -> Option<Url> {
    let url = public_url(raw)?;
    let parent = origin.host_str()?;
    let host = url.host_str()?;
    let mangago = parent == "www.mangago.me" && host.strip_suffix(".mangapicgallery.com").is_some_and(|label| {
        let b=label.as_bytes(); label=="pic1" || (b.len()==2 && b[0]==b'i' && b[1].is_ascii_digit())
    });
    (url.origin() == origin.origin() || host.ends_with(&format!(".{parent}")) || mangago).then_some(url)
}
pub fn browser_key(scope: &str, source: &str, home: &str) -> Option<String> {
    if !valid_scope(scope, source) { return None; }
    let home = public_url(home)?;
    Some(format!("{:x}", Sha256::digest(format!("{}:{}:{}", scope, source, home.origin().ascii_serialization()))))
}

#[derive(Debug, Deserialize)]
struct RawCapture { url: String, login: bool, #[serde(default)] blocked: bool, #[serde(default)] loading: bool, truncated: bool, items: Vec<RawItem> }
#[derive(Debug, Deserialize)]
struct RawItem { title: String, url: String, #[serde(default)] cover: String, #[serde(default)] lines: Vec<String> }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Capture { pub url: String, pub truncated: bool, pub items: Vec<Card> }
#[derive(Debug, Serialize)]
pub struct Card { pub title: String, pub url: String, pub cover: Option<String>, pub progress: Option<String> }
fn cleaned(raw: &str, max: usize) -> Option<String> {
    let trimmed = raw.trim();
    (!trimmed.is_empty() && trimmed.len() <= max && !trimmed.chars().any(|c| c.is_control())).then(|| trimmed.to_owned())
}
fn sign_in_route(url: &Url) -> bool {
    url.path_segments().is_some_and(|mut parts| parts.any(|part| matches!(part.to_ascii_lowercase().as_str(), "login"|"signin"|"sign-in"|"register"|"signup"|"sign-up"|"auth")))
}
pub fn parse_capture(expected: &Url, raw: &str) -> Result<Capture, &'static str> {
    parse_content(expected, raw, CaptureMode::Shelf)
}

pub fn parse_content(expected: &Url, raw: &str, mode: CaptureMode) -> Result<Capture, &'static str> {
    if raw.len() > MAX_CAPTURE { return Err("The website returned too much data."); }
    // Wry returns a JSON-serialized value; the script returns an object, never
    // raw executable markup. Reject a result after navigation or a login wall.
    let parsed: RawCapture = serde_json::from_str(raw).map_err(|_| "The website did not return a readable library.")?;
    let page = same_origin(expected, &parsed.url).ok_or("The website changed origin.")?;
    if &page != expected { return Err("The website page changed during capture."); }
    if parsed.blocked { return Err("This website is showing an access check or block. If the site lets you continue, return to its library page and try again."); }
    if parsed.login || sign_in_route(&page) { return Err("Open the signed-in library page and try again."); }
    if parsed.loading { return Err("The website is still loading. Wait for the chapter list and retry."); }
    let limit = if mode == CaptureMode::Shelf { MAX_CARDS } else { 2000 };
    if parsed.items.len() > limit { return Err("The website returned too many cards."); }
    let mut seen = HashSet::new();
    let items = parsed.items.into_iter().filter_map(|row| {
        let title = cleaned(&row.title, 512)?;
        let url = same_origin(expected, &row.url)?;
        if url == page || sign_in_route(&url) || !seen.insert(url.to_string()) { return None; }
        if mode == CaptureMode::Chapters { return Some(Card { title, url: url.to_string(), cover: None, progress: None }); }
        let cover = cover_url(expected, &row.cover).map(|u| u.to_string());
        // The script passes only a visibly labelled chapter/episode count;
        // never infer progress or write it to the originating website.
        let progress = row.lines.first().and_then(|line| cleaned(line, 160)).filter(|line| {
            let lower = line.to_ascii_lowercase();
            ["chapter", "ch.", "ch ", "episode", "ep.", "ep ", "volume", "vol.", "vol "].iter().any(|label| lower.contains(label)) && lower.bytes().any(|byte| byte.is_ascii_digit())
        });
        Some(Card { title, url: url.to_string(), cover, progress })
    }).collect();
    Ok(Capture { url: page.to_string(), truncated: parsed.truncated, items })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn chapter_capture_never_exports_media_or_foreign_chapters() {
        let page = public_url("https://example.org/title/1").unwrap();
        let data = serde_json::json!({"url":page.as_str(),"login":false,"truncated":true,
          "items":[{"title":"Chapter 1","url":"https://example.org/chapter/1","cover":"https://images.example.org/1.jpg","lines":["Chapter 1"]},
                   {"title":"Chapter 2","url":"https://other.example/2"}]});
        let captured = parse_content(&page,&data.to_string(),CaptureMode::Chapters).unwrap();
        assert!(captured.truncated);
        assert_eq!(captured.items.len(),1);
        assert!(captured.items[0].cover.is_none() && captured.items[0].progress.is_none());
        assert_eq!(captured.items[0].url,"https://example.org/chapter/1");
        assert!(serde_json::from_value::<Action>(serde_json::json!({"kind":"capture","scope":"read","source":"a".repeat(32),"mode":"pages"})).is_err());
        assert!(serde_json::from_value::<Action>(serde_json::json!({"kind":"read-page","scope":"read","source":"a".repeat(32),"session":"b".repeat(32),"index":0})).is_ok());
        assert!(serde_json::from_value::<Action>(serde_json::json!({"kind":"read-page","scope":"read","source":"a".repeat(32),"session":"b".repeat(32),"index":0,"url":"https://example.org/a.png"})).is_err());
    }
    #[test]
    fn loading_chapter_capture_is_not_a_valid_empty_list() {
        let page=public_url("https://example.org/title/1").unwrap();
        let raw=serde_json::json!({"url":page.as_str(),"login":false,"loading":true,"truncated":false,"items":[]});
        assert_eq!(parse_content(&page,&raw.to_string(),CaptureMode::Chapters).unwrap_err(),"The website is still loading. Wait for the chapter list and retry.");
    }
    #[test]
    fn selected_navigation_requires_exact_current_page_and_same_origin(){
        let home=public_url("https://example.org/library").unwrap();
        let current="https://example.org/chapter/1";
        let target="https://example.org/chapter/2";
        assert_eq!(selected_navigation(&home,current,current,target).unwrap().as_str(),target);
        assert_eq!(selected_navigation(&home,current,current,current).unwrap().as_str(),current);
        assert!(selected_navigation(&home,current,target,target).is_err());
        for invalid in ["https://other.example.org/chapter/2","https://images.example.org/chapter/2","https://example.org/chapter/2?token=bad","https://example.org/login","http://example.org/chapter/2"]{
            assert!(selected_navigation(&home,current,current,invalid).is_err());
        }
        assert!(serde_json::from_value::<Action>(serde_json::json!({"kind":"navigate","scope":"read","source":"a".repeat(32),"expected_page":current,"url":target,"home":"https://other.example.org"})).is_err());
    }
    #[test]
    fn restricts_native_destinations_and_profile_paths() {
        for raw in ["http://example.org", "https://127.0.0.1", "https://[::1]", "https://local.lan", "https://foo.localhost", "https://user:pass@example.org", "https://example.org:444", "https://example.org/a?access_token=x", "https://example.org/#code=x"] { assert!(public_url(raw).is_none(), "{raw}"); }
        let home = public_url("https://example.org/library").unwrap();
        assert!(same_origin(&home,"https://other.example.org/title").is_none());
        assert!(cover_url(&home,"https://images.example.org/cover.webp").is_some());
        assert!(cover_url(&home,"https://example.org.attacker.test/cover.webp").is_none());
        assert!(cover_url(&home,"https://images.example.org/cover.webp?token=secret").is_none());
        let mangago=public_url("https://www.mangago.me/").unwrap();
        assert!(cover_url(&mangago,"https://i2.mangapicgallery.com/cover.jpg").is_some());
        assert!(cover_url(&mangago,"https://pic1.mangapicgallery.com/cover.jpg").is_some());
        assert!(cover_url(&mangago,"https://i2.mangapicgallery.com.other.test/cover.jpg").is_none());
        assert!(cover_url(&mangago,"https://i2.mangapicgallery.com/cover.jpg?token=x").is_none());
        assert!(cover_url(&home,"https://i2.mangapicgallery.com/cover.jpg").is_none());
        assert!(same_origin(&home,"https://example.org/title/1").is_some());
        assert!(browser_key("../bad","abc","https://example.org").is_none());
        let id = "a".repeat(32);
        assert_ne!(browser_key("read",&id,"https://example.org"),browser_key("anime-0",&id,"https://example.org"));
        assert_ne!(browser_key("read",&id,"https://example.org"),browser_key("read",&id,"https://other.example.org"));
    }
    #[test]
    fn accepts_only_bounded_source_cards_without_credentials() {
        let page = public_url("https://example.org/library").unwrap();
        let data = serde_json::json!({"url":page.as_str(),"login":false,"truncated":false,"items":[
            {"title":"Original title","url":"https://example.org/title/1","cover":"https://example.org/cover.webp","lines":["Chapter 2 / 10"]},
            {"title":"Duplicate","url":"https://example.org/title/1"},
            {"title":"Wrong site","url":"https://other.example.org/title/2"},
            {"title":"Credential","url":"https://example.org/title/3?token=secret"},
            {"title":"Different picture","url":"https://example.org/title/4","cover":"https://other.test/cover.webp"},
            {"title":"CDN cover","url":"https://example.org/title/5","cover":"https://images.example.org/cover.webp"}
        ]});
        let capture = parse_capture(&page,&data.to_string()).unwrap();
        assert_eq!(capture.items.len(),3);
        assert_eq!(capture.items[0].progress.as_deref(),Some("Chapter 2 / 10"));
        assert!(capture.items[1].cover.is_none());
        assert_eq!(capture.items[2].cover.as_deref(),Some("https://images.example.org/cover.webp"));
        let mut blocked = data.clone(); blocked["blocked"] = true.into();
        assert!(matches!(parse_capture(&page,&blocked.to_string()),Err(error) if error.contains("access check")));
        let mut bad = data.clone(); bad["login"] = true.into();
        assert!(parse_capture(&page,&bad.to_string()).is_err());
        bad = data.clone(); bad["url"] = "https://example.org/other".into();
        assert!(parse_capture(&page,&bad.to_string()).is_err());
        assert!(parse_capture(&page,&" ".repeat(MAX_CAPTURE+1)).is_err());
    }
}
