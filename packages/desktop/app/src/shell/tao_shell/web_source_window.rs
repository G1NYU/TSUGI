//! An opt-in external site child WebView inside the existing TSUGI window.
//! Website content never gets the trusted app IPC, custom protocols, preload
//! scripts, downloads, popups or shared app/browser data.
use std::path::PathBuf;
use std::sync::{Arc,atomic::{AtomicU64,Ordering}};
#[cfg(feature="native-reader")]
use std::sync::{Mutex,atomic::AtomicBool};
#[cfg(feature="native-reader")]
use aiostreams_desktop_core::web_reader_pages::{PageBinding,PageSession,PageSummary};
use aiostreams_desktop_core::web_sources::{self, Bounds, Capture, CaptureMode};
use tao::{dpi::{PhysicalPosition, PhysicalSize}, event_loop::EventLoopProxy, window::Window};
use wry::{NewWindowResponse, Rect, WebContext, WebView, WebViewBuilder};
use crate::UserEvent;

pub(super) struct WebSourceWindow {
    webview: WebView,
    _context: WebContext,
    scope: String,
    source: String,
    home: String,
    bounds: Bounds,
    pub generation: u64,
    navigation_epoch: Arc<AtomicU64>,
    pub pending: Option<String>,
}
fn physical(bounds: Bounds, size: PhysicalSize<u32>) -> Rect {
    let x = (bounds.x * f64::from(size.width)).round() as u32;
    let y = (bounds.y * f64::from(size.height)).round() as u32;
    let right = ((bounds.x + bounds.width) * f64::from(size.width)).round() as u32;
    let bottom = ((bounds.y + bounds.height) * f64::from(size.height)).round() as u32;
    Rect { position: PhysicalPosition::new(x as i32,y as i32).into(),size:PhysicalSize::new(right.saturating_sub(x),bottom.saturating_sub(y)).into() }
}
fn capture_epoch_matches(navigation:&AtomicU64,epoch:u64)->bool { navigation.load(Ordering::Acquire)==epoch }
impl WebSourceWindow {
    pub fn open(parent: &Window, root: PathBuf, scope: String, source: String, home: String, url: String, bounds: Bounds, generation: u64) -> Result<Self, &'static str> {
        if !bounds.valid() || bounds.y * f64::from(parent.inner_size().height) < 48.0 { return Err("Invalid website viewer bounds."); }
        let origin = web_sources::public_url(&home).ok_or("Enter a public HTTPS website.")?;
        let url = web_sources::same_origin(&origin, &url).ok_or("The URL must belong to this website.")?;
        let key = web_sources::browser_key(&scope,&source,&home).ok_or("Invalid website identity.")?;
        let profile = root.join(key);
        std::fs::create_dir_all(&root).map_err(|_| "Could not create website storage.")?;
        use std::os::windows::fs::MetadataExt;
        if std::fs::symlink_metadata(&root).map_err(|_| "Could not inspect website storage.")?.file_attributes() & 0x400 != 0 {
            return Err("Invalid website storage folder.");
        }
        std::fs::create_dir_all(&profile).map_err(|_| "Could not create website profile.")?;
        if std::fs::symlink_metadata(&profile).map_err(|_| "Could not inspect website profile.")?.file_attributes() & 0x400 != 0 {
            return Err("Invalid website profile folder.");
        }
        let mut context = WebContext::new(Some(profile));
        let navigation_epoch=Arc::new(AtomicU64::new(1));
        let navigation=navigation_epoch.clone();let loading=navigation_epoch.clone();
        let webview = WebViewBuilder::new_with_web_context(&mut context)
            .with_bounds(physical(bounds,parent.inner_size()))
            .with_devtools(false).with_download_started_handler(|_, _| false)
            .with_navigation_handler(move |candidate| {
                navigation.fetch_add(1,Ordering::AcqRel);
                web_sources::permits_navigation(&origin,&candidate)
            })
            .with_on_page_load_handler(move |event,_|{
                if matches!(event,wry::PageLoadEvent::Started){loading.fetch_add(1,Ordering::AcqRel);}
            })
            .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
            .build_as_child(parent).map_err(|_| "Could not create isolated website browser.")?;
        webview.load_url(url.as_str()).map_err(|_| "Could not open website.")?;
        Ok(Self { webview, _context: context, scope, source, home, bounds, generation, navigation_epoch, pending: None })
    }
    pub fn matches(&self, scope: &str, source: &str) -> bool { self.scope == scope && self.source == source }
    pub fn hide_for_resize(&self) { let _ = self.webview.set_visible(false); }
    pub fn set_bounds(&mut self, bounds: Bounds, size:PhysicalSize<u32>) -> Result<(), &'static str> {
        if !bounds.valid() || bounds.y * f64::from(size.height) < 48.0 { return Err("Invalid website viewer bounds."); }
        self.webview.set_bounds(physical(bounds,size)).map_err(|_| "Could not resize website viewer.")?;
        self.bounds = bounds;
        self.webview.set_visible(true).map_err(|_| "Could not restore website viewer.")?;
        Ok(())
    }
    pub fn capture_still_current(&self, capture: &Capture, epoch: u64) -> bool {
        capture_epoch_matches(&self.navigation_epoch,epoch) && self.webview.url().is_ok_and(|url| url == capture.url)
    }
    pub fn back(&self) -> Result<(), &'static str> { self.webview.go_back().map_err(|_| "Could not go back.") }
    pub fn navigate(&self,expected_page:&str,url:&str)->Result<(),&'static str>{
        if self.scope!="read"||self.pending.is_some(){return Err("Finish the current website capture first.");}
        let home=web_sources::public_url(&self.home).ok_or("Invalid website identity.")?;
        let current=self.webview.url().map_err(|_|"Could not read the selected website page.")?;
        let target=web_sources::selected_navigation(&home,&current,expected_page,url)?;
        if target.as_str()==current{return Ok(());}
        self.navigation_epoch.fetch_add(1,Ordering::AcqRel);
        self.webview.load_url(target.as_str()).map_err(|_|"Could not open the selected chapter.")
    }
    #[cfg(feature="native-reader")]
    pub fn pages_still_current(&self,binding:&PageBinding,epoch:u64)->bool{
        self.navigation_epoch.load(Ordering::Acquire)==epoch&&self.webview.url().is_ok_and(|url|binding.matches_current(&self.source,self.generation,&url))
    }
    #[cfg(feature="native-reader")]
    pub fn capture_pages(&mut self,request:String,proxy:EventLoopProxy<UserEvent>,expected_page:String)->Result<(),&'static str>{
        if self.scope!="read"||self.pending.is_some(){return Err("A website capture is already in progress or unavailable.");}
        let current=self.webview.url().map_err(|_|"Could not read the selected website chapter.")?;
        if current!=expected_page{return Err("The selected chapter is still opening or the website changed pages. Wait for it or continue in the website viewer.");}
        let binding=PageBinding::from_native(&self.source,&self.home,&expected_page,&current,self.generation).map_err(|_|"This chapter address is not supported by the native reader. Continue in the website viewer.")?;
        let epoch=self.navigation_epoch.load(Ordering::Acquire);let navigation=self.navigation_epoch.clone();
        let generation=self.generation;let source=self.source.clone();let reply=request.clone();
        self.webview.evaluate_script_with_callback(include_str!("web_source_page_extract.js"),move |raw|{
            let result=if navigation.load(Ordering::Acquire)!=epoch{Err("The website navigated during capture.")}
            else{PageSession::from_child_capture(binding.clone(),&raw).map(|session|(binding.clone(),session))};
            let _=proxy.send_event(UserEvent::WebSourcePagesCaptured{request:reply.clone(),source:source.clone(),generation,epoch,result});
        }).map_err(|_|"Could not capture visible chapter pages.")?;
        self.pending=Some(request);Ok(())
    }
    pub fn capture(&mut self, request: String, proxy: EventLoopProxy<UserEvent>, mode: CaptureMode, expected_page: Option<String>) -> Result<(), &'static str> {
        if self.pending.is_some() { return Err("A website capture is already in progress."); }
        let origin = web_sources::public_url(&self.home).ok_or("Invalid website identity.")?;
        let current = self.webview.url().map_err(|_| "Could not read the current website page.")?;
        let expected = web_sources::same_origin(&origin,&current).ok_or("Open your signed-in library page and try again.")?;
        if mode == CaptureMode::Chapters && expected_page.as_deref() != Some(expected.as_str()) { return Err("The selected title is still opening or the website changed pages. Wait for it or return to the selected title and retry."); }
        let generation = self.generation;
        let epoch=self.navigation_epoch.load(Ordering::Acquire);let navigation=self.navigation_epoch.clone();
        let reply = request.clone();
        let label = match mode { CaptureMode::Shelf => "shelf", CaptureMode::Chapters => "chapters" };
        let script = format!("((tsugiMode) => {})('{label}')", include_str!("web_source_extract.js"));
        self.webview.evaluate_script_with_callback(&script, move |raw| {
            let result: Result<Capture, &'static str> = if !capture_epoch_matches(&navigation,epoch) {Err("The website navigated during capture.")}
                else {web_sources::parse_content(&expected,&raw,mode)};
            let _ = proxy.send_event(UserEvent::WebSourceCaptured { request: reply.clone(), generation, epoch, result });
        }).map_err(|_| "Could not capture this page.")?;
        self.pending = Some(request);
        Ok(())
    }
}

