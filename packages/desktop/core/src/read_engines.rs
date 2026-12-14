//! Qualified Reader requests. Existing Suwayomi database and session
//! identities remain unchanged; unavailable engines cannot fall through.
use crate::bridge::ReadAction;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ReaderEngine { Suwayomi, KotatsuRedo, Kaisoku }

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case", deny_unknown_fields)]
pub enum ReaderIdentity {
    Source { engine: ReaderEngine, id: String },
    Manga { engine: ReaderEngine, id: String },
    Chapter { engine: ReaderEngine, id: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum IdentityKind { Source, Manga, Chapter }

const NOT_IMPLEMENTED: &str = "The selected Reader engine is not available in this build.";
const INVALID_ID: &str = "Invalid Reader identity.";
const WRONG_KIND: &str = "Reader identity has the wrong type.";

fn require_suwayomi(engine: ReaderEngine) -> Result<(), &'static str> {
    match engine {
        ReaderEngine::Suwayomi => Ok(()),
        ReaderEngine::KotatsuRedo | ReaderEngine::Kaisoku => Err(NOT_IMPLEMENTED),
    }
}

impl ReaderIdentity {
    fn legacy_id(self, expected: IdentityKind) -> Result<String, &'static str> {
        let (engine, id, actual) = match self {
            Self::Source { engine, id } => (engine, id, IdentityKind::Source),
            Self::Manga { engine, id } => (engine, id, IdentityKind::Manga),
            Self::Chapter { engine, id } => (engine, id, IdentityKind::Chapter),
        };
        if actual != expected { return Err(WRONG_KIND); }
        require_suwayomi(engine)?;
        if id.len() > 20 { return Err(INVALID_ID); }
        match actual {
            IdentityKind::Source => {
                let value = id.parse::<i64>().map_err(|_| INVALID_ID)?;
                if value.to_string() != id { return Err(INVALID_ID); }
            }
            IdentityKind::Manga | IdentityKind::Chapter => {
                let value = id.parse::<i32>().map_err(|_| INVALID_ID)?;
                if value <= 0 || value.to_string() != id { return Err(INVALID_ID); }
            }
        }
        Ok(id)
    }
    fn source(self) -> Result<String, &'static str> {
        self.legacy_id(IdentityKind::Source)
    }
    fn manga(self) -> Result<i32, &'static str> {
        self.legacy_id(IdentityKind::Manga)?.parse().map_err(|_| INVALID_ID)
    }
    fn chapter(self) -> Result<i32, &'static str> {
        self.legacy_id(IdentityKind::Chapter)?.parse().map_err(|_| INVALID_ID)
    }
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EngineCatalogueMode { Popular, Latest, Search }

impl EngineCatalogueMode {
    fn as_str(self) -> &'static str {
        match self { Self::Popular => "popular", Self::Latest => "latest", Self::Search => "search" }
    }
}

/// Explicit operations only; never wrap arbitrary actions, URLs or installation authority.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum EngineReadRequest {
    Capabilities {},
    Sources { engine: ReaderEngine },
    SourceInventory { engine: ReaderEngine },
    Catalogue { source: ReaderIdentity, page: u32, mode: EngineCatalogueMode, query: Option<String> },
    Manga { manga: ReaderIdentity },
    Cover { manga: ReaderIdentity },
    SetLibrary { manga: ReaderIdentity, in_library: bool },
    Chapter { chapter: ReaderIdentity },
    CloseChapter { chapter: ReaderIdentity, session: String },
    Page { chapter: ReaderIdentity, index: usize },
    Progress { chapter: ReaderIdentity, session: String, index: usize, finished: bool },
}

/// Implemented operations, not runtime readiness; existing status/setup remains authoritative.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineCapabilities {
    engine: ReaderEngine,
    implemented: bool,
    browse: bool,
    read: bool,
    library: bool,
}

fn capabilities(engine: ReaderEngine) -> EngineCapabilities {
    let implemented = engine == ReaderEngine::Suwayomi;
    EngineCapabilities { engine, implemented, browse: implemented, read: implemented, library: implemented }
}

// Common source inventory for engine-aware callers. Suwayomi already validates
// and bounds its two-pass inventory; project it into the common shape without
// carrying arbitrary backend response fields or rounding source identifiers.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineSource {
    identity: ReaderIdentity,
    name: String,
    lang: String,
    display_name: Option<String>,
    supports_latest: bool,
    is_configurable: Option<bool>,
    content_warning: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineSourceInventory {
    engine: ReaderEngine,
    nodes: Vec<EngineSource>,
    total_count: u64,
    complete: bool,
}

