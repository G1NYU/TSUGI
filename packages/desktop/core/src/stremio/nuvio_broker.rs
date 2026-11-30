//! Development-only Nuvio network admission and restricted HTTP transport.
//! Not connected to a plugin, renderer, account, or playback path. A future
//! supervisor must bind one broker to the reviewed script revision/profile/
//! title and establish an OS isolation boundary before giving it any requests.
use std::{
    collections::BTreeSet,
    io::Read,
    net::{IpAddr, SocketAddr},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};
use ureq::{
    config::{Config, IpFamily},
    http::Uri,
    unversioned::{
        resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver},
        transport::{DefaultConnector, NextTimeout},
    },
};
use url::{Host, Url};

const MAX_ORIGINS: usize = 16;
const MAX_URL: usize = 4096;
const MAX_ATTEMPTS: usize = 4;
const MAX_BODY: usize = 1024 * 1024;
const MAX_SESSION: Duration = Duration::from_secs(30);
const MAX_CALL: Duration = Duration::from_secs(8);
type Result<T> = std::result::Result<T, &'static str>;

pub(super) fn https_url(raw: &str) -> Option<Url> {
    if raw.is_empty() || raw.len() > MAX_URL || raw.contains('\\')
        || raw.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return None;
    }
    let authority = raw.strip_prefix("https://")?.split(['/', '?', '#']).next()?;
    if authority.is_empty() || authority.contains('@') { return None; }
    let url = Url::parse(raw).ok()?;
    let Some(Host::Domain(host)) = url.host() else { return None; };
    if url.scheme() != "https" || url.port_or_known_default() != Some(443)
        || !url.username().is_empty() || url.password().is_some() || url.fragment().is_some()
        || host.len() > 253 || !host.contains('.') || host.ends_with('.')
        || [".localhost", ".local", ".internal", ".localdomain", ".home", ".lan", ".arpa"]
            .iter().any(|suffix| host.ends_with(*suffix))
        || host.split('.').any(|label| label.is_empty() || label.len() > 63
            || label.starts_with('-') || label.ends_with('-')
            || !label.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')) {
        return None;
    }
    Some(url)
}

// Initial compatibility subset: IPv4 only. Conservatively refuse all
// special-use ranges (including publicly reachable special assignments).
// This cannot prove how a particular local network routes a public address.
fn public_socket(addr: &SocketAddr) -> bool {
    if addr.port() != 443 { return false; }
    let IpAddr::V4(ip) = addr.ip() else { return false; };
    let [a, b, c, _] = ip.octets();
    !matches!(a, 0 | 10 | 127 | 224..=255)
        && !(a == 100 && (64..=127).contains(&b))
        && !(a == 169 && b == 254)
        && !(a == 172 && (16..=31).contains(&b))
        && !(a == 192 && (b == 168
            || (b == 0 && matches!(c, 0 | 2))
            || (b == 88 && c == 99)
            || (b == 31 && c == 196)
            || (b == 52 && c == 193)
            || (b == 175 && c == 48)))
        && !(a == 198 && (matches!(b, 18 | 19) || (b == 51 && c == 100)))
        && !(a == 203 && b == 0 && c == 113)
}

#[derive(Debug)]
struct GuardedResolver<R> {
    origin: String,
    inner: R,
}
impl<R: Resolver> Resolver for GuardedResolver<R> {
    fn resolve(&self, uri: &Uri, config: &Config, timeout: NextTimeout)
        -> std::result::Result<ResolvedSocketAddrs, ureq::Error> {
        let allowed = https_url(&uri.to_string())
            .is_some_and(|url| url.origin().ascii_serialization() == self.origin);
        if !allowed || config.proxy().is_some() || config.ip_family() != IpFamily::Ipv4Only {
            return Err(ureq::Error::HostNotFound);
        }
        // The default connector dials these exact socket addresses. Reject
        // the entire returned IPv4 set on any forbidden entry; never validate
        // via one DNS lookup and then pass the hostname for a second lookup.
        let addresses = self.inner.resolve(uri, config, timeout)?;
        if addresses.is_empty() || !addresses.iter().all(public_socket) {
            return Err(ureq::Error::HostNotFound);
        }
        Ok(addresses)
    }
}

fn config(timeout: Duration) -> Config {
    ureq::Agent::config_builder()
        .https_only(true).proxy(None).ip_family(IpFamily::Ipv4Only)
        .max_redirects(0).max_idle_connections(0)
        .http_status_as_error(false)
        .timeout_global(Some(timeout)).timeout_resolve(Some(timeout.min(Duration::from_secs(3))))
        .build()
}

fn read_body(reader: impl Read) -> Result<Vec<u8>> {
    let mut body = Vec::new();
    reader.take((MAX_BODY + 1) as u64).read_to_end(&mut body).map_err(|_| "broker-network")?;
    if body.len() > MAX_BODY { return Err("broker-body-limit"); }
    Ok(body)
}

