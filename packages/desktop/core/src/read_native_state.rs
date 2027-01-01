//! Experimental native-owned Reader metadata. No legacy database is opened here.
//! The caller supplies its private profile path and validated host manifests.
use rusqlite::{params, Connection, OptionalExtension, Row, TransactionBehavior};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{path::Path, time::{Duration, SystemTime, UNIX_EPOCH}};

type Result<T> = std::result::Result<T, &'static str>;
const MAX_ROWS: usize = 2000;
const MAX_PAGES: usize = 2000;
const APP_ID: i32 = 0x54535547;
#[path = "read_native_offline.rs"]
pub mod offline;
#[cfg(all(windows,feature="native-reader-experiment"))]
#[path = "read_native_registry.rs"]
pub mod registry;
#[cfg(all(windows,feature="native-reader-experiment"))]
#[path = "read_native_mihon_import.rs"]
mod mihon_import;
#[cfg(all(windows,feature="native-reader-experiment"))]
pub(crate) use mihon_import::NativeMihonImportReview;
#[path = "read_native_updates.rs"]
pub(crate) mod updates;
#[cfg(all(windows,feature="native-reader"))]
#[path = "read_native_tracker.rs"]
mod tracker;
#[path = "read_native_storage.rs"]
pub(crate) mod storage;
#[cfg(all(windows,feature="native-reader"))]
#[path="read_native_sync.rs"]
mod device_sync;
const SCHEMA: &str = "
CREATE TABLE manga(
 id INTEGER PRIMARY KEY AUTOINCREMENT CHECK(id BETWEEN 1 AND 2147483647),
 source TEXT NOT NULL, locator TEXT NOT NULL, title TEXT NOT NULL, host_snapshot TEXT NOT NULL,
 author TEXT NOT NULL, artist TEXT NOT NULL, description TEXT NOT NULL,
 genre TEXT NOT NULL, in_library INTEGER NOT NULL DEFAULT 0 CHECK(in_library IN(0,1)),
 UNIQUE(source,locator)) STRICT;
CREATE TABLE chapter(
 id INTEGER PRIMARY KEY AUTOINCREMENT CHECK(id BETWEEN 1 AND 2147483647),
 manga_id INTEGER NOT NULL REFERENCES manga(id), locator TEXT NOT NULL, host_snapshot TEXT NOT NULL,
 name TEXT NOT NULL, number REAL, source_order INTEGER NOT NULL, scanlator TEXT,
 page_count INTEGER CHECK(page_count BETWEEN 1 AND 2000),
 last_page INTEGER NOT NULL DEFAULT 0 CHECK(last_page BETWEEN 0 AND 1999),
 is_read INTEGER NOT NULL DEFAULT 0 CHECK(is_read IN(0,1)),
 bookmarked INTEGER NOT NULL DEFAULT 0 CHECK(bookmarked IN(0,1)),
 last_read_at INTEGER NOT NULL DEFAULT 0 CHECK(last_read_at >= 0),
 progress_manifest BLOB CHECK(progress_manifest IS NULL OR length(progress_manifest)=32),
 UNIQUE(manga_id,locator), CHECK(page_count IS NULL OR last_page < page_count)) STRICT;
CREATE INDEX chapter_manga_order ON chapter(manga_id,source_order,id);
CREATE INDEX chapter_history ON chapter(last_read_at,id);
CREATE TABLE category(
 id INTEGER PRIMARY KEY AUTOINCREMENT CHECK(id BETWEEN 1 AND 2147483647),
 name TEXT NOT NULL UNIQUE COLLATE NOCASE) STRICT;
CREATE TABLE category_manga(
 manga_id INTEGER NOT NULL REFERENCES manga(id),
 category_id INTEGER NOT NULL REFERENCES category(id) ON DELETE CASCADE,
 PRIMARY KEY(manga_id,category_id)) STRICT;
CREATE TABLE download(
 chapter_id INTEGER PRIMARY KEY REFERENCES chapter(id),
 queue_order INTEGER NOT NULL UNIQUE,
 state INTEGER NOT NULL CHECK(state BETWEEN 0 AND 4),
 tries INTEGER NOT NULL DEFAULT 0 CHECK(tries BETWEEN 0 AND 2147483647),
 lease TEXT, receipt TEXT,
 total_pages INTEGER CHECK(total_pages BETWEEN 1 AND 2000),
 completed_pages INTEGER NOT NULL DEFAULT 0 CHECK(completed_pages BETWEEN 0 AND 2000),
 manifest_digest BLOB CHECK(manifest_digest IS NULL OR length(manifest_digest)=32),
 CHECK((total_pages IS NULL AND completed_pages=0 AND manifest_digest IS NULL) OR
       (total_pages IS NOT NULL AND completed_pages<=total_pages AND manifest_digest IS NOT NULL)),
 CHECK(state NOT IN (1,3,4) OR lease IS NOT NULL),
 CHECK(state NOT IN (3,4) OR receipt IS NOT NULL)) STRICT;
CREATE TABLE download_cleanup_intent(
 chapter_id INTEGER PRIMARY KEY REFERENCES download(chapter_id) ON DELETE CASCADE,
 lease TEXT NOT NULL, receipt_sha TEXT NOT NULL CHECK(length(receipt_sha)=64)) STRICT;
CREATE TABLE local_asset(
 manga_id INTEGER PRIMARY KEY REFERENCES manga(id), chapter_id INTEGER NOT NULL UNIQUE REFERENCES chapter(id),
 original_sha256 TEXT NOT NULL UNIQUE, original_bytes INTEGER NOT NULL CHECK(original_bytes>0)) STRICT;
CREATE TABLE extension_repo(
 index_url TEXT PRIMARY KEY, direct_url TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
 signer TEXT, approved_signer TEXT, digest TEXT NOT NULL, registered INTEGER NOT NULL CHECK(registered IN(0,1)),
 legacy INTEGER NOT NULL CHECK(legacy IN(0,1)), suggested_index TEXT) STRICT;
CREATE TABLE extension_offer(repo TEXT NOT NULL REFERENCES extension_repo(index_url),package TEXT NOT NULL, metadata TEXT NOT NULL,
 PRIMARY KEY(repo,package)) STRICT;
CREATE INDEX extension_offer_package ON extension_offer(package);
CREATE TABLE extension_active(package TEXT PRIMARY KEY,repo TEXT NOT NULL REFERENCES extension_repo(index_url),
 signer TEXT NOT NULL,version TEXT NOT NULL,code INTEGER NOT NULL CHECK(code>0),sha TEXT NOT NULL,
 library TEXT NOT NULL,jar_url TEXT NOT NULL,entrypoint TEXT NOT NULL,metadata TEXT NOT NULL,
 installed INTEGER NOT NULL DEFAULT 1 CHECK(installed IN(0,1))) STRICT;
