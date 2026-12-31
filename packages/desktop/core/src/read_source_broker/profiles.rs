
 //! Narrow, reviewed native request profiles for the exact official extension
//! package builds tested under the contained typed source host. They do not
//! install extensions, infer trust from URLs, or authorize a real network call
//! before native registry admission and an explicit source-origin approval.
use super::*;
use std::collections::{BTreeMap,BTreeSet};

const MAX_PROFILE_PAGE:u32=4096;
const MAX_MANIFEST_PAGES:usize=10000;
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum ReviewedKind{Webnex,WeebCentral,BaeToon,MangaGeko}
struct Pin{
    kind:ReviewedKind,source:i64,package:&'static str,version_code:i64,sha:&'static str,
    origin:&'static str,rate_ms:u64,
}
const PINS:&[Pin]=&[
    Pin{kind:ReviewedKind::Webnex,source:319678837350572744,package:"eu.kanade.tachiyomi.extension.en.webnex",version_code:106015,
        sha:"058fcf325badd126e97beb147b34c3567f7862458acb72d76b37b4f78d381bd2",origin:"https://webnex.cc",rate_ms:500},
    Pin{kind:ReviewedKind::WeebCentral,source:2131019126180322627,package:"eu.kanade.tachiyomi.extension.en.weebcentral",version_code:106030,
        sha:"8a1df26de781dc53814d4fef85697c513eb468d66f2a09d1238892f4c46c66eb",origin:"https://weebcentral.com",rate_ms:2000},
    Pin{kind:ReviewedKind::BaeToon,source:6907136690809864188,package:"eu.kanade.tachiyomi.extension.en.baetoon",version_code:106001,
        sha:"2d6134afb1bbcf90a1c3c0f96ab5d4f9d430727c39ea12d64f365f57e41b1458",origin:"https://baetoon.com",rate_ms:500},
    Pin{kind:ReviewedKind::MangaGeko,source:734865402529567092,package:"eu.kanade.tachiyomi.extension.en.mangarawclub",version_code:106003,
        sha:"3159dccfb0f8d509ec914915145426ee15fe08fdab4b792ad6087043756c891d",origin:"https://www.mgeko.cc",rate_ms:500},
];
/// Generic verification must never take ownership of an exact specialist's
/// package or any of its source IDs, even across versions or catalog changes.
pub(crate) fn fixed_identity_reserved(package:&str,source_ids:&BTreeSet<String>)->bool{
    PINS.iter().any(|p|p.package==package||source_ids.contains(&p.source.to_string()))
}
/// Complete exact reviewed package source set. Metadata can remain visible
/// for everything else, but no unsupported/missing/extra ID is executable.
pub(crate) fn has_reviewed_package_sources(package:&str,version_code:i64,source_ids:&BTreeSet<String>)->bool{
    !source_ids.is_empty()&&PINS.iter().filter(|p|p.package==package&&p.version_code==version_code)
        .map(|p|p.source.to_string()).collect::<BTreeSet<_>>()==*source_ids
}
/// Must be checked after passive signer/digest verification and before any
/// contained factory startup. Still not user origin/media approval.
pub(crate) fn reviewed_package_artifact(package:&str,version_code:i64,sha:&str,source_ids:&BTreeSet<String>)->bool{
    has_reviewed_package_sources(package,version_code,source_ids)&&
        PINS.iter().filter(|p|p.package==package&&p.version_code==version_code).all(|p|p.sha==sha)
}
pub(super) fn fixed_reviewed_info(source:i64,package:&str,version_code:i64,sha:[u8;32])->Option<(&'static str,u64,bool)>{
    PINS.iter().find(|p|p.source==source&&p.package==package&&p.version_code==version_code&&exact_digest(p.sha)==Some(sha))
        .map(|p|(p.origin,p.rate_ms,p.kind!=ReviewedKind::Webnex))
}
fn exact_digest(s:&str)->Option<[u8;32]>{
    if s.len()!=64||!s.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f')){return None;}
    let mut out=[0;32];
    for (i,p) in s.as_bytes().chunks_exact(2).enumerate(){
        out[i]=u8::from_str_radix(std::str::from_utf8(p).ok()?,16).ok()?;
    }
    Some(out)
}

