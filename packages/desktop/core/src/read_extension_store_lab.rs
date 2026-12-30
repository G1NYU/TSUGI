//! Private read-only extension-store metadata projection. Experimental native Reader only.
//! No extension admission, download, source request, trust write or runtime startup.
use super::{direct_index, field, valid_language, Wire};
use serde::{Deserialize, Serialize};
use std::{collections::{BTreeMap, BTreeSet}, io::Read, time::Duration};

const LIMIT: usize = 8 * 1024 * 1024;
const MAX_PACKAGES: usize = 10_000;
const MAX_SOURCES: usize = 20_000;
const MAX_PER_PACKAGE: usize = 256;
const INVALID: &str = "Invalid extension catalogue metadata.";
const DELEGATED: &str = "Delegated extension catalogue requires a separate reviewed index.";
type Result<T> = std::result::Result<T, &'static str>;

// The repository URL and fingerprint are descriptive provenance, never signature proof.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Catalogue {
    pub(crate) index: String,
    pub(crate) name: Option<String>,
    pub(crate) signing_key: Option<String>,
    pub(crate) packages: BTreeMap<String, Package>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Package {
    pub(crate) name: String,
    pub(crate) version: String,
    pub(crate) code: String,
    pub(crate) library: Option<String>,
    pub(crate) apk_url: Option<String>,
    pub(crate) jar_url: Option<String>,
    pub(crate) legacy_apk_filename: Option<String>,
    pub(crate) legacy_language: Option<String>,
    pub(crate) warning: Warning,
    pub(crate) sources: Vec<Source>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Source {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) language: String,
    pub(crate) home: String,
    pub(crate) mirrors: Vec<String>,
    pub(crate) message: Option<String>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) enum Warning { Unspecified, Safe, Mixed, Nsfw }