CREATE TABLE extension_source(id TEXT PRIMARY KEY,package TEXT NOT NULL REFERENCES extension_active(package)) STRICT;
CREATE TABLE extension_source_policy(
 source_id TEXT PRIMARY KEY REFERENCES extension_source(id),
 package TEXT NOT NULL REFERENCES extension_active(package),version_code INTEGER NOT NULL CHECK(version_code>0),
 jar_sha BLOB NOT NULL CHECK(length(jar_sha)=32),catalog_sha BLOB NOT NULL CHECK(length(catalog_sha)=32),
 metadata_origins TEXT NOT NULL,media_origins TEXT NOT NULL,
 capabilities INTEGER NOT NULL CHECK(capabilities BETWEEN 1 AND 31)) STRICT;
CREATE TABLE extension_source_media_origin(
 source_id TEXT NOT NULL REFERENCES extension_source(id),origin TEXT NOT NULL,
 package TEXT NOT NULL REFERENCES extension_active(package),version_code INTEGER NOT NULL CHECK(version_code>0),
 jar_sha BLOB NOT NULL CHECK(length(jar_sha)=32),catalog_sha BLOB NOT NULL CHECK(length(catalog_sha)=32),
 PRIMARY KEY(source_id,origin)) STRICT;
CREATE TABLE reader_update_member(
 manga_id INTEGER PRIMARY KEY REFERENCES manga(id) ON DELETE CASCADE,
 suppress_next INTEGER NOT NULL CHECK(suppress_next IN(0,1))) STRICT;
CREATE TABLE reader_update_known(
 manga_id INTEGER NOT NULL REFERENCES reader_update_member(manga_id) ON DELETE CASCADE,
 identity TEXT NOT NULL CHECK(length(identity)=64),
 chapter_id INTEGER NOT NULL UNIQUE REFERENCES chapter(id) ON DELETE CASCADE,
 pending INTEGER NOT NULL CHECK(pending IN(0,1)),
 discovered_at INTEGER NOT NULL CHECK(discovered_at>=0),
 PRIMARY KEY(manga_id,identity), CHECK(pending=0 OR discovered_at>0)) STRICT;
CREATE INDEX reader_update_pending ON reader_update_known(pending,discovered_at,chapter_id);
CREATE TABLE reader_device_sync(
 id INTEGER PRIMARY KEY CHECK(id=1),sealed_pairing BLOB NOT NULL,
 cursor TEXT NOT NULL,baseline BLOB NOT NULL,last_sync INTEGER) STRICT;
CREATE TABLE reader_sync_pending_page(
 pairing_id TEXT NOT NULL,chapter_id INTEGER NOT NULL REFERENCES chapter(id),
 remote_page INTEGER NOT NULL CHECK(remote_page BETWEEN 1 AND 2147483647),
 remote_at INTEGER NOT NULL CHECK(remote_at>=0),PRIMARY KEY(chapter_id)) STRICT;
CREATE TABLE native_tracker_record(
 id INTEGER PRIMARY KEY AUTOINCREMENT CHECK(id BETWEEN 1 AND 2147483647),
 manga_id INTEGER NOT NULL REFERENCES manga(id),provider INTEGER NOT NULL CHECK(provider IN(1,2)),
 account_id INTEGER NOT NULL CHECK(account_id BETWEEN 1 AND 2147483647),
 manga_identity BLOB NOT NULL CHECK(length(manga_identity)=32),remote_id INTEGER NOT NULL CHECK(remote_id BETWEEN 1 AND 2147483647),
 remote_title TEXT NOT NULL,remote_progress INTEGER NOT NULL CHECK(remote_progress BETWEEN 0 AND 1000000),
 total_chapters INTEGER CHECK(total_chapters BETWEEN 1 AND 1000000),UNIQUE(manga_id,provider)) STRICT;
CREATE TABLE download_control(id INTEGER PRIMARY KEY CHECK(id=1),paused INTEGER NOT NULL CHECK(paused IN (0,1))) STRICT;
INSERT INTO download_control(id,paused) VALUES(1,0);
PRAGMA application_id=1414747463; PRAGMA user_version=1;";

#[derive(Debug)]
pub struct MangaInput<'a> {
    pub source: &'a str, pub locator: &'a str, pub title: &'a str,
    pub author: &'a str, pub artist: &'a str, pub description: &'a str,
    pub genres: &'a [&'a str], pub raw: Value,
}
#[derive(Debug)]
pub struct ChapterInput<'a> {
    pub locator: &'a str, pub name: &'a str, pub number: Option<f64>,
    pub source_order: i32, pub scanlator: Option<&'a str>, pub raw: Value,
}
/// Only the native transport constructs this after resolving the exact selected chapter.
pub struct ChapterManifest<'a> {
    pub source: &'a str, pub manga_locator: &'a str, pub chapter_locator: &'a str,
    pub pages: usize, pub digest: [u8;32],
}
struct Session { id: i32, token: String, pages: usize, digest: [u8;32], verified: std::collections::BTreeSet<usize> }
pub struct NativeReaderState { db: Connection, session: Option<Session>, _profile_lock: storage::ProfileLock,
    private:bool, download_root:Option<storage::RootPin>, cover_supported:bool, instance:[u8;16], download_worker_claimed:bool }
#[derive(Debug)]
pub struct HostMangaTarget {pub source:String,pub locator:String,pub raw:Value}
#[derive(Debug)]
pub struct HostChapterTarget {pub source:String,pub manga_locator:String,pub chapter_locator:String,pub raw:Value}

fn db<T>(r: rusqlite::Result<T>) -> Result<T> {
    r.map_err(|_| "Reader metadata storage failed.")
}
fn valid_text(s: &str, max: usize, empty: bool) -> bool {
    (empty || !s.is_empty()) && s.len() <= max && !s.chars().any(|c| c == '\0' || (c.is_control() && c != '\n'))
}
fn locator(s: &str) -> bool { valid_text(s,4096,false) && !s.chars().any(char::is_control) }
fn host_snapshot(raw:&Value,loc:&str,label:&str,label_key:&str)->Result<String>{
    if !raw.is_object()||raw["url"].as_str()!=Some(loc)||raw[label_key].as_str()!=Some(label){
        return Err("Invalid Reader host identity.");
    }
    let text=serde_json::to_string(raw).map_err(|_|"Invalid Reader host metadata.")?;
    if text.len()>48*1024{return Err("Reader host item exceeded its request size limit.");}
    Ok(text)
}
fn stored_snapshot(text:&str,loc:&str)->Result<Value>{
    if text.len()>48*1024{return Err("Invalid stored Reader host metadata.");}
    let raw:Value=serde_json::from_str(text).map_err(|_|"Invalid stored Reader host metadata.")?;
    if !raw.is_object()||raw["url"].as_str()!=Some(loc){return Err("Stored Reader host identity changed.");}
    Ok(raw)
}
fn source(s: &str) -> bool { s.parse::<i64>().is_ok_and(|n| n != 0 && n.to_string() == s) }
fn identity(domain: &str, first: &str, second: &str) -> String {
    // Same length-prefixed key as existing portable Reader backup identity.
    let mut hash=Sha256::new();
    for p in [domain, first, second] { hash.update((p.len() as u64).to_be_bytes()); hash.update(p.as_bytes()); }
    hash.finalize().iter().map(|b|format!("{b:02x}")).collect()
}
fn schema(conn:&Connection)->Result<Vec<(String,String,String,Option<String>)>> {
    let mut q=db(conn.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name"))?;
    let rows=db(q.query_map([],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))))?;
    db(rows.collect())
}
fn millis() -> Result<i64> {
    let v=SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_|"Invalid clock.")?.as_millis();
    i64::try_from(v).map_err(|_|"Invalid clock.")
}
fn chapter_row(r: &Row<'_>) -> rusqlite::Result<Value> {
    Ok(json!({"id":r.get::<_,i32>(0)?,"mangaId":r.get::<_,i32>(1)?,
        "name":r.get::<_,String>(2)?,"chapterNumber":r.get::<_,Option<f64>>(3)?,
        "sourceOrder":r.get::<_,i32>(4)?,"scanlator":r.get::<_,Option<String>>(5)?,
        "pageCount":r.get::<_,Option<i32>>(6)?.unwrap_or(-1),
        "lastPageRead":r.get::<_,i32>(7)?,"isRead":r.get::<_,bool>(8)?,
        "isBookmarked":r.get::<_,bool>(9)?,"lastReadAt":r.get::<_,i64>(10)?.to_string(),
        "isDownloaded":r.get::<_,bool>(11)?}))
}
const CHAPTER: &str="id,manga_id,name,number,source_order,scanlator,page_count,last_page,is_read,bookmarked,last_read_at,EXISTS(SELECT 1 FROM download WHERE chapter_id=chapter.id AND state=4)";

