//! Explicitly reviewed removal of verified native-owned remote chapter archives.
//! A durable intent precedes each exact held-handle delete; recovery never deletes
//! a file again. If a reviewed deletion completed before a crash, reconcile only
//! its exact database receipt. Existing files require a new review.
use super::*;
use std::time::{Duration,Instant};
const MAX_ITEMS:usize=50;
const CHANGED:&str="The reviewed downloads or reading state changed. Review the selection again.";
const ELIGIBLE:&str=" FROM download d JOIN chapter c ON c.id=d.chapter_id JOIN manga m ON m.id=c.manga_id
 JOIN extension_source s ON s.id=m.source JOIN extension_active a ON a.package=s.package AND a.installed=1
 WHERE d.state=4 AND c.is_read=1 AND c.bookmarked=0 AND m.in_library=1 AND m.source<>'0'
 AND NOT EXISTS(SELECT 1 FROM download_cleanup_intent i WHERE i.chapter_id=d.chapter_id)";
#[derive(Clone,PartialEq)]
struct Candidate{ticket_id:i32,lease:String,raw:String,public:Value,bytes:u64}
struct CleanupItem{candidate:Candidate,file:File}
pub struct NativeDownloadCleanupReview{owner:[u8;16],root:storage::RootPin,id:String,created:Instant,items:Vec<CleanupItem>}
impl NativeDownloadCleanupReview{
 pub fn id(&self)->&str{&self.id}
 pub fn expired(&self)->bool{self.created.elapsed()>Duration::from_secs(600)}
 pub fn preview(&self)->Value{json!({"reviewId":self.id,"items":self.items.iter().map(|x|x.candidate.public.clone()).collect::<Vec<_>>(),"totalBytes":self.items.iter().map(|x|x.candidate.bytes).sum::<u64>()})}
 pub fn description(&self)->String{
  let titles=self.items.iter().map(|x|format!("{} — {}",x.candidate.public["mangaTitle"].as_str().unwrap_or(""),x.candidate.public["chapterName"].as_str().unwrap_or(""))).collect::<Vec<_>>().join("\n");
  format!("Remove {} verified downloaded chapter archives ({} bytes)? Reading progress, bookmarks, library entries and local imports remain.\n\n{}",self.items.len(),self.items.iter().map(|x|x.candidate.bytes).sum::<u64>(),titles)
 }
}
impl NativeReaderState{
 fn cleanup_idle(&self)->Result<()>{
  if self.session.is_some()||db(self.db.query_row("SELECT EXISTS(SELECT 1 FROM download WHERE state<>4)",[],|r|r.get::<_,bool>(0)))?{return Err("Close the current chapter and finish or cancel the download queue before cleanup.")}
  if !self.private{return Err("Reader cleanup requires private owned storage.")}
  Ok(())
 }
 fn cleanup_candidate(&self,id:i32)->Result<Candidate>{
  let (lease,raw,mid,source,title,mloc,chapter,cloc,pkg):(String,String,i32,String,String,String,String,String,String)=
    db(self.db.query_row(&format!("SELECT d.lease,d.receipt,m.id,m.source,m.title,m.locator,c.name,c.locator,a.package{ELIGIBLE} AND d.chapter_id=?1"),[id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?,r.get(6)?,r.get(7)?,r.get(8)?))))?;
  if raw.len()>1024*1024||!is_hex(&lease,32){return Err(CHANGED)}
  let receipt:Receipt=serde_json::from_str(&raw).map_err(|_|CHANGED)?;
  if receipt.archive_size==0||receipt.archive_size>MAX_ARCHIVE||!is_hex(&receipt.archive_sha256,64)||receipt.pages.is_empty()||receipt.pages.len()>MAX_PAGES{return Err(CHANGED)}
  let mi=super::super::identity("tsugi-manga-v1",&source,&mloc);
  let ci=super::super::identity("tsugi-chapter-v1",&mi,&cloc);
  let public=json!({"chapterId":id,"mangaId":mid,"mangaIdentity":mi,"chapterIdentity":ci,"mangaTitle":title,"chapterName":chapter,"sourceName":pkg,"bytes":receipt.archive_size,"files":1,"format":"cbz"});
  Ok(Candidate{ticket_id:id,lease,raw,public,bytes:receipt.archive_size})
 }
 pub fn cleanup_candidates(&mut self,root:&Path,offset:u32)->Result<Value>{
  self.recover_cleanup_intents(root)?;
  self.cleanup_idle()?;
  if offset>10000||offset%100!=0{return Err("Invalid Reader cleanup offset.")}
  let root=self.pinned_download_root(root)?;
  let (count,ids)={
    let mut q=db(self.db.prepare(&format!("SELECT d.chapter_id{ELIGIBLE} ORDER BY d.chapter_id LIMIT 10001")))?;
    let rows=db(q.query_map([],|r|r.get::<_,i32>(0)))?;
    let ids=db(rows.collect::<rusqlite::Result<Vec<_>>>())?;
    if ids.len()>10000{return Err("Reader cleanup inventory exceeded its limit.")}
    (ids.len(),ids)
  };
  let mut total=0u64;let mut items=Vec::new();
  for (i,id) in ids.into_iter().enumerate(){let c=self.cleanup_candidate(id)?;
    total=total.checked_add(c.bytes).ok_or(CHANGED)?;
    if i>=offset as usize&&i<offset as usize+100 {let (_,file)=paths(root.path(),&DownloadTicket{id,lease:c.lease.clone()})?;
       if io(ordinary_file(&file,false,true)?.metadata())?.len()!=c.bytes{return Err(CHANGED)}
       items.push(c.public);
    }
  }
  Ok(json!({"items":items,"totalCount":count,"totalBytes":total,"offset":offset}))
 }
 pub fn review_cleanup(&mut self,root:&Path,ids:&[i32],stop:&std::sync::atomic::AtomicBool)->Result<NativeDownloadCleanupReview>{
  self.recover_cleanup_intents(root)?;self.cleanup_idle()?;
  if ids.is_empty()||ids.len()>MAX_ITEMS||ids.iter().any(|id|*id<=0)||ids.iter().collect::<std::collections::BTreeSet<_>>().len()!=ids.len(){return Err("Select 1–50 distinct downloaded chapters.")}
  let root=self.pinned_download_root(root)?;let mut total=0u64;let mut items=Vec::new();
  for &id in ids{
    if stop.load(std::sync::atomic::Ordering::Acquire){return Err("Reader request cancelled.")}
    let c=self.cleanup_candidate(id)?;
    total=total.checked_add(c.bytes).filter(|n|*n<=MAX_ARCHIVE).ok_or("Review at most 2 GiB of archives at once.")?;
    let (_,path)=paths(root.path(),&DownloadTicket{id,lease:c.lease.clone()})?;
    let mut file=ordinary_file(&path,true,true)?;
    let receipt:Receipt=serde_json::from_str(&c.raw).map_err(|_|CHANGED)?;
    verify_archive_file(&mut file,&receipt)?;
    items.push(CleanupItem{candidate:c,file});
  }
  let mut nonce=[0u8;16];getrandom::fill(&mut nonce).map_err(|_|CHANGED)?;
  Ok(NativeDownloadCleanupReview{owner:self.instance,root,id:hex(&nonce),created:Instant::now(),items})
 }
 pub fn apply_cleanup(&mut self,review:NativeDownloadCleanupReview,stop:&std::sync::atomic::AtomicBool)->Result<Value>{
  self.cleanup_idle()?;
  if review.owner!=self.instance||review.created.elapsed()>Duration::from_secs(600){return Err(CHANGED)}
  let _root=self.pinned_download_root(review.root.path())?;
  for item in &review.items{
    if self.cleanup_candidate(item.candidate.ticket_id)?!=item.candidate{return Err(CHANGED)}
    storage::verify_file_handle(&item.file,true)?;
  }
  let mut results=Vec::new();let mut removed=0usize;let mut bytes=0u64;let mut blocked=false;
  for item in review.items{
    let c=item.candidate;let id=c.ticket_id;
    if blocked||stop.load(std::sync::atomic::Ordering::Acquire){results.push(json!({"chapterId":id,"status":"not-attempted","bytes":c.bytes}));continue}
    let result=(||->Result<()>{
      let (_,path)=paths(review.root.path(),&DownloadTicket{id,lease:c.lease.clone()})?;
      // Autocommit intent before marking the held file for deletion.
      db(self.db.execute("INSERT INTO download_cleanup_intent VALUES(?1,?2,?3)",params![id,c.lease,sha(c.raw.as_bytes())]))?;
      storage::delete_pinned(&item.file)?;
      drop(item.file);
      if !fs::symlink_metadata(&path).is_err_and(|e|e.kind()==std::io::ErrorKind::NotFound){return Err("Reader archive removal could not be confirmed.")}
      self.finish_cleanup_receipt(id,&c.lease,&c.raw)?;
      Ok(())
    })();
    match result{Ok(())=>{removed+=1;bytes+=c.bytes;results.push(json!({"chapterId":id,"status":"removed","bytes":c.bytes}));},
      Err(error)=>{blocked=true;results.push(json!({"chapterId":id,"status":"failed","bytes":c.bytes,"error":error}));}}
  }
  Ok(json!({"reviewId":review.id,"items":results,"removedCount":removed,"removedBytes":bytes,"metadataPreserved":true}))
 }
 fn finish_cleanup_receipt(&mut self,id:i32,lease:&str,raw:&str)->Result<()>{
  let tx=db(self.db.transaction_with_behavior(TransactionBehavior::Immediate))?;
  if db(tx.execute("DELETE FROM download WHERE chapter_id=?1 AND state=4 AND lease=?2 AND receipt=?3
    AND EXISTS(SELECT 1 FROM download_cleanup_intent i WHERE i.chapter_id=?1 AND i.lease=?2 AND i.receipt_sha=?4)",params![id,lease,raw,sha(raw.as_bytes())]))?!=1{return Err(CHANGED)}
  db(tx.commit())?;Ok(())
 }
 pub fn recover_cleanup_intents(&mut self,root:&Path)->Result<()>{
  let root=self.pinned_download_root(root)?;
  let intents={let mut q=db(self.db.prepare("SELECT i.chapter_id,i.lease,i.receipt_sha,d.lease,d.receipt,d.state FROM download_cleanup_intent i JOIN download d ON d.chapter_id=i.chapter_id ORDER BY i.chapter_id LIMIT 51"))?;
      let rows=db(q.query_map([],|r|Ok((r.get::<_,i32>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,String>(3)?,r.get::<_,String>(4)?,r.get::<_,i32>(5)?))))?;
      db(rows.collect::<rusqlite::Result<Vec<_>>>())?};
  if intents.len()>MAX_ITEMS{return Err(CHANGED)}
  for (id,lease,digest,current,raw,state) in intents{
    if state!=4||current!=lease||sha(raw.as_bytes())!=digest{return Err(CHANGED)}
    let (_,path)=paths(root.path(),&DownloadTicket{id,lease:lease.clone()})?;
    match fs::symlink_metadata(&path){
       Err(e) if e.kind()==std::io::ErrorKind::NotFound=>self.finish_cleanup_receipt(id,&lease,&raw)?,
       Ok(_)=>{let file=ordinary_file(&path,false,true)?;let receipt:Receipt=serde_json::from_str(&raw).map_err(|_|CHANGED)?;
          if io(file.metadata())?.len()!=receipt.archive_size{return Err(CHANGED)}
          // File still exists: no automatic retry/deletion. A fresh explicit
          // review, including full hash verification, is required.
          db(self.db.execute("DELETE FROM download_cleanup_intent WHERE chapter_id=?1 AND lease=?2 AND receipt_sha=?3",params![id,lease,digest]))?;
       },
       _=>return Err(CHANGED)
    }
  }
  Ok(())
 }
}

#[cfg(test)]
mod tests{
 use super::*;
 use crate::read_native_state::{MangaInput,ChapterInput};
 #[test]
 fn portable_restore_exact_flags_skip_unverified_offset(){
   let dir=super::super::super::tests::TestDir::new();
   let mut s=NativeReaderState::open(&dir.path().join("restore.sqlite")).unwrap();
   let source="922337203685477000";
   let m=s.upsert_manga(MangaInput{source,locator:"/m",title:"Restore fixture",author:"",artist:"",description:"",genres:&[],raw:json!({"url":"/m","title":"Restore fixture"})}).unwrap();
   s.set_library(m,true).unwrap();
   let ids=s.upsert_chapters(m,source,"/m",&[
      ChapterInput{locator:"/a",name:"ChA",number:Some(1.0),source_order:1,scanlator:None,raw:json!({"url":"/a","name":"ChA","dateUpload":1})},
      ChapterInput{locator:"/b",name:"ChB",number:Some(2.0),source_order:2,scanlator:None,raw:json!({"url":"/b","name":"ChB","dateUpload":2})}]).unwrap();
   let opened=s.open_chapter(ids[1],ChapterManifest{source,manga_locator:"/m",chapter_locator:"/b",pages:3,digest:[42;32]}).unwrap();
   let token=opened["session"].as_str().unwrap();
   s.record_verified_page(ids[1],token,[42;32],0).unwrap();
   s.save_progress(ids[1],token,[42;32],0,false).unwrap();
   s.close_chapter(ids[1],token).unwrap();
   let snap=s.backup_manga(m).unwrap();
   let chapters=snap["chapters"].as_array().unwrap();
   let a=&chapters[0];let b=&chapters[1];
   let patch=|v:&Value,read:bool,bookmark:bool,page:Option<u32>|crate::bridge::MangaProgressPatch{
      identity:v["identity"].as_str().unwrap().into(),expected_read:false,expected_bookmarked:false,
      expected_last_page:v["lastPageRead"].as_u64().unwrap() as u32,expected_page_count:v["pageCount"].as_u64().unwrap() as u32,
      expected_last_read_at:v["lastReadAt"].as_str().unwrap().into(),mark_read:read,bookmark,page};
   let changes=[patch(a,true,true,None),patch(b,false,false,Some(2))];
   let result=s.restore_manga_progress(m,snap["identity"].as_str().unwrap(),&changes).unwrap();
   assert_eq!(result["confirmed"],1);assert_eq!(result["skippedPartialPages"],1);assert_eq!(result["complete"],false);
   let after=s.backup_manga(m).unwrap();assert_eq!(after["chapters"][0]["isRead"],true);
   assert_eq!(after["chapters"][0]["isBookmarked"],true);assert_eq!(after["chapters"][1]["lastPageRead"],0);
   assert!(s.restore_manga_progress(m,snap["identity"].as_str().unwrap(),&changes).is_err());
 }
 #[test]
 fn cleanup_exact_owned_archive_and_retained_metadata(){
   let dir=super::super::super::tests::TestDir::new();
   let (mut s,root)=crate::read_native_state_dispatch::open_private_reader(&dir.path().join("reading-native")).unwrap();
   let source="922337203685477000";
   s.db.execute("INSERT INTO extension_repo(index_url,direct_url,name,digest,registered,legacy) VALUES('fixture','fixture','Fixture','fixture',1,0)",[]).unwrap();
   s.db.execute("INSERT INTO extension_active(package,repo,signer,version,code,sha,library,jar_url,entrypoint,metadata) VALUES('fixture.pkg','fixture','fixture','1',1,'fixture','','fixture','Fixture','{}')",[]).unwrap();
   s.db.execute("INSERT INTO extension_source VALUES(?1,'fixture.pkg')",[source]).unwrap();
   let manga=s.upsert_manga(MangaInput{source,locator:"/m",title:"Cleanup fixture",author:"",artist:"",description:"",genres:&[],raw:json!({"url":"/m","title":"Cleanup fixture"})}).unwrap();
   s.set_library(manga,true).unwrap();
   let ch=s.upsert_chapters(manga,source,"/m",&[ChapterInput{locator:"/c",name:"Ch1",number:Some(1.0),source_order:1,scanlator:None,raw:json!({"url":"/c","name":"Ch1","dateUpload":1})}]).unwrap()[0];
   let mut png=std::io::Cursor::new(Vec::new());
   image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(2,2,image::Rgba([1,2,3,255]))).write_to(&mut png,image::ImageFormat::Png).unwrap();
   s.enqueue_downloads(&[ch]).unwrap();let (ticket,_)=s.next_download().unwrap().unwrap();
   let mut b=s.begin_archive(&root,ticket,ChapterManifest{source,manga_locator:"/m",chapter_locator:"/c",pages:1,digest:[42;32]}).unwrap();
   b.push_page(0,[42;32],png.get_ref()).unwrap();let ticket=s.prepare_archive(b).unwrap();s.publish_archive(&root,&ticket).unwrap();
   let (_,path)=paths(&root,&ticket).unwrap();let original=fs::read(&path).unwrap();
   let sentinel=root.join("local-user.cbz");fs::write(&sentinel,b"keep").unwrap();
   let stop=std::sync::atomic::AtomicBool::new(false);
   assert!(s.review_cleanup(&root,&[ch],&stop).is_err());
   s.chapter_flags(&[ch],Some(true),Some(true)).unwrap();
   assert!(s.review_cleanup(&root,&[ch],&stop).is_err());
   s.chapter_flags(&[ch],None,Some(false)).unwrap();
   let before=s.backup_manga(manga).unwrap();
   // Interrupted after durable intent but before held deletion: recovery
   // never deletes an existing file, and clears only this exact intent.
   let c=s.cleanup_candidate(ch).unwrap();
   s.db.execute("INSERT INTO download_cleanup_intent VALUES(?1,?2,?3)",params![ch,c.lease,sha(c.raw.as_bytes())]).unwrap();
   drop(s);
   let (mut s,reopened_root)=crate::read_native_state_dispatch::open_private_reader(&dir.path().join("reading-native")).unwrap();
   assert_eq!(root,reopened_root);
   s.recover_cleanup_intents(&root).unwrap();assert_eq!(fs::read(&path).unwrap(),original);
   assert!(s.has_completed_archive(ch).unwrap());
   let review=s.review_cleanup(&root,&[ch],&stop).unwrap();
   assert_eq!(review.preview()["items"][0]["chapterId"],ch);
   drop(review);assert_eq!(fs::read(&path).unwrap(),original);
   let review=s.review_cleanup(&root,&[ch],&stop).unwrap();
   s.chapter_flags(&[ch],None,Some(true)).unwrap();
   assert!(s.apply_cleanup(review,&stop).is_err());assert!(path.exists());
   s.chapter_flags(&[ch],None,Some(false)).unwrap();
   let review=s.review_cleanup(&root,&[ch],&stop).unwrap();
   let result=s.apply_cleanup(review,&stop).unwrap();
   assert_eq!(result["removedCount"],1);assert!(!path.exists());
   assert_eq!(s.backup_manga(manga).unwrap(),before);
   assert!(!s.has_archive_receipt(ch).unwrap());
   // Second owned download: simulate termination after held delete and
   // before DB receipt commit. Restart reconciles only this exact missing file.
   s.enqueue_downloads(&[ch]).unwrap();let (ticket,_)=s.next_download().unwrap().unwrap();
   let mut b=s.begin_archive(&root,ticket,ChapterManifest{source,manga_locator:"/m",chapter_locator:"/c",pages:1,digest:[42;32]}).unwrap();
   b.push_page(0,[42;32],png.get_ref()).unwrap();let ticket=s.prepare_archive(b).unwrap();s.publish_archive(&root,&ticket).unwrap();
   let (_,path)=paths(&root,&ticket).unwrap();let c=s.cleanup_candidate(ch).unwrap();
   s.db.execute("INSERT INTO download_cleanup_intent VALUES(?1,?2,?3)",params![ch,c.lease,sha(c.raw.as_bytes())]).unwrap();
   let f=ordinary_file(&path,true,true).unwrap();storage::delete_pinned(&f).unwrap();drop(f);assert!(!path.exists());
   drop(s);
   let (mut s,reopened_root)=crate::read_native_state_dispatch::open_private_reader(&dir.path().join("reading-native")).unwrap();
   assert_eq!(root,reopened_root);s.recover_cleanup_intents(&root).unwrap();
   assert!(!s.has_archive_receipt(ch).unwrap());assert_eq!(s.backup_manga(manga).unwrap(),before);
   assert_eq!(fs::read(sentinel).unwrap(),b"keep");
 }
}
