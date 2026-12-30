//! Private native registry/admission proof; no production route or publisher execution.
//! The caller owns a fresh disposable root and trusted verifier/JDK. Production must
//! supply the accepted ACL/reparse/ancestry controller before enabling any loader.
use rusqlite::{params,Connection,OptionalExtension,TransactionBehavior};
use serde::Deserialize;
use sha2::{Digest,Sha256};
use std::{collections::{BTreeMap,BTreeSet},fs::{self,File,OpenOptions},io::{Read,Write},path::{Path,PathBuf},process::Command};

type Result<T>=std::result::Result<T,Box<dyn std::error::Error>>;
const MAX:usize=32*1024*1024;
fn require(ok:bool,msg:&str)->Result<()> {if ok{Ok(())}else{Err(msg.to_owned().into())}}
fn digest(bytes:&[u8])->String{Sha256::digest(bytes).iter().map(|b|format!("{b:02x}")).collect()}
fn hex(s:&str)->bool{s.len()==64&&s.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))}
fn token(s:&str,max:usize)->bool{!s.is_empty()&&s.len()<=max&&s.bytes().all(|b|b.is_ascii_alphanumeric()||b"._-".contains(&b))}
fn decimal(s:&str)->bool{s.parse::<i64>().is_ok_and(|n|n!=0&&n.to_string()==s)}
fn https(s:&str,suffix:&str)->bool{
  s.len()<=2048&&url::Url::parse(s).is_ok_and(|u|u.scheme()=="https"&&u.host_str().is_some()&&u.username().is_empty()
    &&u.password().is_none()&&u.fragment().is_none()&&u.query().is_none()&&u.path().ends_with(suffix)&&u.as_str()==s)
}
/// Exact projection from existing native Catalogue (serialized strings, not JS numbers).
#[derive(Deserialize)]
struct Catalogue{index:String,signing_key:Option<String>,packages:BTreeMap<String,Package>}
#[derive(Deserialize)]
struct Package{version:String,code:String,library:Option<String>,jar_url:Option<String>,sources:Vec<Source>}
#[derive(Deserialize)]
struct Source{id:String}
#[derive(Clone,Debug,Eq,PartialEq)]
struct Review{repo:String,signer:String,package:String,version:String,code:i64,library:String,jar:String,sha:String,ids:BTreeSet<String>}
impl Review{
  fn new(cat:&Catalogue,pkg:&str,sha:&str)->Result<Self>{
    let p=cat.packages.get(pkg).ok_or("Unknown package")?;
    let signer=cat.signing_key.as_deref().ok_or("Missing signer metadata")?;
    let jar=p.jar_url.as_deref().ok_or("No explicit JAR")?;
    let library=p.library.as_deref().ok_or("No library metadata")?;
    let code:i64=p.code.parse()?;
    let ids:BTreeSet<String>=p.sources.iter().map(|s|s.id.clone()).collect();
    require(https(&cat.index,"/index.pb")&&hex(signer)&&hex(sha)&&token(pkg,128)
      &&pkg.starts_with("eu.kanade.tachiyomi.extension.")&&pkg.split('.').all(|x|!x.is_empty())
      &&token(&p.version,128)&&code>0&&code.to_string()==p.code&&library=="1.6"
      &&https(jar,".jar")&&!ids.is_empty()&&ids.len()==p.sources.len()&&ids.len()<=256&&ids.iter().all(|id|decimal(id)),"Invalid exact offer")?;
    Ok(Self{repo:cat.index.clone(),signer:signer.into(),package:pkg.into(),version:p.version.clone(),code,library:library.into(),jar:jar.into(),sha:sha.into(),ids})
  }
}
struct Registry{db:Connection}
impl Registry{
  fn open(path:&Path)->Result<Self>{
    let db=Connection::open(path)?;
    db.execute_batch("PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS trusted(repo TEXT PRIMARY KEY,signer TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS active(package TEXT PRIMARY KEY,repo TEXT NOT NULL REFERENCES trusted(repo),
        version TEXT NOT NULL,code INTEGER NOT NULL,sha TEXT NOT NULL,entrypoint TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS source(id TEXT PRIMARY KEY,package TEXT NOT NULL REFERENCES active(package));")?;
    Ok(Self{db})
  }
  /// Stand-in for actual explicit user-approved trust action. Never imported automatically.
  fn approve_repo(&self,repo:&str,signer:&str)->Result<()>{
    require(https(repo,"/index.pb")&&hex(signer),"Invalid trust request")?;
    let prior:Option<String>=self.db.query_row("SELECT signer FROM trusted WHERE repo=?1",[repo],|r|r.get(0)).optional()?;
    require(prior.as_deref().is_none_or(|s|s==signer),"Signer rotation requires separate review")?;
    self.db.execute("INSERT OR IGNORE INTO trusted VALUES(?1,?2)",params![repo,signer])?;
    Ok(())
  }
  fn trust(&self,review:&Review)->Result<()>{
    let key:Option<String>=self.db.query_row("SELECT signer FROM trusted WHERE repo=?1",[&review.repo],|r|r.get(0)).optional()?;
    require(key.as_deref()==Some(&review.signer),"Unapproved repository signer")
  }
  fn review(&self,cat:&Catalogue,package:&str,sha:&str)->Result<Review>{
    let review=Review::new(cat,package,sha)?;self.trust(&review)?;Ok(review)
  }
  fn active(&self,package:&str)->Result<Option<(i64,String)>>{
    Ok(self.db.query_row("SELECT code,sha FROM active WHERE package=?1",[package],|r|Ok((r.get(0)?,r.get(1)?))).optional()?)
  }
  fn activate(&mut self,review:&Review,fresh:&Catalogue,verified:&Verified)->Result<()>{
    self.trust(review)?;
    require(Review::new(fresh,&review.package,&verified.jar.sha)?==*review
      &&verified.review==*review&&verified.jar.recheck()?==review.sha,"Stale review or changed verified JAR")?;
    let tx=self.db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let old:Option<(String,i64,String)>=tx.query_row("SELECT repo,code,sha FROM active WHERE package=?1",
      [&review.package],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional()?;
    if let Some((repo,code,sha))=old{
      require(repo==review.repo,"Package owned by another repository")?;
      require(review.code>code||(review.code==code&&review.sha==sha),"Downgrade or replaced same-version JAR")?;
      let mut q=tx.prepare("SELECT id FROM source WHERE package=?1")?;
      let previous=q.query_map([&review.package],|r|r.get::<_,String>(0))?.collect::<rusqlite::Result<BTreeSet<_>>>()?;
      // No source loss/identity replacement until library migration is separately reviewed.
      require(previous.is_subset(&review.ids),"Source removal requires reviewed migration")?;
    }
    tx.execute("INSERT INTO active VALUES(?1,?2,?3,?4,?5,?6)
      ON CONFLICT(package) DO UPDATE SET version=excluded.version,code=excluded.code,sha=excluded.sha,entrypoint=excluded.entrypoint",
      params![review.package,review.repo,review.version,review.code,review.sha,verified.entrypoint])?;
    for id in &review.ids{
      let owner:Option<String>=tx.query_row("SELECT package FROM source WHERE id=?1",[id],|r|r.get(0)).optional()?;
      require(owner.as_deref().is_none_or(|p|p==review.package),"Source identity already owned by another package")?;
      tx.execute("INSERT OR IGNORE INTO source VALUES(?1,?2)",params![id,review.package])?;
    }
    tx.commit()?;
    Ok(())
  }
}
/// Fresh hash-addressed stage generated by native code, no caller filename.
/// Held immutable byte handle on Windows; Unix test is a cooperative private fixture.
/// Do not reinterpret this as a same-user sandbox or actual runtime ACL policy.
struct PinnedJar{path:PathBuf,sha:String,handle:File,_root:File}
impl PinnedJar{
  fn stage(root:&Path,bytes:&[u8])->Result<Self>{
    require(root.is_absolute()&&root.is_dir()&&!fs::symlink_metadata(root)?.file_type().is_symlink()
      &&!bytes.is_empty()&&bytes.len()<=MAX,"Invalid disposable stage")?;
    let mut root_open=OpenOptions::new();root_open.read(true);
    #[cfg(windows)] {use std::os::windows::fs::OpenOptionsExt;root_open.access_mode(0x81).share_mode(3).custom_flags(0x0220_0000);}
    let root_pin=root_open.open(root)?;
    #[cfg(windows)] {use std::os::windows::fs::MetadataExt;require(root_pin.metadata()?.file_attributes()&0x400==0,"Redirected stage root")?;}
    let sha=digest(bytes);let path=root.join(format!("{sha}.jar"));
    let mut write=OpenOptions::new();write.write(true).create_new(true);
    #[cfg(windows)] {use std::os::windows::fs::OpenOptionsExt;write.share_mode(1).custom_flags(0x0020_0000);}
    match write.open(&path){
      Ok(mut file)=>{file.write_all(bytes)?;file.sync_all()?;}
      Err(e) if e.kind()==std::io::ErrorKind::AlreadyExists=>{},
      Err(e)=>return Err(e.into())
    }
    let mut open=OpenOptions::new();open.read(true);
    #[cfg(windows)] {use std::os::windows::fs::OpenOptionsExt;open.share_mode(1).custom_flags(0x0020_0000);}
    let handle=open.open(&path)?;
    require(handle.metadata()?.is_file()&&!fs::symlink_metadata(&path)?.file_type().is_symlink(),"Redirected stage JAR")?;
    #[cfg(windows)] {use std::os::windows::fs::MetadataExt;require(handle.metadata()?.file_attributes()&0x400==0,"Reparse JAR")?;}
    #[cfg(unix)] {use std::os::unix::fs::MetadataExt;require(handle.metadata()?.nlink()==1,"Multiple links")?;}
    #[cfg(windows)] require(windows_links(&handle)?==1,"Multiple links")?;
    let pinned=Self{path,sha,handle,_root:root_pin};
    require(pinned.recheck()?==pinned.sha,"Stage digest mismatch")?;
    Ok(pinned)
  }
  fn recheck(&self)->Result<String>{
    use std::io::Seek;
    let mut file=self.handle.try_clone()?;file.rewind()?;
    let mut data=Vec::new();file.take((MAX+1) as u64).read_to_end(&mut data)?;
    require(data.len()<=MAX,"Stage size limit")?;
    let observed=digest(&data);
    // Verify current named path too (Linux fixture is not a write-protected sandbox).
    let current=File::open(&self.path)?;let mut data=Vec::new();current.take((MAX+1) as u64).read_to_end(&mut data)?;
    require(data.len()<=MAX&&digest(&data)==observed,"Stage path/handle changed")?;
    Ok(observed)
  }
}
#[cfg(windows)]
fn windows_links(file:&File)->Result<u32>{
  use std::{ffi::c_void,os::windows::io::AsRawHandle};
  #[repr(C)]struct Info{attributes:u32,created:[u32;2],accessed:[u32;2],written:[u32;2],volume:u32,high:u32,low:u32,links:u32,index_high:u32,index_low:u32}
  #[link(name="kernel32")]
  unsafe extern "system"{fn GetFileInformationByHandle(h:*mut c_void,p:*mut Info)->i32;}
  let mut info:Info=unsafe{std::mem::zeroed()};
  require(unsafe{GetFileInformationByHandle(file.as_raw_handle(),&mut info)}!=0,"Stage identity unavailable")?;
  Ok(info.links)
}
struct Verified{review:Review,jar:PinnedJar,entrypoint:String}
impl Verified{
  fn owned_fixture(review:&Review,jar:PinnedJar,java:&Path,verifier:&Path)->Result<Self>{
    require(jar.sha==review.sha&&jar.recheck()?==review.sha&&java.is_absolute()&&verifier.is_absolute(),"Review/fixture digest changed")?;
    let code=review.code.to_string();
    let result=Command::new(java).env_remove("JAVA_TOOL_OPTIONS").env_remove("JDK_JAVA_OPTIONS").env_remove("_JAVA_OPTIONS")
      .arg("-cp").arg(verifier).arg("VerifyJar").arg(&jar.path)
      .args([review.sha.as_str(),review.signer.as_str(),review.package.as_str(),code.as_str(),review.version.as_str(),review.library.as_str(),"owned-fixture"])
      .output()?;
    require(result.status.success()&&result.stdout.len()<=8192,"JAR signature/manifest/fixture inventory rejected")?;
    let output=std::str::from_utf8(&result.stdout)?.trim_end_matches(['\r','\n']);
    let fields=output.split('\t').collect::<Vec<_>>();
    require(fields.len()==9&&fields[0]=="ADMISSION"&&fields[1]==review.sha&&fields[2]==review.signer
      &&fields[3]==review.package&&fields[4]==review.code.to_string()&&fields[5]==review.version
      &&fields[6]==review.library&&fields[7]=="fixture.SourceFactory"
      &&fields[8].split(',').map(str::to_owned).collect::<BTreeSet<_>>()==review.ids
      &&jar.recheck()?==review.sha,"Unexpected verifier receipt or source inventory")?;
    Ok(Self{review:review.clone(),jar,entrypoint:fields[7].into()})
  }
}
#[cfg(test)]
mod tests{
  use super::*;
  use serde_json::json;
  fn catalogue(signer:&str,pkg:&str,code:i64,ids:&[&str])->Catalogue{
    serde_json::from_value(json!({"index":"https://fixture.invalid/index.pb","signing_key":signer,
      "packages":{(pkg):{"version":"1.6.1","code":code.to_string(),"library":"1.6","jar_url":"https://fixture.invalid/extension.jar",
      "sources":ids.iter().map(|id|json!({"id":id})).collect::<Vec<_>>()}}})).unwrap()
  }
  #[test]
  fn native_registry_signed_admission_and_atomic_rollback()->Result<()>{
    let root=PathBuf::from(std::env::var("TSUGI_REGISTRY_FIXTURE_ROOT")?);
    let java=PathBuf::from(std::env::var("TSUGI_REGISTRY_JAVA")?);
    let verifier=root.join("verifier");
    let signer=fs::read_to_string(root.join("signer.txt"))?.trim().to_owned();
    let pkg="eu.kanade.tachiyomi.extension.en.tsugilab";
    let other="eu.kanade.tachiyomi.extension.en.tsugilabother";
    let ids=["-9223372036854775808","9223372036854775807"];
    let catalog=catalogue(&signer,pkg,106001,&ids);
    let stage=root.join("stage");fs::create_dir(&stage)?;
    let dbpath=root.join("registry.sqlite");
    let mut reg=Registry::open(&dbpath)?;
    let bytes=|n:&str|fs::read(root.join(format!("{n}.jar"))).unwrap();
    let hash=digest(&bytes("v1"));
    assert!(reg.review(&catalog,pkg,&hash).is_err());
    reg.approve_repo(&catalog.index,&signer)?;
    assert!(reg.approve_repo(&catalog.index,&"0".repeat(64)).is_err());
    let review=reg.review(&catalog,pkg,&hash)?;
    let verify=|review:&Review,name:&str|Verified::owned_fixture(review,PinnedJar::stage(&stage,&bytes(name))?,&java,&verifier);
    for name in ["unsigned","extra","tampered","wrong-signer","bad-manifest","bad-class"]{
      let bad=reg.review(&catalog,pkg,&digest(&bytes(name)))?;
      assert!(verify(&bad,name).is_err(),"{name} unexpectedly admitted");
    }
    let v1=verify(&review,"v1")?;
    #[cfg(windows)]assert!(OpenOptions::new().write(true).open(&v1.jar.path).is_err());
    assert!(reg.activate(&review,&catalogue(&signer,pkg,106002,&ids),&v1).is_err());
    assert!(reg.active(pkg)?.is_none());
    reg.activate(&review,&catalog,&v1)?;
    assert_eq!(reg.active(pkg)?,Some((106001,hash.clone())));
    let changed=reg.review(&catalog,pkg,&digest(&bytes("same-version")))?;
    let changed=verify(&changed,"same-version")?;
    assert!(reg.activate(&changed.review,&catalog,&changed).is_err());
    let cat2=catalogue(&signer,pkg,106002,&ids);
    let review2=reg.review(&cat2,pkg,&digest(&bytes("v2")))?;
    let v2=verify(&review2,"v2")?;
    reg.activate(&review2,&cat2,&v2)?;
    assert!(reg.activate(&review,&catalog,&v1).is_err());
    let reduced=catalogue(&signer,pkg,106003,&ids[..1]);
    let mismatched=reg.review(&catalogue(&signer,pkg,106003,&ids),pkg,&digest(&bytes("removed-source")))?;
    assert!(verify(&mismatched,"removed-source").is_err());
    let less=reg.review(&reduced,pkg,&digest(&bytes("removed-source")))?;
    let less=verify(&less,"removed-source")?;
    assert!(reg.activate(&less.review,&reduced,&less).is_err());
    let conflict=catalogue(&signer,other,106001,&[ids[0]]);
    let collision=reg.review(&conflict,other,&digest(&bytes("other")))?;
    let collision=verify(&collision,"other")?;
    assert!(reg.activate(&collision.review,&conflict,&collision).is_err());
    assert!(reg.active(other)?.is_none());
    drop(reg);let reg=Registry::open(&dbpath)?;
    assert_eq!(reg.active(pkg)?,Some((106002,review2.sha.clone())));
    assert_eq!(v1.jar.recheck()?,hash);assert_eq!(v2.jar.recheck()?,review2.sha);
    let count:i64=reg.db.query_row("SELECT count(*) FROM source",[],|r|r.get(0))?;assert_eq!(count,2);
    println!("NATIVE_REGISTRY_OWNED_SIGNED_FIXTURE exact signer manifest class origin i64 source ids transaction rollback restart retained old version");
    Ok(())
  }
}

#[cfg(test)]
mod passive_komga {
  use super::*;
  const SHA:&str="d5818dc3b545d5758cd520922e70d4a170930951a54370c7babe60293cf70ff8";
  const CERT:&str="9add655a78e96c4ec7a53ef89dccb557cb5d767489fac5e785d671a5a75d4da2";
  const PKG:&str="eu.kanade.tachiyomi.extension.all.komga";
  const INDEX:&str="https://raw.githubusercontent.com/keiyoushi/extensions/465892bb658c5a71df7fdef21832d8439ecf9e12/index.pb";
  const JAR:&str="https://github.com/keiyoushi/extensions/releases/download/19bb42f-0/tachiyomi-all.komga-v1.6.78.jar";
  #[test]
  #[ignore="explicit passive public metadata/JAR fixture only; no publisher execution"]
  fn official_komga_passive_admission_no_class_loading()->Result<()>{
    let root=PathBuf::from(std::env::var("TSUGI_KOMGA_PASSIVE_ROOT")?);
    let java=PathBuf::from(std::env::var("TSUGI_REGISTRY_JAVA")?);
    let cat:Catalogue=serde_json::from_slice(&fs::read(root.join("catalogue.json"))?)?;
    assert_eq!(cat.index,INDEX);
    let registry=Registry::open(&root.join("passive-registry.sqlite"))?;
    assert!(registry.review(&cat,PKG,SHA).is_err());
    // Exact independent known publisher fingerprint, not blindly adopted from the catalogue.
    registry.approve_repo(INDEX,CERT)?;
    let review=registry.review(&cat,PKG,SHA)?;
    assert_eq!(review.signer,CERT);assert_eq!(review.jar,JAR);
    assert_eq!(review.code,106078);assert_eq!(review.version,"1.6.78");assert_eq!(review.library,"1.6");
    assert_eq!(review.ids,BTreeSet::from(["4508733312114627536".to_owned(),"8074481155021144106".to_owned(),"5132811728275817394".to_owned()]));
    let stage=root.join("stage");fs::create_dir(&stage)?;
    let jar=PinnedJar::stage(&stage,&fs::read(root.join("komga.jar"))?)?;
    assert_eq!(jar.sha,SHA);assert_eq!(jar.recheck()?,SHA);
    let mut command=Command::new(java);command.env_clear();
    #[cfg(windows)] for k in ["SystemRoot","WINDIR","SystemDrive"]{if let Some(v)=std::env::var_os(k){command.env(k,v);}}
    command.env("TMP",&root).env("TEMP",&root).env("HOME",&root).env("USERPROFILE",&root)
      .current_dir(&root).arg("-Xmx192m").arg("-Xlog:class+load=info:file=class-load.log").arg(format!("-Djava.io.tmpdir={}",root.display()))
      .arg("-cp").arg(root.join("verifier")).arg("VerifyKomga").arg(&jar.path);
    let result=command.output()?;
    if !result.status.success(){eprintln!("Passive authored verifier exit={:?} stderr={}",result.status.code(),String::from_utf8_lossy(&result.stderr[..result.stderr.len().min(4096)]));}
    require(result.status.success()&&result.stdout.len()<4096,"Passive JAR verification failed")?;
    let receipt=std::str::from_utf8(&result.stdout)?.trim_end_matches(['\r','\n']);
    let wanted=format!("PASSIVE_KOMGA\t{SHA}\t{CERT}\t{PKG}\t106078\t1.6.78\t1.6\tkeiyoushi.source.Generated\t191\t204");
    let aliases=receipt.strip_prefix(&(wanted+"\t")).ok_or("Unexpected passive receipt")?.parse::<u32>()?;
    assert!(aliases>0&&aliases<=191);
    println!("NATIVE_KOMGA_CASE_SENSITIVE_CLASS_ALIASES={aliases}");
    let loads=fs::read(root.join("class-load.log"))?;
    assert!(loads.len()<2*1024*1024);
    let loads=std::str::from_utf8(&loads)?;
    assert!(loads.contains("VerifyKomga")&&!loads.contains("keiyoushi.")&&!loads.contains("komga.jar")&&!loads.contains(&format!("{SHA}.jar")));
    assert_eq!(jar.recheck()?,SHA);
    // Passive verification deliberately does not construct Verified or activate a package.
    // Only a separately reviewed contained host inventory can authorize activation.
    assert!(registry.active(PKG)?.is_none());
    let count:i64=registry.db.query_row("SELECT count(*) FROM source",[],|r|r.get(0))?;assert_eq!(count,0);
    println!("NATIVE_KOMGA_PASSIVE_SIGNED_PAYLOADS=204 CLASSES=191 EXACT_METADATA_IDS=3 ACTIVE=0 NO_CLASS_LOADING");
    Ok(())
  }
}
