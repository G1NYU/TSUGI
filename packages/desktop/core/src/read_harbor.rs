//! Harbor is a curated catalogue, not a Suwayomi executable store. Only the
//! maintainer's reviewed, fixed-origin metadata is fetched. Never retrieve or
//! execute a Harbor plugin bundle; matches are explicit pinned identities.
use std::{collections::BTreeSet, sync::atomic::{AtomicBool, Ordering}};
use serde::Serialize;
use serde_json::Value;
use crate::stremio::nuvio_broker::{Broker, reader_provider_index};

pub const INDEX_URL: &str = "https://g1nyu.github.io/harbor-plugins/manga/repo.json";
pub const PROVIDER_STORE: &str = "https://github.com/keiyoushi/extensions/raw/repo/index.pb";
const ORIGIN: &str = "https://g1nyu.github.io";
const MAX_MANIFEST: usize = 128 * 1024;
const MAX_PLUGINS: usize = 128;
const INVALID: &str = "The Harbor manga catalogue is invalid or exceeds its limits.";

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Identity {
    pub package: &'static str,
    pub source_id: &'static str,
    pub source_language: &'static str,
    pub domain: &'static str,
    pub source_name: &'static str,
    pub observed_version: &'static str,
    pub content_warning: &'static str,
}
struct Entry { id: &'static str, lang: &'static str, identity: Identity }

