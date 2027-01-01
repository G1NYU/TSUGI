//! Native-reviewed, data-driven source families. The repository/extension may
//! describe home URLs, never supply this policy. The native trusted catalog
//! pins the exact manifest SHA; approval persists separately per source.
use super::*;
use super::profiles::{CatalogueMode,CatalogueTarget,StoredMangaTarget,StoredChapterTarget,StoredPageLocator,
    ReviewedSourceBroker,AdmittedSource,fixed_reviewed_info,reviewed_package_artifact};
use sha2::{Digest,Sha256};
use std::collections::{BTreeMap,BTreeSet};

const MAX_POLICY:usize=256*1024;
const MAX_PAGE:u32=4096;
const MAX_ROUTES:usize=24;
const MAX_ORIGINS:usize=16;
pub(crate) const POPULAR:u32=1;
pub(crate) const SEARCH:u32=2;
pub(crate) const DETAILS:u32=4;
pub(crate) const PAGES:u32=8;
pub(crate) const IMAGE:u32=16;

#[derive(Clone,Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest{schema:u8,package:String,version_code:i64,package_sha256:String,sources:Vec<SourceSpec>}
#[derive(Clone,Deserialize)]
#[serde(deny_unknown_fields)]
struct SourceSpec{
    id:String,#[serde(default)]family:Family,#[serde(default)]dynamic_media:bool,rate_ms:u64,manga_locator:Option<String>,chapter_locator:Option<String>,
    routes:Vec<RouteSpec>,media:Vec<MediaSpec>,
    #[serde(default)] page_resolver:Vec<MediaSpec>,
    // Opt-in reviewed single literal manga/chapter with finite ordered image rows.
    #[serde(default)] exact_static_chapter:bool,
    // Explicit reviewed in-memory search/popular capability; not an origin.
    #[serde(default)]local_catalogue:Vec<Mode>,
}
impl SourceSpec{
    fn exact_static_scope(&self)->Option<(&str,&str)>{
        if !self.exact_static_chapter{return None}
        Some((self.manga_locator.as_deref()?,self.chapter_locator.as_deref()?))
    }
}
#[derive(Clone,Copy,Default,PartialEq,Eq,Deserialize)]
#[serde(rename_all="snake_case")]
enum Family{#[default] Declarative,ReviewedFixed}
#[derive(Clone,Copy,PartialEq,Eq,Deserialize)]
#[serde(rename_all="snake_case")]
enum Mode{Popular,Search,Details,Pages}
impl Mode{
    fn bit(self)->u32{match self{Self::Popular=>POPULAR,Self::Search=>SEARCH,Self::Details=>DETAILS,Self::Pages=>PAGES}}
    fn op(self)->ReaderOp{match self{Self::Popular|Self::Search=>ReaderOp::Catalogue,Self::Details=>ReaderOp::Details,Self::Pages=>ReaderOp::Pages}}
}
#[derive(Clone,Deserialize)]
#[serde(deny_unknown_fields)]
struct RouteSpec{
    mode:Mode,origin:String,path:String,#[serde(default)] head:bool,query:Vec<QuerySpec>,
    #[serde(default)] queryless_search:bool,
    // Shared independently reviewed first-page Popular literal; never a new origin or path.
    #[serde(default)] shared_auxiliary:bool,
    #[serde(default)] max_response_bytes:Option<usize>,
}
#[derive(Clone,Deserialize)]
#[serde(deny_unknown_fields)]
struct QuerySpec{key:String,value:QueryValue}
#[derive(Clone,Deserialize)]
#[serde(tag="kind",rename_all="snake_case",deny_unknown_fields)]
enum QueryValue{
    Fixed{value:String},Page{#[serde(default)]omit_first:bool},Offset{size:u16},Search,
    MangaSegment{index:u8},ChapterSegment{index:u8},
}
#[derive(Clone,Deserialize)]
#[serde(deny_unknown_fields)]
struct MediaSpec{origin:String,path:String}

/// Only obtained through exact trusted catalog bytes + native admitted package
/// identity. The caller must obtain expected_digest from the app-owned,
/// independently reviewed catalog, never from the extension or renderer.
pub(crate) struct PolicyDescriptor{
    catalog_digest:[u8;32],package:String,version_code:i64,package_sha256:[u8;32],
    source_ids:BTreeSet<String>,source:i64,spec:SourceSpec,
    metadata_origins:Vec<String>,media_origins:Vec<String>,capabilities:u32,
}
impl PolicyDescriptor{
    pub(crate) fn catalog_digest(&self)->[u8;32]{self.catalog_digest}
    pub(crate) fn package(&self)->&str{&self.package}
    pub(crate) fn version_code(&self)->i64{self.version_code}
    pub(crate) fn package_sha256(&self)->[u8;32]{self.package_sha256}
    pub(crate) fn source_ids(&self)->&BTreeSet<String>{&self.source_ids}
    pub(crate) fn source(&self)->i64{self.source}
    pub(crate) fn metadata_origins(&self)->&[String]{&self.metadata_origins}
    pub(crate) fn media_origins(&self)->&[String]{&self.media_origins}
    pub(crate) fn capabilities(&self)->u32{self.capabilities}
    pub(crate) fn reviewable_media(&self)->bool{self.spec.dynamic_media}
    // Native projection can withhold unsupported rows without claiming the
    // whole source/language inventory is readable. Legacy modes unchanged.
    pub(crate) fn exact_static_scope(&self)->Option<(&str,&str)>{self.spec.exact_static_scope()}
    pub(crate) fn permits_manga_locator(&self,raw:&str)->bool{!self.spec.exact_static_chapter||self.spec.manga_locator.as_deref()==Some(raw)}
    pub(crate) fn permits_chapter_locator(&self,raw:&str)->bool{!self.spec.exact_static_chapter||self.spec.chapter_locator.as_deref()==Some(raw)}

}
pub(crate) struct SourceApproval<'a>{
    pub(crate) source:i64,pub(crate) package:&'a str,pub(crate) version_code:i64,
    pub(crate) package_sha256:[u8;32],pub(crate) catalog_digest:[u8;32],
    pub(crate) metadata_origins:&'a [String],pub(crate) media_origins:&'a [String],
    pub(crate) capabilities:u32,
}
fn encode_sha(bytes:[u8;32])->String{bytes.iter().map(|b|format!("{b:02x}")).collect()}
fn origin(raw:&str)->Result<String,Failure>{
    let u=public_url(raw)?;
    if u.query().is_some()||u.path()!="/"||u.origin().ascii_serialization()!=raw{return Err(Failure::Rejected)}
    Ok(raw.to_owned())
}
fn safe_segment(s:&str)->bool{
    !s.is_empty()&&s.len()<=128&&!matches!(s,"."|"..")&&s.bytes().all(|b|b.is_ascii_alphanumeric()||matches!(b,b'_'|b'-'|b'.'))
}
fn sensitive(s:&str)->bool{
    matches!(s.to_ascii_lowercase().as_str(),"login"|"logout"|"account"|"accounts"|"auth"|"oauth"|"admin"|"settings"|"profile"|"password"|"token"|"session"|"cookies")
}
fn query_key(s:&str)->bool{
    let low=s.to_ascii_lowercase();
    !s.is_empty()&&s.len()<=48&&s.bytes().all(|b|b.is_ascii_alphanumeric()||matches!(b,b'_'|b'-'|b'.'))&&
        low!="key"&&low!="auth"&&!["token","password","secret","signature","cookie","session","authorization","apikey","api_key","api-key","credential"].iter().any(|v|low.contains(v))
}
fn split_pattern(s:&str,absolute:bool)->Result<Vec<&str>,Failure>{
    if s.is_empty()||s.len()>2048||s.starts_with('/')!=absolute||s.contains("//"){return Err(Failure::Rejected)}
    let parts=s.split('/').collect::<Vec<_>>();
    if parts.len()>16{return Err(Failure::Rejected)}
    for (i,p) in parts.iter().enumerate(){
        if p.is_empty(){if i==0&&absolute||i+1==parts.len(){continue}else{return Err(Failure::Rejected)}}
        if !(safe_segment(p)&&!sensitive(p))&&!(p.starts_with('{')&&p.ends_with('}')){return Err(Failure::Rejected)}
    }
    Ok(parts)
}
fn locator(pattern:&str,raw:&str)->Result<Vec<String>,Failure>{
    let a=split_pattern(pattern,pattern.starts_with('/'))?;
    let b=raw.split('/').collect::<Vec<_>>();
    if a.len()!=b.len()||raw.len()>MAX_URL{return Err(Failure::Rejected)}
    let mut ids=Vec::new();
    for(p,v)in a.iter().zip(b){
        if *p=="{id}"{
            if !safe_segment(v)||sensitive(v)||ids.len()>=4{return Err(Failure::Rejected)}
            ids.push(v.to_owned());
        }else if *p!=v||p.contains('{'){return Err(Failure::Rejected)}
    }
    if ids.is_empty(){return Err(Failure::Rejected)}
    Ok(ids)
}
fn manga_locator(pattern:&str,raw:&str)->Result<Vec<String>,Failure>{
    // Reviewed singleton source declares exactly `/`; a native stored manga
    // handle still binds source/JAR/generation. No arbitrary fixed locator.
    if pattern=="/"{if raw=="/"{return Ok(Vec::new())}return Err(Failure::Rejected)}
    locator(pattern,raw)
}
fn exact_literal_locator(pattern:&str,raw:&str)->Result<Vec<String>,Failure>{
    split_pattern(pattern,pattern.starts_with('/'))?;
    if pattern=="/"||pattern.ends_with('/')||pattern.contains('{')||pattern.contains('}')||raw!=pattern{return Err(Failure::Rejected)}
    Ok(Vec::new())
}
fn locator_count(pattern:&str)->Result<usize,Failure>{
    let parts=split_pattern(pattern,pattern.starts_with('/'))?;
    let count=parts.iter().filter(|p|**p=="{id}").count();
    if !(1..=4).contains(&count)||parts.iter().any(|p|p.contains('{')&&*p!="{id}"){return Err(Failure::Rejected)}
    Ok(count)
}
fn part_index(token:&str,prefix:char)->Option<usize>{
    let raw=token.strip_prefix('{')?.strip_suffix('}')?.strip_prefix(prefix)?;
    let n=raw.parse::<usize>().ok()?;(n<4&&n.to_string()==raw).then_some(n)
}
// Exact literal JSON suffix, not arbitrary template expansion.
fn json_part_index(token:&str,prefix:char)->Option<usize>{
    let raw=token.strip_prefix('{')?.strip_suffix(":json}")?.strip_prefix(prefix)?;
    let n=raw.parse::<usize>().ok()?;(n<4&&n.to_string()==raw).then_some(n)
}
fn validate_route(r:&RouteSpec,manga:usize,chapter:usize,singleton_manga:bool,exact_chapter:Option<&str>)->Result<(),Failure>{
    origin(&r.origin)?;
    let path=split_pattern(&r.path,true)?;
    if let Some(chapter_path)=exact_chapter{
        // Every route is a literal closed GET with an explicit finite body cap.
        if r.head||r.queryless_search||!r.query.is_empty()||r.path=="/"||r.path.ends_with('/')||r.path.contains('{')||r.path.contains('}')||
            !r.max_response_bytes.is_some_and(|n|(1..=MAX_DOCUMENT.min(256*1024)).contains(&n))||
            r.mode==Mode::Search||r.shared_auxiliary&&r.mode!=Mode::Details||r.mode==Mode::Pages&&r.path!=chapter_path{return Err(Failure::Rejected)}
        return Ok(())
    }
    if r.max_response_bytes.is_some(){return Err(Failure::Rejected)}
    if r.shared_auxiliary {
        if !matches!(r.mode,Mode::Details|Mode::Pages)||r.head||r.queryless_search||!r.query.is_empty()||
            r.path=="/"||r.path.contains('{')||r.path.contains('}') {return Err(Failure::Rejected)}
        return Ok(())
    }
    // Source filters the exact already-reviewed popular catalogue on device.
    // This is one fixed first-page GET, not a local no-callback mode or wildcard.
    if r.queryless_search && (r.mode!=Mode::Search||r.head||!r.query.is_empty()||
        r.path.contains('{')||r.path.contains('}')){return Err(Failure::Rejected)}
    let (mut uses_manga,mut uses_chapter,mut uses_search)=(false,false,false);
    for p in path{
        if !p.contains('{'){continue}
        if p=="{page}"&&matches!(r.mode,Mode::Popular|Mode::Search){continue}
        if p=="{search}"&&r.mode==Mode::Search&&!uses_search{uses_search=true;continue}
        if let Some(i)=part_index(p,'m').or_else(||json_part_index(p,'m')){if i<manga&&matches!(r.mode,Mode::Details|Mode::Pages){uses_manga=true;continue}}
        if let Some(i)=part_index(p,'c').or_else(||json_part_index(p,'c')){if i<chapter&&r.mode==Mode::Pages{uses_chapter=true;continue}}
        return Err(Failure::Rejected)
    }
    if r.query.len()>16{return Err(Failure::Rejected)}
    let mut keys=BTreeSet::new();
    for q in &r.query{
        if !query_key(&q.key)||!keys.insert(q.key.as_str()){return Err(Failure::Rejected)}
        match &q.value{
            QueryValue::Fixed{value} if value.len()<=1024&&!value.chars().any(|c|c.is_control())=>{},
            QueryValue::Page{..} if matches!(r.mode,Mode::Popular|Mode::Search)=>{},
            QueryValue::Offset{size} if (1..=256).contains(size)&&matches!(r.mode,Mode::Popular|Mode::Search)=>{},
            QueryValue::Search if r.mode==Mode::Search&&!uses_search=>uses_search=true,
            QueryValue::MangaSegment{index} if usize::from(*index)<manga&&matches!(r.mode,Mode::Details|Mode::Pages)=>uses_manga=true,
            QueryValue::ChapterSegment{index} if usize::from(*index)<chapter&&r.mode==Mode::Pages=>uses_chapter=true,
            _=>return Err(Failure::Rejected),
        }
    }
    if r.mode==Mode::Details&&!uses_manga&&!(singleton_manga&&r.path=="/"&&r.query.is_empty())||r.mode==Mode::Pages&&!uses_chapter||r.mode==Mode::Search&&!uses_search&&!r.queryless_search{return Err(Failure::Rejected)}
    Ok(())
}
fn validate_media(m:&MediaSpec)->Result<(),Failure>{
    origin(&m.origin)?;
    let parts=split_pattern(&m.path,true)?;
    // No origin-wide /{id}: media is independently reviewed under a
    // concrete dedicated directory and bound to the exact selected page.
    if parts.len()<3||!parts.get(1).is_some_and(|p|safe_segment(p)&&!sensitive(p))||
        parts.iter().any(|p|p.contains('{')&&*p!="{id}"){return Err(Failure::Rejected)}
    Ok(())
}
pub(crate) fn load_reviewed_policy(bytes:&[u8],expected_digest:[u8;32],package:&str,version_code:i64,
    package_sha256:[u8;32],source_ids:&BTreeSet<String>)->Result<Vec<PolicyDescriptor>,Failure>{
    if bytes.is_empty()||bytes.len()>MAX_POLICY||expected_digest==[0;32]||<[u8;32]>::from(Sha256::digest(bytes))!=expected_digest||
        package_sha256==[0;32]||package.is_empty()||package.len()>240||version_code<=0||source_ids.is_empty()||source_ids.len()>256{return Err(Failure::Rejected)}
    let m:Manifest=serde_json::from_slice(bytes).map_err(|_|Failure::Rejected)?;
    if m.schema!=1||m.package!=package||m.version_code!=version_code||m.package_sha256!=encode_sha(package_sha256)||
        m.sources.len()!=source_ids.len(){return Err(Failure::Rejected)}
    let mut seen=BTreeSet::new();let mut result=Vec::new();
    for spec in m.sources{
        let source=spec.id.parse::<i64>().map_err(|_|Failure::Rejected)?;
        if source==0||source.to_string()!=spec.id||!source_ids.contains(&spec.id)||!seen.insert(spec.id.clone())||
            !(250..=2000).contains(&spec.rate_ms)||spec.routes.len()>MAX_ROUTES||spec.media.len()>MAX_ROUTES||spec.page_resolver.len()>MAX_ROUTES{return Err(Failure::Rejected)}
        let mut metadata_origins=BTreeSet::new();let mut media_origins=BTreeSet::new();let mut capabilities=0;
        if spec.family==Family::ReviewedFixed{
            // Exact previously reviewed source-specific transport semantics.
            // No arbitrary route or new media permission can ride on this row.
            if !reviewed_package_artifact(package,version_code,&m.package_sha256,source_ids)||
                spec.manga_locator.is_some()||spec.chapter_locator.is_some()||!spec.routes.is_empty()||!spec.media.is_empty()||!spec.page_resolver.is_empty()||!spec.local_catalogue.is_empty()||spec.exact_static_chapter{return Err(Failure::Rejected)}
            let (origin,rate,pages)=fixed_reviewed_info(source,package,version_code,package_sha256).ok_or(Failure::Rejected)?;
            if rate!=spec.rate_ms||spec.dynamic_media&&!pages{return Err(Failure::Rejected)}
            metadata_origins.insert(origin.to_owned());capabilities=POPULAR|SEARCH|DETAILS|(if pages{PAGES}else{0});
        }else{
            let exact_chapter=if spec.exact_static_chapter{
                let m=spec.manga_locator.as_deref().ok_or(Failure::Rejected)?;
                let c=spec.chapter_locator.as_deref().ok_or(Failure::Rejected)?;
                exact_literal_locator(m,m)?;exact_literal_locator(c,c)?;
                if !c.starts_with('/')||spec.dynamic_media||!spec.local_catalogue.is_empty()||!spec.page_resolver.is_empty()||spec.media.is_empty(){return Err(Failure::Rejected)}
                Some(c)
            }else{None};
            let singleton_manga=spec.manga_locator.as_deref()==Some("/");
            let manga=if singleton_manga||exact_chapter.is_some(){0}else{spec.manga_locator.as_deref().map(locator_count).transpose()?.unwrap_or(0)};
            let chapter=if exact_chapter.is_some(){0}else{spec.chapter_locator.as_deref().map(locator_count).transpose()?.unwrap_or(0)};
            let mut routes=BTreeSet::new();let mut media_routes=BTreeSet::new();
            for r in &spec.routes{
                validate_route(r,manga,chapter,singleton_manga,exact_chapter)?;
                if !routes.insert((r.mode.bit(),r.origin.as_str(),r.path.as_str())){return Err(Failure::Rejected)}
                metadata_origins.insert(r.origin.clone());capabilities|=r.mode.bit();
            }
            // Shared auxiliary is a finite literal already independently reviewed for Popular.
            // A real bound primary route in the same mode and same origin is mandatory.
            for aux in spec.routes.iter().filter(|r|r.shared_auxiliary){
                if !spec.routes.iter().any(|r|r.mode==Mode::Popular&&r.origin==aux.origin&&r.path==aux.path&&
                    !r.shared_auxiliary&&!r.head&&!r.queryless_search&&r.query.is_empty())||
                    !spec.routes.iter().any(|r|r.mode==aux.mode&&r.origin==aux.origin&&!r.shared_auxiliary&&
                        (exact_chapter.is_some()&&aux.mode==Mode::Details||r.path.contains("{m")&&aux.mode==Mode::Details||r.path.contains("{c")&&aux.mode==Mode::Pages||
                        r.query.iter().any(|q|match (&q.value,aux.mode){
                            (QueryValue::MangaSegment{..},Mode::Details)|(QueryValue::ChapterSegment{..},Mode::Pages)=>true,_=>false
                        }))){
                    return Err(Failure::Rejected)
                }
            }
            // Queryless search cannot add a route or origin that Popular has
            // not already independently declared. No mixed search alternatives.
            if let Some(search)=spec.routes.iter().find(|r|r.queryless_search){
                if spec.routes.iter().filter(|r|r.mode==Mode::Search).count()!=1||
                    !spec.routes.iter().any(|r|r.mode==Mode::Popular&&r.origin==search.origin&&
                        r.path==search.path&&!r.head&&r.query.is_empty()){
                    return Err(Failure::Rejected)
                }
            }
            // Local catalogue is typed, never a placeholder network route.
            // Require other metadata routes; current durable source review
            // remains mandatory and cannot be fabricated from a local mode.
            for mode in &spec.local_catalogue{
                let bit=mode.bit();
                if !matches!(mode,Mode::Popular|Mode::Search)||capabilities&bit!=0||metadata_origins.is_empty(){return Err(Failure::Rejected)}
                capabilities|=bit;
            }
            for r in &spec.media{
                validate_media(r)?;
                if exact_chapter.is_some()&&(r.path.contains('{')||r.path.contains('}')||r.path.ends_with('/')){return Err(Failure::Rejected)}
                if !media_routes.insert((r.origin.as_str(),r.path.as_str())){return Err(Failure::Rejected)}media_origins.insert(r.origin.clone());
            }
            if exact_chapter.is_some(){
                // Literal chapter grants only the given ordered media inventory, same reviewed origin.
                if metadata_origins.len()!=1||metadata_origins!=media_origins||capabilities!=(POPULAR|DETAILS|PAGES)||
                    spec.routes.iter().filter(|r|r.mode==Mode::Pages).count()!=1||
                    !spec.routes.iter().any(|r|r.mode==Mode::Details&&!r.shared_auxiliary){return Err(Failure::Rejected)}
            }
            if spec.dynamic_media&&(capabilities&PAGES==0||(manga==0&&!singleton_manga)||chapter==0){return Err(Failure::Rejected)}
            // A resolver grants no new origin and requires static exact media policy.
            if !spec.page_resolver.is_empty(){
                if spec.dynamic_media||spec.media.is_empty()||capabilities&PAGES==0{return Err(Failure::Rejected)}
                let mut unique=BTreeSet::new();
                for r in &spec.page_resolver{
                    validate_media(r)?;
                    if !metadata_origins.contains(&r.origin)||!unique.insert((r.origin.as_str(),r.path.as_str())){return Err(Failure::Rejected)}
                }
            }
            if !spec.media.is_empty(){
                if capabilities&PAGES==0||exact_chapter.is_none()&&((manga==0&&!singleton_manga)||chapter==0){return Err(Failure::Rejected)}
                capabilities|=IMAGE;
            }
        }
        if metadata_origins.len()>MAX_ORIGINS||media_origins.len()>MAX_ORIGINS{return Err(Failure::Rejected)}
        result.push(PolicyDescriptor{catalog_digest:expected_digest,package:package.into(),version_code,package_sha256,source_ids:source_ids.clone(),
            source,spec,metadata_origins:metadata_origins.into_iter().collect(),media_origins:media_origins.into_iter().collect(),capabilities});
    }
    if seen!=*source_ids{return Err(Failure::Rejected)}
    Ok(result)
}
struct Context<'a>{page:u32,search:Option<&'a str>,manga:&'a [String],chapter:&'a [String]}
fn segment<'a>(ids:&'a [String],index:usize)->Result<&'a str,Failure>{ids.get(index).map(String::as_str).ok_or(Failure::Rejected)}
// Only a native Search term in one reviewed path slot. Never a URL,
// arbitrary relative path, encoded delimiter, traversal, or wildcard.
fn search_path_segment(term:&str)->Result<String,Failure>{
    if term.is_empty()||term.len()>512||matches!(term,"."|"..")||term.chars().any(|c|c.is_control()||matches!(c,'/'|'\\'|'%'|'?'|'#'|';'|'{'|'}')){return Err(Failure::Rejected)}
    // URL library canonical UTF-8 percent encoding, no transport involved.
    let mut url=Url::parse("https://fixture.example.com/").map_err(|_|Failure::Rejected)?;
    url.path_segments_mut().map_err(|_|Failure::Rejected)?.pop_if_empty().push(term);
    let encoded=url.path().strip_prefix('/').filter(|p|!p.is_empty()&&!p.contains('/')).ok_or(Failure::Rejected)?;
    let checked=public_url(url.as_str())?;
    if checked.path()!=url.path()||checked.query().is_some()||checked.fragment().is_some(){return Err(Failure::Rejected)}
    Ok(encoded.to_owned())
}
fn json_segment(ids:&[String],index:usize)->Result<String,Failure>{
    let raw=segment(ids,index)?;
    if !safe_segment(raw)||sensitive(raw){return Err(Failure::Rejected)}
    let result=format!("{raw}.json");
    if !safe_segment(&result){return Err(Failure::Rejected)}
    Ok(result)
}
fn resolve_route(r:&RouteSpec,ctx:&Context<'_>)->Result<Route,Failure>{
    if r.queryless_search&&(ctx.page!=1||ctx.search.is_none()){return Err(Failure::Rejected)}
    let mut parts=Vec::new();let mut paged=false;
    for p in r.path.split('/'){
        let v=if p=="{page}"{paged=true;ctx.page.to_string()}
            else if p=="{search}"{search_path_segment(ctx.search.ok_or(Failure::Rejected)?)?}
            else if let Some(i)=part_index(p,'m'){segment(ctx.manga,i)?.to_owned()}
            else if let Some(i)=part_index(p,'c'){segment(ctx.chapter,i)?.to_owned()}
            else if let Some(i)=json_part_index(p,'m'){json_segment(ctx.manga,i)?}
            else if let Some(i)=json_part_index(p,'c'){json_segment(ctx.chapter,i)?}
            else{p.to_owned()};
        parts.push(v);
    }
    let path=parts.join("/");
    let mut query=BTreeMap::new();
    for q in &r.query{
        let value=match &q.value{
            QueryValue::Fixed{value}=>value.clone(),
            QueryValue::Page{omit_first}=>{paged=true;if *omit_first&&ctx.page==1{continue}ctx.page.to_string()},
            QueryValue::Offset{size}=>{paged=true;((ctx.page-1)*u32::from(*size)).to_string()},
            QueryValue::Search=>ctx.search.ok_or(Failure::Rejected)?.to_owned(),
            QueryValue::MangaSegment{index}=>segment(ctx.manga,usize::from(*index))?.to_owned(),
            QueryValue::ChapterSegment{index}=>segment(ctx.chapter,usize::from(*index))?.to_owned(),
        };
        query.insert(q.key.clone(),value);
    }
    if matches!(r.mode,Mode::Popular|Mode::Search)&&ctx.page>1&&!paged{return Err(Failure::Rejected)}
    let raw=format!("{}{path}",r.origin);let url=public_url(&raw)?;
    if raw!=url.as_str()||url.query().is_some(){return Err(Failure::Rejected)}
    Ok(Route{host:url.host_str().ok_or(Failure::Rejected)?.to_owned(),path,
        methods:if r.head{&[Method::Get,Method::Head]}else{&[Method::Get]},
        query_keys:&[],post_keys:&[],kind:Kind::Document,max_response:r.max_response_bytes.unwrap_or(MAX_DOCUMENT),
        referrer_paths:&[],allow_rsc:false,require_rsc:false,request_shape:None,expected_query:Some(query)})
}

