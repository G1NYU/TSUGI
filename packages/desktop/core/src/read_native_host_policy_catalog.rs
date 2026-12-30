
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
}
struct ReviewedEntry{jar_sha:[u8;32],ids:BTreeSet<String>,descriptor_sha:[u8;32],descriptor_path:String}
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
            if ids.len()!=row.source_ids.len()||index.insert((row.package,row.version_code),ReviewedEntry{
                jar_sha,ids,descriptor_sha,descriptor_path:row.manifest_path}).is_some(){return Err(INVALID)}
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
        if !d.iter().any(|p|p.capabilities()&15!=0){return Err(INVALID)}Ok(d)
    }
    /// An exact package/version entry, including a deliberately metadata-only
    /// policy, must never fall back to broader origin approval.
    pub(crate) fn has_entry(&self,package:&str,code:i64)->bool{
        self.index.contains_key(&(package.to_owned(),code))
    }
    /// A compiled policy reserves the package and *all* its source IDs across
    /// versions, even if its reviewed scope is metadata-only. Generic origin
    /// admission cannot be used to bypass a policy by updating or renaming.
    pub(crate) fn reserves_identity(&self,package:&str,ids:&BTreeSet<String>)->bool{
        self.index.iter().any(|((owned,_),row)|owned==package||!row.ids.is_disjoint(ids))
    }
    pub(crate) fn has_reviewed_package_sources(&self,package:&str,code:i64,ids:&BTreeSet<String>)->bool{
        self.index.get(&(package.to_owned(),code)).is_some_and(|row|&row.ids==ids&&
            self.descriptors_for(package,code,row.jar_sha,ids).is_ok())
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    #[ignore="requires exact private reviewed policy catalog"]
    fn actual_reviewed_policy_catalog_pins(){
        let root=std::path::PathBuf::from(std::env::var_os("TSUGI_NATIVE_READER_POLICY_QA_ROOT").unwrap());
        let c=NativePolicyCatalog::load(&root).unwrap().unwrap();
        assert_eq!(c.index.len(),14);
        let mut source_count=0;let mut reviewable=0;
        for ((package,code),r) in &c.index{
            let (_pin,bytes)=file_bytes(&root.join(&r.descriptor_path),MAX_DESCRIPTOR).unwrap();
            let descriptors=load_reviewed_policy(&bytes,r.descriptor_sha,package,*code,r.jar_sha,&r.ids).unwrap();
            source_count+=descriptors.len();
            reviewable+=descriptors.iter().filter(|d|d.reviewable_media()).count();
            assert!(descriptors.iter().all(|d|d.capabilities()&16==0));
            assert!(c.has_entry(package,*code)); // includes deliberately unavailable entries
            assert!(!c.has_entry(package,0));
            assert!(c.reserves_identity(package,&BTreeSet::new()));
            assert!(c.reserves_identity("eu.kanade.tachiyomi.extension.en.unrelated_fixture",&r.ids));
            assert_eq!(c.has_reviewed_package_sources(package,*code,&r.ids),descriptors.iter().any(|d|d.capabilities()&15!=0));
        }
        assert_eq!(source_count,15);assert!(reviewable>0);
        assert!(!c.reserves_identity("eu.kanade.tachiyomi.extension.en.authored_unrelated",&[i64::MIN.to_string()].into_iter().collect()));
    }
}
