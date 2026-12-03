//! Admission of the separately packaged, unmodified full uBlock Origin extension.
use std::path::Path;
use webview2_com::{ProfileAddBrowserExtensionCompletedHandler, take_pwstr, Microsoft::Web::WebView2::Win32::{ICoreWebView2_13, ICoreWebView2Profile7}};
use windows::core::{HSTRING, Interface, PWSTR};
use wry::{WebView, WebViewExtWindows};

pub const VERSION: &str = "1.77.4";

// The upstream dashboard removes notReady only after the actual background
// filtering engine answers readyToFilter. Registration alone is insufficient.
pub const READY_JS: &str = "Boolean(location.protocol === 'chrome-extension:' && location.pathname === '/dashboard.html' && document.querySelector('#dashboard-nav') && document.body && !document.body.classList.contains('notReady') && window.chrome?.runtime?.getManifest?.().manifest_version === 2)";

pub fn valid_manifest(bytes: &[u8]) -> bool {
    if bytes.len() > 1024 * 1024 { return false; }
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(bytes) else { return false; };
    value["manifest_version"].as_u64() == Some(2)
        && value["name"].as_str() == Some("uBlock Origin")
        && value["author"].as_str() == Some("Raymond Hill & contributors")
        && value["version"].as_str().is_some_and(|version| version == VERSION || version == format!("{VERSION}.0"))
        && value["permissions"].as_array().is_some_and(|permissions| permissions.iter().any(|entry| entry.as_str() == Some("webRequestBlocking")))
}

pub fn install(view: &WebView, path: &Path, complete: impl FnOnce(Result<String, String>) + 'static) -> Result<(), String> {
    let browser = view.webview().cast::<ICoreWebView2_13>().map_err(|e| format!("WebView2 extension interface: {e}"))?;
    let profile = unsafe { browser.Profile() }.map_err(|e| format!("Isolated profile: {e}"))?
        .cast::<ICoreWebView2Profile7>().map_err(|e| format!("WebView2 extension support: {e}"))?;
    let handler = ProfileAddBrowserExtensionCompletedHandler::create(Box::new(move |result, extension| {
        let result = (|| -> Result<String, String> {
            result.map_err(|e| format!("Full uBlock Origin installation failed: {e}"))?;
            let extension = extension.ok_or("Full extension registration returned no object")?;
            let mut enabled = Default::default();
            unsafe { extension.IsEnabled(&mut enabled) }.map_err(|e| format!("Full extension state: {e}"))?;
            if !enabled.as_bool() { return Err("Full uBlock Origin is disabled in this WebView2 Runtime".into()); }
            let mut id = PWSTR::null();
            unsafe { extension.Id(&mut id) }.map_err(|e| format!("Extension ID: {e}"))?;
            let id = take_pwstr(id);
            if id.len() != 32 || !id.bytes().all(|b| (b'a'..=b'p').contains(&b)) {
                return Err("Invalid installed extension identifier".into());
            }
            Ok(format!("chrome-extension://{id}/dashboard.html"))
        })();
        complete(result);
        Ok(())
    }));
    let path = HSTRING::from(path.as_os_str());
    unsafe { profile.AddBrowserExtension(&path, &handler) }.map_err(|e| format!("Full extension installation request: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_full_pinned_manifest_is_admitted() {
        let full = serde_json::json!({"manifest_version":2,"name":"uBlock Origin","author":"Raymond Hill & contributors","version":VERSION,"permissions":["webRequest","webRequestBlocking"]});
        let accepts = |v:&serde_json::Value| valid_manifest(&serde_json::to_vec(v).unwrap());
        assert!(accepts(&full));
        for (key, value) in [("manifest_version",serde_json::json!(3)),("name",serde_json::json!("uBlock Origin Lite")),("version",serde_json::json!("0.0.0")),("permissions",serde_json::json!(["declarativeNetRequest"])),("author",serde_json::json!("Other"))] {
            let mut changed = full.clone();
            changed[key] = value;
            assert!(!accepts(&changed));
        }
        let mut four = full;
        four["version"] = serde_json::json!(format!("{VERSION}.0"));
        assert!(accepts(&four));
        assert!(!valid_manifest(b"{}"));
        assert!(!valid_manifest(b"not-json"));
    }
}
