//! Direct, account-bound Reader tracker delivery and Windows queue actor.
//! Explicit opt-in only: no credential extraction from Suwayomi, title guessing
//! or live provider writes in tests. The Reader actor serializes deliveries
//! and persists exact account/binding revisions.
#[cfg(windows)]
#[path = "read_tracker_queue.rs"]
mod queue;
#[cfg(windows)]
pub use queue::{TrackerActor, provider_from_id};
#[cfg(windows)]
pub(crate) use queue::crypt as reader_secret_crypt;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    io::Read,
    sync::{Arc, Mutex},
    time::Duration,
};
type Result<T> = std::result::Result<T, &'static str>;
const MAX_REPLY: usize = 512 * 1024;
const MAX_CHAPTER: u32 = 1_000_000;
const MAL: &str = "https://api.myanimelist.net/v2";
const AL: &str = "https://graphql.anilist.co";
const AL_IDENTITY: &str = "query { Viewer { id } }";
const AL_LOOKUP: &str = "query ($user: Int!, $media: Int!) { Viewer { id } MediaList(userId: $user, mediaId: $media, type: MANGA) { id userId mediaId progress media { id type } } }";
const AL_WRITE: &str = "mutation ($entry: Int!, $progress: Int!) { SaveMediaListEntry(id: $entry, progress: $progress) { id progress } }";

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider { Mal, Anilist }
fn id(value: u32) -> bool { value > 0 && value <= i32::MAX as u32 }
fn nonzero(bytes: &[u8]) -> bool { bytes.iter().any(|b| *b != 0) }
fn valid_chapter(value: u32) -> bool { value > 0 && value <= MAX_CHAPTER }
fn token_valid(value: &str) -> bool {
    !value.is_empty() && value.len() <= 8192
        && value.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~' | b'+' | b'/' | b'='))
}
fn read_id(value: &Value) -> Result<u32> {
    value.as_u64().and_then(|n| u32::try_from(n).ok()).filter(|n| id(*n)).ok_or("tracker-response")
}
fn read_progress(value: &Value) -> Result<u32> {
    value.as_u64().and_then(|n| u32::try_from(n).ok()).filter(|n| *n <= MAX_CHAPTER).ok_or("tracker-response")
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Account {
    provider: Provider,
    id: u32,
    revision: [u8; 16],
}
impl Account {
    fn valid(&self) -> bool { id(self.id) && nonzero(&self.revision) }
}

/// Persist only after an explicit native match review. The two revisions
/// prevent reusing a job after reconnect or unbind/rebind, even for same IDs.
/// This contains no access token and is not a renderer-provided authority.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Binding {
    account: Account,
    manga: [u8; 32],
    remote_id: u32,
    entry_id: Option<u32>,
    revision: [u8; 16],
}
impl Binding {
    pub fn valid(&self) -> bool {
        self.account.valid() && id(self.remote_id) && nonzero(&self.manga) && nonzero(&self.revision)
            && match self.account.provider {
                Provider::Mal => self.entry_id.is_none(),
                Provider::Anilist => self.entry_id.is_some_and(id),
            }
    }
    pub fn account_id(&self) -> u32 { self.account.id }
    pub fn remote_id(&self) -> u32 { self.remote_id }
    pub fn provider(&self) -> Provider { self.account.provider }
}

