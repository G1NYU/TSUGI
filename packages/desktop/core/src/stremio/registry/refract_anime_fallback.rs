//! Exact fallback for TV anime whose AniZip episode mapping is absent.
//! The existing AIOStreams anime database uses these two public mapping
//! sources too. The full XML is required: the reduced Fribb JSON alone
//! omits individual episode exceptions.
//!
//! https://github.com/Fribb/anime-lists#anime-list-full
//! https://github.com/Anime-Lists/anime-lists#anime-list-masterxml
use super::{agent,positive,read_bounded,Failure,Identity,Kind,Remote,API};
use roxmltree::{Document, Node, ParsingOptions};
use serde::Deserialize;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use url::Url;

const CROSSWALK: &str = "https://raw.githubusercontent.com/Fribb/anime-lists/master/anime-list-full.json";
const EPISODES: &str = "https://raw.githubusercontent.com/Anime-Lists/anime-lists/master/anime-list-master.xml";
const CACHE_TTL: Duration = Duration::from_secs(24 * 60 * 60);
const MISSING: &str = "refract-anime-missing";
const AMBIGUOUS: &str = "refract-anime-mapping";

#[derive(Deserialize)]
struct Entry {
    #[serde(rename = "type")]
    media_type: Option<String>,
    anidb_id: Option<u32>,
    anilist_id: Option<u32>,
    mal_id: Option<u32>,
    kitsu_id: Option<u32>,
}

struct Sources {
    entries: Vec<Entry>,
    xml: String,
}
static SOURCE_CACHE: OnceLock<Mutex<Option<(Instant, Sources)>>> = OnceLock::new();

fn public_bytes(url: &str, limit: usize) -> Remote<Vec<u8>> {
    // Separate unauthenticated request; Refract keys/accounts never enter it.
    let response = agent().get(url).call().map_err(|_| Failure::new("refract-network"))?;
    let status = response.status().as_u16();
    if !(200..300).contains(&status) {
        let retry = response.headers().get("Retry-After").and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<u64>().ok()).unwrap_or(60).clamp(1,86400)*1000;
        return Err(Failure { code: if status == 429 { "refract-rate" } else { "refract-network" }, retry_ms: retry });
    }
    read_bounded(response.into_body().into_reader(), limit).map_err(|_| Failure::new("refract-response"))
}

impl Sources {
    fn parse(json: &[u8], xml: Vec<u8>) -> Remote<Self> {
        let entries = serde_json::from_slice::<Vec<Entry>>(json).map_err(|_| Failure::new("refract-response"))?;
        let xml = String::from_utf8(xml).map_err(|_| Failure::new("refract-response"))?;
        if entries.len() > 100_000 { return Err(Failure::new("refract-response")); }
        parse_xml(&xml)?;
        Ok(Self { entries, xml })
    }
    fn fetch() -> Remote<Self> {
        // Current source sizes are ~7.6 MB and ~3.6 MB, respectively.
        Self::parse(&public_bytes(CROSSWALK, 12 * 1024 * 1024)?, public_bytes(EPISODES, 8 * 1024 * 1024)?)
    }
}

fn parse_xml(xml: &str) -> Remote<Document<'_>> {
    let doc = Document::parse_with_options(xml, ParsingOptions { allow_dtd: false, nodes_limit: 500_000, ..Default::default() })
        .map_err(|_| Failure::new("refract-response"))?;
    if !doc.root_element().has_tag_name("anime-list") { return Err(Failure::new("refract-response")); }
    Ok(doc)
}

fn number(value: Option<&str>) -> Option<u32> {
    value.filter(|v|positive(v)).and_then(|v|v.parse().ok())
}
fn season(value: Option<&str>) -> Option<u32> {
    // This fallback handles regular, explicitly mapped TV seasons only.
    // Specials, absolute ordering and complex mappings stay with AniZip.
    number(value)
}
fn complex(node: Node<'_, '_>) -> bool {
    node.children().any(|child|child.has_tag_name("mapping-list"))
}