impl NativeReaderState {
    pub fn open(path:&Path)->Result<Self> {Self::open_impl(path,false)}
    #[cfg(all(windows,feature="native-reader-experiment"))]
    pub(crate) fn open_private(path:&Path,downloads:storage::RootPin)->Result<Self>{
        let mut state=Self::open_impl(path,true)?;state.download_root=Some(downloads);Ok(state)
    }
    fn open_impl(path:&Path,private:bool)->Result<Self> {
        let mut profile_lock=storage::ProfileLock::acquire(path,private)?;
        use rusqlite::OpenFlags;
        let mut conn=db(Connection::open_with_flags(path,OpenFlags::SQLITE_OPEN_CREATE|OpenFlags::SQLITE_OPEN_READ_WRITE|OpenFlags::SQLITE_OPEN_NOFOLLOW|OpenFlags::SQLITE_OPEN_NO_MUTEX))?;
        profile_lock.bind_db(path)?;
        db(conn.busy_timeout(Duration::from_secs(3)))?;
        db(conn.execute_batch("PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF;"))?;
        let version:i64=db(conn.query_row("PRAGMA user_version",[],|r|r.get(0)))?;
        let app_id:i32=db(conn.query_row("PRAGMA application_id",[],|r|r.get(0)))?;
        if version==0 && app_id==0 {
            let tx=db(conn.transaction_with_behavior(TransactionBehavior::Immediate))?;
            let tables:i64=db(tx.query_row("SELECT count(*) FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'",[],|r|r.get(0)))?;
            if tables!=0 { return Err("Unrecognized Reader metadata database."); }
            db(tx.execute_batch(SCHEMA))?;
            db(tx.commit())?;
        } else if version!=1 || app_id!=APP_ID { return Err("Unsupported Reader metadata version."); }
        // Exact schema admission, including all indexes and absence of unexpected triggers.
        let expected=db(Connection::open_in_memory())?;
        db(expected.execute_batch(SCHEMA))?;
        if schema(&conn)?!=schema(&expected)? { return Err("Unrecognized Reader metadata database."); }
        // Resume durable chapter queue after process restart. Partial stage bytes
        // are never reused; a complete ready receipt remains independently recoverable.
        db(conn.execute("UPDATE download SET state=0,lease=NULL,receipt=NULL,total_pages=NULL,completed_pages=0,manifest_digest=NULL WHERE state=1",[]))?;
        let mut instance=[0u8;16];getrandom::fill(&mut instance).map_err(|_|"Could not create Reader instance.")?;
        Ok(Self{db:conn,session:None,_profile_lock:profile_lock,private,download_root:None,cover_supported:false,instance,download_worker_claimed:false})
    }

