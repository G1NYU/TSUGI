//! Native-only discovery feed from actual complete, consented source refreshes.
//! The actor owns the bounded sequential network queue; this module has no
//! transport, source authorization, extension start or UI prompts.
use super::*;
use crate::read_runtime::reconcile_native_updates;
use std::collections::{BTreeMap,BTreeSet,VecDeque};

const MAX_TITLES:usize=1000;
const MAX_KNOWN:usize=100000;
const MAX_TITLE_KNOWN:usize=10000;
const INVALID:&str="Chapter update history is unavailable. Existing reading data was preserved.";
const INCOMPLETE:&str="Chapter discovery changed or exceeded its safe limit. Refresh again.";

/// A small nonpersistent actor queue. The native actor checks exact current
/// source authority and Details capability before every refresh, never
/// requests new consent from a background tick, and only records successful
/// complete chapter lists. Interrupted work can be retried explicitly.
#[derive(Default)]
pub(crate) struct NativeLibraryUpdate{
    queue:VecDeque<i32>,active:Option<i32>,total:usize,finished:usize,skipped:usize,
}
impl NativeLibraryUpdate{
    pub(crate) fn start(&mut self,state:&NativeReaderState)->Result<Value>{
        if self.running(){return Ok(self.status())}
        let mut q=db(state.db.prepare("SELECT id FROM manga WHERE in_library=1 ORDER BY id LIMIT 1001"))?;
        let ids=db(q.query_map([],|r|r.get::<_,i32>(0)))?;
        let items=db(ids.collect::<rusqlite::Result<Vec<_>>>())?;
        if items.len()>MAX_TITLES||items.iter().any(|id|*id<=0){return Err("Library update exceeds the 1,000-title limit.")}
        self.total=items.len();self.finished=0;self.skipped=0;self.queue=items.into();self.active=None;
        Ok(self.status())
    }
    pub(crate) fn running(&self)->bool{self.active.is_some()||!self.queue.is_empty()}
    pub(crate) fn status(&self)->Value{
        json!({"jobsInfo":{"isRunning":self.running(),"totalJobs":self.total,"finishedJobs":self.finished,
            "skippedCategoriesCount":0,"skippedMangasCount":self.skipped}})
    }
    pub(crate) fn next(&mut self)->Option<i32>{
        if self.active.is_some(){return None}
        let id=self.queue.pop_front()?;self.active=Some(id);Some(id)
    }
    pub(crate) fn finish(&mut self,id:i32,success:bool)->Result<()>{
        if self.active!=Some(id)||self.finished>=self.total{return Err(INCOMPLETE)}
        self.active=None;self.finished+=1;if !success{self.skipped+=1;}Ok(())
    }
}
/// Membership changes must be part of the same native DB transaction.
/// Re-adding a cached title gets a fresh, silent first observation.
pub(crate) fn note_membership(conn:&Connection,manga:i32,previous:bool,current:bool)->Result<()>{
    if !current||!previous{
        db(conn.execute("DELETE FROM reader_update_member WHERE manga_id=?1",[manga]))?;
    }
    Ok(())
}
/// Import never creates new update notifications. Keep previously pending
/// chapters, suppress just the next successful complete scan of this title.
pub(crate) fn suppress_imported_title(conn:&Connection,manga:i32)->Result<()>{
    db(conn.execute("INSERT INTO reader_update_member(manga_id,suppress_next) SELECT id,1 FROM manga WHERE id=?1 AND in_library=1
        ON CONFLICT(manga_id) DO UPDATE SET suppress_next=1",[manga]))?;
    Ok(())
}
pub(crate) fn clear_read_update(conn:&Connection,chapter:i32)->Result<()>{
    db(conn.execute("UPDATE reader_update_known SET pending=0 WHERE chapter_id=?1 AND pending=1",[chapter]))?;Ok(())
}
struct Known{chapter:i32,pending:bool,at:i64}
/// Called only inside the same immediate transaction as the successful
/// native upsert of the complete actual remote chapter list. The exact
/// returned IDs are supplied, not any cached obsolete chapter rows.
pub(super) fn record_refresh(conn:&Connection,manga:i32,ids:&[i32])->Result<()>{
    if manga<=0||ids.len()>MAX_ROWS{return Err(INCOMPLETE)}
    let (source_id,manga_loc,in_library):(String,String,bool)=db(conn.query_row("SELECT source,locator,in_library FROM manga WHERE id=?1",[manga],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))))?;
    if !source(&source_id)||!locator(&manga_loc){return Err(INCOMPLETE)}
    // Ordinary Details for a nonmember is still a valid metadata refresh.
    // Never seed a discovery baseline until the user actually adds it.
    if !in_library{return Ok(())}
    let title=identity("tsugi-manga-v1",&source_id,&manga_loc);
    // Membership is transactional: removing/re-adding this numeric handle
    // deletes its baseline before a new membership can be observed.
    let membership=identity("tsugi-update-membership-v1",&title,&manga.to_string());
    let chapter_key=|loc:&str|identity("tsugi-update-chapter-v1",&membership,loc);
    let suppress=db(conn.query_row("SELECT suppress_next FROM reader_update_member WHERE manga_id=?1",[manga],|r|r.get::<_,bool>(0)).optional())?.unwrap_or(false);
    let mut previous=BTreeMap::new();
    {let mut q=db(conn.prepare("SELECT k.identity,k.chapter_id,k.pending,k.discovered_at,c.locator,c.manga_id
        FROM reader_update_known k JOIN chapter c ON c.id=k.chapter_id WHERE k.manga_id=?1 LIMIT 10001"))?;
     let rows=db(q.query_map([manga],|r|Ok((r.get::<_,String>(0)?,r.get::<_,i32>(1)?,r.get::<_,bool>(2)?,r.get::<_,i64>(3)?,r.get::<_,String>(4)?,r.get::<_,i32>(5)?))))?;
     for row in rows{
        let (key,chapter,pending,at,loc,owner)=db(row)?;
        if previous.len()>=MAX_TITLE_KNOWN||owner!=manga||chapter<=0||!locator(&loc)||key!=chapter_key(&loc)||at<0||pending&&at==0||
            previous.insert(key,Known{chapter,pending,at}).is_some(){return Err(INVALID)}
     }}
    let mut current=BTreeMap::new();let mut unique=BTreeSet::new();
    for &id in ids{
        if id<=0||!unique.insert(id){return Err(INCOMPLETE)}
        let (loc,read):(String,bool)=db(conn.query_row("SELECT locator,is_read FROM chapter WHERE id=?1 AND manga_id=?2",params![id,manga],|r|Ok((r.get(0)?,r.get(1)?))))?;
        if !locator(&loc){return Err(INCOMPLETE)}
        let key=chapter_key(&loc);
        let fetched=previous.get(&key).map_or(0,|p|p.at);
        if previous.get(&key).is_some_and(|p|p.chapter!=id)||current.insert(key,(id,manga,read,fetched)).is_some(){return Err(INCOMPLETE)}
    }
    let known=previous.keys().cloned().collect();
    let pending=previous.iter().filter(|(_,r)|r.pending).map(|(k,_)|k.clone()).collect();
    let (next_known,next_pending)=reconcile_native_updates(&membership,known,pending,suppress,&current)?;
    if next_known.len()>MAX_TITLE_KNOWN{return Err(INCOMPLETE)}
    let total:i64=db(conn.query_row("SELECT count(*) FROM reader_update_known",[],|r|r.get(0)))?;
    let additions=next_known.len().checked_sub(previous.len()).ok_or(INVALID)?;
    if usize::try_from(total).ok().and_then(|n|n.checked_add(additions)).is_none_or(|n|n>MAX_KNOWN){return Err(INCOMPLETE)}
    db(conn.execute("INSERT INTO reader_update_member(manga_id,suppress_next) VALUES(?1,?2) ON CONFLICT(manga_id) DO UPDATE SET suppress_next=excluded.suppress_next",params![manga,suppress&&ids.is_empty()]))?;
    let now=millis()?;
    let mut save=db(conn.prepare("INSERT INTO reader_update_known(manga_id,identity,chapter_id,pending,discovered_at)
        VALUES(?1,?2,?3,?4,?5) ON CONFLICT(manga_id,identity) DO UPDATE SET pending=excluded.pending,discovered_at=excluded.discovered_at
        WHERE chapter_id=excluded.chapter_id"))?;
    for key in next_known{
        let old=previous.get(&key);
        let id=old.map(|r|r.chapter).or_else(||current.get(&key).map(|r|r.0)).ok_or(INVALID)?;
        let pending=next_pending.contains(&key);
        let at=if pending{old.filter(|r|r.pending).map_or(now,|r|r.at)}else{old.map_or(0,|r|r.at)};
        if db(save.execute(params![manga,key,id,pending,at]))?!=1{return Err(INVALID)}
    }
    Ok(())
}
impl NativeReaderState{
    /// Passive feed: no refresh, host startup or source traffic. Existing
    /// notifications remain until read, removed from the current complete
    /// catalogue, or the title leaves the library.
    pub(crate) fn library_updates(&self)->Result<Value>{
        let filter="FROM reader_update_known k JOIN chapter c ON c.id=k.chapter_id AND c.manga_id=k.manga_id
            JOIN manga m ON m.id=c.manga_id WHERE k.pending=1 AND c.is_read=0 AND m.in_library=1";
        let total:i64=db(self.db.query_row(&format!("SELECT count(*) {filter}"),[],|r|r.get(0)))?;
        if !(0..=MAX_KNOWN as i64).contains(&total){return Err(INVALID)}
        let mut q=db(self.db.prepare(&format!("SELECT c.id,c.manga_id,k.discovered_at,c.host_snapshot,c.locator {filter}
            ORDER BY k.discovered_at DESC,c.id DESC LIMIT 100")))?;
        let rows=db(q.query_map([],|r|Ok((r.get::<_,i32>(0)?,r.get::<_,i32>(1)?,r.get::<_,i64>(2)?,r.get::<_,String>(3)?,r.get::<_,String>(4)?))))?;
        let mut nodes=Vec::new();
        for row in rows{
            let(id,manga,at,snapshot,loc)=db(row)?;if at<=0{return Err(INVALID)}
            let raw=stored_snapshot(&snapshot,&loc)?;let mut chapter=self.chapter(id)?;
            let date=raw["dateUpload"].as_i64().filter(|n|*n>=0).unwrap_or(0);
            chapter["fetchedAt"]=json!(at.to_string());chapter["uploadDate"]=json!(date.to_string());
            chapter["manga"]=self.manga(manga)?;nodes.push(chapter);
        }
        Ok(json!({"nodes":nodes,"totalCount":total}))
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    const SOURCE:&str="9007199254740995";
    fn title(s:&mut NativeReaderState,source:&str,loc:&str)->i32{
        let id=s.upsert_manga(MangaInput{source,locator:loc,title:"Original title",author:"",artist:"",description:"",genres:&[],
            raw:json!({"url":loc,"title":"Original title"})}).unwrap();s.set_library(id,true).unwrap();id
    }
    fn ch(loc:&str)->ChapterInput<'_>{
        ChapterInput{locator:loc,name:"Original chapter",number:Some(1.0),source_order:1,scanlator:None,raw:json!({"url":loc,"name":"Original chapter","dateUpload":17})}
    }
    #[test]
    fn native_update_feed_exact_membership_first_scan_import_and_no_resurrection(){
        let dir=super::super::tests::TestDir::new();let path=dir.path().join("updates.sqlite");
        let (manga,peer,new);
        {
            let mut s=NativeReaderState::open(&path).unwrap();manga=title(&mut s,SOURCE,"/same");peer=title(&mut s,"-9007199254740997","/same");
            let mut job=NativeLibraryUpdate::default();assert_eq!(job.start(&s).unwrap()["jobsInfo"]["totalJobs"],2);
            assert_eq!(job.next(),Some(manga));assert_eq!(job.next(),None);assert!(job.finish(peer,true).is_err());
            job.finish(manga,true).unwrap();assert_eq!(job.next(),Some(peer));job.finish(peer,false).unwrap();
            assert_eq!(job.status()["jobsInfo"]["isRunning"],false);assert_eq!(job.status()["jobsInfo"]["skippedMangasCount"],1);
            let uncached=title(&mut s,SOURCE,"/not-library");s.set_library(uncached,false).unwrap();
            let nonmember=s.upsert_chapters_observed(uncached,SOURCE,"/not-library",&[ch("/chapter/one")]).unwrap()[0];
            assert!(s.chapter(nonmember).is_ok());
            assert!(!s.db.query_row("SELECT EXISTS(SELECT 1 FROM reader_update_member WHERE manga_id=?1)",[uncached],|r|r.get::<_,bool>(0)).unwrap());
            s.upsert_chapters_observed(manga,SOURCE,"/same",&[]).unwrap();
            let first=s.upsert_chapters_observed(manga,SOURCE,"/same",&[ch("/chapter/one")]).unwrap()[0];
            assert_eq!(s.library_updates().unwrap()["totalCount"],0);
            new=s.upsert_chapters_observed(manga,SOURCE,"/same",&[ch("/chapter/one"),ch("/chapter/two")]).unwrap()[1];
            let updates=s.library_updates().unwrap();assert_eq!(updates["totalCount"],1);assert_eq!(updates["nodes"][0]["id"],new);
            assert_eq!(updates["nodes"][0]["manga"]["sourceId"],SOURCE);
            s.upsert_chapters_observed(peer,"-9007199254740997","/same",&[ch("/chapter/two")]).unwrap();
            assert_eq!(s.library_updates().unwrap()["totalCount"],1);
            // Transactional import suppression preserves existing pending.
            suppress_imported_title(&s.db,manga).unwrap();
            s.upsert_chapters_observed(manga,SOURCE,"/same",&[ch("/chapter/one"),ch("/chapter/two"),ch("/chapter/imported")]).unwrap();
            assert_eq!(s.library_updates().unwrap()["totalCount"],1);
            let before=s.cached_manga(manga).unwrap();
            assert!(s.upsert_chapters_observed(manga,SOURCE,"/same",&[ch("/chapter/duplicate"),ch("/chapter/duplicate")]).is_err());
            assert_eq!(s.cached_manga(manga).unwrap(),before);
            // Marks read/unread between feed checks cannot resurrect a notification.
            s.chapter_flags(vec![new].as_slice(),Some(true),None).unwrap();
            s.chapter_flags(&[new],Some(false),None).unwrap();
            assert_eq!(s.library_updates().unwrap()["totalCount"],0);
            s.upsert_chapters_observed(manga,SOURCE,"/same",&[]).unwrap();
            s.upsert_chapters_observed(manga,SOURCE,"/same",&[ch("/chapter/one"),ch("/chapter/two")]).unwrap();
            assert_eq!(s.library_updates().unwrap()["totalCount"],0);
            let fresh=s.upsert_chapters_observed(manga,SOURCE,"/same",&[ch("/chapter/one"),ch("/chapter/two"),ch("/chapter/newer")]).unwrap()[2];
            assert_eq!(s.library_updates().unwrap()["nodes"][0]["id"],fresh);
            assert_eq!(s.chapter(first).unwrap()["isRead"],false);
        }
        let mut s=NativeReaderState::open(&path).unwrap();
        assert_eq!(s.library_updates().unwrap()["totalCount"],1);
        s.set_library(manga,false).unwrap();s.set_library(manga,true).unwrap();
        s.upsert_chapters_observed(manga,SOURCE,"/same",&[ch("/chapter/one"),ch("/chapter/two"),ch("/chapter/newer")]).unwrap();
        assert_eq!(s.library_updates().unwrap()["totalCount"],0);
        assert!(s.chapter(new).is_ok());assert!(s.cached_manga(peer).is_ok());
    }
}
