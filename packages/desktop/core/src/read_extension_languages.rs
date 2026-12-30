//! Read-only language metadata. This never installs or loads extension code.
use serde::Deserialize;
use std::collections::{BTreeSet, HashMap};

pub(super) type Packages = HashMap<String, (u64, BTreeSet<String>, BTreeSet<String>)>;

pub(super) fn valid_language(lang: &str) -> bool {
    !lang.is_empty() && lang.len() <= 24
        && lang.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

pub(super) fn verified_match(map: &Packages, pkg: &str, version: u64, selected: &[String]) -> Option<bool> {
    let (known_version, languages, _) = map.get(pkg)?;
    (*known_version == version).then(|| languages.iter().any(|lang| selected.contains(lang)))
}

pub(super) fn verified_site<'a>(map: &'a Packages, pkg: &str, version: u64) -> Option<&'a str> {
    let (version_at_index, _, origins) = map.get(pkg)?;
    if *version_at_index != version || origins.len() != 1 { return None; }
    origins.first().map(String::as_str)
}

fn site_origin(raw: &str) -> Option<String> {
    let url = url::Url::parse(raw).ok()?;
    if raw.len() > 2048 || url.scheme() != "https" || url.port_or_known_default() != Some(443)
        || url.domain().is_none() || !url.username().is_empty() || url.password().is_some()
        || url.path() != "/" || url.query().is_some() || url.fragment().is_some() || raw.contains('\\')
        || raw.chars().any(|c| c.is_whitespace() || c.is_control()) { return None; }
    Some(url.origin().ascii_serialization())
}

fn varint(bytes: &mut &[u8]) -> Option<u64> {
    let mut result = 0;
    for shift in (0..64).step_by(7) {
        let (&byte, rest) = bytes.split_first()?;
        *bytes = rest;
        if shift == 63 && byte > 1 { return None; }
        result |= u64::from(byte & 0x7f) << shift;
        if byte & 0x80 == 0 { return Some(result); }
    }
    None
}

enum Wire<'a> { Number(u64), Blob(&'a [u8]), Other }

fn field<'a>(bytes: &mut &'a [u8]) -> Option<(u64, Wire<'a>)> {
    let key = varint(bytes)?;
    if key >> 3 == 0 { return None; }
    let item = match key & 7 {
        0 => Wire::Number(varint(bytes)?),
        wire @ (1 | 2 | 5) => {
            let size = match wire { 1 => 8, 5 => 4, _ => usize::try_from(varint(bytes)?).ok()? };
            let (value, rest) = bytes.split_at_checked(size)?;
            *bytes = rest;
            if wire == 2 { Wire::Blob(value) } else { Wire::Other }
        }
        _ => return None,
    };
    Some((key >> 3, item))
}

fn pb_source(mut source: &[u8]) -> Option<(&str, Option<&str>)> {
    let (mut lang, mut home) = (None, None);
    while !source.is_empty() {
        match field(&mut source)? {
            (3, Wire::Blob(bytes)) => lang = std::str::from_utf8(bytes).ok().filter(|lang| valid_language(lang)),
            (4, Wire::Blob(bytes)) => home = std::str::from_utf8(bytes).ok(),
            _ => (),
        }
    }
    Some((lang?,home))
}

fn insert(map: &mut Packages, pkg: String, version: u64, languages: BTreeSet<String>, origins: BTreeSet<String>) -> Option<()> {
    super::extension_package(&pkg).ok()?;
    if languages.is_empty() { return Some(()); }
    if map.insert(pkg, (version, languages, origins)).is_some() { return None; }
    Some(())
}

fn pb_packages(mut wrapper: &[u8]) -> Option<Packages> {
    let mut packages = None;
    while !wrapper.is_empty() {
        if let (101, Wire::Blob(mut list)) = field(&mut wrapper)? {
            if packages.is_some() { return None; }
            let mut result = Packages::new();
            while !list.is_empty() {
                let (1, Wire::Blob(mut row)) = field(&mut list)? else { continue; };
                let (mut pkg, mut version, mut langs, mut origins) = (None, None, BTreeSet::new(), BTreeSet::new());
                let mut all_source_roots_known = true;
                while !row.is_empty() {
                    match field(&mut row)? {
                        (2, Wire::Blob(value)) => pkg = Some(std::str::from_utf8(value).ok()?.to_owned()),
                        (5, Wire::Number(value)) => version = Some(value),
                        (8, Wire::Blob(source)) => {
                            if let Some((lang, home)) = pb_source(source) {
                                langs.insert(lang.to_owned());
                                match home.and_then(site_origin) {
                                    Some(origin) => { origins.insert(origin); },
                                    None => all_source_roots_known = false,
                                }
                            } else {
                                all_source_roots_known = false;
                            }
                        },
                        _ => (),
                    }
                }
                if !all_source_roots_known { origins.clear(); }
                insert(&mut result, pkg?, version?, langs, origins)?;
            }
            packages = Some(result);
        }
    }
    // A wrapper delegating to a separate URL is unknown; do not follow new origins.
    packages
}

