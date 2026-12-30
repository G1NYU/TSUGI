//! Single-chapter acquisition driver. No network/client/process is created here:
//! the caller supplies the same native, authenticated V2 transport used for reading.
use super::*;
use super::super::HostChapterTarget;
use std::sync::atomic::{AtomicBool,Ordering};

/// Produced by the native V2 wrapper, never by renderer JSON. Its digest is
/// the wrapper's package/source/chapter/ordered-page identity witness.
#[derive(Debug)]
pub struct DownloadManifest {
    pub source:String,pub manga_locator:String,pub chapter_locator:String,
    pub pages:Vec<Value>,pub digest:[u8;32],
}
impl DownloadManifest{
    pub(crate) fn validate(&self,target:&HostChapterTarget)->Result<()> {
        if self.source!=target.source||self.manga_locator!=target.manga_locator
            ||self.chapter_locator!=target.chapter_locator||!source(&self.source)
            ||self.pages.is_empty()||self.pages.len()>MAX_PAGES{
            return Err("Reader download manifest identity changed.");
        }
        // V2 providers may number original pages from zero or one (Komga).
        // Logical slot is Vec position; preserve each original raw index/object.
        let first=self.pages[0]["index"].as_u64().filter(|n|*n<=1).ok_or("Reader download page manifest is invalid.")?;
        let mut total=0usize;
        for (i,p) in self.pages.iter().enumerate(){
            if !p.is_object()||p["index"].as_u64()!=Some(first+i as u64)
                ||!["url","imageUrl"].iter().any(|key|p[*key].as_str().is_some_and(locator)){
                return Err("Reader download page manifest is invalid.");
            }
            let bytes=serde_json::to_vec(p).map_err(|_|"Reader download page manifest is invalid.")?;
            if bytes.len()>48*1024{return Err("Reader download page manifest exceeded its request limit.");}
            total=total.checked_add(bytes.len()).ok_or("Reader download manifest exceeded its limit.")?;
            if total>2*1024*1024{return Err("Reader download manifest exceeded its limit.");}
        }
        Ok(())
    }
    fn chapter(&self)->ChapterManifest<'_>{
        ChapterManifest{source:&self.source,manga_locator:&self.manga_locator,chapter_locator:&self.chapter_locator,
            pages:self.pages.len(),digest:self.digest}
    }
}
/// Implement against the actor's existing native V2 host. Never reconstruct
/// a manifest/page from a display title, source number or renderer URL.
/// Errors are fixed redacted native labels.
pub trait DownloadTransport {
    fn fetch_manifest(&mut self,target:&HostChapterTarget,stopped:&AtomicBool)->Result<DownloadManifest>;
    fn fetch_page(&mut self,manifest:&DownloadManifest,index:usize,stopped:&AtomicBool)->Result<Vec<u8>>;
    fn fetch_manifest_for(&mut self,_state:&NativeReaderState,_id:i32,target:&HostChapterTarget,stopped:&AtomicBool)->Result<DownloadManifest>{
        self.fetch_manifest(target,stopped)
    }
    fn fetch_page_for(&mut self,_state:&NativeReaderState,_id:i32,manifest:&DownloadManifest,index:usize,stopped:&AtomicBool)->Result<Vec<u8>>{
        self.fetch_page(manifest,index,stopped)
    }
}
#[derive(Debug,PartialEq,Eq)]
pub enum DownloadTick{
    Idle,Paused,Stopped,Recovered{completed:usize,failed:usize},
    Manifest{chapter:i32,pages:usize},
    Page{chapter:i32,completed:usize,total:usize},
    Prepared{chapter:i32},Complete{chapter:i32},
    Cancelled{chapter:i32},Failed{chapter:i32,message:&'static str},
}
enum Active {
    Resolve{ticket:DownloadTicket,target:HostChapterTarget},
    Pages{manifest:DownloadManifest,builder:ArchiveBuilder,pending_progress:bool},
    Publish{ticket:DownloadTicket},
    Failure{ticket:DownloadTicket,message:&'static str},
}
impl Active{
    fn ticket(&self)->&DownloadTicket{
        match self {Self::Resolve{ticket,..}|Self::Publish{ticket}|Self::Failure{ticket,..}=>ticket,Self::Pages{builder,..}=>&builder.ticket}
    }
}
enum LeaseState{Running,Paused,Ready,Complete,Failed,Stale}
fn lease_state(state:&NativeReaderState,ticket:&DownloadTicket)->Result<LeaseState>{
    let row:Option<(i32,bool)>=db(state.db.query_row("SELECT state,(SELECT paused FROM download_control WHERE id=1) FROM download WHERE chapter_id=?1 AND lease=?2",
        params![ticket.id,ticket.lease],|r|Ok((r.get(0)?,r.get(1)?))).optional())?;
    Ok(match row{Some((1,false))=>LeaseState::Running,Some((1,true))=>LeaseState::Paused,
        Some((3,_))=>LeaseState::Ready,Some((4,_))=>LeaseState::Complete,Some((2,_))=>LeaseState::Failed,_=>LeaseState::Stale})
}
fn stopped(s:&AtomicBool)->bool{s.load(Ordering::Acquire)}
pub struct NativeDownloadWorker { active:Option<Active>, recovered:bool, owner:Option<[u8;16]> }
impl Default for NativeDownloadWorker{fn default()->Self{Self{active:None,recovered:false,owner:None}}}
impl NativeDownloadWorker{
    pub fn new()->Self{Self::default()}
    fn failed(&mut self,state:&mut NativeReaderState,ticket:&DownloadTicket,message:&'static str)->Result<DownloadTick>{
        // Failure may occur after a durable ready receipt. Never promote it by
        // assumption; the receipt and any exact published bytes remain intact.
        let result=db(state.db.execute("UPDATE download SET state=2 WHERE chapter_id=?1 AND lease=?2 AND state IN(1,3)",
            params![ticket.id,ticket.lease]));
        match result{
            Ok(1)=>Ok(DownloadTick::Failed{chapter:ticket.id,message}),
            Ok(_)=>match lease_state(state,ticket){
                Ok(LeaseState::Complete)=>Ok(DownloadTick::Complete{chapter:ticket.id}),
                Ok(LeaseState::Failed)=>Ok(DownloadTick::Failed{chapter:ticket.id,message}),
                Ok(LeaseState::Stale)=>Ok(DownloadTick::Cancelled{chapter:ticket.id}),
                Ok(_)=>{self.active=Some(Active::Failure{ticket:ticket.clone(),message});Err("Reader download failure could not be reconciled.")},
                Err(e)=>{self.active=Some(Active::Failure{ticket:ticket.clone(),message});Err(e)}
            },
            Err(e)=>{self.active=Some(Active::Failure{ticket:ticket.clone(),message});Err(e)}
        }
    }
    /// One bounded unit of acquisition per actor turn: at most one V2 request
    /// and one verified page append. The caller pumps commands between turns.
    /// No background thread, host copy, polling delay or renderer-controlled URL.
    pub fn tick<T:DownloadTransport>(&mut self,state:&mut NativeReaderState,root:&Path,transport:&mut T,stop:&AtomicBool)->Result<DownloadTick>{
        match self.owner{
            None=>{if state.download_worker_claimed{return Err("Reader download worker already attached.");}
                state.download_worker_claimed=true;self.owner=Some(state.instance);}
            Some(owner) if owner!=state.instance=>return Err("Reader download worker profile changed."),
            Some(_)=>{}
        }
        if stopped(stop){return Ok(DownloadTick::Stopped);}
        if !self.recovered{
            let counts=|s:&NativeReaderState|->Result<(i64,i64,i64)>{
                db(s.db.query_row("SELECT count(CASE WHEN state=3 THEN 1 END),count(CASE WHEN state=4 THEN 1 END),count(CASE WHEN state=2 THEN 1 END) FROM download",[],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))))
            };
            let (pending,done_before,failed_before)=counts(state)?;
            if pending>1{return Err("Reader download recovery has multiple active receipts.");}
            state.recover_archives(root)?;self.recovered=true;
            if pending>0{
                let (remaining,done,failed)=counts(state)?;
                if remaining!=0||done<done_before||failed<failed_before||done-done_before+failed-failed_before!=pending{
                    return Err("Reader download recovery could not be reconciled.");
                }
                return Ok(DownloadTick::Recovered{completed:(done-done_before) as usize,failed:(failed-failed_before) as usize});
            }
        }
        if self.active.is_none(){
            if let Some((ticket,expected))=state.next_download()?{
                let target=match state.chapter_target(ticket.id){
                    Ok(target) if target.source==expected.source&&target.manga_locator==expected.manga_locator
                        &&target.chapter_locator==expected.chapter_locator=>target,
                    _=>return self.failed(state,&ticket,"Reader download chapter identity changed."),
                };
                self.active=Some(Active::Resolve{ticket,target});
            }else{
                let unknown_active:bool=db(state.db.query_row("SELECT EXISTS(SELECT 1 FROM download WHERE state IN(1,3))",[],|r|r.get(0)))?;
                if unknown_active{return Err("Reader download worker lost its active lease. Reopen Reader to resume safely.");}
                let paused:bool=db(state.db.query_row("SELECT paused FROM download_control WHERE id=1",[],|r|r.get(0)))?;
                return Ok(if paused{DownloadTick::Paused}else{DownloadTick::Idle});
            }
        }
        let active=self.active.take().ok_or("Reader download worker unavailable.")?;
        let chapter=active.ticket().id;
        let lease=match lease_state(state,active.ticket()){
            Ok(lease)=>lease,Err(e)=>{self.active=Some(active);return Err(e);}
        };
        match lease{
            LeaseState::Stale=>return Ok(DownloadTick::Cancelled{chapter}),
            LeaseState::Complete=>return Ok(DownloadTick::Complete{chapter}),
            LeaseState::Failed=>return Ok(DownloadTick::Failed{chapter,message:match active{Active::Failure{message,..}=>message,_=>"Reader download failed."}}),
            LeaseState::Paused if !matches!(&active,Active::Pages{builder,..} if builder.pages.len()==builder.count)
                &&!matches!(&active,Active::Failure{..})=>{
                self.active=Some(active);return Ok(DownloadTick::Paused);
            }
            LeaseState::Ready if !matches!(&active,Active::Publish{..}|Active::Failure{..})=>{
                return self.failed(state,active.ticket(),"Reader download worker state changed.");
            }
            LeaseState::Running|LeaseState::Paused|LeaseState::Ready=>{}
        }
        match active{
            Active::Resolve{ticket,target}=>{
                let manifest=transport.fetch_manifest_for(state,chapter,&target,stop);
                if stopped(stop){self.active=Some(Active::Resolve{ticket,target});return Ok(DownloadTick::Stopped);}
                let manifest=match manifest.and_then(|m|{m.validate(&target)?;Ok(m)}){
                    Ok(m)=>m,Err(e)=>return self.failed(state,&ticket,e),
                };
                let count=manifest.pages.len();
                let builder=match state.begin_archive(root,ticket.clone(),manifest.chapter()){
                    Ok(b)=>b,Err(e)=>return self.failed(state,&ticket,e),
                };
                self.active=Some(Active::Pages{manifest,builder,pending_progress:false});
                Ok(DownloadTick::Manifest{chapter,pages:count})
            }
            Active::Pages{manifest,mut builder,pending_progress}=>{
                let index=builder.pages.len();let total=builder.count;
                if pending_progress{
                    let result=state.record_download_progress(&builder);
                    self.active=Some(Active::Pages{manifest,builder,pending_progress:result.is_err()});
                    result?;
                    return Ok(DownloadTick::Page{chapter,completed:index,total});
                }
                if index==total{
                    let ticket=builder.ticket.clone();
                    match state.prepare_archive(builder){
                        Ok(ticket)=>{self.active=Some(Active::Publish{ticket});Ok(DownloadTick::Prepared{chapter})}
                        Err(e)=>self.failed(state,&ticket,e),
                    }
                }else{
                    let bytes=transport.fetch_page_for(state,chapter,&manifest,index,stop);
                    if stopped(stop){self.active=Some(Active::Pages{manifest,builder,pending_progress:false});return Ok(DownloadTick::Stopped);}
                    let ticket=builder.ticket.clone();
                    if let Err(e)=bytes.and_then(|bytes|builder.push_page(index,manifest.digest,&bytes)){return self.failed(state,&ticket,e);}
                    let result=state.record_download_progress(&builder);
                    self.active=Some(Active::Pages{manifest,builder,pending_progress:result.is_err()});
                    // Retry the same exact builder receipt if the DB write is
                    // temporarily unavailable. Never append/fetch this page again.
                    result?;
                    Ok(DownloadTick::Page{chapter,completed:index+1,total})
                }
            }
            Active::Failure{ticket,message}=>self.failed(state,&ticket,message),
            Active::Publish{ticket}=>match state.publish_archive(root,&ticket){
                Ok(())=>Ok(DownloadTick::Complete{chapter}),
                Err(e)=>self.failed(state,&ticket,e),
            }
        }
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    use super::super::super::{MangaInput,ChapterInput};
    use std::io::Cursor;
    fn png(source:&str,i:usize)->Vec<u8>{
        let c=if source=="9007199254740995"{31}else{121};
        let im=image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(2,3,image::Rgba([c,i as u8*40,90,255])));
        let mut bytes=Cursor::new(Vec::new());im.write_to(&mut bytes,image::ImageFormat::Png).unwrap();bytes.into_inner()
    }
    #[derive(Default)]
    struct Fixture{calls:Vec<(String,String,Option<usize>)>,wrong:bool,bad_image:bool,fail_at:Option<usize>,stop_during_page:Option<usize>}
    impl DownloadTransport for Fixture{
        fn fetch_manifest(&mut self,t:&HostChapterTarget,_:&AtomicBool)->Result<DownloadManifest>{
            assert_eq!(t.raw["memo"]["fixture"],t.source);
            self.calls.push((t.source.clone(),t.chapter_locator.clone(),None));
            let first=if t.source=="9007199254740995"{0}else{1};
            let pages=(0..3).map(|i|json!({"index":i+first,"url":format!("/fixture/{i}"),"imageUrl":format!("https://example.invalid/{i}.png")})).collect::<Vec<_>>();
            let package=if t.source=="9007199254740995"{[7u8;32]}else{[8u8;32]};
            let mut h=Sha256::new();h.update(package);h.update(t.source.as_bytes());h.update(t.manga_locator.as_bytes());h.update(t.chapter_locator.as_bytes());h.update(serde_json::to_vec(&pages).unwrap());
            let mut m=DownloadManifest{source:t.source.clone(),manga_locator:t.manga_locator.clone(),chapter_locator:t.chapter_locator.clone(),pages,digest:h.finalize().into()};
            if self.wrong{m.pages[0]["index"]=json!(2);self.wrong=false;}
            Ok(m)
        }
        fn fetch_page(&mut self,m:&DownloadManifest,index:usize,stop:&AtomicBool)->Result<Vec<u8>>{
            let first=if m.source=="9007199254740995"{0}else{1};
            assert_eq!(m.pages[index]["index"],index+first);
            self.calls.push((m.source.clone(),m.chapter_locator.clone(),Some(index)));
            if self.stop_during_page==Some(index){self.stop_during_page=None;stop.store(true,Ordering::Release);}
            if self.fail_at==Some(index){self.fail_at=None;return Err("Fixture page unavailable.");}
            if self.bad_image{self.bad_image=false;return Ok(b"\x89PNG\r\n\x1a\n".to_vec());}
            Ok(png(&m.source,index))
        }
    }
    fn install(s:&mut NativeReaderState,source:&str)->i32{
        let manga=s.upsert_manga(MangaInput{source,locator:"/same/title",title:"Same title",author:"",artist:"",description:"",genres:&[],
            raw:json!({"url":"/same/title","title":"Same title","memo":{"fixture":source}})}).unwrap();
        s.upsert_chapters(manga,source,"/same/title",&[ChapterInput{locator:"/same/chapter",name:"Chapter 1",number:Some(1.0),source_order:1,scanlator:Some(source),
            raw:json!({"url":"/same/chapter","name":"Chapter 1","memo":{"fixture":source}})}]).unwrap()[0]
    }
    #[test]
    fn exact_queue_worker_pause_cancel_retry_and_restart(){
        let dir=super::super::super::tests::TestDir::new();
        let db_path=dir.path().join("worker.sqlite");let root=dir.path().join("downloads");fs::create_dir(&root).unwrap();
        let keep=root.join("user-owned.cbz");fs::write(&keep,b"do not touch").unwrap();
        let (a,b);
        let mut fixture=Fixture::default();let stop=AtomicBool::new(false);
        {
            let mut state=NativeReaderState::open(&db_path).unwrap();a=install(&mut state,"9007199254740995");b=install(&mut state,"9007199254740996");
            state.enqueue_downloads(&[a,b]).unwrap();
            let mut worker=NativeDownloadWorker::new();
            assert_eq!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Manifest{chapter:a,pages:3});
            assert!(NativeDownloadWorker::new().tick(&mut state,&root,&mut fixture,&stop).is_err());
            // Disposable connection-local trigger forces actual SQLite write error
            // after archive accepted a page. Retry same receipt, not request/append.
            state.db.execute_batch("CREATE TEMP TRIGGER fail_progress BEFORE UPDATE OF completed_pages ON download WHEN NEW.completed_pages>0 BEGIN SELECT RAISE(ABORT,'fixture write failure'); END;").unwrap();
            let calls_before=fixture.calls.len();
            assert!(worker.tick(&mut state,&root,&mut fixture,&stop).is_err());
            assert_eq!(fixture.calls.len(),calls_before+1);
            assert_eq!(state.download_status().unwrap()["queue"][0]["progress"],0.0);
            state.db.execute_batch("DROP TRIGGER fail_progress;").unwrap();
            assert_eq!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Page{chapter:a,completed:1,total:3});
            assert_eq!(fixture.calls.len(),calls_before+1);
            assert_eq!(state.download_status().unwrap()["queue"][0]["progress"].as_f64(),Some(1.0/3.0));
            state.pause_downloads(true).unwrap();let calls=fixture.calls.len();
            assert_eq!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Paused);
            assert_eq!(fixture.calls.len(),calls);
            state.pause_downloads(false).unwrap();
            stop.store(true,Ordering::Release);
            assert_eq!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Stopped);
            assert_eq!(fixture.calls.len(),calls);stop.store(false,Ordering::Release);
            fixture.stop_during_page=Some(1);
            assert_eq!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Stopped);
            assert_eq!(state.download_status().unwrap()["queue"][0]["progress"].as_f64(),Some(1.0/3.0));
            stop.store(false,Ordering::Release);
            assert_eq!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Page{chapter:a,completed:2,total:3});
            state.pause_downloads(true).unwrap();
            // Interrupted incomplete chapter: no published media, queue resumes page zero.
        }
        {
            let mut state=NativeReaderState::open(&db_path).unwrap();
            assert_eq!(state.download_status().unwrap()["queue"][0]["id"],a);
            assert_eq!(state.download_status().unwrap()["queue"][0]["state"],"QUEUED");
            assert_eq!(state.download_status().unwrap()["queue"][0]["progress"],0.0);
            let mut worker=NativeDownloadWorker::new();let calls=fixture.calls.len();
            assert_eq!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Paused);
            assert_eq!(fixture.calls.len(),calls);
            state.pause_downloads(false).unwrap();
            assert_eq!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Manifest{chapter:a,pages:3});
            for i in 0..3{assert_eq!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Page{chapter:a,completed:i+1,total:3});}
            assert_eq!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Prepared{chapter:a});
            assert_eq!(state.download_status().unwrap()["queue"][0]["progress"],1.0);
            assert!(state.offline_pages(&root,a).is_err());
            // Interrupt after durable receipt, before publication. Recover without V2 fetch.
        }
        let mut state=NativeReaderState::open(&db_path).unwrap();let mut worker=NativeDownloadWorker::new();
        let calls=fixture.calls.len();
        assert_eq!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Recovered{completed:1,failed:0});
        assert_eq!(fixture.calls.len(),calls);
        assert_eq!(state.offline_pages(&root,a).unwrap().0,3);
        for i in 0..3{assert_eq!(state.offline_page(&root,a,i).unwrap(),png("9007199254740995",i));}
        assert!(state.offline_pages(&root,b).is_err());
        assert_eq!(state.download_status().unwrap()["queue"][0]["id"],b);
        fixture.wrong=true;
        assert!(matches!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Failed{chapter,..} if chapter==b));
        assert_eq!(state.download_status().unwrap()["queue"][0]["state"],"ERROR");
        state.retry_downloads(&[b]).unwrap();
        assert_eq!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Manifest{chapter:b,pages:3});
        assert_eq!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Page{chapter:b,completed:1,total:3});
        state.cancel_downloads(&[b]).unwrap();let calls=fixture.calls.len();
        assert_eq!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Cancelled{chapter:b});
        assert_eq!(fixture.calls.len(),calls);assert!(state.offline_pages(&root,b).is_err());
        state.enqueue_downloads(&[b]).unwrap();fixture.bad_image=true;
        assert_eq!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Manifest{chapter:b,pages:3});
        // Actual failure-transition write abort must retain the exact lease too.
        state.db.execute_batch("CREATE TEMP TRIGGER fail_state BEFORE UPDATE OF state ON download WHEN NEW.state=2 BEGIN SELECT RAISE(ABORT,'fixture state failure'); END;").unwrap();
        assert!(worker.tick(&mut state,&root,&mut fixture,&stop).is_err());
        let calls=fixture.calls.len();
        state.db.execute_batch("DROP TRIGGER fail_state;").unwrap();
        assert!(matches!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Failed{chapter,..} if chapter==b));
        assert_eq!(fixture.calls.len(),calls);
        state.retry_downloads(&[b]).unwrap();fixture.fail_at=Some(1);
        assert_eq!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Manifest{chapter:b,pages:3});
        assert_eq!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Page{chapter:b,completed:1,total:3});
        assert!(matches!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Failed{chapter,..} if chapter==b));
        state.retry_downloads(&[b]).unwrap();
        assert_eq!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Manifest{chapter:b,pages:3});
        for i in 0..3{assert_eq!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Page{chapter:b,completed:i+1,total:3});}
        assert_eq!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Prepared{chapter:b});
        assert_eq!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Complete{chapter:b});
        for i in 0..3{assert_eq!(state.offline_page(&root,b,i).unwrap(),png("9007199254740996",i));}
        assert_eq!(state.download_status().unwrap()["queue"],json!([]));
        assert_eq!(worker.tick(&mut state,&root,&mut fixture,&stop).unwrap(),DownloadTick::Idle);
        assert_eq!(fs::read(&keep).unwrap(),b"do not touch");
    }
}