/// All fields come from native admitted package/source/config state. This is
/// not a bridge object and never deserialized from extension or renderer.
pub(crate) struct AdmittedSource<'a>{
    pub(crate) source:i64,
    pub(crate) package:&'a str,
    pub(crate) version_code:i64,
    pub(crate) package_sha256:[u8;32],
    pub(crate) configured_base:&'a str,
    pub(crate) approved_origins:&'a [String],
    /// Explicit native approval for same-origin page retrieval, separate from metadata.
    pub(crate) approved_page_origins:&'a [String],
    /// Independently reviewed native exact media paths, not inferred from a manifest.
    pub(crate) approved_media_paths:&'a [String],
}
/// Native actor resolves and verifies these exact current DB handles and
/// source-qualified raw locators; never deserialize from bridge or publisher.
pub(crate) struct StoredMangaTarget<'a>{
    pub(crate) source:i64,
    pub(crate) package_sha256:[u8;32],
    pub(crate) generation:u64,
    pub(crate) manga_handle:i32,
    pub(crate) manga_locator:&'a str,
}
pub(crate) struct StoredChapterTarget<'a>{
    pub(crate) manga:StoredMangaTarget<'a>,
    pub(crate) chapter_handle:i32,
    pub(crate) chapter_locator:&'a str,
}
/// Caller first resolves positive local handles, verifies the exact current
/// source/package/generation + native chapter token and ordered manifest
/// digest against stored state, and borrows that manifest's actual raw pages.
/// Never build this from a renderer/JAR arbitrary URL or replace raw page DTOs.
/// Logical slot is zero-based; provider index can be contiguous base0 or base1.
pub(crate) struct StoredPageLocator<'a>{
    pub(crate) source:i64,
    pub(crate) package_sha256:[u8;32],
    pub(crate) generation:u64,
    pub(crate) manga_handle:i32,
    pub(crate) chapter_handle:i32,
    pub(crate) manga_locator:&'a str,
    pub(crate) chapter_locator:&'a str,
    pub(crate) manifest_digest:[u8;32],
    pub(crate) pages:&'a [serde_json::Value],
    pub(crate) slot:usize,
}
pub(crate) struct ReviewedSourceBroker{
    pin:&'static Pin,
    broker:SourceBroker,
    image_allowed:bool,
    media_paths:HashSet<String>,
}
fn approved_exact_origin(raw:&str,want:&str)->bool{
    approval_base(raw).is_ok_and(|base|base.path.is_empty()&&format!("https://{}",base.host)==want)
}
impl ReviewedSourceBroker{
    pub(crate) fn from_admitted(source:AdmittedSource<'_>)->Result<Self,Failure>{
        let pin=PINS.iter().find(|p|p.source==source.source&&p.package==source.package&&p.version_code==source.version_code&&
            exact_digest(p.sha)==Some(source.package_sha256)).ok_or(Failure::Rejected)?;
        if source.approved_origins.is_empty()||source.approved_origins.len()>16||source.approved_page_origins.len()>16||source.approved_media_paths.len()>MAX_MANIFEST_PAGES||!approved_exact_origin(source.configured_base,pin.origin)||
            !source.approved_origins.iter().any(|b|approved_exact_origin(b,pin.origin)){
            return Err(Failure::Rejected);
        }
        // Extra approved origins do not silently become part of this reviewed
        // profile, including mirrors and image CDNs.
        let origins=[pin.origin.to_owned()];
        let broker=SourceBroker::from_registered(source.source,source.package_sha256,&origins,&origins,
            definitions(pin.kind),Duration::from_millis(pin.rate_ms))?;
        let mut media_paths=HashSet::new();
        for path in source.approved_media_paths{
            if !path.starts_with('/')||path.starts_with("//")||path=="/"||path.len()>2048||
                path.contains('{')||path.contains('}') {return Err(Failure::Rejected);}
            let raw=format!("{}{path}",pin.origin);
            let u=public_url(&raw)?;
            if raw!=u.as_str()||u.query().is_some()||u.path()!=path||
                !media_paths.insert(path.clone()){return Err(Failure::Rejected);}
        }
        let image_allowed=pin.kind!=ReviewedKind::Webnex&&!media_paths.is_empty()&&source.approved_page_origins.iter().any(|b|approved_exact_origin(b,pin.origin));
        Ok(Self{pin,broker,image_allowed,media_paths})
    }
    pub(crate) fn kind(&self)->ReviewedKind{self.pin.kind}
    pub(crate) fn supports(&self,op:ReaderOp)->bool{
        match op{
            ReaderOp::Catalogue|ReaderOp::Details=>true,
            ReaderOp::Pages=>self.pin.kind!=ReviewedKind::Webnex,
            ReaderOp::Image=>self.image_allowed,
            _=>false,
        }
    }
    /// Bind exact source-derived catalogue query to the user's committed native
    /// request. An extension cannot choose another page, mode or search text.
    pub(crate) fn begin_catalogue(&self,actor:ActorBinding,outer_seq:u64,target:CatalogueTarget<'_>,deadline:Instant)->Result<BrokerOperation<'_>,Failure>{
        let (path,expected)=catalogue_query(self.pin.kind,target)?;
        let mut route=self.exact_route(ReaderOp::Catalogue,path,path.to_owned())?;
        route.expected_query=Some(expected);
        let referer=if self.pin.kind==ReviewedKind::BaeToon{Some("https://baetoon.com/advanced-search")}else{None};
        self.broker.begin_routes(actor,outer_seq,ReaderOp::Catalogue,referer,deadline,vec![route])
    }
    fn check_manga(&self,actor:&ActorBinding,target:&StoredMangaTarget<'_>)->Result<String,Failure>{
        if actor.source!=target.source||actor.package_sha256!=target.package_sha256||
            actor.generation!=target.generation||target.generation==0||target.manga_handle<=0||
            target.manga_locator.is_empty()||target.manga_locator.len()>MAX_URL{return Err(Failure::Rejected);}
        let (pattern,path)=match self.pin.kind{
            ReviewedKind::Webnex=>("/manga/{id}",format!("/manga/{}",target.manga_locator)),
            ReviewedKind::WeebCentral=>("/series/{id}/{id}",target.manga_locator.to_owned()),
            ReviewedKind::BaeToon=>("/title-detail/{id}",format!("/title-detail/{}",target.manga_locator)),
            ReviewedKind::MangaGeko=>("/manga/{id}/",target.manga_locator.to_owned()),
        };
        if !path_matches(pattern,&path)||(self.pin.kind==ReviewedKind::WeebCentral&&path.ends_with("/full-chapter-list")){
            return Err(Failure::Rejected);
        }
        // Reject normalization/escape instead of binding a different title.
        let raw=format!("{}{path}",self.pin.origin);let url=public_url(&raw)?;
        if raw!=url.as_str()||url.query().is_some(){return Err(Failure::Rejected);}
        Ok(path)
    }
    fn exact_route(&self,op:ReaderOp,template:&str,path:String)->Result<Route,Failure>{
        let mut rows=self.broker.approved.iter().filter(|r|r.operations.contains(&op)&&r.route.path==template);
        let mut route=rows.next().ok_or(Failure::Rejected)?.route.clone();
        if rows.next().is_some()||!path_matches(template,&path)||path.contains('{')||path.contains('}'){
            return Err(Failure::Rejected);
        }
        route.path=path;Ok(route)
    }
    pub(crate) fn begin_details(&self,actor:ActorBinding,outer_seq:u64,target:StoredMangaTarget<'_>,deadline:Instant)->Result<BrokerOperation<'_>,Failure>{
        let path=self.check_manga(&actor,&target)?;
        let routes=match self.pin.kind{
            ReviewedKind::Webnex=>vec![self.exact_route(ReaderOp::Details,"/manga/{id}",path)?],
            ReviewedKind::BaeToon=>vec![self.exact_route(ReaderOp::Details,"/title-detail/{id}",path)?],
            ReviewedKind::WeebCentral=>{
                let id=path.split('/').nth(2).ok_or(Failure::Rejected)?;
                let chapters=format!("/series/{id}/full-chapter-list");
                vec![self.exact_route(ReaderOp::Details,"/series/{id}/{id}",path)?,
                    self.exact_route(ReaderOp::Details,"/series/{id}/full-chapter-list",chapters)?]
            }
            ReviewedKind::MangaGeko=>{
                let chapters=format!("{path}all-chapters/");
                vec![self.exact_route(ReaderOp::Details,"/manga/{id}/",path)?,
                    self.exact_route(ReaderOp::Details,"/manga/{id}/all-chapters/",chapters)?]
            }
        };
        self.broker.begin_routes(actor,outer_seq,ReaderOp::Details,None,deadline,routes)
    }
    fn check_chapter(&self,actor:&ActorBinding,target:&StoredChapterTarget<'_>)->Result<String,Failure>{
        self.check_manga(actor,&target.manga)?;
        if target.chapter_handle<=0||target.chapter_locator.is_empty()||target.chapter_locator.len()>MAX_URL{
            return Err(Failure::Rejected);
        }
        let path=match self.pin.kind{
            ReviewedKind::WeebCentral|ReviewedKind::MangaGeko=>target.chapter_locator.to_owned(),
            ReviewedKind::BaeToon=>format!("/chapter-detail/{}",target.chapter_locator),
            ReviewedKind::Webnex=>return Err(Failure::Rejected),
        };
        if !chapter_patterns(self.pin.kind).iter().any(|p|path_matches(p,&path)){return Err(Failure::Rejected);}
        let raw=format!("{}{path}",self.pin.origin);let url=public_url(&raw)?;
        if raw!=url.as_str()||url.query().is_some(){return Err(Failure::Rejected);}
        Ok(path)
    }
    pub(crate) fn begin_pages(&self,actor:ActorBinding,outer_seq:u64,target:StoredChapterTarget<'_>,deadline:Instant)->Result<BrokerOperation<'_>,Failure>{
        let path=self.check_chapter(&actor,&target)?;
        let route=match self.pin.kind{
            ReviewedKind::WeebCentral=>self.exact_route(ReaderOp::Pages,"/chapters/{id}/images",format!("{path}/images"))?,
            ReviewedKind::BaeToon=>self.exact_route(ReaderOp::Pages,"/chapter-detail/{id}",path)?,
            ReviewedKind::MangaGeko=>self.exact_route(ReaderOp::Pages,"/chapter/{id}/",path)?,
            ReviewedKind::Webnex=>return Err(Failure::Rejected),
        };
        self.broker.begin_routes(actor,outer_seq,ReaderOp::Pages,None,deadline,vec![route])
    }
    pub(super) fn validate_dynamic_page_target(&self,actor:&ActorBinding,page:&StoredPageLocator<'_>)->Result<(),Failure>{
        if self.pin.kind==ReviewedKind::Webnex||actor.source!=page.source||actor.package_sha256!=page.package_sha256||
            actor.generation!=page.generation||page.generation==0||page.manga_handle<=0||page.chapter_handle<=0||
            page.manifest_digest==[0;32]{return Err(Failure::Rejected)}
        let target=StoredChapterTarget{manga:StoredMangaTarget{source:page.source,package_sha256:page.package_sha256,
            generation:page.generation,manga_handle:page.manga_handle,manga_locator:page.manga_locator},
            chapter_handle:page.chapter_handle,chapter_locator:page.chapter_locator};
        self.check_chapter(actor,&target)?;Ok(())
    }
    // A native manifest-bound approved media URL uses the same source-wide
    // rate/active scope as fixed metadata, but never fixed route redirects.
    pub(super) fn begin_dynamic_media_route(&self,actor:ActorBinding,seq:u64,route:Route,deadline:Instant)->Result<BrokerOperation<'_>,Failure>{
        if self.pin.kind==ReviewedKind::Webnex{return Err(Failure::Rejected)}
        self.broker.begin_routes_mode(actor,seq,ReaderOp::Image,None,deadline,vec![route],true)
    }
    pub(crate) fn begin_exact_page_image(&self,actor:ActorBinding,outer_seq:u64,page:StoredPageLocator<'_>,deadline:Instant)->Result<BrokerOperation<'_>,Failure>{
        if !self.supports(ReaderOp::Image)||actor.source!=page.source||actor.package_sha256!=page.package_sha256||
            actor.generation!=page.generation||page.generation==0||page.manga_handle<=0||page.chapter_handle<=0||
            page.manifest_digest==[0;32]||page.manga_locator.is_empty()||page.manga_locator.len()>MAX_URL||
            page.pages.is_empty()||page.pages.len()>MAX_MANIFEST_PAGES||page.slot>=page.pages.len(){
            return Err(Failure::Rejected);
        }
        let base=page.pages[0].get("index").and_then(|v|v.as_u64()).filter(|n|*n<=1).ok_or(Failure::Rejected)?;
        let item=&page.pages[page.slot];
        if item.get("index").and_then(|v|v.as_u64())!=Some(base+page.slot as u64){return Err(Failure::Rejected);}
        let raw=item.get("imageUrl").and_then(|v|v.as_str()).ok_or(Failure::Rejected)?;
        let url=public_url(raw)?;
        if raw!=url.as_str()||url.query().is_some()||url.path()=="/"||url.path().contains('{')||url.path().contains('}')||url.origin().ascii_serialization()!=self.pin.origin||!self.media_paths.contains(url.path()){
            return Err(Failure::Rejected);
        }

        let target=StoredChapterTarget{
            manga:StoredMangaTarget{source:page.source,package_sha256:page.package_sha256,generation:page.generation,
                manga_handle:page.manga_handle,manga_locator:page.manga_locator},
            chapter_handle:page.chapter_handle,chapter_locator:page.chapter_locator,
        };
        let chapter_path=self.check_chapter(&actor,&target)?;
        let chapter_paths=chapter_patterns(self.pin.kind);
        let referer=format!("{}{}",self.pin.origin,chapter_path);
        // Exact single image locator only, no generic path wildcard, CDN
        // inference, userinfo, query credentials, cross-origin redirect/cover.
        let route=Route{host:url.host_str().ok_or(Failure::Rejected)?.to_owned(),path:url.path().to_owned(),
            methods:&[Method::Get],query_keys:&[],post_keys:&[],kind:Kind::Image,max_response:MAX_IMAGE,
            referrer_paths:chapter_paths,allow_rsc:false,require_rsc:false,request_shape:Some(no_query),expected_query:None};
        self.broker.begin_routes(actor,outer_seq,ReaderOp::Image,Some(&referer),deadline,vec![route])
    }
}
fn chapter_patterns(kind:ReviewedKind)->&'static [&'static str]{
    match kind{
        ReviewedKind::WeebCentral=>&["/chapters/{id}"],
        ReviewedKind::BaeToon=>&["/chapter-detail/{id}"],
        ReviewedKind::MangaGeko=>&["/chapter/{id}/"],
        ReviewedKind::Webnex=>&[],
    }
}

type Query=BTreeMap<String,String>;
/// Native committed search text/page only, never publisher-supplied values.
/// Unknown modes/filter configurations remain explicitly unsupported.
pub(crate) enum CatalogueMode<'a>{Popular,Search(&'a str)}
pub(crate) struct CatalogueTarget<'a>{pub(crate) mode:CatalogueMode<'a>,pub(crate) page:u32}
fn catalogue_query(kind:ReviewedKind,target:CatalogueTarget<'_>)->Result<(&'static str,Query),Failure>{
    let page=target.page;
    if !(1..=MAX_PROFILE_PAGE).contains(&page){return Err(Failure::Rejected);}
    let text=match target.mode{
        CatalogueMode::Popular=>None,
        CatalogueMode::Search(raw)=>{
            if raw.len()>1024||raw.chars().any(|c|c.is_control()){return Err(Failure::Rejected);}
            let normalized=if kind==ReviewedKind::WeebCentral{
                raw.chars().map(|c|if matches!(c,'!'|'#'|':'|'('|')'|','|'-'){' '}else{c}).collect::<String>().trim().to_owned()
            }else{raw.trim().to_owned()};
            if normalized.is_empty(){return Err(Failure::Rejected);}
            Some(normalized)
        }
    };
    let mut q=Query::new();
    let mut put=|k:&str,v:&str|{q.insert(k.to_owned(),v.to_owned());};
    let path=match kind{
        ReviewedKind::Webnex=>{
            if let Some(text)=text{put("q",&text);}else{put("sort","coverage");}
            if page>1{put("page",&page.to_string());}
            "/browse"
        },
        ReviewedKind::WeebCentral=>{
            if let Some(text)=text{put("text",&text);}else{
                for(k,v)in [("text",""),("sort","Popularity"),("order","Descending"),("official","Any"),("anime","Any"),("adult","Any")]{put(k,v);}
            }
            put("limit","32");put("offset",&((page-1)*32).to_string());put("display_mode","Full Display");
            "/search/data"
        },
        ReviewedKind::BaeToon=>{
            put("sort","most-view");if let Some(text)=text{put("text",&text);}
            put("page",&page.to_string());put("limit","24");"/api/titles/search"
        },
        ReviewedKind::MangaGeko=>{
            if let Some(text)=text{put("search",&text);put("results",&page.to_string());"/search/"}
            else{put("page",&page.to_string());put("sort","popular_all_time");put("safe_mode","1");"/browse-comics/data/"}
        },
    };
    Ok((path,q))
}

