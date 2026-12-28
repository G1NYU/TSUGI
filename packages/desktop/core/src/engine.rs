//! Opt-in engine host, isolated from the app's account and media-source credentials.
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use host::{Host, Message, Profile, Request, Settings, Vpn};

use crate::bridge::Outbound;

pub const VERSION: &str = host::VERSION;
const MAX_CACHE: u64 = 20 << 30;
const MAX_UPLOAD: u64 = 10 << 20;
fn disabled() -> Settings {
    Settings { upload: Some(0),cache:5<<30,incoming:false,torrent:false,usenet:false,vpn:None,client_version:None }
}
fn web_url(raw:&str)->bool {url::Url::parse(raw).is_ok_and(|u|matches!(u.scheme(),"https"|"http")&&u.host_str().is_some()&&u.username().is_empty()&&u.password().is_none())}
fn basename(raw:&str)->String{raw.rsplit(['/', '\\']).next().unwrap_or(raw).to_lowercase()}
fn ready_name(raw:&str)->Option<String>{
    let url=url::Url::parse(raw).ok()?;
    if url.scheme()!="http"||!matches!(url.host_str(),Some("127.0.0.1"|"[::1]"))||url.port().is_none()||!url.username().is_empty()||url.password().is_some(){return None;}
    let actual=percent_encoding::percent_decode_str(url.path_segments()?.last()?).decode_utf8().ok()?;
    Some(basename(&actual))
}
fn valid_route(vpn: &Option<Vpn>) -> bool {
    match vpn {
        None => true,
        Some(Vpn::Network {name}) => !name.trim().is_empty() && name.len() <= 256 && !name.chars().any(char::is_control),
        Some(Vpn::Wireguard {config}) => !config.trim().is_empty() && config.len() <= 65536 && !config.contains('\0'),
    }
}
fn valid_id(id:&str)->bool { !id.is_empty() && id.len()<=100 && id.bytes().all(|b| b.is_ascii_alphanumeric()||b==b'-') }
fn valid_ref(t:&host::TorrentSource)->bool {
    t.info_hash.len()==40 && t.info_hash.bytes().all(|b|b.is_ascii_hexdigit()) && t.sources.len()<=32 && t.sources.iter().all(|s|s.len()<=2048 && (s.starts_with("tracker:")||s.starts_with("dht:")||s.starts_with("peer:"))) && t.filename.as_ref().is_some_and(|s|!s.trim().is_empty()&&s.len()<=1024)
}
fn valid_usenet(u:&host::UsenetSource)->bool {
    u.nzb_url.len()<=4096 && web_url(&u.nzb_url) && !u.servers.is_empty() && u.servers.len()<=8 && u.servers.iter().all(|s|s.len()<=2048 && url::Url::parse(s).is_ok_and(|url|url.scheme()=="nntps" && url.host_str().is_some())) && u.filename.as_ref().is_some_and(|s|!s.trim().is_empty()&&s.len()<=1024) && u.user_agent.as_ref().is_none_or(|s|s.len()<=512)
}
#[derive(Default)]
struct DirectChoice { files:HashMap<String,String>, selected:Option<String>, listed:bool, ready:bool }
fn video_name(name:&str)->bool{
    name.rsplit_once('.').is_some_and(|(_,ext)|matches!(ext.to_ascii_lowercase().as_str(),"mp4"|"mkv"|"webm"|"mov"|"avi"|"m4v"|"mpg"|"mpeg"|"ts"|"m2ts"))
}
fn direct_source(hash:&str,trackers:&[String])->bool{
    hash.len()==40&&hash.bytes().all(|b|b.is_ascii_hexdigit())&&trackers.len()<=16&&trackers.iter().all(|t|
        t.len()<=2048&&url::Url::parse(t).is_ok_and(|u|matches!(u.scheme(),"https"|"http"|"udp")&&u.host_str().is_some()&&u.username().is_empty()&&u.password().is_none()&&u.fragment().is_none()))
}
struct Gate { settings:Settings, streams:HashMap<String,String>,direct:HashMap<String,DirectChoice>, probes:HashSet<String>, held:HashMap<String,Arc<AtomicBool>>,pending_settings:Option<Settings> }
impl Default for Gate {fn default()->Self {Self{settings:disabled(),streams:HashMap::new(),direct:HashMap::new(),probes:HashSet::new(),held:HashMap::new(),pending_settings:None}}}
struct Engine { host:Host, gate:Arc<Mutex<Gate>>, emit:Arc<dyn Fn(Outbound)+Send+Sync> }
static ENGINE:OnceLock<Engine>=OnceLock::new();