/// Exact native selected manifest witness. Only the broker constructs it from
/// the actor's current verified DB relationship, ordered page manifest digest
/// and session/generation. It is not a renderer/extension DTO or durable wildcard.
pub(crate) struct MediaOriginReview{
    binding:ActorBinding,catalog_digest:[u8;32],manifest_digest:[u8;32],
    manga_handle:i32,chapter_handle:i32,slot:usize,origin:String,url:String,paths:BTreeSet<String>,
}
impl MediaOriginReview{
    pub(crate) fn source(&self)->i64{self.binding.source}
    pub(crate) fn package_sha256(&self)->[u8;32]{self.binding.package_sha256}
    pub(crate) fn catalog_digest(&self)->[u8;32]{self.catalog_digest}
    pub(crate) fn manifest_digest(&self)->[u8;32]{self.manifest_digest}
    pub(crate) fn generation(&self)->u64{self.binding.generation}
    pub(crate) fn manga_handle(&self)->i32{self.manga_handle}
    pub(crate) fn chapter_handle(&self)->i32{self.chapter_handle}
    pub(crate) fn slot(&self)->usize{self.slot}
    pub(crate) fn origin(&self)->&str{&self.origin}
    pub(crate) fn path_count(&self)->usize{self.paths.len()}
}
/// Borrowed only from sealed native durable source-specific origin approval.
/// Scope remains exact selected page URL in MediaOriginReview, never origin-wide.
pub(crate) struct MediaOriginApproval<'a>{
    pub(crate) source:i64,pub(crate) package_sha256:[u8;32],pub(crate) catalog_digest:[u8;32],
    pub(crate) origin:&'a str,
}
fn strict_media_url(raw:&str)->Result<Url,Failure>{
    let url=public_url(raw)?;
    if raw!=url.as_str()||url.query().is_some()||url.path()=="/"||url.path().len()>2048||
        url.path().contains('%')||url.path().contains("//")||url.path().ends_with('/')||
        url.path_segments().is_none_or(|mut parts|parts.any(|p|sensitive(p)||sensitive(p.split('.').next().unwrap_or(""))||
            p.is_empty()||p.len()>256||!p.bytes().all(|b|b.is_ascii_alphanumeric()||matches!(b,b'_'|b'-'|b'.'|b'~')))){
        return Err(Failure::Rejected)
    }
    Ok(url)
}