fn mapped_urls(identity: &Identity, sources: &Sources, expected_anidb:Option<u32>) -> Remote<Vec<Url>> {
    if !identity.valid() || identity.kind != Kind::Episode { return Err(Failure::new(MISSING)); }
    let requested = identity.id.parse::<u32>().map_err(|_|Failure::new("refract-identity"))?;
    let mut entries = sources.entries.iter().filter(|row| match identity.provider.as_str() {
        "anidb" => row.anidb_id == Some(requested),
        "anilist" => row.anilist_id == Some(requested),
        "mal" => row.mal_id == Some(requested),
        "kitsu" => row.kitsu_id == Some(requested),
        _ => false,
    });
    let row = entries.next().ok_or(Failure::new(MISSING))?;
    if entries.next().is_some() { return Err(Failure::new(AMBIGUOUS)); }
    if row.media_type.as_deref() != Some("TV") { return Err(Failure::new(MISSING)); }
    let anidb = row.anidb_id.filter(|n|*n>0).ok_or(Failure::new(MISSING))?;
    if expected_anidb.is_some_and(|id|id!=anidb) { return Err(Failure::new(AMBIGUOUS)); }
    let doc = parse_xml(&sources.xml)?;
    let records = || doc.root_element().children().filter(|node|node.has_tag_name("anime"));
    let mut selected = records().filter(|node|number(node.attribute("anidbid"))==Some(anidb));
    let entry = selected.next().ok_or(Failure::new(MISSING))?;
    if selected.next().is_some() || complex(entry) { return Err(Failure::new(AMBIGUOUS)); }
    let episode = identity.number.ok_or(Failure::new("refract-identity"))?;
    let mut urls = Vec::new();
    for (provider, id_attr, season_attr, offset_attr) in [
        ("tvdb","tvdbid","defaulttvdbseason","episodeoffset"),
        ("tmdb","tmdbtv","tmdbseason","tmdboffset"),
    ] {
        let (Some(show), Some(season_number)) = (number(entry.attribute(id_attr)), season(entry.attribute(season_attr))) else { continue; };
        // The documented default is zero offset. A supplied offset must
        // parse exactly; no inferred season or display-number substitutions.
        let offset = match entry.attribute(offset_attr) {
            None | Some("") => 0,
            Some(raw) => raw.parse::<i32>().map_err(|_|Failure::new(AMBIGUOUS))?,
        };
        let mapped = u32::try_from(i64::from(episode)+i64::from(offset)).ok().filter(|n|*n>0)
            .ok_or(Failure::new(AMBIGUOUS))?;
        // Never fall back to a potentially overlapping cour or exception
        // that shares the destination show and season. Distinct simple
        // seasons are safe; unknown/absolute numbering is not.
        if records().any(|other| other!=entry && number(other.attribute(id_attr))==Some(show) &&
            (complex(other) || season(other.attribute(season_attr)).is_none_or(|n|n==season_number))) { continue; }
        urls.push(Url::parse(&format!("{API}/search/{provider}/{show}?type=episode&season={season_number}&number={mapped}&numbering={provider}"))
            .map_err(|_|Failure::new("refract-request"))?);
    }
    if urls.is_empty() { return Err(Failure::new(AMBIGUOUS)); }
    Ok(urls)
}

pub(super) fn urls(identity: &Identity, expected_anidb:Option<u32>) -> Remote<Vec<Url>> {
    let cache = SOURCE_CACHE.get_or_init(||Mutex::new(None));
    let mut cache = cache.lock().map_err(|_|Failure::new("refract-network"))?;
    if cache.as_ref().is_none_or(|(at,_)|at.elapsed()>=CACHE_TTL) {
        *cache = Some((Instant::now(), Sources::fetch()?));
    }
    let urls = mapped_urls(identity, &cache.as_ref().unwrap().1,expected_anidb)?;
    log::info!("used independent exact Anime-Lists regular episode mapping for {}:{}", identity.provider,identity.id);
    Ok(urls)
}

