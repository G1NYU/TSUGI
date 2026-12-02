//! User-owned SIMKL PIN authorization for one Watch profile.
//! Tokens and client identifiers remain in the native DPAPI profile snapshot;
//! the renderer can see only the short-lived PIN and confirmed account name.
use super::{Result,Value,json};
use super::super::read_bounded;
use serde::{Deserialize,Serialize};
use std::time::{Duration,Instant};
use url::Url;

const LIMIT:usize=256*1024;
const API:&str="https://api.simkl.com/";
const VERSION:&str="0.1.5";

fn credential(s:&str)->bool{
    (16..=512).contains(&s.len())&&s.bytes().all(|b|b.is_ascii_alphanumeric()||matches!(b,b'-'|b'_'|b'.'))
}
fn code_valid(s:&str)->bool{(5..=12).contains(&s.len())&&s.bytes().all(|b|b.is_ascii_alphanumeric())}
fn username(s:&str)->bool{!s.trim().is_empty()&&s.len()<=256&&!s.chars().any(char::is_control)}

#[derive(Clone,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Saved{
    client_id:String,token:String,account_id:u64,name:String,
}
impl Saved{
    fn valid(&self)->bool{credential(&self.client_id)&&credential(&self.token)&&self.account_id>0&&username(&self.name)}
}

#[derive(Clone)]
struct Pin{
    client_id:String,code:String,deadline:Instant,next:Instant,interval:Duration,
}
fn parse_pin(data:&Value,client_id:String,now:Instant)->Result<Pin>{
    if data["result"]!="OK" {return Err("simkl-response");}
    let code=data["user_code"].as_str().filter(|s|code_valid(s)).ok_or("simkl-response")?;
    let lifetime=data["expires_in"].as_u64().filter(|n|(30..=1800).contains(n)).ok_or("simkl-response")?;
    let interval=data["interval"].as_u64().filter(|n|(1..=120).contains(n)).ok_or("simkl-response")?.max(5);
    // Do not expose a server-supplied arbitrary redirect. The UI links only to
    // the official, fixed Simkl PIN page.
    let link=data["verification_uri"].as_str().or_else(||data["verification_url"].as_str()).ok_or("simkl-response")?;
    if !matches!(link,"https://simkl.com/pin"|"https://simkl.com/pin/"){return Err("simkl-response");}
    Ok(Pin{client_id,code:code.into(),deadline:now+Duration::from_secs(lifetime),
        next:now+Duration::from_secs(interval),interval:Duration::from_secs(interval)})
}
enum Poll{Pending,Slow,Expired,Token(String)}
fn parse_poll(data:&Value)->Result<Poll>{
    if data.get("device_code").is_some()||data.get("user_code").is_some(){return Ok(Poll::Expired);}
    match data["result"].as_str(){
        Some("OK")=>Ok(Poll::Token(data["access_token"].as_str().filter(|s|credential(s)).ok_or("simkl-response")?.into())),
        Some("KO") if data["message"]=="Authorization pending"=>Ok(Poll::Pending),
        Some("KO") if data["message"]=="Slow down"=>Ok(Poll::Slow),
        _=>Err("simkl-response"),
    }
}
fn account(client_id:String,token:String,data:&Value)->Result<Saved>{
    let id=data["account"]["id"].as_u64().filter(|id|*id>0).ok_or("simkl-response")?;
    let name=data["user"]["name"].as_str().filter(|s|username(s)).ok_or("simkl-response")?.into();
    let saved=Saved{client_id,token,account_id:id,name};
    if !saved.valid(){return Err("simkl-response");}
    Ok(saved)
}

