
/*! Native-only reviewed policy catalog. Separate from the AppContainer-readable
public runtime; loading metadata performs no Java startup or source network. */
use crate::read_source_broker::manifest::{PolicyDescriptor,load_reviewed_policy};
use serde::Deserialize;
use sha2::{Digest,Sha256};
use std::{collections::{BTreeMap,BTreeSet},fs::{File,OpenOptions},io::Read,
    os::windows::fs::{MetadataExt,OpenOptionsExt},path::{Path,PathBuf}};
const INVALID:&str="Reader reviewed source policy catalog failed integrity validation.";
const PIN:Option<&str>=option_env!("TSUGI_NATIVE_READER_POLICY_CATALOG_SHA256");
const MAX_INDEX:usize=1024*1024;
const MAX_DESCRIPTOR:usize=1024*1024;
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Index{schema:u32,entries:Vec<Entry>}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Entry{
    package:String,version_code:i64,jar_sha256:String,manifest_sha256:String,
    manifest_path:String,source_ids:Vec<String>,
    #[serde(default)] authored_fixture:Option<AuthoredFixture>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AuthoredFixture{kind:String,cohort_receipt_sha256:String,run_id:u64,sources:Vec<FixtureSource>}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FixtureSource{id:String,receipt_sha256:String}
fn fixture_sources(fixture:Option<AuthoredFixture>,ids:&BTreeSet<String>)->Result<BTreeSet<String>,&'static str>{
    let Some(f)=fixture else{return Ok(BTreeSet::new())};
    if f.kind!="authored-selected-runtime-v1"||decode_digest(&f.cohort_receipt_sha256).is_none()||f.run_id==0||
        f.sources.is_empty()||f.sources.len()>ids.len(){return Err(INVALID)}
    let mut verified=BTreeSet::new();let mut receipts=BTreeSet::new();
    for row in f.sources{
        if !ids.contains(&row.id)||!verified.insert(row.id)||!receipts.insert(decode_digest(&row.receipt_sha256).ok_or(INVALID)?){return Err(INVALID)}
    }
    Ok(verified)
}
struct ReviewedEntry{jar_sha:[u8;32],ids:BTreeSet<String>,descriptor_sha:[u8;32],descriptor_path:String,fixture_sources:BTreeSet<String>}
pub(crate) struct NativePolicyCatalog{
    root:PathBuf,index:BTreeMap<(String,i64),ReviewedEntry>,_pins:Vec<File>,
}
pub(super) fn decode_digest(s:&str)->Option<[u8;32]>{
    if s.len()!=64||!s.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f')){return None}
    let mut out=[0;32];for (i,b) in out.iter_mut().enumerate(){*b=u8::from_str_radix(&s[i*2..i*2+2],16).ok()?}
    Some(out)
}
fn dir(path:&Path)->Result<File,&'static str>{
    let f=OpenOptions::new().access_mode(0x81).share_mode(3).custom_flags(0x02200000).open(path).map_err(|_|INVALID)?;
    let m=f.metadata().map_err(|_|INVALID)?;
    if !m.is_dir()||m.file_attributes()&0x400!=0{return Err(INVALID)}Ok(f)
}
fn file_bytes(path:&Path,max:usize)->Result<(File,Vec<u8>),&'static str>{
    let mut f=OpenOptions::new().read(true).share_mode(1).custom_flags(0x00200000).open(path).map_err(|_|INVALID)?;
    let m=f.metadata().map_err(|_|INVALID)?;
    if !m.is_file()||m.file_attributes()&0x400!=0||m.len()>max as u64{return Err(INVALID)}
    let mut bytes=Vec::new();(&mut f).take(max as u64+1).read_to_end(&mut bytes).map_err(|_|INVALID)?;
    if bytes.len() as u64!=m.len()||bytes.is_empty(){return Err(INVALID)}Ok((f,bytes))
}
fn package(s:&str)->bool{
    !s.is_empty()&&s.len()<=256&&s.split('.').all(|c|!c.is_empty()&&c.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'_'))
}
fn source(s:&str)->bool{s.parse::<i64>().ok().is_some_and(|n|n!=0&&n.to_string()==s)}
impl NativePolicyCatalog{
    pub(crate) fn load(root:&Path)->Result<Option<Self>,&'static str>{
        let Some(pin)=PIN else{return Ok(None)};
        let digest=decode_digest(pin).ok_or(INVALID)?;
        if !root.is_absolute()||root.file_name()!=Some(std::ffi::OsStr::new("reader-policies")){return Err(INVALID)}
        let mut pins=Vec::new();let chain=root.ancestors().collect::<Vec<_>>();
        for path in chain.iter().rev(){
            if path.parent().is_some(){pins.push(dir(path)?);}
            else if std::fs::symlink_metadata(path).map_err(|_|INVALID)?.file_attributes()&0x400!=0{return Err(INVALID)}
        }
        pins.push(dir(&root.join("manifests"))?);
        let (f,bytes)=file_bytes(&root.join("catalog.json"),MAX_INDEX)?;
        if <[u8;32]>::from(Sha256::digest(&bytes))!=digest{return Err(INVALID)}
        pins.push(f);
        let input:Index=serde_json::from_slice(&bytes).map_err(|_|INVALID)?;
        if input.schema!=1||input.entries.len()>4096{return Err(INVALID)}
        let mut index=BTreeMap::new();
        for row in input.entries{
            if !package(&row.package)||row.version_code<=0||row.version_code>i64::from(i32::MAX)||
                row.source_ids.is_empty()||row.source_ids.len()>128||row.source_ids.iter().any(|id|!source(id)){return Err(INVALID)}
            let jar_sha=decode_digest(&row.jar_sha256).ok_or(INVALID)?;
            let descriptor_sha=decode_digest(&row.manifest_sha256).ok_or(INVALID)?;
            if row.manifest_path!=format!("manifests/{}.json",row.manifest_sha256){return Err(INVALID)}
            let ids=row.source_ids.iter().cloned().collect::<BTreeSet<_>>();
            let fixture_sources=fixture_sources(row.authored_fixture,&ids)?;
            if ids.len()!=row.source_ids.len()||index.insert((row.package,row.version_code),ReviewedEntry{
                jar_sha,ids,descriptor_sha,descriptor_path:row.manifest_path,fixture_sources}).is_some(){return Err(INVALID)}
        }
        Ok(Some(Self{root:root.to_owned(),index,_pins:pins}))
    }
    pub(crate) fn verify_retained(&self)->Result<(),&'static str>{
        // Held catalog/ancestor handles deny write/delete; re-open directory
        // witness before a descriptor fetch, and hash exact chosen bytes.
        let _=dir(&self.root)?;let _=dir(&self.root.join("manifests"))?;Ok(())
    }
    pub(crate) fn descriptors_for(&self,package:&str,code:i64,actual_sha:[u8;32],ids:&BTreeSet<String>)->Result<Vec<PolicyDescriptor>,&'static str>{
        self.verify_retained()?;
        let row=self.index.get(&(package.to_owned(),code)).filter(|r|r.jar_sha==actual_sha&&&r.ids==ids).ok_or(INVALID)?;
        let (_pin,bytes)=file_bytes(&self.root.join(&row.descriptor_path),MAX_DESCRIPTOR)?;
        let d=load_reviewed_policy(&bytes,row.descriptor_sha,package,code,actual_sha,ids).map_err(|_|INVALID)?;
        if !d.iter().any(|p|p.capabilities()&15!=0){return Err(INVALID)}
        if !row.fixture_sources.is_empty(){
            use crate::read_source_broker::manifest::{PAGES,IMAGE};
            for p in &d{
                if row.fixture_sources.contains(&p.source().to_string()){
                    if p.capabilities()&(PAGES|crate::read_source_broker::manifest::SEARCH)!=(PAGES|crate::read_source_broker::manifest::SEARCH)||p.capabilities()&IMAGE!=0||!p.media_origins().is_empty()||!p.reviewable_media(){return Err(INVALID)}
                }else if p.capabilities()!=0||p.reviewable_media(){return Err(INVALID)}
            }
        }
        Ok(d)
    }
    pub(crate) fn source_fixture_popular(&self,package:&str,code:i64,sha:[u8;32],ids:&BTreeSet<String>,source:&str)->Option<bool>{
        use crate::read_source_broker::manifest::POPULAR;
        let row=self.index.get(&(package.to_owned(),code)).filter(|r|r.jar_sha==sha&&&r.ids==ids&&r.fixture_sources.contains(source))?;
        let _=row;
        let descriptor=self.descriptors_for(package,code,sha,ids).ok()?.into_iter().find(|p|p.source().to_string()==source)?;
        Some(descriptor.capabilities()&POPULAR!=0)
    }
    pub(crate) fn has_reviewed_package_sources(&self,package:&str,code:i64,ids:&BTreeSet<String>)->bool{
        self.reviewed_routes(package,code,ids).is_some()
    }
    pub(crate) fn reviewed_routes(&self,package:&str,code:i64,ids:&BTreeSet<String>)->Option<&'static str>{
        use crate::read_source_broker::manifest::{PAGES,DETAILS,POPULAR};
        let row=self.index.get(&(package.to_owned(),code)).filter(|r|&r.ids==ids)?;
        let sources=self.descriptors_for(package,code,row.jar_sha,ids).ok()?;
        let supports=|bit:u32|sources.iter().all(|source|source.capabilities() & bit != 0);
        Some(if supports(PAGES)&&row.fixture_sources==row.ids{if supports(POPULAR){"fixture-pages"}else{"fixture-search-pages"}}else if supports(PAGES){"pages"}else if supports(DETAILS){"details"}else{"catalogue"})
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn exact_fixture_evidence_requires_unique_declared_source_and_complete_receipt(){
        let ids=BTreeSet::from(["42".to_owned(),"43".to_owned()]);
        let doc=serde_json::json!({"kind":"authored-selected-runtime-v1","cohort_receipt_sha256":"a".repeat(64),"run_id":42,"sources":[{"id":"42","receipt_sha256":"b".repeat(64)}]});
        let parse=|value|serde_json::from_value::<AuthoredFixture>(value).map_err(|_|INVALID).and_then(|f|fixture_sources(Some(f),&ids));
        assert_eq!(parse(doc.clone()).unwrap(),BTreeSet::from(["42".to_owned()]));
        assert!(fixture_sources(None,&ids).unwrap().is_empty());
        for (path,value) in [("/kind",serde_json::json!("unverified")),("/run_id",serde_json::json!(0)),("/cohort_receipt_sha256",serde_json::json!("bad")),("/sources/0/id",serde_json::json!("55")),("/sources/0/receipt_sha256",serde_json::json!("bad")),("/sources",serde_json::json!([]))] {
            let mut bad=doc.clone();*bad.pointer_mut(path).unwrap()=value;assert!(parse(bad).is_err());
        }
        let mut bad=doc.clone();bad["sources"].as_array_mut().unwrap().push(doc["sources"][0].clone());assert!(parse(bad).is_err());
        let mut bad=doc.clone();bad["sources"].as_array_mut().unwrap().push(serde_json::json!({"id":"43","receipt_sha256":"b".repeat(64)}));assert!(parse(bad).is_err());
    }
    #[test]
    #[ignore="requires exact private reviewed policy catalog"]
    fn actual_reviewed_policy_catalog_pins(){
        let root=std::path::PathBuf::from(std::env::var_os("TSUGI_NATIVE_READER_POLICY_QA_ROOT").unwrap());
        let c=NativePolicyCatalog::load(&root).unwrap().unwrap();
        assert_eq!(c.index.len(),116);
        let mut fixture_count=0;let mut search_only=0;let mut page_count=0;
        let mut source_count=0;let mut reviewable=0;let mut exact_static_images=0;
        for ((package,code),r) in &c.index{
            let (_pin,bytes)=file_bytes(&root.join(&r.descriptor_path),MAX_DESCRIPTOR).unwrap();
            let descriptors=load_reviewed_policy(&bytes,r.descriptor_sha,package,*code,r.jar_sha,&r.ids).unwrap();
            if descriptors.iter().any(|d|d.capabilities()&15!=0){assert!(c.descriptors_for(package,*code,r.jar_sha,&r.ids).is_ok());}
            fixture_count+=r.fixture_sources.len();
            page_count+=descriptors.iter().filter(|d|d.capabilities()&8!=0).count();
            if !r.fixture_sources.is_empty(){
                let popular=descriptors.iter().all(|d|d.capabilities()&crate::read_source_broker::manifest::POPULAR!=0);
                assert_eq!(c.reviewed_routes(package,*code,&r.ids),Some(if popular{"fixture-pages"}else{"fixture-search-pages"}));
                if !popular{search_only+=r.fixture_sources.len();}
                for id in &r.fixture_sources{
                    assert_eq!(c.source_fixture_popular(package,*code,r.jar_sha,&r.ids,id),Some(popular));
                    assert_eq!(c.source_fixture_popular(package,*code+1,r.jar_sha,&r.ids,id),None);
                    let mut wrong=r.jar_sha;wrong[0]^=1;assert_eq!(c.source_fixture_popular(package,*code,wrong,&r.ids,id),None);
                    assert_eq!(c.source_fixture_popular(package,*code,r.jar_sha,&r.ids,"0"),None);
                }
            }
            source_count+=descriptors.len();
            reviewable+=descriptors.iter().filter(|d|d.reviewable_media()).count();
            if package=="eu.kanade.tachiyomi.extension.all.peppercarrot"{
                assert_eq!(*code,106002);assert_eq!(r.jar_sha,decode_digest("2167649fd5fbbf6e881ab3504051bfccba940e13ab63332a410555f70fe572f4").unwrap());
                assert_eq!(r.descriptor_sha,decode_digest("c1197321894399e4d4841276079438411db17ce627dd023cd9560f7db2f7afd6").unwrap());
                assert_eq!(r.ids,BTreeSet::from(["279282683217001983".to_owned()]));assert!(r.fixture_sources.is_empty());
                assert_eq!(descriptors.len(),1);assert_eq!(descriptors[0].capabilities(),29);assert!(!descriptors[0].reviewable_media());
                assert_eq!(descriptors[0].metadata_origins(),&["https://www.peppercarrot.com"]);assert_eq!(descriptors[0].media_origins(),&["https://www.peppercarrot.com"]);
                exact_static_images+=1;
            }else{assert!(descriptors.iter().all(|d|d.capabilities()&16==0));}
            assert_eq!(c.has_reviewed_package_sources(package,*code,&r.ids),descriptors.iter().any(|d|d.capabilities()&15!=0));
        }
        assert_eq!(source_count,117);assert_eq!(fixture_count,101);assert_eq!(search_only,22);assert_eq!(page_count,107);assert_eq!(exact_static_images,1);assert!(reviewable>0);
    }
}