pub(crate) struct ManifestSourceBroker{
    source:i64,sha:[u8;32],catalog_digest:[u8;32],spec:SourceSpec,metadata:HashSet<String>,media:HashSet<String>,
    capabilities:u32,broker:Option<SourceBroker>,fixed:Option<ReviewedSourceBroker>,
}
impl ManifestSourceBroker{
    pub(crate) fn exact_static_scope(&self)->Option<(&str,&str)>{self.spec.exact_static_scope()}
    pub(crate) fn permits_manga_locator(&self,raw:&str)->bool{!self.spec.exact_static_chapter||self.spec.manga_locator.as_deref()==Some(raw)}
    pub(crate) fn permits_chapter_locator(&self,raw:&str)->bool{!self.spec.exact_static_chapter||self.spec.chapter_locator.as_deref()==Some(raw)}
    pub(crate) fn from_approved(d:&PolicyDescriptor,a:SourceApproval<'_>)->Result<Self,Failure>{
        if a.source!=d.source||a.package!=d.package||a.version_code!=d.version_code||a.package_sha256!=d.package_sha256||
            a.catalog_digest!=d.catalog_digest||a.capabilities==0||a.capabilities&!d.capabilities!=0{return Err(Failure::Rejected)}
        let selected=|given:&[String],allowed:&[String]|->Result<HashSet<String>,Failure>{
            if given.len()>MAX_ORIGINS{return Err(Failure::Rejected)}
            let mut out=HashSet::new();
            for item in given{if origin(item)?!=*item||!allowed.contains(item)||!out.insert(item.clone()){return Err(Failure::Rejected)}}
            Ok(out)
        };
        let metadata=selected(a.metadata_origins,&d.metadata_origins)?;
        let media=selected(a.media_origins,&d.media_origins)?;
        if d.spec.family==Family::ReviewedFixed{
            let (configured,_,_)=fixed_reviewed_info(d.source,&d.package,d.version_code,d.package_sha256).ok_or(Failure::Rejected)?;
            if a.capabilities&IMAGE!=0||!media.is_empty()||metadata.len()!=1||!metadata.contains(configured){return Err(Failure::Rejected)}
            let fixed=ReviewedSourceBroker::from_admitted(AdmittedSource{source:d.source,package:&d.package,version_code:d.version_code,
                package_sha256:d.package_sha256,configured_base:configured,approved_origins:a.metadata_origins,
                approved_page_origins:&[],approved_media_paths:&[]})?;
            return Ok(Self{source:d.source,sha:d.package_sha256,catalog_digest:d.catalog_digest,spec:d.spec.clone(),metadata,media,capabilities:a.capabilities,broker:None,fixed:Some(fixed)})
        }
        for bit in [POPULAR,SEARCH,DETAILS,PAGES]{
            if a.capabilities&bit!=0{
                if d.spec.local_catalogue.iter().any(|m|m.bit()==bit){if metadata.is_empty(){return Err(Failure::Rejected)}continue;}
                if !d.spec.routes.iter().any(|r|r.mode.bit()==bit)||d.spec.routes.iter().filter(|r|r.mode.bit()==bit).any(|r|!metadata.contains(&r.origin)){return Err(Failure::Rejected)}
            }
        }
        if a.capabilities&IMAGE!=0&&(a.capabilities&PAGES==0||media.is_empty()){return Err(Failure::Rejected)}
        let seed_host=metadata.iter().next().ok_or(Failure::Rejected)?;
        let seed=Route{host:public_url(seed_host)?.host_str().ok_or(Failure::Rejected)?.to_owned(),path:"/".into(),
            methods:&[Method::Get],query_keys:&[],post_keys:&[],kind:Kind::Document,max_response:MAX_DOCUMENT,
            referrer_paths:&[],allow_rsc:false,require_rsc:false,request_shape:None,expected_query:Some(BTreeMap::new())};
        // Already approved metadata hosts only. Canonical request admission
        // can discard a publisher's inert exact root Referer, but never
        // transmit it, accept another origin, or allow an additional route.
        let referrer_hosts=metadata.iter().map(|o|Ok(public_url(o)?.host_str().ok_or(Failure::Rejected)?.to_owned())).collect::<Result<Vec<_>,Failure>>()?;
        let policy=Policy::new(&d.source.to_string(),vec![seed],referrer_hosts,Duration::from_millis(d.spec.rate_ms))?;
        let rate=SourceRate::new(&policy);
        // No publicly reusable seed route: only exact per-operation resolved routes below.
        let broker=SourceBroker{source:d.source,package_sha256:d.package_sha256,approved:Vec::new(),policy,rate,active:AtomicBool::new(false)};
        Ok(Self{source:d.source,sha:d.package_sha256,catalog_digest:d.catalog_digest,spec:d.spec.clone(),metadata,media,capabilities:a.capabilities,broker:Some(broker),fixed:None})
    }
    fn check(&self,b:&ActorBinding,source:i64,sha:[u8;32],generation:u64,handle:i32)->Result<(),Failure>{
        if b.source!=self.source||b.package_sha256!=self.sha||b.source!=source||b.package_sha256!=sha||
            b.generation==0||b.generation!=generation||handle<=0{return Err(Failure::Rejected)}Ok(())
    }
    fn manga(&self,b:&ActorBinding,target:&StoredMangaTarget<'_>)->Result<Vec<String>,Failure>{
        self.check(b,target.source,target.package_sha256,target.generation,target.manga_handle)?;
        self.manga_target_locator(target.manga_locator)
    }
    fn manga_target_locator(&self,raw:&str)->Result<Vec<String>,Failure>{
        let pattern=self.spec.manga_locator.as_deref().ok_or(Failure::Rejected)?;
        if self.spec.exact_static_chapter{exact_literal_locator(pattern,raw)}else{manga_locator(pattern,raw)}
    }
    fn chapter_target_locator(&self,raw:&str)->Result<Vec<String>,Failure>{
        let pattern=self.spec.chapter_locator.as_deref().ok_or(Failure::Rejected)?;
        if self.spec.exact_static_chapter{exact_literal_locator(pattern,raw)}else{locator(pattern,raw)}
    }
    fn begin(&self,b:ActorBinding,seq:u64,mode:Mode,ctx:Context<'_>,deadline:Instant)->Result<BrokerOperation<'_>,Failure>{
        if self.capabilities&mode.bit()==0{return Err(Failure::Rejected)}
        let routes=self.spec.routes.iter().filter(|r|r.mode==mode&&self.metadata.contains(&r.origin))
            .map(|r|resolve_route(r,&ctx)).collect::<Result<Vec<_>,_>>()?;
        self.broker.as_ref().ok_or(Failure::Rejected)?.begin_routes_mode(b,seq,mode.op(),None,deadline,routes,true)
    }
    /// Local mode only when the pinned reviewed descriptor explicitly
    /// declares it, AND selected native source/approval is the exact caller.
    /// A no-callback operation is not a network route. The pipe wrapper
    /// must refuse every callback from this operation.
    pub(crate) fn no_callback_catalogue(&self,b:&ActorBinding,target:CatalogueTarget<'_>)->Result<bool,Failure>{
        if self.spec.local_catalogue.is_empty(){return Ok(false)}
        if b.source!=self.source||b.package_sha256!=self.sha||b.generation==0||!(1..=MAX_PAGE).contains(&target.page){return Err(Failure::Rejected)}
        let mode=match target.mode{CatalogueMode::Popular=>Mode::Popular,CatalogueMode::Search(s)=>{
            if s.trim().is_empty()||s.len()>1024||s.chars().any(|c|c.is_control()){return Err(Failure::Rejected)}Mode::Search}};
        Ok(self.capabilities&mode.bit()!=0&&self.spec.local_catalogue.contains(&mode))
    }
    pub(crate) fn begin_catalogue(&self,b:ActorBinding,seq:u64,target:CatalogueTarget<'_>,deadline:Instant)->Result<BrokerOperation<'_>,Failure>{
        if let Some(fixed)=&self.fixed{
            let bit=if matches!(&target.mode,CatalogueMode::Popular){POPULAR}else{SEARCH};
            if self.capabilities&bit==0{return Err(Failure::Rejected)}
            return fixed.begin_catalogue(b,seq,target,deadline)
        }
        if !(1..=MAX_PAGE).contains(&target.page){return Err(Failure::Rejected)}
        let (mode,search)=match target.mode{
            CatalogueMode::Popular=>(Mode::Popular,None),
            CatalogueMode::Search(s)=>{
                let term=s.trim();if term.is_empty()||term.len()>1024||s.chars().any(|c|c.is_control()){return Err(Failure::Rejected)}
                (Mode::Search,Some(term))
            }
        };
        self.begin(b,seq,mode,Context{page:target.page,search,manga:&[],chapter:&[]},deadline)
    }
    pub(crate) fn begin_details(&self,b:ActorBinding,seq:u64,target:StoredMangaTarget<'_>,deadline:Instant)->Result<BrokerOperation<'_>,Failure>{
        if let Some(fixed)=&self.fixed{if self.capabilities&DETAILS==0{return Err(Failure::Rejected)}return fixed.begin_details(b,seq,target,deadline)}
        let manga=self.manga(&b,&target)?;
        self.begin(b,seq,Mode::Details,Context{page:1,search:None,manga:&manga,chapter:&[]},deadline)
    }
    pub(crate) fn begin_pages(&self,b:ActorBinding,seq:u64,target:StoredChapterTarget<'_>,deadline:Instant)->Result<BrokerOperation<'_>,Failure>{
        if let Some(fixed)=&self.fixed{if self.capabilities&PAGES==0{return Err(Failure::Rejected)}return fixed.begin_pages(b,seq,target,deadline)}
        let manga=self.manga(&b,&target.manga)?;
        if target.chapter_handle<=0{return Err(Failure::Rejected)}
        let chapter=self.chapter_target_locator(target.chapter_locator)?;
        self.begin(b,seq,Mode::Pages,Context{page:1,search:None,manga:&manga,chapter:&chapter},deadline)
    }
    /// Called only after actual reviewed native chapter manifest storage.
    /// No network here, no automatic approval of a publisher-returned origin.
    pub(crate) fn review_media_origin(&self,b:&ActorBinding,page:StoredPageLocator<'_>)->Result<MediaOriginReview,Failure>{
        if !self.spec.dynamic_media||self.capabilities&PAGES==0{return Err(Failure::Rejected)}
        self.check(b,page.source,page.package_sha256,page.generation,page.manga_handle)?;
        if page.chapter_handle<=0||page.manifest_digest==[0;32]||page.pages.is_empty()||page.pages.len()>10000||page.slot>=page.pages.len(){return Err(Failure::Rejected)}
        if let Some(fixed)=&self.fixed{fixed.validate_dynamic_page_target(b,&page)?;}
        else{
            manga_locator(self.spec.manga_locator.as_deref().ok_or(Failure::Rejected)?,page.manga_locator)?;
            locator(self.spec.chapter_locator.as_deref().ok_or(Failure::Rejected)?,page.chapter_locator)?;
        }
        let base=page.pages[0].get("index").and_then(|v|v.as_u64()).filter(|n|*n<=1).ok_or(Failure::Rejected)?;
        let selected=page.pages[page.slot].get("imageUrl").and_then(|v|v.as_str()).ok_or(Failure::Rejected)?;
        let url=strict_media_url(selected)?;let origin=url.origin().ascii_serialization();
        let mut paths=BTreeSet::new();let mut total=0usize;
        for (i,row) in page.pages.iter().enumerate(){
            if row.get("index").and_then(|v|v.as_u64())!=Some(base+i as u64){return Err(Failure::Rejected)}
            // Other inaccessible/queried/foreign pages do not grant any path.
            if let Some(raw)=row.get("imageUrl").and_then(|v|v.as_str()){
                if let Ok(candidate)=strict_media_url(raw){
                    if candidate.origin().ascii_serialization()==origin&&paths.insert(candidate.path().to_owned()){
                        total=total.checked_add(candidate.path().len()).filter(|n|*n<=1024*1024).ok_or(Failure::Rejected)?;
                    }
                }
            }
        }
        if !paths.contains(url.path()){return Err(Failure::Rejected)}
        Ok(MediaOriginReview{binding:b.clone(),catalog_digest:self.catalog_digest,manifest_digest:page.manifest_digest,
            manga_handle:page.manga_handle,chapter_handle:page.chapter_handle,slot:page.slot,origin,url:selected.to_owned(),paths})
    }
    /// Native actor rechecks the current session token and exact manifest
    /// digest/slot before placing this owned witness in the active Work.
    pub(crate) fn begin_reviewed_page_image(&self,b:ActorBinding,seq:u64,review:&MediaOriginReview,
        approval:MediaOriginApproval<'_>,deadline:Instant)->Result<BrokerOperation<'_>,Failure>{
        if !self.spec.dynamic_media||self.capabilities&PAGES==0||b!=review.binding||b.source!=self.source||b.package_sha256!=self.sha||
            review.catalog_digest!=self.catalog_digest||review.manifest_digest==[0;32]||
            approval.source!=b.source||approval.package_sha256!=b.package_sha256||approval.catalog_digest!=review.catalog_digest||
            approval.origin!=review.origin{return Err(Failure::Rejected)}
        let url=strict_media_url(&review.url)?;
        if url.origin().ascii_serialization()!=review.origin||!review.paths.contains(url.path()){return Err(Failure::Rejected)}
        let route=Route{host:url.host_str().ok_or(Failure::Rejected)?.to_owned(),path:url.path().to_owned(),methods:&[Method::Get],
            query_keys:&[],post_keys:&[],kind:Kind::Image,max_response:MAX_IMAGE,referrer_paths:&[],allow_rsc:false,require_rsc:false,
            request_shape:None,expected_query:Some(BTreeMap::new())};
        if let Some(fixed)=&self.fixed{return fixed.begin_dynamic_media_route(b,seq,route,deadline)}
        self.broker.as_ref().ok_or(Failure::Rejected)?.begin_routes_mode(b,seq,ReaderOp::Image,None,deadline,vec![route],true)
    }
    /// Caller independently verifies selected native chapter relationship,
    /// current session token and exact ordered page manifest digest.
    pub(crate) fn begin_exact_page_image(&self,b:ActorBinding,seq:u64,page:StoredPageLocator<'_>,deadline:Instant)->Result<BrokerOperation<'_>,Failure>{
        self.check(&b,page.source,page.package_sha256,page.generation,page.manga_handle)?;
        if self.capabilities&IMAGE==0||page.chapter_handle<=0||page.manifest_digest==[0;32]||
            page.pages.is_empty()||page.pages.len()>10000||page.slot>=page.pages.len(){return Err(Failure::Rejected)}
        self.manga_target_locator(page.manga_locator)?;
        self.chapter_target_locator(page.chapter_locator)?;
        if self.spec.exact_static_chapter{
            if page.pages.len()!=self.spec.media.len(){return Err(Failure::Rejected)}
            for (i,(row,approved)) in page.pages.iter().zip(&self.spec.media).enumerate(){
                let exact=format!("{}{}",approved.origin,approved.path);
                if row.as_object().is_none_or(|o|o.len()!=3)||row.get("index").and_then(|v|v.as_u64())!=Some(i as u64)||
                    row.get("url").and_then(|v|v.as_str())!=Some("")||row.get("imageUrl").and_then(|v|v.as_str())!=Some(exact.as_str()){return Err(Failure::Rejected)}
            }
        }
        let base=page.pages[0].get("index").and_then(|v|v.as_u64()).filter(|n|*n<=1).ok_or(Failure::Rejected)?;
        let row=&page.pages[page.slot];
        if row.get("index").and_then(|v|v.as_u64())!=Some(base+page.slot as u64){return Err(Failure::Rejected)}
        let raw=row.get("imageUrl").and_then(|v|v.as_str()).ok_or(Failure::Rejected)?;
        let url=public_url(raw)?;let host=url.origin().ascii_serialization();
        if raw!=url.as_str()||url.query().is_some()||url.path_segments().is_some_and(|mut parts|parts.any(sensitive))||!self.media.contains(&host)||
            self.spec.media.iter().filter(|m|m.origin==host&&path_matches(&m.path,url.path())).count()!=1{return Err(Failure::Rejected)}
        // Bind one exact current image URL; no inferred CDN, adjacent page or redirect.
        let route=Route{host:url.host_str().ok_or(Failure::Rejected)?.to_owned(),path:url.path().to_owned(),methods:&[Method::Get],
            query_keys:&[],post_keys:&[],kind:Kind::Image,max_response:if self.spec.exact_static_chapter{MAX_IMAGE.min(4*1024*1024)}else{MAX_IMAGE},referrer_paths:&[],allow_rsc:false,require_rsc:false,
            request_shape:None,expected_query:Some(BTreeMap::new())};
        self.broker.as_ref().ok_or(Failure::Rejected)?.begin_routes_mode(b,seq,ReaderOp::Image,None,deadline,vec![route],true)
    }
}

#[path="scancore_page.rs"]
pub(crate) mod scancore_page;

#[path="scancore_cover.rs"]
pub(crate) mod scancore_cover;

#[cfg(test)]
mod shared_auxiliary_tests {
    use super::*;
    use serde_json::json;
    fn descriptor(v:serde_json::Value)->Result<PolicyDescriptor,Failure> {
        let bytes=serde_json::to_vec(&v).unwrap();
        load_reviewed_policy(&bytes,Sha256::digest(&bytes).into(),"org.fixture.extension",1,[42;32],
            &BTreeSet::from(["42".to_owned()])).map(|mut p|p.remove(0))
    }
    fn input()->serde_json::Value {
        json!({"schema":1,"package":"org.fixture.extension","version_code":1,"package_sha256":"2a".repeat(32),"sources":[{
            "id":"42","rate_ms":2000,"manga_locator":"/series/{id}","chapter_locator":"/chapter/{id}",
            "routes":[
                {"mode":"popular","origin":"https://fixture.example.com","path":"/metadata/version.txt","query":[]},
                {"mode":"details","origin":"https://fixture.example.com","path":"/series/{m0}","query":[]},
                {"mode":"details","origin":"https://fixture.example.com","path":"/metadata/version.txt","query":[],"shared_auxiliary":true},
                {"mode":"pages","origin":"https://fixture.example.com","path":"/chapter/{c0}","query":[]},
                {"mode":"pages","origin":"https://fixture.example.com","path":"/metadata/version.txt","query":[],"shared_auxiliary":true}
            ],"media":[{"origin":"https://fixture.example.com","path":"/images/{id}/{id}"}]
        }]})
    }
    #[test]
    fn exact_common_auxiliary_and_static_media_policy() {
        let d=descriptor(input()).unwrap();
        assert_eq!(d.capabilities(),POPULAR|DETAILS|PAGES|IMAGE);
        assert_eq!(d.metadata_origins(),&["https://fixture.example.com"]);
        assert_eq!(d.media_origins(),&["https://fixture.example.com"]);
        assert!(!d.reviewable_media());
        let route=d.spec.routes.iter().find(|r|r.shared_auxiliary).unwrap();
        let ctx=Context{page:1,search:None,manga:&["alpha".into()],chapter:&["beta".into()]};
        assert_eq!(resolve_route(route,&ctx).unwrap().path,"/metadata/version.txt");
        assert!(super::super::path_matches("/images/{id}/{id}","/images/chapter/1.png"));
        assert!(!super::super::path_matches("/images/{id}/{id}","/outside/chapter/1.png"));
    }
    #[test]
    fn actual_static_selected_page_never_grants_adjacent_or_foreign_route() {
        let d=descriptor(input()).unwrap();
        let broker=ManifestSourceBroker::from_approved(&d,SourceApproval{
            source:42,package:d.package(),version_code:d.version_code(),package_sha256:d.package_sha256(),
            catalog_digest:d.catalog_digest(),metadata_origins:d.metadata_origins(),media_origins:d.media_origins(),capabilities:d.capabilities()}).unwrap();
        let b=ActorBinding{source:42,package_sha256:[42;32],generation:7};
        let pages=[json!({"index":0,"url":"","imageUrl":"https://fixture.example.com/images/one/1.png"}),
            json!({"index":1,"url":"","imageUrl":"https://fixture.example.com/images/one/2.png"})];
        let stored=|pages,slot|StoredPageLocator{source:42,package_sha256:[42;32],generation:7,manga_handle:11,chapter_handle:22,
            manga_locator:"/series/one",chapter_locator:"/chapter/two",manifest_digest:[8;32],pages,slot};
        let deadline=Instant::now()+Duration::from_secs(8);
        let op=broker.begin_exact_page_image(b.clone(),1,stored(&pages,1),deadline).unwrap();
        assert!(op.broker.policy.route("https://fixture.example.com/images/one/2.png",Method::Get).is_ok());
        assert!(op.broker.policy.route("https://fixture.example.com/images/one/1.png",Method::Get).is_err());
        assert!(op.broker.policy.route("https://fixture.example.com/images/one/2.png",Method::Post).is_err());
        assert!(!op.broker.policy.allow_redirect);
        drop(op);
        for bad in ["https://other.example.com/images/one/2.png","https://fixture.example.com/else/one/2.png",
            "https://fixture.example.com/images/one/2.png?token=x","https://127.0.0.1/images/one/2.png"]{
            let mut rows=pages.clone();rows[1]["imageUrl"]=json!(bad);
            assert!(broker.begin_exact_page_image(b.clone(),2,StoredPageLocator{pages:&rows,..stored(&pages,1)},deadline).is_err());
        }
    }
    #[test]
    fn refuses_auxiliary_grants_and_unbound_modes() {
        for (ptr,replacement) in [
            ("/sources/0/routes/2/origin",json!("https://other.example.com")),
            ("/sources/0/routes/2/path",json!("/metadata/other.txt")),
            ("/sources/0/routes/2/path",json!("/series/{m0}")),
            ("/sources/0/routes/2/path",json!("/login")),
            ("/sources/0/routes/2/query",json!([{"key":"v","value":{"kind":"fixed","value":"1"}}])),
            ("/sources/0/routes/2/head",json!(true)),
            ("/sources/0/routes/2/queryless_search",json!(true)),
            ("/sources/0/routes/0/head",json!(true)),
            ("/sources/0/routes/0/query",json!([{"key":"v","value":{"kind":"fixed","value":"1"}}])),
            ("/sources/0/media/0/path",json!("/{id}"))
        ]{
            let mut v=input(); if let Some(p)=v.pointer_mut(ptr){*p=replacement;}else{
                let (parent,key)=ptr.rsplit_once('/').unwrap();v.pointer_mut(parent).unwrap()[key]=replacement;
            }
            assert!(descriptor(v).is_err(),"unexpected policy acceptance: {ptr}");
        }
        let mut v=input();v["sources"][0]["routes"].as_array_mut().unwrap().remove(1);assert!(descriptor(v).is_err());
        let mut v=input();v["sources"][0]["routes"].as_array_mut().unwrap().remove(3);assert!(descriptor(v).is_err());
        let mut v=input();v["sources"][0]["routes"].as_array_mut().unwrap().remove(0);assert!(descriptor(v).is_err());
    }
}

#[cfg(test)]
mod exact_static_chapter_tests {
    use super::*;
    use serde_json::json;
    fn descriptor(v:serde_json::Value)->Result<PolicyDescriptor,Failure>{
        let bytes=serde_json::to_vec(&v).unwrap();
        load_reviewed_policy(&bytes,Sha256::digest(&bytes).into(),"org.fixture.extension",1,[42;32],&BTreeSet::from(["42".into()])).map(|mut p|p.remove(0))
    }
    fn input()->serde_json::Value{
        let o="https://fixture.example.com";
        json!({"schema":1,"package":"org.fixture.extension","version_code":1,"package_sha256":"2a".repeat(32),"sources":[{
            "id":"42","rate_ms":2000,"exact_static_chapter":true,"manga_locator":"en","chapter_locator":"/en/chapter/first.html",
            "routes":[{"mode":"popular","origin":o,"path":"/metadata/version.txt","query":[],"max_response_bytes":1024},
                {"mode":"details","origin":o,"path":"/metadata/version.txt","query":[],"max_response_bytes":1024,"shared_auxiliary":true},
                {"mode":"details","origin":o,"path":"/en/catalogue.html","query":[],"max_response_bytes":262144},
                {"mode":"pages","origin":o,"path":"/en/chapter/first.html","query":[],"max_response_bytes":262144}],
            "media":[{"origin":o,"path":"/images/first/00.jpg"},{"origin":o,"path":"/images/first/01.jpg"}]}]})
    }
    fn broker(d:&PolicyDescriptor)->ManifestSourceBroker{
        ManifestSourceBroker::from_approved(d,SourceApproval{source:42,package:d.package(),version_code:d.version_code(),package_sha256:[42;32],
            catalog_digest:d.catalog_digest(),metadata_origins:d.metadata_origins(),media_origins:d.media_origins(),capabilities:d.capabilities()}).unwrap()
    }
    fn target(locator:&str)->StoredMangaTarget<'_>{StoredMangaTarget{source:42,package_sha256:[42;32],generation:7,manga_handle:11,manga_locator:locator}}
    #[test]
    fn literal_metadata_authority_is_finite_bound_and_capped(){
        let d=descriptor(input()).unwrap();assert_eq!(d.capabilities(),POPULAR|DETAILS|PAGES|IMAGE);assert!(!d.reviewable_media());assert_eq!(d.exact_static_scope(),Some(("en","/en/chapter/first.html")));assert!(d.permits_manga_locator("en")&&!d.permits_manga_locator("fr"));assert!(d.permits_chapter_locator("/en/chapter/first.html")&&!d.permits_chapter_locator("/en/chapter/second.html"));
        let b=ActorBinding{source:42,package_sha256:[42;32],generation:7};let broker=broker(&d);let dl=Instant::now()+Duration::from_secs(8);
        let o=broker.begin_catalogue(b.clone(),1,CatalogueTarget{mode:CatalogueMode::Popular,page:1},dl).unwrap();
        assert_eq!(o.broker.policy.route("https://fixture.example.com/metadata/version.txt",Method::Get).unwrap().1.max_response,1024);drop(o);
        assert!(broker.begin_catalogue(b.clone(),2,CatalogueTarget{mode:CatalogueMode::Popular,page:2},dl).is_err());
        assert!(broker.begin_catalogue(b.clone(),2,CatalogueTarget{mode:CatalogueMode::Search("anything"),page:1},dl).is_err());
        for bad in ["fr","en/","/en","EN","en?token=x"]{assert!(broker.begin_details(b.clone(),2,target(bad),dl).is_err());}
        let o=broker.begin_details(b.clone(),2,target("en"),dl).unwrap();
        assert_eq!(o.broker.policy.route("https://fixture.example.com/en/catalogue.html",Method::Get).unwrap().1.max_response,262144);
        assert!(o.broker.policy.route("https://fixture.example.com/fr/catalogue.html",Method::Get).is_err());
        assert!(o.broker.policy.route("https://fixture.example.com/en/catalogue.html?x=1",Method::Get).is_err());
        assert!(o.broker.policy.route("https://fixture.example.com/en/catalogue.html",Method::Head).is_err());drop(o);
        for bad in ["/en/chapter/second.html","/en/chapter/first.html?x=1","/fr/chapter/first.html"]{
            assert!(broker.begin_pages(b.clone(),3,StoredChapterTarget{manga:target("en"),chapter_handle:22,chapter_locator:bad},dl).is_err());}
        let o=broker.begin_pages(b.clone(),3,StoredChapterTarget{manga:target("en"),chapter_handle:22,chapter_locator:"/en/chapter/first.html"},dl).unwrap();
        assert_eq!(o.broker.policy.route("https://fixture.example.com/en/chapter/first.html",Method::Get).unwrap().1.max_response,262144);drop(o);
    }
    #[test]
    fn exact_ordered_manifest_rejects_replaced_reordered_and_added_rows(){
        let d=descriptor(input()).unwrap();let broker=broker(&d);let b=ActorBinding{source:42,package_sha256:[42;32],generation:7};let dl=Instant::now()+Duration::from_secs(8);
        let rows=[json!({"index":0,"url":"","imageUrl":"https://fixture.example.com/images/first/00.jpg"}),json!({"index":1,"url":"","imageUrl":"https://fixture.example.com/images/first/01.jpg"})];
        let stored=|pages,slot|StoredPageLocator{source:42,package_sha256:[42;32],generation:7,manga_handle:11,chapter_handle:22,manga_locator:"en",chapter_locator:"/en/chapter/first.html",manifest_digest:[8;32],pages,slot};
        let o=broker.begin_exact_page_image(b.clone(),1,stored(&rows,1),dl).unwrap();
        assert_eq!(o.broker.policy.route("https://fixture.example.com/images/first/01.jpg",Method::Get).unwrap().1.max_response,4*1024*1024);
        assert!(o.broker.policy.route("https://fixture.example.com/images/first/00.jpg",Method::Get).is_err());drop(o);
        let mut bad=rows.clone();bad[0]["imageUrl"]=rows[1]["imageUrl"].clone();assert!(broker.begin_exact_page_image(b.clone(),2,stored(&bad,1),dl).is_err());
        let mut bad=rows.clone();bad[0]["url"]=json!("/resolver");assert!(broker.begin_exact_page_image(b.clone(),2,stored(&bad,1),dl).is_err());
        let mut bad=rows.clone();bad[1]["extra"]=json!(true);assert!(broker.begin_exact_page_image(b.clone(),2,stored(&bad,1),dl).is_err());
        let mut bad=rows.clone();bad[1]["index"]=json!(2);assert!(broker.begin_exact_page_image(b.clone(),2,stored(&bad,1),dl).is_err());
        let reversed=[rows[1].clone(),rows[0].clone()];assert!(broker.begin_exact_page_image(b.clone(),2,stored(&reversed,1),dl).is_err());
        assert!(broker.begin_exact_page_image(b.clone(),2,stored(&rows[..1],0),dl).is_err());
        assert!(broker.begin_exact_page_image(b.clone(),2,StoredPageLocator{chapter_locator:"/en/chapter/second.html",..stored(&rows,1)},dl).is_err());
        assert!(broker.begin_exact_page_image(b.clone(),2,StoredPageLocator{manga_locator:"fr",..stored(&rows,1)},dl).is_err());
    }
    #[test]
    fn literal_policy_cannot_add_wildcards_cross_origin_or_unbound_pages(){
        for (ptr,value) in [
            ("/sources/0/exact_static_chapter",json!(false)),("/sources/0/manga_locator",json!("{id}")),
            ("/sources/0/chapter_locator",json!("/en/chapter/{id}")),("/sources/0/dynamic_media",json!(true)),
            ("/sources/0/routes/1/path",json!("/metadata/not-popular.txt")),("/sources/0/routes/2/head",json!(true)),
            ("/sources/0/routes/2/query",json!([{"key":"x","value":{"kind":"fixed","value":"one"}}])),
            ("/sources/0/routes/2/max_response_bytes",json!(262145)),("/sources/0/routes/2/max_response_bytes",json!(null)),
            ("/sources/0/routes/2/origin",json!("https://other.example.com")),("/sources/0/routes/3/path",json!("/en/chapter/other.html")),
            ("/sources/0/routes/3/mode",json!("search")),("/sources/0/media/0/path",json!("/images/first/{id}")),
            ("/sources/0/media/0/origin",json!("https://other.example.com")),("/sources/0/page_resolver",json!([{"origin":"https://fixture.example.com","path":"/pages/1"}]))
        ]{
            let mut v=input(); if let Some(p)=v.pointer_mut(ptr){*p=value;}else{let (parent,key)=ptr.rsplit_once('/').unwrap();v.pointer_mut(parent).unwrap()[key]=value;}
            assert!(descriptor(v).is_err(),"unexpected literal policy acceptance: {ptr}");
        }
        let mut v=input();v["sources"][0]["routes"].as_array_mut().unwrap().remove(2);assert!(descriptor(v).is_err());
    }
}