struct Failure{code:&'static str,wait:Duration}
impl Failure{
    fn new(code:&'static str)->Self{Self{code,wait:Duration::from_secs(5)}}
}
fn request(client_id:&str,token:Option<&str>,pin:Option<&str>)->std::result::Result<Value,Failure>{
    // Only the two documented PIN operations and verified account endpoint
    // are available here. Never accept URLs, HTTP headers, or arbitrary bodies
    // from the renderer. Redirects are disabled even on provider errors.
    let path=match (token,pin){
        (Some(_),None)=>"users/settings".to_owned(),
        (None,Some(code)) if code_valid(code)=>format!("oauth/pin/{code}"),
        (None,None)=>"oauth/pin".to_owned(),
        _=>return Err(Failure::new("simkl-request")),
    };
    api_request(client_id,token,&path,token.map(|_|"{}"))
}
// Every path and body comes from the fixed operations below, never a renderer URL.
fn api_request(client_id:&str,token:Option<&str>,path:&str,body:Option<&str>)->std::result::Result<Value,Failure>{
    let mut url=Url::parse(&format!("{API}{path}")).map_err(|_|Failure::new("simkl-request"))?;
    url.query_pairs_mut().append_pair("client_id",client_id).append_pair("app-name","tsugi").append_pair("app-version",VERSION);
    let agent:ureq::Agent=ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(8)))
        .max_redirects(0).http_status_as_error(false).build().into();
    let response=if let (Some(token),Some(body))=(token,body){
        let bearer=format!("Bearer {token}");
        agent.post(url.as_str()).header("User-Agent","TSUGI/0.1.5")
            .header("Accept","application/json").header("Authorization",bearer.as_str())
            .header("Content-Type","application/json").send(body)
    }else if token.is_none()&&body.is_none(){
        agent.get(url.as_str()).header("User-Agent","TSUGI/0.1.5").header("Accept","application/json").call()
    }else{return Err(Failure::new("simkl-request"));}.map_err(|_|Failure::new("simkl-network"))?;
    match response.status().as_u16(){
        200..=299=>{},
        401|403|412=>return Err(Failure::new("simkl-auth")),
        429=>{
            let wait=response.headers().get("Retry-After").and_then(|v|v.to_str().ok()).and_then(|v|v.parse::<u64>().ok()).unwrap_or(60).clamp(5,86400);
            return Err(Failure{code:"simkl-rate",wait:Duration::from_secs(wait)});
        }
        _=>return Err(Failure::new("simkl-request")),
    }
    let bytes=read_bounded(response.into_body().into_reader(),LIMIT).map_err(|_|Failure::new("simkl-response"))?;
    serde_json::from_slice(&bytes).map_err(|_|Failure::new("simkl-response"))
}
// An explicit list move is not a playback event. Only one exact external ID
// is accepted, without text/year fallback or competing aliases.
#[derive(Debug)]
struct ListIdentity{
    bucket:&'static str,key:&'static str,value:String,
}
fn numeric_id(value:&str)->bool{
    !value.is_empty()&&value.len()<=10&&!value.starts_with('0')&&value.bytes().all(|b|b.is_ascii_digit())
}
fn list_identity(media:&str,id:&str)->Result<ListIdentity>{
    let anime=matches!(media,"anime"|"anime.movie"|"anime.series");
    let (bucket,key,value)=if anime{
        let (key,value)=id.split_once(':').ok_or("simkl-invalid-title")?;
        if !matches!(key,"mal"|"anilist"|"kitsu"|"anidb")||!numeric_id(value){return Err("simkl-invalid-title");}
        let key=match key{"mal"=>"mal","anilist"=>"anilist","kitsu"=>"kitsu",_=>"anidb"};
        ("shows",key,value)
    }else{
        let bucket=match media{"movie"=>"movies","series"=>"shows",_=>return Err("simkl-invalid-title")};
        if let Some(digits)=id.strip_prefix("tt"){
            if digits.is_empty()||digits.len()>12||!digits.bytes().all(|b|b.is_ascii_digit())||!digits.bytes().any(|b|b!=b'0'){return Err("simkl-invalid-title");}
            (bucket,"imdb",id)
        }else{
            let prefix=if bucket=="movies"{"tmdb:movie:"}else{"tmdb:tv:"};
            let value=id.strip_prefix(prefix).filter(|v|numeric_id(v)).ok_or("simkl-invalid-title")?;
            (bucket,"tmdb",value)
        }
    };
    Ok(ListIdentity{bucket,key,value:value.into()})
}
fn valid_list_status(bucket:&str,status:&str)->bool{
    matches!(status,"plantowatch"|"completed"|"dropped")||(bucket=="shows"&&matches!(status,"watching"|"hold"))
}
fn list_body(identity:&ListIdentity,status:&str)->Result<Value>{
    if !valid_list_status(identity.bucket,status){return Err("simkl-invalid-status");}
    Ok(json!({(identity.bucket):[{"to":status,"ids":{(identity.key):identity.value}}]}))
}
fn id_matches(value:&Value,expected:&str)->bool{
    value.as_str().is_some_and(|s|s==expected)||value.as_u64().is_some_and(|n|n.to_string()==expected)
}
fn list_receipt(identity:&ListIdentity,data:&Value)->Result<Value>{
    let missing=&data["not_found"];
    for bucket in ["movies","shows"]{
        let rows=missing[bucket].as_array().ok_or("simkl-response")?;
        if !rows.is_empty(){return Err("simkl-unmatched");}
    }
    let other=if identity.bucket=="movies"{"shows"}else{"movies"};
    let rows=data["added"][identity.bucket].as_array().ok_or("simkl-response")?;
    if rows.len()!=1||!data["added"][other].as_array().is_some_and(|r|r.is_empty()){return Err("simkl-response");}
    let row=&rows[0];
    let expected_type=if identity.bucket=="movies"{"movie"}else{"show"};
    if row["type"]!=expected_type||!id_matches(&row["ids"][identity.key],&identity.value){return Err("simkl-response");}
    let status=row["to"].as_str().filter(|s|valid_list_status(identity.bucket,s)).ok_or("simkl-response")?;
    Ok(json!({"status":status}))
}

