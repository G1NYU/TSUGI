//! Pure bounded SyncYomi v2 wire projection. Reuses Mihon protobuf primitives;
//! no unknown/private field is copied into a native upload or persisted.
use super::*;
const MAX_TITLES:usize=1000;
const MAX_CHAPTERS:usize=100_000;
pub(crate) const MAX_TIME_MS:i64=4_102_444_800_000; // bounded through 2100
#[derive(Clone,Debug)]
pub(crate) struct Chapter{
    pub url:String,pub name:String,pub scanlator:Option<String>,pub number:Option<f64>,pub order:i32,
    pub read:bool,pub bookmark:bool,pub page:i64,pub at:i64,pub version:i64,pub modified:i64,
}
#[derive(Clone,Debug)]
pub(crate) struct Manga{
    pub source:String,pub url:String,pub title:String,pub favorite:bool,pub version:i64,pub modified:i64,
    pub chapters:BTreeMap<String,Chapter>,
}
pub(crate) struct Library{pub titles:BTreeMap<(String,String),Manga>,pub tombstones:usize}
fn label(s:String,max:usize,empty:bool)->Result<String,&'static str>{
    if s.len()>max||(!empty&&s.is_empty())||s.chars().any(|c|c.is_control()){return Err(INVALID);}Ok(s)
}
fn sync_locator(value:&str)->Result<(),&'static str>{
    if value.len()>4096||!identifier(value){return Err("Device sync stopped: a title or chapter locator may contain private credentials.");}
    Ok(())
}
fn flag(fields:&[Field],number:u32,default:bool)->Result<bool,&'static str>{
    if field(fields,number)?.is_none(){return Ok(default);}
    match int(fields,number)?{0=>Ok(false),1=>Ok(true),_=>Err(INVALID)}
}
fn counter(fields:&[Field],number:u32)->Result<i64,&'static str>{
    let n=int(fields,number)?;if n<0||n==i64::MAX{return Err(INVALID);}Ok(n)
}
fn modified(fields:&[Field],number:u32)->Result<i64,&'static str>{
    let n=int(fields,number)?;if n<0||n>MAX_TIME_MS{return Err(INVALID);}
    // The pinned protocol uses seconds for manga/chapter last_modified_at;
    // server accepts historical milliseconds and normalizes them.
    Ok(if n>10_000_000_000{n/1000}else{n})
}
pub(crate) fn decode_library(raw:&[u8])->Result<Library,&'static str>{
    let root=parse(raw)?;
    let tombstones=messages(&root,11000,MAX_CHAPTERS)?.len();
    let mut titles=BTreeMap::new();let mut count=0usize;
    for m in messages(&root,1,MAX_TITLES)?{
        let (source,url)=key(&m)?;
        if source.parse::<i64>().ok().is_none_or(|x|x.to_string()!=source){return Err(INVALID);}
        let url=label(url,4096,false)?;sync_locator(&url)?;
        let title=label(text_value(&m,3)?,800,false)?;
        let mut history=BTreeMap::new();
        for row in messages(&m,104,10_000)?{
            let url=label(text_value(&row,1)?,4096,false)?;sync_locator(&url)?;let at=int(&row,2)?;
            if at<0||at>MAX_TIME_MS||history.insert(url,at).is_some(){return Err(INVALID);}
        }
        let mut chapters=BTreeMap::new();
        for row in messages(&m,16,10_000)?{
            count=count.checked_add(1).filter(|n|*n<=MAX_CHAPTERS).ok_or(INVALID)?;
            let chapter_url=label(text_value(&row,1)?,4096,false)?;sync_locator(&chapter_url)?;
            let name=label(text_value(&row,2)?,800,false)?;
            let scanlator=if field(&row,3)?.is_some(){Some(label(text_value(&row,3)?,512,true)?)}else{None};
            let number=if field(&row,9)?.is_some(){Some(f64::from(chapter_number(&row)?))}else{None};
            let page=int(&row,6)?;if page<0||page>i64::from(i32::MAX){return Err(INVALID);}
            let item=Chapter{url:chapter_url.clone(),name,scanlator,number,order:i32::try_from(int(&row,10)?).map_err(|_|INVALID)?,
                read:flag(&row,4,false)?,bookmark:flag(&row,5,false)?,page,at:history.remove(&chapter_url).unwrap_or(0),
                version:counter(&row,12)?,modified:modified(&row,11)?};
            if chapters.insert(chapter_url,item).is_some(){return Err(INVALID);}
        }
        // Unmatched history is never guessed to be a different chapter.
        let item=Manga{source:source.clone(),url:url.clone(),title,favorite:flag(&m,100,true)?,version:counter(&m,109)?,
            modified:modified(&m,106)?,chapters};
        if titles.insert((source,url),item).is_some(){return Err(INVALID);}
    }
    Ok(Library{titles,tombstones})
}
/// Exact explicitly-modelled outbound fields. Existing remote copies retain
/// their unmodelled fields via X-Sync-Known-Fields; only new records receive
/// required portable defaults.
pub(crate) struct OutChapter{
    pub url:String,pub new:bool,pub name:String,pub scanlator:Option<String>,pub number:Option<f64>,pub order:i32,
    pub read:Option<bool>,pub bookmark:Option<bool>,pub page:Option<i64>,pub at:Option<i64>,pub version:i64,pub modified:i64,
}
pub(crate) struct OutManga{
    pub source:String,pub url:String,pub new:bool,pub title:String,pub version:i64,pub modified:i64,pub chapters:Vec<OutChapter>,
}
pub(crate) fn encode_library(rows:&[OutManga])->Result<Vec<u8>,&'static str>{
    if rows.len()>MAX_TITLES{return Err(INVALID);}
    let mut root=Vec::new();let mut count=0usize;
    for m in rows{
        sync_locator(&m.url)?;
        let src=m.source.parse::<i64>().ok().filter(|n|*n!=0&&n.to_string()==m.source).ok_or(INVALID)?;
        let mut fields=vec![number_field(1,src),text_field(2,&m.url),number_field(106,m.modified),number_field(109,m.version)];
        // Proto3 and the pinned server use defaults for absent scalar fields.
        // In particular absent favorite means true for a new title, but a
        // concurrently inserted stored favorite=false remains untouched.
        if m.new{fields.push(text_field(3,&m.title));}
        for c in &m.chapters{
            sync_locator(&c.url)?; // the same exact locator identifies any emitted history record
            count=count.checked_add(1).filter(|n|*n<=MAX_CHAPTERS).ok_or(INVALID)?;
            let mut fields_ch=vec![text_field(1,&c.url),number_field(11,c.modified),number_field(12,c.version)];
            if c.new{
                fields_ch.push(text_field(2,&c.name));
                if let Some(scanlator)=c.scanlator.as_ref().filter(|v|!v.is_empty()){fields_ch.push(text_field(3,scanlator));}
                if let Some(number)=c.number{fields_ch.push(Field{number:9,wire:5,bytes:(number as f32).to_le_bytes().to_vec()});}
                if c.order!=0{fields_ch.push(number_field(10,i64::from(c.order)));}
            }
            // Even "new" is a snapshot observation, not an atomic create.
            // Never encode false/zero progress or fabricated date defaults:
            // a concurrent remote create must retain its positive progress.
            if c.read==Some(true){fields_ch.push(number_field(4,1));}
            if c.bookmark==Some(true){fields_ch.push(number_field(5,1));}
            if let Some(page)=c.page.filter(|p|*p>0){fields_ch.push(number_field(6,page));}
            fields.push(bytes_field(16,encode(&fields_ch)?));
            if let Some(at)=c.at{fields.push(bytes_field(104,encode(&[text_field(1,&c.url),number_field(2,at)])?));}
        }
        root.push(bytes_field(1,encode(&fields)?));
    }
    let bytes=encode(&root)?;
    // No categories/tracker/settings/private fields enter our upload.
    validate_sync_records(&bytes,false)?;
    Ok(bytes)
}

