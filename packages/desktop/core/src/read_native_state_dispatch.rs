//! Native state-only action routing; source/transport actions remain explicit
//! caller responsibilities. A handled error must never fall back to another store.
use crate::{bridge::ReadAction, read_native_state::NativeReaderState};
use serde_json::Value;

/// Actual Windows application entry: isolated explicit-current-user ACL, never
/// the legacy Suwayomi data folder. Parent must already exist in its app profile.
#[cfg(windows)]
pub fn open_private_reader(root:&std::path::Path)
    -> Result<(NativeReaderState,std::path::PathBuf),&'static str>{
    use crate::{read_native_state::storage,read_runtime::private_storage::CurrentUser};
    let _parent_pin=storage::pin_root(root.parent().ok_or("Reader profile parent unavailable.")?)?;
    let user=CurrentUser::get()?;
    user.create_root(root)?;
    user.verify(root,true)?;
    let _root_pin=storage::pin_root(root)?;
    let downloads=root.join("downloads");
    match std::fs::create_dir(&downloads){
        Ok(())=>{},
        Err(e) if e.kind()==std::io::ErrorKind::AlreadyExists=>{},
        Err(_)=>return Err("Reader download directory unavailable."),
    }
    user.verify_descendant(&downloads,true)?;
    let downloads_pin=storage::pin_root(&downloads)?;
    let state=NativeReaderState::open_private(&root.join("reader.sqlite"),downloads_pin)?;
    Ok((state,downloads))
}

