//! Read-only language metadata. This never installs or loads extension code.
use serde::Deserialize;
use std::collections::{BTreeSet, HashMap};

pub(super) type Packages = HashMap<String, (u64, BTreeSet<String>)>;

pub(super) fn valid_language(lang: &str) -> bool {
    !lang.is_empty() && lang.len() <= 24
        && lang.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

pub(super) fn verified_match(map: &Packages, pkg: &str, version: u64, selected: &[String]) -> Option<bool> {
    let (known_version, languages) = map.get(pkg)?;
    (*known_version == version).then(|| languages.iter().any(|lang| selected.contains(lang)))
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

fn pb_language(mut source: &[u8]) -> Option<&str> {
    while !source.is_empty() {
        if let (3, Wire::Blob(bytes)) = field(&mut source)? {
            return std::str::from_utf8(bytes).ok().filter(|lang| valid_language(lang));
        }
    }
    None
}

fn insert(map: &mut Packages, pkg: String, version: u64, languages: BTreeSet<String>) -> Option<()> {
    super::extension_package(&pkg).ok()?;
    if languages.is_empty() { return Some(()); }
    if map.insert(pkg, (version, languages)).is_some() { return None; }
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
                let (mut pkg, mut version, mut langs) = (None, None, BTreeSet::new());
                while !row.is_empty() {
                    match field(&mut row)? {
                        (2, Wire::Blob(value)) => pkg = Some(std::str::from_utf8(value).ok()?.to_owned()),
                        (5, Wire::Number(value)) => version = Some(value),
                        (8, Wire::Blob(source)) => { if let Some(lang) = pb_language(source) { langs.insert(lang.to_owned()); } },
                        _ => (),
                    }
                }
                insert(&mut result, pkg?, version?, langs)?;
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
struct LegacySource { lang: String }

fn legacy_packages(bytes: &[u8]) -> Option<Packages> {
    let mut result = Packages::new();
    for row in serde_json::from_slice::<Vec<LegacyRow>>(bytes).ok()? {
        let Some(version) = row.code.as_u64().or_else(|| row.code.as_str()?.parse().ok()) else { continue; };
        insert(&mut result, row.pkg, version, row.sources.into_iter().map(|s| s.lang).filter(|lang| valid_language(lang)).collect())?;
    }
    Some(result)
}

fn direct_index(index: &str) -> Option<url::Url> {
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
        assert!(direct_index("https://github.com/keiyoushi/extensions/raw/repo/index.pb").unwrap().as_str().starts_with("https://raw.githubusercontent.com/"));
        assert!(direct_index("http://127.0.0.1/index.pb").is_none());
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
