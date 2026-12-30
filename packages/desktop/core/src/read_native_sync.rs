//! Direct native-reader SyncYomi v2 handoff. No legacy JVM, old pairing
//! credentials, categories/trackers/private fields, or automatic remote writes.
use super::*;
use crate::{read_runtime::{native_sync_codec as codec,native_sync_transport as transport},
    read_tracker_provider::reader_secret_crypt};
use serde::{Deserialize,Serialize};
use std::collections::{BTreeMap,BTreeSet};
use std::sync::atomic::{AtomicBool,Ordering};
const LIMIT:usize=32*1024*1024;
const SECRET_LIMIT:usize=16*1024;
const ERR:&str="Native Reader sync could not verify the exact library state.";
const MAGIC:&[u8]=b"TSUGI-NATIVE-READER-SYNC-V1\0";
#[derive(Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct Pairing{base:String,token:String,device:String}
#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize,Default)]
#[serde(deny_unknown_fields)]
struct BaseChapter{read:bool,bookmark:bool,page:Option<i64>,at:i64}
#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize,Default)]
#[serde(deny_unknown_fields)]
struct Baseline{manga:BTreeSet<i32>,chapters:BTreeMap<i32,BaseChapter>}
struct SyncState{pairing:Pairing,sealed:Vec<u8>,cursor:u64,baseline:Baseline,last:Option<i64>}
#[derive(Clone,Debug,PartialEq)]
struct LocalChapter{id:i32,url:String,name:String,scanlator:Option<String>,number:Option<f64>,order:i32,progress:BaseChapter}
#[derive(Clone,Debug,PartialEq)]
struct LocalTitle{id:i32,source:String,url:String,title:String,chapters:Vec<LocalChapter>}
fn now_ms()->Result<i64>{i64::try_from(SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_|ERR)?.as_millis()).map_err(|_|ERR)}
fn check_stop(stop:&AtomicBool)->Result<()>{if stop.load(Ordering::Acquire){Err("Device sync cancelled.")}else{Ok(())}}
fn profile(state:&NativeReaderState)->Result<()>{
    if !state.private||state.download_root.is_none(){return Err(ERR);}
    let path=state.download_root.as_ref().ok_or(ERR)?.path();
    if path.ancestors().any(|p|p.file_name().and_then(|n|n.to_str()).is_some_and(|n|n.starts_with("TSUGI-native-reader-fixture-")||matches!(n,"native-reader-fixture-v2"|"native-reader-fixture-v3"|"native-reader-authored-admission-v1"))){return Err(ERR);}
    Ok(())
}
fn device_id()->Result<String>{let mut bytes=[0u8;16];getrandom::fill(&mut bytes).map_err(|_|ERR)?;Ok(bytes.iter().map(|b|format!("{b:02x}")).collect())}
fn seal(p:&Pairing)->Result<Vec<u8>>{
    let mut bytes=MAGIC.to_vec();bytes.extend(serde_json::to_vec(p).map_err(|_|ERR)?);
    let sealed=reader_secret_crypt(&bytes,true).map_err(|_|ERR)?;
    if sealed.len()>SECRET_LIMIT{return Err(ERR);}Ok(sealed)
}
fn load(conn:&Connection)->Result<Option<SyncState>>{
    let row:Option<(Vec<u8>,String,Vec<u8>,Option<i64>)>=db(conn.query_row(
        "SELECT sealed_pairing,cursor,baseline,last_sync FROM reader_device_sync WHERE id=1",[],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).optional())?;
    row.map(|(sealed,cursor,raw,last)|{
        if sealed.is_empty()||sealed.len()>SECRET_LIMIT||raw.len()>LIMIT{return Err(ERR);}
        let clear=reader_secret_crypt(&sealed,false).map_err(|_|ERR)?;
        let p:Pairing=serde_json::from_slice(clear.strip_prefix(MAGIC).ok_or(ERR)?).map_err(|_|ERR)?;
        if transport::validate_pair(&p.base,&p.token)?!=p.base||p.device.len()!=32||!p.device.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)){return Err(ERR);}
        let n=cursor.parse::<u64>().ok().filter(|n|*n<=i64::MAX as u64&&n.to_string()==cursor).ok_or(ERR)?;
        let baseline:Baseline=serde_json::from_slice(&raw).map_err(|_|ERR)?;
        if baseline.manga.len()>1000||baseline.chapters.len()>100000||baseline.chapters.values().any(|c|c.at<0||c.page.is_some_and(|p|p<0||p>=2000)){return Err(ERR);}
        Ok(SyncState{pairing:p,sealed,cursor:n,baseline,last})
    }).transpose()
}
fn idle(state:&NativeReaderState)->Result<()>{
    if state.session.is_some(){return Err("Close the current Reader chapter before syncing.");}
    if db(state.db.query_row("SELECT EXISTS(SELECT 1 FROM download WHERE state IN(0,1,3))",[],|r|r.get::<_,bool>(0)))?{return Err("Finish or cancel pending Reader downloads before syncing.");}
    Ok(())
}
fn owned(conn:&Connection,source_id:&str)->Result<bool>{
    if source_id=="0"||!source(source_id){return Ok(false);}
    db(conn.query_row("SELECT EXISTS(SELECT 1 FROM extension_source s JOIN extension_active a ON a.package=s.package JOIN extension_repo r ON r.index_url=a.repo
        WHERE s.id=?1 AND a.installed=1 AND r.registered=1 AND r.signer=a.signer AND r.approved_signer=a.signer)",[source_id],|r|r.get(0)))
}
fn local(conn:&Connection)->Result<Vec<LocalTitle>>{
    let mut query=db(conn.prepare("SELECT m.id,m.source,m.locator,m.title FROM manga m JOIN extension_source s ON s.id=m.source JOIN extension_active a ON a.package=s.package
        JOIN extension_repo r ON r.index_url=a.repo WHERE m.in_library=1 AND a.installed=1 AND r.registered=1 AND r.signer=a.signer AND r.approved_signer=a.signer
        ORDER BY m.id LIMIT 1001"))?;
    let rows=db(query.query_map([],|r|Ok((r.get::<_,i32>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,String>(3)?))))?;
    let mut titles=Vec::new();let mut count=0usize;
    for row in rows{
        if titles.len()>=1000{return Err("The native reading library exceeds the bounded sync limit.");}
        let (id,source_id,url,title)=db(row)?;
        if source_id=="0"||!source(&source_id)||!locator(&url){return Err(ERR);}
        let mut q=db(conn.prepare("SELECT id,locator,name,scanlator,number,source_order,is_read,bookmarked,last_page,page_count,last_read_at,progress_manifest
            FROM chapter WHERE manga_id=?1 ORDER BY id LIMIT 10001"))?;
        let rows=db(q.query_map([id],|r|Ok((r.get::<_,i32>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,Option<String>>(3)?,
            r.get::<_,Option<f64>>(4)?,r.get::<_,i32>(5)?,r.get::<_,bool>(6)?,r.get::<_,bool>(7)?,r.get::<_,i64>(8)?,
            r.get::<_,Option<i64>>(9)?,r.get::<_,i64>(10)?,r.get::<_,Option<Vec<u8>>>(11)?))))?;
        let mut chapters=Vec::new();
        for row in rows{
            if chapters.len()>=10000{return Err(ERR);}count=count.checked_add(1).filter(|n|*n<=100000).ok_or(ERR)?;
            let (cid,url,name,scanlator,number,order,read,bookmark,page,pages,at,digest)=db(row)?;
            if !locator(&url)||at<0||at>codec::MAX_TIME_MS||number.is_some_and(|n|!n.is_finite()||!(n as f32).is_finite()){return Err(ERR);}
            let page=if pages.is_some_and(|n|page>=0&&page<n)&&digest.as_ref().is_some_and(|d|d.len()==32){Some(page)}else{None};
            chapters.push(LocalChapter{id:cid,url,name,scanlator,number,order,progress:BaseChapter{read,bookmark,page,at}});
        }
        titles.push(LocalTitle{id,source:source_id,url,title,chapters});
    }
    Ok(titles)
}
fn baseline(local:&[LocalTitle])->Baseline{
    let mut out=Baseline::default();
    for m in local{out.manga.insert(m.id);for c in &m.chapters{out.chapters.insert(c.id,c.progress.clone());}}
    out
}
fn next_version(previous:i64)->Result<i64>{previous.checked_add(1).filter(|v|*v<i64::MAX).ok_or(ERR)}
fn upload(local:&[LocalTitle],remote:&codec::Library,prior:&Baseline,now:i64)->Result<Vec<u8>>{
    let stamp=now/1000;let mut rows=Vec::new();
    for title in local{
        let r=remote.titles.get(&(title.source.clone(),title.url.clone()));
        // A previously synced title missing remotely might be a deletion.
        // Never resurrect it solely because it remains in our local library.
        if r.is_none()&&prior.manga.contains(&title.id){continue;}
        let mut chapters=Vec::new();
        for c in &title.chapters{
            let remote_c=r.and_then(|m|m.chapters.get(&c.url));
            let old=prior.chapters.get(&c.id);
            let changed_read=c.progress.read&&old.is_none_or(|o|!o.read);
            let changed_bookmark=c.progress.bookmark&&old.is_none_or(|o|!o.bookmark);
            let changed_at=c.progress.at>0&&old.is_none_or(|o|c.progress.at>o.at);
            if remote_c.is_none()&&old.is_some()&&!changed_read&&!changed_bookmark&&!changed_at{continue;}
            let read=changed_read&&remote_c.is_none_or(|r|!r.read);
            let bookmark=changed_bookmark&&remote_c.is_none_or(|r|!r.bookmark);
            let at=changed_at.then_some(c.progress.at).filter(|a|remote_c.is_none_or(|r|*a>r.at));
            let changed=read||bookmark;
            let version=if let Some(r)=remote_c{if changed{next_version(r.version)?}else{r.version}}else{1};
            let modified=if remote_c.is_none()||changed{stamp}else{remote_c.unwrap().modified};
            chapters.push(codec::OutChapter{url:c.url.clone(),new:remote_c.is_none(),name:c.name.clone(),scanlator:c.scanlator.clone(),
                number:c.number,order:c.order,read:if remote_c.is_none(){Some(c.progress.read)}else{read.then_some(true)},
                bookmark:if remote_c.is_none(){Some(c.progress.bookmark)}else{bookmark.then_some(true)},
                page:None, // v2 has no compare-and-swap/max for remote offsets
                at:if remote_c.is_none(){(c.progress.at>0).then_some(c.progress.at)}else{at},version,modified});
        }
        rows.push(codec::OutManga{source:title.source.clone(),url:title.url.clone(),new:r.is_none(),title:title.title.clone(),
            version:r.map_or(1,|r|r.version),modified:r.map_or(stamp,|r|r.modified),chapters});
    }
    codec::encode_library(&rows)
}
fn pending(conn:&Connection,pair:&str,chapter:i32,page:i64,at:i64)->Result<()>{
    db(conn.execute("INSERT INTO reader_sync_pending_page(pairing_id,chapter_id,remote_page,remote_at) VALUES(?1,?2,?3,?4)
        ON CONFLICT(chapter_id) DO UPDATE SET pairing_id=excluded.pairing_id,remote_page=excluded.remote_page,remote_at=excluded.remote_at
        WHERE excluded.pairing_id<>reader_sync_pending_page.pairing_id OR excluded.remote_at>=reader_sync_pending_page.remote_at",params![pair,chapter,page,at]))?;Ok(())
}
fn merge_local(conn:&Connection,pair:&str,incoming:&codec::Library)->Result<Value>{
    let mut imported=0usize;let mut chapters=0usize;let mut unresolved=0usize;let mut membership_conflicts=0usize;let mut newer_local_skipped=0usize;
    for title in incoming.titles.values(){
        if !owned(conn,&title.source)?{unresolved+=1;continue;}
        let current:Option<(i32,bool)>=db(conn.query_row("SELECT id,in_library FROM manga WHERE source=?1 AND locator=?2",params![title.source,title.url],|r|Ok((r.get(0)?,r.get(1)?))).optional())?;
        let manga=match current{
            Some((id,true))=>id,
            Some((id,false))=>{if title.favorite{membership_conflicts+=1;}id},
            None if title.favorite=>{
                let raw=json!({"url":title.url,"title":title.title,"initialized":false});
                let snapshot=host_snapshot(&raw,&title.url,&title.title,"title")?;
                let id:i32=db(conn.query_row("INSERT INTO manga(source,locator,title,host_snapshot,author,artist,description,genre,in_library)
                    VALUES(?1,?2,?3,?4,'','','','[]',1) RETURNING id",params![title.source,title.url,title.title,snapshot],|r|r.get(0)))?;
                super::updates::note_membership(conn,id,false,true)?;
                super::updates::suppress_imported_title(conn,id)?;
                imported+=1;id
            },
            None=>continue,
        };
        let mut added=false;
        for c in title.chapters.values(){
            let old:Option<(i32,bool,bool,i64,i64,Option<Vec<u8>>)>=db(conn.query_row(
                "SELECT id,is_read,bookmarked,last_page,last_read_at,progress_manifest FROM chapter WHERE manga_id=?1 AND locator=?2",
                params![manga,c.url],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?))).optional())?;
            let (chapter,local_page,local_at,verified)=if let Some((id,read,bookmark,page,at,digest))=old{
                if db(conn.execute("UPDATE chapter SET is_read=?2,bookmarked=?3,last_read_at=?4 WHERE id=?1 AND manga_id=?5 AND locator=?6",
                    params![id,read||(c.read&&c.at>=at),bookmark||c.bookmark,at.max(c.at),manga,c.url]))?!=1{return Err(ERR);}
                if c.read&&c.at<at&&!read{newer_local_skipped+=1;}
                if read||(c.read&&c.at>=at){super::updates::clear_read_update(conn,id)?;}
                (id,page,at,digest.is_some_and(|v|v.len()==32))
            }else{
                let raw=json!({"url":c.url,"name":c.name,"chapterNumber":c.number,"dateUpload":0,"scanlator":c.scanlator});
                let raw=host_snapshot(&raw,&c.url,&c.name,"name")?;
                let id:i32=db(conn.query_row("INSERT INTO chapter(manga_id,locator,host_snapshot,name,number,source_order,scanlator,last_page,is_read,bookmarked,last_read_at)
                    VALUES(?1,?2,?3,?4,?5,?6,?7,0,?8,?9,?10) RETURNING id",
                    params![manga,c.url,raw,c.name,c.number,c.order,c.scanlator,c.read,c.bookmark,c.at],|r|r.get(0)))?;
                added=true;chapters+=1;(id,0,0,false)
            };
            // Incoming numeric position has no originating page digest. Never
            // write it into exact native progress, even when counts agree.
            if !c.read&&c.page>0&&c.at>=local_at&&(!verified||local_page!=c.page){
                pending(conn,pair,chapter,c.page,c.at)?;
            }else if c.read||verified&&local_at>c.at||verified&&local_page==c.page{
                db(conn.execute("DELETE FROM reader_sync_pending_page WHERE pairing_id=?1 AND chapter_id=?2",params![pair,chapter]))?;
            }
        }
        if added{super::updates::suppress_imported_title(conn,manga)?;}
    }
    let count:i64=db(conn.query_row("SELECT count(*) FROM chapter",[],|r|r.get(0)))?;
    let library:i64=db(conn.query_row("SELECT count(*) FROM manga WHERE in_library=1",[],|r|r.get(0)))?;
    if count>100000||library>1000{return Err("The combined native library exceeds the bounded sync limit.");}
    Ok(json!({"importedTitles":imported,"importedChapters":chapters,"unresolvedTitles":unresolved,
        "membershipConflicts":membership_conflicts,"newerLocalReadPreserved":newer_local_skipped,"remoteDeletionsRetained":incoming.tombstones}))
}
fn apply(state:&mut NativeReaderState,old:&SyncState,before:&[LocalTitle],incoming:&codec::Library,cursor:u64,now:i64,conflicts:usize)->Result<Value>{
    idle(state)?;
    let tx=db(state.db.transaction_with_behavior(TransactionBehavior::Immediate))?;
    let current=load(&tx)?.ok_or(ERR)?;
    if current.sealed!=old.sealed||current.cursor!=old.cursor||current.baseline!=old.baseline||local(&tx)?!=before{return Err("The native library changed during sync; review and retry.");}
    let mut result=merge_local(&tx,&old.pairing.device,incoming)?;
    // A conflict did not acknowledge the entire local delta. Retain the
    // previous baseline; only a subsequent explicit Sync now may retry.
    let next=if conflicts==0{serde_json::to_vec(&baseline(&local(&tx)?))}else{serde_json::to_vec(&old.baseline)}.map_err(|_|ERR)?;
    if next.len()>LIMIT{return Err(ERR);}
    if db(tx.execute("UPDATE reader_device_sync SET cursor=?1,baseline=?2,last_sync=?3 WHERE id=1 AND cursor=?4",
        params![cursor.to_string(),next,now,old.cursor.to_string()]))?!=1{return Err(ERR);}
    let pending:i64=db(tx.query_row("SELECT count(*) FROM reader_sync_pending_page WHERE pairing_id=?1",[&old.pairing.device],|r|r.get(0)))?;
    tx.commit().map_err(|_|ERR)?;
    result["unverifiedPageOffsets"]=json!(pending);Ok(result)
}
impl NativeReaderState{
    pub(crate) fn device_sync_status(&self)->Result<Value>{
        profile(self)?;
        let Some(s)=load(&self.db)?else{return Ok(json!({"connected":false,"server":null,"lastSync":null,"unverifiedPageOffsets":0,"nativeChapterSync":true}));};
        let count:i64=db(self.db.query_row("SELECT count(*) FROM reader_sync_pending_page WHERE pairing_id=?1",[&s.pairing.device],|r|r.get(0)))?;
        let mut query=db(self.db.prepare("SELECT m.id,m.title,c.id,c.name,p.remote_page FROM reader_sync_pending_page p JOIN chapter c ON c.id=p.chapter_id JOIN manga m ON m.id=c.manga_id
            WHERE p.pairing_id=?1 ORDER BY p.remote_at DESC,c.id LIMIT 30"))?;
        let rows=db(query.query_map([&s.pairing.device],|r|Ok(json!({"mangaId":r.get::<_,i32>(0)?,"title":r.get::<_,String>(1)?,
            "chapterId":r.get::<_,i32>(2)?,"chapter":r.get::<_,String>(3)?,"remotePageIndex":r.get::<_,i64>(4)?,"verified":false}))))?;
        let pending=db(rows.collect::<rusqlite::Result<Vec<_>>>())?;
        Ok(json!({"connected":true,"server":s.pairing.base,"lastSync":s.last,"unverifiedPageOffsets":count,"pendingOffsets":pending,
            "nativeChapterSync":true,"scope":"library additions, read/bookmark/history; no numeric page upload, deletion or unverified incoming page overwrite"}))
    }
    pub(crate) fn pair_device_sync(&mut self,base:&str,token:String,stop:&AtomicBool,confirm:impl FnOnce(&str)->bool)->Result<Value>{
        profile(self)?;idle(self)?;check_stop(stop)?;
        let base=transport::validate_pair(base,&token)?;
        if load(&self.db)?.is_some(){return Err("Disconnect the existing device sync connection before pairing again.");}
        if !confirm(&format!("Connect the native Reader to {base}?\nManual Sync now merges library additions, read chapters, bookmarks and history. No numeric page upload. Incoming page offsets are unverified and never replace exact local progress. No tracker/settings/category/deletion sync; no automatic uploads. Re-enter your private device key; old Reader credentials are not reused.")){return Ok(json!({"status":"cancelled"}));}
        check_stop(stop)?;transport::capabilities(&base,&token)?;check_stop(stop)?;
        let p=Pairing{base,token,device:device_id()?};
        let sealed=seal(&p)?;let empty=serde_json::to_vec(&Baseline::default()).map_err(|_|ERR)?;
        db(self.db.execute("INSERT INTO reader_device_sync(id,sealed_pairing,cursor,baseline,last_sync) VALUES(1,?1,'0',?2,NULL)",params![sealed,empty]))?;
        self.device_sync_status()
    }
    pub(crate) fn disconnect_device_sync(&mut self)->Result<Value>{
        profile(self)?;idle(self)?;
        // Disconnect only removes the secret and cursor. Unverified old
        // review rows stay inert, never apply to a new pairing.
        db(self.db.execute("DELETE FROM reader_device_sync WHERE id=1",[]))?;
        self.device_sync_status()
    }
    pub(crate) fn sync_device_now(&mut self,stop:&AtomicBool)->Result<Value>{
        profile(self)?;idle(self)?;check_stop(stop)?;
        let s=load(&self.db)?.ok_or("Connect a SyncYomi service first.")?;
        let before=local(&self.db)?;
        transport::capabilities(&s.pairing.base,&s.pairing.token)?;check_stop(stop)?;
        let snapshot=transport::snapshot(&s.pairing.base,&s.pairing.token,&s.pairing.device)?;
        if snapshot.is_none()&&s.cursor!=0{return Err("The SyncYomi library is no longer available at the previous cursor. Reconnect and review before uploading.");}
        let remote=codec::decode_library(snapshot.as_deref().unwrap_or(&[]))?;
        let payload=upload(&before,&remote,&s.baseline,now_ms()?)?;
        codec::guard_completion(snapshot.as_deref().unwrap_or(&[]),&payload)?;
        check_stop(stop)?;
        let reply=transport::merge(&s.pairing.base,&s.pairing.token,&s.pairing.device,s.cursor,&payload)?;
        // The server might have committed even if the response or local
        // transaction fails. Never claim remote rollback or retry silently.
        if stop.load(Ordering::Acquire)||reply.full_requested||reply.cursor<s.cursor{
            return Err("The server may have received this sync; local progress and cursor were retained. Review and retry manually.");
        }
        let incoming=codec::decode_library(&reply.bytes).map_err(|_|"The sync response could not be verified; local progress and cursor were retained.")?;
        let conflicts=codec::outgoing_conflicts(&payload,&incoming)?;
        let mut summary=apply(self,&s,&before,&incoming,reply.cursor,now_ms()?,conflicts)
            .map_err(|_|"The server may have received this sync; local progress and cursor were retained. Review and retry manually.")?;
        summary["outgoingProgressConflicts"]=json!(conflicts);
        let mut result=self.device_sync_status()?;
        result["status"]=json!(if conflicts>0{"synced-with-conflicts"}else{"synced"});result["summary"]=summary;result["serverChanged"]=json!(reply.changed);Ok(result)
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    const SRC:&str="9007199254740995";const PEER:&str="-9007199254740996";
    fn admit(s:&NativeReaderState){
        s.db.execute("INSERT INTO extension_repo(index_url,direct_url,name,signer,approved_signer,digest,registered,legacy) VALUES('fixture','fixture','Original fixture','signer','signer','digest',1,0)",[]).unwrap();
        s.db.execute("INSERT INTO extension_active(package,repo,signer,version,code,sha,library,jar_url,entrypoint,metadata,installed) VALUES('fixture.pkg','fixture','signer','1',1,'hash','1.6','fixture','Original','{}',1)",[]).unwrap();
        for src in [SRC,PEER]{s.db.execute("INSERT INTO extension_source(id,package) VALUES(?1,'fixture.pkg')",[src]).unwrap();}
    }
    fn seed(s:&mut NativeReaderState,source_id:&str)->(i32,i32){
        let manga=s.upsert_manga(MangaInput{source:source_id,locator:"/local-placeholder",title:"Original local title",author:"",artist:"",description:"",genres:&[],
            raw:json!({"url":"/local-placeholder","title":"Original local title"})}).unwrap();
        s.set_library(manga,true).unwrap();
        let chapter=s.upsert_chapters(manga,source_id,"/local-placeholder",&[ChapterInput{locator:"/chapter/exact",name:"Original chapter",number:Some(1.0),source_order:1,
            scanlator:Some("Original group"),raw:json!({"url":"/chapter/exact","name":"Original chapter"})}]).unwrap()[0];
        (manga,chapter)
    }
    fn remote(source:&str,page:i64,read:bool,at:i64)->codec::OutManga{
        codec::OutManga{source:source.into(),url:"/local-placeholder".into(),new:true,title:"Remote metadata".into(),version:5,modified:at/1000,
            chapters:vec![codec::OutChapter{url:"/chapter/exact".into(),new:true,name:"Remote chapter".into(),scanlator:None,number:Some(1.0),
                order:1,read:Some(read),bookmark:Some(true),page:Some(page),at:Some(at),version:5,modified:at/1000}]}
    }
    #[test]
    fn exact_native_sync_atomic_cursor_and_unverified_page_roundtrip(){
        let dir=super::super::tests::TestDir::new();let path=dir.path().join("sync.sqlite");
        let (manga,chapter,peer_chapter);
        {
            let mut s=NativeReaderState::open(&path).unwrap();admit(&s);
            (manga,chapter)=seed(&mut s,SRC);peer_chapter=seed(&mut s,PEER).1;
            s.db.execute("UPDATE chapter SET page_count=6,last_page=2,last_read_at=10000,progress_manifest=?2 WHERE id=?1",params![chapter,[7u8;32].as_slice()]).unwrap();
            s.db.execute("INSERT INTO download(chapter_id,queue_order,state,tries,lease,receipt,total_pages,completed_pages,manifest_digest) VALUES(?1,1,4,0,'held','fixture-receipt',6,6,?2)",params![chapter,[7u8;32].as_slice()]).unwrap();
            let pair=Pairing{base:"https://fixture.invalid".into(),token:"authored-private-fixture".into(),device:"a".repeat(32)};
            let sealed=seal(&pair).unwrap();
            assert!(!sealed.windows(pair.token.len()).any(|x|x==pair.token.as_bytes()));
            s.db.execute("INSERT INTO reader_device_sync(id,sealed_pairing,cursor,baseline,last_sync) VALUES(1,?1,'0',?2,NULL)",
                params![sealed,serde_json::to_vec(&Baseline::default()).unwrap()]).unwrap();
            let before=local(&s.db).unwrap();let state=load(&s.db).unwrap().unwrap();
            assert_eq!(state.pairing.token,pair.token);
            let wire=codec::encode_library(&[remote(SRC,3,false,20000),remote(PEER,0,true,21000)]).unwrap();
            let incoming=codec::decode_library(&wire).unwrap();
            let outgoing=upload(&before,&incoming,&state.baseline,22000).unwrap();
            assert!(outgoing.len()>0); // exact existing remote versions, no private fields
            assert!(!codec::upload_has_numeric_page(&outgoing).unwrap());
            let result=apply(&mut s,&state,&before,&incoming,7,23000,1).unwrap();
            assert_eq!(result["unverifiedPageOffsets"],1);
            let (page,digest,title):(i64,Vec<u8>,String)=s.db.query_row("SELECT c.last_page,c.progress_manifest,m.title FROM chapter c JOIN manga m ON m.id=c.manga_id WHERE c.id=?1",[chapter],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).unwrap();
            assert_eq!(page,2);assert_eq!(digest,[7u8;32]);assert_eq!(title,"Original local title");
            assert!(s.db.query_row("SELECT is_read FROM chapter WHERE id=?1",[peer_chapter],|r|r.get::<_,bool>(0)).unwrap());
            assert_eq!(s.db.query_row("SELECT remote_page FROM reader_sync_pending_page WHERE chapter_id=?1",[chapter],|r|r.get::<_,i64>(0)).unwrap(),3);
            assert_eq!(load(&s.db).unwrap().unwrap().cursor,7);
            assert_eq!(load(&s.db).unwrap().unwrap().baseline,state.baseline); // unsatisfied delta not acknowledged
            assert!(apply(&mut s,&state,&before,&incoming,8,24000,0).is_err()); // stale local cursor
        }
        let mut s=NativeReaderState::open(&path).unwrap();
        assert_eq!(load(&s.db).unwrap().unwrap().cursor,7);
        assert!(s.db.query_row("SELECT in_library FROM manga WHERE id=?1",[manga],|r|r.get::<_,bool>(0)).unwrap());
        assert_eq!(s.db.query_row("SELECT count(*) FROM download WHERE chapter_id=?1 AND state=4",[chapter],|r|r.get::<_,i64>(0)).unwrap(),1);
        let before=local(&s.db).unwrap();let old=load(&s.db).unwrap().unwrap();
        let wire=codec::encode_library(&[remote(SRC,4,false,25000)]).unwrap();let incoming=codec::decode_library(&wire).unwrap();
        s.db.execute_batch("CREATE TEMP TRIGGER fail_sync_cursor BEFORE UPDATE ON reader_device_sync BEGIN SELECT RAISE(ABORT,'authored atomic sync failure'); END;").unwrap();
        assert!(apply(&mut s,&old,&before,&incoming,9,26000,0).is_err());
        assert_eq!(s.db.query_row("SELECT remote_page FROM reader_sync_pending_page WHERE chapter_id=?1",[chapter],|r|r.get::<_,i64>(0)).unwrap(),3);
        assert_eq!(load(&s.db).unwrap().unwrap().cursor,7);
    }
}