// Verified against Keiyoushi index.json at f08ee4344192d76d33d2eeb48da35867db98bb82.
// The exact published Harbor Main catalogue was inspected 2026-12-14.
// Source IDs stay decimal strings. A missing/moved/ambiguous source is not
// inferred from the name, package suffix, or similarly named domain.
const REGISTRY: &[Entry] = &[
    Entry { id: "asura-seanime-v2", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.en.asurascans", source_id: "6247824327199706550", source_language: "en", domain: "asurascans.com", source_name: "Asura Scans", observed_version: "1.6.72", content_warning: "SAFE" } },
    Entry { id: "legion-scans", lang: "es", identity: Identity { package: "eu.kanade.tachiyomi.extension.es.cerberusseries", source_id: "1814471239661920836", source_language: "es", domain: "legionscans.com", source_name: "Cerberus Series", observed_version: "1.6.3", content_warning: "SAFE" } },
    Entry { id: "readcomicsonline-ru", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.en.readcomicsonline", source_id: "7185601298150078890", source_language: "en", domain: "readcomicsonline.ru", source_name: "Read Comics Online", observed_version: "1.6.5", content_warning: "SAFE" } },
    Entry { id: "batcave", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.en.batcave", source_id: "7422099479605463706", source_language: "en", domain: "batcave.biz", source_name: "BatCave", observed_version: "1.6.14", content_warning: "SAFE" } },
    Entry { id: "ocecomic-com", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.en.ocecomic", source_id: "2461381064825938556", source_language: "en", domain: "ocecomic.com", source_name: "OceComic", observed_version: "1.6.1", content_warning: "MIXED" } },
    Entry { id: "weebcentral", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.en.weebcentral", source_id: "2131019126180322627", source_language: "en", domain: "weebcentral.com", source_name: "Weeb Central", observed_version: "1.6.28", content_warning: "MIXED" } },
    Entry { id: "mgeko", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.en.mangarawclub", source_id: "734865402529567092", source_language: "en", domain: "mgeko.cc", source_name: "MangaGeko", observed_version: "1.6.2", content_warning: "MIXED" } },
    Entry { id: "kingofshojo", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.en.kingofshojo", source_id: "9153097368891994905", source_language: "en", domain: "kingofshojo.com", source_name: "King of Shojo", observed_version: "1.6.2", content_warning: "MIXED" } },
    Entry { id: "manhuaplus", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.en.manhuaplus", source_id: "9030178752551947945", source_language: "en", domain: "manhuaplus.com", source_name: "Manhua Plus", observed_version: "1.6.73", content_warning: "SAFE" } },
    Entry { id: "flamecomics", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.en.flamecomics", source_id: "8531542650987673943", source_language: "en", domain: "flamecomics.xyz", source_name: "Flame Comics", observed_version: "1.6.3", content_warning: "SAFE" } },
    Entry { id: "hivetoons", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.en.infernalvoidscans", source_id: "6311653253665366075", source_language: "en", domain: "hivetoons.org", source_name: "Hive Scans", observed_version: "1.6.73", content_warning: "SAFE" } },
    Entry { id: "mangadistrict", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.en.mangadistrict", source_id: "2964723819258267786", source_language: "en", domain: "mangadistrict.com", source_name: "Manga District", observed_version: "1.6.84", content_warning: "MIXED" } },
    Entry { id: "manhwaclub", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.all.manhwaclubnet", source_id: "6720687475375335817", source_language: "en", domain: "manhwaclub.net", source_name: "ManhwaClub.net", observed_version: "1.6.67", content_warning: "NSFW" } },
    Entry { id: "lilymanga", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.en.lilymanga", source_id: "4480996639887718467", source_language: "en", domain: "lilymanga.net", source_name: "Lily Manga", observed_version: "1.6.72", content_warning: "MIXED" } },
    Entry { id: "rawkuma", lang: "jp", identity: Identity { package: "eu.kanade.tachiyomi.extension.ja.rawkuma", source_id: "5746834068092446709", source_language: "ja", domain: "rawkuma.net", source_name: "Rawkuma", observed_version: "1.6.44", content_warning: "MIXED" } },
    Entry { id: "cocomic", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.en.cocomic", source_id: "3544369893051520689", source_language: "en", domain: "cocomic.co", source_name: "Cocomic", observed_version: "1.6.68", content_warning: "MIXED" } },
    Entry { id: "mangacherri", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.en.mangacherri", source_id: "9127501903906189261", source_language: "en", domain: "mangacherri.com", source_name: "MangaCherri", observed_version: "1.6.1", content_warning: "SAFE" } },
    Entry { id: "chikari", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.en.chikari", source_id: "8528134465693373218", source_language: "en", domain: "chikari.moe", source_name: "Chikari", observed_version: "1.6.2", content_warning: "MIXED" } },
    Entry { id: "rinkocomics", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.en.rinkocomics", source_id: "4915548839286527736", source_language: "en", domain: "rinkocomics.com", source_name: "Rinko Comics", observed_version: "1.6.3", content_warning: "SAFE" } },
    Entry { id: "rokaricomics", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.en.rokaricomics", source_id: "830150807344972132", source_language: "en", domain: "rokaricomics.com", source_name: "RokariComics", observed_version: "1.6.7", content_warning: "SAFE" } },
    Entry { id: "thunderscans", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.en.thunderscans", source_id: "2848420679472350044", source_language: "en", domain: "en-thunderscans.com", source_name: "Thunder Scans", observed_version: "1.6.3", content_warning: "SAFE" } },
    Entry { id: "mangakatana", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.en.mangakatana", source_id: "3170561626848540385", source_language: "en", domain: "mangakatana.com", source_name: "MangaKatana", observed_version: "1.6.3", content_warning: "MIXED" } },
    Entry { id: "mangademon", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.en.mangademon", source_id: "2900023289777642714", source_language: "en", domain: "demonicscans.org", source_name: "Manga Demon", observed_version: "1.6.1", content_warning: "SAFE" } },
    Entry { id: "vortexscans", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.en.arvenscans", source_id: "2559570015828016575", source_language: "en", domain: "vortexscans.org", source_name: "Vortex Scans", observed_version: "1.6.91", content_warning: "SAFE" } },
    Entry { id: "hijala", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.en.hijalascans", source_id: "454381816904772144", source_language: "en", domain: "en-hijala.com", source_name: "Hijala Scans", observed_version: "1.6.29", content_warning: "SAFE" } },
    Entry { id: "atsumaru", lang: "en", identity: Identity { package: "eu.kanade.tachiyomi.extension.en.atsumaru", source_id: "2327480808438768017", source_language: "en", domain: "atsu.moe", source_name: "Atsumaru", observed_version: "1.6.30", content_warning: "MIXED" } },
];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Plugin {
    pub id: String,
    pub name: String,
    pub language: String,
    pub nsfw: bool,
    pub matched: Option<Identity>,
    pub status: &'static str,
    pub current_version: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Catalogue {
    pub name: String,
    pub index_url: &'static str,
    pub provider_store_url: &'static str,
    pub provider_store_registered: bool,
    pub provider_catalogue_available: bool,
    pub matched_count: usize,
    pub plugins: Vec<Plugin>,
}

fn text(value: &Value, limit: usize) -> Result<&str, &'static str> {
    let value = value.as_str().ok_or(INVALID)?;
    if value.is_empty() || value.len() > limit || value.trim() != value
        || value.chars().any(char::is_control) { return Err(INVALID); }
    Ok(value)
}
fn valid_id(id: &str) -> bool {
    id.len() <= 80 && !id.is_empty() && id.bytes().next().is_some_and(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}
fn same_host(candidate: &str, expected: &str) -> bool {
    let host = candidate.to_ascii_lowercase();
    host.strip_prefix("www.").unwrap_or(&host) == expected
}
fn domain_matches(plugin: &Value, domain: &str) -> bool {
    // When the manifest declares a website it takes precedence. The legacy
    // descriptions contain exact domain tokens; a suffix or substring cannot
    // match (e.g. original.example.evil). Nothing here is a navigation URL.
    if let Some(website) = plugin.get("website") {
        let Some(website) = website.as_str() else { return false; };
        let Ok(url) = url::Url::parse(website) else { return false; };
        return url.scheme() == "https" && url.username().is_empty() && url.password().is_none()
            && url.port().is_none() && url.query().is_none() && url.fragment().is_none()
            && matches!(url.host(), Some(url::Host::Domain(host)) if same_host(host, domain));
    }
    plugin["description"].as_str().filter(|v| v.len() <= 4096).is_some_and(|description| {
        description.split(|c: char| !c.is_ascii_alphanumeric() && c != '.' && c != '-')
            .any(|token| same_host(token.trim_matches('.'), domain))
    })
}

pub(super) fn parse_manifest(bytes: &[u8]) -> Result<Catalogue, &'static str> {
    if bytes.is_empty() || bytes.len() > MAX_MANIFEST { return Err(INVALID); }
    let value: Value = serde_json::from_slice(bytes).map_err(|_| INVALID)?;
    let name = text(&value["name"], 200)?.to_owned();
    let entries = value["plugins"].as_array().filter(|rows| !rows.is_empty() && rows.len() <= MAX_PLUGINS).ok_or(INVALID)?;
    let mut ids = BTreeSet::new();
    let mut plugins = Vec::with_capacity(entries.len());
    for row in entries {
        let id = text(&row["id"], 80)?;
        if !valid_id(id) || !ids.insert(id) || row["entry"].as_str() != Some(format!("{id}.plugin.js").as_str()) {
            return Err(INVALID);
        }
        let name = text(&row["name"], 240)?.to_owned();
        let language = text(&row["lang"], 24)?;
        if !language.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') { return Err(INVALID); }
        text(&row["version"], 80)?;
        let nsfw = row["nsfw"].as_bool().ok_or(INVALID)?;
        let matched = REGISTRY.iter().find(|entry| entry.id == id && entry.lang == language
            && domain_matches(row, entry.identity.domain)).map(|entry| entry.identity);
        plugins.push(Plugin {
            id: id.to_owned(), name, language: language.to_owned(), nsfw, matched,
            status: if matched.is_some() { "store-required" } else { "unsupported" },
            current_version: None,
        });
    }
    let matched_count = plugins.iter().filter(|row| row.matched.is_some()).count();
    Ok(Catalogue { name, index_url: INDEX_URL, provider_store_url: PROVIDER_STORE,
        provider_store_registered: false, provider_catalogue_available: false, matched_count, plugins })
}

pub(super) fn fetch_catalogue(cancelled: &AtomicBool) -> Result<Catalogue, &'static str> {
    let mut broker = Broker::from_reviewed_origins(&[ORIGIN]).map_err(|_| INVALID)?;
    let bytes = broker.get(INDEX_URL, cancelled).map_err(|_| "Could not retrieve the Harbor manga catalogue.")?;
    if cancelled.load(Ordering::Acquire) { return Err("Reading is closing."); }
    parse_manifest(&bytes)
}

/// The engine's SourceType loader only returns actual loaded sources; an
/// uninstalled extension can legitimately have an empty source connection.
/// Obtain the current advertised source IDs from the fixed official index.
pub(super) fn fetch_provider_catalogue(cancelled: &AtomicBool) -> Result<Value, &'static str> {
    let bytes = reader_provider_index(cancelled).map_err(|_| "Could not verify the compatible extension catalogue.")?;
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| "Invalid compatible extension catalogue.")?;
    value["extensionList"]["extensions"].as_array().filter(|rows| !rows.is_empty() && rows.len() <= 5000)
        .ok_or("Invalid compatible extension catalogue.")?;
    Ok(value)
}

pub(super) fn registry_identity(id: &str) -> Option<Identity> {
    REGISTRY.iter().find(|entry| entry.id == id).map(|entry| entry.identity)
}

pub(super) fn provider_matches(catalogue: &Value, record: &Value, identity: Identity) -> bool {
    if record["pkgName"].as_str() != Some(identity.package)
        || !record["storeIndexUrl"].as_str().is_some_and(is_provider_store)
        || record["isInstalled"] != false || record["isObsolete"] != false { return false; }
    let Some(rows) = catalogue["extensionList"]["extensions"].as_array() else { return false; };
    let mut matching = rows.iter().filter(|row| row["packageName"].as_str() == Some(identity.package));
    let Some(row) = matching.next() else { return false; };
    if matching.next().is_some() || row["extensionLib"] != "1.6"
        || row["versionName"].as_str().is_none()
        || row["versionName"] != record["versionName"]
        || row["versionCode"].as_str().is_none()
        || row["versionCode"] != record["versionCodeLong"]
        || row["resources"]["jarUrl"].as_str().is_none()
        || row["resources"]["jarUrl"] != record["jarUrl"] { return false; }
    let Some(sources) = row["sources"].as_array() else { return false; };
    let mut sources = sources.iter().filter(|source| source["id"].as_str() == Some(identity.source_id));
    let Some(source) = sources.next() else { return false; };
    if sources.next().is_some() || source["language"].as_str() != Some(identity.source_language) { return false; }
    source["homeUrl"].as_str().and_then(|raw| url::Url::parse(raw).ok()).is_some_and(|url| {
        url.scheme() == "https" && url.username().is_empty() && url.password().is_none() && url.port().is_none()
            && matches!(url.host(), Some(url::Host::Domain(host)) if same_host(host, identity.domain))
    })
}

pub(super) fn is_provider_store(index: &str) -> bool {
    matches!(index,
        PROVIDER_STORE |
        "https://raw.githubusercontent.com/keiyoushi/extensions/repo/index.pb" |
        "https://raw.githubusercontent.com/keiyoushi/extensions/refs/heads/repo/index.pb" |
        "https://github.com/keiyoushi/extensions/raw/refs/heads/repo/index.pb" |
        "https://raw.githubusercontent.com/keiyoushi/extensions/repo/index.min.json" |
        "https://github.com/keiyoushi/extensions/raw/repo/index.min.json")
}

pub(super) fn record_matches(record: &Value, identity: Identity) -> bool {
    record["pkgName"].as_str() == Some(identity.package)
        && record["storeIndexUrl"].as_str().is_some_and(is_provider_store)
        && record["source"]["nodes"].as_array().is_some_and(|nodes| nodes.iter()
            .any(|node| node["id"].as_str() == Some(identity.source_id)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn row(id: &str, lang: &str, domain: &str) -> Value {
        json!({"id":id,"name":"Original catalogue fixture","lang":lang,"version":"1.0",
            "entry":format!("{id}.plugin.js"),"nsfw":false,"website":format!("https://{domain}/")})
    }
    fn catalogue(rows: Vec<Value>) -> Result<Catalogue, &'static str> {
        parse_manifest(&serde_json::to_vec(&json!({"name":"Original Harbor fixture","plugins":rows})).unwrap())
    }

    #[test]
    fn published_harbor_main_snapshot_has_36_rows_and_26_exact_matches() {
        let catalogue = parse_manifest(include_bytes!("read_harbor_manifest_fixture.json")).unwrap();
        assert_eq!(catalogue.plugins.len(), 36);
        assert_eq!(catalogue.matched_count, 26);
        for id in ["batcave", "readcomicsonline-ru"] {
            assert!(catalogue.plugins.iter().any(|plugin| plugin.id == id && plugin.matched.is_some()));
        }
        for id in ["latestcomics-en", "toocomic-fr", "projectsuki", "mangaworld", "lnori"] {
            assert!(catalogue.plugins.iter().any(|plugin| plugin.id == id && plugin.status == "unsupported"));
        }
    }

    #[test]
    fn exact_registry_preserves_all_reviewed_identities_and_priorities() {
        let result = catalogue(REGISTRY.iter().map(|entry| row(entry.id, entry.lang, entry.identity.domain)).collect()).unwrap();
        assert_eq!(result.matched_count, REGISTRY.len());
        let mut packages = BTreeSet::new();
        let mut source_ids = BTreeSet::new();
        for (entry, plugin) in REGISTRY.iter().zip(&result.plugins) {
            let identity = plugin.matched.unwrap();
            assert!(packages.insert(identity.package));
            assert!(source_ids.insert(identity.source_id));
            assert!(identity.source_id.parse::<i64>().is_ok_and(|id| id > 0 && id.to_string() == identity.source_id));
            assert_eq!(entry.identity.source_id, identity.source_id);
            assert_eq!(plugin.status, "store-required");
        }
        for (id, expected) in [("batcave","7422099479605463706"),("readcomicsonline-ru","7185601298150078890")] {
            let entry = result.plugins.iter().find(|row| row.id == id).unwrap();
            assert_eq!(entry.matched.unwrap().source_id, expected);
        }
        let wire = serde_json::to_value(result).unwrap();
        assert!(wire["plugins"][0]["matched"]["sourceId"].is_string());
    }

    #[test]
    fn domain_language_and_script_identity_fail_closed() {
        let mut legacy = row("batcave","en","batcave.biz");
        legacy.as_object_mut().unwrap().remove("website");
        legacy["description"] = json!("Extension from https://www.batcave.biz/.");
        let good = catalogue(vec![legacy.clone()]).unwrap();
        assert_eq!(good.matched_count, 1);
        for domain in ["batcave.biz.example.test","fake-batcave.biz","batcave.biz@other.example.test"] {
            let mut changed = row("batcave","en",domain);
            changed["description"] = json!("batcave.biz");
            assert_eq!(catalogue(vec![changed]).unwrap().matched_count, 0);
        }
        legacy["description"] = json!("batcave.biz.example.test");
        assert_eq!(catalogue(vec![legacy]).unwrap().matched_count, 0);
        assert_eq!(catalogue(vec![row("batcave","fr","batcave.biz"),row("new-source","en","batcave.biz")]).unwrap().matched_count, 0);
        let mut invalid = row("batcave","en","batcave.biz");
        invalid["entry"] = json!("https://example.test/other.js");
        assert!(catalogue(vec![invalid]).is_err());
        assert!(catalogue(vec![row("batcave","en","batcave.biz"),row("batcave","en","batcave.biz")]).is_err());
        assert!(parse_manifest(&vec![b' '; MAX_MANIFEST+1]).is_err());
        assert!(catalogue(Vec::new()).is_err());
    }

    #[test]
    fn uninstalled_package_requires_current_official_source_and_exact_download_metadata() {
        let identity = registry_identity("batcave").unwrap();
        let jar = "https://example.test/fixture.jar";
        let record = json!({"pkgName":identity.package,"storeIndexUrl":PROVIDER_STORE,"isInstalled":false,"isObsolete":false,
            "versionName":"1.6.1","versionCodeLong":"106001","jarUrl":jar,"source":{"nodes":[]}});
        let provider = json!({"extensionList":{"extensions":[{"packageName":identity.package,"extensionLib":"1.6",
            "versionName":"1.6.1","versionCode":"106001","resources":{"jarUrl":jar},
            "sources":[{"id":identity.source_id,"language":identity.source_language,"homeUrl":"https://batcave.biz"}]}]}});
        assert!(provider_matches(&provider, &record, identity));
        assert!(!record_matches(&record, identity));
        for (field, value) in [("versionName",json!("1.6.2")),("versionCodeLong",json!("106002")),("jarUrl",json!("https://example.test/other.jar")),("storeIndexUrl",json!("https://example.test/index.pb"))] {
            let mut changed = record.clone();
            changed[field] = value;
            assert!(!provider_matches(&provider, &changed, identity));
        }
        let mut wrong = provider.clone();
        wrong["extensionList"]["extensions"][0]["sources"][0]["homeUrl"] = json!("https://batcave.biz.example.test");
        assert!(!provider_matches(&wrong, &record, identity));
        let mut wrong = provider.clone();
        wrong["extensionList"]["extensions"][0]["sources"][0]["id"] = json!("1");
        assert!(!provider_matches(&wrong, &record, identity));
        let mut wrong = provider.clone();
        wrong["extensionList"]["extensions"][0]["sources"][0]["language"] = json!("fr");
        assert!(!provider_matches(&wrong, &record, identity));
        let mut ambiguous = provider.clone();
        let duplicate = ambiguous["extensionList"]["extensions"][0].clone();
        ambiguous["extensionList"]["extensions"].as_array_mut().unwrap().push(duplicate);
        assert!(!provider_matches(&ambiguous, &record, identity));
    }

    #[test]
    fn runtime_record_requires_exact_provider_package_and_long_string_source_id() {
        let identity = REGISTRY.iter().find(|entry| entry.id == "batcave").unwrap().identity;
        let record = json!({"pkgName":identity.package,"storeIndexUrl":PROVIDER_STORE,"source":{"nodes":[{"id":identity.source_id}]}});
        assert!(record_matches(&record, identity));
        for (key, value) in [("pkgName",json!("example.other")),("storeIndexUrl",json!("https://example.test/index.pb")),("source",json!({"nodes":[{"id":7422099479605463706_i64}]}))] {
            let mut changed = record.clone();
            changed[key] = value;
            assert!(!record_matches(&changed, identity));
        }
    }
}
