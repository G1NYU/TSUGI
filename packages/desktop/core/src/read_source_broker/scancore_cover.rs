//! Native cover route and row receipt. Product mint is limited to the exact reviewed Pepper scope.
use super::*;
use serde_json::Value;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CoverManifest{
    schema:u8, role:String, source:String, package:String,version_code:i64,
    package_sha256:String,catalog_digest:String,routes:Vec<MediaSpec>,
}
/// Exact separately reviewed cover bytes and source ownership, never inferred
/// from observed URLs. Product constructor rechecks retained native consent.
pub(crate) struct CoverGrant{
    source:i64,sha:[u8;32],catalog:[u8;32],policy:[u8;32],epoch:[u8;32],routes:Vec<MediaSpec>,
    // Product capability cannot be carried across process generation/runtime.
    // Authored-only grants have neither witness and cannot mint product scope.
    production_binding:Option<ActorBinding>,production_runtime:Option<[u8;32]>,
}
const PEPPER_SOURCE:i64=279282683217001983;
const PEPPER_PACKAGE:&str="eu.kanade.tachiyomi.extension.all.peppercarrot";
const PEPPER_JAR:&str="2167649fd5fbbf6e881ab3504051bfccba940e13ab63332a410555f70fe572f4";
const PEPPER_DESCRIPTOR:&str="c1197321894399e4d4841276079438411db17ce627dd023cd9560f7db2f7afd6";
const PEPPER_COVER:&str="ad925a7d72020473b65911046f2b4edd2028c596fb8999793b778d99f4309f4b";
const PEPPER_ORIGIN:&str="https://www.peppercarrot.com";
const PEPPER_COVER_PATH:&str="/0_sources/0ther/artworks/low-res/2016-02-24_vertical-cover_remake_by-David-Revoy.jpg";
const PEPPER_RUNTIME:&str="3c6622b028db43029da936639a1c7d76d1532ea88e0c227b66b04d5b53d0cef5";
fn exact_pepper_descriptor(d:&PolicyDescriptor)->bool{
    d.source()==PEPPER_SOURCE&&d.package()==PEPPER_PACKAGE&&d.version_code()==106002&&encode_sha(d.package_sha256())==PEPPER_JAR&&
        encode_sha(d.catalog_digest())==PEPPER_DESCRIPTOR&&d.source_ids().len()==1&&d.source_ids().contains("279282683217001983")&&
        d.capabilities()==POPULAR|DETAILS|PAGES|IMAGE&&d.metadata_origins()==[PEPPER_ORIGIN]&&d.media_origins()==[PEPPER_ORIGIN]&&
        d.exact_static_scope()==Some(("en","/en/webcomic/ep01_Potion-of-Flight.html"))&&!d.reviewable_media()
}
fn exact_pepper_approval(d:&PolicyDescriptor,a:SourceApproval<'_>)->bool{
    exact_pepper_descriptor(d)&&a.source==d.source()&&a.package==d.package()&&a.version_code==d.version_code()&&a.package_sha256==d.package_sha256()&&
        a.catalog_digest==d.catalog_digest()&&a.capabilities==d.capabilities()&&a.metadata_origins==[PEPPER_ORIGIN]&&a.media_origins==[PEPPER_ORIGIN]
}
#[cfg(all(windows,feature="native-reader"))]
const PEPPER_COVER_BYTES:&[u8]=include_bytes!("../../../reader-policies/covers/ad925a7d72020473b65911046f2b4edd2028c596fb8999793b778d99f4309f4b.json");
/// The exact newly reviewed descriptor and cover manifest must be part of this
/// same build. Used also by source permission review text; not an authority mint.
#[cfg(all(windows,feature="native-reader"))]
pub(crate) fn reviewed_pepper_cover_scope(d:&PolicyDescriptor)->bool{
    option_env!("TSUGI_NATIVE_READER_POLICY_CATALOG_SHA256")==Some("e2f88b2f73b29176fa6d94e145302f24df3891148043ebab18f037ea57532f9d")&&
        exact_pepper_descriptor(d)&&encode_sha(Sha256::digest(PEPPER_COVER_BYTES).into())==PEPPER_COVER&&
        crate::read_scancore_parent::factory::ReviewedScancoreScope::for_source("279282683217001983").is_some_and(|s|s.matches_descriptor(d))
}
// Conservative segment intersection: any reviewed parameter is a wildcard.
// Treat literal case/trailing slash aliases as overlapping even though native
// exact route matching is stricter. Unknown dynamic media cannot prove disjointness.
fn possibly_overlap(a:&str,b:&str)->bool{
    let a=a.trim_end_matches('/').split('/').collect::<Vec<_>>();
    let b=b.trim_end_matches('/').split('/').collect::<Vec<_>>();
    a.len()==b.len()&&a.iter().zip(b).all(|(a,b)|a.starts_with('{')||b.starts_with('{')||a.eq_ignore_ascii_case(b))
}
impl CoverGrant{
    #[cfg(test)]
    pub(crate) fn authored(bytes:&[u8],expected:[u8;32],descriptor:&PolicyDescriptor,epoch:[u8;32])->Result<Self,Failure>{
        Self::validated_manifest(bytes,expected,descriptor,epoch)
    }
    fn validated_manifest(bytes:&[u8],expected:[u8;32],descriptor:&PolicyDescriptor,epoch:[u8;32])->Result<Self,Failure>{
        if bytes.is_empty()||bytes.len()>MAX_POLICY||expected==[0;32]||epoch==[0;32]||
            <[u8;32]>::from(Sha256::digest(bytes))!=expected||descriptor.spec.family!=Family::Declarative||descriptor.spec.dynamic_media{
            return Err(Failure::Rejected)
        }
        let m:CoverManifest=serde_json::from_slice(bytes).map_err(|_|Failure::Rejected)?;
        if m.schema!=1||m.role!="cover"||m.source!=descriptor.source.to_string()||m.package!=descriptor.package||
            m.version_code!=descriptor.version_code||m.package_sha256!=encode_sha(descriptor.package_sha256)||
            m.catalog_digest!=encode_sha(descriptor.catalog_digest)||m.routes.is_empty()||m.routes.len()>MAX_ROUTES{return Err(Failure::Rejected)}
        for (i,r) in m.routes.iter().enumerate(){
            validate_media(r)?;
            if descriptor.spec.routes.iter().any(|v|v.origin==r.origin&&possibly_overlap(&v.path,&r.path))||
                descriptor.spec.media.iter().chain(descriptor.spec.page_resolver.iter()).any(|v|v.origin==r.origin&&possibly_overlap(&v.path,&r.path))||
                m.routes[..i].iter().any(|v|v.origin==r.origin&&possibly_overlap(&v.path,&r.path)){return Err(Failure::Rejected)}
        }
        if m.routes.iter().map(|r|&r.origin).collect::<HashSet<_>>().len()>MAX_ORIGINS{return Err(Failure::Rejected)}
        Ok(Self{source:descriptor.source,sha:descriptor.package_sha256,catalog:descriptor.catalog_digest,policy:expected,epoch,routes:m.routes,
            production_binding:None,production_runtime:None})
    }
    /// Narrow product-only cover capability. No caller path/URL, manifest,
    /// raw approval booleans or authored grant. Re-resolve current retained
    /// catalog, active held registry artifact, exact user origin consent and
    /// live contained owner on every derivation. Actor supplies a new opaque
    /// epoch on each owner/consent lifecycle and clears its cover book on revoke.
    #[cfg(all(windows,feature="native-reader"))]
    pub(crate) fn reviewed_pepper(state:&crate::read_native_state::NativeReaderState,
        catalog:&crate::read_native_host_runtime::NativePolicyCatalog,
        artifact:&mut crate::read_native_state::registry::artifact::production::ActiveArtifact,
        host:&crate::read_scancore_parent::factory::ScancoreContainedHost,epoch:[u8;32])->Result<Self,Failure>{
        if epoch==[0;32]||host.source()!=PEPPER_SOURCE||host.jar_sha()!=PEPPER_JAR{return Err(Failure::Rejected)}
        let d=state.descriptor_for_source(catalog,"279282683217001983").map_err(|_|Failure::Rejected)?.ok_or(Failure::Rejected)?;
        if !reviewed_pepper_cover_scope(&d){return Err(Failure::Rejected)}
        let approval=state.load_source_permissions(&d).map_err(|_|Failure::Rejected)?.ok_or(Failure::Rejected)?;
        if !exact_pepper_approval(&d,approval.as_broker_approval()){return Err(Failure::Rejected)}
        let proof=state.scancore_registry_proof(artifact,&d).map_err(|_|Failure::Rejected)?;
        let launch=proof.launch();
        if proof.repo()!="https://github.com/keiyoushi/extensions/raw/repo/index.pb"||proof.selected_source()!="279282683217001983"||
            launch.package()!=PEPPER_PACKAGE||launch.version_code()!=106002||launch.version_name()!="1.6.2"||launch.jar_size()!=194896||
            launch.jar_sha()!=PEPPER_JAR||launch.signer_sha()!="9add655a78e96c4ec7a53ef89dccb557cb5d767489fac5e785d671a5a75d4da2"||
            launch.source_ids()!=d.source_ids()||proof.sources().len()!=1||!proof.sources().get("279282683217001983").is_some_and(|(lang,home)|lang=="all"&&home==PEPPER_ORIGIN){return Err(Failure::Rejected)}
        host.validate_current(&proof,&d).map_err(|_|Failure::Rejected)?;
        let binding=host.actor_binding();let admission=host.admission();let runtime=admission.runtime_sha();
        if binding.source!=PEPPER_SOURCE||binding.package_sha256!=d.package_sha256()||binding.generation==0||
            !admission.matches(&binding,"all")||encode_sha(runtime)!=PEPPER_RUNTIME{return Err(Failure::Rejected)}
        let pin=Sha256::digest(PEPPER_COVER_BYTES).into();
        let mut grant=Self::validated_manifest(PEPPER_COVER_BYTES,pin,&d,epoch)?;
        if grant.routes.len()!=1||grant.routes[0].origin!=PEPPER_ORIGIN||grant.routes[0].path!=PEPPER_COVER_PATH{return Err(Failure::Rejected)}
        grant.production_binding=Some(binding);grant.production_runtime=Some(runtime);Ok(grant)
    }
    fn url(&self,raw:&str)->Result<Url,Failure>{
        let url=strict_media_url(raw)?;
        if url.path_segments().is_none_or(|parts|parts.into_iter().any(|p|{
            let x=p.to_ascii_lowercase();
            ["token-","token_","session-","session_","auth-","auth_","eyj"].iter().any(|v|x.starts_with(v))||
                p.len()>64&&p.bytes().any(|b|b.is_ascii_digit())&&p.bytes().any(|b|b.is_ascii_alphabetic())
        }))||self.routes.iter().filter(|r|r.origin==url.origin().ascii_serialization()&&path_matches(&r.path,url.path())).count()!=1{
            return Err(Failure::Rejected)
        } Ok(url)
    }
}
#[derive(Clone)]
pub(crate) struct CoverReceipt{
    binding:ActorBinding, catalog:[u8;32],policy:[u8;32],epoch:[u8;32],runtime:[u8;32],
    manga:i32,locator:String,language:String,row:[u8;32],url:String,tag:[u8;32],
}
impl CoverReceipt{pub(crate) fn image_url(&self)->&str{&self.url}}
pub(crate) struct CurrentRow<'a>{
    pub(crate) manga:StoredMangaTarget<'a>,pub(crate) row:&'a Value,pub(crate) language:&'a str,
    pub(crate) runtime:[u8;32],
}
impl ManifestSourceBroker{
    fn cover_row(&self,b:&ActorBinding,c:&CurrentRow<'_>,grant:&CoverGrant)->Result<([u8;32],Url),Failure>{
        self.manga(b,&c.manga)?;
        match (&grant.production_binding,grant.production_runtime){
            (Some(owner),Some(runtime)) if owner==b&&runtime==c.runtime&&c.language=="all"=>{},
            (None,None)=>{if !cfg!(test){return Err(Failure::Rejected)}},
            _=>return Err(Failure::Rejected),
        }
        if self.fixed.is_some()||self.source!=grant.source||self.sha!=grant.sha||self.catalog_digest!=grant.catalog||
            c.runtime==[0;32]||c.language.is_empty()||c.language.len()>32||
            !c.language.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-')||
            c.row.get("url").and_then(Value::as_str)!=Some(c.manga.manga_locator){return Err(Failure::Rejected)}
        let bytes=serde_json::to_vec(c.row).map_err(|_|Failure::Rejected)?;
        if bytes.is_empty()||bytes.len()>48*1024{return Err(Failure::Rejected)}
        let raw=c.row.get("thumbnailUrl").and_then(Value::as_str).ok_or(Failure::Rejected)?;
        Ok((Sha256::digest(bytes).into(),grant.url(raw)?))
    }
    // Call only from trusted successful metadata completion after DB upsert.
    pub(crate) fn accept_scancore_cover(&self,b:&ActorBinding,c:&CurrentRow<'_>,grant:&CoverGrant,op:ReaderOp,result:&Value,tag:[u8;32])->Result<CoverReceipt,Failure>{
        if tag==[0;32]{return Err(Failure::Rejected)}
        match op{
            ReaderOp::Catalogue if self.capabilities&(POPULAR|SEARCH)!=0=>{
                let rows=result.get("mangas").and_then(Value::as_array).filter(|r|r.len()<=256).ok_or(Failure::Rejected)?;
                let mut matching=rows.iter().filter(|r|r.get("url").and_then(Value::as_str)==Some(c.manga.manga_locator));
                if matching.next()!=Some(c.row)||matching.next().is_some(){return Err(Failure::Rejected)}
            },
            ReaderOp::Details if self.capabilities&DETAILS!=0=>{
                if result.get("manga")!=Some(c.row){return Err(Failure::Rejected)}
            },
            _=>return Err(Failure::Rejected)
        }
        let (row,url)=self.cover_row(b,c,grant)?;
        Ok(CoverReceipt{binding:b.clone(),catalog:grant.catalog,policy:grant.policy,epoch:grant.epoch,runtime:c.runtime,
            manga:c.manga.manga_handle,locator:c.manga.manga_locator.into(),language:c.language.into(),row,url:url.to_string(),tag})
    }
    pub(crate) fn verify_scancore_cover(&self,b:&ActorBinding,c:&CurrentRow<'_>,grant:&CoverGrant,r:&CoverReceipt,tag:[u8;32])->Result<(),Failure>{
        let (row,url)=self.cover_row(b,c,grant)?;
        if tag!=r.tag||*b!=r.binding||grant.catalog!=r.catalog||grant.policy!=r.policy||grant.epoch!=r.epoch||c.runtime!=r.runtime||
            c.manga.manga_handle!=r.manga||c.manga.manga_locator!=r.locator||c.language!=r.language||row!=r.row||url.as_str()!=r.url{return Err(Failure::Rejected)}
        Ok(())
    }
    pub(crate) fn begin_scancore_cover(&self,b:ActorBinding,c:&CurrentRow<'_>,grant:&CoverGrant,r:&CoverReceipt,tag:[u8;32],seq:u64,deadline:Instant)->Result<BrokerOperation<'_>,Failure>{
        self.verify_scancore_cover(&b,c,grant,r,tag)?;
        let url=grant.url(r.image_url())?;
        let route=Route{host:url.host_str().ok_or(Failure::Rejected)?.to_owned(),path:url.path().to_owned(),methods:&[Method::Get],
            query_keys:&[],post_keys:&[],kind:Kind::Image,max_response:4*1024*1024,referrer_paths:&[],allow_rsc:false,require_rsc:false,
            request_shape:None,expected_query:Some(BTreeMap::new())};
        let broker=self.broker.as_ref().ok_or(Failure::Rejected)?;
        // The pinned Pepper extension supplies its own root Referer. Strict manifest
        // admission strips this exact hint before sending, as for the reviewed pages.
        if grant.production_binding.is_some() && grant.source==PEPPER_SOURCE && url.as_str()==format!("{PEPPER_ORIGIN}{PEPPER_COVER_PATH}"){
            return broker.begin_routes_mode(b,seq,ReaderOp::Cover,None,deadline,vec![route],true)
        }
        broker.begin_scancore_cover_routes(b,seq,deadline,vec![route])
    }
}

#[cfg(test)]
pub(crate) mod tests{
    use super::*;
    use serde_json::json;
    use image::{DynamicImage,RgbImage,Rgb,ImageFormat,GenericImageView};
    use std::io::Cursor;
    pub(crate) fn fixture()->(ManifestSourceBroker,CoverGrant,ActorBinding){fixture_mode(false)}
    pub(crate) fn fixture_mode(same_origin:bool)->(ManifestSourceBroker,CoverGrant,ActorBinding){
        let sha=[7;32];let package="com.tsugi.fixture.scancore";let ids=BTreeSet::from(["42".into()]);
        let origin="https://fixture.example.com";
        let doc=json!({"schema":1,"package":package,"version_code":106001,"package_sha256":encode_sha(sha),
            "sources":[{"id":"42","rate_ms":250,"manga_locator":"/series/{id}","chapter_locator":"/chapter/{id}",
                "routes":[{"mode":"popular","origin":origin,"path":"/popular","query":[]},
                    {"mode":"details","origin":origin,"path":"/series/{m0}","query":[]},
                    {"mode":"pages","origin":origin,"path":"/chapter/{c0}/pages","query":[]}],
                "media":[{"origin":origin,"path":"/img/{id}"}],"page_resolver":[{"origin":origin,"path":"/page/{id}"}]}]});
        let p=serde_json::to_vec(&doc).unwrap();
        let d=load_reviewed_policy(&p,Sha256::digest(&p).into(),package,106001,sha,&ids).unwrap();
        let origins=[origin.to_owned()];let broker=ManifestSourceBroker::from_approved(&d[0],SourceApproval{
            source:42,package,version_code:106001,package_sha256:sha,catalog_digest:d[0].catalog_digest(),
            metadata_origins:&origins,media_origins:&origins,capabilities:POPULAR|DETAILS|PAGES|IMAGE}).unwrap();
        let manifest=json!({"schema":1,"role":"cover","source":"42","package":package,"version_code":106001,
            "package_sha256":encode_sha(sha),"catalog_digest":encode_sha(d[0].catalog_digest()),
            "routes":[{"origin":"https://covers.fixture.example.com","path":"/covers/{id}"}]});
        let p=serde_json::to_vec(&manifest).unwrap();let digest=Sha256::digest(&p).into();
        assert!(CoverGrant::authored(&p,[0;32],&d[0],[3;32]).is_err());
        assert!(CoverGrant::authored(&p,digest,&d[0],[0;32]).is_err());
        let mut same=manifest.clone();same["routes"][0]["origin"]=json!(origin);
        let mut dynamic_doc=doc.clone();dynamic_doc["sources"][0]["dynamic_media"]=json!(true);
        dynamic_doc["sources"][0].as_object_mut().unwrap().remove("page_resolver");
        let dynamic_bytes=serde_json::to_vec(&dynamic_doc).unwrap();
        let dynamic=load_reviewed_policy(&dynamic_bytes,Sha256::digest(&dynamic_bytes).into(),package,106001,sha,&ids).unwrap();
        let mut dynamic_cover=manifest.clone();dynamic_cover["catalog_digest"]=json!(encode_sha(dynamic[0].catalog_digest()));
        let dynamic_cover=serde_json::to_vec(&dynamic_cover).unwrap();
        assert!(CoverGrant::authored(&dynamic_cover,Sha256::digest(&dynamic_cover).into(),&dynamic[0],[3;32]).is_err());
        let same_bytes=serde_json::to_vec(&same).unwrap();
        let same_grant=CoverGrant::authored(&same_bytes,Sha256::digest(&same_bytes).into(),&d[0],[3;32]).unwrap();
        assert!(same_grant.url("https://fixture.example.com/covers/one.png").is_ok());
        assert!(same_grant.url("https://fixture.example.com/img/one.png").is_err());
        for path in ["/img/{id}","/page/{id}","/series/{id}","/IMG/one.png","/chapter/{id}/pages"]{
            let mut bad=same.clone();bad["routes"][0]["path"]=json!(path);
            let bad=serde_json::to_vec(&bad).unwrap();
            assert!(CoverGrant::authored(&bad,Sha256::digest(&bad).into(),&d[0],[3;32]).is_err(),"{path}");
        }
        (broker,if same_origin{same_grant}else{CoverGrant::authored(&p,digest,&d[0],[3;32]).unwrap()},ActorBinding{source:42,package_sha256:sha,generation:7})
    }
    fn current<'a>(b:&ActorBinding,id:i32,locator:&'a str,row:&'a Value)->CurrentRow<'a>{
        CurrentRow{manga:StoredMangaTarget{source:b.source,package_sha256:b.package_sha256,generation:b.generation,
            manga_handle:id,manga_locator:locator},row,language:"en",runtime:[9;32]}
    }
    fn frame(b:&ActorBinding,outer:u64,nested:u64,url:&str,headers:Value)->Vec<u8>{
        let meta=serde_json::to_vec(&json!({"version":1,"seq":nested,"source":b.source.to_string(),"method":"GET","url":url,"headers":headers,"body_len":0})).unwrap();
        let mut f=vec![2,CALLBACK_OP];f.extend_from_slice(&outer.to_be_bytes());f.extend_from_slice(&b.source.to_be_bytes());
        f.extend_from_slice(&[4,1,ReaderOp::Cover as u8]);f.extend_from_slice(&nested.to_be_bytes());
        f.extend_from_slice(&(meta.len() as u32).to_be_bytes());f.extend_from_slice(&0u32.to_be_bytes());f.extend(meta);f
    }
    #[test]
    fn legacy_reviewed_cover_preserves_explicit_referrer(){
        let (p,_,b)=fixture();let stop=AtomicBool::new(false);
        let url="https://fixture.example.com/img/legacy.png";
        let referer="https://fixture.example.com/series/1";
        let route=Route{host:"fixture.example.com".into(),path:"/img/legacy.png".into(),methods:&[Method::Get],
            query_keys:&[],post_keys:&[],kind:Kind::Image,max_response:4*1024*1024,
            referrer_paths:&["/series/{id}"],allow_rsc:false,require_rsc:false,request_shape:None,expected_query:Some(BTreeMap::new())};
        let op=p.broker.as_ref().unwrap().begin_routes(b.clone(),1,ReaderOp::Cover,Some(referer),Instant::now()+Duration::from_secs(8),vec![route]).unwrap();
        assert_eq!(op.broker.policy.operation_referrer.as_deref(),Some(referer));
        let reply=op.callback_execute(&b,&frame(&b,1,1,url,json!([{"name":"Referer","value":referer}])),&stop,|m,body|{
            op.broker.execute_with_send(m,body,&stop,|admitted,_,_,_|{
                assert_eq!(admitted.url.as_str(),url);
                assert!(admitted.headers.iter().any(|(name,value)|name.eq_ignore_ascii_case("referer")&&value==referer));
                Ok(Hop::Reply{status:200,mime:Some("image/png".into()),body:super::super::scancore_page::tests::AUTHORED_PNG.to_vec()})
            })
        }).unwrap();
        assert_eq!(reply.refusal,None);
    }
    #[test]
    fn exact_distinct_cover_rows_and_callback_bytes(){
        let(p,g,b)=fixture();let stop=AtomicBool::new(false);let deadline=Instant::now()+Duration::from_secs(8);
        let rows=[json!({"url":"/series/1","title":"A","thumbnailUrl":"https://covers.fixture.example.com/covers/one.png"}),
            json!({"url":"/series/2","title":"B","thumbnailUrl":"https://covers.fixture.example.com/covers/two.png"})];
        let result=json!({"mangas":rows});
        for (i,pixel) in [[12,34,56],[65,43,21]].iter().enumerate(){
            let locator=rows[i]["url"].as_str().unwrap();let c=current(&b,11+i as i32,locator,&rows[i]);
            let tag=[10+i as u8;32];let r=p.accept_scancore_cover(&b,&c,&g,ReaderOp::Catalogue,&result,tag).unwrap();
            let url=r.image_url();let other=rows[1-i]["thumbnailUrl"].as_str().unwrap();
            let op=p.begin_scancore_cover(b.clone(),&c,&g,&r,tag,1+i as u64,deadline).unwrap();
            assert!(op.broker.policy.route(other,Method::Get).is_err());
            assert!(op.broker.policy.route(url,Method::Post).is_err());
            assert!(op.broker.policy.route(&format!("{url}?token=x"),Method::Get).is_err());
            assert!(!op.broker.policy.allow_redirect&&op.broker.policy.referrer_hosts.is_empty());
            let mut authored=Cursor::new(Vec::new());
            DynamicImage::ImageRgb8(RgbImage::from_pixel(2,3,Rgb(*pixel))).write_to(&mut authored,ImageFormat::Png).unwrap();
            let png=authored.into_inner();
            let mut next=1;
            for headers in [json!([{"name":"Cookie","value":"x=y"}]),json!([{"name":"Authorization","value":"Bearer x"}]),json!([{"name":"Referer","value":"https://fixture.example.com/"}])]{
                let denied=op.callback_execute(&b,&frame(&b,1+i as u64,next,url,headers),&stop,|m,body|op.broker.execute_with_send(m,body,&stop,|_,_,_,_|panic!("denied header must not send"))).unwrap();
                assert_eq!(denied.refusal,Some(Failure::Rejected));next+=1;
            }
            let denied=op.callback_execute(&b,&frame(&b,1+i as u64,next,other,json!([])),&stop,|m,body|op.broker.execute_with_send(m,body,&stop,|_,_,_,_|panic!("wrong manga URL must not send"))).unwrap();
            assert_eq!(denied.refusal,Some(Failure::Rejected));next+=1;
            let denied=op.callback_execute(&b,&frame(&b,1+i as u64,next,url,json!([])),&stop,|m,body|op.broker.execute_with_send(m,body,&stop,|_,_,_,_|Ok(Hop::Redirect(other.to_owned())))).unwrap();
            assert_eq!(denied.refusal,Some(Failure::Rejected));next+=1;
            let reply=op.callback_execute(&b,&frame(&b,1+i as u64,next,url,json!([])),&stop,|m,body|{
                op.broker.execute_with_send(m,body,&stop,|a,_,_,_|{
                    assert_eq!(a.url.as_str(),url);Ok(Hop::Reply{status:200,mime:Some("image/png".into()),body:png.clone()})
                })
            }).unwrap();
            assert_eq!(reply.refusal,None);assert!(reply.bytes.ends_with(&png));
            let decoded=image::load_from_memory_with_format(&reply.bytes[reply.bytes.len()-png.len()..],ImageFormat::Png).unwrap();
            assert_eq!(decoded.dimensions(),(2,3));assert_eq!(&decoded.get_pixel(1,2).0[..3],pixel);
            drop(op);
            let bad=current(&b,12+i as i32,locator,&rows[i]);assert!(p.verify_scancore_cover(&b,&bad,&g,&r,tag).is_err());
            let mut changed=rows[i].clone();changed["title"]=json!("Changed");
            assert!(p.verify_scancore_cover(&b,&current(&b,11+i as i32,locator,&changed),&g,&r,tag).is_err());
            let mut stale=b.clone();stale.generation+=1;
            assert!(p.verify_scancore_cover(&stale,&current(&stale,11+i as i32,locator,&rows[i]),&g,&r,tag).is_err());
            let mut wrong=b.clone();wrong.source=43;
            assert!(p.verify_scancore_cover(&wrong,&current(&wrong,11+i as i32,locator,&rows[i]),&g,&r,tag).is_err());
            assert!(p.verify_scancore_cover(&b,&c,&g,&r,[99;32]).is_err());
            let mut wrong=current(&b,11+i as i32,locator,&rows[i]);wrong.runtime=[88;32];
            assert!(p.verify_scancore_cover(&b,&wrong,&g,&r,tag).is_err());
            wrong.runtime=[9;32];wrong.language="fr";
            assert!(p.verify_scancore_cover(&b,&wrong,&g,&r,tag).is_err());
            let changed_grant=CoverGrant{source:g.source,sha:g.sha,catalog:g.catalog,policy:g.policy,epoch:[44;32],routes:g.routes.clone(),production_binding:g.production_binding.clone(),production_runtime:g.production_runtime};
            assert!(p.verify_scancore_cover(&b,&c,&changed_grant,&r,tag).is_err());

            assert!(p.accept_scancore_cover(&b,&c,&g,ReaderOp::Catalogue,&json!({"mangas":[rows[i],rows[i]]}),tag).is_err());
            let detail=p.accept_scancore_cover(&b,&c,&g,ReaderOp::Details,&json!({"manga":rows[i]}),tag).unwrap();
            assert_eq!(detail.image_url(),url);
        }
        let mut bad=rows[0].clone();bad["thumbnailUrl"]=json!("https://other.example.com/covers/one.png");
        assert!(p.accept_scancore_cover(&b,&current(&b,11,"/series/1",&bad),&g,ReaderOp::Details,&json!({"manga":bad}),[8;32]).is_err());
    }
}

#[cfg(test)]
mod pepper_product_cover_tests{
    use super::*;
    use serde_json::json;
    #[test]
    fn exact_product_cover_manifest_scope_approval_and_bound_owner(){
        let raw=include_bytes!("../../../reader-policies/manifests/c1197321894399e4d4841276079438411db17ce627dd023cd9560f7db2f7afd6.json");
        let cover=include_bytes!("../../../reader-policies/covers/ad925a7d72020473b65911046f2b4edd2028c596fb8999793b778d99f4309f4b.json");
        let mut sha=[0;32];for (i,b) in sha.iter_mut().enumerate(){*b=u8::from_str_radix(&PEPPER_JAR[i*2..i*2+2],16).unwrap();}
        let ids=BTreeSet::from([PEPPER_SOURCE.to_string()]);let d=load_reviewed_policy(raw,Sha256::digest(raw).into(),PEPPER_PACKAGE,106002,sha,&ids).unwrap();let d=&d[0];
        assert!(exact_pepper_descriptor(d));assert_eq!(encode_sha(Sha256::digest(cover).into()),PEPPER_COVER);
        let origins=[PEPPER_ORIGIN.to_owned()];let approval=|caps|SourceApproval{source:PEPPER_SOURCE,package:PEPPER_PACKAGE,version_code:106002,package_sha256:sha,catalog_digest:d.catalog_digest(),metadata_origins:&origins,media_origins:&origins,capabilities:caps};
        assert!(exact_pepper_approval(d,approval(29)));assert!(!exact_pepper_approval(d,approval(13)));
        assert!(!exact_pepper_approval(d,SourceApproval{media_origins:&[],..approval(29)}));
        assert!(!exact_pepper_approval(d,SourceApproval{catalog_digest:[8;32],..approval(29)}));
        assert!(!exact_pepper_approval(d,SourceApproval{source:42,..approval(29)}));
        assert!(!exact_pepper_approval(d,SourceApproval{package_sha256:[7;32],..approval(29)}));
        let broker=ManifestSourceBroker::from_approved(d,approval(29)).unwrap();
        let pin=Sha256::digest(cover).into();let mut g=CoverGrant::validated_manifest(cover,pin,d,[9;32]).unwrap();
        assert!(CoverGrant::validated_manifest(cover,[0;32],d,[9;32]).is_err());assert!(CoverGrant::validated_manifest(cover,pin,d,[0;32]).is_err());
        let cover_url=format!("{PEPPER_ORIGIN}{PEPPER_COVER_PATH}");assert!(g.url(&cover_url).is_ok());
        for bad in ["https://www.peppercarrot.com/0_sources/ep01_Potion-of-Flight/low-res/en_Pepper-and-Carrot_by-David-Revoy_E01.jpg","https://other.example.com/0_sources/0ther/artworks/low-res/2016-02-24_vertical-cover_remake_by-David-Revoy.jpg","https://www.peppercarrot.com/0_sources/0ther/artworks/low-res/2016-02-24_vertical-cover_remake_by-David-Revoy.jpg?x=1"]{assert!(g.url(bad).is_err());}
        let b=ActorBinding{source:PEPPER_SOURCE,package_sha256:sha,generation:7};let mut runtime=[0;32];for(i,v)in runtime.iter_mut().enumerate(){*v=u8::from_str_radix(&PEPPER_RUNTIME[i*2..i*2+2],16).unwrap();}
        // Test the production witness comparison without constructing any live authority.
        g.production_binding=Some(b.clone());g.production_runtime=Some(runtime);
        let row=json!({"url":"en","thumbnailUrl":cover_url});let c=CurrentRow{manga:StoredMangaTarget{source:PEPPER_SOURCE,package_sha256:sha,generation:7,manga_handle:11,manga_locator:"en"},row:&row,language:"all",runtime};
        let r=broker.accept_scancore_cover(&b,&c,&g,ReaderOp::Details,&json!({"manga":row}),[8;32]).unwrap();
        assert!(broker.verify_scancore_cover(&b,&c,&g,&r,[8;32]).is_ok());
        let op=broker.begin_scancore_cover(b.clone(),&c,&g,&r,[8;32],1,Instant::now()+Duration::from_secs(8)).unwrap();
        let policy=&op.broker.policy;
        assert!(policy.canonical_query&&!policy.allow_redirect);
        let clean=|name:&str,value:&str|clean_headers(policy,&policy.routes[0],Method::Get,&[Header{name:name.into(),value:value.into()}],&[]);
        let root=format!("{PEPPER_ORIGIN}/");
        assert!(clean("Referer",&root).unwrap().iter().all(|(name,_)|name=="accept"));
        assert!(clean("Referer",&cover_url).is_err());
        assert!(clean("Referer","https://other.example.com/").is_err());
        assert!(clean("Origin",PEPPER_ORIGIN).is_err());
        let wrong=CurrentRow{runtime:[8;32],manga:StoredMangaTarget{source:PEPPER_SOURCE,package_sha256:sha,generation:7,manga_handle:11,manga_locator:"en"},row:&row,language:"all"};assert!(broker.verify_scancore_cover(&b,&wrong,&g,&r,[8;32]).is_err());
        let wrong_lang=CurrentRow{runtime,manga:StoredMangaTarget{source:PEPPER_SOURCE,package_sha256:sha,generation:7,manga_handle:11,manga_locator:"en"},row:&row,language:"en"};assert!(broker.cover_row(&b,&wrong_lang,&g).is_err());
        let changed=ActorBinding{generation:8,..b.clone()};let new=CurrentRow{manga:StoredMangaTarget{source:PEPPER_SOURCE,package_sha256:sha,generation:8,manga_handle:11,manga_locator:"en"},row:&row,language:"all",runtime};assert!(broker.cover_row(&changed,&new,&g).is_err());
    }
}