fn seconds_left(deadline:Instant,now:Instant)->u64{
    let remaining=deadline.saturating_duration_since(now);
    remaining.as_secs()+u64::from(remaining.subsec_nanos()!=0)
}
#[derive(Clone,Default)]
pub(super) struct Connection{
    saved:Option<Saved>,pin:Option<Pin>,retry:Option<Instant>,error:Option<&'static str>,
}
impl Connection{
    pub(super) fn restored(saved:Option<Saved>)->Result<Self>{
        if saved.as_ref().is_some_and(|s|!s.valid()){return Err("profile-store");}
        Ok(Self{saved,..Self::default()})
    }
    pub(super) fn saved(&self)->Option<Saved>{self.saved.clone()}
    pub(super) fn status(&self)->Value{
        let now=Instant::now();
        let pending=self.pin.as_ref().filter(|p|p.deadline>now).map(|p|json!({
            "code":p.code,"expiresIn":seconds_left(p.deadline,now),"retryAfter":seconds_left(p.next,now),
        }));
        json!({"connected":self.saved.is_some(),"username":self.saved.as_ref().map(|s|&s.name),
            "pin":pending,"retryAfter":self.retry.map(|at|seconds_left(at,now)).unwrap_or(0),"error":self.error})
    }
    pub(super) fn cancel(&mut self)->Value{
        self.pin=None;self.error=None;self.status()
    }
    pub(super) fn disconnect(&mut self)->Value{
        self.saved=None;self.cancel()
    }
    fn failed(&mut self,error:Failure)->Value{
        let next=Instant::now()+error.wait;
        self.retry=Some(next);
        if let Some(pin)=&mut self.pin{pin.next=pin.next.max(next);}
        self.error=Some(error.code);self.status()
    }
    pub(super) fn start(&mut self,client_id:String)->Result<Value>{
        if self.saved.is_some(){return Err("simkl-connected");}
        if !credential(&client_id){return Err("simkl-auth");}
        if self.retry.is_some_and(|at|at>Instant::now())||self.pin.as_ref().is_some_and(|p|p.deadline>Instant::now()){
            return Ok(self.status());
        }
        self.pin=None;self.error=None;
        self.retry=Some(Instant::now()+Duration::from_secs(5));
        match request(&client_id,None,None).and_then(|data|parse_pin(&data,client_id,Instant::now()).map_err(Failure::new)){
            Ok(pin)=>{self.pin=Some(pin);Ok(self.status())}
            Err(error)=>Ok(self.failed(error)),
        }
    }
    pub(super) fn set_list(&mut self,media:&str,id:&str,status:&str)->Result<Value>{
        let identity=list_identity(media,id)?;
        let body=list_body(&identity,status)?.to_string();
        let saved=self.saved.as_ref().ok_or("simkl-disconnected")?;
        if self.retry.is_some_and(|at|at>Instant::now()){return Err("simkl-rate");}
        match api_request(&saved.client_id,Some(&saved.token),"sync/add-to-list",Some(&body))
            .and_then(|data|list_receipt(&identity,&data).map_err(Failure::new)){
            Ok(receipt)=>{self.retry=None;self.error=None;Ok(receipt)}
            Err(error)=>{
                let code=error.code;
                self.failed(error);
                Err(code)
            }
        }
    }
    pub(super) fn poll(&mut self)->Result<Value>{
        if self.saved.is_some(){return Ok(self.status());}
        let Some(pin)=self.pin.clone()else{return Err("simkl-expired");};
        let now=Instant::now();
        if pin.deadline<=now{self.pin=None;self.error=Some("simkl-expired");return Ok(self.status());}
        if pin.next>now||self.retry.is_some_and(|at|at>now){return Ok(self.status());}
        if let Some(active)=&mut self.pin{active.next=now+pin.interval;}
        self.error=None;
        match request(&pin.client_id,None,Some(&pin.code)).and_then(|data|parse_poll(&data).map_err(Failure::new)){
            Ok(Poll::Pending)=>Ok(self.status()),
            Ok(Poll::Slow)=>{
                if let Some(active)=&mut self.pin{active.interval=(active.interval+Duration::from_secs(5)).min(Duration::from_secs(120));active.next=Instant::now()+active.interval;}
                Ok(self.status())
            }
            Ok(Poll::Expired)=>{self.pin=None;self.error=Some("simkl-expired");Ok(self.status())}
            Ok(Poll::Token(token))=>{
                // The service consumes the PIN when authorizing it. A failed
                // account verification requires a fresh attempt, not re-polling.
                self.pin=None;
                match request(&pin.client_id,Some(&token),None).and_then(|data|account(pin.client_id,token,&data).map_err(Failure::new)){
                    Ok(saved)=>{self.saved=Some(saved);self.retry=None;Ok(self.status())}
                    Err(error)=>Ok(self.failed(error)),
                }
            }
            Err(error)=>Ok(self.failed(error)),
        }
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    const CLIENT:&str="fixture-client-identifier";
    const TOKEN:&str="fixture-access-token-unique";
    #[test]
    fn exact_list_changes_require_matching_type_identity_and_receipt(){
        let movie=list_identity("movie","tmdb:movie:27205").unwrap();
        assert_eq!(list_body(&movie,"plantowatch").unwrap(),json!({"movies":[{"to":"plantowatch","ids":{"tmdb":"27205"}}]}));
        assert!(list_body(&movie,"watching").is_err());
        assert!(list_identity("movie","tmdb:tv:27205").is_err());
        assert!(list_identity("series","tt0903747:1:2").is_err());
        assert!(list_identity("anime","tt0903747").is_err());
        let anime=list_identity("anime.movie","mal:38000").unwrap();
        assert_eq!(list_body(&anime,"completed").unwrap(),json!({"shows":[{"to":"completed","ids":{"mal":"38000"}}]}));
        let show=list_identity("series","tt0903747").unwrap();
        let reply=json!({"added":{"movies":[],"shows":[{"to":"watching","type":"show","ids":{"simkl":123,"imdb":"tt0903747"}}]},"not_found":{"movies":[],"shows":[]}});
        assert_eq!(list_receipt(&show,&reply).unwrap()["status"],"watching");
        let mut wrong=reply.clone();wrong["added"]["shows"][0]["ids"]["imdb"]="tt123".into();
        assert!(list_receipt(&show,&wrong).is_err());
        let mut missing=reply;missing["not_found"]["shows"]=json!([{"ids":{"imdb":"tt0903747"}}]);
        assert_eq!(list_receipt(&show,&missing),Err("simkl-unmatched"));
        assert_eq!(Connection::default().set_list("series","tt0903747","hold"),Err("simkl-disconnected"));
    }
    #[test]
    fn pin_is_bounded_and_authorization_starts_only_after_interval(){
        let now=Instant::now();
        let body=json!({"result":"OK","device_code":"DEVICE_CODE","user_code":"ABC123","verification_uri":"https://simkl.com/pin","expires_in":900,"interval":5});
        let pin=parse_pin(&body,CLIENT.into(),now).unwrap();
        assert_eq!(pin.next,now+Duration::from_secs(5));
        let mut connection=Connection{pin:Some(pin),..Connection::default()};
        assert_eq!(connection.poll().unwrap()["pin"]["code"],"ABC123");
        assert!(connection.saved().is_none());
        let reply=connection.status().to_string();
        assert!(!reply.contains(CLIENT));
        let mut wrong=body.clone();wrong["verification_uri"]="https://example.test/authorize".into();
        assert!(parse_pin(&wrong,CLIENT.into(),now).is_err());
        wrong=body;wrong["user_code"]="../abc".into();
        assert!(parse_pin(&wrong,CLIENT.into(),now).is_err());
        assert!(connection.cancel()["pin"].is_null());
    }
    #[test]
    fn provider_poll_and_verified_account_are_exact_and_private(){
        assert!(matches!(parse_poll(&json!({"result":"KO","message":"Authorization pending"})).unwrap(),Poll::Pending));
        assert!(matches!(parse_poll(&json!({"result":"OK","device_code":"DEVICE_CODE","user_code":"NEW12"})).unwrap(),Poll::Expired));
        assert!(matches!(parse_poll(&json!({"result":"OK","access_token":TOKEN})).unwrap(),Poll::Token(_)));
        assert!(account(CLIENT.into(),TOKEN.into(),&json!({"user":{"name":"Fixture"}})).is_err());
        let saved=account(CLIENT.into(),TOKEN.into(),&json!({"user":{"name":"Fixture"},"account":{"id":12}})).unwrap();
        let mut connection=Connection::restored(Some(saved)).unwrap();
        let reply=connection.status();
        assert_eq!(reply["username"],"Fixture");
        assert_eq!(reply["connected"],true);
        assert!(!reply.to_string().contains(TOKEN));
        assert!(!reply.to_string().contains(CLIENT));
        assert!(connection.start(CLIENT.into()).is_err());
        assert_eq!(connection.disconnect()["connected"],false);
        assert!(connection.saved().is_none());
    }
}