#[cfg(feature="native-reader")]
pub(super) struct ActivePages {
    pub source:String,pub generation:u64,pub binding:PageBinding,pub session:Arc<Mutex<PageSession>>,
    pub token:String,pub capture_request:String,pub cancel:Arc<AtomicBool>,pub pending:Option<String>,pub summary:PageSummary,
}
#[cfg(feature="native-reader")]
impl ActivePages{
    pub fn new(source:String,generation:u64,binding:PageBinding,session:PageSession,capture_request:String,reader:&crate::reading::Worker)->Result<Self,&'static str>{
        let summary=session.summary();let token=summary.session.clone();let cancel=Arc::new(AtomicBool::new(false));
        reader.activate_web_pages(cancel.clone())?;
        Ok(Self{source,generation,binding,session:Arc::new(Mutex::new(session)),token,capture_request,cancel,pending:None,summary})
    }
    pub fn revoke(&mut self,reader:Option<&crate::reading::Worker>)->Option<String>{
        self.cancel.store(true,Ordering::Release);
        if let Some(reader)=reader{reader.close_web_pages(&self.cancel,&self.token);}
        self.pending.take()
    }
}
#[cfg(feature="native-reader")]
impl Drop for ActivePages{fn drop(&mut self){self.cancel.store(true,Ordering::Release);}}