#[derive(Deserialize)]
struct LegacyRow { pkg: String, code: serde_json::Value, #[serde(default)] sources: Vec<LegacySource> }
#[derive(Deserialize)]
struct LegacySource { lang: String, #[serde(rename = "baseUrl")] base_url: Option<String> }

fn legacy_packages(bytes: &[u8]) -> Option<Packages> {
    let mut result = Packages::new();
    for row in serde_json::from_slice::<Vec<LegacyRow>>(bytes).ok()? {
        let Some(version) = row.code.as_u64().or_else(|| row.code.as_str()?.parse().ok()) else { continue; };
        // The probe contacts only the homepage root. A root status cannot
        // represent an explicitly nested source or incomplete URL metadata.
        let origins = row.sources.iter().map(|s| s.base_url.as_deref().and_then(site_origin))
            .collect::<Option<BTreeSet<_>>>().unwrap_or_default();
        insert(&mut result, row.pkg, version, row.sources.into_iter().map(|s| s.lang).filter(|lang| valid_language(lang)).collect(), origins)?;
    }
    Some(result)
}

/// Exact public Keiyoushi index aliases. Canonicalizing these known forms
/// avoids duplicate repository identities without following arbitrary GitHub
/// redirects. Legacy JSON formats remain metadata-only when available.
pub(crate) fn official_keiyoushi_index(index:&str)->Option<&'static str>{
    match index{
        "https://github.com/keiyoushi/extensions/raw/repo/index.pb"|
        "https://github.com/keiyoushi/extensions/raw/refs/heads/repo/index.pb"|
        "https://raw.githubusercontent.com/keiyoushi/extensions/repo/index.pb"|
        "https://raw.githubusercontent.com/keiyoushi/extensions/refs/heads/repo/index.pb"
            =>Some("https://raw.githubusercontent.com/keiyoushi/extensions/refs/heads/repo/index.pb"),
        "https://github.com/keiyoushi/extensions/raw/repo/index.json"|
        "https://github.com/keiyoushi/extensions/raw/refs/heads/repo/index.json"|
        "https://raw.githubusercontent.com/keiyoushi/extensions/repo/index.json"|
        "https://raw.githubusercontent.com/keiyoushi/extensions/refs/heads/repo/index.json"
            =>Some("https://raw.githubusercontent.com/keiyoushi/extensions/refs/heads/repo/index.json"),
        "https://github.com/keiyoushi/extensions/raw/repo/index.min.json"|
        "https://github.com/keiyoushi/extensions/raw/refs/heads/repo/index.min.json"|
        "https://raw.githubusercontent.com/keiyoushi/extensions/repo/index.min.json"|
        "https://raw.githubusercontent.com/keiyoushi/extensions/refs/heads/repo/index.min.json"
            =>Some("https://raw.githubusercontent.com/keiyoushi/extensions/refs/heads/repo/index.min.json"),
        "https://github.com/keiyoushi/extensions/raw/repo/repo.json"|
        "https://github.com/keiyoushi/extensions/raw/refs/heads/repo/repo.json"|
        "https://raw.githubusercontent.com/keiyoushi/extensions/repo/repo.json"|
        "https://raw.githubusercontent.com/keiyoushi/extensions/refs/heads/repo/repo.json"
            =>Some("https://raw.githubusercontent.com/keiyoushi/extensions/refs/heads/repo/repo.json"),
        _=>None,
    }
}
#[cfg(feature="native-reader")]
pub(crate) fn fetch_public_keiyoushi_index(index:&str)->Result<Vec<u8>,&'static str>{
    use std::{io::Read,time::Duration};
    const ERR:&str="The official Keiyoushi index is unavailable. Use its current index.pb address.";
    const LIMIT:u64=8*1024*1024;
    let url=official_keiyoushi_index(index).ok_or("Only the reviewed public Keiyoushi repository is supported by this Reader.")?;
    let agent:ureq::Agent=ureq::Agent::config_builder().https_only(true).proxy(None).max_redirects(0)
        .http_status_as_error(false).timeout_global(Some(Duration::from_secs(15))).build().into();
    let mut response=agent.get(url).header("Accept","application/octet-stream").header("Connection","close").call().map_err(|_|ERR)?;
    if response.status().as_u16()!=200{return Err(ERR);}
    let mut body=Vec::new();response.body_mut().as_reader().take(LIMIT+1).read_to_end(&mut body).map_err(|_|ERR)?;
    if body.is_empty()||body.len() as u64>LIMIT{return Err(ERR);}
    Ok(body)
}
#[cfg(feature="native-reader")]
pub(crate) fn native_repository_direct_index(index:&str)->Option<url::Url>{
    if super::repository_index(index).ok()?.as_str()!=index{return None;}
    direct_index(index)
}
pub(crate) fn direct_index(index: &str) -> Option<url::Url> {
    if let Some(direct)=official_keiyoushi_index(index){return url::Url::parse(direct).ok();}
    let validated = super::repository_index(index).ok()?;
    if validated.host_str() == Some("github.com") {
        let parts: Vec<_> = validated.path_segments()?.collect();
        if let [owner, repo, "raw", branch, file] = parts.as_slice() {
            if ![owner, repo, branch, file].iter().all(|p| p.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))) { return None; }
            return url::Url::parse(&format!("https://raw.githubusercontent.com/{owner}/{repo}/{branch}/{file}")).ok();
        }
    }
    Some(validated)
}