/// Native-only connection, no Debug/Serialize or credential accessor.
/// Caller generates a fresh nonzero native revision on every connection.
/// A legitimate user OAuth access token is required, not a public client ID.
pub struct Connection {
    account: Account,
    token: String,
}
enum Method { Get, Post, Put }
struct Wire {
    method: Method,
    url: String,
    content_type: &'static str,
    body: String,
}
impl Wire {
    fn get(url: String) -> Self { Self { method: Method::Get, url, content_type: "", body: String::new() } }
    fn graphql(query: &'static str, variables: Value) -> Self {
        Self { method: Method::Post, url: AL.into(), content_type: "application/json",
            body: json!({"query":query, "variables":variables}).to_string() }
    }
    fn identity(provider: Provider) -> Self {
        match provider {
            Provider::Mal => Self::get(format!("{MAL}/users/@me")),
            Provider::Anilist => Self::graphql(AL_IDENTITY, json!({})),
        }
    }
    fn lookup(account: &Account, media: u32) -> Self {
        match account.provider {
            Provider::Mal => Self::get(format!("{MAL}/manga/{media}?fields=my_list_status")),
            Provider::Anilist => Self::graphql(AL_LOOKUP, json!({"user":account.id,"media":media})),
        }
    }
    fn write(binding: &Binding, progress: u32) -> Result<Self> {
        if !binding.valid() || !valid_chapter(progress) { return Err("tracker-scope"); }
        match binding.account.provider {
            Provider::Mal => Ok(Self { method: Method::Put,
                url: format!("{MAL}/manga/{}/my_list_status", binding.remote_id),
                content_type: "application/x-www-form-urlencoded",
                body: format!("num_chapters_read={progress}") }),
            Provider::Anilist => Ok(Self::graphql(AL_WRITE,
                json!({"entry":binding.entry_id.ok_or("tracker-scope")?,"progress":progress}))),
        }
    }
}
fn send(wire: &Wire, token: &str) -> Result<Value> {
    // Requests can only be constructed from the fixed provider operations
    // above. No redirects, proxies, URL credentials, cookie or caller header.
    let agent: ureq::Agent = ureq::Agent::config_builder().https_only(true).proxy(None)
        .max_redirects(0).max_idle_connections(0).http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(12))).build().into();
    let bearer = format!("Bearer {token}");
    let response = match wire.method {
        Method::Get => agent.get(wire.url.as_str()).header("Accept","application/json")
            .header("Authorization",bearer.as_str()).call(),
        Method::Post => agent.post(wire.url.as_str()).header("Accept","application/json")
            .header("Authorization",bearer.as_str()).header("Content-Type",wire.content_type)
            .send(wire.body.as_str()),
        Method::Put => agent.put(wire.url.as_str()).header("Accept","application/json")
            .header("Authorization",bearer.as_str()).header("Content-Type",wire.content_type)
            .send(wire.body.as_str()),
    }.map_err(|_| "tracker-network")?;
    match response.status().as_u16() {
        200..=299 => (),
        401 | 403 => return Err("tracker-auth"),
        404 => return Err("tracker-remote-missing"),
        429 => return Err("tracker-rate"),
        500..=599 => return Err("tracker-network"),
        _ => return Err("tracker-request"),
    }
    let mut bytes = Vec::new();
    response.into_body().into_reader().take((MAX_REPLY + 1) as u64).read_to_end(&mut bytes)
        .map_err(|_| "tracker-network")?;
    if bytes.len() > MAX_REPLY { return Err("tracker-response"); }
    serde_json::from_slice(&bytes).map_err(|_| "tracker-response")
}
type Sender<'a> = dyn FnMut(&Wire, &str) -> Result<Value> + 'a;
fn graphql(value: &Value) -> Result<&Value> {
    if value.get("errors").is_some_and(|errors| !errors.as_array().is_some_and(Vec::is_empty)) {
        return Err("tracker-response");
    }
    value.get("data").filter(|data| data.is_object()).ok_or("tracker-response")
}
fn identity(provider: Provider, value: &Value) -> Result<u32> {
    match provider {
        Provider::Mal => read_id(&value["id"]),
        Provider::Anilist => read_id(&graphql(value)?["Viewer"]["id"]),
    }
}
struct Entry { id: Option<u32>, progress: u32 }
fn entry(account: &Account, media: u32, value: &Value) -> Result<Entry> {
    match account.provider {
        Provider::Mal => {
            if read_id(&value["id"])? != media { return Err("tracker-scope"); }
            let status = value.get("my_list_status").filter(|v| !v.is_null()).ok_or("tracker-remote-missing")?;
            Ok(Entry { id: None, progress: read_progress(&status["num_chapters_read"])? })
        }
        Provider::Anilist => {
            let data = graphql(value)?;
            if read_id(&data["Viewer"]["id"])? != account.id { return Err("tracker-scope"); }
            let row = data.get("MediaList").filter(|v| !v.is_null()).ok_or("tracker-remote-missing")?;
            if read_id(&row["userId"])? != account.id || read_id(&row["mediaId"])? != media
                || read_id(&row["media"]["id"])? != media || row["media"]["type"] != "MANGA" {
                return Err("tracker-scope");
            }
            Ok(Entry { id: Some(read_id(&row["id"])?), progress: read_progress(&row["progress"])? })
        }
    }
}
impl Connection {
    pub fn verify(provider: Provider, token: String, revision: [u8; 16]) -> Result<Self> {
        Self::verify_with(provider, token, revision, &mut send)
    }
    fn verify_with(provider: Provider, token: String, revision: [u8; 16], transport: &mut Sender<'_>) -> Result<Self> {
        if !token_valid(&token) || !nonzero(&revision) { return Err("tracker-auth"); }
        let account = Account { provider, id: identity(provider, &transport(&Wire::identity(provider), &token)?)?, revision };
        Ok(Self { account, token })
    }
    pub fn account_id(&self) -> u32 { self.account.id }
    fn verify_account(&self, transport: &mut Sender<'_>) -> Result<()> {
        if identity(self.account.provider, &transport(&Wire::identity(self.account.provider), &self.token)?)? != self.account.id {
            return Err("tracker-scope");
        }
        Ok(())
    }
    fn lookup(&self, media: u32, transport: &mut Sender<'_>) -> Result<Entry> {
        if !id(media) { return Err("tracker-scope"); }
        entry(&self.account, media, &transport(&Wire::lookup(&self.account, media), &self.token)?)
    }
    /// Explicitly reviewed media ID only. Never create a provider list entry.
    pub fn review_binding(&self, manga: [u8; 32], remote_id: u32, revision: [u8; 16]) -> Result<Binding> {
        self.review_with(manga, remote_id, revision, &mut send)
    }
    fn review_with(&self, manga: [u8; 32], remote_id: u32, revision: [u8; 16], transport: &mut Sender<'_>) -> Result<Binding> {
        if !id(remote_id) || !nonzero(&manga) || !nonzero(&revision) { return Err("tracker-scope"); }
        self.verify_account(transport)?;
        let entry = self.lookup(remote_id, transport)?;
        let binding = Binding { account: self.account.clone(), manga, remote_id, entry_id: entry.id, revision };
        if !binding.valid() { return Err("tracker-scope"); }
        Ok(binding)
    }
}