fn query(url:&Url)->Query{
    url.query_pairs().map(|(k,v)|(k.into_owned(),v.into_owned())).collect()
}
fn exact(q:&Query,keys:&[&str])->bool{q.len()==keys.len()&&keys.iter().all(|k|q.contains_key(*k))}
fn val(q:&Query,key:&str,want:&str)->bool{q.get(key).is_some_and(|v|v==want)}
fn number(q:&Query,key:&str,min:u32,max:u32)->Option<u32>{
    let s=q.get(key)?;let n=s.parse::<u32>().ok()?;
    (n>=min&&n<=max&&n.to_string()==*s).then_some(n)
}
fn term(q:&Query,key:&str)->bool{
    q.get(key).is_some_and(|v|!v.is_empty()&&v.len()<=1024&&v.trim()==v.as_str()&&!v.chars().any(|c|c.is_control()))
}
fn no_query(url:&Url)->bool{url.query().is_none()}
fn webnex_catalogue(url:&Url)->bool{
    let q=query(url);let page=q.contains_key("page");
    if page&&number(&q,"page",2,MAX_PROFILE_PAGE).is_none(){return false;}
    if q.contains_key("sort"){val(&q,"sort","coverage")&&if page{exact(&q,&["sort","page"])}else{exact(&q,&["sort"])}}
    else{term(&q,"q")&&if page{exact(&q,&["q","page"])}else{exact(&q,&["q"])}}
}
fn webnex_detail(url:&Url)->bool{
    if no_query(url){return true;}
    let q=query(url);exact(&q,&["page"])&&number(&q,"page",2,MAX_PROFILE_PAGE).is_some()
}
fn weeb_catalogue(url:&Url)->bool{
    let q=query(url);
    if !val(&q,"limit","32")||!val(&q,"display_mode","Full Display")||
        !number(&q,"offset",0,(MAX_PROFILE_PAGE-1)*32).is_some_and(|n|n%32==0){return false;}
    if val(&q,"text",""){
        exact(&q,&["text","sort","order","official","anime","adult","limit","offset","display_mode"])&&
        val(&q,"sort","Popularity")&&val(&q,"order","Descending")&&val(&q,"official","Any")&&val(&q,"anime","Any")&&val(&q,"adult","Any")
    }else{
        exact(&q,&["text","limit","offset","display_mode"])&&term(&q,"text")
    }
}
fn weeb_detail(url:&Url)->bool{
    no_query(url)&&url.path_segments().and_then(|s|s.last())!=Some("full-chapter-list")
}
fn weeb_manifest(url:&Url)->bool{
    let q=query(url);exact(&q,&["is_prev","reading_style"])&&val(&q,"is_prev","False")&&val(&q,"reading_style","long_strip")
}
fn bae_catalogue(url:&Url)->bool{
    let q=query(url);val(&q,"sort","most-view")&&val(&q,"limit","24")&&number(&q,"page",1,MAX_PROFILE_PAGE).is_some()&&
        if q.contains_key("text"){exact(&q,&["sort","text","page","limit"])&&term(&q,"text")}else{exact(&q,&["sort","page","limit"])}
}
fn bae_rsc(url:&Url)->bool{url.query()==Some("_rsc")}
fn geko_catalogue(url:&Url)->bool{
    let q=query(url);exact(&q,&["page","sort","safe_mode"])&&val(&q,"sort","popular_all_time")&&val(&q,"safe_mode","1")&&
        number(&q,"page",1,MAX_PROFILE_PAGE).is_some()
}
fn geko_search(url:&Url)->bool{
    let q=query(url);exact(&q,&["search","results"])&&term(&q,"search")&&number(&q,"results",1,MAX_PROFILE_PAGE).is_some()
}
fn doc(path:&'static str,keys:&'static [&'static str],shape:fn(&Url)->bool,ops:&'static [ReaderOp])->RouteDefinition{
    RouteDefinition{destination:0,relative_path:path,methods:&[Method::Get],query_keys:keys,post_keys:&[],
        kind:Kind::Document,max_response:MAX_DOCUMENT,operations:ops,referrer_paths:&[],allow_rsc:false,
        require_rsc:false,request_shape:Some(shape)}
}
fn bae_rsc_route(path:&'static str,op:&'static [ReaderOp])->RouteDefinition{
    RouteDefinition{allow_rsc:true,require_rsc:true,..doc(path,&["_rsc"],bae_rsc,op)}
}
fn definitions(kind:ReviewedKind)->Vec<RouteDefinition>{
    match kind{
        ReviewedKind::Webnex=>vec![
            doc("/browse",&["sort","q","page"],webnex_catalogue,&[ReaderOp::Catalogue]),
            doc("/manga/{id}",&["page"],webnex_detail,&[ReaderOp::Details]),
        ],
        ReviewedKind::WeebCentral=>vec![
            doc("/search/data",&["text","sort","order","official","anime","adult","limit","offset","display_mode"],weeb_catalogue,&[ReaderOp::Catalogue]),
            doc("/series/{id}/{id}",&[],weeb_detail,&[ReaderOp::Details]),
            doc("/series/{id}/full-chapter-list",&[],no_query,&[ReaderOp::Details]),
            doc("/chapters/{id}/images",&["is_prev","reading_style"],weeb_manifest,&[ReaderOp::Pages]),
        ],
        ReviewedKind::BaeToon=>vec![
            RouteDefinition{referrer_paths:&["/advanced-search"],..doc("/api/titles/search",&["sort","text","page","limit"],bae_catalogue,&[ReaderOp::Catalogue])},
            bae_rsc_route("/title-detail/{id}",&[ReaderOp::Details]),
            bae_rsc_route("/chapter-detail/{id}",&[ReaderOp::Pages]),
        ],
        ReviewedKind::MangaGeko=>vec![
            doc("/browse-comics/data/",&["page","sort","safe_mode"],geko_catalogue,&[ReaderOp::Catalogue]),
            doc("/search/",&["search","results"],geko_search,&[ReaderOp::Catalogue]),
            doc("/manga/{id}/",&[],no_query,&[ReaderOp::Details]),
            doc("/manga/{id}/all-chapters/",&[],no_query,&[ReaderOp::Details]),
            doc("/chapter/{id}/",&[],no_query,&[ReaderOp::Pages]),
        ],
    }
}
