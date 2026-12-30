//! Native download queue and crash-recoverable CBZ publication. The app supplies
//! its dedicated private downloads directory; neither renderer nor extension supplies a path.
use super::{db, source, locator, ChapterManifest, NativeReaderState, Result, MAX_PAGES};
use rusqlite::{params,OptionalExtension,TransactionBehavior};
use serde::{Deserialize,Serialize};
use serde_json::{json,Value};
use sha2::{Digest,Sha256};
use std::{fs::{self,File,OpenOptions},io::{Read,Write},path::{Path,PathBuf}};
use zip::{write::SimpleFileOptions,CompressionMethod,ZipArchive,ZipWriter};
const MAX_IMAGE:usize=24*1024*1024;
const MAX_ARCHIVE:u64=2*1024*1024*1024;
const QUEUE_LIMIT:i64=1000;
const SELECTION_LIMIT:usize=100;
#[derive(Clone,Debug)]
pub struct DownloadTicket{id:i32,lease:String}
#[derive(Clone,Debug)]
pub struct DownloadTarget{pub source:String,pub manga_locator:String,pub chapter_locator:String}
#[derive(Debug,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct PageReceipt{name:String,size:u64,sha256:String}
#[derive(Debug,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct Receipt{archive_size:u64,archive_sha256:String,transport_digest:String,pages:Vec<PageReceipt>}
pub struct ArchiveBuilder{ticket:DownloadTicket,root:PathBuf,zip:ZipWriter<File>,count:usize,digest:[u8;32],total:u64,pages:Vec<PageReceipt>}
fn io<T>(r:std::io::Result<T>)->Result<T>{r.map_err(|_|"Reader download file operation failed.")}
fn z<T>(r:zip::result::ZipResult<T>)->Result<T>{r.map_err(|_|"Invalid Reader CBZ archive.")}
fn hex(bytes:&[u8])->String{bytes.iter().map(|b|format!("{b:02x}")).collect()}
fn sha(bytes:&[u8])->String{hex(&Sha256::digest(bytes))}
fn is_hex(s:&str,n:usize)->bool{s.len()==n&&s.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))}
fn image_ext(bytes:&[u8])->Option<&'static str>{
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n"){Some("png")}
    else if bytes.starts_with(&[0xff,0xd8,0xff]){Some("jpg")}
    else if bytes.starts_with(b"GIF87a")||bytes.starts_with(b"GIF89a"){Some("gif")}
    else if bytes.starts_with(b"RIFF")&&bytes.get(8..12)==Some(b"WEBP"){Some("webp")}
    else{None}
}
fn page_name(i:usize,ext:&str)->String{format!("{:04}.{ext}",i+1)}
fn checked_root(root:&Path)->Result<PathBuf>{
    let m=io(fs::symlink_metadata(root))?;
    if !m.is_dir()||m.file_type().is_symlink(){return Err("Reader download directory is not ordinary.");}
    #[cfg(windows)] {use std::os::windows::fs::MetadataExt;if m.file_attributes()&0x400!=0{return Err("Reader download directory is redirected.");}}
    io(root.canonicalize())
}
fn paths(root:&Path,t:&DownloadTicket)->Result<(PathBuf,PathBuf)>{
    if t.id<=0||!is_hex(&t.lease,32){return Err("Invalid Reader download ticket.");}
    Ok((root.join(format!(".stage-{}-{}.cbz",t.id,t.lease)),
        root.join(format!("chapter-{}-{}.cbz",t.id,t.lease))))
}
fn ordinary_file(path:&Path)->Result<File>{
    let m=io(fs::symlink_metadata(path))?;
    if !m.is_file()||m.file_type().is_symlink()||m.len()>MAX_ARCHIVE{return Err("Reader archive is not an ordinary bounded file.");}
    #[cfg(windows)] {use std::os::windows::fs::MetadataExt;if m.file_attributes()&0x400!=0{return Err("Reader archive is redirected.");}}
    let f=io(File::open(path))?;let opened=io(f.metadata())?;
    if !opened.is_file()||opened.len()!=m.len(){return Err("Reader archive changed.");}
    #[cfg(windows)] {use std::os::windows::fs::MetadataExt;if opened.file_attributes()&0x400!=0{return Err("Reader archive is redirected.");}}
    Ok(f)
}
fn archive_digest(mut f:&File)->Result<(u64,String)>{
    let mut sha=Sha256::new();let mut size=0u64;let mut buf=[0u8;65536];
    loop{let n=io(f.read(&mut buf))?;if n==0{break;}size+=n as u64;if size>MAX_ARCHIVE{return Err("Reader archive exceeded its size limit.");}sha.update(&buf[..n]);}
    Ok((size,hex(&sha.finalize())))
}
fn verify_archive(path:&Path,r:&Receipt)->Result<()>{
    if r.pages.is_empty()||r.pages.len()>MAX_PAGES||r.archive_size>MAX_ARCHIVE||!is_hex(&r.archive_sha256,64)||!is_hex(&r.transport_digest,64){return Err("Invalid Reader archive receipt.");}
    let mut f=ordinary_file(path)?;
    if archive_digest(&f)?!=(r.archive_size,r.archive_sha256.clone()){return Err("Reader archive bytes changed.");}
    use std::io::Seek;io(f.rewind())?;
    let mut zip=z(ZipArchive::new(f))?;
    if zip.len()!=r.pages.len(){return Err("Reader archive page count changed.");}
    for (i,p) in r.pages.iter().enumerate(){verified_entry(&mut zip,i,p)?;}
    Ok(())
}
fn verified_entry(zp:&mut ZipArchive<File>,i:usize,p:&PageReceipt)->Result<Vec<u8>>{
    if p.size==0||p.size>MAX_IMAGE as u64||!is_hex(&p.sha256,64){return Err("Invalid Reader page receipt.");}
    let mut e=z(zp.by_index(i))?;
    if !e.is_file()||e.name()!=p.name||e.size()!=p.size{return Err("Reader archive page identity changed.");}
    let mut bytes=Vec::with_capacity(p.size as usize);
    io((&mut e).take(p.size+1).read_to_end(&mut bytes))?;
    let ext=image_ext(&bytes).ok_or("Unsupported Reader image format.")?;
    if bytes.len() as u64!=p.size||page_name(i,ext)!=p.name||sha(&bytes)!=p.sha256{return Err("Reader archive page bytes changed.");}
    Ok(bytes)
}
impl ArchiveBuilder{
    pub fn push_page(&mut self,index:usize,digest:[u8;32],bytes:&[u8])->Result<()>{
        if index!=self.pages.len()||digest!=self.digest||self.pages.len()>=self.count||bytes.is_empty()||bytes.len()>MAX_IMAGE
            ||self.total+bytes.len() as u64>MAX_ARCHIVE-1024*1024{return Err("Reader archive page or size limit exceeded.");}
        let ext=image_ext(bytes).ok_or("Unsupported Reader image format.")?;
        let name=page_name(self.pages.len(),ext);
        z(self.zip.start_file(&name,SimpleFileOptions::default().compression_method(CompressionMethod::Stored)))?;
        io(self.zip.write_all(bytes))?;self.total+=bytes.len() as u64;
        self.pages.push(PageReceipt{name,size:bytes.len() as u64,sha256:sha(bytes)});
        Ok(())
    }
}
impl NativeReaderState{
    pub fn download_status(&self)->Result<Value>{
        let paused:bool=db(self.db.query_row("SELECT paused FROM download_control WHERE id=1",[],|r|r.get(0)))?;
        let mut q=db(self.db.prepare("SELECT d.chapter_id,c.manga_id,m.title,c.name,c.page_count,d.state,d.tries
          FROM download d JOIN chapter c ON c.id=d.chapter_id JOIN manga m ON m.id=c.manga_id
          WHERE d.state<>4 ORDER BY d.queue_order LIMIT 1001"))?;
        let rows=db(q.query_map([],|r|Ok(json!({"id":r.get::<_,i32>(0)?,"mangaId":r.get::<_,i32>(1)?,
            "mangaTitle":r.get::<_,String>(2)?,"chapterName":r.get::<_,String>(3)?,
            "pageCount":r.get::<_,Option<i32>>(4)?.unwrap_or(-1),"isDownloaded":false,
            "state":match r.get::<_,i32>(5)?{0=>"QUEUED",1|3=>"DOWNLOADING",_=>"ERROR"},
            "progress":0.0,"tries":r.get::<_,i32>(6)?}))))?;
        let mut queue=db(rows.collect::<rusqlite::Result<Vec<_>>>())?;
        if queue.len()>1000{return Err("Reader download queue exceeded its limit.");}
        for (i,row) in queue.iter_mut().enumerate(){row["position"]=json!(i);}
        let stopped=paused||queue.iter().all(|r|r["state"]=="ERROR");
        Ok(json!({"state":if stopped{"STOPPED"}else{"STARTED"},"queue":queue}))
    }
    pub fn enqueue_downloads(&mut self,ids:&[i32])->Result<Value>{
        let ids=selection(ids)?;
        let tx=db(self.db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        let active:i64=db(tx.query_row("SELECT count(*) FROM download WHERE state<>4",[],|r|r.get(0)))?;
        if active+ids.len() as i64>QUEUE_LIMIT{return Err("Reader download queue would exceed 1000 chapters.");}
        for id in ids{
            db(tx.execute("INSERT INTO download(chapter_id,queue_order,state) VALUES(?1,(SELECT coalesce(max(queue_order),0)+1 FROM download),0)",[id]))?;
        }
        db(tx.commit())?;self.download_status()
    }
    pub fn cancel_downloads(&mut self,ids:&[i32])->Result<Value>{
        let ids=selection(ids)?;let tx=db(self.db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        for id in ids{if db(tx.execute("DELETE FROM download WHERE chapter_id=?1 AND state<>4",[id]))?!=1{return Err("Reader download selection changed.");}}
        db(tx.commit())?;self.download_status()
    }
    pub fn retry_downloads(&mut self,ids:&[i32])->Result<Value>{
        let ids=selection(ids)?;let tx=db(self.db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        for id in ids{if db(tx.execute("UPDATE download SET state=0,lease=NULL,receipt=NULL WHERE chapter_id=?1 AND state=2",[id]))?!=1{return Err("Reader download selection changed.");}}
        db(tx.commit())?;self.download_status()
    }
    pub fn pause_downloads(&mut self,paused:bool)->Result<Value>{
        db(self.db.execute("UPDATE download_control SET paused=?1 WHERE id=1",[paused]))?;self.download_status()
    }
    pub fn next_download(&mut self)->Result<Option<(DownloadTicket,DownloadTarget)>>{
        let tx=db(self.db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        let row:Option<(i32,String,String,String)>=db(tx.query_row("SELECT d.chapter_id,m.source,m.locator,c.locator
          FROM download d JOIN chapter c ON c.id=d.chapter_id JOIN manga m ON m.id=c.manga_id
          WHERE d.state=0 AND (SELECT paused FROM download_control WHERE id=1)=0
          AND NOT EXISTS(SELECT 1 FROM download WHERE state IN(1,3)) ORDER BY d.queue_order LIMIT 1",[],
          |r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).optional())?;
        let Some((id,source,manga_locator,chapter_locator))=row else{return Ok(None);};
        let mut random=[0u8;16];getrandom::fill(&mut random).map_err(|_|"Reader download ticket failed.")?;
        let lease=hex(&random);
        db(tx.execute("UPDATE download SET state=1,lease=?2,tries=tries+1 WHERE chapter_id=?1",params![id,lease]))?;
        db(tx.commit())?;
        Ok(Some((DownloadTicket{id,lease},DownloadTarget{source,manga_locator,chapter_locator})))
    }
    pub fn download_live(&self,ticket:&DownloadTicket)->Result<bool>{
        db(self.db.query_row("SELECT EXISTS(SELECT 1 FROM download WHERE chapter_id=?1 AND lease=?2 AND state=1)
          AND (SELECT paused FROM download_control WHERE id=1)=0",params![ticket.id,ticket.lease],|r|r.get(0)))
    }
    pub fn begin_archive(&self,root:&Path,ticket:DownloadTicket,manifest:ChapterManifest<'_>)->Result<ArchiveBuilder>{
        let count=manifest.pages;
        if count==0||count>MAX_PAGES||!source(manifest.source)||!locator(manifest.manga_locator)||!locator(manifest.chapter_locator){return Err("Invalid Reader download manifest.");}
        let owns:bool=db(self.db.query_row("SELECT EXISTS(SELECT 1 FROM download d JOIN chapter c ON c.id=d.chapter_id JOIN manga m ON m.id=c.manga_id
          WHERE d.chapter_id=?1 AND d.lease=?2 AND d.state=1 AND m.source=?3 AND m.locator=?4 AND c.locator=?5)",
          params![ticket.id,ticket.lease,manifest.source,manifest.manga_locator,manifest.chapter_locator],|r|r.get(0)))?;
        if !owns||!self.download_live(&ticket)?{return Err("Reader download identity changed or is paused.");}
        let root=checked_root(root)?;let (stage,_)=paths(&root,&ticket)?;
        let f=io(OpenOptions::new().read(true).write(true).create_new(true).open(stage))?;
        Ok(ArchiveBuilder{ticket,root,zip:ZipWriter::new(f),count,digest:manifest.digest,total:0,pages:vec![]})
    }
    /// Durable receipt precedes publication. Interrupted ready rows can be recovered
    /// using only exact verified bytes; unknown files are never deleted.
    pub fn prepare_archive(&mut self,b:ArchiveBuilder)->Result<DownloadTicket>{
        let ArchiveBuilder{ticket,root,zip,count,digest,pages,..}=b;
        if pages.len()!=count{return Err("Reader archive is incomplete.");}
        let mut f=z(zip.finish())?;io(f.sync_all())?;use std::io::Seek;io(f.rewind())?;
        let (archive_size,archive_sha256)=archive_digest(&f)?;drop(f);
        let receipt=Receipt{archive_size,archive_sha256,transport_digest:hex(&digest),pages};
        let (stage,_)=paths(&root,&ticket)?;verify_archive(&stage,&receipt)?;
        let raw=serde_json::to_string(&receipt).map_err(|_|"Reader archive receipt failed.")?;
        if db(self.db.execute("UPDATE download SET state=3,receipt=?3 WHERE chapter_id=?1 AND lease=?2 AND state=1",params![ticket.id,ticket.lease,raw]))?!=1{return Err("Reader download was cancelled.");}
        Ok(ticket)
    }
    pub fn publish_archive(&mut self,root:&Path,ticket:&DownloadTicket)->Result<()>{
        let root=checked_root(root)?;let (stage,final_path)=paths(&root,ticket)?;
        let tx=db(self.db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        let raw:String=db(tx.query_row("SELECT receipt FROM download WHERE chapter_id=?1 AND lease=?2 AND state=3",params![ticket.id,ticket.lease],|r|r.get(0)))?;
        if raw.len()>1024*1024{return Err("Invalid Reader archive receipt.");}
        let receipt:Receipt=serde_json::from_str(&raw).map_err(|_|"Invalid Reader archive receipt.")?;
        let prior:Option<Vec<u8>>=db(tx.query_row("SELECT progress_manifest FROM chapter WHERE id=?1",[ticket.id],|r|r.get(0)))?;
        if prior.as_ref().is_some_and(|d|hex(d)!=receipt.transport_digest){return Err("Reader manifest changed. Saved progress was retained.");}
        if final_path.exists(){verify_archive(&final_path,&receipt)?;}else{
            verify_archive(&stage,&receipt)?;
            // Atomic create without replacement on the private same-volume download root.
            // If filesystem does not support hard links, fail closed, keep stage/receipt.
            io(fs::hard_link(&stage,&final_path))?;
            verify_archive(&final_path,&receipt)?;
        }
        let count=receipt.pages.len() as i32;
        if db(tx.execute("UPDATE chapter SET page_count=?2 WHERE id=?1",params![ticket.id,count]))?!=1{return Err("Reader download chapter changed.");}
        db(tx.execute("UPDATE download SET state=4 WHERE chapter_id=?1 AND lease=?2",params![ticket.id,ticket.lease]))?;
        db(tx.commit())?;
        // Keep the staging hard link for now; never delete a path on a hash-only
        // check. Production integration can retire it using exact handle identity.
        Ok(())
    }
    pub fn recover_archives(&mut self,root:&Path)->Result<()>{
        let tickets={
            let mut q=db(self.db.prepare("SELECT chapter_id,lease FROM download WHERE state=3 ORDER BY queue_order"))?;
            let rows=db(q.query_map([],|r|Ok(DownloadTicket{id:r.get(0)?,lease:r.get(1)?})))?;
            db(rows.collect::<rusqlite::Result<Vec<_>>>())?
        };
        for t in tickets{if self.publish_archive(root,&t).is_err(){
            db(self.db.execute("UPDATE download SET state=2 WHERE chapter_id=?1 AND lease=?2 AND state=3",params![t.id,t.lease]))?;
        }}
        Ok(())
    }
    pub fn fail_download(&mut self,ticket:&DownloadTicket)->Result<()>{
        db(self.db.execute("UPDATE download SET state=2 WHERE chapter_id=?1 AND lease=?2 AND state=1",params![ticket.id,ticket.lease]))?;
        Ok(())
    }
    /// Revalidate complete receipt before using it as offline transport. Source
    /// availability is not required, and no unknown file is guessed by title.
    pub fn offline_pages(&self,root:&Path,id:i32)->Result<(usize,[u8;32])>{
        let (path,r)=self.offline_receipt(root,id)?;
        if let Err(e)=verify_archive(&path,&r){
            db(self.db.execute("UPDATE download SET state=2 WHERE chapter_id=?1 AND state=4",[id]))?;
            return Err(e);
        }
        let mut digest=[0u8;32];
        if !is_hex(&r.transport_digest,64) {return Err("Invalid Reader transport receipt.");}
        for (i,b) in digest.iter_mut().enumerate(){*b=u8::from_str_radix(&r.transport_digest[i*2..i*2+2],16).map_err(|_|"Invalid Reader transport receipt.")?;}
        Ok((r.pages.len(),digest))
    }
    fn offline_receipt(&self,root:&Path,id:i32)->Result<(PathBuf,Receipt)>{
        let (lease,raw):(String,String)=db(self.db.query_row("SELECT lease,receipt FROM download WHERE chapter_id=?1 AND state=4",[id],|r|Ok((r.get(0)?,r.get(1)?))))?;
        if raw.len()>1024*1024{return Err("Invalid Reader archive receipt.");}
        let receipt=serde_json::from_str(&raw).map_err(|_|"Invalid Reader archive receipt.")?;
        let (_,file)=paths(&checked_root(root)?,&DownloadTicket{id,lease})?;
        Ok((file,receipt))
    }
    pub fn offline_page(&self,root:&Path,id:i32,index:usize)->Result<Vec<u8>>{
        let (path,r)=self.offline_receipt(root,id)?;
        let p=r.pages.get(index).ok_or("Reader offline page is out of range.")?;
        let result=(||{let mut a=z(ZipArchive::new(ordinary_file(&path)?))?;
            if a.len()!=r.pages.len(){return Err("Reader archive page count changed.");}
            verified_entry(&mut a,index,p)})();
        if result.is_err(){db(self.db.execute("UPDATE download SET state=2 WHERE chapter_id=?1 AND state=4",[id]))?;}
        result
    }
}
fn selection(ids:&[i32])->Result<Vec<i32>>{
    if ids.is_empty()||ids.len()>SELECTION_LIMIT||ids.iter().any(|id|*id<=0)
        ||ids.iter().collect::<std::collections::BTreeSet<_>>().len()!=ids.len(){return Err("Select 1-100 distinct Reader chapters.");}
    Ok(ids.to_vec())
}

#[cfg(test)]
mod tests{
    use super::*;
    use crate::read_native_state::{MangaInput,ChapterInput};
    // Original generated 1x1 PNG fixture, no network/third-party media.
    const PNG:&[u8]=&[137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,1,0,0,0,1,8,6,0,0,0,31,21,196,137,0,0,0,13,73,68,65,84,120,156,99,144,119,191,252,31,0,3,251,2,57,207,21,5,255,0,0,0,0,73,69,78,68,174,66,96,130];
    const PNG2:&[u8]=&[137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,1,0,0,0,1,8,6,0,0,0,31,21,196,137,0,0,0,13,73,68,65,84,120,156,99,56,153,42,242,31,0,5,127,2,66,180,177,144,95,0,0,0,0,73,69,78,68,174,66,96,130];
    #[test]
    fn exact_offline_cbz_and_crash_recovery(){
        let dir=super::super::tests::TestDir::new();
        let db_path=dir.path().join("offline.sqlite");
        let root=dir.path().join("downloads");fs::create_dir(&root).unwrap();
        let sentinel=root.join("unrelated-user.cbz");fs::write(&sentinel,b"keep").unwrap();
        let (id,chapter,other,ready);
        let source="9007199254740995";
        {
            let mut s=NativeReaderState::open(&db_path).unwrap();
            id=s.upsert_manga(MangaInput{source,locator:"/m",title:"Original QA",author:"",artist:"",description:"",genres:&[]}).unwrap();
            let ids=s.upsert_chapters(id,source,"/m",&[
              ChapterInput{locator:"/c",name:"Ch1",number:Some(1.0),source_order:1,scanlator:None},
              ChapterInput{locator:"/c2",name:"Ch2",number:Some(2.0),source_order:2,scanlator:None}]).unwrap();
            chapter=ids[0];other=ids[1];
            assert!(s.enqueue_downloads(&[chapter,i32::MAX]).is_err());
            assert_eq!(s.download_status().unwrap()["queue"],json!([]));
            s.enqueue_downloads(&[chapter,other]).unwrap();
            assert!(s.enqueue_downloads(&[chapter]).is_err());
            s.pause_downloads(true).unwrap();assert!(s.next_download().unwrap().is_none());
            s.pause_downloads(false).unwrap();
            let (ticket,target)=s.next_download().unwrap().unwrap();
            assert_eq!(target.chapter_locator,"/c");
            assert!(s.download_live(&ticket).unwrap());
            assert!(s.next_download().unwrap().is_none());
            assert!(s.begin_archive(&root,ticket.clone(),ChapterManifest{source,manga_locator:"/m",chapter_locator:"/c2",pages:2,digest:[8;32]}).is_err());
            let mut writer=s.begin_archive(&root,ticket,ChapterManifest{source,manga_locator:"/m",chapter_locator:"/c",pages:2,digest:[8;32]}).unwrap();
            assert!(writer.push_page(0,[9;32],PNG).is_err());
            assert!(writer.push_page(1,[8;32],PNG).is_err());
            writer.push_page(0,[8;32],PNG).unwrap();writer.push_page(1,[8;32],PNG2).unwrap();
            ready=s.prepare_archive(writer).unwrap();
            assert!(s.offline_pages(&root,chapter).is_err());
            // Simulate process interruption after durable receipt, before publication.
        }
        let mut s=NativeReaderState::open(&db_path).unwrap();
        s.recover_archives(&root).unwrap();
        let (count,digest)=s.offline_pages(&root,chapter).unwrap();assert_eq!(count,2);
        assert_eq!(s.offline_page(&root,chapter,0).unwrap(),PNG);
        assert_eq!(s.offline_page(&root,chapter,1).unwrap(),PNG2);
        assert!(s.offline_page(&root,chapter,2).is_err());
        assert_eq!(s.cached_manga(id).unwrap()["chapters"][1]["isDownloaded"],true);
        let open=s.open_chapter(chapter,ChapterManifest{source,manga_locator:"/m",chapter_locator:"/c",pages:count,digest}).unwrap();
        let token=open["session"].as_str().unwrap();
        s.record_verified_page(chapter,token,digest,1).unwrap();
        s.save_progress(chapter,token,digest,1,true).unwrap();
        assert_eq!(s.history().unwrap()["nodes"][0]["id"],chapter);
        assert!(s.cancel_downloads(&[chapter]).is_err());
        assert!(s.enqueue_downloads(&[chapter]).is_err());
        let (ticket,_)=s.next_download().unwrap().unwrap();assert_eq!(ticket.id,other);
        s.fail_download(&ticket).unwrap();
        assert_eq!(s.download_status().unwrap()["queue"][0]["state"],"ERROR");
        s.retry_downloads(&[other]).unwrap();let (ticket,_)=s.next_download().unwrap().unwrap();
        s.cancel_downloads(&[other]).unwrap();assert!(!s.download_live(&ticket).unwrap());
        assert!(s.begin_archive(&root,ticket,ChapterManifest{source,manga_locator:"/m",chapter_locator:"/c2",pages:1,digest:[8;32]}).is_err());
        assert_eq!(fs::read(&sentinel).unwrap(),b"keep");
        let (_,file)=paths(&checked_root(&root).unwrap(),&ready).unwrap();
        fs::write(file,b"tampered").unwrap();
        assert!(s.offline_pages(&root,chapter).is_err());
        assert!(s.offline_page(&root,chapter,0).is_err());
        assert_eq!(s.cached_manga(id).unwrap()["chapters"][1]["isDownloaded"],false);
        assert_eq!(fs::read(&sentinel).unwrap(),b"keep");
    }
}