// Bounded metadata only. In particular home/mirror URLs can be HTTP, local or SMB;
// preserving them here does NOT grant permission to access them.
fn label(value: String, cap: usize, empty: bool) -> Result<String> {
    if value.len() > cap || (!empty && value.trim().is_empty())
        || value.chars().any(|c| c.is_control()) { return Err(INVALID); }
    Ok(value)
}
fn optional_label(value: Option<String>, cap: usize) -> Result<Option<String>> {
    value.map(|s| label(s, cap, false)).transpose()
}
fn artifact(value: Option<String>, suffix: &str) -> Result<Option<String>> {
    value.map(|s| {
        super::super::extension_download(&s, suffix).map_err(|_| INVALID)?;
        Ok(s)
    }).transpose()
}
#[derive(Deserialize)]
#[serde(untagged)]
enum ExactLong { Decimal(String), Number(i64) }
impl ExactLong {
    fn value(self) -> Result<i64> {
        match self {
            Self::Number(n) => Ok(n),
            Self::Decimal(s) => {
                let n: i64 = s.parse().map_err(|_| INVALID)?;
                if n.to_string() != s { return Err(INVALID); }
                Ok(n)
            }
        }
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModernSource {
    id: ExactLong,
    name: String,
    language: String,
    #[serde(default)] home_url: String,
    #[serde(default)] mirror_urls: Vec<String>,
    #[serde(default)] message: Option<String>,
}
impl ModernSource {
    fn project(self) -> Result<Source> {
        let id = self.id.value()?;
        if id == 0 || !valid_language(&self.language) || self.mirror_urls.len() > 64 { return Err(INVALID); }
        let mirrors = self.mirror_urls.into_iter().map(|s| label(s, 2048, false)).collect::<Result<Vec<_>>>()?;
        if mirrors.iter().collect::<BTreeSet<_>>().len() != mirrors.len() { return Err(INVALID); }
        Ok(Source { id: id.to_string(), name: label(self.name, 512, false)?, language: self.language,
            home: label(self.home_url, 2048, true)?, mirrors, message: optional_label(self.message, 4096)? })
    }
}
#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Resources {
    #[serde(default)] apk_url: Option<String>,
    #[serde(default)] jar_url: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModernRow {
    name: String,
    package_name: String,
    #[serde(default)] resources: Resources,
    extension_lib: String,
    version_code: ExactLong,
    version_name: String,
    content_warning: String,
    #[serde(default)] sources: Vec<ModernSource>,
}
fn warning(raw: &str) -> Result<Warning> {
    match raw.strip_prefix("CONTENT_WARNING_").unwrap_or(raw) {
        "UNSPECIFIED" => Ok(Warning::Unspecified), "SAFE" => Ok(Warning::Safe),
        "MIXED" => Ok(Warning::Mixed), "NSFW" => Ok(Warning::Nsfw), _ => Err(INVALID),
    }
}
impl ModernRow {
    fn project(self) -> Result<(String, Package)> {
        let code = self.version_code.value()?;
        if code <= 0 || self.sources.len() > MAX_PER_PACKAGE { return Err(INVALID); }
        Ok((self.package_name, Package {
            name: label(self.name, 512, false)?, version: label(self.version_name, 128, false)?,
            code: code.to_string(), library: Some(label(self.extension_lib, 32, false)?),
            apk_url: artifact(self.resources.apk_url, ".apk")?, jar_url: artifact(self.resources.jar_url, ".jar")?,
            legacy_apk_filename: None, legacy_language:None, warning: warning(&self.content_warning)?,
            sources: self.sources.into_iter().map(ModernSource::project).collect::<Result<_>>()?,
        }))
    }
}
#[derive(Deserialize)]
struct ModernList { extensions: Vec<ModernRow> }
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModernStore {
    name: String,
    signing_key: String,
    extension_list: Option<ModernList>,
    #[serde(default)] extension_list_url: Option<String>,
}
#[derive(Deserialize)]
struct LegacySource {
    id: ExactLong,
    name: String,
    lang: String,
    #[serde(rename = "baseUrl", default)] home: String,
}
#[derive(Deserialize)]
struct LegacyRow {
    name: String, pkg: String, apk: String, lang: String, version: String, code: ExactLong, nsfw: u8,
    #[serde(default)] sources: Option<Vec<LegacySource>>,
}
impl LegacyRow {
    fn project(self) -> Result<(String, Package)> {
        let code = self.code.value()?;
        if code <= 0 || !valid_language(&self.lang) || self.nsfw > 1 { return Err(INVALID); }
        let filename = self.apk;
        if filename.len() > 220 || !filename.ends_with(".apk") ||
            !filename.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b)) { return Err(INVALID); }
        let sources = self.sources.unwrap_or_default();
        if sources.len() > MAX_PER_PACKAGE { return Err(INVALID); }
        let sources = sources.into_iter().map(|s| ModernSource {
            id:s.id, name:s.name, language:s.lang, home_url:s.home, mirror_urls:vec![], message:None,
        }.project()).collect::<Result<Vec<_>>>()?;
        // Legacy catalogue filenames are not explicit artifact URLs. Retain the
        // filename only; never invent a JAR, a source id=0, or library version.
        Ok((self.pkg, Package { name:label(self.name,512,false)?, version:label(self.version,128,false)?,
            code:code.to_string(), library:None, apk_url:None, jar_url:None, legacy_apk_filename:Some(filename), legacy_language:Some(self.lang),
            warning:if self.nsfw==1 {Warning::Mixed} else {Warning::Safe}, sources }))
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LegacyMeta { name: String, signing_key_fingerprint: String }
#[derive(Deserialize)]
struct LegacyRepo { meta: LegacyMeta, #[serde(default)] index_v2: Option<String> }
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Document { Catalogue(Catalogue), LegacyMetadata { index: String, name: String, signing_key: String, suggested_index: Option<String> } }
#[derive(Deserialize)]
#[serde(untagged)]
enum JsonDocument { Modern(ModernStore), Legacy(Vec<LegacyRow>), LegacyRepo(LegacyRepo) }

fn catalogue(index: &str, name: Option<String>, key: Option<String>,
    rows: impl Iterator<Item=Result<(String, Package)>>) -> Result<Document> {
    let mut packages = BTreeMap::new();
    let mut ids = BTreeSet::new();
    for row in rows {
        let (pkg, entry) = row?;
        super::super::extension_package(&pkg).map_err(|_| INVALID)?;
        if packages.len() >= MAX_PACKAGES || packages.contains_key(&pkg) { return Err(INVALID); }
        for source in &entry.sources {
            if ids.len() >= MAX_SOURCES || !ids.insert(source.id.clone()) { return Err(INVALID); }
        }
        packages.insert(pkg, entry);
    }
    Ok(Document::Catalogue(Catalogue { index:index.to_owned(), name:optional_label(name,512)?,
        signing_key:optional_label(key,512)?, packages }))
}
fn modern(index: &str, store: ModernStore) -> Result<Document> {
    if store.extension_list_url.is_some() { return Err(DELEGATED); }
    let rows = store.extension_list.ok_or(INVALID)?.extensions;
    if rows.len() > MAX_PACKAGES { return Err(INVALID); }
    catalogue(index, Some(store.name), Some(store.signing_key), rows.into_iter().map(ModernRow::project))
}
fn json(index: &str, bytes: &[u8]) -> Result<Document> {
    match serde_json::from_slice::<JsonDocument>(bytes).map_err(|_| INVALID)? {
        JsonDocument::Modern(store) => modern(index, store),
        JsonDocument::Legacy(rows) => {
            if rows.len() > MAX_PACKAGES { return Err(INVALID); }
            catalogue(index,None,None,rows.into_iter().map(LegacyRow::project))
        }
        JsonDocument::LegacyRepo(store) => Ok(Document::LegacyMetadata { index:index.to_owned(),
            name:label(store.meta.name,512,false)?, signing_key:label(store.meta.signing_key_fingerprint,512,false)?,
            suggested_index:optional_label(store.index_v2,2048)? }),
    }
}

// Reuse the production wire decoder, with strict singleton/known-wire validation.
// Unknown fields are not interpreted as URLs, identities, or commands.
struct Pb<'a>(BTreeMap<u64, Vec<Wire<'a>>>);
impl<'a> Pb<'a> {
    fn parse(mut bytes: &'a [u8]) -> Result<Self> {
        let mut map: BTreeMap<u64, Vec<Wire<'a>>> = BTreeMap::new();
        let mut count=0;
        while !bytes.is_empty() {
            count+=1;
            if count > MAX_PACKAGES+128 { return Err(INVALID); }
            let (n,w)=field(&mut bytes).ok_or(INVALID)?;
            map.entry(n).or_default().push(w);
        }
        Ok(Self(map))
    }
    fn one(&self,n:u64)->Result<Option<&Wire<'a>>> {
        match self.0.get(&n).map(Vec::as_slice) {
            None => Ok(None), Some([w])=>Ok(Some(w)), _=>Err(INVALID),
        }
    }
    fn blob(&self,n:u64)->Result<Option<&'a [u8]>> {
        match self.one(n)? { None=>Ok(None),Some(Wire::Blob(b))=>Ok(Some(*b)),_=>Err(INVALID) }
    }
    fn string(&self,n:u64)->Result<Option<String>> {
        self.blob(n)?.map(|b| std::str::from_utf8(b).map(str::to_owned).map_err(|_| INVALID)).transpose()
    }
    fn required(&self,n:u64)->Result<String>{self.string(n)?.ok_or(INVALID)}
    fn number(&self,n:u64)->Result<i64>{
        match self.one(n)? { Some(Wire::Number(v))=>Ok(*v as i64),_=>Err(INVALID) }
    }
    fn many(&self,n:u64,cap:usize)->Result<Vec<&'a [u8]>>{
        let rows=self.0.get(&n).map(Vec::as_slice).unwrap_or_default();
        if rows.len()>cap{return Err(INVALID)}
        rows.iter().map(|w| match w {Wire::Blob(b)=>Ok(*b),_=>Err(INVALID)}).collect()
    }
}
fn pb_source(bytes:&[u8])->Result<ModernSource>{
    let s=Pb::parse(bytes)?;
    let mirrors=s.many(5,64)?.into_iter().map(|b|std::str::from_utf8(b).map(str::to_owned).map_err(|_|INVALID)).collect::<Result<_>>()?;
    Ok(ModernSource{id:ExactLong::Number(s.number(1)?),name:s.required(2)?,language:s.required(3)?,
        home_url:s.string(4)?.unwrap_or_default(),mirror_urls:mirrors,message:s.string(7)?})
}
fn pb_row(bytes:&[u8])->Result<ModernRow>{
    let r=Pb::parse(bytes)?;
    let resources = if let Some(raw)=r.blob(3)? { let a=Pb::parse(raw)?; Resources{apk_url:a.string(1)?,jar_url:a.string(501)?} }
        else { Resources::default() };
    let content_warning=match r.one(7)? {None|Some(Wire::Number(0))=>"UNSPECIFIED",Some(Wire::Number(1))=>"SAFE",
        Some(Wire::Number(2))=>"MIXED",Some(Wire::Number(3))=>"NSFW",_=>return Err(INVALID)}.to_owned();
    Ok(ModernRow{name:r.required(1)?,package_name:r.required(2)?,resources,extension_lib:r.required(4)?,
        version_code:ExactLong::Number(r.number(5)?),version_name:r.required(6)?,content_warning,
        sources:r.many(8,MAX_PER_PACKAGE)?.into_iter().map(pb_source).collect::<Result<_>>()?})
}
fn protobuf(index:&str,bytes:&[u8])->Result<Document>{
    let w=Pb::parse(bytes)?;
    if w.one(102)?.is_some(){return Err(DELEGATED)}
    let list=Pb::parse(w.blob(101)?.ok_or(INVALID)?)?;
    catalogue(index,Some(w.required(1)?),Some(w.required(3)?),
        list.many(1,MAX_PACKAGES)?.into_iter().map(|row|pb_row(row)?.project()))
}
fn decode(index:&str,bytes:&[u8],pb:bool)->Result<Document>{
    if bytes.len()>LIMIT{return Err(INVALID)}
    let expanded;
    let bytes=if bytes.starts_with(&[0x1f,0x8b]){
        let mut decoder=flate2::bufread::GzDecoder::new(bytes);
        let mut out=Vec::new();
        (&mut decoder).take((LIMIT+1) as u64).read_to_end(&mut out).map_err(|_|INVALID)?;
        if out.len()>LIMIT || !decoder.get_ref().is_empty(){return Err(INVALID)}
        expanded=out;expanded.as_slice()
    }else{bytes};
    if pb{protobuf(index,bytes)}else{json(index,bytes)}
}

