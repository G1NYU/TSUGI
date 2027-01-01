//! Parent-side validation of the closed authored worker receipt. This is not a
//! production web transport or a live source admission mechanism.
use crate::read_aidoku::{AidokuAction, reviewed_fixture_wasm};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
const INVALID: &str = "Aidoku authored worker reply was refused.";
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Series {
    key: String,
    title: String,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Chapter {
    key: String,
    number: f32,
    date_uploaded: i64,
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Receipt {
    source: String,
    wasm_sha256: String,
    provider_requests: u32,
    authored_requests: u32,
    bad_input_rid_refused: bool,
    unlisted_or_excluded_chapter_refused: bool,
    page_slots: Vec<String>,
    partial: u32,
    date_calls: u32,
    guest_memory_bytes: u32,
    image_rid_checked: bool,
    batch: u32,
    rate: Option<[u32; 3]>,
    defaults_read: u32,
    catalogue: Vec<Series>,
    details: Series,
    chapters: Vec<Chapter>,
    selected_image_slot: Option<String>,
}
/// Native-owned fixture session only; no URL in the parent result, caller may
/// never use this as a source-network grant. Selected slot is a string binding.
pub struct FixtureRead {
    receipt: Receipt,
    session: Option<String>,
}
impl FixtureRead {
    pub fn from_receipt(source: &str, version: u32, bytes: &[u8]) -> Result<Self, &'static str> {
        if bytes.len() > 256 * 1024 {
            return Err(INVALID);
        }
        let r: Receipt = serde_json::from_slice(bytes).map_err(|_| INVALID)?;
        let (series, chapter, selected) = match (source, version) {
            ("en.atsumaru", 5) => ("fixture-series", "fixture-chapter", false),
            ("en.baetoon", 1) => ("fixture-series", "fixture-chapter", true),
            ("en.mangak", 2) => ("/fixture-series", "/fixture-series/fixture-chapter", true),
            _ => return Err(INVALID),
        };
        let expected = Series {
            key: series.into(),
            title: "Original sample".into(),
        };
        if r.source != source
            || reviewed_fixture_wasm(source, version) != Some(r.wasm_sha256.as_str())
            || r.provider_requests != 0
            || !(1..=12).contains(&r.authored_requests)
            || !r.bad_input_rid_refused
            || !r.unlisted_or_excluded_chapter_refused
            || r.page_slots != ["slot-0", "slot-1", "slot-2"]
            || r.guest_memory_bytes > 32 * 1024 * 1024
            || r.partial > 1
            || r.date_calls > 1
            || r.batch > 1
            || r.defaults_read > 64
            || r.rate.is_some_and(|x| x != [10, 1, 0])
            || r.catalogue != [expected.clone()]
            || r.details != expected
            || r.chapters.len() != 1
            || r.chapters[0].key != chapter
            || r.chapters[0].number != 1.0
            || r.chapters[0].date_uploaded != 1704067200
            || r.image_rid_checked != selected
            || r.selected_image_slot.as_deref() != selected.then_some("slot-1")
        {
            return Err(INVALID);
        }
        Ok(Self {
            receipt: r,
            session: None,
        })
    }
    pub fn execute(&mut self, action: AidokuAction) -> Result<Value, &'static str> {
        let r = &self.receipt;
        match action {
            AidokuAction::Catalogue { source, query }
                if source == r.source && query == "sample" =>
            {
                Ok(json!({"engine":"aidoku","fixtureOnly":true,"items":r.catalogue}))
            }
            AidokuAction::Details { source, series }
                if source == r.source && series == r.details.key =>
            {
                Ok(json!({"engine":"aidoku","fixtureOnly":true,"details":r.details}))
            }
            AidokuAction::Chapters { source, series }
                if source == r.source && series == r.details.key =>
            {
                Ok(json!({"engine":"aidoku","fixtureOnly":true,"items":r.chapters}))
            }
            AidokuAction::OpenChapter {
                source,
                series,
                chapter,
            } if source == r.source && series == r.details.key && chapter == r.chapters[0].key => {
                let mut bytes = [0u8; 16];
                getrandom::fill(&mut bytes).map_err(|_| INVALID)?;
                let nonce = bytes.iter().map(|b| format!("{b:02x}")).collect::<String>();
                self.session = Some(nonce.clone());
                Ok(
                    json!({"engine":"aidoku","fixtureOnly":true,"session":nonce,"pageCount":r.page_slots.len(),"imageRequestChecked":r.image_rid_checked}),
                )
            }
            AidokuAction::Page { session, index }
                if self.session.as_deref() == Some(&session)
                    && r.image_rid_checked
                    && index == 1 =>
            {
                Ok(
                    json!({"engine":"aidoku","fixtureOnly":true,"session":session,"index":index,"slot":r.selected_image_slot,"decoded":false}),
                )
            }
            AidokuAction::Close { session } if self.session.as_deref() == Some(&session) => {
                self.session = None;
                Ok(json!({"engine":"aidoku","fixtureOnly":true,"closed":true}))
            }
            _ => Err(INVALID),
        }
    }
}