fn fetch_https(url: &Url, timeout: Duration) -> Result<Vec<u8>> {
    let resolver = GuardedResolver {
        origin: url.origin().ascii_serialization(),
        inner: DefaultResolver::default(),
    };
    let agent = ureq::Agent::with_parts(config(timeout), DefaultConnector::default(), resolver);
    // No caller headers, cookies, authentication, body, method or proxy.
    // Redirects (including same-origin) are refused, not followed.
    let response = agent.get(url.as_str()).header("Accept", "*/*")
        .header("User-Agent", "TSUGI-Nuvio-Broker/1")
        .call().map_err(|_| "broker-network")?;
    if !response.status().is_success() { return Err("broker-status"); }
    read_body(response.into_body().into_reader())
}

/// A short-lived, serial native session. Review origins must be supplied by
/// the future native supervisor, never taken directly from script requests.
/// No raw URL or response is included in errors or display state here.
/// HTTP-library trace logging and full supervisor cancellation/revocation
/// must be reviewed separately before any production use.
pub struct Broker {
    origins: BTreeSet<String>,
    started: Instant,
    attempts: usize,
}
impl Broker {
    pub fn from_reviewed_origins(origins: &[&str]) -> Result<Self> {
        if origins.is_empty() || origins.len() > MAX_ORIGINS { return Err("broker-origins"); }
        let mut reviewed = BTreeSet::new();
        for origin in origins {
            let url = https_url(origin).ok_or("broker-origins")?;
            if url.origin().ascii_serialization() != *origin || !reviewed.insert((*origin).to_owned()) {
                return Err("broker-origins");
            }
        }
        Ok(Self { origins: reviewed, started: Instant::now(), attempts: 0 })
    }

    pub fn get(&mut self, raw: &str, cancelled: &AtomicBool) -> Result<Vec<u8>> {
        self.get_with(raw, cancelled, fetch_https)
    }

