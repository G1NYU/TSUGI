//! Native, review-only Nuvio repository/source acquisition.
//! Never executes code, persists an activation, or accepts renderer-supplied
//! code. The future profile actor owns these non-cloneable, transient stages
//! and must establish actual user consent before calling approval methods.
//! No background refresh, redirect, account credentials or media grants.
use super::{
    nuvio_broker::{self, Broker},
    nuvio_repository::{self, Scraper},
    nuvio_review::{fingerprint, Invocation, Permit, Review, Revocation, Target},
    Result,
};
use serde::Serialize;
use std::{num::NonZeroU32, sync::atomic::{AtomicBool, Ordering}, time::{Duration, Instant}};
use url::Url;

const STAGE_TTL: Duration = Duration::from_secs(300);

fn live(cancelled: &AtomicBool) -> Result<()> {
    if cancelled.load(Ordering::Acquire) { Err("nuvio-install-cancelled") } else { Ok(()) }
}
fn canonical(raw: &str) -> Result<Url> {
    let url = nuvio_broker::https_url(raw).ok_or("nuvio-install-url")?;
    if url.as_str() != raw || url.query().is_some() { return Err("nuvio-install-url"); }
    Ok(url)
}
fn manifest_url(raw: &str) -> Result<Url> {
    let url = canonical(raw)?;
    if !url.path().ends_with("/manifest.json") { return Err("nuvio-install-url"); }
    Ok(url)
}
fn fetch_exact(url: &Url, cancelled: &AtomicBool) -> Result<Vec<u8>> {
    live(cancelled)?;
    let origin = url.origin().ascii_serialization();
    Broker::from_reviewed_origins(&[origin.as_str()])?.get(url.as_str(), cancelled)
}
fn current(expected: NonZeroU32, active: u32, created: Instant, cancelled: &AtomicBool) -> Result<()> {
    live(cancelled)?;
    if expected.get() != active { return Err("nuvio-install-profile"); }
    if created.elapsed() >= STAGE_TTL { return Err("nuvio-install-expired"); }
    Ok(())
}
fn platform_matches(tags: &Option<Vec<String>>) -> bool {
    tags.as_ref().is_some_and(|rows| rows.iter().any(|tag|
        ["desktop", "jvm", "windows"].iter().any(|platform| tag.eq_ignore_ascii_case(platform))))
}
fn supported_types(row: &Scraper) -> Vec<&'static str> {
    let Some(types) = &row.supported_types else { return vec!["movie", "tv"]; };
    ["movie", "tv"].into_iter().filter(|kind| types.iter().any(|tag| {
        tag.eq_ignore_ascii_case(kind) || (*kind == "tv" && ["series","show","other"].iter().any(|alias| tag.eq_ignore_ascii_case(alias)))
    })).collect()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScraperSummary {
    id: String,
    name: String,
    version: String,
    source_origin: Option<String>,
    supported_types: Vec<&'static str>,
    eligible: bool,
    has_settings: bool,
}

struct Candidate {
    summary: ScraperSummary,
    url: Option<Url>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepositorySummary<'a> {
    name: &'a str,
    version: &'a str,
    scrapers: Vec<&'a ScraperSummary>,
}

pub struct RepositoryReview {
    profile: NonZeroU32,
    manifest: Url,
    name: String,
    version: String,
    candidates: Vec<Candidate>,
    created: Instant,
}

