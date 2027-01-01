//! Narrow Web Sources page transport. No renderer URL input or source callbacks.
//! Native caller creates a session only from the isolated, explicitly selected
//! chapter capture, rechecks actual WebView URL/generation before activation,
//! owns cancellation/revocation, and delivers only opaque slot/local image bytes.
//! This module does not claim that a visible DOM capture is a complete chapter.
use super::*;
use sha2::{Digest,Sha256};

const MAX_SLOTS:usize=512;
const MAX_CAPTURE_BYTES:usize=256*1024;
const MAX_LOCATOR:usize=2048;
const MAX_SESSION_BYTES:usize=512*1024*1024;
const MAX_ATTEMPTS:u8=3;
const SESSION_TTL:Duration=Duration::from_secs(45*60);
const SLOT_GAP:Duration=Duration::from_millis(250);
const SLOT_DEADLINE:Duration=Duration::from_secs(15);

#[derive(Clone,PartialEq,Eq)]
pub struct PageBinding{source:String,home:Url,chapter:Url,generation:u64}
fn canonical(raw:&str)->Result<Url,Failure>{
    if raw.len()>MAX_LOCATOR||crate::web_sources::public_url(raw).is_none(){return Err(Failure::Rejected);}
    let url=public_url(raw)?;
    if url.as_str()!=raw||url.query().is_some(){return Err(Failure::Rejected);}
    Ok(url)
}
fn sign_in_route(url:&Url)->bool{
    url.path_segments().is_some_and(|mut parts|parts.any(|p|matches!(p.to_ascii_lowercase().as_str(),"login"|"signin"|"sign-in"|"register"|"signup"|"sign-up"|"auth")))
}
impl fmt::Debug for PageBinding{fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{f.write_str("WebPageBinding")}}
impl PageBinding{
    pub fn origin_for_review(&self)->String{self.chapter.origin().ascii_serialization()}
    pub fn matches_current(&self,source:&str,generation:u64,current:&str)->bool{
        self.source==source&&self.generation==generation&&canonical(current).is_ok_and(|url|url==self.chapter)
    }
    /// Native-only witness. Caller supplies the actual selected source/chapter
    /// and the current child WebView URL; must not deserialize renderer data.
    pub fn from_native(source:&str,home:&str,chapter:&str,current:&str,generation:u64)->Result<Self,Failure>{
        if generation==0||!crate::web_sources::valid_scope("read",source){return Err(Failure::Rejected);}
        let home=canonical(home)?;
        let chapter=canonical(chapter)?;
        if chapter.origin()!=home.origin()||chapter==home||sign_in_route(&chapter)||canonical(current)?!=chapter{return Err(Failure::Rejected);}
        Ok(Self{source:source.into(),home,chapter,generation})
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawCapture{page:String,login:bool,blocked:bool,#[serde(default)]loading:bool,truncated:bool,urls:Vec<String>}
#[derive(serde::Serialize)]
#[serde(rename_all="camelCase")]
pub struct PageSummary{
    pub session:String,pub manifest_digest:String,pub count:usize,pub captured_only:bool,
}
pub struct DeliveredImage{pub mime:&'static str,pub bytes:Vec<u8>}
pub struct PageSession{
    binding:PageBinding,
    urls:Vec<Url>,
    token:String,
    digest:String,
    attempts:Vec<u8>,
    last:Option<Instant>,
    expires:Instant,
    consumed:usize,
}
fn image_slot(binding:&PageBinding,raw:&str)->Result<Url,Failure>{
    let url=canonical(raw)?;
    // A selected site does not authorize another origin or opaque API/signed
    // endpoints. Deliberately narrow direct, ASCII, image-file paths only.
    let path=url.path();
    if url.origin()!=binding.chapter.origin()||url==binding.chapter||sign_in_route(&url)||
        !path.bytes().all(|b|b.is_ascii_alphanumeric()||matches!(b,b'/'|b'-'|b'_'|b'.'|b'~'))||
        !path.rsplit('.').next().is_some_and(|ext|matches!(ext.to_ascii_lowercase().as_str(),"png"|"jpg"|"jpeg"|"gif"|"webp")){
        return Err(Failure::Rejected);
    }
    Ok(url)
}
fn digest(binding:&PageBinding,urls:&[Url])->String{
    let mut sha=Sha256::new();
    sha.update(b"TSUGI Web Sources captured pages v1\0");
    for part in std::iter::once(binding.source.as_str()).chain(std::iter::once(binding.home.as_str())).chain(std::iter::once(binding.chapter.as_str())).chain(urls.iter().map(Url::as_str)){
        sha.update((part.len() as u64).to_le_bytes());sha.update(part.as_bytes());
    }
    format!("{:x}",sha.finalize())
}
impl fmt::Debug for PageSession{fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{f.write_str("WebPageSession")}}
impl PageSession{
    /// Accept an ordered exact capture only after the parent has verified the
    /// selected page and still-current generation. Equal URLs remain distinct
    /// ordinal occurrences. Visible elements cannot prove chapter completeness.
    pub fn from_child_capture(binding:PageBinding,raw:&str)->Result<Self,&'static str>{
        if raw.len()>MAX_CAPTURE_BYTES{return Err("Too many captured page details. Continue in the website viewer.");}
        let capture:RawCapture=serde_json::from_str(raw).map_err(|_|"Could not inspect chapter pages. Continue in the website viewer.")?;
        if canonical(&capture.page).ok().as_ref()!=Some(&binding.chapter){return Err("The selected chapter changed during capture.");}
        if capture.blocked{return Err("The website is showing an access check. Continue only on the website itself.");}
        if capture.login{return Err("Sign in on the website itself to read this chapter.");}
        if capture.loading{return Err("The chapter is still loading. Wait for the images or read in the website viewer.");}
        if capture.truncated||capture.urls.len()>MAX_SLOTS{return Err("Some page images are not loaded, or there are too many. Continue in the website viewer.");}
        if capture.urls.is_empty(){return Err("No loaded chapter images were detected. Continue in the website viewer.");}
        let urls=capture.urls.iter().map(|u|image_slot(&binding,u)).collect::<Result<Vec<_>,_>>()
            .map_err(|_|"Some images use an unsupported CDN, URL or file format. Continue in the website viewer.")?;
        let digest=digest(&binding,&urls);
        let mut token_bytes=[0u8;16];getrandom::fill(&mut token_bytes).map_err(|_|"The optional native reader is unavailable. Continue in the website viewer.")?;
        let token=token_bytes.iter().map(|v|format!("{v:02x}")).collect::<String>();
        Ok(Self{binding,attempts:vec![0;urls.len()],urls,token,digest,last:None,expires:Instant::now()+SESSION_TTL,consumed:0})
    }
    pub fn summary(&self)->PageSummary{
        PageSummary{session:self.token.clone(),manifest_digest:self.digest.clone(),count:self.urls.len(),captured_only:true}
    }
    /// Called only on an explicit selected-slot action, using the native current
    /// binding (not the renderer's claimed source/generation). Run on worker;
    /// revoke/cancel on close, replacement, navigation, profile lock and exit.
    pub fn read_page(&mut self,current:&PageBinding,token:&str,index:usize,cancel:&AtomicBool)->Result<DeliveredImage,Failure>{
        self.read_page_with(current,token,index,cancel,public_agent)
    }
    pub(super) fn read_page_with(&mut self,current:&PageBinding,token:&str,index:usize,cancel:&AtomicBool,
        make:impl FnOnce(&str,Duration,usize)->Attempt)->Result<DeliveredImage,Failure>{
        if current!=&self.binding||token!=self.token||index>=self.urls.len(){return Err(Failure::Rejected);}
        let deadline=(Instant::now()+SLOT_DEADLINE).min(self.expires);
        remaining(cancel,deadline)?;
        if self.attempts[index]>=MAX_ATTEMPTS||self.consumed>=MAX_SESSION_BYTES{return Err(Failure::TooLarge);}
        if let Some(last)=self.last{
            while let Some(left)=(last+SLOT_GAP).checked_duration_since(Instant::now()){
                if left.is_zero(){break;}
                let time=remaining(cancel,deadline)?;
                thread::sleep(left.min(time).min(Duration::from_millis(20)));
            }
        }
        let time=remaining(cancel,deadline)?;
        self.attempts[index]+=1;self.last=Some(Instant::now());
        let url=self.urls[index].clone();
        let host=url.host_str().ok_or(Failure::Rejected)?.to_owned();
        let limit=(MAX_SESSION_BYTES-self.consumed).min(MAX_IMAGE);
        let route=Route{host,path:url.path().to_owned(),methods:&[Method::Get],query_keys:&[],post_keys:&[],kind:Kind::Image,
            max_response:limit,referrer_paths:&[],allow_rsc:false,require_rsc:false,request_shape:None,expected_query:None};
        // Reserve worst-case wire body for a failed attempt; credit actual bytes only
        // after a bounded complete response. Reopening requires new native consent.
        self.consumed=self.consumed.checked_add(limit).ok_or(Failure::TooLarge)?;
        let attempt=make(&route.host,time,limit);
        let admitted=Admitted{url,route:&route,headers:vec![("accept".into(),"image/png,image/jpeg,image/webp,image/gif".into())]};
        match cancellable_send(attempt,&admitted,Method::Get,&[],cancel,deadline)?{
            Hop::Reply{status:200,mime:Some(mime),body}=>{
                self.consumed=self.consumed.checked_sub(limit.checked_sub(body.len()).ok_or(Failure::TooLarge)?).ok_or(Failure::TooLarge)?;
                let decoded=crate::read_native_state::offline::validate_image(&body).map_err(|_|Failure::UnsupportedContent)?;
                remaining(cancel,deadline)?;
                if mime!=decoded.mime{return Err(Failure::UnsupportedContent);}
                Ok(DeliveredImage{mime:decoded.mime,bytes:body})
            }
            Hop::Redirect(_)=>Err(Failure::Rejected),
            _=>Err(Failure::Unavailable)
        }
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    const SRC:&str="0123456789abcdef0123456789abcdef";
    const HOME:&str="https://fixture.example.com/";
    const CHAPTER:&str="https://fixture.example.com/chapters/1";
    fn binding(generation:u64)->PageBinding{PageBinding::from_native(SRC,HOME,CHAPTER,CHAPTER,generation).unwrap()}
    fn raw(urls:&[&str])->String{serde_json::json!({"page":CHAPTER,"login":false,"blocked":false,"truncated":false,"urls":urls}).to_string()}
    fn no_network(_: &str,_:Duration,_:usize)->Attempt{panic!("invalid captured page attempt reached transport")}
    #[test]
    fn exact_order_identity_manifest_and_unknown_completion(){
        let a="https://fixture.example.com/img/01.png";let b="https://fixture.example.com/img/02.jpg";
        assert!(binding(1).matches_current(SRC,1,CHAPTER));
        assert!(!binding(1).matches_current(SRC,2,CHAPTER));
        assert!(!binding(1).matches_current(SRC,1,"https://fixture.example.com/chapters/2"));
        let mut s=PageSession::from_child_capture(binding(1),&raw(&[a,b,a])).unwrap();
        let summary=s.summary();
        assert_eq!(summary.count,3);assert!(summary.captured_only);
        assert_eq!(s.urls[0],s.urls[2]);assert_ne!(s.urls[0],s.urls[1]);
        let second=PageSession::from_child_capture(binding(2),&raw(&[a,b,a])).unwrap().summary();
        assert_eq!(summary.manifest_digest,second.manifest_digest);assert_ne!(summary.session,second.session);
        assert_ne!(summary.manifest_digest,PageSession::from_child_capture(binding(1),&raw(&[a,a,b])).unwrap().summary().manifest_digest);
        let c=AtomicBool::new(false);
        for (current,token,index) in [(binding(2),summary.session.as_str(),0),(binding(1),second.session.as_str(),0),(binding(1),summary.session.as_str(),3)]{
            assert!(matches!(s.read_page_with(&current,token,index,&c,no_network),Err(Failure::Rejected)));
        }
        c.store(true,Ordering::Release);
        assert!(matches!(s.read_page_with(&binding(1),&summary.session,0,&c,no_network),Err(Failure::Cancelled)));
        assert_eq!(s.attempts,[0,0,0]);
    }
    #[test]
    fn capture_refusals_report_actionable_static_reasons_without_locators(){
        let one=raw(&["https://fixture.example.com/a.png"]);
        for (field,message) in [
            ("blocked","The website is showing an access check. Continue only on the website itself."),
            ("login","Sign in on the website itself to read this chapter."),
            ("truncated","Some page images are not loaded, or there are too many. Continue in the website viewer."),
        ]{
            let mut value:serde_json::Value=serde_json::from_str(&one).unwrap();value[field]=serde_json::json!(true);
            assert_eq!(PageSession::from_child_capture(binding(1),&value.to_string()).unwrap_err(),message);
        }
        let mut value:serde_json::Value=serde_json::from_str(&one).unwrap();value["loading"]=serde_json::json!(true);
        assert_eq!(PageSession::from_child_capture(binding(1),&value.to_string()).unwrap_err(),"The chapter is still loading. Wait for the images or read in the website viewer.");
        assert_eq!(PageSession::from_child_capture(binding(1),&raw(&[])).unwrap_err(),"No loaded chapter images were detected. Continue in the website viewer.");
        for locator in ["https://cdn.fixture.example.com/private-canary.png","https://fixture.example.com/private-canary.png?token=secret","https://fixture.example.com/private-canary.avif"]{
            assert_eq!(PageSession::from_child_capture(binding(1),&raw(&[locator])).unwrap_err(),"Some images use an unsupported CDN, URL or file format. Continue in the website viewer.");
        }
    }
    #[test]
    fn rejects_ambiguous_or_foreign_capture_and_signed_or_api_slots(){
        assert!(PageBinding::from_native(SRC,HOME,CHAPTER,"https://fixture.example.com/chapters/2",1).is_err());
        assert!(PageBinding::from_native(SRC,HOME,"https://else.example.com/chapter","https://else.example.com/chapter",1).is_err());
        for url in ["https://cdn.fixture.example.com/a.png","https://127.0.0.1/a.png","https://fixture.example.com/a.png?token=x",
            "https://fixture.example.com/a.png#x","https://fixture.example.com:8443/a.png","https://fixture.example.com/img/%2e/a.png",
            "https://fixture.example.com/api/delete","https://fixture.example.com/img/a.svg","https://user@fixture.example.com/a.png","https://fixture.example.com/img/a%20b.png"]{
            assert!(PageSession::from_child_capture(binding(1),&raw(&[url])).is_err(),"{url}");
        }
        let one=raw(&["https://fixture.example.com/a.png"]);
        assert!(PageSession::from_child_capture(binding(1),&one.replace("\"truncated\":false","\"truncated\":true")).is_err());
        assert!(PageSession::from_child_capture(binding(1),&one.replace("\"blocked\":false","\"blocked\":true")).is_err());
        assert!(PageSession::from_child_capture(binding(1),&one.replace("\"login\":false","\"login\":true")).is_err());
        let too_many=vec!["https://fixture.example.com/a.png";MAX_SLOTS+1];
        assert!(PageSession::from_child_capture(binding(1),&raw(&too_many)).is_err());
    }
}
