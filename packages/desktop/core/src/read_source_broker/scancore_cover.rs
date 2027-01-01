//! Dormant cover route and row receipt. No renderer or production grant mint.
use super::*;
use serde_json::Value;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CoverManifest{
    schema:u8, role:String, source:String, package:String,version_code:i64,
    package_sha256:String,catalog_digest:String,routes:Vec<MediaSpec>,
}
/// Only constructed in test; future native consent must separately pin these
/// exact reviewed bytes and source identity, not infer from observed URLs.
pub(crate) struct CoverGrant{
    source:i64,sha:[u8;32],catalog:[u8;32],policy:[u8;32],epoch:[u8;32],routes:Vec<MediaSpec>,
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
        if bytes.is_empty()||bytes.len()>MAX_POLICY||expected==[0;32]||epoch==[0;32]||
            <[u8;32]>::from(Sha256::digest(bytes))!=expected||descriptor.spec.family!=Family::Declarative{
            return Err(Failure::Rejected)
        }
        let m:CoverManifest=serde_json::from_slice(bytes).map_err(|_|Failure::Rejected)?;
        if m.schema!=1||m.role!="cover"||m.source!=descriptor.source.to_string()||m.package!=descriptor.package||
            m.version_code!=descriptor.version_code||m.package_sha256!=encode_sha(descriptor.package_sha256)||
            m.catalog_digest!=encode_sha(descriptor.catalog_digest)||m.routes.is_empty()||m.routes.len()>MAX_ROUTES{return Err(Failure::Rejected)}
        for (i,r) in m.routes.iter().enumerate(){
            validate_media(r)?;
            if descriptor.spec.dynamic_media&&(descriptor.metadata_origins.contains(&r.origin)||descriptor.media_origins.contains(&r.origin))||
                descriptor.spec.routes.iter().any(|v|v.origin==r.origin&&possibly_overlap(&v.path,&r.path))||
                descriptor.spec.media.iter().chain(descriptor.spec.page_resolver.iter()).any(|v|v.origin==r.origin&&possibly_overlap(&v.path,&r.path))||
                m.routes[..i].iter().any(|v|v.origin==r.origin&&possibly_overlap(&v.path,&r.path)){return Err(Failure::Rejected)}
        }
        if m.routes.iter().map(|r|&r.origin).collect::<HashSet<_>>().len()>MAX_ORIGINS{return Err(Failure::Rejected)}
        Ok(Self{source:descriptor.source,sha:descriptor.package_sha256,catalog:descriptor.catalog_digest,policy:expected,epoch,routes:m.routes})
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
        self.broker.as_ref().ok_or(Failure::Rejected)?.begin_scancore_cover_routes(b,seq,deadline,vec![route])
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
            let changed_grant=CoverGrant{source:g.source,sha:g.sha,catalog:g.catalog,policy:g.policy,epoch:[44;32],routes:g.routes.clone()};
            assert!(p.verify_scancore_cover(&b,&c,&changed_grant,&r,tag).is_err());

            assert!(p.accept_scancore_cover(&b,&c,&g,ReaderOp::Catalogue,&json!({"mangas":[rows[i],rows[i]]}),tag).is_err());
            let detail=p.accept_scancore_cover(&b,&c,&g,ReaderOp::Details,&json!({"manga":rows[i]}),tag).unwrap();
            assert_eq!(detail.image_url(),url);
        }
        let mut bad=rows[0].clone();bad["thumbnailUrl"]=json!("https://other.example.com/covers/one.png");
        assert!(p.accept_scancore_cover(&b,&current(&b,11,"/series/1",&bad),&g,ReaderOp::Details,&json!({"manga":bad}),[8;32]).is_err());
    }
}