pub(super) fn fetch(index: &str) -> Option<Packages> {
    use std::{io::Read, time::Duration};
    const LIMIT: u64 = 8 * 1024 * 1024;
    let url = direct_index(index)?;
    // Only the already registered index, never media/APK URLs or redirects.
    let agent: ureq::Agent = ureq::Agent::config_builder().proxy(None).max_redirects(0)
        .http_status_as_error(false).timeout_global(Some(Duration::from_secs(3))).build().into();
    let mut response = agent.get(url.as_str()).call().ok()?;
    if response.status().as_u16() != 200 { return None; }
    let mut body = Vec::new();
    response.body_mut().as_reader().take(LIMIT + 1).read_to_end(&mut body).ok()?;
    if body.len() as u64 > LIMIT { return None; }
    decode_index(&body, url.path().ends_with("/index.pb"))
}

pub(super) fn decode_index(bytes: &[u8], protobuf: bool) -> Option<Packages> {
    use std::io::Read;
    const LIMIT: u64 = 8 * 1024 * 1024;
    let expanded;
    let bytes = if bytes.starts_with(&[0x1f, 0x8b]) {
        let mut output = Vec::new();
        flate2::read::GzDecoder::new(bytes).take(LIMIT + 1).read_to_end(&mut output).ok()?;
        if output.len() as u64 > LIMIT { return None; }
        expanded = output;
        expanded.as_slice()
    } else { bytes };
    if protobuf { pb_packages(bytes) } else { legacy_packages(bytes) }
}