pub fn dispatch(state:&mut NativeReaderState, action:ReadAction, manifest_digest:Option<[u8;32]>)
    -> std::result::Result<std::result::Result<Value,&'static str>,ReadAction> {
    Ok(match action {
        ReadAction::Library => state.library_page(0),
        ReadAction::LibraryPage{offset} => state.library_page(offset),
        ReadAction::History{..} => state.history(),
        ReadAction::Categories => state.categories(),
        ReadAction::SaveCategory{id,name} => state.save_category(id,&name),
        ReadAction::DeleteCategory{id} => state.delete_category(id),
        ReadAction::AssignCategory{manga_id,category_id,assigned} => state.assign_category(manga_id,category_id,assigned),
        ReadAction::CachedManga{id} => state.cached_manga(id),
        ReadAction::BackupManga{id} => state.backup_manga(id),
        ReadAction::Manga{id} => match state.is_local_manga(id) {
            Ok(true)=>state.cached_manga(id),Ok(false)=>return Err(ReadAction::Manga{id}),Err(e)=>Err(e),
        },
        ReadAction::Catalogue{source,page,mode,query} if source=="0" => state.local_catalogue(page,&mode,query.as_deref()),
        ReadAction::SetLibrary{id,in_library} => state.set_library(id,in_library),
        ReadAction::ChapterFlags{ids,read,bookmarked} => state.chapter_flags(&ids,read,bookmarked),
        ReadAction::DownloadStatus{} => state.download_status(),
        ReadAction::EnqueueDownloads{ids} => state.enqueue_downloads(&ids),
        ReadAction::CancelDownloads{ids} => state.cancel_downloads(&ids),
        ReadAction::RetryDownloads{ids} => state.retry_downloads(&ids),
        ReadAction::PauseDownloads{} => state.pause_downloads(true),
        ReadAction::ResumeDownloads{} => state.pause_downloads(false),
        ReadAction::CloseChapter{chapter_id,session} => state.close_chapter(chapter_id,&session),
        ReadAction::Progress{chapter_id,session,index,finished} => manifest_digest
            .ok_or("Reading session changed. Open the chapter again.")
            .and_then(|digest|state.save_progress(chapter_id,&session,digest,index,finished)),
        other => return Err(other),
    })
}
#[cfg(test)]
mod tests{
    use super::*;
    use crate::read_native_state::{MangaInput, ChapterInput, ChapterManifest};
    use serde_json::json;
    #[cfg(windows)]
    #[test]
    fn actual_private_reader_root_and_second_actor_refusal(){
        let mut n=[0u8;16];getrandom::fill(&mut n).unwrap();
        let parent=std::env::temp_dir().join(format!("tsugi-private-reader-{}",u128::from_ne_bytes(n)));
        std::fs::create_dir(&parent).unwrap();
        let root=parent.join("native-reader-v1");
        let (state,downloads)=open_private_reader(&root).unwrap();
        assert_eq!(downloads,root.join("downloads"));
        assert!(open_private_reader(&root).is_err());
        drop(state);
        let (state,_)=open_private_reader(&root).unwrap();drop(state);
        let db_file=root.join("reader.sqlite");
        let unexpected=root.join("reader.sqlite-wal");
        std::fs::write(&unexpected,b"unknown sidecar, keep").unwrap();
        assert!(open_private_reader(&root).is_err());
        assert_eq!(std::fs::read(&unexpected).unwrap(),b"unknown sidecar, keep");
        std::fs::remove_file(unexpected).unwrap();
        let journal=root.join("reader.sqlite-journal");
        std::fs::hard_link(&db_file,&journal).unwrap();
        assert!(open_private_reader(&root).is_err());
        assert!(journal.exists());std::fs::remove_file(journal).unwrap();
        let alias=root.join("unrelated-db-link.sqlite");
        std::fs::hard_link(&db_file,&alias).unwrap();
        assert!(open_private_reader(&root).is_err());
        assert!(alias.exists());std::fs::remove_file(alias).unwrap();
        // Existing ordinary leaf with unexpected DACL must be refused, retained.
        let result=std::process::Command::new("icacls").arg(&db_file).args(["/grant","*S-1-5-32-545:(R)"]).status().unwrap();
        assert!(result.success());
        assert!(open_private_reader(&root).is_err());
        assert!(db_file.exists());
        std::fs::remove_dir_all(parent).unwrap();
    }
    #[test]
    fn actual_read_action_json_native_durable_state(){
        let mut n=[0u8;16];getrandom::fill(&mut n).unwrap();
        let dir=std::env::temp_dir().join(format!("tsugi-state-dispatch-{}",u128::from_ne_bytes(n)));
        std::fs::create_dir(&dir).unwrap();
        let path=dir.join("state.sqlite");
        let run=|s:&mut NativeReaderState,v:Value,digest|{
            let action=serde_json::from_value::<ReadAction>(v).unwrap();
            dispatch(s,action,digest).ok().unwrap()
        };
        {
            let mut s=NativeReaderState::open(&path).unwrap();
            let source="9007199254740995";
            let id=s.upsert_manga(MangaInput{source,locator:"/m",title:"Owned demo",author:"",artist:"",description:"",genres:&[],raw:json!({"url":"/m","title":"Owned demo"})}).unwrap();
            let ch=s.upsert_chapters(id,source,"/m",&[ChapterInput{locator:"/c",name:"Chapter 1",number:Some(1.0),source_order:1,scanlator:Some("QA"),raw:json!({"url":"/c","name":"Chapter 1","scanlator":"QA","dateUpload":1})}]).unwrap()[0];
            assert_eq!(run(&mut s,json!({"kind":"set-library","id":id,"inLibrary":true}),None).unwrap()["manga"]["id"],id);
            assert_eq!(run(&mut s,json!({"kind":"library"}),None).unwrap()["nodes"][0]["sourceId"],source);
            let d=run(&mut s,json!({"kind":"cached-manga","id":id}),None).unwrap();
            assert_eq!(d["chapters"][0]["pageCount"],-1);
            let cat=run(&mut s,json!({"kind":"save-category","name":"Reading"}),None).unwrap()["category"]["id"].as_i64().unwrap() as i32;
            run(&mut s,json!({"kind":"assign-category","mangaId":id,"categoryId":cat,"assigned":true}),None).unwrap();
            let open=s.open_chapter(ch,ChapterManifest{source,manga_locator:"/m",chapter_locator:"/c",pages:3,digest:[4;32]}).unwrap();
            let token=open["session"].as_str().unwrap();
            s.record_verified_page(ch,token,[4;32],1).unwrap();
            assert!(run(&mut s,json!({"kind":"progress","chapterId":ch,"session":token,"index":1,"finished":false}),None).is_err());
            run(&mut s,json!({"kind":"progress","chapterId":ch,"session":token,"index":1,"finished":false}),Some([4;32])).unwrap();
            run(&mut s,json!({"kind":"chapter-flags","ids":[ch],"bookmarked":true}),None).unwrap();
            assert_eq!(run(&mut s,json!({"kind":"history","home":true}),None).unwrap()["nodes"][0]["lastPageRead"],1);
            assert!(dispatch(&mut s,ReadAction::Sources,None).is_err()); // no fabricated host result
        }
        {
            let mut s=NativeReaderState::open(&path).unwrap();
            let d=run(&mut s,json!({"kind":"library-page","offset":0}),None).unwrap();
            assert_eq!(d["nodes"][0]["lastReadChapter"]["lastPageRead"],1);
            assert_eq!(d["nodes"][0]["categories"]["nodes"].as_array().unwrap().len(),1);
            assert_eq!(run(&mut s,json!({"kind":"history"}),None).unwrap()["nodes"][0]["isBookmarked"],true);
        }
        std::fs::remove_dir_all(dir).unwrap();
    }
}