/// The full merge receipt must not be described as exact delivery when a
/// concurrent server version won. Count only explicitly uploaded progress
/// fields, not unknown/omitted metadata; never auto-retry a remote mutation.
pub(crate) fn outgoing_conflicts(upload:&[u8],received:&Library)->Result<usize,&'static str>{
    let mut failures=0usize;
    for m in messages(&parse(upload)?,1,MAX_TITLES)?{
        let id=key(&m)?;
        let remote=received.titles.get(&id);
        if field(&m,3)?.is_some()&&remote.is_none_or(|r|!r.favorite){failures+=1;}
        for c in messages(&m,16,10_000)?{
            let url=text_value(&c,1)?;
            let chapter=remote.and_then(|m|m.chapters.get(&url));
            if field(&c,4)?.is_some()&&flag(&c,4,false)?&&chapter.is_none_or(|r|!r.read){failures+=1;}
            if field(&c,5)?.is_some()&&flag(&c,5,false)?&&chapter.is_none_or(|r|!r.bookmark){failures+=1;}
            let page=int(&c,6)?;
            if field(&c,6)?.is_some()&&page>0&&chapter.is_none_or(|r|r.page!=page){failures+=1;}
        }
        for h in messages(&m,104,10_000)?{
            let url=text_value(&h,1)?;let at=int(&h,2)?;
            if at>0&&remote.and_then(|m|m.chapters.get(&url)).is_none_or(|r|r.at<at){failures+=1;}
        }
    }
    Ok(failures)
}

 // The pinned SyncYomi server abandons known-fields completion beyond 1MiB.
 // Refuse rather than send a partial record whose unknown fields may be lost.
 // The combined *whole manga envelope* is a conservative upper bound for
 // every independently completed manga/chapter/history item in that title.
 // This is a snapshot bound, not an atomic compare-and-swap on the server.