/// No network: the native caller supplies bytes obtained through separately
/// reviewed transport. Preserve original registered identity and exact direct URL.
pub(crate) fn decode_native(index:&str,bytes:&[u8])->Result<(String,Document)>{
    let registered=super::super::repository_index(index)?;
    if registered.as_str()!=index{return Err(INVALID);}
    let direct=direct_index(index).ok_or(INVALID)?;
    let pb=registered.path().ends_with("/index.pb");
    Ok((direct.to_string(),decode(index,bytes,pb)?))
}
#[cfg(test)]
mod tests {
use super::*;
// A read-only native metadata proof uses the existing admitted index URL
// canonicalization; the current official JSON sibling is a fixed QA comparison
// only (production repository_index does not yet admit /index.json).
const OFFICIAL_PB: &str="https://raw.githubusercontent.com/keiyoushi/extensions/465892bb658c5a71df7fdef21832d8439ecf9e12/index.pb";
const OFFICIAL_JSON: &str="https://raw.githubusercontent.com/keiyoushi/extensions/465892bb658c5a71df7fdef21832d8439ecf9e12/index.json";
fn legacy_catalogue_sibling(index:&str)->Result<String>{
    let mut url=direct_index(index).ok_or(INVALID)?;
    if !url.path().ends_with("/repo.json"){return Err(INVALID)}
    let path=url.path().strip_suffix("/repo.json").ok_or(INVALID)?.to_owned()+"/index.min.json";
    url.set_path(&path);
    let sibling=url.to_string();
    direct_index(&sibling).ok_or(INVALID)?;
    Ok(sibling)
}
fn fetch_exact(index:&str)->Result<Vec<u8>>{
    let url=if index==OFFICIAL_JSON {url::Url::parse(index).map_err(|_|INVALID)?}
        else {direct_index(index).ok_or(INVALID)?};
    let agent:ureq::Agent=ureq::Agent::config_builder().https_only(true).proxy(None).max_redirects(0)
        .http_status_as_error(false).timeout_global(Some(Duration::from_secs(10))).build().into();
    let mut response=agent.get(url.as_str()).call().map_err(|_|INVALID)?;
    if response.status().as_u16()!=200{return Err(INVALID)}
    let mut bytes=Vec::new();
    response.body_mut().as_reader().take((LIMIT+1) as u64).read_to_end(&mut bytes).map_err(|_|INVALID)?;
    if bytes.len()>LIMIT{return Err(INVALID)}
    Ok(bytes)
}

fn unwrap_catalogue(doc:Document)->Catalogue{match doc{Document::Catalogue(c)=>c,_=>panic!("expected catalogue")}}
fn fixture()->serde_json::Value {serde_json::json!({"name":"Fixture","signingKey":"unverified metadata",
    "extensionList":{"extensions":[{"name":"Fixture","packageName":"org.fixture.example","resources":{
    "apkUrl":"https://example.org/a.apk","jarUrl":"https://example.org/a.jar"},"extensionLib":"1.6",
    "versionCode":"10","versionName":"1.6.10","contentWarning":"CONTENT_WARNING_MIXED",
    "sources":[{"id":"-9223372036854775808","name":"Source","language":"en","homeUrl":"smb://example.local/path",
    "mirrorUrls":["http://localhost:80"]},{"id":"9223372036854775807","name":"Other","language":"fr","homeUrl":"https://example.org/a"}]}]}})}
fn project_fixture(value:&serde_json::Value)->Result<Document>{decode("https://example.org/index.pb",&serde_json::to_vec(value).unwrap(),false)}

#[test]
fn modern_exact_decimal_identity_and_untrusted_urls(){
    let c=unwrap_catalogue(project_fixture(&fixture()).unwrap());
    let p=&c.packages["org.fixture.example"];
    assert_eq!(p.sources[0].id,i64::MIN.to_string());assert_eq!(p.sources[1].id,i64::MAX.to_string());
    assert_eq!(p.sources[0].home,"smb://example.local/path");assert_eq!(p.sources[0].mirrors,["http://localhost:80"]);
    assert_eq!(p.jar_url.as_deref(),Some("https://example.org/a.jar"));
    assert_eq!(serde_json::to_value(p).unwrap()["sources"][0]["id"],i64::MIN.to_string());
    let mut x=fixture();x["extensionList"]["extensions"][0]["resources"].as_object_mut().unwrap().remove("jarUrl");
    assert!(unwrap_catalogue(project_fixture(&x).unwrap()).packages["org.fixture.example"].jar_url.is_none());
    for id in ["0","01","+1","1.0","9223372036854775808","-9223372036854775809"]{
        let mut x=fixture();x["extensionList"]["extensions"][0]["sources"][0]["id"]=serde_json::json!(id);
        assert!(project_fixture(&x).is_err());
    }
    for uri in ["http://example.org/a.jar","https://127.0.0.1/a.jar","https://example.org/a.jar?q=secret","https://user@example.org/a.jar","https://example.org/a.apk"]{
        let mut x=fixture();x["extensionList"]["extensions"][0]["resources"]["jarUrl"]=serde_json::json!(uri);
        assert!(project_fixture(&x).is_err());
    }
    let mut x=fixture();x["extensionList"]["extensions"][0]["sources"][0]["id"]=serde_json::json!(i64::MAX);
    assert!(project_fixture(&x).is_err(),"duplicate source");
    let mut x=fixture();let duplicate=x["extensionList"]["extensions"][0].clone();
    x["extensionList"]["extensions"].as_array_mut().unwrap().push(duplicate);
    assert!(project_fixture(&x).is_err(),"duplicate package");
    let mut x=fixture();x["extensionListUrl"]=serde_json::json!("https://other.invalid/catalogue");
    assert_eq!(project_fixture(&x).unwrap_err(),DELEGATED);
    assert!(decode("fixture",br#"{"name":"one","name":"two","signingKey":"x","extensionList":{"extensions":[]}}"#,false).is_err());
}
#[test]
fn legacy_no_invented_jar_source_or_delegation(){
    let bytes=br#"[{"name":"Fixture","pkg":"org.fixture.legacy","apk":"fixture.apk","lang":"en","version":"1.4.1","code":7,"nsfw":0},
      {"name":"Fixture 2","pkg":"org.fixture.other","apk":"other.apk","lang":"all","version":"1.4.1","code":"8","nsfw":1,
      "sources":[{"id":-9223372036854775808,"name":"Old","lang":"en","baseUrl":"https://example.org"}]}]"#;
    let c=unwrap_catalogue(decode("fixture",bytes,false).unwrap());
    let p=&c.packages["org.fixture.legacy"];assert!(p.sources.is_empty()&&p.jar_url.is_none()&&p.apk_url.is_none()&&p.library.is_none());
    assert_eq!(p.legacy_apk_filename.as_deref(),Some("fixture.apk"));
    assert_eq!(c.packages["org.fixture.other"].sources[0].id,i64::MIN.to_string());
    let meta=decode("https://example.org/repo.json",br#"{"meta":{"name":"Old","signingKeyFingerprint":"not verified"},"index_v2":"https://other.invalid/index.pb"}"#,false).unwrap();
    assert!(matches!(meta,Document::LegacyMetadata{suggested_index:Some(_),..}));
    assert_eq!(legacy_catalogue_sibling("https://example.org/a/repo.json").unwrap(),"https://example.org/a/index.min.json");
    assert_eq!(legacy_catalogue_sibling("https://github.com/test/repo/raw/branch/repo.json").unwrap(),"https://raw.githubusercontent.com/test/repo/branch/index.min.json");
    assert!(legacy_catalogue_sibling("https://example.org/repo.json?next=/other").is_err());
    assert!(direct_index("http://127.0.0.1/index.pb").is_none());
    assert!(direct_index("https://github.com/test/repo/raw/branch/index.pb").unwrap().as_str().starts_with("https://raw.githubusercontent.com/"));
}
fn vi(mut n:u64)->Vec<u8>{let mut a=vec![];while n>127{a.push((n as u8&127)|128);n>>=7;}a.push(n as u8);a}
fn num(n:u64,v:u64)->Vec<u8>{let mut a=vi(n<<3);a.extend(vi(v));a}
fn blob(n:u64,b:&[u8])->Vec<u8>{let mut a=vi((n<<3)|2);a.extend(vi(b.len() as u64));a.extend(b);a}
fn pb_fixture()->Vec<u8>{
    let mut s= num(1,i64::MIN as u64);s.extend(blob(2,b"Source"));s.extend(blob(3,b"en"));
    let mut row=blob(1,b"Fixture");row.extend(blob(2,b"org.fixture.pb"));row.extend(blob(4,b"1.6"));row.extend(num(5,10));row.extend(blob(6,b"1.6.10"));row.extend(num(7,2));row.extend(blob(8,&s));
    let mut root=blob(1,b"Fixture");root.extend(blob(3,b"unverified"));root.extend(blob(101,&blob(1,&row)));root
}
#[test]
fn pb_signed_wire_duplicate_truncation_and_gzip_bounds(){
    let p=pb_fixture();let c=unwrap_catalogue(decode("fixture",&p,true).unwrap());
    assert_eq!(c.packages["org.fixture.pb"].sources[0].id,i64::MIN.to_string());
    assert!(decode("fixture",&p[..p.len()-1],true).is_err());
    let mut dup=p.clone();dup.extend(blob(3,b"duplicate"));assert!(decode("fixture",&dup,true).is_err());
    let mut delegated=p.clone();delegated.extend(blob(102,b"https://other.invalid/index.pb"));
    assert_eq!(decode("fixture",&delegated,true).unwrap_err(),DELEGATED);
    let mut bad=p.clone();bad.extend([0xff;11]);assert!(decode("fixture",&bad,true).is_err());
    use std::io::Write;
    let mut z=flate2::write::GzEncoder::new(Vec::new(),flate2::Compression::fast());z.write_all(&p).unwrap();let gzip=z.finish().unwrap();
    assert_eq!(decode("fixture",&gzip,true).unwrap(),decode("fixture",&p,true).unwrap());
    let mut trailing=gzip.clone();trailing.push(0);assert!(decode("fixture",&trailing,true).is_err());
    assert!(decode("fixture",&vec![0;LIMIT+1],true).is_err());
    let mut z=flate2::write::GzEncoder::new(Vec::new(),flate2::Compression::fast());z.write_all(&vec![0;LIMIT+1]).unwrap();
    assert!(decode("fixture",&z.finish().unwrap(),true).is_err());
}
#[test]
#[ignore="actual exact published metadata, no artifact or provider requests"]
fn actual_official_pb_json_metadata_parity(){
    use sha2::{Digest,Sha256};
    let pb=fetch_exact(OFFICIAL_PB).unwrap();let js=fetch_exact(OFFICIAL_JSON).unwrap();
    assert_eq!(pb.len(),136616);assert_eq!(js.len(),1891428);
    assert_eq!(format!("{:x}",Sha256::digest(&pb)),"0dd3d7e33f881ec119d20d2be3f3cf0c826fc87ca97e606dea4196b7d96c6f2e");
    assert_eq!(format!("{:x}",Sha256::digest(&js)),"12798723a7c1d1e209affc7a5666c823fd33d08b8ededc9099821e2946d6fa7c");
    let a=unwrap_catalogue(decode(OFFICIAL_PB,&pb,true).unwrap());let b=unwrap_catalogue(decode(OFFICIAL_JSON,&js,false).unwrap());
    assert_eq!(a.name,b.name);assert_eq!(a.signing_key,b.signing_key);
    assert_eq!(a.signing_key.as_deref(),Some("9add655a78e96c4ec7a53ef89dccb557cb5d767489fac5e785d671a5a75d4da2"));
    assert_eq!(a.packages,b.packages);assert_eq!(a.packages.len(),1840);
    assert!(a.packages.values().all(|p|p.jar_url.is_some()&&p.apk_url.is_some()&&p.library.as_deref()==Some("1.6")));
    let sources:Vec<_>=a.packages.values().flat_map(|p|&p.sources).collect();
    assert_eq!(sources.len(),2963);assert_eq!(sources.iter().filter(|s|s.id.parse::<i64>().unwrap().unsigned_abs()>9_007_199_254_740_991).count(),2955);
    assert_eq!(sources.iter().filter(|s|!s.mirrors.is_empty()).count(),243);
    println!("NATIVE_STORE_EXACT_PB_JSON_PARITY packages=1840 sources=2963 unsafe_js_ids=2955 explicit_jar_apk=1840");
}

}