#[cfg(test)]
mod tests {
    use super::*;
    const FRIBB: &[u8] = br#"[{"type":"TV","anidb_id":19881,"anilist_id":207329,"mal_id":63431,"kitsu_id":51014}]"#;
    const XML: &str = r#"<anime-list><anime anidbid="19881" tvdbid="473642" defaulttvdbseason="1" episodeoffset="" tmdbtv="313346" tmdbseason="1" tmdboffset=""/></anime-list>"#;
    fn episode(provider:&str,id:&str,number:u32)->Identity{
        Identity{provider:provider.into(),id:id.into(),kind:Kind::Episode,season:None,number:Some(number)}
    }
    #[test]
    fn laid_off_mage_exact_crosswalk_and_explicit_provider_season(){
        let sources=Sources::parse(FRIBB,XML.as_bytes().to_vec()).unwrap();
        for (provider,id) in [("anilist","207329"),("mal","63431"),("kitsu","51014"),("anidb","19881")]{
            for number in [1,2,3]{
                let urls=mapped_urls(&episode(provider,id,number),&sources,None).unwrap();
                assert_eq!(urls[0].as_str(),format!("{API}/search/tvdb/473642?type=episode&season=1&number={number}&numbering=tvdb"));
                assert_eq!(urls[1].as_str(),format!("{API}/search/tmdb/313346?type=episode&season=1&number={number}&numbering=tmdb"));
            }
        }
        assert_eq!(mapped_urls(&episode("anilist","207330",1),&sources,None).err().unwrap().code,MISSING);
    }
    #[test]
    fn absent_anizip_uses_verified_regular_episode_lookup_and_not_guessed_coordinates(){
        use super::super::{anime_episode_missing, mapped_anime_urls, resolve_candidates};
        use serde_json::json;
        let identity=episode("anilist","207329",3);
        // Snapshot of the public AniZip exact-title result on 2026-12-27:
        // no provider title/episode mapping yet, despite external catalogues.
        let absent=json!({"mappings":{"anilist_id":207329,"mal_id":63431,"type":"TV","anidb_id":null,
            "thetvdb_id":null,"themoviedb_id":null,"imdb_id":null},"episodes":{}});
        assert!(anime_episode_missing(&identity,&absent));
        assert_eq!(mapped_anime_urls(&identity,&absent).err(),Some("refract-anime-mapping"));
        let wrong=json!({"mappings":{"anilist_id":42,"type":"TV"},"episodes":{}});
        assert!(!anime_episode_missing(&identity,&wrong));
        for malformed in [
            json!({"mappings":{"anilist_id":207329,"type":"MOVIE"},"episodes":{}}),
            json!({"mappings":{"anilist_id":207329},"episodes":{}}),
            json!({"mappings":{"anilist_id":207329,"type":"TV"},"episodes":null}),
            json!({"mappings":{"anilist_id":207329,"type":"TV"},"episodes":{"1":"malformed"}}),
            json!({"mappings":{"anilist_id":207329,"type":"TV","thetvdb_id":999},"episodes":{}}),
            json!({"mappings":{"anilist_id":207329,"type":"TV","anidb_id":"malformed"},"episodes":{}}),
        ]{ assert!(!anime_episode_missing(&identity,&malformed)); }
        let contradictory=json!({"mappings":{"anilist_id":207329,"type":"TV"},"episodes":{"3":{"episode":4,"tvdbId":123}}});
        assert!(!anime_episode_missing(&identity,&contradictory));
        let sources=Sources::parse(FRIBB,XML.as_bytes().to_vec()).unwrap();
        assert_eq!(mapped_urls(&identity,&sources,Some(99999)).err().unwrap().code,AMBIGUOUS);
        let urls=mapped_urls(&identity,&sources,None).unwrap();
        let mut calls=Vec::new();
        let matched=resolve_candidates(&identity,urls, |url|{
            calls.push(url.as_str().to_owned());
            Ok(if calls.len()==1 {json!({"data":[]})}
                else {json!({"data":[{"type":"episode","show":{"ids":{"refract":"fixture-show"}},"episode":{"season":2,"number":8}}]})})
        }).unwrap();
        assert_eq!(calls.len(),2);
        // The API's returned canonical numbering, not the local entry coordinate,
        // is the eventual history-write target.
        assert_eq!((matched.season,matched.number),(Some(2),Some(8)));
    }
    #[test]
    fn rejects_exceptions_overlapping_entries_and_missing_seasons(){
        for xml in [
            XML.replace("/></anime-list>","><mapping-list/></anime></anime-list>"),
            XML.replace("</anime-list>",r#"<anime anidbid="5" tvdbid="473642" defaulttvdbseason="1" tmdbtv="313346" tmdbseason="1"/></anime-list>"#),
            XML.replace("defaulttvdbseason=\"1\"","defaulttvdbseason=\"a\"").replace("tmdbseason=\"1\"","tmdbseason=\"\""),
        ]{
            let sources=Sources::parse(FRIBB,xml.into_bytes()).unwrap();
            assert!(mapped_urls(&episode("mal","63431",1),&sources,None).is_err());
        }
        let duplicated=br#"[{"type":"TV","anidb_id":19881,"mal_id":63431},{"type":"TV","anidb_id":9,"mal_id":63431}]"#;
        let sources=Sources::parse(duplicated,XML.as_bytes().to_vec()).unwrap();
        assert_eq!(mapped_urls(&episode("mal","63431",1),&sources,None).err().unwrap().code,AMBIGUOUS);
        let shifted=Sources::parse(FRIBB,XML.replace("episodeoffset=\"\"","episodeoffset=\"12\"").into_bytes()).unwrap();
        assert!(mapped_urls(&episode("mal","63431",2),&shifted,None).unwrap()[0].query().unwrap().contains("number=14"));
    }
}