pub fn start(dir:PathBuf, emit:impl Fn(Outbound)+Send+Sync+'static) {
    let emit:Arc<dyn Fn(Outbound)+Send+Sync>=Arc::new(emit);
    let gate=Arc::new(Mutex::new(Gate::default()));
    let observed=gate.clone();let out=emit.clone();
    match Host::start(dir,Profile::Desktop,move |mut m|{
        let mut wrong_file=None;
        if let Ok(mut g)=observed.lock(){match &mut m{
            Message::StreamReady{id,url}=>{
                let actual=ready_name(url);
                let valid=if let Some(direct)=g.direct.get_mut(id){
                    let matches=actual.as_ref().is_some_and(|name|video_name(name)&&
                        if direct.listed{direct.selected.as_ref()==Some(name)}else{!direct.ready});
                    if matches{direct.ready=true;}
                    matches
                }else{actual.as_ref().is_some_and(|name|g.streams.get(id)==Some(name))};
                if !valid{wrong_file=Some(id.clone());g.streams.remove(id);g.direct.remove(id);}
            },
            Message::StreamFiles{id,files}=>{
                if let Some(direct)=g.direct.get_mut(id){
                    if direct.ready||direct.selected.is_some()||direct.listed{wrong_file=Some(id.clone());}
                    else{
                        direct.listed=true;
                        files.retain(|f|!f.selector.is_empty()&&f.selector.len()<=128&&f.name.len()<=1024&&!f.name.chars().any(char::is_control)&&f.size>0&&video_name(&f.name));
                        files.truncate(500);
                        for f in files.iter(){if direct.files.insert(f.selector.clone(),basename(&f.name)).is_some(){wrong_file=Some(id.clone());}}
                        if files.is_empty(){wrong_file=Some(id.clone());}
                    }
                    if wrong_file.is_some(){g.direct.remove(id);}
                }
            },
            Message::EngineNetworks{networks}=>{for network in networks{network.addresses.clear();}},
            Message::EngineProbed{request,error,..}=>{g.probes.remove(request);if error.is_some(){*error=Some("The link did not respond.".into());}},
            // Never send credential-bearing provider errors into the page or logs.
            Message::StreamFailed{id,reason}=>{g.streams.remove(id);g.direct.remove(id);*reason="The stream could not be opened.".into();},_=>{}
        }}
        if let Some(id)=wrong_file{
            if let Some(engine)=ENGINE.get(){engine.host.send(Request::StreamClose{id:Some(id.clone())});}
            out(Outbound::Stream(Message::StreamFailed{id,reason:"The release did not contain the exact selected file.".into()}));
        }else{out(Outbound::Stream(m));}
    }) {
        Ok(host)=>{host.send(Request::EngineSettings(disabled()));let _=ENGINE.set(Engine{host,gate,emit});},
        Err(_)=>log::warn!("stream engine could not start"),
    }
}

