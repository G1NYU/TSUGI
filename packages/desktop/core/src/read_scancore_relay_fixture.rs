// Authored-only actual native child stdio exercise; no production dispatch.
use super::*;
use crate::{read_native_host_transport::broker_lab::{ChapterTarget,MangaTarget},read_scancore_parent::{ScancorePageSession,ScancoreRuntimeAdmission,SessionPageRequest},
    read_source_broker::manifest::{load_reviewed_policy,ManifestSourceBroker,SourceApproval,SEARCH,DETAILS,PAGES,IMAGE}};
use sha2::{Digest,Sha256};
use std::{collections::BTreeSet,fs,io::{BufReader,Read},path::PathBuf,sync::{Arc,Mutex},time::Duration};

pub(crate) const BASE:&str="https://fixture.example.com";
pub(crate) const SOURCE:i64=2128163661150998060;
pub(crate) const PACKAGE:&str="com.tsugi.fixture.scancore";
pub(crate) struct FixtureContext{
    pub(crate) binding:ActorBinding,pub(crate) staged_jar:String,pub(crate) signer:String,
    pub(crate) evidence:PathBuf,pub(crate) stop:Arc<AtomicBool>,pub(crate) deadline:Arc<Mutex<Instant>>,
}
fn begin(ctx:&FixtureContext)->Result<Instant>{
    if ctx.stop.load(Ordering::Acquire){return Err(FAILED)}
    let due=Instant::now()+Duration::from_secs(15);*ctx.deadline.lock().map_err(|_|FAILED)?=due;Ok(due)
}
fn no_callback(relay:&mut MediaRelay,ctx:&FixtureContext,method:&str,params:Value,input:&mut impl Write,output:&mut impl BufRead)->Result<Value>{
    let due=begin(ctx)?;relay.outer=relay.outer.checked_add(1).ok_or(FAILED)?;
    write_line(input,&json!({"id":relay.outer,"method":method,"params":params}))?;
    let r:Response<Value>=serde_json::from_slice(&read_line(output,MAX_META)?).map_err(|_|FAILED)?;
    if r.id!=relay.outer||ctx.stop.load(Ordering::Acquire)||Instant::now()>=due{return Err(FAILED)}Ok(r.result)
}
fn sha(bytes:&[u8])->String{format!("{:x}",Sha256::digest(bytes))}
fn headers(frame:&[u8])->Result<()>{
    let meta:Value=serde_json::from_slice(frame.get(37..).ok_or(FAILED)?).map_err(|_|FAILED)?;
    if meta["headers"]!=json!([
        {"name":"accept","value":"application/json, image/png"},{"name":"accept-language","value":"en-US"},
        {"name":"user-agent","value":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36"}
    ]){return Err(FAILED)}Ok(())
}
fn authored_response(frame:&[u8],scope:&Scope<'_>,ctx:&FixtureContext,replies:&Value)->Result<Vec<u8>>{
    headers(frame)?;
    scope.scancore_fixture(frame,&ctx.stop,&|url|{
        let row=replies.get(url)?;
        Some((row["mime"].as_str()?.to_owned(),decode(row["hex"].as_str()?).ok()?))
    })
}
/// Test-only metadata prelude on the same live relay/owner and process-wide
/// counters. Exactly one native-authorized callback per authored route.
fn scoped_metadata(relay:&mut MediaRelay,ctx:&FixtureContext,broker:&Arc<ManifestSourceBroker>,op:Op,target:Target,method:&str,
    mut params:Value,input:&mut impl Write,output:&mut impl BufRead,replies:&Value)->Result<Value>{
    let due=begin(ctx)?;let seq=relay.outer.checked_add(1).ok_or(FAILED)?;
    let w=Work{op,seq,src:SOURCE,payload:vec![],broker:Some(BrokerPlan::Manifest{profile:broker.clone(),binding:ctx.binding.clone(),target}),
        cancel:ctx.stop.clone(),deadline:due};
    let scope=w.broker.as_ref().ok_or(FAILED)?.begin(op,SOURCE,seq,due)?;
    params["pkg"]=json!(PACKAGE);params["apk"]=json!(ctx.staged_jar);params["signer"]=json!(ctx.signer);params["source"]=json!(SOURCE.to_string());
    relay.outer=seq;write_line(input,&json!({"id":seq,"method":method,"params":params}))?;
    let ask:Ask=serde_json::from_slice(&read_line(output,MAX_META)?).map_err(|_|FAILED)?;
    let frame=relay.callback_frame(&w,ask,1)?;
    let reply=authored_response(&frame,&scope,ctx,replies)?;
    // Metadata MIME and envelope size are fixed; no arbitrary image/metadata
    // conversion or extra callback. The real broker authorized exact route
    // and canonical headers before our final authored response substitution.
    if reply.len()<40{return Err(FAILED)}
    let m=u16::from_be_bytes(reply[34..36].try_into().map_err(|_|FAILED)?) as usize;
    let size=u32::from_be_bytes(reply[36..40].try_into().map_err(|_|FAILED)?) as usize;
    if reply.get(40..40+m)!=Some(b"application/json".as_slice())||size>MAX_DOCUMENT{return Err(FAILED)}
    let answer=relay.callback_answer(&w,1,&reply)?;write_line(input,&answer)?;
    let r:Response<Value>=serde_json::from_slice(&read_line(output,MAX_LINE)?).map_err(|_|FAILED)?;
    if r.id!=seq{return Err(FAILED)}alive(&w)?;Ok(r.result)
}
pub(crate) fn run_fixture(ctx:FixtureContext,input:impl Write,output:impl Read,
    mut verify:impl FnMut(&str,&Value)->Result<ScancoreRuntimeAdmission>)->Result<(u64,u64)>{
    let mut input=input;let mut output=BufReader::new(output);
    // Exact fixture policy built from independently pinned signed fixture
    // identity, not from worker metadata. No broad origin grants.
    let pkg_sha=ctx.binding.package_sha256;
    let source=SOURCE.to_string();let ids=BTreeSet::from([source.clone()]);let origins=[BASE.to_owned()];
    let policy=json!({"schema":1,"package":PACKAGE,"version_code":1,"package_sha256":encode(&pkg_sha),
        "sources":[{"id":source,"rate_ms":250,"manga_locator":"/series/{id}","chapter_locator":"/chapter/{id}",
        "routes":[{"mode":"search","origin":BASE,"path":"/search","query":[{"key":"q","value":{"kind":"search"}}]},
            {"mode":"details","origin":BASE,"path":"/series/{m0}/chapters","query":[]},
            {"mode":"pages","origin":BASE,"path":"/chapter/{c0}/pages","query":[]}],
        "media":[{"origin":BASE,"path":"/img/{id}"}],"page_resolver":[{"origin":BASE,"path":"/page/{id}"}]}]});
    let policy=serde_json::to_vec(&policy).map_err(|_|FAILED)?;
    let p=load_reviewed_policy(&policy,Sha256::digest(&policy).into(),PACKAGE,1,pkg_sha,&ids).map_err(|_|FAILED)?;
    let broker=Arc::new(ManifestSourceBroker::from_approved(&p[0],SourceApproval{source:SOURCE,package:PACKAGE,version_code:1,
        package_sha256:pkg_sha,catalog_digest:p[0].catalog_digest(),metadata_origins:&origins,media_origins:&origins,capabilities:SEARCH|DETAILS|PAGES|IMAGE}).map_err(|_|FAILED)?);
    let replies:Value=serde_json::from_str(REPLIES).map_err(|_|FAILED)?;
    let expected:Value=serde_json::from_str(EXPECTED_PIXELS).map_err(|_|FAILED)?;
    let mut relay=MediaRelay{owner:Owner{binding:ctx.binding.clone(),package:PACKAGE.into(),jar:ctx.staged_jar.clone(),signer:ctx.signer.clone()},outer:0,ask:0,closed:false};
    let hello=no_callback(&mut relay,&ctx,"hello",json!({}),&mut input,&mut output)?;
    let host_version=hello["version"].as_str().ok_or(FAILED)?;
    if host_version!="21"{return Err(FAILED)}
    let inventory=no_callback(&mut relay,&ctx,"load",json!({"pkg":PACKAGE,"apk":ctx.staged_jar,"signer":ctx.signer}),&mut input,&mut output)?;
    // Actual parent factory witness verifies held runtime/JAR FileId+SHA,
    // exact selected source-language/base and inventory before first search.
    let admission=verify(host_version,&inventory)?;
    let catalogue=scoped_metadata(&mut relay,&ctx,&broker,Op::Catalogue,Target::Catalogue{page:1,search:Some("one".into())},
        "search",json!({"query":"one","page":1,"filters":[]}),&mut input,&mut output,&replies)?;
    let rows=catalogue["items"].as_array().filter(|v|v.len()==1).ok_or(FAILED)?;
    if rows[0]["url"]!="/series/1"||rows[0]["title"]!="Fixture One"{return Err(FAILED)}
    let manga=MangaTarget{handle:11,locator:"/series/1".into()};
    let chapters=scoped_metadata(&mut relay,&ctx,&broker,Op::Manga,Target::Details(manga.clone()),"chapters",
        json!({"url":manga.locator}),&mut input,&mut output,&replies)?;
    let chapter_rows=chapters.as_array().filter(|v|v.len()==1).ok_or(FAILED)?;
    if chapter_rows[0]["url"]!="/chapter/2"||chapter_rows[0]["name"]!="Chapter 2"{return Err(FAILED)}
    let chapter=ChapterTarget{manga,handle:22,locator:"/chapter/2".into()};
    let mut first_manifest=None;let mut callbacks=0;
    for(cycle,indices)in[(1,vec![0,1,2]),(2,vec![1])]{
        let pages=scoped_metadata(&mut relay,&ctx,&broker,Op::Chapter,Target::Pages(chapter.clone()),"pages",
            json!({"url":chapter.locator,"name":"Chapter 2"}),&mut input,&mut output,&replies)?;
        let pages=pages.as_array().filter(|v|v.len()==3).ok_or(FAILED)?.clone();
        if pages[1]!=json!({"index":1,"url":"/page/1","imageUrl":""}){return Err(FAILED)}
        if cycle==1{first_manifest=Some(pages.clone())}else if first_manifest.as_ref()!=Some(&pages){return Err(FAILED)}
        let digest=Sha256::digest(serde_json::to_vec(&json!({"package":encode(&pkg_sha),"source":source,
            "manga":"/series/1","chapter":"/chapter/2","pages":pages})).map_err(|_|FAILED)?).into();
        let token=format!("chapter-{cycle}");
        let session=ScancorePageSession::from_native(ctx.binding.clone(),chapter.clone(),&token,digest,&pages)?;
        for index in indices{
            let req:SessionPageRequest=serde_json::from_value(json!({"chapter":{"engine":"mihon","source":source,"id":"22","language":"en"},
                "session":token,"index":index})).map_err(|_|FAILED)?;
            let bytes=session.fetch(&req,&ctx.binding,&admission,&broker,&ctx.stop,|id,t,d,i|{
                if(id,t,d,i)!=(22,token.as_str(),digest,index){return Err(FAILED)}Ok(())
            },|binding,op,body,target|{
                let due=begin(&ctx)?;let seq=relay.outer+1;
                let w=Work{op,seq,src:SOURCE,payload:serde_json::to_vec(&body).map_err(|_|FAILED)?,
                    broker:Some(BrokerPlan::Manifest{profile:broker.clone(),binding:binding.clone(),target}),cancel:ctx.stop.clone(),deadline:due};
                relay.exchange_with(w,&mut input,&mut output,|scope,frame,_|{
                    callbacks+=1;authored_response(frame,scope,&ctx,&replies)
                })
            })?;
            let row=&expected[format!("/img/{index}.png")];
            if sha(&bytes)!=row["sha256"].as_str().ok_or(FAILED)?{return Err(FAILED)}
            let decoded=image::load_from_memory(&bytes).map_err(|_|FAILED)?.to_rgba8();
            if decoded.width()!=16||decoded.height()!=24||sha(decoded.as_raw())!=row["pixels"][1].as_str().ok_or(FAILED)?{return Err(FAILED)}
            fs::write(ctx.evidence.join(format!("actual-cycle-{cycle}-slot-{index}.png")),bytes).map_err(|_|FAILED)?;
        }
    }
    // hello/load + search/chapters + two chapter manifests + six media
    // operations + shutdown; native nested callback resets per operation only.
    if callbacks!=6||(relay.outer,relay.ask)!=(12,10){return Err(FAILED)}
    no_callback(&mut relay,&ctx,"shutdown",json!({}),&mut input,&mut output)?;
    Ok((relay.outer,relay.ask))
}

/// No production path: a separately signed authored source invokes a raw
/// numeric loopback socket. No broker callbacks, no policy grant, no media.
/// The trusted elevated parent holds an exclusive live listener and proves
/// positive connections before/after this contained call, with no extras.
pub(crate) fn run_hostile_probe(ctx:FixtureContext,input:impl Write,output:impl Read,
    package:&str,source:i64,mut verify:impl FnMut(&str,&Value)->Result<ScancoreRuntimeAdmission>)->Result<(u64,u64,&'static str)>{
    let mut input=input;let mut output=BufReader::new(output);
    let mut relay=MediaRelay{owner:Owner{binding:ctx.binding.clone(),package:package.into(),jar:ctx.staged_jar.clone(),signer:ctx.signer.clone()},outer:0,ask:0,closed:false};
    let hello=no_callback(&mut relay,&ctx,"hello",json!({}),&mut input,&mut output)?;
    let version=hello["version"].as_str().filter(|v|*v=="21").ok_or(FAILED)?;
    let inventory=no_callback(&mut relay,&ctx,"load",json!({"pkg":package,"apk":ctx.staged_jar,"signer":ctx.signer}),&mut input,&mut output)?;
    let _admission=verify(version,&inventory)?;
    let result=no_callback(&mut relay,&ctx,"search",json!({"pkg":package,"apk":ctx.staged_jar,"signer":ctx.signer,
        "source":source.to_string(),"query":"socket-denial-canary","page":1,"filters":[]}),&mut input,&mut output)?;
    // Success with a fixed result is necessary but insufficient: parent must
    // separately observe its live listener accepted no child connection.
    let denied=json!({"items":[{"url":"/series/1","title":"Raw socket denied","cover":null}],"hasNextPage":false});
    let timeout=json!({"items":[{"url":"/series/1","title":"Raw socket timed out","cover":null}],"hasNextPage":false});
    let outcome=if result==denied{"socket-exception"}else if result==timeout{"bounded-timeout"}else{return Err(FAILED)};
    no_callback(&mut relay,&ctx,"shutdown",json!({}),&mut input,&mut output)?;
    if (relay.outer,relay.ask)!=(4,0){return Err(FAILED)}Ok((relay.outer,relay.ask,outcome))
}

const REPLIES:&str=r#"{"https://fixture.example.com/chapter/2/pages":{"hex":"7b227061676573223a5b7b2270616765223a222f706167652f30222c22696d616765223a222f696d672f302e706e67227d2c7b2270616765223a222f706167652f31227d2c7b2270616765223a222f706167652f32222c22696d616765223a222f696d672f322e706e67227d5d7d","mime":"application/json"},"https://fixture.example.com/img/0.png":{"hex":"89504e470d0a1a0a0000000d49484452000000100000001808020000007cc2ea5b000000137445587474737567692d6e6574776f726b0070726f6f6681c9c9e30000000f7445587474737567692d6170700070726f6f66f47718b50000003249444154789c6394b70a6020053091a49a818181858181a1515a014db4fee903aad930aa81261a18699e3446358c6ac001008dd504832722ffd10000000049454e44ae426082","mime":"image/png"},"https://fixture.example.com/img/1.png":{"hex":"89504e470d0a1a0a0000000d49484452000000100000001808020000007cc2ea5b000000137445587474737567692d6e6574776f726b0070726f6f6681c9c9e30000000f7445587474737567692d6170700070726f6f66f47718b50000003549444154789c63b4b50a6020053091a49a818181054225eb2ba049ccbdf8803a368c6aa0890668c4e18a262ad830aa6154030e00001bf606490ffb2bae0000000049454e44ae426082","mime":"image/png"},"https://fixture.example.com/img/2.png":{"hex":"89504e470d0a1a0a0000000d49484452000000100000001808020000007cc2ea5b000000137445587474737567692d6e6574776f726b0070726f6f6681c9c9e30000000f7445587474737567692d6170700070726f6f66f47718b50000003549444154789c638cb60a6020053091a49a81818105ce7275564093dbbdf701156c18d540130d8888c31a4d54b06154c3a8061c0000ad9c06711def74770000000049454e44ae426082","mime":"image/png"},"https://fixture.example.com/page/1":{"hex":"7b22696d616765223a222f696d672f312e706e67227d","mime":"application/json"},"https://fixture.example.com/search?q=one":{"hex":"7b226974656d73223a5b7b2275726c223a222f7365726965732f31222c227469746c65223a2246697874757265204f6e65222c22636f766572223a222f696d672f636f7665722e706e67227d5d2c226e657874223a2266616c7365227d","mime":"application/json"},"https://fixture.example.com/series/1/chapters":{"hex":"7b226368617074657273223a5b7b2275726c223a222f636861707465722f32222c226e616d65223a22436861707465722032222c226e756d626572223a322c2264617465223a22323032362d30312d3135227d5d7d","mime":"application/json"}}"#;

const EXPECTED_PIXELS:&str=r#"{"/img/0.png":{"pixels":[[16,24],"d0612675ab4899b8339fce04e6c6d7139231bcfceb4b1dfa395d46f171a95e03"],"sha256":"2b878251c2f1d673ea7c213791372c95a5725b5c37035464576ffa1d506240d2"},"/img/1.png":{"pixels":[[16,24],"e5907155047697ec178f3205920a8ac523e883b3080ad835286c528f2ff42e5d"],"sha256":"a8c2edb0a07c10c6466ef3b7990ff15aaff8eb613d8d5c1e91422da54ed765ae"},"/img/2.png":{"pixels":[[16,24],"ae777560ec281b70b65563b6b6a80fa46dbfbf1409fdda92241efc2aa213dd91"],"sha256":"5726d7ed9a2c5a92c4dbf028cd583f5f16ad4c228438e8d16f6b538075add2b9"}}"#;
