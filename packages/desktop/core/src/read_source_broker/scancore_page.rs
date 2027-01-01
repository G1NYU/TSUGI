//! Research-only exact original page resolver; derived URL is never the manifest.
use super::*;
use serde_json::Value;

#[derive(Clone)]
pub(crate) struct ResolvedPage {
    binding: ActorBinding, catalog_digest: [u8;32], manifest_digest: [u8;32],
    manga_handle:i32, chapter_handle:i32, manga_locator:String, chapter_locator:String,
    slot:usize, original:Value, image_url:String,
}
impl ResolvedPage {pub(crate) fn image_url(&self)->&str{&self.image_url}}
#[derive(Deserialize)]
#[serde(deny_unknown_fields,rename_all="camelCase")]
struct ResolveResult {image_url:String}

fn exact_get(url:&Url,kind:Kind,max_response:usize)->Result<Route,Failure>{
    Ok(Route{host:url.host_str().ok_or(Failure::Rejected)?.to_owned(),
        path:url.path().to_owned(),methods:&[Method::Get],query_keys:&[],post_keys:&[],
        kind,max_response,referrer_paths:&[],allow_rsc:false,require_rsc:false,
        request_shape:None,expected_query:Some(BTreeMap::new())})
}
impl ManifestSourceBroker {
    fn scancore_original<'a>(&self,b:&ActorBinding,page:&StoredPageLocator<'a>)->Result<&'a Value,Failure>{
        self.check(b,page.source,page.package_sha256,page.generation,page.manga_handle)?;
        if self.fixed.is_some()||self.spec.dynamic_media||self.capabilities&(PAGES|IMAGE)!=(PAGES|IMAGE)
            ||page.chapter_handle<=0||page.manifest_digest==[0;32]||page.pages.is_empty()
            ||page.pages.len()>10000||page.slot>=page.pages.len(){return Err(Failure::Rejected)}
        manga_locator(self.spec.manga_locator.as_deref().ok_or(Failure::Rejected)?,page.manga_locator)?;
        locator(self.spec.chapter_locator.as_deref().ok_or(Failure::Rejected)?,page.chapter_locator)?;
        let base=page.pages[0].get("index").and_then(Value::as_u64).filter(|n|*n<=1).ok_or(Failure::Rejected)?;
        for (i,p) in page.pages.iter().enumerate(){
            if !p.is_object()||p.get("index").and_then(Value::as_u64)!=Some(base+i as u64){return Err(Failure::Rejected)}
        }
        Ok(&page.pages[page.slot])
    }
    fn scancore_resolver_url(&self,b:&ActorBinding,page:&StoredPageLocator<'_>)->Result<Url,Failure>{
        let row=self.scancore_original(b,page)?;
        if !matches!(row.get("imageUrl"),None|Some(Value::Null))&&row.get("imageUrl").and_then(Value::as_str)!=Some(""){return Err(Failure::Rejected)}
        let raw=row.get("url").and_then(Value::as_str).filter(|u|!u.is_empty()).ok_or(Failure::Rejected)?;
        let mut matched=None;
        for r in &self.spec.page_resolver{
            // Relative Page URL only on explicit trusted origin. No inference.
            let absolute=if raw.starts_with('/')&&!raw.starts_with("//"){format!("{}{}",r.origin,raw)}else{raw.to_owned()};
            if let Ok(url)=strict_media_url(&absolute){
                if self.metadata.contains(&r.origin)&&url.origin().ascii_serialization()==r.origin&&path_matches(&r.path,url.path()){
                    if matched.is_some(){return Err(Failure::Rejected)}
                    matched=Some(url);
                }
            }
        }
        matched.ok_or(Failure::Rejected)
    }
    fn scancore_media_url(&self,raw:&str)->Result<Url,Failure>{
        let url=strict_media_url(raw)?;let origin=url.origin().ascii_serialization();
        if !self.media.contains(&origin)||self.spec.media.iter().filter(|r|r.origin==origin&&path_matches(&r.path,url.path())).count()!=1{return Err(Failure::Rejected)}
        Ok(url)
    }
    pub(crate) fn begin_scancore_resolve(&self,b:ActorBinding,seq:u64,page:StoredPageLocator<'_>,deadline:Instant)->Result<BrokerOperation<'_>,Failure>{
        let url=self.scancore_resolver_url(&b,&page)?;
        self.broker.as_ref().ok_or(Failure::Rejected)?.begin_routes_mode(b,seq,ReaderOp::ResolveImage,None,deadline,vec![exact_get(&url,Kind::Document,MAX_DOCUMENT)?],true)
    }
    /// Only after bounded successful ResolveImage response from exact active worker.
    pub(crate) fn accept_scancore_resolved(&self,b:&ActorBinding,page:StoredPageLocator<'_>,response:&[u8])->Result<ResolvedPage,Failure>{
        self.scancore_resolver_url(b,&page)?;
        if response.is_empty()||response.len()>MAX_URL+128{return Err(Failure::Rejected)}
        let result:ResolveResult=serde_json::from_slice(response).map_err(|_|Failure::Rejected)?;
        self.scancore_media_url(&result.image_url)?;
        Ok(ResolvedPage{binding:b.clone(),catalog_digest:self.catalog_digest,manifest_digest:page.manifest_digest,
            manga_handle:page.manga_handle,chapter_handle:page.chapter_handle,manga_locator:page.manga_locator.to_owned(),
            chapter_locator:page.chapter_locator.to_owned(),slot:page.slot,original:page.pages[page.slot].clone(),image_url:result.image_url})
    }
    pub(crate) fn begin_scancore_resolved_image(&self,b:ActorBinding,seq:u64,page:StoredPageLocator<'_>,receipt:&ResolvedPage,deadline:Instant)->Result<BrokerOperation<'_>,Failure>{
        let original=self.scancore_original(&b,&page)?;
        if b!=receipt.binding||self.catalog_digest!=receipt.catalog_digest||page.manifest_digest!=receipt.manifest_digest
            ||page.manga_handle!=receipt.manga_handle||page.chapter_handle!=receipt.chapter_handle
            ||page.manga_locator!=receipt.manga_locator||page.chapter_locator!=receipt.chapter_locator
            ||page.slot!=receipt.slot||original!=&receipt.original{return Err(Failure::Rejected)}
        self.scancore_resolver_url(&b,&page)?;
        let url=self.scancore_media_url(&receipt.image_url)?;
        self.broker.as_ref().ok_or(Failure::Rejected)?.begin_routes_mode(b,seq,ReaderOp::Image,None,deadline,
            vec![exact_get(&url,Kind::Image,MAX_IMAGE)?],true)
    }
}

#[cfg(test)]
pub(crate) mod tests{
    use super::*;
    pub(crate) const AUTHORED_PNG:&[u8]=&[137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,16,0,0,0,24,8,2,0,0,0,124,194,234,91,0,0,0,53,73,68,65,84,120,156,99,180,181,10,96,32,5,48,145,164,154,129,129,129,5,66,37,235,43,160,73,204,189,248,128,58,54,140,106,160,137,6,104,196,225,138,38,42,216,48,170,97,84,3,14,0,0,27,246,6,73,15,251,43,174,0,0,0,0,73,69,78,68,174,66,96,130];

    use serde_json::json;
    pub(crate) fn fixture()->(ManifestSourceBroker,ActorBinding){
        let sha=[7;32];let package="com.tsugi.fixture.scancore";let ids=BTreeSet::from(["42".into()]);
        let origin="https://fixture.example.com";
        let doc=json!({"schema":1,"package":package,"version_code":106001,"package_sha256":encode_sha(sha),
            "sources":[{"id":"42","rate_ms":250,"manga_locator":"/series/{id}","chapter_locator":"/chapter/{id}",
                "routes":[{"mode":"pages","origin":origin,"path":"/chapter/{c0}/pages","query":[]}],
                "media":[{"origin":origin,"path":"/img/{id}"}],"page_resolver":[{"origin":origin,"path":"/page/{id}"}]}]});
        let load=|v:&Value|{let bytes=serde_json::to_vec(v).unwrap();load_reviewed_policy(&bytes,Sha256::digest(&bytes).into(),package,106001,sha,&ids)};
        for (path,value) in [("/sources/0/page_resolver/0/origin",json!("https://other.example.com")),("/sources/0/page_resolver/0/path",json!("/{id}")),("/sources/0/dynamic_media",json!(true))]{
            let mut bad=doc.clone();if let Some(v)=bad.pointer_mut(path){*v=value}else{bad["sources"][0]["dynamic_media"]=value};assert!(load(&bad).is_err());
        }
        let d=load(&doc).unwrap();let origins=[origin.to_owned()];
        let broker=ManifestSourceBroker::from_approved(&d[0],SourceApproval{source:42,package,version_code:106001,package_sha256:sha,
            catalog_digest:d[0].catalog_digest(),metadata_origins:&origins,media_origins:&origins,capabilities:PAGES|IMAGE}).unwrap();
        (broker,ActorBinding{source:42,package_sha256:sha,generation:7})
    }
    fn stored<'a>(pages:&'a [Value],slot:usize,b:&ActorBinding)->StoredPageLocator<'a>{
        StoredPageLocator{source:b.source,package_sha256:b.package_sha256,generation:b.generation,
            manga_handle:11,chapter_handle:22,manga_locator:"/series/1",chapter_locator:"/chapter/2",manifest_digest:[6;32],pages,slot}
    }
    fn frame(b:&ActorBinding,outer:u64,op:ReaderOp,seq:u64,url:&str)->Vec<u8>{
        let meta=serde_json::to_vec(&json!({"version":1,"seq":seq,"source":b.source.to_string(),"method":"GET","url":url,"headers":[],"body_len":0})).unwrap();
        let mut f=vec![2,CALLBACK_OP];f.extend_from_slice(&outer.to_be_bytes());f.extend_from_slice(&b.source.to_be_bytes());
        f.extend_from_slice(&[4,1,op as u8]);f.extend_from_slice(&seq.to_be_bytes());f.extend_from_slice(&(meta.len() as u32).to_be_bytes());f.extend_from_slice(&0u32.to_be_bytes());f.extend(meta);f
    }
    #[test]
    fn exact_resolver_and_derived_media_callback(){
        let (p,b)=fixture();let stop=AtomicBool::new(false);let deadline=Instant::now()+Duration::from_secs(8);
        let url="https://fixture.example.com/page/1";let image="https://fixture.example.com/img/1.png";
        let pages=[json!({"index":0,"url":"/page/0","imageUrl":"https://fixture.example.com/img/0.png"}),json!({"index":1,"url":"/page/1","imageUrl":null})];
        let op=p.begin_scancore_resolve(b.clone(),1,stored(&pages,1,&b),deadline).unwrap();
        assert!(op.broker.policy.route(url,Method::Get).is_ok());
        assert!(op.broker.policy.route("https://fixture.example.com/page/0",Method::Get).is_err());
        assert!(op.broker.policy.route(url,Method::Post).is_err());
        let reply=op.callback_execute(&b,&frame(&b,1,ReaderOp::ResolveImage,1,url),&stop,|m,body|{
            op.broker.execute_with_send(m,body,&stop,|a,_,_,_|{
                assert_eq!(a.url.as_str(),url);Ok(Hop::Reply{status:200,mime:Some("application/json".into()),body:b"{\"authored\":true}".to_vec()})
            })
        }).unwrap();
        assert_eq!(reply.refusal,None);
        assert!(reply.bytes.ends_with(br#"{"authored":true}"#));drop(op);
        let raw=serde_json::to_vec(&json!({"imageUrl":image})).unwrap();
        let receipt=p.accept_scancore_resolved(&b,stored(&pages,1,&b),&raw).unwrap();
        assert_eq!(receipt.image_url(),image);assert_eq!(pages[1]["imageUrl"],Value::Null);
        let op=p.begin_scancore_resolved_image(b.clone(),2,stored(&pages,1,&b),&receipt,deadline).unwrap();
        assert!(op.broker.policy.route(image,Method::Get).is_ok());
        assert!(op.broker.policy.route("https://fixture.example.com/img/0.png",Method::Get).is_err());
        assert!(!op.broker.policy.allow_redirect);
        let wrong=frame(&b,2,ReaderOp::Image,1,"https://fixture.example.com/img/0.png");
        let denied=op.callback_execute(&b,&wrong,&stop,|m,body|op.broker.execute_with_send(m,body,&stop,|_,_,_,_|panic!("wrong route network"))).unwrap();
        assert_eq!(denied.refusal,Some(Failure::Rejected));
        let png=AUTHORED_PNG;let reply=op.callback_execute(&b,&frame(&b,2,ReaderOp::Image,2,image),&stop,|m,body|op.broker.execute_with_send(m,body,&stop,|a,_,_,_|{
            assert_eq!(a.url.as_str(),image);Ok(Hop::Reply{status:200,mime:Some("image/png".into()),body:png.to_vec()})
        })).unwrap();
        assert_eq!(reply.refusal,None);assert!(reply.bytes.ends_with(png));drop(op);
        let mut other=b.clone();other.generation+=1;
        assert!(p.begin_scancore_resolved_image(other.clone(),3,stored(&pages,1,&other),&receipt,deadline).is_err());
        let mut wrong=stored(&pages,1,&b);wrong.manifest_digest=[8;32];assert!(p.begin_scancore_resolved_image(b.clone(),3,wrong,&receipt,deadline).is_err());
        assert!(p.begin_scancore_resolved_image(b.clone(),3,stored(&pages,0,&b),&receipt,deadline).is_err());
        for url in ["https://other.example.com/img/1.png","https://127.0.0.1/img/1.png","https://fixture.example.com/logout.png","https://fixture.example.com/img/1.png?token=x"]{
            assert!(p.accept_scancore_resolved(&b,stored(&pages,1,&b),&serde_json::to_vec(&json!({"imageUrl":url})).unwrap()).is_err());
        }
        assert!(p.accept_scancore_resolved(&b,stored(&pages,1,&b),br#"{"imageUrl":"https://fixture.example.com/img/1.png","path":"local"}"#).is_err());
        stop.store(true,Ordering::Release);
        let op=p.begin_scancore_resolve(b.clone(),4,stored(&pages,1,&b),deadline).unwrap();
        assert!(matches!(op.callback_execute(&b,&frame(&b,4,ReaderOp::ResolveImage,1,url),&stop,|_,_|panic!("cancelled")),Err(Failure::Cancelled)));
    }
}