impl RepositoryReview {
    /// An explicit native manifest request. No script requests occur here.
    pub fn fetch(profile: u32, raw: &str, cancelled: &AtomicBool) -> Result<Self> {
        Self::fetch_with(profile, raw, cancelled, fetch_exact)
    }
    fn fetch_with(profile: u32, raw: &str, cancelled: &AtomicBool,
        fetcher: impl FnOnce(&Url, &AtomicBool) -> Result<Vec<u8>>) -> Result<Self> {
        let profile = NonZeroU32::new(profile).ok_or("nuvio-install-profile")?;
        let manifest = manifest_url(raw)?;
        let created = Instant::now();
        live(cancelled)?;
        let bytes = fetcher(&manifest, cancelled)?;
        current(profile, profile.get(), created, cancelled)?;
        let repo = nuvio_repository::parse_validated(&bytes, Some(&manifest)).ok_or("nuvio-install-manifest")?;
        let candidates = repo.scrapers.into_iter().map(|row| {
            // Mirror NuvioDesktop desktop/jvm/windows platform matching,
            // but never honor the remote default-enabled value as consent.
            let supported = row.supported_platforms.as_ref().is_none_or(|rows| rows.is_empty())
                || platform_matches(&row.supported_platforms);
            let types = supported_types(&row);
            let url = row.source_url(&manifest).and_then(|url| canonical(url.as_str()).ok());
            let version_valid = row.version.trim() == row.version;
            let eligible = supported && !platform_matches(&row.disabled_platforms)
                && row.enabled != Some(false) && !types.is_empty() && version_valid && url.is_some();
            let summary = ScraperSummary {
                id: row.id, name: row.name, version: row.version,
                source_origin: url.as_ref().map(|url| url.origin().ascii_serialization()),
                supported_types: types, eligible, has_settings: row.has_settings.unwrap_or(false),
            };
            Candidate { summary, url }
        }).collect();
        Ok(Self { profile, manifest, name: repo.name, version: repo.version, candidates, created })
    }
    pub fn summary(&self) -> RepositorySummary<'_> {
        RepositorySummary { name: &self.name, version: &self.version,
            scrapers: self.candidates.iter().map(|row| &row.summary).collect() }
    }
    /// Called only following an explicit native selection and exact origin
    /// confirmation. Consumes the reviewed manifest; never follows a URL
    /// supplied by a scraper, auto-downloads its siblings or starts a worker.
    pub fn stage(self, active: u32, scraper_id: &str, confirmed_origin: &str,
        cancelled: &AtomicBool) -> Result<PreparedRevision> {
        self.stage_with(active, scraper_id, confirmed_origin, cancelled, fetch_exact)
    }
    fn stage_with(self, active: u32, scraper_id: &str, confirmed_origin: &str,
        cancelled: &AtomicBool, fetcher: impl FnOnce(&Url, &AtomicBool) -> Result<Vec<u8>>) -> Result<PreparedRevision> {
        current(self.profile, active, self.created, cancelled)?;
        let row = self.candidates.into_iter().find(|row| row.summary.id == scraper_id)
            .ok_or("nuvio-install-selection")?;
        if !row.summary.eligible { return Err("nuvio-install-unsupported"); }
        let url = row.url.ok_or("nuvio-install-url")?;
        if row.summary.source_origin.as_deref() != Some(confirmed_origin) { return Err("nuvio-install-origin"); }
        let bytes = fetcher(&url, cancelled)?;
        current(self.profile, active, self.created, cancelled)?;
        let source = String::from_utf8(bytes).map_err(|_| "nuvio-install-source")?;
        let digest = fingerprint(&source)?;
        if source.trim().is_empty() || source.contains('\0') { return Err("nuvio-install-source"); }
        Ok(PreparedRevision { profile: self.profile, manifest: self.manifest, repository_version: self.version,
            summary: row.summary, source, digest, created: Instant::now() })
    }
}

pub struct PreparedRevision {
    profile: NonZeroU32,
    manifest: Url,
    repository_version: String,
    summary: ScraperSummary,
    source: String,
    digest: [u8; 32],
    created: Instant,
}
fn hex(digest: &[u8; 32]) -> String {
    digest.iter().map(|b| format!("{b:02x}")).collect()
}
impl PreparedRevision {
    /// No raw JS, private endpoint path, headers or secrets cross this view.
    pub fn summary(&self) -> serde_json::Value {
        serde_json::json!({"repositoryVersion":self.repository_version,
            "scraper":self.summary,"sha256":hex(&self.digest),"sourceBytes":self.source.len(),
            "activationAvailable":false})
    }
    /// Stage is consumed exactly once. This method is not UI consent by
    /// itself; a native actor must bind it to a real confirmation and current
    /// profile, and keep execution unavailable until production gates pass.
    pub fn approve(self, active: u32, confirmed_sha256: &str, origins: &[&str],
        cancelled: &AtomicBool) -> Result<ApprovedRevision> {
        current(self.profile, active, self.created, cancelled)?;
        if hex(&self.digest) != confirmed_sha256 { return Err("nuvio-install-revision"); }
        if !origins.is_empty() { Broker::from_reviewed_origins(origins)?; }
        Ok(ApprovedRevision { staged: self, origins: origins.iter().map(|origin| (*origin).to_owned()).collect() })
    }
}