    /// Native authenticated host generation only, never a renderer preference.
    pub fn set_cover_capability(&mut self,supported:bool){self.cover_supported=supported;}
    fn pinned_download_root(&self,root:&Path)->Result<storage::RootPin>{
        if self.private&&self.download_root.as_ref().is_none_or(|p|p.path()!=root){
            return Err("Reader download directory does not match the private profile.");
        }
        storage::pin_root(root)
    }
    /// The host has no authority over library flags or progress. Refresh only metadata.
    pub fn upsert_manga(&mut self, m:MangaInput<'_>)->Result<i32> {
        let id=self.upsert_mangas(m.source,std::slice::from_ref(&m))?[0];Ok(id)
    }
    pub fn upsert_mangas(&mut self,owner_source:&str, manga:&[MangaInput<'_>])->Result<Vec<i32>> {
        if !source(owner_source)||manga.len()>256 {return Err("Invalid Reader catalogue metadata.");}
        let mut seen=std::collections::BTreeSet::new();
        let mut snapshots=Vec::with_capacity(manga.len());
        for m in manga {
            if m.source!=owner_source||!locator(m.locator)||!seen.insert(m.locator)||!valid_text(m.title,4096,false)
                ||!valid_text(m.author,4096,true)||!valid_text(m.artist,4096,true)
                ||!valid_text(m.description,32768,true)||m.genres.len()>128
                ||m.genres.iter().any(|g|!valid_text(g,512,false)) {
                return Err("Invalid Reader manga metadata.");
            }
            snapshots.push((host_snapshot(&m.raw,m.locator,m.title,"title")?,
                serde_json::to_string(m.genres).map_err(|_|"Invalid Reader genre metadata.")?));
        }
        let tx=db(self.db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        let mut ids=Vec::with_capacity(manga.len());
        for (m,(snapshot,genres)) in manga.iter().zip(snapshots) {
            ids.push(db(tx.query_row("INSERT INTO manga(source,locator,title,author,artist,description,genre,host_snapshot)
                VALUES(?1,?2,?3,?4,?5,?6,?7,?8)
                ON CONFLICT(source,locator) DO UPDATE SET title=excluded.title,
                author=CASE WHEN excluded.author='' THEN manga.author ELSE excluded.author END,
                artist=CASE WHEN excluded.artist='' THEN manga.artist ELSE excluded.artist END,
                description=CASE WHEN excluded.description='' THEN manga.description ELSE excluded.description END,
                genre=CASE WHEN excluded.genre='[]' THEN manga.genre ELSE excluded.genre END,
                host_snapshot=excluded.host_snapshot RETURNING id",
                params![m.source,m.locator,m.title,m.author,m.artist,m.description,genres,snapshot],|r|r.get(0)))?);
        }
        db(tx.commit())?;Ok(ids)
    }
    pub fn manga_target(&self,id:i32)->Result<HostMangaTarget>{
        let (source,locator,text):(String,String,String)=db(self.db.query_row("SELECT source,locator,host_snapshot FROM manga WHERE id=?1",[id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))))?;
        if !self::source(&source)||!self::locator(&locator){return Err("Stored Reader manga identity is invalid.");}
        let raw=stored_snapshot(&text,&locator)?;Ok(HostMangaTarget{source,locator,raw})
    }
    #[cfg(all(windows,feature="native-reader"))]
    pub(crate) fn chapter_manga_id(&self,id:i32)->Result<i32>{
        if id<=0{return Err("Invalid Reader chapter identifier.");}
        db(self.db.query_row("SELECT manga_id FROM chapter WHERE id=?1",[id],|r|r.get(0)))
    }
    pub fn chapter_target(&self,id:i32)->Result<HostChapterTarget>{
        let (source,manga_locator,chapter_locator,text):(String,String,String,String)=db(self.db.query_row("SELECT m.source,m.locator,c.locator,c.host_snapshot FROM chapter c JOIN manga m ON c.manga_id=m.id WHERE c.id=?1",[id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))))?;
        if !self::source(&source)||!locator(&manga_locator)||!locator(&chapter_locator){return Err("Stored Reader chapter identity is invalid.");}
        let raw=stored_snapshot(&text,&chapter_locator)?;Ok(HostChapterTarget{source,manga_locator,chapter_locator,raw})
    }
    pub fn catalogue(&self,owner_source:&str,ids:&[i32],has_next_page:bool)->Result<Value>{
        if !source(owner_source)||ids.len()>256 {return Err("Invalid Reader catalogue.");}
        let mut seen=std::collections::BTreeSet::new();let mut rows=Vec::with_capacity(ids.len());
        for id in ids {
            let row=self.manga(*id)?;
            if row["sourceId"]!=owner_source||!seen.insert(id){return Err("Reader catalogue identity changed.");}
            rows.push(row);
        }
        Ok(json!({"mangas":rows,"hasNextPage":has_next_page}))
    }
    pub fn upsert_chapters(&mut self, manga:i32, owner_source:&str, manga_locator:&str, chapters:&[ChapterInput<'_>])->Result<Vec<i32>> {
        self.upsert_chapters_inner(manga,owner_source,manga_locator,chapters,false)
    }
    /// Only actual complete native source Details refreshes call this method.
    /// Upsert and discovery bookkeeping succeed or roll back together.
    pub(crate) fn upsert_chapters_observed(&mut self,manga:i32,owner_source:&str,manga_locator:&str,chapters:&[ChapterInput<'_>])->Result<Vec<i32>>{
        self.upsert_chapters_inner(manga,owner_source,manga_locator,chapters,true)
    }
    fn upsert_chapters_inner(&mut self,manga:i32,owner_source:&str,manga_locator:&str,chapters:&[ChapterInput<'_>],observe:bool)->Result<Vec<i32>> {
        if manga<=0 || !source(owner_source) || !locator(manga_locator) || chapters.len()>MAX_ROWS || chapters.iter().any(|c| !locator(c.locator)
            ||!valid_text(c.name,4096,false)||c.scanlator.is_some_and(|s|!valid_text(s,4096,true))
            ||c.number.is_some_and(|n|!n.is_finite())) { return Err("Invalid Reader chapter metadata."); }
        let mut seen=std::collections::BTreeSet::new();
        if chapters.iter().any(|c|!seen.insert(c.locator)) { return Err("Duplicate Reader chapter locator."); }
        let tx=db(self.db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        let existing:bool=db(tx.query_row("SELECT EXISTS(SELECT 1 FROM manga WHERE id=?1 AND source=?2 AND locator=?3)",params![manga,owner_source,manga_locator],|r|r.get(0)))?;
        if !existing { return Err("Unknown Reader manga."); }
        let mut ids=Vec::with_capacity(chapters.len());
        for c in chapters {
            let snapshot=host_snapshot(&c.raw,c.locator,c.name,"name")?;
            ids.push(db(tx.query_row("INSERT INTO chapter(manga_id,locator,name,number,source_order,scanlator,host_snapshot)
                VALUES(?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(manga_id,locator) DO UPDATE SET
                name=excluded.name,number=coalesce(excluded.number,chapter.number),source_order=excluded.source_order,scanlator=coalesce(excluded.scanlator,chapter.scanlator),
                host_snapshot=excluded.host_snapshot RETURNING id",
                params![manga,c.locator,c.name,c.number,c.source_order,c.scanlator,snapshot],|r|r.get(0)))?);
        }
        if observe{updates::record_refresh(&tx,manga,&ids)?;}
        db(tx.commit())?;
        Ok(ids)
    }
    fn chapter(&self,id:i32)->Result<Value> {
        db(self.db.query_row(&format!("SELECT {CHAPTER} FROM chapter WHERE id=?1"),[id],chapter_row))
    }
    fn collect(&self,sql:&str,bind:impl rusqlite::Params)->Result<Vec<Value>> {
        let mut q=db(self.db.prepare(sql))?;
        let rows=db(q.query_map(bind,chapter_row))?;
        db(rows.collect())
    }
    fn manga(&self,id:i32)->Result<Value> {
        let (source,loc,title,author,artist,description,genre,library,snapshot):(String,String,String,String,String,String,String,bool,String)=db(
            self.db.query_row("SELECT source,locator,title,author,artist,description,genre,in_library,host_snapshot FROM manga WHERE id=?1",[id],
                |r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?,r.get(6)?,r.get(7)?,r.get(8)?))))?;
        let categories={
            let mut q=db(self.db.prepare("SELECT category_id FROM category_manga WHERE manga_id=?1 ORDER BY category_id"))?;
            let rows=db(q.query_map([id],|r|Ok(json!({"id":r.get::<_,i32>(0)?}))))?;
            db(rows.collect::<rusqlite::Result<Vec<_>>>())?
        };
        let latest=db(self.db.query_row(&format!("SELECT {CHAPTER} FROM chapter WHERE manga_id=?1 AND last_read_at>0 ORDER BY last_read_at DESC,id DESC LIMIT 1"),[id],chapter_row).optional())?;
        let unread:i64=db(self.db.query_row("SELECT count(*) FROM chapter WHERE manga_id=?1 AND is_read=0",[id],|r|r.get(0)))?;
        let genre:Value=serde_json::from_str(&genre).map_err(|_|"Invalid stored Reader genre metadata.")?;
        let local_cover=source=="0"&&self.is_local_manga(id)?;
        // Native typed Scancore provenance is persisted with the existing raw
        // snapshot. Reuse this selected row; no per-cover DB query or generic
        // numeric cache for revoked/stale Scancore metadata.
        let raw=if self.cover_supported||snapshot.contains("\"nativeEngine\":\"scancore\""){Some(stored_snapshot(&snapshot,&loc)?)}else{None};
        let scancore=source!="0"&&raw.as_ref().is_some_and(|v|v["nativeEngine"]=="scancore");
        let thumbnail=if !scancore&&(local_cover||(self.cover_supported&&raw.as_ref().is_some_and(|v|v["thumbnailUrl"].as_str().is_some_and(locator)))){
            Some(format!("native-cover:{id}"))
        }else{None};
        let mut result=json!({"id":id,"sourceId":source,"readerIdentity":identity("tsugi-manga-v1",&source,&loc),
            "title":title,"author":author,"artist":artist,"description":description,"genre":genre,
            "thumbnailUrl":thumbnail,"inLibrary":library,"unreadCount":unread,"categories":{"nodes":categories},
            "lastReadChapter":latest});
        if scancore{result["scancoreCover"]=Value::Null;}
        Ok(result)
    }
    /// Reviewed portable progress merge: exact identity and current snapshot,
    /// never import a partial offset whose originating page manifest is unknown.
    pub fn restore_manga_progress(&mut self,id:i32,identity:&str,changes:&[crate::bridge::MangaProgressPatch])->Result<Value>{
        if self.session.is_some(){return Err("Close the current Reader chapter before restoring progress.")}
        let snap=self.backup_manga(id)?;
        let groups=crate::read_runtime::reviewed_progress_groups(&snap,identity,changes)?;
        let tx=db(self.db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        let mut confirmed=0usize;let mut skipped=0usize;
        for ((read,bookmark,page),ids) in groups {
            for cid in ids{
                if page.is_some(){skipped+=1;}
                if read||bookmark{
                    if db(tx.execute("UPDATE chapter SET is_read=CASE WHEN ?3 THEN 1 ELSE is_read END,bookmarked=CASE WHEN ?4 THEN 1 ELSE bookmarked END WHERE id=?1 AND manga_id=?2",params![cid,id,read,bookmark]))?!=1{return Err("Reading progress changed since the preview.")}
                    if read{updates::clear_read_update(&tx,cid)?;}
                    confirmed+=1;
                }
            }
        }
        db(tx.commit())?;
        Ok(json!({"confirmed":confirmed,"total":changes.len(),"complete":confirmed==changes.len()&&skipped==0,"skippedPartialPages":skipped,"nativeMetadataOnly":true}))
    }
    pub fn backup_manga(&self,id:i32)->Result<Value>{
        let row=self.manga(id)?;
        if row["inLibrary"]!=true{return Err("Manga is not in the local library.");}
        let identity=row["readerIdentity"].as_str().ok_or("Invalid Reader backup identity.")?;
        let title=row["title"].as_str().filter(|s|s.chars().count()<=500).ok_or("Invalid Reader backup title.")?;
        let categories={
            let mut q=db(self.db.prepare("SELECT c.name FROM category c JOIN category_manga m ON c.id=m.category_id WHERE m.manga_id=?1 ORDER BY c.name"))?;
            let rows=db(q.query_map([id],|r|r.get::<_,String>(0)))?;
            let mut categories=db(rows.collect::<rusqlite::Result<Vec<_>>>())?;
            categories.sort();categories.dedup();categories
        };
        let mut q=db(self.db.prepare("SELECT id,locator,name,is_read,bookmarked,last_page,page_count,last_read_at FROM chapter WHERE manga_id=?1 ORDER BY id LIMIT 10001"))?;
        let rows=db(q.query_map([id],|r|{
            let loc:String=r.get(1)?;
            Ok(json!({"id":r.get::<_,i32>(0)?,"identity":self::identity("tsugi-chapter-v1",identity,&loc),
                "name":r.get::<_,String>(2)?,"isRead":r.get::<_,bool>(3)?,"isBookmarked":r.get::<_,bool>(4)?,
                "lastPageRead":r.get::<_,i32>(5)?,"pageCount":r.get::<_,Option<i32>>(6)?.unwrap_or(0),
                "lastReadAt":r.get::<_,i64>(7)?.to_string()}))
        }))?;
        let chapters=db(rows.collect::<rusqlite::Result<Vec<_>>>())?;
        if chapters.len()>10000||chapters.iter().any(|c|c["name"].as_str().is_none_or(|s|s.chars().count()>500)){
            return Err("Reader backup chapter list exceeded its limit.");
        }
        Ok(json!({"id":id,"identity":identity,"sourceId":row["sourceId"],"title":title,"categories":categories,"chapters":chapters}))
    }
    pub fn cached_manga(&self,id:i32)->Result<Value> {
        let manga=self.manga(id)?;
        let chapters=self.collect(&format!("SELECT {CHAPTER} FROM chapter WHERE manga_id=?1 ORDER BY source_order DESC,id DESC LIMIT 20001"),[id])?;
        if chapters.len()>20000 {return Err("Reader chapter list exceeded its supported limit.");}
        Ok(json!({"manga":manga,"chapters":chapters}))
    }
    pub fn library_page(&self,offset:u32)->Result<Value> {
        if offset>100000 {return Err("Library offset exceeds supported limit.");}
        let mut q=db(self.db.prepare("SELECT id FROM manga WHERE in_library=1 ORDER BY id LIMIT 100 OFFSET ?1"))?;
        let rows=db(q.query_map([offset],|r|r.get::<_,i32>(0)))?;
        let ids=db(rows.collect::<rusqlite::Result<Vec<_>>>())?;
        let nodes=ids.into_iter().map(|id|self.manga(id)).collect::<Result<Vec<_>>>()?;
        let total:i64=db(self.db.query_row("SELECT count(*) FROM manga WHERE in_library=1",[],|r|r.get(0)))?;
        Ok(json!({"nodes":nodes,"totalCount":total}))
    }
    pub fn history(&self)->Result<Value> {
        let mut rows=self.collect(&format!("SELECT {CHAPTER} FROM chapter WHERE last_read_at>0 ORDER BY last_read_at DESC,id DESC LIMIT 100"),[])?;
        for row in &mut rows {
            let id=row["mangaId"].as_i64().ok_or("Invalid stored manga identifier.")? as i32;
            row["manga"]=self.manga(id)?;
        }
        let count:i64=db(self.db.query_row("SELECT count(*) FROM chapter WHERE last_read_at>0",[],|r|r.get(0)))?;
        Ok(json!({"nodes":rows,"totalCount":count}))
    }
    pub fn set_library(&mut self,id:i32,in_library:bool)->Result<Value> {
        let tx=db(self.db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        let previous:bool=db(tx.query_row("SELECT in_library FROM manga WHERE id=?1",[id],|r|r.get(0)))?;
        if db(tx.execute("UPDATE manga SET in_library=?2 WHERE id=?1",params![id,in_library]))?!=1 {
            return Err("Unknown Reader manga.");
        }
        updates::note_membership(&tx,id,previous,in_library)?;
        db(tx.commit())?;
        Ok(json!({"manga":self.manga(id)?}))
    }
    pub fn categories(&self)->Result<Value> {
        let mut q=db(self.db.prepare("SELECT id,name FROM category ORDER BY id LIMIT 100"))?;
        let rows=db(q.query_map([],|r|Ok(json!({"id":r.get::<_,i32>(0)?,"name":r.get::<_,String>(1)?,"order":r.get::<_,i32>(0)?}))))?;
        let nodes=db(rows.collect::<rusqlite::Result<Vec<_>>>())?;
        let count:i64=db(self.db.query_row("SELECT count(*) FROM category",[],|r|r.get(0)))?;
        Ok(json!({"nodes":nodes,"totalCount":count}))
    }
    pub fn save_category(&mut self,id:Option<i32>,name:&str)->Result<Value> {
        let name=name.trim();
        if !valid_text(name,320,false)||name.chars().count()>80||name.chars().any(char::is_control)
            ||name.eq_ignore_ascii_case("default")||id.is_some_and(|id|id<=0) {
            return Err("Invalid category name or identifier.");
        }
        let id:i32=if let Some(id)=id {db(self.db.query_row("UPDATE category SET name=?2 WHERE id=?1 RETURNING id",params![id,name],|r|r.get(0)))?}
        else {db(self.db.query_row("INSERT INTO category(name) SELECT ?1 WHERE (SELECT count(*) FROM category)<100 RETURNING id",[name],|r|r.get(0)))?};
        Ok(json!({"category":{"id":id,"name":name,"order":id}}))
    }
    pub fn delete_category(&mut self,id:i32)->Result<Value> {
        if id<=0||db(self.db.execute("DELETE FROM category WHERE id=?1",[id]))?!=1 {return Err("Unknown Reader category.");}
        Ok(json!({"category":{"id":id}}))
    }
    pub fn assign_category(&mut self,manga:i32,category:i32,assigned:bool)->Result<Value> {
        let tx=db(self.db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        let exists:bool=db(tx.query_row("SELECT EXISTS(SELECT 1 FROM manga WHERE id=?1) AND EXISTS(SELECT 1 FROM category WHERE id=?2)",params![manga,category],|r|r.get(0)))?;
        if !exists {return Err("Unknown Reader category or manga.");}
        if assigned {db(tx.execute("INSERT INTO category_manga(manga_id,category_id) VALUES(?1,?2) ON CONFLICT DO NOTHING",params![manga,category]))?;}
        else {db(tx.execute("DELETE FROM category_manga WHERE manga_id=?1 AND category_id=?2",params![manga,category]))?;}
        db(tx.commit())?;
        Ok(json!({"manga":self.manga(manga)?}))
    }
    /// The transport must first obtain the exact real page manifest for this chapter.
    pub fn open_chapter(&mut self,id:i32,manifest:ChapterManifest<'_>)->Result<Value> {
        self.open_manifest(id,manifest,false)
    }
    fn open_manifest(&mut self,id:i32,manifest:ChapterManifest<'_>,owned_local:bool)->Result<Value>{
        let manifest_pages=manifest.pages;
        if id<=0||(!source(manifest.source)&&!(owned_local&&manifest.source=="0"))||!locator(manifest.manga_locator)||!locator(manifest.chapter_locator)
            ||manifest_pages==0||manifest_pages>MAX_PAGES {return Err("Invalid Reader page manifest.");}
        let owns:bool=db(self.db.query_row("SELECT EXISTS(SELECT 1 FROM chapter c JOIN manga m ON c.manga_id=m.id
          WHERE c.id=?1 AND m.source=?2 AND m.locator=?3 AND c.locator=?4)",
          params![id,manifest.source,manifest.manga_locator,manifest.chapter_locator],|r|r.get(0)))?;
        if !owns {return Err("Reader manifest identity changed.");}
        let old=self.chapter(id)?;
        let prior:Option<Vec<u8>>=db(self.db.query_row("SELECT progress_manifest FROM chapter WHERE id=?1",[id],|r|r.get(0)))?;
        if prior.as_deref().is_some_and(|p|p!=manifest.digest.as_slice()) {return Err("Reader manifest changed. Saved progress was retained.");}
        if old["lastPageRead"].as_u64().unwrap_or(u64::MAX)>=manifest_pages as u64 {
            return Err("Saved Reader progress no longer matches the manifest.");
        }
        let mut nonce=[0u8;8];
        getrandom::fill(&mut nonce).map_err(|_|"Could not create Reader session.")?;
        let token=format!("chapter-{}",u64::from_ne_bytes(nonce).max(1));
        if db(self.db.execute("UPDATE chapter SET page_count=?2 WHERE id=?1",params![id,manifest_pages as i32]))?!=1 {return Err("Unknown Reader chapter.");}
        self.session=Some(Session{id,token:token.clone(),pages:manifest_pages,digest:manifest.digest,verified:Default::default()});
        Ok(json!({"id":id,"mangaId":old["mangaId"],"pageCount":manifest_pages,"session":token,
            "lastPageRead":old["lastPageRead"],"isRead":old["isRead"]}))
    }
    pub fn close_chapter(&mut self,id:i32,token:&str)->Result<Value> {
        if id<=0 || token.len()>28 || !token.starts_with("chapter-") {return Err("Invalid Reader session release.");}
        let closed=self.session.as_ref().is_some_and(|s|s.id==id&&s.token==token);
        if closed {self.session=None;}
        Ok(json!({"closed":closed}))
    }
    /// Called only by native transport after validated image bytes for the exact manifest slot.
    #[cfg(all(windows,feature="native-reader"))]
    pub(crate) fn verify_current_page(&self,id:i32,token:&str,digest:[u8;32],index:usize)->Result<()>{
        if self.session.as_ref().is_some_and(|s|s.id==id&&s.token==token&&s.digest==digest&&index<s.pages){Ok(())}
        else{Err("Reading session changed. Open the chapter again.")}
    }
    pub fn record_verified_page(&mut self,id:i32,token:&str,digest:[u8;32],index:usize)->Result<()> {
        let s=self.session.as_mut().filter(|s|s.id==id&&s.token==token&&s.digest==digest&&index<s.pages)
            .ok_or("Reading page does not match the current session.")?;
        s.verified.insert(index);
        Ok(())
    }
    pub fn save_progress(&mut self,id:i32,token:&str,digest:[u8;32],index:usize,finished:bool)->Result<Value> {
        let s=self.session.as_ref().filter(|s|s.id==id&&s.token==token&&s.digest==digest).ok_or("Reading session changed. Open the chapter again.")?;
        if index>=s.pages || !s.verified.contains(&index) || (finished&&index+1!=s.pages) {return Err("Invalid reading progress.");}
        let tx=db(self.db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        if db(tx.execute("UPDATE chapter SET last_page=?2,is_read=CASE WHEN ?3 THEN 1 ELSE is_read END,last_read_at=?4,progress_manifest=?5 WHERE id=?1",
            params![id,index as i32,finished,millis()?,digest.as_slice()]))?!=1 {return Err("Unknown Reader chapter.");}
        if finished{updates::clear_read_update(&tx,id)?;}
        db(tx.commit())?;
        Ok(json!({"chapter":self.chapter(id)?}))
    }
    pub fn chapter_flags(&mut self,ids:&[i32],read:Option<bool>,bookmark:Option<bool>)->Result<Value> {
        if ids.is_empty()||ids.len()>MAX_ROWS||ids.iter().any(|x|*x<=0)||(read.is_none()&&bookmark.is_none()) {
            return Err("Invalid chapter selection.");
        }
        let unique=ids.iter().copied().collect::<std::collections::BTreeSet<_>>();
        let mut rows=Vec::with_capacity(unique.len());
        let tx=db(self.db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        for id in unique {
            if db(tx.execute("UPDATE chapter SET is_read=coalesce(?2,is_read),bookmarked=coalesce(?3,bookmarked),
              last_page=CASE WHEN ?2=0 THEN 0 ELSE last_page END,progress_manifest=CASE WHEN ?2=0 THEN NULL ELSE progress_manifest END WHERE id=?1",params![id,read,bookmark]))?!=1 {
                return Err("Unknown Reader chapter.");
            }
            if read==Some(true){updates::clear_read_update(&tx,id)?;}
            rows.push(db(tx.query_row(&format!("SELECT {CHAPTER} FROM chapter WHERE id=?1"),[id],chapter_row))?);
        }
        db(tx.commit())?;
        Ok(json!({"chapters":rows}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn m<'a>(source:&'a str,locator:&'a str)->MangaInput<'a>{
        MangaInput{source,locator,title:"Same title",author:"Author",artist:"",description:"",genres:&["Action"],raw:json!({"url":locator,"title":"Same title","memo":{"native":"exact"}})}
    }
    fn ch<'a>(loc:&'a str,scanlator:&'a str,order:i32)->ChapterInput<'a>{
        ChapterInput{locator:loc,name:"Chapter 1",number:Some(1.0),source_order:order,scanlator:Some(scanlator),raw:json!({"url":loc,"name":"Chapter 1","scanlator":scanlator,"dateUpload":1,"memo":{"source":"exact"}})}
    }
    fn manifest<'a>(source:&'a str,loc:&'a str,pages:usize)->ChapterManifest<'a>{
        ChapterManifest{source,manga_locator:"/same",chapter_locator:loc,pages,digest:[11;32]}
    }
    pub(super) struct TestDir(std::path::PathBuf);
    impl TestDir {
        pub(super) fn new()->Self {
            let mut n=[0u8;16];getrandom::fill(&mut n).unwrap();
            let path=std::env::temp_dir().join(format!("tsugi-state-test-{}",u128::from_ne_bytes(n)));
            std::fs::create_dir(&path).unwrap();Self(path)
        }
        pub(super) fn path(&self)->&Path {&self.0}
    }
    impl Drop for TestDir {fn drop(&mut self){let _=std::fs::remove_dir_all(&self.0);}}
    #[test]
    fn scancore_cover_provenance_never_projects_generic_numeric_cache(){
        let dir=TestDir::new();let path=dir.path().join("reader-v1.sqlite");
        let mut s=NativeReaderState::open(&path).unwrap();
        let mut scoped=m("9007199254740995","/scancore");
        scoped.raw["nativeEngine"]=json!("scancore");scoped.raw["thumbnailUrl"]=json!("https://example.invalid/scoped.png");
        let id=s.upsert_manga(scoped).unwrap();s.set_cover_capability(true);
        let mut ordinary=m("9007199254740996","/ordinary");ordinary.raw["thumbnailUrl"]=json!("https://example.invalid/ordinary.png");
        let ordinary_id=s.upsert_manga(ordinary).unwrap();
        let row=s.cached_manga(id).unwrap()["manga"].clone();
        assert!(row["thumbnailUrl"].is_null()&&row.as_object().unwrap().contains_key("scancoreCover"));
        assert!(!row.to_string().contains("example.invalid"));
        let row=s.cached_manga(ordinary_id).unwrap()["manga"].clone();
        assert_eq!(row["thumbnailUrl"],format!("native-cover:{ordinary_id}"));assert!(row.get("scancoreCover").is_none());
        s.set_library(id,true).unwrap();s.set_cover_capability(false);
        let library=s.library_page(0).unwrap();
        assert!(library["nodes"][0]["thumbnailUrl"].is_null()&&library["nodes"][0].as_object().unwrap().contains_key("scancoreCover"));
        drop(s);let s=NativeReaderState::open(&path).unwrap();
        assert!(s.cached_manga(id).unwrap()["manga"].as_object().unwrap().contains_key("scancoreCover"));
    }
    #[test]
    fn exact_identity_restart_and_atomic_state(){
        let dir=TestDir::new();
        let path=dir.path().join("reader-v1.sqlite");
        let (a,b,aa,ab,ba,bb,token,identity_a);
        {
            let mut s=NativeReaderState::open(&path).unwrap();
            assert!(NativeReaderState::open(&path).is_err());
            a=s.upsert_manga(m("9007199254740995","/same")).unwrap();
            b=s.upsert_manga(m("9007199254740996","/same")).unwrap();
            assert_ne!(a,b);
            let mut covered=m("9007199254740995","/same");
            covered.raw["thumbnailUrl"]=json!("https://example.invalid/original-qa.png");
            s.upsert_manga(covered).unwrap();
            assert!(s.cached_manga(a).unwrap()["manga"]["thumbnailUrl"].is_null());
            s.set_cover_capability(true);
            assert_eq!(s.cached_manga(a).unwrap()["manga"]["thumbnailUrl"],format!("native-cover:{a}"));
            assert!(!s.cached_manga(a).unwrap().to_string().contains("example.invalid"));
            s.set_cover_capability(false);
            assert!(s.catalogue("9007199254740995",&[a,b],false).is_err());
            assert_eq!(s.catalogue("9007199254740995",&[a],true).unwrap()["mangas"][0]["id"],a);
            let mut bad=m("9007199254740995","/invalid");bad.raw["url"]=json!("/other");
            assert!(s.upsert_mangas("9007199254740995",&[m("9007199254740995","/atomic"),bad]).is_err());
            assert_eq!(a,s.upsert_manga(m("9007199254740995","/same")).unwrap());
            assert!(s.upsert_manga(m("09007199254740995","/same")).is_err());
            assert_ne!(a,s.upsert_manga(m("-9007199254740995","/same")).unwrap());
            assert!(s.upsert_manga(m("0","/same")).is_err());
            let ids=s.upsert_chapters(a,"9007199254740995","/same",&[ch("/a","Group A",1),ch("/b","Group B",2)]).unwrap();
            aa=ids[0];ab=ids[1];
            let ids=s.upsert_chapters(b,"9007199254740996","/same",&[ch("/a","Group A",1),ch("/b","Group B",2)]).unwrap();
            ba=ids[0];bb=ids[1];
            assert_eq!(std::collections::BTreeSet::from([aa,ab,ba,bb]).len(),4);
            assert!(s.upsert_chapters(a,"9007199254740995","/same",&[ch("/dup","A",1),ch("/dup","B",2)]).is_err());
            assert!(s.upsert_chapters(a,"9007199254740996","/same",&[ch("/wrong","A",1)]).is_err());
            assert!(s.upsert_chapters(i32::MAX,"9007199254740995","/same",&[ch("/new","A",1)]).is_err());
            assert_eq!(s.cached_manga(a).unwrap()["chapters"].as_array().unwrap().len(),2);
            for id in [a,b]{s.set_library(id,true).unwrap();}
            let cat=s.save_category(None,"Reading").unwrap()["category"]["id"].as_i64().unwrap() as i32;
            s.assign_category(a,cat,true).unwrap();
            assert_eq!(s.library_page(0).unwrap()["totalCount"],2);
            assert_eq!(s.cached_manga(a).unwrap()["manga"]["categories"]["nodes"][0]["id"],cat);
            assert_eq!(s.cached_manga(b).unwrap()["manga"]["categories"]["nodes"],json!([]));
            let x=s.cached_manga(a).unwrap();
            identity_a=x["manga"]["readerIdentity"].as_str().unwrap().to_string();
            assert_eq!(x["manga"]["sourceId"],"9007199254740995");
            assert!(x["manga"].get("url").is_none());
            assert_eq!(x["chapters"][0]["scanlator"],"Group B");
            assert_eq!(x["chapters"][0]["pageCount"],-1);
            assert!(s.open_chapter(aa,manifest("9007199254740996","/a",3)).is_err());
            assert!(s.open_chapter(aa,manifest("9007199254740995","/b",3)).is_err());
            let session=s.open_chapter(aa,manifest("9007199254740995","/a",3)).unwrap();
            token=session["session"].as_str().unwrap().to_string();
            assert_eq!(session["mangaId"],a);
            assert!(s.save_progress(ba,&token,[11;32],1,false).is_err());
            assert!(s.save_progress(aa,&token,[12;32],1,false).is_err());
            assert!(s.save_progress(aa,&token,[11;32],1,true).is_err());
            assert!(s.save_progress(aa,&token,[11;32],1,false).is_err());
            assert!(s.record_verified_page(aa,&token,[12;32],1).is_err());
            s.record_verified_page(aa,&token,[11;32],1).unwrap();
            s.save_progress(aa,&token,[11;32],1,false).unwrap();
            s.chapter_flags(&[aa],None,Some(true)).unwrap();
            assert!(s.chapter_flags(&[ab,i32::MAX],Some(true),None).is_err());
            assert_eq!(s.chapter(ab).unwrap()["isRead"],false);
            s.chapter_flags(&[bb],Some(true),Some(true)).unwrap();
            let backup=s.backup_manga(a).unwrap();
            assert_eq!(backup["sourceId"],"9007199254740995");
            assert_eq!(backup["chapters"][0]["lastPageRead"],1);
            assert_eq!(backup["chapters"][1]["pageCount"],0);
            assert_ne!(backup["chapters"][0]["identity"],backup["chapters"][1]["identity"]);
            assert!(!backup.to_string().contains("/same"));
            assert!(s.open_chapter(aa,manifest("9007199254740995","/a",1)).is_err()); // never clamp a partial page
            assert_eq!(s.upsert_chapters(a,"9007199254740995","/same",&[ch("/a","Group A refreshed",1)]).unwrap(),vec![aa]);
            let mut omitted=ch("/a","placeholder",1); omitted.scanlator=None;
            s.upsert_chapters(a,"9007199254740995","/same",&[omitted]).unwrap();
            assert_eq!(s.chapter(aa).unwrap()["scanlator"],"Group A refreshed");
            assert_eq!(s.chapter(aa).unwrap()["lastPageRead"],1);
            assert_eq!(s.chapter(aa).unwrap()["isBookmarked"],true);
            s.close_chapter(aa,"chapter-42").unwrap();
            s.save_progress(aa,&token,[11;32],1,false).unwrap(); // stale close is harmless
            assert_eq!(s.history().unwrap()["nodes"][0]["id"],aa);
        }
        let mut s=NativeReaderState::open(&path).unwrap();
        assert_eq!(s.cached_manga(a).unwrap()["manga"]["readerIdentity"],identity_a);
        assert_eq!(s.manga_target(a).unwrap().raw["memo"]["native"],"exact");
        assert_eq!(s.chapter_target(aa).unwrap().raw["memo"]["source"],"exact");
        assert_eq!(s.chapter_target(aa).unwrap().chapter_locator,"/a");
        assert!(s.cached_manga(a).unwrap()["manga"].get("host_snapshot").is_none());
        assert!(s.save_progress(aa,&token,[11;32],2,true).is_err()); // no session survives restart
        assert_eq!(s.chapter(aa).unwrap()["pageCount"],3);
        assert_eq!(s.chapter(aa).unwrap()["lastPageRead"],1);
        assert_eq!(s.chapter(aa).unwrap()["isBookmarked"],true);
        assert_eq!(s.chapter(aa).unwrap()["scanlator"],"Group A refreshed");
        assert_eq!(s.chapter(ab).unwrap()["pageCount"],-1);
        assert_eq!(s.chapter(ba).unwrap()["isRead"],false);
        assert_eq!(s.chapter(bb).unwrap()["isRead"],true);
        let mut changed=manifest("9007199254740995","/a",3);changed.digest=[22;32];
        assert!(s.open_chapter(aa,changed).is_err());
        assert_eq!(s.chapter(aa).unwrap()["lastPageRead"],1);
        let token2=s.open_chapter(aa,manifest("9007199254740995","/a",3)).unwrap()["session"].as_str().unwrap().to_string();
        assert_ne!(token,token2);
        s.record_verified_page(aa,&token2,[11;32],2).unwrap();
        s.save_progress(aa,&token2,[11;32],2,true).unwrap();
        assert_eq!(s.chapter(aa).unwrap()["isRead"],true);
        s.chapter_flags(&[aa],Some(false),None).unwrap();
        assert_eq!(s.chapter(aa).unwrap()["lastPageRead"],0);
        assert_eq!(s.chapter(aa).unwrap()["isBookmarked"],true);
        s.set_library(a,false).unwrap();
        assert_eq!(s.library_page(0).unwrap()["totalCount"],1);
        assert_eq!(s.cached_manga(a).unwrap()["chapters"].as_array().unwrap().len(),2);
        let fake=dir.path().join("fake.sqlite");
        let fake_db=Connection::open(&fake).unwrap();
        fake_db.execute_batch(SCHEMA).unwrap();
        fake_db.execute_batch("CREATE TRIGGER unexpected AFTER INSERT ON manga BEGIN DELETE FROM chapter; END;").unwrap();
        drop(fake_db);
        assert!(NativeReaderState::open(&fake).is_err());
        let wrong=dir.path().join("legacy-untouched.sqlite");
        Connection::open(&wrong).unwrap().execute("CREATE TABLE old_data(value TEXT)",[]).unwrap();
        let before=std::fs::read(&wrong).unwrap();
        let journal=wrong.with_file_name("legacy-untouched.sqlite-journal");
        std::fs::write(&journal,b"foreign recovery sentinel").unwrap();
        assert!(NativeReaderState::open(&wrong).is_err());
        assert_eq!(std::fs::read(&wrong).unwrap(),before);
        assert_eq!(std::fs::read(&journal).unwrap(),b"foreign recovery sentinel");
        std::fs::remove_file(journal).unwrap();
        assert_eq!(Connection::open(&wrong).unwrap().query_row("SELECT count(*) FROM old_data",[],|r|r.get::<_,i64>(0)).unwrap(),0);
    }
}
