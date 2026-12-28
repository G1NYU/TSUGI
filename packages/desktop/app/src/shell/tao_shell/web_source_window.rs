//! An opt-in external site child WebView inside the existing TSUGI window.
//! Website content never gets the trusted app IPC, custom protocols, preload
//! scripts, downloads, popups or shared app/browser data.
use std::path::PathBuf;
use aiostreams_desktop_core::web_sources::{self, Bounds, Capture};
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
    pub pending: Option<String>,
}
fn physical(bounds: Bounds, size: PhysicalSize<u32>) -> Rect {
    let x = (bounds.x * f64::from(size.width)).round() as u32;
    let y = (bounds.y * f64::from(size.height)).round() as u32;
    let right = ((bounds.x + bounds.width) * f64::from(size.width)).round() as u32;
    let bottom = ((bounds.y + bounds.height) * f64::from(size.height)).round() as u32;
    Rect { position: PhysicalPosition::new(x as i32,y as i32).into(),size:PhysicalSize::new(right.saturating_sub(x),bottom.saturating_sub(y)).into() }
}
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
        let webview = WebViewBuilder::new_with_web_context(&mut context)
            .with_bounds(physical(bounds,parent.inner_size()))
            .with_devtools(false).with_download_started_handler(|_, _| false)
            .with_navigation_handler(move |candidate| web_sources::permits_navigation(&origin, &candidate))
            .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
            .build_as_child(parent).map_err(|_| "Could not create isolated website browser.")?;
        webview.load_url(url.as_str()).map_err(|_| "Could not open website.")?;
        Ok(Self { webview, _context: context, scope, source, home, bounds, generation, pending: None })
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
    pub fn back(&self) -> Result<(), &'static str> { self.webview.go_back().map_err(|_| "Could not go back.") }
    pub fn capture(&mut self, request: String, proxy: EventLoopProxy<UserEvent>) -> Result<(), &'static str> {
        if self.pending.is_some() { return Err("A website capture is already in progress."); }
        let origin = web_sources::public_url(&self.home).ok_or("Invalid website identity.")?;
        let current = self.webview.url().map_err(|_| "Could not read the current website page.")?;
        let expected = web_sources::same_origin(&origin,&current).ok_or("Open your signed-in library page and try again.")?;
        let generation = self.generation;
        let reply = request.clone();
        self.webview.evaluate_script_with_callback(include_str!("web_source_extract.js"), move |raw| {
            let result: Result<Capture, &'static str> = web_sources::parse_capture(&expected,&raw);
            let _ = proxy.send_event(UserEvent::WebSourceCaptured { request: reply.clone(), generation, result });
        }).map_err(|_| "Could not capture this page.")?;
        self.pending = Some(request);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tao::{event::Event, event_loop::{ControlFlow,EventLoopBuilder},platform::{run_return::EventLoopExtRunReturn,windows::EventLoopBuilderExtWindows},window::WindowBuilder,dpi::LogicalSize};
    use wry::PageLoadEvent;
    use std::time::{Duration,Instant};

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

    // Explicit, read-only smoke of William's three public site candidates.
    // No account, chapters, download, external sign-in, or persisted test profile.
    #[test]
    #[ignore = "requires public network and interactive Windows WebView2"]
    fn public_websource_candidates() {
        let mut builder=EventLoopBuilder::<UserEvent>::with_user_event();
        builder.with_any_thread(true);
        let mut events=builder.build();
        let proxy=events.create_proxy();
        let owner=WindowBuilder::new().with_title("Tsugi website compatibility probe").with_inner_size(LogicalSize::new(1200.0,850.0)).build(&events).unwrap();
        let root=std::env::temp_dir().join(format!("tsugi-web-source-public-qa-{}",std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let bounds=Bounds{x:0.0,y:0.14,width:1.0,height:0.86};
        for (index, home) in ["https://swarm.ws/","https://www.mangago.me/","https://lunarx.cz/manga"].into_iter().enumerate() {
            let source=format!("{:032x}",index+1);
            let mut site=match WebSourceWindow::open(&owner,root.clone(),"read".into(),source.clone(),home.into(),home.into(),bounds,index as u64+1) {
                Ok(site)=>site,
                Err(error)=>{ println!("WEB_SOURCE_PUBLIC {home} open_failed={error}");continue; }
            };
            let started=Instant::now();
            let deadline=started+Duration::from_secs(40);
            let mut next=started+Duration::from_secs(8);
            let mut tried=0;
            let mut result=None;
            let mut last_error=None;
            let diagnostic_done=std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
            events.run_return(|event,_,flow|{
                *flow=ControlFlow::WaitUntil(next.min(deadline));
                match event {
                    Event::UserEvent(UserEvent::WebSourceCaptured { request, generation, result: captured }) if generation==site.generation && site.pending.as_deref()==Some(request.as_str())=>{
                        site.pending=None;
                        match captured {
                            Ok(capture) => { let count=capture.items.len();result=Some(capture);if count>0 && diagnostic_done.load(std::sync::atomic::Ordering::Acquire) { *flow=ControlFlow::Exit; } },
                            Err(error)=>last_error=Some(error),
                        }
                    },
                    Event::MainEventsCleared if result.as_ref().is_some_and(|capture| !capture.items.is_empty()) && diagnostic_done.load(std::sync::atomic::Ordering::Acquire)=>*flow=ControlFlow::Exit,
                    Event::MainEventsCleared if Instant::now()>=deadline=>*flow=ControlFlow::Exit,
                    Event::MainEventsCleared if Instant::now()>=next=>{
                        next=Instant::now()+Duration::from_secs(7);
                        if site.pending.is_none(){
                            tried+=1;
                            // Print only public page readiness and counts, never body text/cookies.
                            let diagnosed=diagnostic_done.clone();
                            let _=site.webview.evaluate_script_with_callback("({phase:document.readyState,links:document.querySelectorAll('a[href]').length,images:document.querySelectorAll('img').length, hasPassword:!!document.querySelector('input[type=password]'), challenge:/captcha|checking your browser|verify you are human/i.test(document.title), netError:(document.body?.innerText||'').match(/(?:ERR|DNS_PROBE)_[A-Z_]+/)?.[0]||null, loadError:/this site can.t be reached|hmm.*can.t reach this page|didn.t finish loading|access denied|connection timed out/i.test((document.body?.innerText||'').slice(0,2000)), title:document.title.slice(0,100), imageHosts:[...document.querySelectorAll('img')].slice(0,300).reduce((out,img)=>{try{const u=new URL(img.currentSrc||img.getAttribute('src')||img.getAttribute('data-src')||'',location.href);if(u.protocol==='https:')out[u.hostname]=(out[u.hostname]||0)+1}catch{}return out},{}), linkedCovers:[...document.querySelectorAll('a[href] img')].slice(0,8).map(img=>{try{const u=new URL(img.currentSrc||img.getAttribute('src')||'',location.href);return {host:u.hostname,width:Math.round(img.getBoundingClientRect().width),height:Math.round(img.getBoundingClientRect().height)}}catch{return null}})})",move |raw|{println!("WEB_SOURCE_DIAGNOSTIC {home} {raw}");diagnosed.store(true,std::sync::atomic::Ordering::Release);});
                            if let Err(error)=site.capture(format!("public-{index}-{tried}"),proxy.clone()){last_error=Some(error);}
                        }
                    },
                    _=>{}
                }
            });
            match result {
                Some(capture)=>{
                    let count=capture.items.len();
                    let covers=capture.items.iter().filter(|x|x.cover.is_some()).count();
                    let progress=capture.items.iter().filter(|x|x.progress.is_some()).count();
                    let samples=capture.items.iter().take(5).map(|x|(&x.title,&x.url)).collect::<Vec<_>>();
                    println!("WEB_SOURCE_PUBLIC {home} cards={count} covers={covers} progress_labels={progress} samples={samples:?} truncated={}",capture.truncated);
                },
                None=>println!("WEB_SOURCE_PUBLIC {home} no_capture tries={tried} error={last_error:?}"),
            }
            drop(site);
        }
        drop(owner);
        let _=std::fs::remove_dir_all(root);
    }
}