/// Volatile reviewed bytes, not an enabled installed plugin. This remains
/// native-only until actor-owned lifecycle, protected persistence, consent
/// and live sandbox/broker integration are independently accepted.
pub struct ApprovedRevision {
    staged: PreparedRevision,
    origins: Vec<String>,
}
impl ApprovedRevision {
    /// Construct the existing one-use invocation permit for the exact title
    /// and revision. No worker or network request is started by this method.
    pub fn invocation(&self, active: u32, target: Target, cancelled: &AtomicBool)
        -> Result<(Invocation, Permit, Revocation)> {
        current(self.staged.profile, active, self.staged.created, cancelled)?;
        if !self.staged.summary.supported_types.contains(&target.media_type()) {
            return Err("nuvio-install-unsupported");
        }
        let scope = Invocation::new(active, self.staged.manifest.as_str(), &self.staged.summary.id,
            &self.staged.summary.version, target)?;
        let origins: Vec<_> = self.origins.iter().map(String::as_str).collect();
        let (review, revoke) = Review::from_native_review(scope.clone(), &self.staged.source, &origins)?;
        let permit = review.start(&scope, self.staged.source.clone())?;
        Ok((scope, permit, revoke))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const MANIFEST: &str = "https://example.org/repository/manifest.json";
    const CODE: &str = "module.exports.getStreams = () => [];";
    fn manifest() -> Vec<u8> {
        br#"{"name":"Fixture","version":"1","scrapers":[
        {"id":"one","name":"Movie fixture","version":"1","filename":"plugins/one.js","supportedTypes":["movie"],"supportedPlatforms":["DESKTOP"],"enabled":true},
        {"id":"two","name":"TV fixture","version":"2","filename":"https://cdn.example.org/two.js","supportedTypes":["series"],"supportedPlatforms":["jvm"]},
        {"id":"three","name":"Disabled","version":"1","filename":"three.js","disabledPlatforms":["WINDOWS"]},
        {"id":"four","name":"Remote disabled","version":"1","filename":"four.js","enabled":false},
        {"id":"five","name":"Private","version":"1","filename":"https://cdn.example.org/five.js?key=fixture-private"},
        {"id":"six","name":"Defaults","version":"1","filename":"/six.js"},
        {"id":"seven","name":"Other platform","version":"1","filename":"seven.js","supportedPlatforms":["android"]}]}"#.to_vec()
    }
    fn repository(cancel: &AtomicBool) -> RepositoryReview {
        RepositoryReview::fetch_with(1, MANIFEST, cancel, |url, _| {
            assert_eq!(url.as_str(), MANIFEST);
            Ok(manifest())
        }).unwrap()
    }
    fn stage(cancel: &AtomicBool) -> PreparedRevision {
        repository(cancel).stage_with(1, "two", "https://cdn.example.org", cancel, |url, _| {
            assert_eq!(url.as_str(), "https://cdn.example.org/two.js");
            Ok(CODE.as_bytes().to_vec())
        }).unwrap()
    }
    #[test]
    fn preflight_uses_manifest_only_and_reports_platform_type_and_remote_disable() {
        let cancel = AtomicBool::new(false);
        let review = repository(&cancel);
        let summary = serde_json::to_value(review.summary()).unwrap();
        assert_eq!(summary["scrapers"][0]["eligible"], true);
        assert_eq!(summary["scrapers"][1]["supportedTypes"], serde_json::json!(["tv"]));
        for index in [2,3,4,6] { assert_eq!(summary["scrapers"][index]["eligible"], false); }
        assert_eq!(summary["scrapers"][5]["supportedTypes"], serde_json::json!(["movie","tv"]));
        assert!(!summary.to_string().contains("fixture-private"));
        assert!(!summary.to_string().contains("plugins/one.js"));
        assert_eq!(summary["scrapers"][1]["sourceOrigin"], "https://cdn.example.org");
        for invalid in ["http://example.org/manifest.json", "https://127.0.0.1/manifest.json",
            "https://example.org/manifest.json?key=fixture", "https://example.org/repository",
            "https://EXAMPLE.org/manifest.json"] {
            assert!(RepositoryReview::fetch_with(1, invalid, &cancel, |_,_| panic!("invalid fetch")).is_err());
        }
    }
    #[test]
    fn selection_checks_profile_origin_and_platform_before_any_source_fetch() {
        let cancel = AtomicBool::new(false);
        for (profile, id, origin) in [(2,"two","https://cdn.example.org"),
            (1,"two","https://example.org"),(1,"missing","https://example.org"),
            (1,"three","https://example.org"),(1,"five","https://cdn.example.org")] {
            assert!(repository(&cancel).stage_with(profile,id,origin,&cancel,|_,_| panic!("unapproved fetch")).is_err());
        }
        let mut review = repository(&cancel);
        review.created = Instant::now() - STAGE_TTL;
        assert!(review.stage_with(1,"two","https://cdn.example.org",&cancel,|_,_| panic!("expired fetch")).is_err());
        let review = repository(&cancel);
        cancel.store(true, Ordering::Release);
        assert!(review.stage_with(1,"two","https://cdn.example.org",&cancel,|_,_| panic!("cancelled fetch")).is_err());
    }
    #[test]
    fn rejects_invalid_oversized_and_cancelled_source_without_stage() {
        let cancel = AtomicBool::new(false);
        for bytes in [vec![], vec![0xff], vec![0;2], vec![b'x';32769], b" ".to_vec()] {
            assert!(repository(&cancel).stage_with(1,"two","https://cdn.example.org",&cancel,|_,_| Ok(bytes)).is_err());
        }
        let repo = repository(&cancel);
        assert!(repo.stage_with(1,"two","https://cdn.example.org",&cancel,|_,flag| {
            flag.store(true, Ordering::Release);
            Ok(CODE.as_bytes().to_vec())
        }).is_err());
    }
    #[test]
    fn exact_revision_and_reviewed_origins_required_and_source_not_serialized() {
        let cancel = AtomicBool::new(false);
        let prepared = stage(&cancel);
        let summary = prepared.summary();
        let digest = summary["sha256"].as_str().unwrap().to_owned();
        assert_eq!(digest.len(),64);
        assert!(!summary.to_string().contains(CODE));
        assert_eq!(summary["activationAvailable"],false);
        assert!(stage(&cancel).approve(2,&digest,&[],&cancel).is_err());
        assert!(stage(&cancel).approve(1,"wrong",&[],&cancel).is_err());
        assert!(stage(&cancel).approve(1,&digest,&["https://*.example.org"],&cancel).is_err());
        let revision = prepared.approve(1,&digest,&[],&cancel).unwrap();
        assert!(revision.invocation(2,Target::new("42","tv",Some(1),Some(2)).unwrap(),&cancel).is_err());
        assert!(revision.invocation(1,Target::new("42","movie",None,None).unwrap(),&cancel).is_err());
        let (scope, mut permit, revocation) = revision.invocation(1,Target::new("42","tv",Some(0),Some(2)).unwrap(),&cancel).unwrap();
        assert_eq!(permit.source(&scope).unwrap(),CODE);
        assert_eq!(permit.target(&scope).unwrap().season(),Some(0));
        assert_eq!(permit.get(&scope,"https://cdn.example.org/data").err(),Some("review-offline"));
        revocation.revoke();
        assert!(permit.admit(&scope,br#"{"version":1,"streams":[]}"#).is_err());
    }
}
