//! Owned local CBZ importer. Source zero is never accepted from a remote host.
//! Review holds the exact selected archive; application publishes only reviewed bytes.
use super::*;
use std::{cmp::Ordering,collections::BTreeSet,time::{Duration,Instant},io::Seek,sync::atomic::{AtomicBool,Ordering as AtomicOrdering}};
const MAX_SELECTED:u64=256*1024*1024;
const MAX_EXPANDED:u64=512*1024*1024;
const MAX_ENTRIES:usize=2200;
const STALE:&str="The local archive review expired or changed. Choose it again.";

#[derive(Debug,Clone,PartialEq,Eq)]
struct LocalPage {index:usize,name:String,bytes:u64,sha256:String,width:u32,height:u32}
pub struct LocalImportReview {
    id:String,owner:[u8;16],created:Instant,title:String,description:String,original:File,_parent:storage::RootPin,
    sha256:String,archive_bytes:u64,expanded_bytes:u64,pages:Vec<LocalPage>,duplicate:bool,
}
impl LocalImportReview{
    pub fn id(&self)->&str{&self.id}
    pub fn description(&self)->&str{&self.description}
    pub fn preview(&self)->Value{
        json!({"reviewId":self.id,"title":self.title,"archiveSha256":self.sha256,
            "archiveBytes":self.archive_bytes,"expandedBytes":self.expanded_bytes,
            "pageCount":self.pages.len(),"duplicate":self.duplicate})
    }
}
fn selected_title(path:&Path)->Result<String>{
    if !path.is_absolute()||!path.extension().is_some_and(|x|x.eq_ignore_ascii_case("cbz")){return Err("Choose a local CBZ archive.");}
    let title=path.file_stem().and_then(|s|s.to_str()).ok_or("Invalid local CBZ filename.")?.trim();
    if title.is_empty()||title.chars().count()>500||title.chars().any(char::is_control){return Err("Invalid local CBZ title.");}
    Ok(title.to_owned())
}
fn safe_name(name:&str,dir:bool)->bool{
    let name=if dir{name.strip_suffix('/').unwrap_or(name)}else{name};
    !name.is_empty()&&name.len()<=1024&&!name.contains(['\\',':'])&&
      name.split('/').all(|c|!c.is_empty()&&c!="."&&c!=".."&&!c.ends_with(['.',' '])&&
         !c.starts_with(' ')&&!c.chars().any(char::is_control))
}
fn natural(a:&str,b:&str)->Ordering{
    // Compare digit runs without integer conversion/overflow; stable tie-break by raw name.
    let a0=a.to_lowercase();let b0=b.to_lowercase();
    let (a1,b1)=(a0.as_bytes(),b0.as_bytes());let (mut i,mut j)=(0,0);
    while i<a1.len()&&j<b1.len(){
        if a1[i].is_ascii_digit()&&b1[j].is_ascii_digit(){
            let (mut ie,mut je)=(i,j);
            while ie<a1.len()&&a1[ie].is_ascii_digit(){ie+=1;}
            while je<b1.len()&&b1[je].is_ascii_digit(){je+=1;}
            let (mut x,mut y)=(i,j);
            while x+1<ie&&a1[x]==b'0'{x+=1;}while y+1<je&&b1[y]==b'0'{y+=1;}
            let cmp=(ie-x).cmp(&(je-y)).then_with(||a1[x..ie].cmp(&b1[y..je]));
            if cmp!=Ordering::Equal{return cmp;}i=ie;j=je;
        }else{
            let cmp=a1[i].cmp(&b1[j]);if cmp!=Ordering::Equal{return cmp;}i+=1;j+=1;
        }
    }
    (a1.len()-i).cmp(&(b1.len()-j)).then_with(||a.cmp(b))
}
fn page_bytes(archive:&mut ZipArchive<File>,page:&LocalPage)->Result<Vec<u8>>{
    let mut entry=z(archive.by_index(page.index))?;
    if !entry.is_file()||entry.name()!=page.name||entry.size()!=page.bytes{return Err(STALE);}
    let mut bytes=Vec::with_capacity(page.bytes as usize);
    io((&mut entry).take(page.bytes+1).read_to_end(&mut bytes))?;
    if bytes.len() as u64!=page.bytes||sha(&bytes)!=page.sha256{return Err(STALE);}
    Ok(bytes)
}
fn check_stop(stopped:&AtomicBool)->Result<()> {
    if stopped.load(AtomicOrdering::Acquire){Err("Reading is closing.")}else{Ok(())}
}
fn hash_selected(file:&mut File,stopped:&AtomicBool)->Result<(u64,String)>{
    io(file.rewind())?;let mut h=Sha256::new();let mut size=0u64;let mut bytes=[0u8;65536];
    loop{check_stop(stopped)?;let n=io(file.read(&mut bytes))?;if n==0{break;}
        size+=n as u64;if size>MAX_SELECTED{return Err("Local CBZ exceeds 256 MiB.");}h.update(&bytes[..n]);}
    Ok((size,hex(&h.finalize())))
}
fn scan(file:&mut File,stopped:&AtomicBool)->Result<(String,u64,u64,Vec<LocalPage>)>{
    check_stop(stopped)?;
    if io(file.metadata())?.len()>MAX_SELECTED{return Err("Local CBZ exceeds 256 MiB.");}
    let (archive_bytes,sha256)=hash_selected(file,stopped)?;
    io(file.rewind())?;
    let mut archive=z(ZipArchive::new(io(file.try_clone())?))?;
    if archive.is_empty()||archive.len()>MAX_ENTRIES{return Err("Local CBZ entry limit exceeded.");}
    let mut seen=BTreeSet::new();let mut pages=Vec::new();let mut expanded=0u64;let mut total_pixels=0u64;
    for index in 0..archive.len(){
        check_stop(stopped)?;
        let mut entry=z(archive.by_index(index))?;
        let name=entry.name().to_owned();
        if !safe_name(&name,entry.is_dir())||!seen.insert(name.trim_end_matches('/').to_lowercase()){
            return Err("Local CBZ contains unsafe or duplicate paths.");
        }
        let kind=entry.unix_mode().unwrap_or(0)&0o170000;
        if entry.is_dir(){if entry.size()!=0||!matches!(kind,0|0o40000){return Err("Local CBZ directory is invalid.");}continue;}
        if !entry.is_file()||!matches!(kind,0|0o100000){return Err("Local CBZ contains a non-file entry.");}
        let ext=name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
        let base=name.rsplit('/').next().unwrap_or("");
        // Known publisher metadata is not interpreted and can never become a page.
        if base.eq_ignore_ascii_case("ComicInfo.xml")||base.eq_ignore_ascii_case(".DS_Store"){
            if entry.size()>1024*1024{return Err("Local CBZ metadata is too large.");}continue;
        }
        if !matches!(ext.as_str(),"png"|"jpg"|"jpeg"|"webp"|"gif")||entry.size()==0||entry.size()>MAX_IMAGE as u64
            ||pages.len()>=MAX_PAGES{return Err("Local CBZ contains an unsupported page.");}
        expanded=expanded.checked_add(entry.size()).ok_or("Local CBZ size overflow.")?;
        if expanded>MAX_EXPANDED{return Err("Local CBZ expanded limit exceeded.");}
        let size=entry.size();let mut bytes=Vec::with_capacity(size as usize);
        io((&mut entry).take(size+1).read_to_end(&mut bytes))?;
        if bytes.len() as u64!=size{return Err("Local CBZ page length changed.");}
        let image=validate_image(&bytes)?;
        let expected=match ext.as_str(){"png"=>"image/png","jpg"|"jpeg"=>"image/jpeg","webp"=>"image/webp",_=>"image/gif"};
        if image.mime!=expected{return Err("Local CBZ page type does not match its filename.");}
        total_pixels=total_pixels.checked_add(u64::from(image.width)*u64::from(image.height)).ok_or("Local CBZ pixel overflow.")?;
        if total_pixels>MAX_CHAPTER_PIXELS{return Err("Local CBZ decoded pixel limit exceeded.");}
        pages.push(LocalPage{index,name,bytes:size,sha256:sha(&bytes),width:image.width,height:image.height});
    }
    if pages.is_empty(){return Err("Local CBZ has no supported pages.");}
    pages.sort_by(|a,b|natural(&a.name,&b.name));
    Ok((sha256,archive_bytes,expanded,pages))
}
fn digest(archive_sha:&str,pages:&[LocalPage])->[u8;32]{
    let mut h=Sha256::new();h.update(b"tsugi-owned-cbz-v1");h.update(archive_sha.as_bytes());
    for p in pages{h.update((p.name.len() as u64).to_be_bytes());h.update(p.name.as_bytes());h.update(p.sha256.as_bytes());}
    h.finalize().into()
}
fn local_ids(state:&NativeReaderState,sha:&str)->Result<Option<(i32,i32,String,bool)>>{
    db(state.db.query_row("SELECT a.manga_id,a.chapter_id,m.title,m.in_library FROM local_asset a
       JOIN manga m ON m.id=a.manga_id JOIN chapter c ON c.id=a.chapter_id AND c.manga_id=m.id
       WHERE a.original_sha256=?1 AND m.source='0'",[sha],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).optional())
}
impl NativeReaderState{
    pub fn is_local_manga(&self,id:i32)->Result<bool>{
        db(self.db.query_row("SELECT EXISTS(SELECT 1 FROM local_asset a JOIN manga m ON m.id=a.manga_id WHERE m.id=?1 AND m.source='0')",[id],|r|r.get(0)))
    }
    pub fn is_local_chapter(&self,id:i32)->Result<bool>{
        db(self.db.query_row("SELECT EXISTS(SELECT 1 FROM local_asset a JOIN chapter c ON c.id=a.chapter_id JOIN manga m ON m.id=c.manga_id AND m.id=a.manga_id WHERE c.id=?1 AND m.source='0')",[id],|r|r.get(0)))
    }
    pub fn local_source()->Value{json!({"id":"0","name":"Local source","displayName":"Local source","lang":"all","supportsLatest":false})}
    pub fn local_catalogue(&self,page:u32,mode:&str,query:Option<&str>)->Result<Value>{
        if page==0||page>1000||!matches!(mode,"popular"|"search")||query.is_some_and(|q|q.len()>512){
            return Err("Invalid local Reader catalogue request.");
        }
        let filter=if mode=="search"{query.unwrap_or("").to_lowercase()}else{String::new()};
        // Search local titles only, no title-based identity inference.
        let mut q=db(self.db.prepare("SELECT m.id,m.title FROM manga m JOIN local_asset a ON a.manga_id=m.id WHERE m.source='0' ORDER BY m.id LIMIT 100001"))?;
        let rows=db(q.query_map([],|r|Ok((r.get::<_,i32>(0)?,r.get::<_,String>(1)?))))?;
        let rows=db(rows.collect::<rusqlite::Result<Vec<_>>>())?;
        if rows.len()>100000{return Err("Local Reader catalogue exceeded its size limit.");}
        let mut rows=rows.into_iter().filter(|(_,title)|title.to_lowercase().contains(&filter)).skip((page as usize-1)*100).take(101).collect::<Vec<_>>();
        let has_next=rows.len()>100;rows.truncate(100);
        let mangas=rows.into_iter().map(|(id,_)|self.manga(id)).collect::<Result<Vec<_>>>()?;
        Ok(json!({"mangas":mangas,"hasNextPage":has_next}))
    }
    /// Native file-picker invokes this method; no renderer path is accepted.
    /// No state or private media is written until explicit apply.
    pub fn review_local_import(&self,root:&Path,selected:&Path)->Result<LocalImportReview>{
        self.review_local_import_with_stop(root,selected,&AtomicBool::new(false))
    }
    pub fn review_local_import_with_stop(&self,root:&Path,selected:&Path,stopped:&AtomicBool)->Result<LocalImportReview>{
        check_stop(stopped)?;
        let _owned_root=self.pinned_download_root(root)?;
        let title=selected_title(selected)?;
        let parent=storage::pin_root(selected.parent().ok_or("Local CBZ parent unavailable.")?)?;
        let mut original=storage::pinned_file(selected,false,false)?;
        let (sha256,archive_bytes,expanded_bytes,pages)=scan(&mut original,stopped)?;
        let duplicate=local_ids(self,&sha256)?;
        let title=if let Some((_,chapter,title,_))=&duplicate{
            let (path,receipt)=self.offline_receipt(root,*chapter)?;
            let mut f=ordinary_file(&path,false,self.private)?;
            verify_archive_file(&mut f,&receipt)?;
            if receipt.pages.len()!=pages.len()||receipt.transport_digest!=hex(&digest(&sha256,&pages)){return Err(STALE);}
            title.clone()
        }else{title};
        check_stop(stopped)?;
        let description=format!("Import {title} into your local Reader library? {} reviewed pages will be copied into private storage. Your original CBZ will not be changed.",pages.len());
        let mut random=[0u8;16];getrandom::fill(&mut random).map_err(|_|"Local CBZ review unavailable.")?;
        Ok(LocalImportReview{id:hex(&random),owner:self.instance,created:Instant::now(),title,description,original,
            _parent:parent,sha256,archive_bytes,expanded_bytes,pages,duplicate:duplicate.is_some()})
    }
    pub fn apply_local_import(&mut self,root:&Path,review:LocalImportReview,review_id:&str)->Result<Value>{
        self.apply_local_import_with_stop(root,review,review_id,&AtomicBool::new(false))
    }
    pub fn apply_local_import_with_stop(&mut self,root:&Path,mut review:LocalImportReview,review_id:&str,stopped:&AtomicBool)->Result<Value>{
        check_stop(stopped)?;
        if review.owner!=self.instance||review.id!=review_id||review.created.elapsed()>Duration::from_secs(600){return Err(STALE);}
        if hash_selected(&mut review.original,stopped)?!=(review.archive_bytes,review.sha256.clone()){return Err(STALE);}
        let transport_digest=digest(&review.sha256,&review.pages);
        let count=review.pages.len();
        if let Some((id,chapter,title,in_library))=local_ids(self,&review.sha256)?{
            let (actual,actual_digest)=self.offline_pages(root,chapter)?;
            if actual!=count||actual_digest!=transport_digest{return Err(STALE);}
            check_stop(stopped)?;
            if !in_library{self.set_library(id,true)?;}
            return Ok(json!({"reviewId":review.id,"title":title,"pageCount":count,"mangaId":id,
                "status":if in_library{"already-imported"}else{"imported"}}));
        }
        if review.duplicate{return Err(STALE);}
        let root_pin=self.pinned_download_root(root)?;
        let folder=format!("tsugi-cbz-{}",review.sha256);
        let chapter_locator=format!("{folder}/Chapter 1");
        let raw_manga=json!({"url":folder,"title":review.title});
        let raw_chapter=json!({"url":chapter_locator,"name":"Chapter 1"});
        let tx=db(self.db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        let manga:i32=db(tx.query_row("INSERT INTO manga(source,locator,title,author,artist,description,genre,in_library,host_snapshot)
          VALUES('0',?1,?2,'','','','[]',1,?3) RETURNING id",params![folder,review.title,raw_manga.to_string()],|r|r.get(0)))?;
        let chapter:i32=db(tx.query_row("INSERT INTO chapter(manga_id,locator,name,number,source_order,page_count,host_snapshot)
          VALUES(?1,?2,'Chapter 1',1,1,?3,?4) RETURNING id",params![manga,chapter_locator,count as i32,raw_chapter.to_string()],|r|r.get(0)))?;
        let mut random=[0u8;16];getrandom::fill(&mut random).map_err(|_|"Local CBZ publication unavailable.")?;
        let ticket=DownloadTicket{id:chapter,lease:hex(&random)};
        let (stage,final_path)=paths(root_pin.path(),&ticket)?;
        let mut options=OpenOptions::new();options.read(true).write(true).create_new(true);
        #[cfg(windows)] {use std::os::windows::fs::OpenOptionsExt; options.share_mode(1).custom_flags(0x0020_0000);}
        let f=io(options.open(&stage))?;storage::verify_file_handle(&f,self.private)?;
        let mut writer=ArchiveBuilder{ticket:ticket.clone(),root:root_pin,zip:ZipWriter::new(f),count,digest:transport_digest,total:0,pixels:0,pages:vec![]};
        io(review.original.rewind())?;
        let mut original=z(ZipArchive::new(io(review.original.try_clone())?))?;
        for (i,p) in review.pages.iter().enumerate(){
            check_stop(stopped)?;
            let bytes=page_bytes(&mut original,p)?; // exact reviewed size + SHA, not another host assertion
            writer.push_validated(i,transport_digest,&bytes,p.width,p.height)?;
        }
        let ArchiveBuilder{root:_pin,zip,pages,..}=writer;
        let mut f=z(zip.finish())?;io(f.sync_all())?;io(f.rewind())?;
        let (archive_size,archive_sha256)=archive_digest(&f)?;
        let receipt=Receipt{archive_size,archive_sha256,transport_digest:hex(&transport_digest),pages};
        verify_archive_file(&mut f,&receipt)?;drop(f);
        // Keep exact held file through no-replacement publication and SQL commit.
        let mut f=ordinary_file(&stage,true,self.private)?;verify_archive_file(&mut f,&receipt)?;
        check_stop(stopped)?; // No cancellation after publication: complete the atomic DB commit.
        #[cfg(windows)] {storage::publish_pinned(&f,&final_path)?;verify_archive_file(&mut f,&receipt)?;}
        #[cfg(not(windows))] {io(fs::hard_link(&stage,&final_path))?;let mut published=ordinary_file(&final_path,false,self.private)?;verify_archive_file(&mut published,&receipt)?;}
        let receipt=serde_json::to_string(&receipt).map_err(|_|"Local CBZ receipt unavailable.")?;
        db(tx.execute("INSERT INTO download(chapter_id,queue_order,state,lease,receipt) VALUES(?1,(SELECT coalesce(max(queue_order),0)+1 FROM download),4,?2,?3)",
            params![chapter,ticket.lease,receipt]))?;
        db(tx.execute("INSERT INTO local_asset(manga_id,chapter_id,original_sha256,original_bytes) VALUES(?1,?2,?3,?4)",
            params![manga,chapter,review.sha256,review.archive_bytes as i64]))?;
        db(tx.commit())?;
        Ok(json!({"reviewId":review.id,"title":review.title,"pageCount":count,"mangaId":manga,"status":"imported"}))
    }
    pub fn open_local_chapter(&mut self,root:&Path,id:i32)->Result<Value>{
        self.open_local_chapter_with_manifest(root,id).map(|(value,_)|value)
    }
    pub fn open_local_chapter_with_manifest(&mut self,root:&Path,id:i32)->Result<(Value,[u8;32])>{
        if !self.is_local_chapter(id)?{return Err("Not an owned local chapter.");}
        let (pages,digest)=self.offline_pages(root,id)?;
        let (manga_locator,chapter_locator):(String,String)=db(self.db.query_row("SELECT m.locator,c.locator FROM chapter c JOIN manga m ON c.manga_id=m.id WHERE c.id=?1 AND m.source='0'",[id],|r|Ok((r.get(0)?,r.get(1)?))))?;
        Ok((self.open_manifest(id,ChapterManifest{source:"0",manga_locator:&manga_locator,chapter_locator:&chapter_locator,pages,digest},true)?,digest))
    }
    pub fn local_cover(&self,root:&Path,manga:i32)->Result<Vec<u8>>{
        let chapter:i32=db(self.db.query_row("SELECT chapter_id FROM local_asset WHERE manga_id=?1",[manga],|r|r.get(0)))?;
        let bytes=self.offline_page(root,chapter,0)?;
        if bytes.len()>4*1024*1024{return Err("Local Reader cover exceeded size limit.");}
        Ok(bytes)
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    use std::io::Cursor;
    fn png(color:[u8;4])->Vec<u8>{
        let image=image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(2,3,image::Rgba(color)));
        let mut bytes=Cursor::new(Vec::new());
        image.write_to(&mut bytes,image::ImageFormat::Png).unwrap();
        bytes.into_inner()
    }
    fn make_cbz(path:&Path,entries:&[(&str,&[u8])]){
        let mut zip=ZipWriter::new(File::create(path).unwrap());
        for (name,bytes) in entries{
            zip.start_file(*name,SimpleFileOptions::default().compression_method(CompressionMethod::Deflated)).unwrap();
            zip.write_all(bytes).unwrap();
        }
        zip.finish().unwrap();
    }
    #[test]
    fn exact_owned_local_review_import_read_and_restart(){
        let dir=super::super::super::tests::TestDir::new();
        let db_path=dir.path().join("local.sqlite");let root=dir.path().join("downloads");fs::create_dir(&root).unwrap();
        let original=dir.path().join("Original QA.cbz");
        let p1=png([30,90,120,255]);let p2=png([99,40,190,255]);let p3=png([201,15,88,255]);
        make_cbz(&original,&[("pages/10.png",&p3),("ComicInfo.xml",b"<ComicInfo/>"),("pages/2.png",&p2),("pages/1.png",&p1)]);
        let original_bytes=fs::read(&original).unwrap();
        let (manga,chapter,session,manifest);
        {
            let mut state=NativeReaderState::open(&db_path).unwrap();
            let before=fs::read(&db_path).unwrap();
            assert!(state.review_local_import_with_stop(&root,&original,&AtomicBool::new(true)).is_err());
            let r=state.review_local_import(&root,&original).unwrap();assert_eq!(r.preview()["pageCount"],3);
            assert!(r.description().contains("3 reviewed pages"));
            assert_eq!(r.preview()["duplicate"],false);assert_eq!(r.preview()["archiveSha256"],sha(&original_bytes));
            assert_eq!(state.library_page(0).unwrap()["totalCount"],0);
            assert_eq!(state.local_catalogue(1,"popular",None).unwrap()["mangas"],json!([]));
            assert_eq!(fs::read_dir(&root).unwrap().count(),0);
            assert_eq!(fs::read(&db_path).unwrap(),before);
            drop(r); // cancel without mutation
            assert_eq!(fs::read(&db_path).unwrap(),before);
            #[cfg(not(windows))] {
                // Unix lab allows same-user file mutation; reviewed SHA still refuses it.
                let changed=dir.path().join("changed.cbz");fs::copy(&original,&changed).unwrap();
                let r=state.review_local_import(&root,&changed).unwrap();let token=r.id().to_owned();
                fs::write(&changed,b"changed").unwrap();
                assert!(state.apply_local_import(&root,r,&token).is_err());
                assert_eq!(fs::read(&db_path).unwrap(),before);
            }
            let r=state.review_local_import(&root,&original).unwrap();
            let rid=r.id().to_owned();
            assert!(state.apply_local_import_with_stop(&root,r,&rid,&AtomicBool::new(true)).is_err());
            let r=state.review_local_import(&root,&original).unwrap();
            assert!(state.apply_local_import(&root,r,"wrong-token").is_err());
            assert_eq!(fs::read(&db_path).unwrap(),before);
            let r=state.review_local_import(&root,&original).unwrap();
            #[cfg(windows)] assert!(fs::write(&original,b"change").is_err());
            let token=r.id().to_owned();
            let applied=state.apply_local_import(&root,r,&token).unwrap();
            assert_eq!(applied["status"],"imported");manga=applied["mangaId"].as_i64().unwrap() as i32;
            let details=state.cached_manga(manga).unwrap();assert_eq!(details["manga"]["sourceId"],"0");
            chapter=details["chapters"][0]["id"].as_i64().unwrap() as i32;
            assert_eq!(details["chapters"][0]["pageCount"],3);
            assert_eq!(state.local_catalogue(1,"search",Some("original")).unwrap()["mangas"][0]["id"],manga);
            assert!(state.manga_target(manga).is_err());assert!(state.chapter_target(chapter).is_err());
            assert!(state.enqueue_downloads(&[chapter]).is_err());
            assert_eq!(state.local_cover(&root,manga).unwrap(),p1);
            let (count,d)=state.offline_pages(&root,chapter).unwrap();assert_eq!(count,3);manifest=d;
            assert_eq!(state.offline_page(&root,chapter,0).unwrap(),p1);
            assert_eq!(state.offline_page(&root,chapter,1).unwrap(),p2);
            assert_eq!(state.offline_page(&root,chapter,2).unwrap(),p3);
            let open=state.open_local_chapter(&root,chapter).unwrap();
            session=open["session"].as_str().unwrap().to_owned();
            state.record_verified_page(chapter,&session,manifest,1).unwrap();
            state.save_progress(chapter,&session,manifest,1,false).unwrap();
            state.chapter_flags(&[chapter],None,Some(true)).unwrap();
            assert_eq!(state.history().unwrap()["nodes"][0]["lastPageRead"],1);
        }
        let mut state=NativeReaderState::open(&db_path).unwrap();
        assert!(state.save_progress(chapter,&session,manifest,2,true).is_err());
        let op=state.open_local_chapter(&root,chapter).unwrap();
        assert_eq!(op["lastPageRead"],1);assert_eq!(op["pageCount"],3);
        assert_eq!(state.history().unwrap()["nodes"][0]["isBookmarked"],true);
        assert_eq!(state.backup_manga(manga).unwrap()["sourceId"],"0");
        let copy=dir.path().join("Same bytes renamed.cbz");fs::copy(&original,&copy).unwrap();
        let before=fs::read(&db_path).unwrap();
        let r=state.review_local_import(&root,&copy).unwrap();
        assert_eq!(r.preview()["duplicate"],true);assert_eq!(r.preview()["title"],"Original QA");
        assert_eq!(fs::read(&db_path).unwrap(),before);
        let token=r.id().to_owned();let done=state.apply_local_import(&root,r,&token).unwrap();
        assert_eq!(done["status"],"already-imported");assert_eq!(done["mangaId"],manga);
        assert_eq!(state.library_page(0).unwrap()["totalCount"],1);
        assert_eq!(state.cached_manga(manga).unwrap()["chapters"][0]["lastPageRead"],1);
        assert_eq!(fs::read(&original).unwrap(),original_bytes);
        let bad=dir.path().join("unsafe.cbz");make_cbz(&bad,&[("../1.png",&p1)]);
        assert!(state.review_local_import(&root,&bad).is_err());
        let bad=dir.path().join("duplicate.cbz");make_cbz(&bad,&[("A.png",&p1),("a.png",&p2)]);
        assert!(state.review_local_import(&root,&bad).is_err());
        let bad=dir.path().join("wrong-mime.cbz");make_cbz(&bad,&[("1.jpg",&p1)]);
        assert!(state.review_local_import(&root,&bad).is_err());
        assert_eq!(state.library_page(0).unwrap()["totalCount"],1);
    }
}
