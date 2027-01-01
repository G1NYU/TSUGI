//! Actual live-QA pipe adapter, test-only. Never called by authored offline
//! fixture or production. Exact reviewed runtime and hosted live workflow only.
use super::*;
use crate::read_scancore_parent::factory::peppercarrot_qa::{PepperAuthority,SOURCE,PACKAGE};
use crate::read_source_broker::peppercarrot_qa::{PepperBroker,PepperCallback,Target as PepperTarget,CHAPTER};
use sha2::{Digest,Sha256};
use std::{fs,io::{BufReader,Cursor,Read},path::PathBuf,sync::{Arc,Mutex},time::Duration};
pub(crate) struct LiveContext{pub(crate) binding:ActorBinding,pub(crate) staged_jar:String,pub(crate) signer:String,
    pub(crate) evidence:PathBuf,pub(crate) stop:Arc<AtomicBool>,pub(crate) deadline:Arc<Mutex<Instant>>}
fn begin(ctx:&LiveContext)->Result<Instant>{if ctx.stop.load(Ordering::Acquire){return Err(FAILED)}let due=Instant::now()+Duration::from_secs(20);*ctx.deadline.lock().map_err(|_|FAILED)?=due;Ok(due)}
fn no_callback(relay:&mut MediaRelay,ctx:&LiveContext,method:&str,params:Value,input:&mut impl Write,output:&mut impl BufRead)->Result<Value>{
    let due=begin(ctx)?;relay.outer=relay.outer.checked_add(1).ok_or(FAILED)?;
    write_line(input,&json!({"id":relay.outer,"method":method,"params":params}))?;
    let r:Response<Value>=serde_json::from_slice(&read_line(output,MAX_META)?).map_err(|_|FAILED)?;
    if r.id!=relay.outer||ctx.stop.load(Ordering::Acquire)||Instant::now()>=due{return Err(FAILED)}Ok(r.result)
}
fn null_optional_answer(relay:&MediaRelay,w:&Work,nested:u64,f:&[u8])->Result<Value>{
    alive(w)?;
    if f.len()!=40||f[..4]!=36u32.to_be_bytes()||f[4..6]!=[2,CALLBACK_OP]||f[6..14]!=w.seq.to_be_bytes()||f[14..22]!=w.src.to_be_bytes()
        ||f[22..24]!=[1,w.op as u8]||f[24..32]!=nested.to_be_bytes()||f[32..40]!=[0;8]||!matches!(w.op,Op::Catalogue|Op::Manga){return Err(FAILED)}
    // Exact optional Framagit refusal was already established by the private
    // Pepper broker, no transport and no fabricated HTTP success. The source
    // catches this worker IOException and uses ordinary metadata fallback.
    Ok(json!({"id":0,"method":"answer","params":{"ask":relay.ask,"result":null}}))
}
fn exchange(relay:&mut MediaRelay,ctx:&LiveContext,p:&PepperBroker,target:PepperTarget,input:&mut impl Write,output:&mut impl BufRead)->Result<Option<Vec<u8>>>{
    let due=begin(ctx)?;let seq=relay.outer.checked_add(1).ok_or(FAILED)?;
    let (op,method,mut params)=match target{
        PepperTarget::Popular{page:1}=>(Op::Catalogue,"popular",json!({"page":1})),
        PepperTarget::Details=>(Op::Manga,"details",json!({"url":"en"})),
        PepperTarget::Chapters=>(Op::Manga,"chapters",json!({"url":"en"})),
        PepperTarget::Pages=>(Op::Chapter,"pages",json!({"url":CHAPTER,"name":p.chapter_name().map_err(|_|FAILED)?})),
        PepperTarget::Cover=>(Op::Cover,"coverBytes",json!({"imageUrl":p.cover_url().map_err(|_|FAILED)?})),
        PepperTarget::Image{session,digest,slot}=>{let rows=p.manifest().map_err(|_|FAILED)?;
            if rows.session!=session||rows.digest!=digest{return Err(FAILED)}
            (Op::Page,"pageBytes",json!({"page":rows.rows.get(slot).ok_or(FAILED)?,"slot":slot}))},
        _=>return Err(FAILED),
    };
    let mut scope=p.begin(&ctx.binding,seq,target,due).map_err(|_|FAILED)?;
    let w=Work{op,seq,src:SOURCE,payload:serde_json::to_vec(&params).map_err(|_|FAILED)?,broker:None,cancel:ctx.stop.clone(),deadline:due};
    // Test-specific scope above owns authority; Work reuses strict native
    // callback frame/counter/answer codec only, never generic actor dispatch.
    params["pkg"]=json!(PACKAGE);params["apk"]=json!(ctx.staged_jar);params["signer"]=json!(ctx.signer);params["source"]=json!(SOURCE.to_string());
    relay.outer=seq;write_line(input,&json!({"id":seq,"method":method,"params":params}))?;
    let mut nested=0u64;
    loop{
        alive(&w)?;let line=read_line(output,MAX_LINE)?;alive(&w)?;
        if let Ok(ask)=serde_json::from_slice::<Ask>(&line){
            if line.len()>MAX_META{return Err(FAILED)}nested=nested.checked_add(1).ok_or(FAILED)?;
            let frame=relay.callback_frame(&w,ask,nested)?;
            let answer=match scope.callback_live(&frame,&ctx.stop).map_err(|_|FAILED)?{
                PepperCallback::Success(bytes)=>relay.callback_answer(&w,nested,&bytes)?,
                PepperCallback::OptionalDenied(bytes)=>null_optional_answer(relay,&w,nested,&bytes)?,
            };write_line(input,&answer)?;continue
        }
        if nested==0{return Err(FAILED)}
        let output=if matches!(op,Op::Cover|Op::Page){
            let r:Response<Media>=serde_json::from_slice(&line).map_err(|_|FAILED)?;if r.id!=seq{return Err(FAILED)}
            Some(scope.finish_media(&r.result.mime,decode(&r.result.body_hex)?).map_err(|_|FAILED)?)
        }else{
            let r:Response<Value>=serde_json::from_slice(&line).map_err(|_|FAILED)?;if r.id!=seq{return Err(FAILED)}
            scope.finish_metadata(&r.result).map_err(|_|FAILED)?;None
        };alive(&w)?;return Ok(output)
    }
}
fn sha(bytes:&[u8])->String{format!("{:x}",Sha256::digest(bytes))}
fn decoded_jpeg(bytes:&[u8])->Result<Value>{
    use image::ImageDecoder;
    if bytes.is_empty()||bytes.len()>4*1024*1024||!bytes.starts_with(&[0xff,0xd8,0xff]){return Err(FAILED)}
    let mut decoder=image::codecs::jpeg::JpegDecoder::new(Cursor::new(bytes)).map_err(|_|FAILED)?;
    let mut limits=image::Limits::default();limits.max_image_width=Some(4096);limits.max_image_height=Some(4096);limits.max_alloc=Some(32*1024*1024);
    decoder.set_limits(limits).map_err(|_|FAILED)?;let (w,h)=decoder.dimensions();if w==0||h==0||u64::from(w)*u64::from(h)>4_000_000{return Err(FAILED)}
    let rgba=image::DynamicImage::from_decoder(decoder).map_err(|_|FAILED)?.to_rgba8();
    if rgba.width()!=w||rgba.height()!=h{return Err(FAILED)}
    Ok(json!({"sha256":sha(bytes),"rgbaSha256":sha(rgba.as_raw()),"width":w,"height":h,"bytes":bytes.len()}))
}
/// Separate explicitly approved ignored live test; actual held launcher owns
/// process, cancellation, deadline and reap. No images written or uploaded.
pub(crate) fn run_live(ctx:LiveContext,input:impl Write,output:impl Read,
    mut verify:impl FnMut(&str,&Value)->Result<PepperAuthority>)->Result<(u64,u64)>{
    let mut input=input;let mut output=BufReader::new(output);let mut relay=MediaRelay{owner:Owner{binding:ctx.binding.clone(),package:PACKAGE.into(),jar:ctx.staged_jar.clone(),signer:ctx.signer.clone()},outer:0,ask:0,closed:false};
    let hello=no_callback(&mut relay,&ctx,"hello",json!({}),&mut input,&mut output)?;
    let version=hello["version"].as_str().filter(|v|*v=="21").ok_or(FAILED)?;
    let inventory=no_callback(&mut relay,&ctx,"load",json!({"pkg":PACKAGE,"apk":ctx.staged_jar,"signer":ctx.signer}),&mut input,&mut output)?;
    let authority=verify(version,&inventory)?;if !authority.verified_live()||authority.binding()!=&ctx.binding{return Err(FAILED)}
    let p=PepperBroker::new(authority).map_err(|_|FAILED)?;
    let call=|r:&mut MediaRelay,t:PepperTarget,input:&mut _,output:&mut _|exchange(r,&ctx,&p,t,input,output);
    call(&mut relay,PepperTarget::Popular{page:1},&mut input,&mut output)?;
    call(&mut relay,PepperTarget::Details,&mut input,&mut output)?;
    call(&mut relay,PepperTarget::Chapters,&mut input,&mut output)?;
    let cover=call(&mut relay,PepperTarget::Cover,&mut input,&mut output)?.ok_or(FAILED)?;
    let cover_proof=decoded_jpeg(&cover)?;drop(cover);
    call(&mut relay,PepperTarget::Pages,&mut input,&mut output)?;let manifest=p.manifest().map_err(|_|FAILED)?;
    let mut pages=Vec::new();
    for slot in 0..6{let bytes=call(&mut relay,PepperTarget::Image{session:manifest.session,digest:manifest.digest,slot},&mut input,&mut output)?.ok_or(FAILED)?;
        pages.push(decoded_jpeg(&bytes)?);}
    p.close_manifest().map_err(|_|FAILED)?;
    if p.begin(&ctx.binding,relay.outer+1,PepperTarget::Image{session:manifest.session,digest:manifest.digest,slot:3},Instant::now()+Duration::from_secs(1)).is_ok(){return Err(FAILED)}
    call(&mut relay,PepperTarget::Pages,&mut input,&mut output)?;let reopened=p.manifest().map_err(|_|FAILED)?;
    if reopened.session==manifest.session||reopened.digest!=manifest.digest||reopened.rows!=manifest.rows{return Err(FAILED)}
    let bytes=call(&mut relay,PepperTarget::Image{session:reopened.session,digest:reopened.digest,slot:3},&mut input,&mut output)?.ok_or(FAILED)?;
    let resume=decoded_jpeg(&bytes)?;if resume!=pages[3]{return Err(FAILED)}drop(bytes);
    no_callback(&mut relay,&ctx,"shutdown",json!({}),&mut input,&mut output)?;
    let proof=json!({"fixtureOnly":true,"actualProvider":"Pepper&Carrot official CC BY 4.0","source":SOURCE.to_string(),"factoryLanguage":"all","selectedManga":"en","chapter":"Episode 1: The Potion of Flight","license":"https://creativecommons.org/licenses/by/4.0/","creator":"David Revoy (art, scenario, Hereva creation)","credits":["Amireeti and Alex Gryson (original English proofreaders)","Craig Maloney (Hereva lead maintainer)","Craig Maloney, Nicolas Artance, Scribblemaniac, Valvin (writing)","Alex Gryson, CGand, Hali, Marno van der Maas, Moini, Willem Sonke (corrections)"],"creditUrl":"https://www.peppercarrot.com/en/webcomic-sources/ep01_Potion-of-Flight.html","cover":cover_proof,"pages":pages,"resumeSlot":3,"resume":resume,"outer":relay.outer,"asks":relay.ask,"optionalParentDenials":p.optional_denials(),"nativeDecodedOnly":true,"installedApp":false,"imageFilesWritten":false});
    fs::write(ctx.evidence.join("pepper-live-native-receipt.json"),serde_json::to_vec(&proof).map_err(|_|FAILED)?).map_err(|_|FAILED)?;
    Ok((relay.outer,relay.ask))
}