#[cfg(test)]
mod tests {
    use super::*;
    use tao::{event::Event, event_loop::{ControlFlow,EventLoopBuilder},platform::{run_return::EventLoopExtRunReturn,windows::EventLoopBuilderExtWindows},window::WindowBuilder,dpi::LogicalSize};
    use wry::PageLoadEvent;
    use std::time::{Duration,Instant};

    #[test]
    fn metadata_capture_epoch_rejects_stale_same_url_navigation() {
        let navigation=AtomicU64::new(1);
        let captured=navigation.load(Ordering::Acquire);
        assert!(capture_epoch_matches(&navigation,captured));
        // A reload or same-URL navigation invalidates the response even when
        // the URL comparison itself would still match.
        navigation.fetch_add(1,Ordering::AcqRel);
        assert!(!capture_epoch_matches(&navigation,captured));
        let fresh=navigation.load(Ordering::Acquire);
        assert!(capture_epoch_matches(&navigation,fresh));
        navigation.fetch_add(1,Ordering::AcqRel);
        assert!(!capture_epoch_matches(&navigation,fresh));
        assert!(capture_epoch_matches(&navigation,3));
    }

    // Hosted Windows GUI witness; opt in only on the dedicated feature gate.
    // No remote page, credentials, network or test-only production URL exception.
    #[test]
    #[ignore = "requires an interactive Windows WebView2 runner"]
    fn embedded_webview_callback_fixture() {
        #[derive(Debug)]
        enum FixtureEvent { Ready, Captured(String), Timeout }
        let mut builder=EventLoopBuilder::<FixtureEvent>::with_user_event();
        builder.with_any_thread(true);
        let mut events=builder.build();
        let proxy=events.create_proxy();
        let owner=WindowBuilder::new().with_title("Tsugi embedded website fixture").with_inner_size(LogicalSize::new(900.0,700.0)).build(&events).unwrap();
        let root=std::env::temp_dir().join(format!("tsugi-web-source-qa-{}",std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let mut main_context=WebContext::new(Some(root.join("trusted")));
        let trusted=WebViewBuilder::new_with_web_context(&mut main_context).with_html("<h1>Trusted TSUGI toolbar</h1>").build_as_child(&owner).unwrap();
        let mut source_context=WebContext::new(Some(root.join("site")));
        let bounds=Bounds{x:0.0,y:0.15,width:1.0,height:0.85};
        assert!(bounds.valid());
        let target=physical(bounds,owner.inner_size());
        let event=proxy.clone();
        let site=WebViewBuilder::new_with_web_context(&mut source_context)
            .with_bounds(target)
            .with_html("<main><h1>Original fixture card</h1><p>Chapter 2 / 10</p></main>")
            .with_on_page_load_handler(move |state,_| if let PageLoadEvent::Finished=state { let _=event.send_event(FixtureEvent::Ready); })
            .build_as_child(&owner).unwrap();
        let timeout=proxy.clone();
        std::thread::spawn(move || {std::thread::sleep(Duration::from_secs(30));let _=timeout.send_event(FixtureEvent::Timeout);});
        let mut result=None;
        let mut requested=false;
        let deadline=Instant::now()+Duration::from_secs(30);
        events.run_return(|event,_,flow|{
            *flow=ControlFlow::WaitUntil(deadline);
            match event {
                Event::UserEvent(FixtureEvent::Ready) if !requested=>{
                    requested=true;let reply=proxy.clone();
                    site.evaluate_script_with_callback("({title:document.querySelector('h1')?.textContent,progress:document.querySelector('p')?.textContent})",move |raw|{let _=reply.send_event(FixtureEvent::Captured(raw));}).unwrap();
                }
                Event::UserEvent(FixtureEvent::Captured(raw))=>{result=Some(raw);*flow=ControlFlow::Exit;}
                Event::UserEvent(FixtureEvent::Timeout)=>*flow=ControlFlow::Exit,
                _ if Instant::now()>=deadline=>*flow=ControlFlow::Exit,
                _=>{}
            }
        });
        let value:serde_json::Value=serde_json::from_str(&result.expect("native child callback")).unwrap();
        assert_eq!(value["title"],"Original fixture card");
        assert_eq!(value["progress"],"Chapter 2 / 10");
        drop(site);drop(source_context);drop(trusted);drop(main_context);drop(owner);
        let _=std::fs::remove_dir_all(root);
    }
}
