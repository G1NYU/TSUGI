//! TEST ONLY: replay of independently accepted BaeToon contained publisher fixtures.
//! Response shapes from G1NYU/TSUGI a2d95d6c4087030bb6781a18c85688b49f3f7981,
//! tools/reader-containment/publisher-callback-fixture.hpp. No external traffic.
//! The real broker checks framing, binding, route, current operation, header policy
//! and rate before the deterministic fixture can return bytes. Production TLS
//! and MIME checks remain covered by separate broker transport tests.
use super::*;

pub(crate) const SOURCE:i64=6907136690809864188;
pub(crate) const SOURCE_TEXT:&str="6907136690809864188";
pub(crate) const PACKAGE:&str="eu.kanade.tachiyomi.extension.en.baetoon";
pub(crate) const JAR_SHA:&str="2d6134afb1bbcf90a1c3c0f96ab5d4f9d430727c39ea12d64f365f57e41b1458";
pub(crate) const JAR_SIZE:usize=205914;
pub(crate) const INDEX_SHA:&str="12798723a7c1d1e209affc7a5666c823fd33d08b8ededc9099821e2946d6fa7c";
pub(crate) const INDEX_SIZE:usize=1891428;
pub(crate) const SIGNER:&str="9add655a78e96c4ec7a53ef89dccb557cb5d767489fac5e785d671a5a75d4da2";
pub(crate) const REPO:&str="https://github.com/keiyoushi/extensions/raw/repo/index.json";
pub(crate) const JAR_URL:&str="https://github.com/keiyoushi/extensions/releases/download/19bb42f-0/tachiyomi-en.baetoon-v1.6.1.jar";
const PNG1:&str="89504e470d0a1a0a0000000d49484452000000020000000108020000007b40e8dd00000012494441547801010700f8ff001446641446640499017d6c9a11bd0000000049454e44ae426082";
const PNG2:&str="89504e470d0a1a0a0000000d49484452000000020000000108020000007b40e8dd00000012494441547801010700f8ff0064461464461405d9017deb1fdff40000000049454e44ae426082";
pub(crate) fn png(index:usize)->Vec<u8>{
    let hex=if index==0 {PNG1}else{PNG2};
    (0..hex.len()).step_by(2).map(|i|u8::from_str_radix(&hex[i..i+2],16).expect("fixed authored hex")).collect()
}

pub(crate) fn callback(op:&BrokerOperation<'_>,binding:&ActorBinding,f:&[u8],cancel:&AtomicBool)->Result<CallbackReply,Failure>{
    // Never let a different package/version or source use this replay transport.
    let actual=binding.package_sha256.iter().map(|b|format!("{b:02x}")).collect::<String>();
    if binding.source!=SOURCE||actual!=JAR_SHA{return Err(Failure::Rejected)}
    op.callback_execute(binding,f,cancel,|meta,body|op.broker.execute_with_send(meta,body,cancel,|admitted,method,body,_|{
        if method!=Method::Get||!body.is_empty(){return Err(Failure::Rejected)}
        let (mime,bytes)=match(op.op,admitted.url.as_str()){
            (ReaderOp::Catalogue,"https://baetoon.com/api/titles/search?sort=most-view&page=1&limit=24")=>
                ("application/json",br#"{"data":[{"id":"fixture-1","title":"Fixture First","coverNormal":"https://baetoon.com/fixture-cover-1.png","author":"Fixture Writer","tags":["Fixture"],"status":"ongoing"}],"pagination":{"page":1,"totalPages":2}}"#.to_vec()),
            (ReaderOp::Details,"https://baetoon.com/title-detail/fixture-1?_rsc")=>
                ("text/x-component",b"0:{\"id\":\"fixture-1\",\"title\":\"Fixture First\",\"author\":\"Fixture Writer\",\"description\":\"Original authored description\",\"status\":\"ongoing\",\"chapters\":[{\"number\":\"1\",\"title\":\"Chapter 1\",\"sources\":[{\"id\":\"fixture-chapter-a\",\"datetime\":\"2025-01-01T00:00:00Z\",\"sourceName\":\"Fixture Team A\"},{\"id\":\"fixture-chapter-b\",\"datetime\":\"2025-01-01T00:00:00Z\",\"sourceName\":\"Fixture Team B\"}]}]}\n".to_vec()),
            // Extend prior authored 2-page manifest by one inert page so middle isn't last.
            (ReaderOp::Pages,"https://baetoon.com/chapter-detail/fixture-chapter-a?_rsc")=>
                ("text/x-component",b"0:{\"seriesId\":\"fixture-1\",\"seriesTitle\":\"Fixture First\",\"pages\":[\"https://baetoon.com/fixture-page-1.png\",\"https://baetoon.com/fixture-page-2.png\",\"https://baetoon.com/fixture-page-3.png\"]}\n".to_vec()),
            (ReaderOp::Image,"https://baetoon.com/fixture-page-1.png")=>("image/png",png(0)),
            (ReaderOp::Image,"https://baetoon.com/fixture-page-2.png")=>("image/png",png(1)),
            _=>return Err(Failure::Rejected),
        };
        eprintln!("BAETOON_FIXTURE_ADMITTED op={:?}",op.op);
        Ok(Hop::Reply{status:200,mime:Some(mime.into()),body:bytes})
    }))
}
