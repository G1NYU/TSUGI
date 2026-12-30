//! Native metadata-only Mihon merge. No old DB, host launch, account,
//! extension installation, media I/O or network contact. The existing bounded
//! backup input validator is shared with the legacy importer.
use super::*;
use crate::{bridge::{MihonImportInput,MihonImportChapter},read_runtime::validate_mihon_import};
use std::collections::{BTreeMap,BTreeSet};
use std::time::Instant;

const INVALID:&str="The Mihon import metadata is invalid or exceeds its native limits.";
const STALE:&str="The Mihon review expired or Reader metadata changed. Review the backup again.";
const MAX_BYTES:usize=32*1024*1024;
#[derive(PartialEq,Eq)]
struct Owner{package:String,repo:String,signer:String,code:i64,sha:String}
#[derive(PartialEq,Eq)]
struct MangaBefore{id:i32,title:String,library:bool,categories:Vec<i32>}
#[derive(PartialEq,Eq)]
struct ChapterBefore{id:i32,name:String,read:bool,bookmark:bool,page:i32,count:Option<i32>,at:i64,manifest:Option<Vec<u8>>}
#[derive(PartialEq,Eq)]
struct TitlePlan{owner:Option<Owner>,manga:Option<MangaBefore>,chapters:Vec<Option<ChapterBefore>>}
#[derive(PartialEq,Eq)]
struct Plan{titles:Vec<TitlePlan>,categories:BTreeMap<String,Option<i32>>,library_count:i64,chapter_count:i64,preview:Value}
pub(crate) struct NativeMihonImportReview{id:String,created:Instant,instance:[u8;16],input:MihonImportInput,plan:Plan}
impl NativeMihonImportReview{
    pub(crate) fn id(&self)->&str{&self.id}
    pub(crate) fn preview(&self)->Value{
        let mut v=self.plan.preview.clone();v["reviewId"]=json!(self.id);v
    }
    pub(crate) fn description(&self)->String{
        format!("Merge {} reviewed manga entries into the native Reader library?\n\n{} titles and {} chapters cannot be matched to a currently admitted remote source and will be skipped. Existing metadata, newer reading progress, bookmarks, downloads and local files are preserved. Missing remote titles and chapters are stored as backup metadata; refresh the source before opening them. Mihon backup page offsets have no original page-manifest fingerprint and are skipped; existing exact native page positions are kept. Tracker references are not imported.\n\nThe merge is an atomic local database transaction; failure leaves the existing library unchanged. No sources, extensions, accounts or network connections are added.",
            self.plan.preview["importableTitles"].as_u64().unwrap_or(0),self.plan.preview["skippedTitles"].as_u64().unwrap_or(0),self.plan.preview["skippedChapters"].as_u64().unwrap_or(0))
    }
}
fn validate_native(input:&MihonImportInput)->Result<()>{
    let mut bytes=0usize;
    fn add(total:&mut usize,s:&str)->Result<()>{
        *total=total.checked_add(s.len()).filter(|n|*n<=MAX_BYTES).ok_or(INVALID)?;Ok(())
    }
    if input.manga.len()>1000||input.categories.len()>100{return Err(INVALID)}
    for name in &input.categories{add(&mut bytes,name)?;if name.trim()!=name||name.len()>320{return Err(INVALID)}}
    let mut count=0usize;
    for m in &input.manga{
        if m.chapters.len()>10000||m.categories.len()>100||m.trackers.len()>20{return Err(INVALID)}
        count=count.checked_add(m.chapters.len()).filter(|n|*n<=100000).ok_or(INVALID)?;
        add(&mut bytes,&m.source_id)?;add(&mut bytes,&m.url)?;add(&mut bytes,&m.title)?;
        if !locator(&m.url){return Err(INVALID)}
        for name in &m.categories{add(&mut bytes,name)?;}
        for c in &m.chapters{
            if !locator(&c.url){return Err(INVALID)}
            add(&mut bytes,&c.url)?;add(&mut bytes,&c.name)?;add(&mut bytes,&c.last_read_at)?;
        }
        for t in &m.trackers{add(&mut bytes,&t.remote_id)?;}
    }
    validate_mihon_import(input)
}
fn owner(conn:&Connection,source_id:&str)->Result<Option<Owner>>{
    if !source(source_id){return Ok(None)}
    db(conn.query_row("SELECT a.package,a.repo,a.signer,a.code,a.sha FROM extension_source s JOIN extension_active a ON a.package=s.package JOIN extension_repo r ON r.index_url=a.repo
        WHERE s.id=?1 AND a.installed=1 AND r.registered=1 AND r.signer=a.signer AND r.approved_signer=a.signer",[source_id],
        |r|Ok(Owner{package:r.get(0)?,repo:r.get(1)?,signer:r.get(2)?,code:r.get(3)?,sha:r.get(4)?})).optional())
}
fn chapter_before(conn:&Connection,manga:i32,loc:&str)->Result<Option<ChapterBefore>>{
    db(conn.query_row("SELECT id,name,is_read,bookmarked,last_page,page_count,last_read_at,progress_manifest FROM chapter WHERE manga_id=?1 AND locator=?2",params![manga,loc],
        |r|Ok(ChapterBefore{id:r.get(0)?,name:r.get(1)?,read:r.get(2)?,bookmark:r.get(3)?,page:r.get(4)?,count:r.get(5)?,at:r.get(6)?,manifest:r.get(7)?})).optional())
}
struct Progress{read:bool,bookmark:bool,page:i32,at:i64,partial_skipped:bool,history_added:bool}
fn progress(c:&MihonImportChapter,before:Option<&ChapterBefore>,_partial:bool)->Result<Progress>{
    // Mihon input uses seconds; native history uses milliseconds.
    let at=c.last_read_at.parse::<i64>().map_err(|_|INVALID)?.checked_mul(1000).ok_or(INVALID)?;
    let previous_at=before.map_or(0,|p|p.at);
    let recent=at>=previous_at;
    let read=before.is_some_and(|p|p.read)||(recent&&c.read);
    let bookmark=before.is_some_and(|p|p.bookmark)||c.bookmark;
    let previous_page=before.map_or(0,|p|p.page);
    // The portable Mihon input has no originating page-manifest digest.
    // Even matching current chapter URL/count cannot prove identical page order.
    // Preserve all existing native positions; report incoming partial offsets
    // as skipped instead of guessing or silently claiming exact restoration.
    Ok(Progress{read,bookmark,page:previous_page,at:previous_at.max(at),
        partial_skipped:!c.read&&c.page>0,history_added:at>previous_at})
}
fn plan(conn:&Connection,input:&MihonImportInput)->Result<Plan>{
    let library_count:i64=db(conn.query_row("SELECT count(*) FROM manga WHERE in_library=1",[],|r|r.get(0)))?;
    let chapter_count:i64=db(conn.query_row("SELECT count(*) FROM chapter",[],|r|r.get(0)))?;
    let mut titles=Vec::with_capacity(input.manga.len());let mut rows=Vec::with_capacity(input.manga.len());
    let mut wanted=BTreeSet::new();let(mut added_library,mut added_chapters,mut skipped_titles,mut skipped_chapters,mut imported_titles,mut skipped_trackers)=(0i64,0i64,0usize,0usize,0usize,0usize);
    for incoming in &input.manga{
        let who=owner(conn,&incoming.source_id)?;
        let tracker_skipped=incoming.trackers.len();skipped_trackers+=tracker_skipped;
        if who.is_none(){
            skipped_titles+=1;skipped_chapters+=incoming.chapters.len();
            rows.push(json!({"title":incoming.title,"sourceId":incoming.source_id,"state":if incoming.source_id=="0"{"local-files-required"}else{"unresolved-source"},
                "chapters":0,"history":0,"trackers":0,"trackerConflicts":0,"trackerSkipped":tracker_skipped,"chapterSkipped":incoming.chapters.len(),
                "partialSkipped":incoming.chapters.iter().filter(|c|!c.read&&c.page>0).count()}));
            titles.push(TitlePlan{owner:None,manga:None,chapters:Vec::new()});continue
        }
        imported_titles+=1;
        let mut manga:Option<MangaBefore>=db(conn.query_row("SELECT id,title,in_library FROM manga WHERE source=?1 AND locator=?2",params![incoming.source_id,incoming.url],
            |r|Ok(MangaBefore{id:r.get(0)?,title:r.get(1)?,library:r.get(2)?,categories:Vec::new()})).optional())?;
        if let Some(m)=&mut manga{
            let mut q=db(conn.prepare("SELECT category_id FROM category_manga WHERE manga_id=?1 ORDER BY category_id"))?;
            let rows=db(q.query_map([m.id],|r|r.get::<_,i32>(0)))?;m.categories=db(rows.collect())?;
        }
        if manga.as_ref().is_none_or(|m|!m.library){added_library+=1;}
        wanted.extend(incoming.categories.iter().cloned());
        let mut chapters=Vec::with_capacity(incoming.chapters.len());let(mut new,mut history,mut partial_skipped)=(0usize,0usize,0usize);
        for c in &incoming.chapters{
            let before=if let Some(m)=&manga{chapter_before(conn,m.id,&c.url)?}else{None};
            if before.is_none(){new+=1;added_chapters+=1;}
            let p=progress(c,before.as_ref(),input.include_partial_pages)?;
            if p.history_added{history+=1;}if p.partial_skipped{partial_skipped+=1;}
            chapters.push(before);
        }
        rows.push(json!({"title":incoming.title,"sourceId":incoming.source_id,"state":if manga.is_some(){"merge"}else{"new"},
            "chapters":new,"history":history,"trackers":0,"trackerConflicts":0,"trackerSkipped":tracker_skipped,"chapterSkipped":0,"partialSkipped":partial_skipped}));
        titles.push(TitlePlan{owner:who,manga,chapters});
    }
    if added_library>0&&library_count.checked_add(added_library).is_none_or(|n|n>1000)||
       added_chapters>0&&chapter_count.checked_add(added_chapters).is_none_or(|n|n>100000){
        return Err("The combined native library exceeds the bounded Mihon import limit.")
    }
    let mut existing=BTreeMap::new();
    {let mut q=db(conn.prepare("SELECT id,name FROM category ORDER BY id LIMIT 101"))?;
     let all=db(q.query_map([],|r|Ok((r.get::<_,i32>(0)?,r.get::<_,String>(1)?))))?;
     for row in all{let(id,name)=db(row)?;existing.insert(name.to_ascii_lowercase(),(id,name));}}
    let mut categories=BTreeMap::new();let mut category_keys=BTreeSet::new();let mut additions=0usize;
    for name in wanted{
        let key=name.to_ascii_lowercase();
        if !category_keys.insert(key.clone()){return Err("Resolve duplicate category names before importing.")}
        let id=match existing.get(&key){
            Some((id,current)) if current==&name=>Some(*id),
            Some(_)=>return Err("A category name differs only in letter case. Rename it before importing."),
            None=>{additions+=1;None}
        };
        categories.insert(name,id);
    }
    if existing.len().checked_add(additions).is_none_or(|n|n>100){return Err("The combined library exceeds the 100-category import limit.")}
    let preview=json!({"rows":rows,"categories":categories.keys().collect::<Vec<_>>(),
        "includesTrackers":false,"includesPartialPages":false,"requestedTrackers":input.include_trackers,"requestedPartialPages":input.include_partial_pages,
        "importableTitles":imported_titles,"skippedTitles":skipped_titles,"skippedChapters":skipped_chapters,"trackerSkipped":skipped_trackers,
        "atomic":true,"nativeMetadataOnly":true});
    Ok(Plan{titles,categories,library_count,chapter_count,preview})
}
impl NativeReaderState{
    pub(crate) fn review_mihon_import(&self,input:MihonImportInput)->Result<NativeMihonImportReview>{
        if self.session.is_some(){return Err("Close the current chapter before importing a backup.")}
        if db(self.db.query_row("SELECT EXISTS(SELECT 1 FROM download WHERE state=1)",[],|r|r.get::<_,bool>(0)))?{return Err("Pause active chapter downloads before importing a backup.")}
        validate_native(&input)?;
        let plan=plan(&self.db,&input)?;
        let mut entropy=[0u8;16];getrandom::fill(&mut entropy).map_err(|_|INVALID)?;
        let id=entropy.iter().map(|b|format!("{b:02x}")).collect();
        Ok(NativeMihonImportReview{id,created:Instant::now(),instance:self.instance,input,plan})
    }
    pub(crate) fn apply_mihon_import(&mut self,review:NativeMihonImportReview)->Result<Value>{
        if self.session.is_some()||review.instance!=self.instance||review.created.elapsed()>Duration::from_secs(600){return Err(STALE)}
        let tx=db(self.db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        if db(tx.query_row("SELECT EXISTS(SELECT 1 FROM download WHERE state=1)",[],|r|r.get::<_,bool>(0)))?{return Err(STALE)}
        let current=plan(&tx,&review.input)?;
        if current!=review.plan{return Err(STALE)}
        let mut categories=BTreeMap::new();
        for (name,prior) in &current.categories{
            let id=if let Some(id)=prior{*id}else{db(tx.query_row("INSERT INTO category(name) VALUES(?1) RETURNING id",[name],|r|r.get::<_,i32>(0)))?};
            categories.insert(name.as_str(),id);
        }
        for (incoming,entry) in review.input.manga.iter().zip(&current.titles){
            if entry.owner.is_none(){continue}
            let manga=if let Some(m)=&entry.manga{
                if db(tx.execute("UPDATE manga SET in_library=1 WHERE id=?1 AND source=?2 AND locator=?3",params![m.id,incoming.source_id,incoming.url]))?!=1{return Err(STALE)}
                m.id
            }else{
                // Backup supplies no provider memo, cover URL or credentials.
                // Keep exact locators and title; a later source refresh owns
                // actual host metadata. This insertion grants no network route.
                let raw=json!({"url":incoming.url,"title":incoming.title,"initialized":false});
                let snapshot=host_snapshot(&raw,&incoming.url,&incoming.title,"title")?;
                db(tx.query_row("INSERT INTO manga(source,locator,title,host_snapshot,author,artist,description,genre,in_library)
                    VALUES(?1,?2,?3,?4,'','','','[]',1) RETURNING id",
                    params![incoming.source_id,incoming.url,incoming.title,snapshot],|r|r.get(0)))?
            };
            let previous_member=entry.manga.as_ref().is_some_and(|m|m.library);
            super::updates::note_membership(&tx,manga,previous_member,true)?;
            if !previous_member||entry.chapters.iter().any(Option::is_none){
                super::updates::suppress_imported_title(&tx,manga)?;
            }
            for name in &incoming.categories{
                let id=*categories.get(name.as_str()).ok_or(STALE)?;
                db(tx.execute("INSERT OR IGNORE INTO category_manga(manga_id,category_id) VALUES(?1,?2)",params![manga,id]))?;
            }
            for (c,before) in incoming.chapters.iter().zip(&entry.chapters){
                let p=progress(c,before.as_ref(),review.input.include_partial_pages)?;
                if let Some(old)=before{
                    if db(tx.execute("UPDATE chapter SET last_page=?2,is_read=?3,bookmarked=?4,last_read_at=?5 WHERE id=?1 AND manga_id=?6 AND locator=?7",
                        params![old.id,p.page,p.read,p.bookmark,p.at,manga,c.url]))?!=1{return Err(STALE)}
                    if p.read{super::updates::clear_read_update(&tx,old.id)?;}
                }else{
                    // Same chapter number may have multiple distinct uploads;
                    // retain each exact locator; do not infer scanlator/date.
                    let raw=json!({"url":c.url,"name":c.name,"chapterNumber":c.chapter_number,"dateUpload":0});
                    let snapshot=host_snapshot(&raw,&c.url,&c.name,"name")?;
                    db(tx.execute("INSERT INTO chapter(manga_id,locator,host_snapshot,name,number,source_order,last_page,is_read,bookmarked,last_read_at)
                        VALUES(?1,?2,?3,?4,?5,?6,0,?7,?8,?9)",params![manga,c.url,snapshot,c.name,f64::from(c.chapter_number),c.source_order,p.read,p.bookmark,p.at]))?;
                }
            }
        }
        db(tx.commit())?;
        let mut result=review.plan.preview;result["status"]=json!("imported");result["reviewId"]=json!(review.id);
        Ok(result)
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    const SOURCE:&str="9007199254740995";
    const PEER:&str="-9007199254740997";
    fn admit(s:&NativeReaderState){
        s.db.execute("INSERT INTO extension_repo(index_url,direct_url,name,signer,approved_signer,digest,registered,legacy) VALUES('fixture','fixture','Original fixture','signer','signer','digest',1,0)",[]).unwrap();
        s.db.execute("INSERT INTO extension_active(package,repo,signer,version,code,sha,library,jar_url,entrypoint,metadata,installed) VALUES('fixture.pkg','fixture','signer','1',1,'hash','1.6','fixture','Original','{}',1)",[]).unwrap();
        for src in [SOURCE,PEER]{s.db.execute("INSERT INTO extension_source(id,package) VALUES(?1,'fixture.pkg')",[src]).unwrap();}
    }
    fn chapter(loc:&str,page:i32,at:&str,read:bool,bookmark:bool)->Value{
        json!({"url":loc,"name":"Original chapter","read":read,"bookmark":bookmark,"page":page,"chapterNumber":1.0,"sourceOrder":1,"lastReadAt":at})
    }
    fn title(src:&str,loc:&str,chapters:Vec<Value>,category:&str)->Value{
        json!({"sourceId":src,"url":loc,"title":"Original backup title","categories":[category],"chapters":chapters,
            "trackers":[{"trackerId":1,"remoteId":"1234"}]})
    }
    fn input(rows:Vec<Value>,category:&str)->MihonImportInput{
        serde_json::from_value(json!({"manga":rows,"categories":[category],"includePartialPages":true,"includeTrackers":true})).unwrap()
    }
    fn original(s:&mut NativeReaderState)->(i32,i32){
        let manga=s.upsert_manga(MangaInput{source:SOURCE,locator:"/original",title:"Existing exact metadata",author:"Author",artist:"",description:"",genres:&[],
            raw:json!({"url":"/original","title":"Existing exact metadata","memo":{"native":"kept"}})}).unwrap();
        s.set_library(manga,true).unwrap();
        let chapter=s.upsert_chapters(manga,SOURCE,"/original",&[ChapterInput{locator:"/chapter/existing",name:"Existing chapter",number:Some(1.0),source_order:8,scanlator:Some("Existing group"),
            raw:json!({"url":"/chapter/existing","name":"Existing chapter","memo":{"native":"kept"}})}]).unwrap()[0];
        s.db.execute("UPDATE chapter SET page_count=6,last_page=2,last_read_at=10000,progress_manifest=?2 WHERE id=?1",params![chapter,[7u8;32].as_slice()]).unwrap();
        s.db.execute("INSERT INTO download(chapter_id,queue_order,state,tries,lease,receipt,total_pages,completed_pages,manifest_digest) VALUES(?1,1,4,0,'held','fixture-receipt',6,6,?2)",params![chapter,[7u8;32].as_slice()]).unwrap();
        (manga,chapter)
    }
    #[test]
    fn mihon_exact_owned_merge_review_stale_atomic_and_restart(){
        let dir=super::super::tests::TestDir::new();let path=dir.path().join("native.sqlite");
        let (manga,existing);
        {
            let mut s=NativeReaderState::open(&path).unwrap();admit(&s);(manga,existing)=original(&mut s);
            let request=||input(vec![
                title(SOURCE,"/original",vec![chapter("/chapter/existing",3,"11",false,true),chapter("/chapter/alternate",4,"12",true,true),chapter("/chapter/new-partial",4,"13",false,false)],"Original"),
                title(PEER,"/original",vec![chapter("/chapter/existing",0,"14",true,false)],"Original"),
                title("0","/local",vec![chapter("/local/chapter",1,"14",false,true)],"Original"),
                title("9007199254740996","/original",vec![chapter("/chapter/existing",1,"14",false,true)],"Original")
            ],"Original");
            let review=s.review_mihon_import(request()).unwrap();let preview=review.preview();
            assert_eq!(preview["importableTitles"],2);assert_eq!(preview["skippedTitles"],2);assert_eq!(preview["skippedChapters"],2);
            assert_eq!(preview["rows"][0]["partialSkipped"],2);assert_eq!(preview["includesPartialPages"],false);assert_eq!(preview["rows"][2]["state"],"local-files-required");
            assert_eq!(preview["rows"][3]["state"],"unresolved-source");assert_eq!(preview["includesTrackers"],false);
            assert_eq!(preview["trackerSkipped"],4);
            s.db.execute("UPDATE chapter SET last_read_at=10500 WHERE id=?1",[existing]).unwrap();
            assert!(s.apply_mihon_import(review).is_err());
            assert_eq!(s.library_page(0).unwrap()["totalCount"],1);
            let review=s.review_mihon_import(request()).unwrap();
            let applied=s.apply_mihon_import(review).unwrap();assert_eq!(applied["status"],"imported");
            assert_eq!(s.library_page(0).unwrap()["totalCount"],2);
            let m=s.cached_manga(manga).unwrap();assert_eq!(m["manga"]["title"],"Existing exact metadata");assert_eq!(m["chapters"].as_array().unwrap().len(),3);
            let c=s.chapter(existing).unwrap();assert_eq!(c["lastPageRead"],2);assert_eq!(c["lastReadAt"],"11000");assert_eq!(c["isBookmarked"],true);
            assert_eq!(s.manga_target(manga).unwrap().raw["memo"]["native"],"kept");
            assert_eq!(s.chapter_target(existing).unwrap().raw["memo"]["native"],"kept");
            let receipt:String=s.db.query_row("SELECT receipt FROM download WHERE chapter_id=?1",[existing],|r|r.get(0)).unwrap();
            assert_eq!(receipt,"fixture-receipt");
            let repeated=s.review_mihon_import(request()).unwrap();assert_eq!(repeated.preview()["rows"][0]["chapters"],0);
            s.apply_mihon_import(repeated).unwrap();
            let review=s.review_mihon_import(input(vec![title(SOURCE,"/rollback",vec![chapter("/fail",0,"0",false,false)],"New category")],"New category")).unwrap();
            // Disposable test-only forced SQL failure after new title/category.
            s.db.execute_batch("CREATE TEMP TRIGGER fail_mihon BEFORE INSERT ON chapter WHEN new.locator='/fail' BEGIN SELECT RAISE(ABORT,'fixture'); END;").unwrap();
            assert!(s.apply_mihon_import(review).is_err());
            s.db.execute_batch("DROP TRIGGER fail_mihon").unwrap();
            assert_eq!(s.library_page(0).unwrap()["totalCount"],2);assert_eq!(s.categories().unwrap()["totalCount"],1);
            s.db.execute("UPDATE extension_active SET installed=0 WHERE package='fixture.pkg'",[]).unwrap();
            let review=s.review_mihon_import(request()).unwrap();assert_eq!(review.preview()["importableTitles"],0);
            s.apply_mihon_import(review).unwrap();assert_eq!(s.library_page(0).unwrap()["totalCount"],2);
        }
        let s=NativeReaderState::open(&path).unwrap();assert_eq!(s.library_page(0).unwrap()["totalCount"],2);
        assert_eq!(s.chapter(existing).unwrap()["lastPageRead"],2);assert_eq!(s.chapter(existing).unwrap()["isBookmarked"],true);
        assert_eq!(s.cached_manga(manga).unwrap()["chapters"].as_array().unwrap().len(),3);
        assert_eq!(s.db.query_row("SELECT count(*) FROM local_asset",[],|r|r.get::<_,i64>(0)).unwrap(),0);
    }
}
