//! Exact native TrackerActor context. Local records are independent of legacy
//! Suwayomi numeric IDs and credential storage. No provider or network here.
use super::*;
use crate::read_runtime::{TrackerLocalContext,TrackerLocalMatch,TrackerCompletion,identity_bytes,whole_chapter};
const ERR:&str="Local tracker match could not be verified.";

#[derive(PartialEq,Eq)]
pub(crate) struct NativeTrackerTitle {
    pub(crate) manga_id:i32,pub(crate) identity:[u8;32],pub(crate) title:String,
}
impl NativeReaderState{
    pub(crate) fn tracker_native_title(&self,manga_id:i32)->Result<NativeTrackerTitle>{
        if manga_id<=0{return Err(ERR)}
        let (source_id,loc,title,library):(String,String,String,bool)=db(self.db.query_row(
            "SELECT source,locator,title,in_library FROM manga WHERE id=?1",[manga_id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))))?;
        if !library||!(source_id=="0"||source(&source_id))||!locator(&loc)||title.trim().is_empty()||
           title.chars().count()>500||title.chars().any(char::is_control){return Err(ERR)}
        Ok(NativeTrackerTitle{manga_id,identity:identity_bytes(&identity("tsugi-manga-v1",&source_id,&loc))?,title})
    }
    pub(crate) fn tracker_native_has_record(&self,manga_id:i32,provider:i32)->Result<bool>{
        if manga_id<=0||!matches!(provider,1|2){return Err(ERR)}
        db(self.db.query_row("SELECT EXISTS(SELECT 1 FROM native_tracker_record WHERE manga_id=?1 AND provider=?2)",params![manga_id,provider],|r|r.get(0)))
    }
    /// The actor invokes this only after a direct verified account/list-entry
    /// read and native title-specific confirmation. No renderer title or token.
    pub(crate) fn tracker_native_insert(&mut self,expected:&NativeTrackerTitle,provider:i32,account:u32,remote:u32,
        remote_title:&str,progress:u32,total:Option<u32>)->Result<Value>{
        if !matches!(provider,1|2)||account==0||account>i32::MAX as u32||remote==0||remote>i32::MAX as u32||
            progress>1_000_000||total.is_some_and(|n|n==0||n>1_000_000)||remote_title.trim().is_empty()||
            remote_title.chars().count()>500||remote_title.len()>2000||remote_title.chars().any(char::is_control)
            ||self.tracker_native_title(expected.manga_id)?!=*expected{return Err(ERR)}
        let tx=db(self.db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        let count:i64=db(tx.query_row("SELECT count(*) FROM native_tracker_record",[],|r|r.get(0)))?;
        if count>=512{return Err("Reader tracker binding limit reached.")}
        let id:i32=db(tx.query_row("INSERT INTO native_tracker_record(manga_id,provider,account_id,manga_identity,remote_id,remote_title,remote_progress,total_chapters)
            VALUES(?1,?2,?3,?4,?5,?6,?7,?8) RETURNING id",
            params![expected.manga_id,provider,account,&expected.identity[..],remote,remote_title,progress,total],|r|r.get(0)))?;
        db(tx.commit())?;
        Ok(json!({"trackRecord":{"id":id,"trackerId":provider,"remoteId":remote.to_string(),"title":remote_title,
            "lastChapterRead":progress,"totalChapters":total,"lastVerifiedAtBinding":true}}))
    }
    pub(crate) fn tracker_native_records(&self,manga_id:i32)->Result<Value>{
        if manga_id<=0{return Err(ERR)}
        let title=self.tracker_native_title(manga_id)?;
        let mut query=db(self.db.prepare("SELECT id,provider,manga_identity,remote_id,remote_title,remote_progress,total_chapters FROM native_tracker_record WHERE manga_id=?1 ORDER BY provider LIMIT 3"))?;
        let rows=db(query.query_map([manga_id],|r|Ok((r.get::<_,i32>(0)?,r.get::<_,i32>(1)?,r.get::<_,Vec<u8>>(2)?,r.get::<_,u32>(3)?,
            r.get::<_,String>(4)?,r.get::<_,u32>(5)?,r.get::<_,Option<u32>>(6)?))))?;
        let mut nodes=Vec::new();
        for row in rows{
            let(id,provider,key,remote,remote_title,progress,total)=db(row)?;
            if id<=0||!matches!(provider,1|2)||key.as_slice()!=&title.identity[..]||remote==0||remote>i32::MAX as u32||nodes.len()>=2{return Err(ERR)}
            nodes.push(json!({"id":id,"trackerId":provider,"remoteId":remote.to_string(),"title":remote_title,
                "lastChapterRead":progress,"totalChapters":total,"lastVerifiedAtBinding":true}));
        }
        Ok(json!({"totalCount":nodes.len(),"nodes":nodes}))
    }
    pub(crate) fn tracker_native_owns_record(&self,manga_id:i32,record_id:i32)->Result<bool>{
        if manga_id<=0||record_id<=0{return Err(ERR)}
        let title=self.tracker_native_title(manga_id)?;
        db(self.db.query_row("SELECT EXISTS(SELECT 1 FROM native_tracker_record WHERE id=?1 AND manga_id=?2 AND manga_identity=?3)",
            params![record_id,manga_id,&title.identity[..]],|r|r.get(0)))
    }
    pub(crate) fn tracker_native_remove(&mut self,manga_id:i32,record_id:i32)->Result<Value>{
        if !self.tracker_native_owns_record(manga_id,record_id)?{return Err(ERR)}
        if db(self.db.execute("DELETE FROM native_tracker_record WHERE manga_id=?1 AND id=?2",params![manga_id,record_id]))?!=1{return Err(ERR)}
        // Local unlink only. Remote list entry is untouched.
        Ok(json!({"status":"unlinked","recordId":record_id}))
    }
    /// Called only AFTER successful explicit finished=true native save_progress.
    /// Session, exact page delivery, persisted digest, page count, whole chapter.
    pub(crate) fn tracker_native_completed(&self,id:i32,token:&str,digest:[u8;32],index:usize)->Result<Option<TrackerCompletion>>{
        let session=self.session.as_ref().filter(|s|s.id==id&&s.token==token&&s.digest==digest&&
            index.checked_add(1)==Some(s.pages)&&s.verified.contains(&index)).ok_or(ERR)?;
        let manga_id=self.chapter_manga_id(id)?;
        let title=self.tracker_native_title(manga_id)?;
        let (n,read,page,count,manifest):(Option<f64>,bool,i32,Option<i32>,Option<Vec<u8>>)=db(self.db.query_row(
            "SELECT number,is_read,last_page,page_count,progress_manifest FROM chapter WHERE id=?1 AND manga_id=?2",params![id,manga_id],
            |r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?))))?;
        if !read||usize::try_from(page).ok()!=Some(index)||count.and_then(|n|usize::try_from(n).ok())!=Some(session.pages)||
            manifest.as_deref()!=Some(&digest[..]){return Err(ERR)}
        Ok(whole_chapter(&json!(n)).map(|chapter|TrackerCompletion{manga_id,manga:title.identity,chapter_id:id,chapter}))
    }
}
impl TrackerLocalContext for NativeReaderState{
    fn tracker_local_match(&self,manga_id:i32,record_id:i32,tracker_id:i32)->Result<TrackerLocalMatch>{
        if record_id<=0||!matches!(tracker_id,1|2){return Err(ERR)}
        let title=self.tracker_native_title(manga_id)?;
        let (key,remote,remote_title,account):(Vec<u8>,u32,String,u32)=db(self.db.query_row(
            "SELECT manga_identity,remote_id,remote_title,account_id FROM native_tracker_record WHERE manga_id=?1 AND id=?2 AND provider=?3",
            params![manga_id,record_id,tracker_id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))))?;
        if key.as_slice()!=&title.identity[..]||remote==0||remote>i32::MAX as u32||account==0||account>i32::MAX as u32||
            remote_title.trim().is_empty()||remote_title.chars().count()>500||remote_title.chars().any(char::is_control){return Err(ERR)}
        Ok(TrackerLocalMatch{manga:title.identity,local_title:title.title,remote_id:remote,remote_title,account_id:Some(account)})
    }
    fn tracker_pending_chapter(&self,manga_id:i32,key:[u8;32],chapter_id:i32,chapter:u32)->Result<bool>{
        if self.tracker_native_title(manga_id)?.identity!=key{return Ok(false)}
        let row:Option<(Option<f64>,bool,i32,Option<i32>,Option<Vec<u8>>)>=db(self.db.query_row(
            "SELECT number,is_read,last_page,page_count,progress_manifest FROM chapter WHERE id=?1 AND manga_id=?2",params![chapter_id,manga_id],
            |r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?))).optional())?;
        Ok(row.is_some_and(|(n,read,page,count,digest)|read&&whole_chapter(&json!(n))==Some(chapter)&&page>=0&&page.checked_add(1)==count&&
            digest.is_some_and(|d|d.len()==32&&d.iter().any(|b|*b!=0))))
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn native_tracker_exact_identity_record_and_completion(){
        let dir=super::super::tests::TestDir::new();
        let mut state=NativeReaderState::open(&dir.path().join("native.sqlite")).unwrap();
        let a=state.upsert_manga(MangaInput{source:"9007199254740995",locator:"/title",title:"Original",author:"",artist:"",description:"",genres:&[],
            raw:json!({"url":"/title","title":"Original"})}).unwrap();
        state.set_library(a,true).unwrap();
        let b=state.upsert_manga(MangaInput{source:"-9007199254740995",locator:"/title",title:"Original",author:"",artist:"",description:"",genres:&[],
            raw:json!({"url":"/title","title":"Original"})}).unwrap();
        state.set_library(b,true).unwrap();
        let local=state.tracker_native_title(a).unwrap();let peer=state.tracker_native_title(b).unwrap();
        assert_ne!(local.identity,peer.identity);
        let rec=state.tracker_native_insert(&local,2,7,42,"Original remote",0,None).unwrap();
        let id=rec["trackRecord"]["id"].as_i64().unwrap() as i32;
        let matched=state.tracker_local_match(a,id,2).unwrap();
        assert_eq!(matched.account_id,Some(7));assert_eq!(matched.remote_id,42);
        assert!(state.tracker_local_match(b,id,2).is_err());
        assert!(state.tracker_native_insert(&local,2,8,43,"Another",0,None).is_err());
        let ch=state.upsert_chapters(a,"9007199254740995","/title",&[ChapterInput{locator:"/chapter",name:"Chapter",number:Some(2.0),source_order:1,scanlator:None,raw:json!({"url":"/chapter","name":"Chapter"})}]).unwrap()[0];
        let digest=[9;32];let session=state.open_chapter(ch,ChapterManifest{source:"9007199254740995",manga_locator:"/title",chapter_locator:"/chapter",pages:2,digest}).unwrap();
        let token=session["session"].as_str().unwrap();
        assert!(state.tracker_native_completed(ch,token,digest,1).is_err());
        state.record_verified_page(ch,token,digest,1).unwrap();
        assert!(state.tracker_native_completed(ch,token,digest,1).is_err());
        state.save_progress(ch,token,digest,1,true).unwrap();
        let done=state.tracker_native_completed(ch,token,digest,1).unwrap().unwrap();
        assert_eq!(done.manga,local.identity);assert_eq!(done.chapter,2);
        assert!(state.tracker_pending_chapter(a,local.identity,ch,2).unwrap());
        assert!(!state.tracker_pending_chapter(b,peer.identity,ch,2).unwrap());
        state.chapter_flags(&[ch],Some(false),None).unwrap();
        assert!(!state.tracker_pending_chapter(a,local.identity,ch,2).unwrap());
        assert!(state.tracker_native_remove(b,id).is_err());
        state.tracker_native_remove(a,id).unwrap();
        assert!(state.tracker_local_match(a,id,2).is_err());
    }
}
