//! Standalone QA only. No application route, publisher JAR or external URL load.
#[path = "../../../packages/desktop/core/src/web_sources.rs"]
mod web_sources;
use web_sources::{same_origin, public_url, browser_key};

const WEBNEX_PACKAGE:&str="eu.kanade.tachiyomi.extension.en.webnex";
const WEBNEX_SOURCE:&str="319678837350572744";
const WEBNEX_SHA:&str="058fcf325badd126e97beb147b34c3567f7862458acb72d76b37b4f78d381bd2";
const WEBNEX_HOME:&str="https://webnex.cc";
#[derive(Debug,PartialEq,Eq)]
struct WebsiteTarget { url:String, profile_key:String }
/// Example of the native reviewed-source gate. In a product integration these
/// exact identities must come from the native registry/selected chapter row,
/// not arbitrary renderer arguments or the publisher JVM. No URL is fetched.
fn website_target(package:&str,source:&str,digest:&str,slug:&str,profile_id:&str)->Option<WebsiteTarget>{
    if package!=WEBNEX_PACKAGE||source!=WEBNEX_SOURCE||digest!=WEBNEX_SHA||
        slug.is_empty()||slug.len()>128||!slug.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-'||b==b'_')||
        slug=="-"||slug=="_" {return None;}
    let home=public_url(WEBNEX_HOME)?;
    let url=same_origin(&home,&format!("{WEBNEX_HOME}/read/{slug}"))?;
    if url.path()!=format!("/read/{slug}")||url.query().is_some()||url.fragment().is_some(){return None;}
    Some(WebsiteTarget{url:url.as_str().into(),profile_key:browser_key("read",profile_id,WEBNEX_HOME)?})
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn exact_reviewed_target_and_separate_browser_identity_no_fetch(){
        let id="0123456789abcdef0123456789abcdef";
        let target=website_target(WEBNEX_PACKAGE,WEBNEX_SOURCE,WEBNEX_SHA,"fixture-chapter-a",id).unwrap();
        assert_eq!(target.url,"https://webnex.cc/read/fixture-chapter-a");
        let second=website_target(WEBNEX_PACKAGE,WEBNEX_SOURCE,WEBNEX_SHA,"fixture-chapter-a","1123456789abcdef0123456789abcdef").unwrap();
        assert_ne!(target.profile_key,second.profile_key);
        assert!(website_target("other",WEBNEX_SOURCE,WEBNEX_SHA,"fixture",id).is_none());
        assert!(website_target(WEBNEX_PACKAGE,"0",WEBNEX_SHA,"fixture",id).is_none());
        assert!(website_target(WEBNEX_PACKAGE,WEBNEX_SOURCE,&"0".repeat(64),"fixture",id).is_none());
        assert!(website_target(WEBNEX_PACKAGE,WEBNEX_SOURCE,WEBNEX_SHA,"fixture","../../profile").is_none());
        for raw in ["",".","..","../chapter","a/b","a\\b","https://other.invalid/read/a","a?token=x","a#fragment","%2f","%2e%2e","a%20b","a\0b","a\nb","a:b","é","-","_"]{
            assert!(website_target(WEBNEX_PACKAGE,WEBNEX_SOURCE,WEBNEX_SHA,raw,id).is_none(),"{raw:?}");
        }
        let home=public_url(WEBNEX_HOME).unwrap();
        assert!(web_sources::permits_navigation(&home,&target.url));
        assert!(!web_sources::permits_navigation(&home,"https://other.invalid/reader"));
        assert!(!web_sources::permits_navigation(&home,"http://webnex.cc/read/fixture"));
        assert!(!web_sources::permits_navigation(&home,"file:///private.txt"));
        // Test route only, never connect to the external domain.
        println!("WEBSITE_FALLBACK_EXACT_NATIVE_ROUTE_AND_PROFILE_SCOPE_OK");
    }

    #[cfg(windows)]
    #[test]
    #[ignore="interactive Windows native WebView2, owned inline HTML only"]
    fn actual_owned_visible_reader_has_no_application_bridge(){
        use tao::{event::Event,event_loop::{ControlFlow,EventLoopBuilder},platform::{run_return::EventLoopExtRunReturn,windows::EventLoopBuilderExtWindows},window::WindowBuilder,dpi::LogicalSize};
        use wry::{WebViewBuilder,WebContext,PageLoadEvent,NewWindowResponse,Rect};
        use std::{sync::{Arc,atomic::{AtomicUsize,Ordering}},time::{Duration,Instant}};
        #[derive(Debug)] enum Fixture{TrustedReady,ExplicitClick,SiteReady,State(String),Complete,Timeout}
        let mut builder=EventLoopBuilder::<Fixture>::with_user_event();
        builder.with_any_thread(true);
        let mut events=builder.build();let proxy=events.create_proxy();
        let owner=WindowBuilder::new().with_title("Private website-reader fixture").with_inner_size(LogicalSize::new(900.0,720.0)).build(&events).unwrap();
        let mut nonce=[0u8;16];getrandom::fill(&mut nonce).unwrap();
        let key=nonce.iter().map(|b|format!("{b:02x}")).collect::<String>();
        let root=std::env::temp_dir().join(format!("tsugi-website-reader-fixture-{key}"));
        std::fs::create_dir(&root).unwrap();
        let mut trusted_context=WebContext::new(Some(root.join("trusted")));
        let mut source_context=WebContext::new(Some(root.join("reader")));
        let clicks=Arc::new(AtomicUsize::new(0));
        let trusted_clicks=clicks.clone();let trusted_proxy=proxy.clone();let ready=proxy.clone();
        let trusted=WebViewBuilder::new_with_web_context(&mut trusted_context)
            .with_bounds(Rect{position:tao::dpi::PhysicalPosition::new(0,0).into(),size:tao::dpi::PhysicalSize::new(900,90).into()})
            .with_html(r#"<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'"><h1>Trusted Reader toolbar</h1><button id="open" onclick="window.ipc.postMessage('fixture-user-click')">Open on website</button>"#)
            .with_devtools(false).with_download_started_handler(|_,_|false).with_new_window_req_handler(|_,_|NewWindowResponse::Deny)
            .with_ipc_handler(move|req|{if req.body()=="fixture-user-click"{
                trusted_clicks.fetch_add(1,Ordering::SeqCst);let _=trusted_proxy.send_event(Fixture::ExplicitClick);
            }})
            .with_on_page_load_handler(move|state,_|if let PageLoadEvent::Finished=state{let _=ready.send_event(Fixture::TrustedReady);})
            .build_as_child(&owner).unwrap();
        let mut source=None;
        let mut opened=false;let mut click_sent=false;let mut evidence=None;
        let deadline=Instant::now()+Duration::from_secs(30);
        let timeout_proxy=proxy.clone();std::thread::spawn(move||{std::thread::sleep(Duration::from_secs(30));let _=timeout_proxy.send_event(Fixture::Timeout);});
        events.run_return(|event,_,flow|{
            *flow=ControlFlow::WaitUntil(deadline);
            match event{
                Event::UserEvent(Fixture::TrustedReady) if !click_sent=>{
                    assert!(source.is_none()&&!opened&&clicks.load(Ordering::SeqCst)==0);
                    click_sent=true;
                    // Synthetic activation of the visible trusted button ONLY,
                    // not a real user gesture, not a publisher script.
                    trusted.evaluate_script("document.getElementById('open').click()").unwrap();
                }
                Event::UserEvent(Fixture::ExplicitClick)=>{
                    assert!(!opened&&source.is_none()&&clicks.load(Ordering::SeqCst)==1);
                    opened=true;
                    let p=proxy.clone();
                    // No IPC handler or custom protocol on this website child.
                    // Inline authored HTML only, CSP blocks all network; initial
                    // about:blank is a fixture-only initialization, never a production URL admission.
                    let site=WebViewBuilder::new_with_web_context(&mut source_context)
                        .with_bounds(Rect{position:tao::dpi::PhysicalPosition::new(0,90).into(),size:tao::dpi::PhysicalSize::new(900,630).into()})
                        .with_incognito(true).with_devtools(false).with_download_started_handler(|_,_|false)
                        .with_new_window_req_handler(|_,_|NewWindowResponse::Deny)
                        .with_navigation_handler(|url|url=="about:blank")
                        .with_html(r#"<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'"><h1>Original owned reader fixture</h1><p id="page">Page 1</p><button id="next" onclick="document.querySelector('#page').textContent='Page 2'; try{window.ipc?.postMessage('fixture-user-click')}catch{}">Next page</button>"#)
                        .with_on_page_load_handler(move|state,_|if let PageLoadEvent::Finished=state{let _=p.send_event(Fixture::SiteReady);})
                        .build_as_child(&owner).unwrap();
                    source=Some(site);
                }
                Event::UserEvent(Fixture::SiteReady) if evidence.is_none()=>{
                    let p=proxy.clone();
                    // Fixed owned-HTML test assertion only. The product viewer
                    // would not evaluate source scripts or inspect reader progress.
                    source.as_ref().unwrap().evaluate_script_with_callback("(()=>{document.getElementById('next').click();return {title:document.querySelector('h1').textContent,page:document.querySelector('#page').textContent};})()",move|raw|{let _=p.send_event(Fixture::State(raw));}).unwrap();
                }
                Event::UserEvent(Fixture::State(raw))=>{
                    assert!(evidence.is_none());evidence=Some(raw);
                    // Allow queued source IPC messages to dispatch before acceptance.
                    let p=proxy.clone();std::thread::spawn(move||{std::thread::sleep(Duration::from_millis(300));let _=p.send_event(Fixture::Complete);});
                }
                Event::UserEvent(Fixture::Complete)=>*flow=ControlFlow::Exit,
                Event::UserEvent(Fixture::Timeout)=>*flow=ControlFlow::Exit,
                _ if Instant::now()>=deadline=>*flow=ControlFlow::Exit,
                _=>{}
            }
        });
        let value:serde_json::Value=serde_json::from_str(&evidence.expect("native visible fixture state")).unwrap();
        assert_eq!(value["title"],"Original owned reader fixture");assert_eq!(value["page"],"Page 2");
        assert_eq!(clicks.load(Ordering::SeqCst),1,"website child must not trigger trusted IPC");
        assert!(root.join("trusted").is_dir()&&root.join("reader").is_dir());
        drop(source);drop(source_context);drop(trusted);drop(trusted_context);drop(owner);
        // Only this fresh generated QA root; no cleanup of existing profiles.
        let _=std::fs::remove_dir_all(&root);
        println!("WEBSITE_FALLBACK_ACTUAL_VISIBLE_WEBSITE_CHILD_NO_TRUSTED_IPC_OK");
    }
}