pub(super) type LanguageIndex = HashMap<String, (std::time::Instant, Option<Packages>)>;

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_package_version_and_language_do_not_guess() {
        let map = legacy_packages(br#"[
            {"pkg":"org.fixture.en.dot","code":"5","sources":[{"lang":"en"},{"lang":"fr"},{"lang":"pt-BR"}]},
            {"pkg":"org.fixture.en.dex","code":7,"sources":[{"lang":"en"}]},
            {"pkg":"org.fixture.all.punk","code":4,"sources":[{"lang":"fr"}]},
            {"pkg":"org.fixture.all.comikey","code":15,"sources":[{"lang":"en"},{"lang":"pt-BR"}]},
            {"pkg":"org.fixture.all.orbit","code":1,"sources":[{"lang":"all"}]}
        ]"#).unwrap();
        let wanted = vec!["fr".into(), "pt-BR".into()];
        assert_eq!(verified_match(&map, "org.fixture.en.dot", 5, &wanted), Some(true));
        assert_eq!(verified_match(&map, "org.fixture.en.dex", 7, &wanted), Some(false));
        assert_eq!(verified_match(&map, "org.fixture.en.dot", 4, &wanted), None);
        assert_eq!(verified_match(&map, "org.fixture.all.punk", 4, &["fr".into()]), Some(true));
        assert_eq!(verified_match(&map, "org.fixture.all.comikey", 15, &["pt-BR".into()]), Some(true));
        assert_eq!(verified_match(&map, "org.fixture.all.comikey", 15, &["pt".into()]), Some(false));
        assert_eq!(verified_match(&map, "org.fixture.all.orbit", 1, &wanted), Some(false));
        let sites = legacy_packages(br#"[{"pkg":"org.fixture.one","code":1,"sources":[{"lang":"en","baseUrl":"https://example.org/"}]}]"#).unwrap();
        assert_eq!(verified_site(&sites, "org.fixture.one", 1), Some("https://example.org"));
        assert_eq!(verified_site(&sites, "org.fixture.one", 2), None);
        let sites = legacy_packages(br#"[{"pkg":"org.fixture.two","code":1,"sources":[{"lang":"en","baseUrl":"https://example.org"},{"lang":"fr","baseUrl":"https://example.net"}]}]"#).unwrap();
        assert_eq!(verified_site(&sites, "org.fixture.two", 1), None);
        assert!(direct_index("https://github.com/keiyoushi/extensions/raw/repo/index.pb").unwrap().as_str().starts_with("https://raw.githubusercontent.com/"));
        assert!(direct_index("http://127.0.0.1/index.pb").is_none());
    }
    #[test]
    fn root_probe_requires_every_source_to_declare_the_same_root() {
        let map = legacy_packages(br#"[
            {"pkg":"org.fixture.nested","code":1,"sources":[{"lang":"fr","baseUrl":"https://example.org/fr"}]},
            {"pkg":"org.fixture.partial","code":1,"sources":[{"lang":"en","baseUrl":"https://example.org"},{"lang":"fr"}]},
            {"pkg":"org.fixture.mixed","code":1,"sources":[{"lang":"en","baseUrl":"https://example.org/"},{"lang":"fr","baseUrl":"https://example.org/fr"}]},
            {"pkg":"org.fixture.exact","code":1,"sources":[{"lang":"en","baseUrl":"https://example.org"},{"lang":"fr","baseUrl":"https://example.org/"}]}
        ]"#).unwrap();
        for pkg in ["org.fixture.nested", "org.fixture.partial", "org.fixture.mixed"] {
            assert_eq!(verified_site(&map, pkg, 1), None);
            assert_eq!(verified_match(&map, pkg, 1, &["fr".into()]), Some(true));
        }
        assert_eq!(verified_site(&map, "org.fixture.exact", 1), Some("https://example.org"));

        fn blob(tag: u8, value: &[u8]) -> Vec<u8> {
            assert!(value.len() < 128);
            let mut field = vec![tag, value.len() as u8];
            field.extend(value);
            field
        }
        fn variant(lang: &[u8], home: &[u8]) -> Vec<u8> {
            let mut fields = blob(0x1a, lang);
            fields.extend(blob(0x22, home));
            blob(0x42, &fields)
        }
        let mut row = blob(0x12, b"org.fixture.pb");
        row.extend([0x28, 1]);
        row.extend(variant(b"en", b"https://example.org/"));
        let pack = |row: &[u8]| {
            let mut wrapper = vec![0xaa];
            wrapper.extend(blob(0x06, &blob(0x0a, row)));
            pb_packages(&wrapper).unwrap()
        };
        assert_eq!(verified_site(&pack(&row), "org.fixture.pb", 1), Some("https://example.org"));
        row.extend(variant(b"fr", b"https://example.org/fr"));
        let map = pack(&row);
        assert_eq!(verified_site(&map, "org.fixture.pb", 1), None);
        assert_eq!(verified_match(&map, "org.fixture.pb", 1, &["fr".into()]), Some(true));
    }

    #[test]
    fn reads_nested_pb_languages_and_rejects_truncation() {
        // Store.101 -> list.1 -> package.2, version.5, source.8 -> language.3.
        let bytes = b"\xaa\x06\x1e\x0a\x1c\x12\x0corg.test.dot\x28\x05\x42\x04\x1a\x02en\x42\x04\x1a\x02fr";
        let map = pb_packages(bytes).unwrap();
        assert_eq!(verified_match(&map, "org.test.dot", 5, &["fr".into()]), Some(true));
        assert!(pb_packages(&bytes[..bytes.len()-1]).is_none());
        use std::io::Write;
        let mut gzip = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        gzip.write_all(bytes).unwrap();
        assert_eq!(decode_index(&gzip.finish().unwrap(), true).unwrap(), map);
    }
}

#[cfg(any(test,feature="native-reader-experiment"))]
#[path = "read_extension_store_lab.rs"]
pub(crate) mod store_catalogue_lab;

#[cfg(test)]
mod native_keiyoushi_alias_tests{
    use super::*;
    #[test]
    fn exact_public_aliases_and_legacy_metadata_formats(){
        for file in ["index.pb","index.json","index.min.json","repo.json"]{
            let canonical=format!("https://raw.githubusercontent.com/keiyoushi/extensions/refs/heads/repo/{file}");
            for base in ["https://github.com/keiyoushi/extensions/raw/repo/","https://github.com/keiyoushi/extensions/raw/refs/heads/repo/",
                "https://raw.githubusercontent.com/keiyoushi/extensions/repo/","https://raw.githubusercontent.com/keiyoushi/extensions/refs/heads/repo/"]{
                let input=format!("{base}{file}");
                assert_eq!(official_keiyoushi_index(&input),Some(canonical.as_str()));
                assert_eq!(direct_index(&input).unwrap().as_str(),canonical);
            }
        }
        for bad in ["https://github.com/keiyoushi/extensions/raw/main/index.pb","https://github.com/keiyoushi/extensions/raw/repo/index.pb?x=1",
            "https://github.com/other/extensions/raw/repo/index.pb","http://raw.githubusercontent.com/keiyoushi/extensions/repo/index.pb"]{
            assert!(official_keiyoushi_index(bad).is_none());
        }
    }
}
