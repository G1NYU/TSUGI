//! TEST ONLY. Original authored free-only response fixtures. Never network.
use super::*;
use std::collections::BTreeMap;
pub(crate) const SOURCE:i64=299423548273637501;
pub(crate) const SOURCE_TEXT:&str="299423548273637501";
pub(crate) const JAR_SHA:&str="58498285b0dd059f32d60b6cc9ce296f0988b0d6cb37068ce40563806e02d4ed";
pub(crate) const ORIGIN:&str="https://comic-growl.com";
pub(crate) const POLICY:&[u8]=include_bytes!("comicgrowl-test-only-policy.json");
pub(crate) const POLICY_SHA:&str="cc72de64716f5ca4718c0da0c5178a82c7ff95dea27c4c8f9902dc533b5273db";
const FIXTURE:&[u8]=include_bytes!("comicgrowl-authored-fixture.json");
pub(crate) fn fixture()->serde_json::Value {serde_json::from_slice(FIXTURE).expect("fixed authored test fixture")}
fn unhex(s:&str)->Vec<u8>{(0..s.len()).step_by(2).map(|i|u8::from_str_radix(&s[i..i+2],16).expect("fixed authored bytes")).collect()}
pub(crate) fn png(slot:usize)->Vec<u8>{let f=fixture();let row=f["routes"].as_array().unwrap().iter().find(|r|r["slot"].as_u64()==Some(slot as u64)).unwrap();unhex(row["body_hex"].as_str().unwrap())}
pub(crate) fn callback(op:&BrokerOperation<'_>,binding:&ActorBinding,f:&[u8],cancel:&AtomicBool)->Result<CallbackReply,Failure>{
    let actual=binding.package_sha256.iter().map(|b|format!("{b:02x}")).collect::<String>();
    if binding.source!=SOURCE||actual!=JAR_SHA{return Err(Failure::Rejected)}
    op.callback_execute(binding,f,cancel,|meta,body|{
        // Closed test diagnostics only, after real callback identity/framing.
        // A dry header check with only the exact root hint removed tells us
        // whether that alone caused rejection. Never use it to authorize send.
        let wire:WireRequest=serde_json::from_slice(meta).map_err(|_|Failure::Rejected)?;
        let has_root=|h:&Header|h.name.eq_ignore_ascii_case("referer")&&h.value==format!("{ORIGIN}/");
        let route=op.broker.policy.route(&wire.url,wire.method);
        let (headers_ok,without_root)=if let Ok((_,route))=&route {
            let filtered=wire.headers.iter().filter(|h|!has_root(h)).map(|h|Header{name:h.name.clone(),value:h.value.clone()}).collect::<Vec<_>>();
            (clean_headers(&op.broker.policy,route,wire.method,&wire.headers,body).is_ok(),clean_headers(&op.broker.policy,route,wire.method,&filtered,body).is_ok())
        }else{(false,false)};
        eprintln!("COMICGROWL_FIXTURE_PREFLIGHT op={:?} route={} headers={} exact_root_hint={} without_hint={}",op.op,route.is_ok(),headers_ok,wire.headers.iter().any(has_root),without_root);
        op.broker.execute_with_send(meta,body,cancel,|admitted,method,body,_|{
        if method!=Method::Get||!body.is_empty()||admitted.url.origin().ascii_serialization()!=ORIGIN{return Err(Failure::Rejected)}
        let pairs=admitted.url.query_pairs().map(|(k,v)|(k.into_owned(),v.into_owned())).collect::<Vec<_>>();
        let query=pairs.iter().cloned().collect::<BTreeMap<_,_>>();if query.len()!=pairs.len(){return Err(Failure::Rejected)}
        let data=fixture();let opname=format!("{:?}",op.op);
        let row=data["routes"].as_array().unwrap().iter().find(|r|r["operation"].as_str()==Some(opname.as_str())&&
            r["path"].as_str()==Some(admitted.url.path())&&serde_json::to_value(&query).ok().as_ref()==Some(&r["decoded_query"])).ok_or(Failure::Rejected)?;
        // A provider-root hint, if present, must never reach actual send.
        assert!(admitted.headers.iter().all(|(name,_)|!name.eq_ignore_ascii_case("referer")&&!name.eq_ignore_ascii_case("origin")));
        if op.op==ReaderOp::Image {
            let adjacent=if admitted.url.path().ends_with("/1.png"){"/owned-tsugi-fixture-pages/2.png"}else{"/owned-tsugi-fixture-pages/1.png"};
            assert!(op.broker.policy.route(&format!("{ORIGIN}{adjacent}"),Method::Get).is_err());
            assert!(op.broker.policy.route("https://foreign.example.com/owned-tsugi-fixture-pages/1.png",Method::Get).is_err());
        }
        let mime=row["mime"].as_str().ok_or(Failure::Rejected)?;
        let bytes=if mime=="image/png"{unhex(row["body_hex"].as_str().ok_or(Failure::Rejected)?)}else{serde_json::to_vec(&row["body"]).map_err(|_|Failure::Rejected)?};
        eprintln!("COMICGROWL_FIXTURE_ADMITTED op={:?}",op.op);
        Ok(Hop::Reply{status:200,mime:Some(mime.into()),body:bytes})
        })
    })
}