#[cfg(all(windows,feature="native-reader"))]
const AL_NATIVE_SEARCH:&str="query ($search: String!) { Page(page: 1, perPage: 20) { media(search: $search, type: MANGA) { id type title { romaji english native } chapters } } }";
#[cfg(all(windows,feature="native-reader"))]
const AL_NATIVE_MATCH:&str="query ($user: Int!, $media: Int!) { Viewer { id } MediaList(userId: $user, mediaId: $media, type: MANGA) { id userId mediaId progress media { id type title { romaji english native } chapters } } }";
#[cfg(all(windows,feature="native-reader"))]
pub(super) struct NativeRemoteMatch { pub(super) remote_id:u32,pub(super) account_id:u32,pub(super) title:String,pub(super) total:Option<u32>,pub(super) progress:u32 }
#[cfg(all(windows,feature="native-reader"))]
fn native_title(value:&Value,provider:Provider)->Result<String>{
    let t=match provider {
        Provider::Mal=>value["title"].as_str(),
        Provider::Anilist=>["english","romaji","native"].into_iter().find_map(|k|value["title"][k].as_str().filter(|s|!s.trim().is_empty())),
    }.filter(|s|!s.trim().is_empty()&&s.chars().count()<=500&&s.len()<=2000&&!s.chars().any(char::is_control)).ok_or("tracker-response")?;
    Ok(t.to_owned())
}
#[cfg(all(windows,feature="native-reader"))]
fn native_total(value:&Value,provider:Provider)->Result<Option<u32>>{
    let key=if provider==Provider::Mal{"num_chapters"}else{"chapters"};
    match value.get(key){
        None|Some(Value::Null)=>Ok(None),
        Some(v)=>{let n=read_progress(v)?;Ok((n>0).then_some(n))}
    }
}
#[cfg(all(windows,feature="native-reader"))]
impl Connection {
    pub(super) fn native_search(&self,query:&str)->Result<Value>{self.native_search_with(query,&mut send)}
    fn native_search_with(&self,query:&str,transport:&mut Sender<'_>)->Result<Value>{
        let q=query.trim();
        if q.is_empty()||q.chars().count()>200||q.len()>800||query.chars().any(char::is_control){return Err("Invalid tracker search.");}
        self.verify_account(transport)?;
        let wire=match self.account.provider{
            Provider::Mal=>{
                let mut url=url::Url::parse(&format!("{MAL}/manga")).map_err(|_|"tracker-scope")?;
                url.query_pairs_mut().append_pair("q",q).append_pair("limit","20").append_pair("fields","id,title,num_chapters");
                Wire::get(url.to_string())
            },
            Provider::Anilist=>Wire::graphql(AL_NATIVE_SEARCH,json!({"search":q})),
        };
        let response=transport(&wire,&self.token)?;
        let rows=match self.account.provider{
            Provider::Mal=>response["data"].as_array(),
            Provider::Anilist=>graphql(&response)?["Page"]["media"].as_array(),
        }.filter(|r|r.len()<=20).ok_or("tracker-response")?;
        let mut ids=std::collections::BTreeSet::new();let mut result=Vec::new();
        for row in rows{
            let media=if self.account.provider==Provider::Mal{&row["node"]}else{row};
            if self.account.provider==Provider::Anilist&&media["type"]!="MANGA"{return Err("tracker-scope")}
            let id=read_id(&media["id"])?;
            if !ids.insert(id){return Err("tracker-response")}
            result.push(json!({"remoteId":id.to_string(),"title":native_title(media,self.account.provider)?,
                "totalChapters":native_total(media,self.account.provider)?,"publishingType":null,"publishingStatus":null,"startDate":null}));
        }
        Ok(json!({"trackSearches":result}))
    }
    // Read-only existing-list-entry witness, not a provider mutation or an
    // inferred match by title. The caller separately asks for local link consent.
    pub(super) fn native_match(&self,remote:u32)->Result<NativeRemoteMatch>{self.native_match_with(remote,&mut send)}
    fn native_match_with(&self,remote:u32,transport:&mut Sender<'_>)->Result<NativeRemoteMatch>{
        if !id(remote){return Err("tracker-scope")}
        self.verify_account(transport)?;
        let wire=match self.account.provider {
            Provider::Mal=>Wire::get(format!("{MAL}/manga/{remote}?fields=my_list_status,num_chapters")),
            Provider::Anilist=>Wire::graphql(AL_NATIVE_MATCH,json!({"user":self.account.id,"media":remote})),
        };
        let response=transport(&wire,&self.token)?;
        let record=entry(&self.account,remote,&response)?;
        let media=if self.account.provider==Provider::Mal{&response}else{&graphql(&response)?["MediaList"]["media"]};
        Ok(NativeRemoteMatch{remote_id:remote,account_id:self.account.id,title:native_title(media,self.account.provider)?,
            total:native_total(media,self.account.provider)?,progress:record.progress})
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Phase { Lookup, Writing, Cancelled, Finished }
/// Actor owns the gate. A change before write prevents it. Once authorized,
/// an in-flight write cannot be undone; the actor must defer replacement of
/// the binding/connection until the bounded delivery has finished.
#[derive(Clone)]
pub struct Gate(Arc<Mutex<Phase>>);
impl Gate {
    pub fn cancel_before_write(&self) -> bool {
        let Ok(mut phase) = self.0.lock() else { return false; };
        match *phase {
            Phase::Lookup => { *phase = Phase::Cancelled; true }
            Phase::Cancelled | Phase::Finished => true,
            Phase::Writing => false,
        }
    }
    fn active(&self) -> bool { self.0.lock().is_ok_and(|phase| *phase == Phase::Lookup) }
    fn begin_write(&self) -> bool {
        let Ok(mut phase) = self.0.lock() else { return false; };
        if *phase != Phase::Lookup { return false; }
        *phase = Phase::Writing;
        true
    }
    fn finish(&self) { if let Ok(mut phase) = self.0.lock() { *phase = Phase::Finished; } }
}

/// A successful result means a fresh exact-account/entry read meets the
/// requested chapter; it does not assert that our mutation caused the change.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome { AlreadyCurrent, Verified }
pub struct Delivery {
    connection: Arc<Connection>,
    binding: Binding,
    chapter: u32,
    gate: Gate,
}
impl Delivery {
    pub fn new(connection: Arc<Connection>, binding: Binding, chapter: u32) -> Result<(Self, Gate)> {
        if !binding.valid() || binding.account != connection.account || !valid_chapter(chapter) {
            return Err("tracker-scope");
        }
        let gate = Gate(Arc::new(Mutex::new(Phase::Lookup)));
        Ok((Self { connection, binding, chapter, gate: gate.clone() }, gate))
    }
    pub fn binding(&self) -> &Binding { &self.binding }
    pub fn requested_chapter(&self) -> u32 { self.chapter }
    fn checked_entry(&self, transport: &mut Sender<'_>) -> Result<Entry> {
        self.connection.verify_account(transport)?;
        let entry = self.connection.lookup(self.binding.remote_id, transport)?;
        if entry.id != self.binding.entry_id { return Err("tracker-scope"); }
        Ok(entry)
    }
    /// Consume one delivery; no blind retry or mutation-only acknowledgment.
    /// Providers do not expose compare-and-swap progress updates. This
    /// serializes local authorization, not concurrent edits by other clients.
    pub fn run(self) -> Result<Outcome> { self.run_with(&mut send) }
    fn run_with(self, transport: &mut Sender<'_>) -> Result<Outcome> {
        let result = (|| {
            if !self.gate.active() { return Err("tracker-cancelled"); }
            let remote = self.checked_entry(transport)?;
            if !self.gate.active() { return Err("tracker-cancelled"); }
            if remote.progress >= self.chapter { return Ok(Outcome::AlreadyCurrent); }
            let request = Wire::write(&self.binding, self.chapter)?;
            if !self.gate.begin_write() { return Err("tracker-cancelled"); }
            // Even a failed/ambiguous response may have applied remotely.
            // Always read back, never reissue a mutation here.
            let write = transport(&request, &self.connection.token);
            let readback = self.checked_entry(transport);
            match readback {
                Ok(entry) if entry.progress >= self.chapter => Ok(Outcome::Verified),
                Ok(_) => Err(write.err().unwrap_or("tracker-unverified")),
                Err(error) => Err(error),
            }
        })();
        self.gate.finish();
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const TOKEN: &str = "fixture-only-token";
    fn connection(provider: Provider) -> Arc<Connection> {
        Arc::new(Connection::verify_with(provider, TOKEN.into(), [1;16], &mut |wire, token| {
            assert_eq!(token, TOKEN);
            assert_eq!(wire.url, if provider == Provider::Mal { format!("{MAL}/users/@me") } else { AL.to_owned() });
            Ok(account(provider, 7))
        }).unwrap())
    }
    fn account(provider: Provider, id: u32) -> Value {
        match provider { Provider::Mal => json!({"id":id}), Provider::Anilist => json!({"data":{"Viewer":{"id":id}}}) }
    }
    fn remote(provider: Provider, progress: u32) -> Value {
        match provider {
            Provider::Mal => json!({"id":42,"my_list_status":{"num_chapters_read":progress}}),
            Provider::Anilist => json!({"data":{"Viewer":{"id":7},"MediaList":{"id":99,"userId":7,"mediaId":42,
                "progress":progress,"media":{"id":42,"type":"MANGA"}}}}),
        }
    }
    fn binding(connection: &Connection) -> Binding {
        let provider = connection.account.provider;
        let mut calls = 0;
        connection.review_with([2;32], 42, [3;16], &mut |_, _| {
            calls += 1; Ok(if calls == 1 { account(provider, 7) } else { remote(provider, 5) })
        }).unwrap()
    }

    #[cfg(all(windows,feature="native-reader"))]
    #[test]
    fn native_tracker_search_and_existing_match_are_exact_read_only(){
        for provider in [Provider::Mal,Provider::Anilist]{
            let c=connection(provider);let mut calls=0;
            let result=c.native_search_with("Original title & other",&mut |wire,token|{
                assert_eq!(token,TOKEN);calls+=1;
                if calls==1{return Ok(account(provider,7))}
                match provider{
                    Provider::Mal=>{
                        assert!(matches!(wire.method,Method::Get));let url=url::Url::parse(&wire.url).unwrap();
                        assert_eq!(url.path(),"/v2/manga");assert!(url.query_pairs().any(|(k,v)|k=="q"&&v=="Original title & other"));
                        Ok(json!({"data":[{"node":{"id":42,"title":"Original","num_chapters":9}}]}))
                    },
                    Provider::Anilist=>{
                        assert!(matches!(wire.method,Method::Post));assert!(wire.body.contains("type: MANGA")&&!wire.body.contains("mutation"));
                        Ok(json!({"data":{"Page":{"media":[{"id":42,"type":"MANGA","title":{"english":"Original"},"chapters":9}]}}}))
                    }
                }
            }).unwrap();
            assert_eq!(calls,2);assert_eq!(result["trackSearches"][0]["remoteId"],"42");
            let mut calls=0;
            let found=c.native_match_with(42,&mut |wire,token|{
                assert_eq!(token,TOKEN);calls+=1;
                if calls==1{return Ok(account(provider,7))}
                assert!(!matches!(wire.method,Method::Put)&&!wire.body.contains("mutation"));
                match provider{
                    Provider::Mal=>Ok(json!({"id":42,"title":"Original","num_chapters":9,"my_list_status":{"num_chapters_read":2}})),
                    Provider::Anilist=>Ok(json!({"data":{"Viewer":{"id":7},"MediaList":{"id":99,"userId":7,"mediaId":42,"progress":2,
                        "media":{"id":42,"type":"MANGA","title":{"english":"Original"},"chapters":9}}}})),
                }
            }).unwrap();
            assert_eq!(calls,2);assert_eq!((found.remote_id,found.account_id,found.progress),(42,7,2));
            assert_eq!(found.title,"Original");assert_eq!(found.total,Some(9));
            assert!(c.native_match_with(42,&mut |_,_|Ok(account(provider,8))).is_err());
        }
    }

    #[test]
    fn verifies_identity_and_exact_existing_manga_entry_before_binding() {
        assert!(Connection::verify_with(Provider::Mal, "fixture\r\ninvalid".into(), [1;16], &mut |_,_| panic!("invalid token")).is_err());
        for provider in [Provider::Mal, Provider::Anilist] {
            let c = connection(provider);
            assert_eq!(c.account_id(), 7);
            let b = binding(&c);
            assert!(b.valid());
            assert_eq!(b.remote_id(), 42);
            let mut calls = 0;
            assert!(c.review_with([2;32],42,[3;16], &mut |_,_| {
                calls += 1; Ok(account(provider, 8))
            }).is_err());
            assert_eq!(calls,1);
            let mut calls = 0;
            assert!(c.review_with([2;32],42,[3;16], &mut |_,_| {
                calls += 1;
                Ok(if calls == 1 { account(provider, 7) } else if provider == Provider::Mal {
                    json!({"id":42})
                } else { json!({"data":{"Viewer":{"id":7},"MediaList":null}}) })
            }).is_err());
            assert_eq!(calls,2);
        }
    }

    #[test]
    fn each_provider_sends_progress_only_and_requires_independent_readback() {
        for provider in [Provider::Mal, Provider::Anilist] {
            let c = connection(provider);
            let b = binding(&c);
            let (delivery, _) = Delivery::new(c, b, 8).unwrap();
            let mut calls = 0;
            let result = delivery.run_with(&mut |wire, token| {
                assert_eq!(token,TOKEN); calls += 1;
                match calls {
                    1 | 4 => Ok(account(provider,7)),
                    2 => Ok(remote(provider,5)),
                    3 => {
                        if provider == Provider::Mal {
                            assert!(matches!(wire.method, Method::Put));
                            assert_eq!(wire.url, format!("{MAL}/manga/42/my_list_status"));
                            assert_eq!(wire.body,"num_chapters_read=8");
                        } else {
                            assert!(matches!(wire.method, Method::Post));
                            let body: Value = serde_json::from_str(&wire.body).unwrap();
                            assert_eq!(body["query"],AL_WRITE);
                            assert_eq!(body["variables"],json!({"entry":99,"progress":8}));
                        }
                        // Simulate an ambiguous response after a remote write.
                        Err("tracker-network")
                    }
                    5 => Ok(remote(provider,8)),
                    _ => panic!("unexpected request"),
                }
            });
            assert_eq!(result,Ok(Outcome::Verified));
            assert_eq!(calls,5);
        }
    }

    #[test]
    fn newer_remote_progress_never_writes_and_bad_readback_never_acknowledges() {
        for provider in [Provider::Mal, Provider::Anilist] {
            let c = connection(provider);
            let (delivery, _) = Delivery::new(c.clone(),binding(&c),8).unwrap();
            let mut calls = 0;
            assert_eq!(delivery.run_with(&mut |_,_| {
                calls += 1;
                match calls { 1=>Ok(account(provider,7)), 2=>Ok(remote(provider,10)), _=>panic!("regressive write") }
            }), Ok(Outcome::AlreadyCurrent));
            let (delivery, _) = Delivery::new(c.clone(),binding(&c),8).unwrap();
            let mut calls = 0;
            assert_eq!(delivery.run_with(&mut |_,_| {
                calls+=1;
                match calls { 1|4=>Ok(account(provider,7)),2|5=>Ok(remote(provider,5)),3=>Ok(json!({"progress":8})),_=>panic!("retry") }
            }), Err("tracker-unverified"));
            assert_eq!(calls,5);
        }
    }

    #[test]
    fn cancel_before_write_and_connection_revision_mismatch_prevent_delivery() {
        let c = connection(Provider::Anilist);
        let b = binding(&c);
        let replacement = Arc::new(Connection { account: Account { provider:Provider::Anilist,id:7,revision:[9;16] }, token:TOKEN.into() });
        assert!(Delivery::new(replacement,b.clone(),8).is_err());
        let (delivery, gate) = Delivery::new(c.clone(),b.clone(),8).unwrap();
        assert!(gate.cancel_before_write());
        assert_eq!(delivery.run_with(&mut |_,_| panic!("cancelled")), Err("tracker-cancelled"));
        let (delivery, gate) = Delivery::new(c,b,8).unwrap();
        let mut calls=0;
        assert_eq!(delivery.run_with(&mut |_,_| {
            calls+=1;
            match calls {1=>Ok(account(Provider::Anilist,7)),2=>{assert!(gate.cancel_before_write());Ok(remote(Provider::Anilist,5))},_=>panic!("cancelled write")}
        }),Err("tracker-cancelled"));
    }

    #[test]
    fn rejects_wrong_entry_owner_type_and_graphql_errors() {
        let c=connection(Provider::Anilist);
        let b=binding(&c);
        for (path,value) in [
            ("/data/MediaList/id",json!(100)),
            ("/data/MediaList/userId",json!(8)),
            ("/data/MediaList/mediaId",json!(43)),
            ("/data/MediaList/media/type",json!("ANIME")),
            ("/data/Viewer/id",json!(8)),
        ] {
            let (delivery,_) = Delivery::new(c.clone(),b.clone(),8).unwrap();
            let mut calls=0;
            assert_eq!(delivery.run_with(&mut |_,_| {
                calls+=1;
                match calls {1=>Ok(account(Provider::Anilist,7)),2=>{let mut r=remote(Provider::Anilist,5);*r.pointer_mut(path).unwrap()=value.clone();Ok(r)},_=>panic!("mismatched write")}
            }),Err("tracker-scope"));
        }
        assert!(graphql(&json!({"data":{},"errors":[{"message":"fixture"}]})).is_err());
    }
}