pub(crate) fn guard_completion(snapshot:&[u8],upload:&[u8])->Result<(),&'static str>{
    const MAX_ITEM:usize=1024*1024;
    const SIZE_ERR:&str="Sync stopped before upload: a remote title is too large to safely preserve fields.";
    fn sizes(raw:&[u8])->Result<BTreeMap<(String,String),usize>,&'static str>{
        let mut out=BTreeMap::new();
        for row in parse(raw)?.into_iter().filter(|f|f.number==1){
            if row.wire!=2{return Err(INVALID);}
            let k=key(&parse(&row.bytes)?)?;
            if out.insert(k,row.bytes.len()).is_some(){return Err(INVALID);}
        }
        Ok(out)
    }
    let old=sizes(snapshot)?;
    for (id,new_size) in sizes(upload)?{
        if old.get(&id).copied().unwrap_or(0).checked_add(new_size).is_none_or(|n|n>MAX_ITEM){return Err(SIZE_ERR);}
    }
    Ok(())
}
#[cfg(test)]
#[test]
fn sparse_new_progress_and_bounded_completion(){
    let title=OutManga{source:"9007199254740995".into(),url:"/same".into(),title:"Local".into(),new:true,version:1,modified:123,
        chapters:vec![OutChapter{url:"/chapter".into(),new:true,name:"Chapter".into(),scanlator:None,number:None,order:0,
            read:Some(false),bookmark:Some(false),page:Some(0),at:None,version:1,modified:123}]};
    let raw=encode_library(&[title]).unwrap();
    let m=messages(&parse(&raw).unwrap(),1,1).unwrap().remove(0);
    for f in [8,13,14,100]{assert!(field(&m,f).unwrap().is_none());}
    let ch=messages(&m,16,1).unwrap().remove(0);
    for f in [4,5,6,7,8,9,10]{assert!(field(&ch,f).unwrap().is_none());}
    // Reference completion for unknown/unlisted progress fields retains a
    // concurrent existing positive read/bookmark/page instead of defaults.
    let mut existing=vec![number_field(4,1),number_field(5,1),number_field(6,42)];
    for f in ch{set(&mut existing,f);}
    assert_eq!(int(&existing,4).unwrap(),1);assert_eq!(int(&existing,5).unwrap(),1);assert_eq!(int(&existing,6).unwrap(),42);
    let incoming=|n|encode(&[bytes_field(1,encode(&[number_field(1,9007199254740995),text_field(2,"/same"),bytes_field(110,vec![42;n])]).unwrap())]).unwrap();
    assert!(guard_completion(&incoming(512*1024),&raw).is_ok());
    assert!(guard_completion(&incoming(1024*1024),&raw).is_err());
}

#[cfg(test)]
pub(crate) fn upload_has_numeric_page(raw:&[u8])->Result<bool,&'static str>{
    for m in messages(&parse(raw)?,1,MAX_TITLES)?{for c in messages(&m,16,10_000)?{if field(&c,6)?.is_some(){return Ok(true);}}}
    Ok(false)
}

#[cfg(test)]
#[test]
fn sync_exact_public_locators_and_private_credential_refusal(){
    let title=|manga:&str,chapter:&str| OutManga{source:"9007199254740995".into(),url:manga.into(),title:"Local".into(),new:true,version:1,modified:123,
        chapters:vec![OutChapter{url:chapter.into(),new:true,name:"Chapter".into(),scanlator:None,number:None,order:0,
            read:Some(true),bookmark:Some(true),page:None,at:Some(123),version:1,modified:123}]};
    // Exact authored strings only; no HTTP request is made.
    let manga="https://public.example.org/manga/Exact%20Locator?id=42".to_string();
    let chapter="/chapter/Raw%20Case?page=7";
    let bytes=encode_library(&[title(&manga,chapter)]).unwrap();
    let decoded=decode_library(&bytes).unwrap();
    assert!(decoded.titles[&("9007199254740995".to_string(),manga.clone())].chapters.contains_key(chapter));
    for unsafe_url in ["https://user:fixture-secret@public.example.org/manga/1","https://127.0.0.1/manga/1",
        "https://service.internal/manga/1","https://public.example.org/manga/1?token=fixture-secret","/manga/%74oken/fixture-secret",
        "/chapter/1?api_key=fixture-secret","//private.example.org/chapter/1"]{
        assert!(encode_library(&[title(unsafe_url,chapter)]).is_err());
        assert!(encode_library(&[title(&manga,unsafe_url)]).is_err());
        let incoming=|m:&str,c:&str|encode(&[bytes_field(1,encode(&[number_field(1,9007199254740995),text_field(2,m),text_field(3,"Incoming"),
            bytes_field(16,encode(&[text_field(1,c),text_field(2,"Incoming chapter")]).unwrap()),
            bytes_field(104,encode(&[text_field(1,c),number_field(2,123)]).unwrap())]).unwrap())]).unwrap();
        assert!(decode_library(&incoming(unsafe_url,chapter)).is_err());
        assert!(decode_library(&incoming(&manga,unsafe_url)).is_err());
        let history_only=encode(&[bytes_field(1,encode(&[number_field(1,9007199254740995),text_field(2,&manga),text_field(3,"Incoming"),
            bytes_field(104,encode(&[text_field(1,unsafe_url),number_field(2,123)]).unwrap())]).unwrap())]).unwrap();
        assert!(decode_library(&history_only).is_err());
    }
}