pub fn send(request:Request, unavailable:impl Fn(Outbound)) {
    let Some(engine)=ENGINE.get() else {
        match request {Request::StreamOpen{id,..}=>unavailable(Outbound::Stream(Message::StreamFailed{id,reason:"The stream engine is unavailable.".into()})),Request::EngineProbe{request,..}=>unavailable(Outbound::Stream(Message::EngineProbed{request,status:None,size:None,error:Some("The stream engine is unavailable.".into())})),_=>{}}
        return;
    };
    let Ok(mut gate)=engine.gate.lock() else{return};
    match request {
        Request::EngineSettings(mut settings)=>{
            // Without a deliberate upload cap, never upload. Incoming and automatic UPnP stay disabled.
            settings.upload=Some(settings.upload.unwrap_or(0).min(MAX_UPLOAD));settings.cache=settings.cache.min(MAX_CACHE);settings.incoming=false;
            if !valid_route(&settings.vpn) {settings.torrent=false;settings.usenet=false;}
            settings.client_version=None;
            let changed=gate.settings.vpn!=settings.vpn || gate.settings.torrent&&!settings.torrent || gate.settings.usenet&&!settings.usenet || settings.upload.unwrap_or(0)<gate.settings.upload.unwrap_or(0);
            let mut closed=Vec::new();
            if changed {
                engine.host.send(Request::StreamClose{id:None});
                closed.extend(gate.streams.drain().map(|(id,_)|id));closed.extend(gate.direct.drain().map(|(id,_)|id));
                for (key, revoked) in &gate.held {revoked.store(true,Ordering::Relaxed);engine.host.release(key);}
            }
            if !gate.held.is_empty()&&(changed||gate.pending_settings.is_some()){
                // The blocking host hold may not have reached its queue yet. Keep the
                // old route until every revoked hold has actually exited.
                gate.pending_settings=Some(settings);gate.settings.torrent=false;gate.settings.usenet=false;
            }else{
                gate.settings=settings.clone();engine.host.send(Request::EngineSettings(settings));
            }
            drop(gate);
            for id in closed {(engine.emit)(Outbound::Stream(Message::StreamFailed{id,reason:"Stream engine settings changed. Restart playback to use the new settings.".into()}));}
        },
        Request::StreamOpen{id,torrent,usenet,bitrate}=>{
            let allowed=match (&torrent,&usenet){(Some(t),None)=>gate.settings.torrent&&valid_ref(t),(None,Some(u))=>gate.settings.usenet&&valid_usenet(u),_=>false};
            if !allowed||!valid_id(&id)||gate.streams.len()+gate.direct.len()>=3||gate.streams.contains_key(&id)||gate.direct.contains_key(&id) {
                drop(gate);(engine.emit)(Outbound::Stream(Message::StreamFailed{id,reason:"Enable the appropriate stream engine and choose a valid version.".into()}));return;
            }
            let name=torrent.as_ref().and_then(|t|t.filename.as_deref()).or_else(||usenet.as_ref().and_then(|u|u.filename.as_deref())).unwrap_or("");
            gate.streams.insert(id.clone(),basename(name));
            engine.host.send(Request::StreamOpen{id,torrent,usenet,bitrate});
        },
        Request::StreamClose{id}=>{if let Some(id)=&id{gate.streams.remove(id);gate.direct.remove(id);}else{gate.streams.clear();gate.direct.clear();}engine.host.send(Request::StreamClose{id});},
        Request::StreamChoose{id,selector}=>{
            // Catalogue references may never silently switch file. Only a direct
            // user-opened release exposes a selector from its native file listing.
            if let Some(direct)=gate.direct.get_mut(&id){if !direct.ready&&direct.selected.is_none(){
                if let Some(name)=direct.files.get(&selector){direct.selected=Some(name.clone());engine.host.send(Request::StreamChoose{id,selector});}
            }}
        },
        Request::StreamStats{id,on}=>{if gate.streams.contains_key(&id)||gate.direct.contains_key(&id){engine.host.send(Request::StreamStats{id,on});}},
        Request::EngineCache{clear}=>{engine.host.send(Request::EngineCache{clear:clear&&gate.streams.is_empty()&&gate.direct.is_empty()&&gate.held.is_empty()});},
        Request::EngineNetworks=>{engine.host.send(Request::EngineNetworks);},
        Request::TorrentScrape{request,..}=>{drop(gate);(engine.emit)(Outbound::Stream(Message::TorrentScraped{request,torrents:Default::default()}));},
        Request::EngineProbe{request,url,headers}=>{
            let allowed=gate.pending_settings.is_none()&&gate.settings.vpn.is_none()&&valid_id(&request)&&gate.probes.len()<2&&url.len()<=4096&&web_url(&url)&&headers.is_empty();
            if !allowed||!gate.probes.insert(request.clone()) {drop(gate);(engine.emit)(Outbound::Stream(Message::EngineProbed{request,status:None,size:None,error:Some("The link cannot be checked safely.".into())}));return;}
            engine.host.send(Request::EngineProbe{request,url,headers});
        }
    }
}

/// A separate IPC from catalogue opens: only an explicit user-pasted link
/// may ask the host to list files rather than specifying the exact filename.
pub fn open_direct(id:String,hash:String,trackers:Vec<String>,emit:impl Fn(Outbound)){
    let failed=||emit(Outbound::Stream(Message::StreamFailed{id:id.clone(),reason:"Enable torrent support and choose a valid video link.".into()}));
    let Some(engine)=ENGINE.get() else{return failed();};
    let Ok(mut gate)=engine.gate.lock() else{return failed();};
    if !gate.settings.torrent||gate.pending_settings.is_some()||!valid_id(&id)||!direct_source(&hash,&trackers)||gate.streams.len()+gate.direct.len()>=3||gate.streams.contains_key(&id)||gate.direct.contains_key(&id){drop(gate);return failed();}
    gate.direct.insert(id.clone(),DirectChoice::default());
    let torrent=host::TorrentSource{info_hash:hash,file_idx:None,filename:None,sources:trackers.into_iter().map(|t|format!("tracker:{t}")).collect()};
    engine.host.send(Request::StreamOpen{id,torrent:Some(torrent),usenet:None,bitrate:None});
}