const INVALID_INVENTORY: &str = "Invalid Reader engine source inventory.";

fn inventory_text(value: &serde_json::Value, limit: usize) -> Result<String, &'static str> {
    value.as_str().filter(|text| text.len() <= limit * 4
        && text.chars().count() <= limit && !text.chars().any(char::is_control))
        .map(str::to_owned).ok_or(INVALID_INVENTORY)
}

pub fn project_suwayomi_inventory(value: serde_json::Value) -> Result<serde_json::Value, &'static str> {
    let count = value["totalCount"].as_u64().filter(|count| *count <= 1000).ok_or(INVALID_INVENTORY)?;
    if value["complete"] != true { return Err(INVALID_INVENTORY); }
    let rows = value["nodes"].as_array().filter(|rows| rows.len() as u64 <= count).ok_or(INVALID_INVENTORY)?;
    let mut ids = std::collections::BTreeSet::new();
    let mut nodes = Vec::with_capacity(rows.len());
    for row in rows {
        let id = row["id"].as_str().ok_or(INVALID_INVENTORY)?.to_owned();
        let identity = ReaderIdentity::Source { engine: ReaderEngine::Suwayomi, id };
        let canonical = identity.clone().source().map_err(|_| INVALID_INVENTORY)?;
        if !ids.insert(canonical) { return Err(INVALID_INVENTORY); }
        let name = inventory_text(&row["name"], 500)?;
        let lang = inventory_text(&row["lang"], 64)?;
        let display_name = match row.get("displayName").filter(|v| !v.is_null()) {
            Some(value) => Some(inventory_text(value, 500)?),
            None => None,
        };
        let supports_latest = row["supportsLatest"].as_bool().ok_or(INVALID_INVENTORY)?;
        let is_configurable = match row.get("isConfigurable").filter(|v| !v.is_null()) {
            Some(value) => Some(value.as_bool().ok_or(INVALID_INVENTORY)?),
            None => None,
        };
        let content_warning = row["contentWarning"].as_str()
            .filter(|value| matches!(*value, "SAFE" | "MIXED" | "NSFW")).map(str::to_owned);
        nodes.push(EngineSource { identity, name, lang, display_name, supports_latest, is_configurable, content_warning });
    }
    serde_json::to_value(EngineSourceInventory { engine: ReaderEngine::Suwayomi, nodes,
        total_count: count, complete: true }).map_err(|_| INVALID_INVENTORY)
}

#[derive(Debug)]
pub enum EngineRoute {
    Capabilities(Vec<EngineCapabilities>),
    Suwayomi(ReadAction),
}