    fn get_with<F>(&mut self, raw: &str, cancelled: &AtomicBool, transport: F) -> Result<Vec<u8>>
    where F: FnOnce(&Url, Duration) -> Result<Vec<u8>> {
        if cancelled.load(Ordering::Acquire) { return Err("broker-cancelled"); }
        let remaining = MAX_SESSION.saturating_sub(self.started.elapsed());
        if remaining.is_zero() { return Err("broker-timeout"); }
        if self.attempts >= MAX_ATTEMPTS { return Err("broker-attempt-limit"); }
        // Count malformed, failed, and successful calls alike. At most four
        // bounded bodies (plus one overflow-detection byte each) are read.
        self.attempts += 1;
        let url = https_url(raw).ok_or("broker-url")?;
        if !self.origins.contains(&url.origin().ascii_serialization()) { return Err("broker-origin"); }
        let result = transport(&url, remaining.min(MAX_CALL));
        // Blocking calls have finite timeout, not immediate interruption.
        // Discard late/cancelled data; do not start another network request.
        if cancelled.load(Ordering::Acquire) { return Err("broker-cancelled"); }
        if self.started.elapsed() >= MAX_SESSION { return Err("broker-timeout"); }
        let body = result?;
        if body.len() > MAX_BODY { return Err("broker-body-limit"); }
        Ok(body)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_nonpublic_and_non_ipv4_socket_addresses() {
        for raw in [
            "0.1.2.3:443", "10.1.2.3:443", "100.64.0.1:443", "100.127.0.1:443",
            "127.1.2.3:443", "169.254.169.254:443", "172.16.0.1:443", "172.31.255.255:443",
            "192.0.0.9:443", "192.0.2.1:443", "192.88.99.1:443", "192.168.0.1:443",
            "198.18.0.1:443", "198.19.0.1:443", "198.51.100.1:443", "203.0.113.1:443",
            "224.0.0.1:443", "240.0.0.1:443", "255.255.255.255:443", "[::1]:443",
            "[::ffff:127.0.0.1]:443", "[2001:4860:4860::8888]:443", "8.8.8.8:80",
        ] {
            assert!(!public_socket(&raw.parse().unwrap()), "{raw}");
        }
        for raw in ["8.8.8.8:443", "1.1.1.1:443", "100.63.255.255:443", "172.32.0.1:443"] {
            assert!(public_socket(&raw.parse().unwrap()), "{raw}");
        }
    }

    #[test]
    fn origin_review_is_exact_canonical_https_and_has_no_wildcards() {
        for raw in ["http://example.org", "https://example.org/", "https://EXAMPLE.org",
            "https://example.org:8443", "https://example.org:443", "https://*.example.org",
            "https://@example.org", "https://127.0.0.1", "https://host.local",
            "https://host.home.arpa", "https://example.org.", "https://example.org?x=1"] {
            assert!(Broker::from_reviewed_origins(&[raw]).is_err(), "{raw}");
        }
        assert!(Broker::from_reviewed_origins(&["https://example.org", "https://example.org"]).is_err());
        let cancel = AtomicBool::new(false);
        let mut broker = Broker::from_reviewed_origins(&["https://example.org"]).unwrap();
        for raw in ["https://example.org.evil.net/x", "https://sub.example.org/x",
            "https://example.org@evil.net/x", "https://2130706433/x"] {
            assert!(broker.get_with(raw, &cancel, |_, _| panic!("unreviewed transport")).is_err());
        }
        assert_eq!(broker.attempts, MAX_ATTEMPTS);
        assert_eq!(broker.get_with("https://example.org/x", &cancel, |_, _| panic!("budget")), Err("broker-attempt-limit"));
    }

    #[derive(Debug)]
    struct FixedResolver(Vec<SocketAddr>);
    impl Resolver for FixedResolver {
        fn resolve(&self, _: &Uri, _: &Config, _: NextTimeout)
            -> std::result::Result<ResolvedSocketAddrs, ureq::Error> {
            let mut result = self.empty();
            for addr in &self.0 { result.push(*addr); }
            Ok(result)
        }
    }

    #[test]
    fn resolver_rejects_mixed_sets_and_preserves_exact_checked_addresses() {
        fn timeout() -> NextTimeout {
            NextTimeout {
                after: ureq::unversioned::transport::time::Duration::NotHappening,
                reason: ureq::Timeout::Global,
            }
        }
        let cfg = config(MAX_CALL);
        let uri: Uri = "https://example.org/x".parse().unwrap();
        let public: SocketAddr = "8.8.8.8:443".parse().unwrap();
        let private: SocketAddr = "127.0.0.1:443".parse().unwrap();
        let resolver = |rows| GuardedResolver { origin: "https://example.org".into(), inner: FixedResolver(rows) };
        assert!(resolver(vec![public, private]).resolve(&uri, &cfg, timeout()).is_err());
        assert!(resolver(vec![]).resolve(&uri, &cfg, timeout()).is_err());
        let checked = resolver(vec![public]).resolve(&uri, &cfg, timeout()).unwrap();
        assert_eq!(checked.iter().copied().collect::<Vec<_>>(), vec![public]);
        let other: Uri = "https://other.example.org/x".parse().unwrap();
        assert!(resolver(vec![public]).resolve(&other, &cfg, timeout()).is_err());
        assert!(resolver(vec![public]).resolve(&uri, &Config::default(), timeout()).is_err());
        assert_eq!(cfg.max_redirects(), 0);
        assert!(cfg.proxy().is_none());
        assert!(cfg.https_only());
    }

    #[test]
    fn bounded_session_refuses_cancelled_late_and_oversized_results() {
        let cancel = AtomicBool::new(false);
        let mut broker = Broker::from_reviewed_origins(&["https://example.org"]).unwrap();
        let url = "https://example.org/fixture?q=1";
        assert_eq!(broker.get_with(url, &cancel, |target, timeout| {
            assert_eq!(target.as_str(), url);
            assert!(timeout <= MAX_CALL && !timeout.is_zero());
            Ok(vec![1, 2, 3])
        }).unwrap(), vec![1, 2, 3]);
        assert_eq!(broker.get_with(url, &cancel, |_, _| Ok(vec![0; MAX_BODY+1])), Err("broker-body-limit"));
        assert_eq!(broker.get_with(url, &cancel, |_, _| {
            cancel.store(true, Ordering::Release); Ok(vec![1])
        }), Err("broker-cancelled"));
        assert_eq!(broker.get_with(url, &cancel, |_, _| panic!("cancelled")), Err("broker-cancelled"));
        cancel.store(false, Ordering::Release);
        broker.started = Instant::now() - MAX_SESSION;
        assert_eq!(broker.get_with(url, &cancel, |_, _| panic!("expired")), Err("broker-timeout"));
    }

    #[test]
    fn reads_only_bounded_body_and_never_fetches_unreviewed_destinations() {
        assert_eq!(read_body(&vec![0; MAX_BODY][..]).unwrap().len(), MAX_BODY);
        assert_eq!(read_body(&vec![0; MAX_BODY+1][..]), Err("broker-body-limit"));
        let mut broker = Broker::from_reviewed_origins(&["https://example.org"]).unwrap();
        let cancel = AtomicBool::new(false);
        assert_eq!(broker.get("https://localhost.invalid/fixture", &cancel), Err("broker-origin"));
        assert_eq!(broker.get("https://127.0.0.1/fixture", &cancel), Err("broker-url"));
    }
}