pub fn download_reference(value:serde_json::Value)->Result<host::Held,&'static str>{
    let held:host::Held=serde_json::from_value(value).map_err(|_|"Invalid stream reference.")?;
    match (&held.torrent,&held.usenet,&held.choose) {
        (Some(t),None,None) if valid_ref(t)=>Ok(held),
        (None,Some(u),None) if valid_usenet(u)=>Ok(held),
        _=>Err("Choose a version with an exact stream file."),
    }
}

pub struct DownloadLease {
    key:String,
    pub url:String,
    pub revoked:Arc<AtomicBool>,
    worker_done:Arc<AtomicBool>,
    lease_done:Arc<AtomicBool>,
}
impl Drop for DownloadLease {
    fn drop(&mut self){
        self.revoked.store(true,Ordering::Relaxed);
        if let Some(engine)=ENGINE.get(){
            engine.host.release(&self.key);
            self.lease_done.store(true,Ordering::SeqCst);
            if self.worker_done.load(Ordering::SeqCst){finish_held(engine,&self.key);}
        }
    }
}
fn finish_held(engine:&Engine,key:&str){
    if let Ok(mut gate)=engine.gate.lock(){
        gate.held.remove(key);
        if gate.held.is_empty(){if let Some(settings)=gate.pending_settings.take(){
            gate.settings=settings.clone();engine.host.send(Request::EngineSettings(settings));
        }}
    }
}
pub fn hold_download(key:&str,held:host::Held,stop:&AtomicBool)->Result<DownloadLease,&'static str>{
    let engine=ENGINE.get().ok_or("The stream engine is unavailable.")?;
    let expected=held.torrent.as_ref().and_then(|t|t.filename.as_deref()).or_else(||held.usenet.as_ref().and_then(|u|u.filename.as_deref())).map(basename).ok_or("Choose an exact stream file.")?;
    let revoked=Arc::new(AtomicBool::new(false));
    {
        let mut gate=engine.gate.lock().map_err(|_|"The stream engine is unavailable.")?;
        let allowed=match (&held.torrent,&held.usenet,&held.choose) {
            (Some(t),None,None)=>gate.settings.torrent&&valid_ref(t),
            (None,Some(u),None)=>gate.settings.usenet&&valid_usenet(u),_=>false,
        };
        if !allowed||gate.held.len()>=4||gate.held.contains_key(key){return Err("Enable the appropriate stream engine and retry the download.");}
        gate.held.insert(key.into(),revoked.clone());
    }
    let mut lease=DownloadLease{key:key.into(),url:String::new(),revoked,worker_done:Arc::new(AtomicBool::new(false)),lease_done:Arc::new(AtomicBool::new(false))};
    let (reply,received)=std::sync::mpsc::sync_channel(1);
    let worker_key=key.to_string();let worker_revoked=lease.revoked.clone();let worker_done=lease.worker_done.clone();let lease_done=lease.lease_done.clone();
    if std::thread::Builder::new().name("engine-download-open".into()).spawn(move||{
        if !worker_revoked.load(Ordering::Relaxed){
            let result=engine.host.hold(&worker_key,held,Duration::from_secs(120));
            if reply.send(result).is_err(){engine.host.release(&worker_key);}
        }
        worker_done.store(true,Ordering::SeqCst);
        if lease_done.load(Ordering::SeqCst){finish_held(engine,&worker_key);}
    }).is_err(){lease.worker_done.store(true,Ordering::SeqCst);return Err("The stream engine could not start.");}
    loop{
        if stop.load(Ordering::Relaxed)||lease.revoked.load(Ordering::Relaxed){return Err("Stream download was interrupted.");}
        match received.recv_timeout(Duration::from_millis(200)){
            Ok(Ok(url)) if ready_name(&url).as_ref()==Some(&expected)=>{lease.url=url;return Ok(lease);},
            Ok(Ok(_))=>return Err("The release did not contain the exact selected file."),
            Ok(Err(_))|Err(std::sync::mpsc::RecvTimeoutError::Disconnected)=>return Err("The stream could not be opened for download."),
            Err(std::sync::mpsc::RecvTimeoutError::Timeout)=>{},
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;
    #[test]
    fn native_engine_denies_unapproved_stream_and_probes_only_local_fixture() {
        use std::{io::{Read,Write},net::TcpListener,sync::mpsc,thread};
        let root=std::env::temp_dir().join(format!("tsugi-engine-probe-{}",std::process::id()));
        let (tx,rx)=mpsc::channel();
        start(root,move|m|{let _=tx.send(m);});
        open_direct("direct-disabled".into(),"f".repeat(40),vec![],|m|{assert!(matches!(m,Outbound::Stream(Message::StreamFailed{id,..}) if id=="direct-disabled"));});
        let torrent=host::TorrentSource{info_hash:"f".repeat(40),file_idx:Some(0),filename:Some("original.mp4".into()),sources:vec![]};
        send(Request::StreamOpen{id:"disabled".into(),torrent:Some(torrent),usenet:None,bitrate:None},|_|panic!("host unavailable"));
        assert!(matches!(rx.recv_timeout(Duration::from_secs(5)).unwrap(),Outbound::Stream(Message::StreamFailed{id,..}) if id=="disabled"));
        let mut locked=disabled();locked.torrent=true;locked.vpn=Some(Vpn::Wireguard{config:String::new()});
        send(Request::EngineSettings(locked),|_|panic!("host unavailable"));
        let torrent=host::TorrentSource{info_hash:"f".repeat(40),file_idx:Some(0),filename:Some("original.mp4".into()),sources:vec![]};
        send(Request::StreamOpen{id:"vpn-locked".into(),torrent:Some(torrent),usenet:None,bitrate:None},|_|panic!("host unavailable"));
        assert!(matches!(rx.recv_timeout(Duration::from_secs(5)).unwrap(),Outbound::Stream(Message::StreamFailed{id,..}) if id=="vpn-locked"));
        send(Request::EngineSettings(disabled()),|_|panic!("host unavailable"));
        let listener=TcpListener::bind("127.0.0.1:0").unwrap();let address=listener.local_addr().unwrap();
        let server=thread::spawn(move||{let (mut socket,_)=listener.accept().unwrap();socket.set_read_timeout(Some(Duration::from_secs(5))).unwrap();let mut buf=[0;4096];let _=socket.read(&mut buf).unwrap();socket.write_all(b"HTTP/1.1 206 Partial Content\r\nContent-Length: 1\r\nContent-Range: bytes 0-0/1234\r\nConnection: close\r\n\r\nx").unwrap();});
        send(Request::EngineProbe{request:"probe-fixture".into(),url:format!("http://{address}/original-fixture"),headers:Default::default()},|_|panic!("host unavailable"));
        assert!(matches!(rx.recv_timeout(Duration::from_secs(15)).unwrap(),Outbound::Stream(Message::EngineProbed{request,status:Some(206),size:Some(1234),error:None}) if request=="probe-fixture"));
        server.join().unwrap();
    }

    #[test]
    fn engine_starts_disabled_without_incoming_or_upload() {
        assert_eq!(ready_name("http://127.0.0.1:1234/s/opaque/Original%20Film.mp4").as_deref(),Some("original film.mp4"));assert!(ready_name("http://127.0.0.1.attacker.test:1234/original.mp4").is_none());
        assert!(direct_source(&"a".repeat(40),&["udp://tracker.example.test:80/announce".into()]));assert!(!direct_source(&"a".repeat(40),&["https://name:secret@example.test/announce".into()]));assert!(video_name("fixture.MKV"));assert!(!video_name("fixture.mp3"));
        let gate=Gate::default();assert!(!gate.settings.torrent&&!gate.settings.usenet&&!gate.settings.incoming);assert_eq!(gate.settings.upload,Some(0));
        assert!(!valid_route(&Some(Vpn::Network{name:"".into()})));assert!(!valid_route(&Some(Vpn::Wireguard{config:"".into()})));assert!(valid_route(&Some(Vpn::Network{name:"Fixture VPN".into()})));
        let mut t=host::TorrentSource{info_hash:"f".repeat(40),file_idx:Some(0),filename:Some("original.mp4".into()),sources:vec![]};assert!(valid_ref(&t));t.info_hash="bad".into();assert!(!valid_ref(&t));
        let mut u=host::UsenetSource{nzb_url:"https://example.test/fixture.nzb".into(),servers:vec!["nntps://example.test:563/2".into()],filename:Some("original.mp4".into()),user_agent:None};assert!(valid_usenet(&u));u.servers=vec!["nntp://example.test:119/2".into()];assert!(!valid_usenet(&u));
    }
}
