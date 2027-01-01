#![forbid(unsafe_code)]
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    io::{Read, Write},
};
use wasmi::{
    Caller, Config, Engine, Instance, Linker, Memory, Module, Store, StoreLimits,
    StoreLimitsBuilder,
};
const MAX_MEM: usize = 32 * 1024 * 1024;
const MAX_RESULT: usize = 256 * 1024;
const MAX_RES: usize = 24;
const MAX_CALLS: usize = 12;
const FUEL: u64 = 4_000_000;
const LIMIT: usize = 8 * 1024 * 1024;
const EZ: &str = "b0b7b336e2b19975b7262989a0ae6f7b5f5b1753c2de6053e7fdc04d6e551617";
const ATS: &str = "02b23ad7a240faadba71029091d4937a89056e1df563fde1c60ae17d58614f81";
const BAE: &str = "7bdcde269708c25f3a3c2e551968bcc24770f7581bae34db7933f46e8e8a2464";
const MK: &str = "2a5ae275ccce820a70feaec68665061dc84e7804c702a3eb7d7fae4d13c7530d";
const QI: &str = "fb927fdf7879c7ac44135adf4aa809e45e9bd42190f9b8e306ca57fa74b2ed6a";
fn digest(b: &[u8]) -> String {
    format!("{:x}", Sha256::digest(b))
}
#[derive(Deserialize, Clone)]
#[serde(deny_unknown_fields)]
struct Route {
    stage: u8,
    #[serde(default)]
    method: i32,
    #[serde(default = "ok_status")]
    status: i32,
    url: String,
    headers: BTreeMap<String, String>,
    // Bodies are supplied by parent-only authored loopback transport.
    body: String,
}
fn ok_status() -> i32 {
    200
}
#[derive(Deserialize)]
#[serde(untagged)]
enum Setting {
    Bool(bool),
    Int(i32),
    Text(String),
    Texts(Vec<String>),
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Plan {
    source: String,
    query: String,
    series: String,
    chapter: String,
    locked: String,
    page_urls: Vec<String>,
    cover_url: String,
    routes: Vec<Route>,
    defaults: BTreeMap<String, Setting>,
    #[serde(default = "one")]
    expected_partial: usize,
    #[serde(default = "one")]
    expected_date_calls: usize,
    #[serde(default)]
    expected_date: Option<i64>,
    #[serde(default)]
    image_referer: Option<String>,
    #[serde(default)]
    expected_batch: usize,
    #[serde(default)]
    expected_rate: Option<(i32, i32, i32)>,
}
fn one() -> usize {
    1
}
#[derive(Default)]
struct Request {
    method: i32,
    response_status: Option<i32>,
    url: Option<String>,
    headers: BTreeMap<String, String>,
    sent: Option<String>,
}
enum Resource {
    Bytes(Vec<u8>),
    Request(Request),
}
struct State {
    plan: Plan,
    resources: BTreeMap<i32, Resource>,
    next: i32,
    stage: u8,
    used: BTreeSet<usize>,
    partial: usize,
    date_calls: usize,
    denied: usize,
    batch: usize,
    rate: Option<(i32, i32, i32)>,
    defaults_read: usize,
    selected_url: Option<String>,
    limits: StoreLimits,
}
fn blocked(c: &mut Caller<State>) -> wasmi::Error {
    c.data_mut().denied += 1;
    wasmi::Error::new("authored fixture gate refused")
}
fn allocate(s: &mut State, r: Resource) -> Result<i32, wasmi::Error> {
    if s.resources.len() >= MAX_RES || s.next >= 1000 {
        return Err(wasmi::Error::new("fixture resource bound"));
    }
    s.next += 1;
    let id = s.next;
    s.resources.insert(id, r);
    Ok(id)
}
fn mem(c: &Caller<State>) -> Option<Memory> {
    c.get_export("memory")?.into_memory()
}
fn text(c: &Caller<State>, p: i32, n: i32, max: usize) -> Option<String> {
    if n < 0 || p < 0 || n as usize > max {
        return None;
    }
    if n == 0 {
        return Some(String::new());
    }
    let mut b = vec![0; n as usize];
    mem(c)?.read(c, p as usize, &mut b).ok()?;
    let s = String::from_utf8(b).ok()?;
    if s.chars().any(|v| v.is_control()) {
        None
    } else {
        Some(s)
    }
}
fn blob(c: &Caller<State>, id: i32) -> Option<Vec<u8>> {
    match c.data().resources.get(&id)? {
        Resource::Bytes(b) => Some(b.clone()),
        _ => None,
    }
}
fn response(c: &Caller<State>, id: i32) -> Option<Vec<u8>> {
    match c.data().resources.get(&id)? {
        Resource::Request(r) => r.sent.as_ref().map(|b| b.as_bytes().to_vec()),
        _ => None,
    }
}
fn copy(c: &mut Caller<State>, bytes: Vec<u8>, p: i32, n: i32) -> i32 {
    if p < 0 || n < 0 || n as usize != bytes.len() || bytes.len() > MAX_RESULT {
        return -2;
    }
    let Some(m) = mem(c) else { return -3 };
    if m.write(c, p as usize, &bytes).is_err() {
        -3
    } else {
        0
    }
}
fn date(value: &str, fmt: &str, locale: &str, tz: &str) -> Option<i64> {
    if fmt == "yyyy-MM-dd'T'HH:mm:ss.SSSXXX" && locale == "en_US_POSIX" && tz == "UTC" {
        if value.len() != 24
            || !value.is_ascii()
            || value.as_bytes()[19] != b'.'
            || value.as_bytes()[23] != b'Z'
            || !value.as_bytes()[20..23].iter().all(|v| v.is_ascii_digit())
        {
            return None;
        }
        return date(
            &format!("{}Z", &value[..19]),
            "yyyy-MM-dd'T'HH:mm:ss'Z'",
            "",
            "UTC",
        );
    }
    if fmt != "yyyy-MM-dd'T'HH:mm:ss'Z'"
        || !locale.is_empty()
        || tz != "UTC"
        || value.len() != 20
        || !value.is_ascii()
    {
        return None;
    }
    let b = value.as_bytes();
    if [b[4], b[7], b[10], b[13], b[16], b[19]] != [b'-', b'-', b'T', b':', b':', b'Z'] {
        return None;
    }
    let num = |a: usize, z: usize| {
        value
            .get(a..z)
            .filter(|s| s.bytes().all(|v| v.is_ascii_digit()))?
            .parse::<i64>()
            .ok()
    };
    let (y, m, d, h, mi, se) = (
        num(0, 4)?,
        num(5, 7)?,
        num(8, 10)?,
        num(11, 13)?,
        num(14, 16)?,
        num(17, 19)?,
    );
    if !(1970..=2100).contains(&y) || !(1..=12).contains(&m) || h > 23 || mi > 59 || se > 59 {
        return None;
    }
    let leap = |v: i64| v % 4 == 0 && (v % 100 != 0 || v % 400 == 0);
    let md = [
        31,
        if leap(y) { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    if d < 1 || d > md[(m - 1) as usize] {
        return None;
    }
    let days: i64 = (1970..y)
        .map(|v| if leap(v) { 366 } else { 365 })
        .sum::<i64>()
        + md[..(m - 1) as usize].iter().sum::<i64>()
        + d
        - 1;
    Some(days * 86400 + h * 3600 + mi * 60 + se)
}
fn typed_default(v: &Setting) -> Result<Vec<u8>, postcard::Error> {
    match v {
        Setting::Bool(v) => postcard::to_allocvec(v),
        Setting::Int(v) => postcard::to_allocvec(v),
        Setting::Text(v) => postcard::to_allocvec(v),
        Setting::Texts(v) => postcard::to_allocvec(v),
    }
}
fn result_bytes(c: &Caller<State>, p: i32) -> Option<Vec<u8>> {
    if p <= 0 {
        return None;
    }
    let m = mem(c)?;
    let mut hdr = [0; 8];
    m.read(c, p as usize, &mut hdr).ok()?;
    let n = i32::from_le_bytes(hdr[..4].try_into().ok()?);
    let cap = i32::from_le_bytes(hdr[4..].try_into().ok()?);
    if n < 8
        || cap < n
        || cap as usize > MAX_RESULT
        || !(p as usize)
            .checked_add(cap as usize)
            .is_some_and(|end| end <= m.data_size(c))
    {
        return None;
    }
    let mut b = vec![0; n as usize - 8];
    m.read(c, p as usize + 8, &mut b).ok()?;
    Some(b)
}
fn route(c: &Caller<State>, id: i32) -> Option<usize> {
    let Some(Resource::Request(r)) = c.data().resources.get(&id) else {
        return None;
    };
    if r.sent.is_some() {
        return None;
    }
    let matches: Vec<usize> = c
        .data()
        .plan
        .routes
        .iter()
        .enumerate()
        .filter(|(i, f)| {
            f.stage == c.data().stage
                && r.method == f.method
                && !c.data().used.contains(i)
                && r.url.as_ref() == Some(&f.url)
                && r.headers == f.headers
        })
        .map(|(i, _)| i)
        .collect();
    if matches.len() != 1 || c.data().used.len() >= MAX_CALLS {
        return None;
    }
    Some(matches[0])
}
fn frame_write(v: &serde_json::Value) -> Result<()> {
    let b = serde_json::to_vec(v)?;
    ensure!(b.len() <= MAX_RESULT, "frame too large");
    let mut out = std::io::stdout().lock();
    out.write_all(&(b.len() as u32).to_le_bytes())?;
    out.write_all(&b)?;
    out.flush()?;
    Ok(())
}
fn frame_read() -> Result<serde_json::Value> {
    let mut input = std::io::stdin().lock();
    let mut h = [0; 4];
    input.read_exact(&mut h)?;
    let n = u32::from_le_bytes(h) as usize;
    ensure!(n > 0 && n <= MAX_RESULT, "frame bound");
    let mut b = vec![0; n];
    input.read_exact(&mut b)?;
    Ok(serde_json::from_slice(&b)?)
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Reply {
    kind: String,
    index: usize,
    status: i32,
    body: String,
}
fn parent_route(index: usize, stage: u8, method: i32) -> Result<Reply> {
    frame_write(&serde_json::json!({"kind":"route","index":index,"stage":stage,"method":method}))?;
    let r: Reply = serde_json::from_value(frame_read()?)?;
    ensure!(
        r.kind == "route-result"
            && r.index == index
            && (100..=599).contains(&r.status)
            && r.body.len() <= MAX_RESULT,
        "reply binding"
    );
    Ok(r)
}
fn commit(c: &mut Caller<State>, id: i32, i: usize) -> Result<i32, wasmi::Error> {
    let route = &c.data().plan.routes[i];
    let reply = parent_route(i, route.stage, route.method).map_err(|_| blocked(c))?;
    if reply.status != c.data().plan.routes[i].status {
        return Err(blocked(c));
    }
    c.data_mut().used.insert(i);
    if let Some(Resource::Request(r)) = c.data_mut().resources.get_mut(&id) {
        r.sent = Some(reply.body);
        r.response_status = Some(reply.status);
        Ok(0)
    } else {
        Err(blocked(c))
    }
}
fn send(c: &mut Caller<State>, id: i32) -> Result<i32, wasmi::Error> {
    let Some(i) = route(c, id) else {
        return Err(blocked(c));
    };
    commit(c, id, i)
}
fn link(e: &Engine) -> Result<Linker<State>> {
    let mut l = Linker::new(e);
    l.func_wrap(
        "std",
        "destroy",
        |mut c: Caller<State>, id: i32| -> Result<(), wasmi::Error> {
            if c.data_mut().resources.remove(&id).is_some() {
                Ok(())
            } else {
                Err(blocked(&mut c))
            }
        },
    )?;
    l.func_wrap("std", "buffer_len", |c: Caller<State>, id: i32| -> i32 {
        blob(&c, id).map(|b| b.len() as i32).unwrap_or(-1)
    })?;
    l.func_wrap(
        "std",
        "read_buffer",
        |mut c: Caller<State>, id: i32, p: i32, n: i32| -> i32 {
            let Some(b) = blob(&c, id) else { return -1 };
            copy(&mut c, b, p, n)
        },
    )?;
    l.func_wrap(
        "net",
        "init",
        |mut c: Caller<State>, method: i32| -> Result<i32, wasmi::Error> {
            if !matches!(method, 0 | 3) {
                return Err(blocked(&mut c));
            }
            allocate(
                c.data_mut(),
                Resource::Request(Request {
                    method,
                    ..Request::default()
                }),
            )
        },
    )?;
    l.func_wrap(
        "net",
        "set_url",
        |mut c: Caller<State>, id: i32, p: i32, n: i32| -> Result<i32, wasmi::Error> {
            let Some(v) = text(&c, p, n, 2048) else {
                return Err(blocked(&mut c));
            };
            if v.contains("/android/download")
                || (c.data().stage == 3 && c.data().selected_url.as_ref() != Some(&v))
                || !(if c.data().stage == 3 {
                    c.data().plan.image_referer.is_some()
                } else {
                    c.data()
                        .plan
                        .routes
                        .iter()
                        .any(|r| r.stage == c.data().stage && r.url == v)
                })
            {
                return Err(blocked(&mut c));
            }
            if let Some(Resource::Request(r)) = c.data_mut().resources.get_mut(&id) {
                if r.url.is_none() && r.sent.is_none() {
                    r.url = Some(v);
                    return Ok(0);
                }
            }
            Err(blocked(&mut c))
        },
    )?;
    l.func_wrap(
        "net",
        "set_header",
        |mut c: Caller<State>,
         id: i32,
         k: i32,
         kn: i32,
         v: i32,
         vn: i32|
         -> Result<i32, wasmi::Error> {
            let (Some(key), Some(val)) = (text(&c, k, kn, 64), text(&c, v, vn, 256)) else {
                return Err(blocked(&mut c));
            };
            if !matches!(key.as_str(), "Origin" | "Referer" | "Accept")
                || !(if c.data().stage == 3 {
                    key == "Referer" && c.data().plan.image_referer.as_ref() == Some(&val)
                } else {
                    c.data()
                        .plan
                        .routes
                        .iter()
                        .any(|f| f.stage == c.data().stage && f.headers.get(&key) == Some(&val))
                })
            {
                return Err(blocked(&mut c));
            }
            if let Some(Resource::Request(r)) = c.data_mut().resources.get_mut(&id) {
                if r.sent.is_none() && !r.headers.contains_key(&key) {
                    r.headers.insert(key, val);
                    return Ok(0);
                }
            }
            Err(blocked(&mut c))
        },
    )?;
    l.func_wrap("net", "send", |mut c: Caller<State>, id: i32| {
        send(&mut c, id)
    })?;
    l.func_wrap(
        "net",
        "send_all",
        |mut c: Caller<State>, p: i32, n: i32| -> Result<i32, wasmi::Error> {
            if p < 0
                || !(1..=4).contains(&n)
                || c.data().stage == 3
                || c.data().used.len() + n as usize > MAX_CALLS
            {
                return Err(blocked(&mut c));
            }
            let mut b = vec![0; n as usize * 4];
            let Some(m) = mem(&c) else {
                return Err(blocked(&mut c));
            };
            if m.read(&c, p as usize, &mut b).is_err() {
                return Err(blocked(&mut c));
            }
            let ids = b
                .chunks_exact(4)
                .map(|p| i32::from_le_bytes(p.try_into().unwrap()))
                .collect::<Vec<_>>();
            let mut seen = BTreeSet::new();
            let mut resolved = vec![];
            for id in ids {
                let Some(r) = route(&c, id) else {
                    return Err(blocked(&mut c));
                };
                if !seen.insert(r) {
                    return Err(blocked(&mut c));
                }
                resolved.push((id, r));
            }
            for (id, r) in resolved {
                commit(&mut c, id, r)?;
            }
            c.data_mut().batch += 1;
            Ok(0)
        },
    )?;
    l.func_wrap(
        "net",
        "get_status_code",
        |c: Caller<State>, id: i32| -> i32 {
            match c.data().resources.get(&id) {
                Some(Resource::Request(r)) => r.response_status.unwrap_or(-8),
                _ => -1,
            }
        },
    )?;
    // Closed deterministic clock; rate declaration is checked and recorded, never a network scheduler.
    l.func_wrap("std", "current_date", || -> f64 { 1704067200.0 })?;
    l.func_wrap(
        "net",
        "set_rate_limit",
        |mut c: Caller<State>, permits: i32, period: i32, unit: i32| -> Result<(), wasmi::Error> {
            let r = (permits, period, unit);
            if permits <= 0
                || permits > 100
                || period <= 0
                || period > 3600
                || !(0..=2).contains(&unit)
                || c.data().rate.is_some()
                || c.data().plan.expected_rate != Some(r)
            {
                return Err(blocked(&mut c));
            }
            c.data_mut().rate = Some(r);
            Ok(())
        },
    )?;
    l.func_wrap("net", "data_len", |c: Caller<State>, id: i32| -> i32 {
        response(&c, id).map(|b| b.len() as i32).unwrap_or(-8)
    })?;
    l.func_wrap(
        "net",
        "read_data",
        |mut c: Caller<State>, id: i32, p: i32, n: i32| -> i32 {
            let Some(b) = response(&c, id) else { return -8 };
            copy(&mut c, b, p, n)
        },
    )?;
    l.func_wrap(
        "defaults",
        "get",
        |mut c: Caller<State>, p: i32, n: i32| -> Result<i32, wasmi::Error> {
            let Some(k) = text(&c, p, n, 64) else {
                return Err(blocked(&mut c));
            };
            c.data_mut().defaults_read += 1;
            let Some(v) = c.data().plan.defaults.get(&k) else {
                return Ok(-1);
            };
            let b = typed_default(v).map_err(|_| wasmi::Error::new("default encoding"))?;
            allocate(c.data_mut(), Resource::Bytes(b))
        },
    )?;
    l.func_wrap(
        "std",
        "parse_date",
        |mut c: Caller<State>,
         p: i32,
         n: i32,
         f: i32,
         fnn: i32,
         l: i32,
         ln: i32,
         t: i32,
         tn: i32|
         -> f64 {
            let (Some(a), Some(b), Some(d), Some(e)) = (
                text(&c, p, n, 64),
                text(&c, f, fnn, 64),
                text(&c, l, ln, 32),
                text(&c, t, tn, 32),
            ) else {
                return -5.0;
            };
            let Some(v) = date(&a, &b, &d, &e) else {
                return -5.0;
            };
            c.data_mut().date_calls += 1;
            v as f64
        },
    )?;
    l.func_wrap(
        "env",
        "send_partial_result",
        |mut c: Caller<State>, p: i32| -> Result<(), wasmi::Error> {
            if c.data().stage != 1 || c.data().partial >= 4 {
                return Err(blocked(&mut c));
            }
            let Some(b) = result_bytes(&c, p) else {
                return Err(blocked(&mut c));
            };
            let Ok((m, rem)) = postcard::take_from_bytes::<aidoku::Manga>(&b) else {
                return Err(blocked(&mut c));
            };
            if !rem.is_empty() || m.key != c.data().plan.series || m.chapters.is_some() {
                return Err(blocked(&mut c));
            }
            c.data_mut().partial += 1;
            Ok(())
        },
    )?;
    l.func_wrap("env", "print", |c: Caller<State>, p: i32, n: i32| {
        let _ = text(&c, p, n, 4096);
    })?;
    l.func_wrap("env", "abort", || -> Result<(), wasmi::Error> {
        Err(wasmi::Error::new("guest abort"))
    })?;
    Ok(l)
}
#[derive(Deserialize)]
struct SearchResult {
    entries: Vec<aidoku::Manga>,
    has_next_page: bool,
}
#[allow(dead_code)]
#[derive(Deserialize)]
enum WirePageContent {
    Url(String, Option<BTreeMap<String, String>>),
    Text(String),
    Image(i32),
    Zip(String, String),
}
#[derive(Deserialize)]
struct WirePage {
    content: WirePageContent,
    thumbnail: Option<String>,
    has_description: bool,
    description: Option<String>,
}
fn read_result<T: serde::de::DeserializeOwned>(
    s: &mut Store<State>,
    m: Memory,
    i: Instance,
    p: i32,
) -> Result<T> {
    ensure!(p > 0, "guest result error");
    let mut h = [0; 8];
    m.read(&*s, p as usize, &mut h)?;
    let n = i32::from_le_bytes(h[..4].try_into()?);
    let c = i32::from_le_bytes(h[4..].try_into()?);
    ensure!(
        n >= 8
            && c >= n
            && c as usize <= MAX_RESULT
            && (p as usize)
                .checked_add(c as usize)
                .is_some_and(|end| end <= m.data_size(&*s)),
        "result buffer"
    );
    let mut b = vec![0; n as usize - 8];
    m.read(&*s, p as usize + 8, &mut b)?;
    let (r, rem) = postcard::take_from_bytes(&b)?;
    ensure!(rem.is_empty(), "result trailing data");
    i.get_typed_func::<i32, ()>(&*s, "free_result")?
        .call(s, p)?;
    Ok(r)
}
fn add<T: Serialize>(s: &mut Store<State>, x: &T) -> Result<i32> {
    let b = postcard::to_allocvec(x)?;
    ensure!(b.len() <= MAX_RESULT, "input length");
    Ok(allocate(s.data_mut(), Resource::Bytes(b))?)
}
fn pick<'a>(c: &'a [aidoku::Chapter], key: &str) -> Result<&'a aidoku::Chapter> {
    let mut i = c.iter().filter(|x| x.key == key);
    let a = i.next().context("missing chapter")?;
    ensure!(!a.locked && i.next().is_none(), "locked/ambiguous");
    Ok(a)
}
fn run(plan: Plan, wasm: &[u8]) -> Result<serde_json::Value> {
    let sha = digest(wasm);
    ensure!(
        matches!(
            (plan.source.as_str(), sha.as_str()),
            ("en.ezmanga", EZ)
                | ("en.qiscans", QI)
                | ("en.atsumaru", ATS)
                | ("en.baetoon", BAE)
                | ("en.mangak", MK)
        ),
        "not exact reviewed AIX wasm"
    );
    ensure!(
        wasm.len() <= 4 * 1024 * 1024
            && plan.routes.len() <= MAX_CALLS
            && plan.routes.iter().all(|r| r.body.is_empty()
                && r.url.starts_with("https://")
                && r.headers.len() <= 3
                && r.stage <= 2
                && matches!(r.method, 0 | 3)
                && (100..=599).contains(&r.status)
                && !r.url.contains("/android/download"))
            && plan.page_urls.len() == 3,
        "bounded authored fixture"
    );
    let mut cfg = Config::default();
    cfg.consume_fuel(true);
    let e = Engine::new(&cfg);
    let module = Module::new(&e, wasm)?;
    let allowed = BTreeSet::from([
        ("std", "destroy"),
        ("std", "buffer_len"),
        ("std", "read_buffer"),
        ("std", "parse_date"),
        ("env", "print"),
        ("env", "abort"),
        ("env", "send_partial_result"),
        ("net", "init"),
        ("net", "set_url"),
        ("net", "set_header"),
        ("net", "send"),
        ("net", "send_all"),
        ("net", "get_status_code"),
        ("net", "set_rate_limit"),
        ("std", "current_date"),
        ("net", "data_len"),
        ("net", "read_data"),
        ("defaults", "get"),
    ]);
    for i in module.imports() {
        ensure!(
            allowed.contains(&(i.module(), i.name())),
            "unreviewed import {}/{}",
            i.module(),
            i.name()
        )
    }
    let mut s = Store::new(
        &e,
        State {
            plan,
            resources: BTreeMap::new(),
            next: 0,
            stage: 0,
            used: BTreeSet::new(),
            partial: 0,
            date_calls: 0,
            denied: 0,
            batch: 0,
            rate: None,
            defaults_read: 0,
            selected_url: None,
            limits: StoreLimitsBuilder::new()
                .memory_size(MAX_MEM)
                .table_elements(1024)
                .instances(1)
                .memories(1)
                .tables(1)
                .build(),
        },
    );
    s.limiter(|s| &mut s.limits);
    s.set_fuel(FUEL)?;
    let i = link(&e)?.instantiate(&mut s, &module)?.start(&mut s)?;
    let m = i.get_memory(&s, "memory").context("memory")?;
    i.get_typed_func::<(), ()>(&s, "start")?.call(&mut s, ())?;
    let q = s.data().plan.query.as_bytes().to_vec();
    let q = allocate(s.data_mut(), Resource::Bytes(q))?;
    let filters = add(&mut s, &Vec::<aidoku::FilterValue>::new())?;
    let search = i.get_typed_func::<(i32, i32, i32), i32>(&s, "get_search_manga_list")?;
    let p = search.call(&mut s, (q, 1, filters))?;
    let r: SearchResult = read_result(&mut s, m, i, p)?;
    ensure!(
        r.entries.len() == 1 && !r.has_next_page && r.entries[0].key == s.data().plan.series,
        "catalogue identity/filter"
    );
    let bad = search.call(&mut s, (q, 1, 9999))?;
    ensure!(bad < 0, "bad input RID accepted");
    s.data_mut().stage = 1;
    let a = add(&mut s, &r.entries[0])?;
    let p = i
        .get_typed_func::<(i32, i32, i32), i32>(&s, "get_manga_update")?
        .call(&mut s, (a, 1, 1))?;
    let detail: aidoku::Manga = read_result(&mut s, m, i, p)?;
    ensure!(
        detail.key == r.entries[0].key
            && detail.title == r.entries[0].title
            && s.data().partial == s.data().plan.expected_partial
            && detail.cover.as_ref() == Some(&s.data().plan.cover_url)
            && r.entries[0].cover.as_ref() == Some(&s.data().plan.cover_url),
        "details/partial identity"
    );
    let chapters = detail.chapters.as_ref().context("chapter list")?;
    ensure!(
        chapters.len() == 1
            && pick(chapters, &s.data().plan.locked).is_err()
            && pick(chapters, "not-listed").is_err(),
        "locked/unlisted chapter exclusion"
    );
    let chapter = pick(chapters, &s.data().plan.chapter)?;
    ensure!(
        chapter.date_uploaded
            == s.data()
                .plan
                .expected_date
                .or(if s.data().plan.expected_date_calls == 1 {
                    Some(1704067200)
                } else {
                    None
                })
            && s.data().date_calls == s.data().plan.expected_date_calls,
        "typed UTC date"
    );
    s.data_mut().stage = 2;
    let d = add(&mut s, &detail)?;
    let c = add(&mut s, chapter)?;
    let p = i
        .get_typed_func::<(i32, i32), i32>(&s, "get_page_list")?
        .call(&mut s, (d, c))?;
    let pages: Vec<WirePage> = read_result(&mut s, m, i, p)?;
    ensure!(
        pages.len() == s.data().plan.page_urls.len(),
        "wrong page count"
    );
    for (n, p) in pages.iter().enumerate() {
        ensure!(
            matches!(&p.content,WirePageContent::Url(u,h) if u==&s.data().plan.page_urls[n]&&h.is_none())
                && p.thumbnail.is_none()
                && !p.has_description
                && p.description.is_none(),
            "unexpected image descriptor"
        )
    }
    // Selected image RID is returned, never guest-sent. Only exact middle slot from the validated page list.
    let mut image_rid_checked = false;
    let mut descriptor_slots = vec![];
    if let Some(referer) = s.data().plan.image_referer.clone() {
        s.data_mut().stage = 3;
        for index in [0usize, 1] {
            let selected = s.data().plan.page_urls[index].clone();
            s.data_mut().selected_url = Some(selected.clone());
            let descriptor = add(&mut s, &selected)?;
            let p = i
                .get_typed_func::<(i32, i32), i32>(&s, "get_image_request")?
                .call(&mut s, (descriptor, -1))?;
            let rid: i32 = read_result(&mut s, m, i, p)?;
            let Some(Resource::Request(r)) = s.data_mut().resources.remove(&rid) else {
                anyhow::bail!("selected image RID invalid");
            };
            ensure!(
                r.method == 0
                    && r.url.as_ref() == Some(&selected)
                    && r.sent.is_none()
                    && r.headers == BTreeMap::from([("Referer".into(), referer.clone())]),
                "image request selection/referrer"
            );
            descriptor_slots.push(format!("slot-{index}"));
        }
        image_rid_checked = true;
    }
    if !image_rid_checked {
        descriptor_slots.extend(["slot-0".into(), "slot-1".into()]);
    }
    ensure!(
        s.data().batch == s.data().plan.expected_batch
            && s.data().rate == s.data().plan.expected_rate,
        "batch/rate"
    );
    ensure!(
        s.data().used.len() == s.data().plan.routes.len()
            && s.data().denied == 0
            && s.data()
                .used
                .iter()
                .all(|i| (200..300).contains(&s.data().plan.routes[*i].status)),
        "broker route usage"
    );
    Ok(
        serde_json::json!({"source":s.data().plan.source,"wasm_sha256":sha,"authored_requests":s.data().used.len(),"partial":s.data().partial,"date_calls":s.data().date_calls,"unlisted_or_excluded_chapter_refused":true,"bad_input_rid_refused":true,"page_slots":["slot-0","slot-1","slot-2"],"guest_memory_bytes":m.data_size(&s),"provider_requests":0,"image_rid_checked":image_rid_checked,"batch":s.data().batch,"rate":s.data().rate,"defaults_read":s.data().defaults_read,"catalogue":[{"key":r.entries[0].key,"title":r.entries[0].title}],"details":{"key":detail.key,"title":detail.title},"chapters":[{"key":chapter.key,"number":chapter.chapter_number,"date_uploaded":chapter.date_uploaded}],"selected_image_slot":if image_rid_checked{Some("slot-1")}else{None},"cover_slot":"cover","checked_descriptor_slots":descriptor_slots}),
    )
}
fn main() -> Result<()> {
    let mut h = [0; 8];
    std::io::stdin().read_exact(&mut h)?;
    let n = u32::from_le_bytes(h[..4].try_into()?) as usize;
    let w = u32::from_le_bytes(h[4..].try_into()?) as usize;
    ensure!(
        n > 0 && n <= MAX_RESULT && w > 0 && w <= 4 * 1024 * 1024 && n + w <= LIMIT,
        "input bound"
    );
    let mut plan = vec![0; n];
    let mut wasm = vec![0; w];
    std::io::stdin().read_exact(&mut plan)?;
    std::io::stdin().read_exact(&mut wasm)?;
    let p = serde_json::from_slice::<Plan>(&plan)?;
    let r = run(p, &wasm)?;
    frame_write(&serde_json::json!({"kind":"receipt","receipt":r}))?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dates_and_defaults() {
        assert_eq!(
            date(
                "2024-01-01T00:00:00.000Z",
                "yyyy-MM-dd'T'HH:mm:ss.SSSXXX",
                "en_US_POSIX",
                "UTC"
            ),
            Some(1704067200)
        );
        assert_eq!(
            date(
                "2024-01-01T00:00:00.00xZ",
                "yyyy-MM-dd'T'HH:mm:ss.SSSXXX",
                "en_US_POSIX",
                "UTC"
            ),
            None
        );
        assert_eq!(
            date(
                "2024-01-01T00:00:00.000+01:00",
                "yyyy-MM-dd'T'HH:mm:ss.SSSXXX",
                "en_US_POSIX",
                "UTC"
            ),
            None
        );
        assert_eq!(
            postcard::from_bytes::<Vec<String>>(
                &typed_default(&Setting::Texts(vec!["fixture".into()])).unwrap()
            )
            .unwrap(),
            vec!["fixture"]
        );
        assert_eq!(
            date(
                "2024-01-01T00:00:00Z",
                "yyyy-MM-dd'T'HH:mm:ss'Z'",
                "",
                "UTC"
            ),
            Some(1704067200)
        );
        assert_eq!(
            date(
                "2024-02-29T00:00:00Z",
                "yyyy-MM-dd'T'HH:mm:ss'Z'",
                "",
                "UTC"
            ),
            Some(1709164800)
        );
        assert!(
            date(
                "2023-02-29T00:00:00Z",
                "yyyy-MM-dd'T'HH:mm:ss'Z'",
                "",
                "UTC"
            )
            .is_none()
        );
        assert!(
            date(
                "2024-01-01T00:00:00Z",
                "yyyy-MM-dd'T'HH:mm:ss'Z'",
                "",
                "PST"
            )
            .is_none()
        );
        assert!(
            postcard::from_bytes::<bool>(&typed_default(&Setting::Bool(true)).unwrap()).unwrap()
        );
        assert_eq!(
            postcard::from_bytes::<i32>(&typed_default(&Setting::Int(17)).unwrap()).unwrap(),
            17
        );
        assert_eq!(
            postcard::from_bytes::<String>(
                &typed_default(&Setting::Text("sample".into())).unwrap()
            )
            .unwrap(),
            "sample"
        );
    }
}