impl EngineReadRequest {
    pub fn route(self) -> Result<EngineRoute, &'static str> {
        let action = match self {
            Self::Capabilities {} => return Ok(EngineRoute::Capabilities(
                [ReaderEngine::Suwayomi, ReaderEngine::KotatsuRedo, ReaderEngine::Kaisoku]
                    .into_iter().map(capabilities).collect(),
            )),
            Self::Sources { engine } => { require_suwayomi(engine)?; ReadAction::Sources }
            Self::SourceInventory { engine } => { require_suwayomi(engine)?; ReadAction::SourceInventory }
            Self::Catalogue { source, page, mode, query } => ReadAction::Catalogue {
                source: source.source()?, page, mode: mode.as_str().to_owned(), query,
            },
            Self::Manga { manga } => ReadAction::Manga { id: manga.manga()? },
            Self::Cover { manga } => ReadAction::Cover { id: manga.manga()? },
            Self::SetLibrary { manga, in_library } => ReadAction::SetLibrary { id: manga.manga()?, in_library },
            Self::Chapter { chapter } => ReadAction::Chapter { id: chapter.chapter()? },
            Self::CloseChapter { chapter, session } => ReadAction::CloseChapter { chapter_id: chapter.chapter()?, session },
            Self::Page { chapter, index } => ReadAction::Page { chapter_id: chapter.chapter()?, index },
            Self::Progress { chapter, session, index, finished } => ReadAction::Progress {
                chapter_id: chapter.chapter()?, session, index, finished,
            },
        };
        Ok(EngineRoute::Suwayomi(action))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn identity(kind: &str, engine: &str, id: &str) -> Value {
        json!({"kind":kind,"engine":engine,"id":id})
    }
    fn route(request: Value) -> Result<EngineRoute, &'static str> {
        let wire: ReadAction = serde_json::from_value(json!({"kind":"engine-read","request":request})).unwrap();
        match wire { ReadAction::EngineRead { request } => request.route(), _ => panic!("engine-read was not decoded") }
    }

    #[test]
    fn exact_signed_source_ids_and_local_source() {
        for id in ["9007199254740993", "-9223372036854775808", "9223372036854775807", "0"] {
            assert!(matches!(route(json!({"kind":"catalogue","source":identity("source","suwayomi",id),"page":3,"mode":"search","query":"original fixture"})).unwrap(),
                EngineRoute::Suwayomi(ReadAction::Catalogue{source,page:3,mode,query:Some(query)}) if source==id && mode=="search" && query=="original fixture"));
        }
        for id in ["+1","01","-0","9223372036854775808","-9223372036854775809"," 42","https://example.invalid",""] {
            assert_eq!(route(json!({"kind":"catalogue","source":identity("source","suwayomi",id),"page":1,"mode":"popular"})).unwrap_err(),INVALID_ID);
        }
    }

    #[test]
    fn legacy_operations_preserve_database_ids_and_sessions() {
        let manga=identity("manga","suwayomi","2147483647");
        let chapter=identity("chapter","suwayomi","71");
        assert!(matches!(route(json!({"kind":"sources","engine":"suwayomi"})).unwrap(),EngineRoute::Suwayomi(ReadAction::Sources)));
        assert!(matches!(route(json!({"kind":"source-inventory","engine":"suwayomi"})).unwrap(),EngineRoute::Suwayomi(ReadAction::SourceInventory)));
        assert!(matches!(route(json!({"kind":"manga","manga":manga.clone()})).unwrap(),EngineRoute::Suwayomi(ReadAction::Manga{id:2147483647})));
        assert!(matches!(route(json!({"kind":"cover","manga":manga.clone()})).unwrap(),EngineRoute::Suwayomi(ReadAction::Cover{id:2147483647})));
        assert!(matches!(route(json!({"kind":"set-library","manga":manga,"inLibrary":true})).unwrap(),EngineRoute::Suwayomi(ReadAction::SetLibrary{id:2147483647,in_library:true})));
        assert!(matches!(route(json!({"kind":"chapter","chapter":chapter.clone()})).unwrap(),EngineRoute::Suwayomi(ReadAction::Chapter{id:71})));
        assert!(matches!(route(json!({"kind":"page","chapter":chapter.clone(),"index":4})).unwrap(),EngineRoute::Suwayomi(ReadAction::Page{chapter_id:71,index:4})));
        assert!(matches!(route(json!({"kind":"progress","chapter":chapter.clone(),"session":"chapter-9","index":4,"finished":false})).unwrap(),
            EngineRoute::Suwayomi(ReadAction::Progress{chapter_id:71,session,index:4,finished:false}) if session=="chapter-9"));
        assert!(matches!(route(json!({"kind":"close-chapter","chapter":chapter,"session":"chapter-9"})).unwrap(),
            EngineRoute::Suwayomi(ReadAction::CloseChapter{chapter_id:71,session}) if session=="chapter-9"));
        let legacy: ReadAction=serde_json::from_value(json!({"kind":"manga","id":71})).unwrap();
        assert!(matches!(legacy,ReadAction::Manga{id:71}));
    }

    #[test]
    fn foreign_engine_ids_never_fall_through() {
        for engine in ["kotatsu-redo","kaisoku"] {
            let source=identity("source",engine,"71");
            let manga=identity("manga",engine,"71");
            let chapter=identity("chapter",engine,"71");
            for request in [
                json!({"kind":"sources","engine":engine}),
                json!({"kind":"source-inventory","engine":engine}),
                json!({"kind":"catalogue","source":source,"page":1,"mode":"popular"}),
                json!({"kind":"manga","manga":manga.clone()}),
                json!({"kind":"cover","manga":manga.clone()}),
                json!({"kind":"set-library","manga":manga,"inLibrary":true}),
                json!({"kind":"chapter","chapter":chapter.clone()}),
                json!({"kind":"page","chapter":chapter.clone(),"index":0}),
                json!({"kind":"progress","chapter":chapter.clone(),"session":"chapter-1","index":0,"finished":true}),
                json!({"kind":"close-chapter","chapter":chapter,"session":"chapter-1"}),
            ] { assert_eq!(route(request).unwrap_err(),NOT_IMPLEMENTED); }
        }
    }

    #[test]
    fn kinds_and_database_ranges_are_enforced() {
        assert_eq!(route(json!({"kind":"manga","manga":identity("chapter","suwayomi","71")})).unwrap_err(),WRONG_KIND);
        assert_eq!(route(json!({"kind":"chapter","chapter":identity("source","suwayomi","71")})).unwrap_err(),WRONG_KIND);
        for id in ["0","-1","2147483648","9007199254740993","00071","71.0"] {
            assert_eq!(route(json!({"kind":"manga","manga":identity("manga","suwayomi",id)})).unwrap_err(),INVALID_ID);
            assert_eq!(route(json!({"kind":"chapter","chapter":identity("chapter","suwayomi",id)})).unwrap_err(),INVALID_ID);
        }
    }

    #[test]
    fn wire_rejects_unknown_engines_operations_and_authority() {
        for request in [
            json!({"kind":"sources","engine":"aidoku"}),
            json!({"kind":"sources","engine":"suwayomi","url":"https://example.invalid"}),
            json!({"kind":"manga","manga":{"kind":"manga","engine":"suwayomi","id":71}}),
            json!({"kind":"manga","manga":{"kind":"manga","engine":"suwayomi","id":"71","url":"file:///fixture"}}),
            json!({"kind":"install-extension","package":"example"}),
            json!({"kind":"engine-read","request":{"kind":"sources","engine":"suwayomi"}}),
            json!({"kind":"catalogue","source":identity("source","suwayomi","71"),"page":1,"mode":"arbitrary"}),
        ] { assert!(serde_json::from_value::<ReadAction>(json!({"kind":"engine-read","request":request})).is_err()); }
    }

    #[test]
    fn qualified_inventory_keeps_declared_language_and_signed_ids() {
        let raw = json!({"totalCount":6,"complete":true,"nodes":[
            {"id":"-9223372036854775808","name":"Fixture French","lang":"fr","supportsLatest":true,"isConfigurable":false,"contentWarning":"MIXED","displayName":"Fixture French (FR)","private":"not a public field"},
            {"id":"9007199254740993","name":"Fixture Portuguese","lang":"pt-BR","supportsLatest":false,"contentWarning":"FUTURE"},
            {"id":"9223372036854775807","name":"Fixture multilingual","lang":"all","supportsLatest":true},
            {"id":"0","name":"Fixture local","lang":"","supportsLatest":false}
        ]});
        let projected = project_suwayomi_inventory(raw).unwrap();
        assert_eq!(projected["engine"],"suwayomi");
        assert_eq!(projected["totalCount"],6);
        assert_eq!(projected["complete"],true);
        let rows = projected["nodes"].as_array().unwrap();
        assert_eq!(rows.len(),4);
        for (row, (id, lang)) in rows.iter().zip([
            ("-9223372036854775808","fr"),("9007199254740993","pt-BR"),
            ("9223372036854775807","all"),("0","")
        ]) {
            assert_eq!(row["identity"], identity("source","suwayomi",id));
            assert_eq!(row["lang"],lang);
            assert!(row.get("id").is_none());
            assert!(row.get("private").is_none());
        }
        assert_eq!(rows[0]["contentWarning"],"MIXED");
        assert!(rows[1]["contentWarning"].is_null());
        assert_eq!(rows[0]["isConfigurable"],false);
        assert!(rows[1]["isConfigurable"].is_null());
    }

    #[test]
    fn malformed_or_duplicate_source_inventory_is_not_partially_accepted() {
        let row = json!({"id":"71","name":"Fixture","lang":"tr","supportsLatest":true});
        for raw in [
            json!({"totalCount":1,"complete":false,"nodes":[row.clone()]}),
            json!({"totalCount":1,"complete":true,"nodes":[row.clone(),row.clone()]}),
            json!({"totalCount":2,"complete":true,"nodes":[row.clone(),row.clone()]}),
            json!({"totalCount":1001,"complete":true,"nodes":[]}),
            json!({"totalCount":1,"complete":true,"nodes":[{"id":71,"name":"Fixture","lang":"tr","supportsLatest":true}]}),
            json!({"totalCount":1,"complete":true,"nodes":[{"id":"71","name":"Fixture","lang":null,"supportsLatest":true}]})
        ] {
            assert_eq!(project_suwayomi_inventory(raw).unwrap_err(),INVALID_INVENTORY);
        }
    }

    #[test]
    fn capabilities_do_not_claim_unimplemented_engines() {
        let EngineRoute::Capabilities(rows)=route(json!({"kind":"capabilities"})).unwrap() else { panic!("expected capabilities"); };
        assert_eq!(serde_json::to_value(rows).unwrap(),json!([
            {"engine":"suwayomi","implemented":true,"browse":true,"read":true,"library":true},
            {"engine":"kotatsu-redo","implemented":false,"browse":false,"read":false,"library":false},
            {"engine":"kaisoku","implemented":false,"browse":false,"read":false,"library":false}
        ]));
    }
}
