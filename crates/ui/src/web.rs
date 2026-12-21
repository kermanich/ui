//! HTTP: who may come in, what the browser is allowed to do with our pages, and where a path leads.
use crate::{Console, api, json, session::Session, streams};
use base64::Engine;
use http_body_util::{BodyExt, Full, Limited};
use hyper::{
    Method, Request, Response, StatusCode,
    body::{Bytes, Incoming},
    header::{self, HeaderMap, HeaderValue},
    service::service_fn,
};
use hyper_util::rt::{TokioIo, TokioTimer};
use kermanich_proto::Fault;
use serde_json::{Value as Json, json};
use sha2::{Digest, Sha256};
use std::{convert::Infallible, io, sync::Arc, time::Duration};
use tokio::{net::TcpListener, sync::Semaphore};

pub type Answer = Response<Full<Bytes>>;
/// Drafts of files may be large, nothing else is.
pub const DRAFT: usize = 3 << 20;
pub const SMALL: usize = 128 << 10;
const CONNECTIONS: usize = 512;

macro_rules! files {
    ($($name:literal $kind:literal),* $(,)?) => {
        &[$(($name, $kind, include_bytes!(concat!("../static/", $name)))),*]
    };
}
const HTML: &str = "text/html; charset=utf-8";
const FILES: &[(&str, &str, &[u8])] = files![
    "app.css" "text/css; charset=utf-8",
    "icon.svg" "image/svg+xml",
    "js/api.js" "text/javascript; charset=utf-8",
    "js/change.js" "text/javascript; charset=utf-8",
    "js/chart.js" "text/javascript; charset=utf-8",
    "js/cloud.js" "text/javascript; charset=utf-8",
    "js/decide.js" "text/javascript; charset=utf-8",
    "js/dom.js" "text/javascript; charset=utf-8",
    "js/lists.js" "text/javascript; charset=utf-8",
    "js/logs.js" "text/javascript; charset=utf-8",
    "js/machines.js" "text/javascript; charset=utf-8",
    "js/alerts.js" "text/javascript; charset=utf-8",
    "js/main.js" "text/javascript; charset=utf-8",
    "js/network.js" "text/javascript; charset=utf-8",
    "js/object.js" "text/javascript; charset=utf-8",
    "js/overview.js" "text/javascript; charset=utf-8",
    "js/plan.js" "text/javascript; charset=utf-8",
    "js/pulls.js" "text/javascript; charset=utf-8",
    "js/rights.js" "text/javascript; charset=utf-8",
    "js/rollouts.js" "text/javascript; charset=utf-8",
    "js/runs.js" "text/javascript; charset=utf-8",
    "js/signin.js" "text/javascript; charset=utf-8",
    "js/store.js" "text/javascript; charset=utf-8",
    "js/terminal.js" "text/javascript; charset=utf-8",
    "vendor/addon-fit.mjs" "text/javascript; charset=utf-8",
    "vendor/LICENSE.xterm" "text/plain; charset=utf-8",
    "vendor/xterm.css" "text/css; charset=utf-8",
    "vendor/xterm.mjs" "text/javascript; charset=utf-8",
];
const INDEX: &str = include_str!("../static/index.html");

pub async fn serve(c: Arc<Console>, l: TcpListener) -> io::Result<()> {
    let room = Arc::new(Semaphore::new(CONNECTIONS));
    loop {
        let Ok((s, _)) = l.accept().await else {
            tokio::time::sleep(Duration::from_millis(100)).await;
            continue;
        };
        let Ok(permit) = room.clone().try_acquire_owned() else { continue };
        let c = c.clone();
        tokio::spawn(async move {
            let f = service_fn(move |r| {
                let c = c.clone();
                async move { Ok::<_, Infallible>(answer(c, r).await) }
            });
            let _ = hyper::server::conn::http1::Builder::new()
                .timer(TokioTimer::new())
                .header_read_timeout(Duration::from_secs(10))
                .max_buf_size(64 << 10)
                .serve_connection(TokioIo::new(s), f)
                .with_upgrades()
                .await;
            drop(permit);
        });
    }
}

async fn answer(c: Arc<Console>, r: Request<Incoming>) -> Answer {
    let nonce = nonce();
    let mut a = match route(c, r, &nonce).await {
        Ok(a) => a,
        Err(No(status, f)) => reply(status, &json::fault(&f)),
    };
    let h = a.headers_mut();
    let mut set = |k: header::HeaderName, v: &str| {
        if let Ok(v) = HeaderValue::from_str(v) {
            h.entry(k).or_insert(v);
        }
    };
    // Text from programs and from Git can hold anything. Even if it became markup one day, the browser
    // would run none of it and send nothing anywhere.
    set(
        header::CONTENT_SECURITY_POLICY,
        &format!(
            "default-src 'none'; script-src 'self'; style-src 'self' 'nonce-{nonce}'; img-src 'self' data:; \
             connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; \
             require-trusted-types-for 'script'; trusted-types 'none'"
        ),
    );
    set(header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    set(header::REFERRER_POLICY, "no-referrer");
    set(header::X_FRAME_OPTIONS, "DENY");
    set(header::CACHE_CONTROL, "no-store");
    set(header::HeaderName::from_static("cross-origin-opener-policy"), "same-origin");
    set(header::HeaderName::from_static("cross-origin-resource-policy"), "same-origin");
    set(
        header::HeaderName::from_static("permissions-policy"),
        "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    );
    a
}
fn nonce() -> String {
    let mut b = [0; 16];
    getrandom::fill(&mut b).expect("the kernel has random numbers");
    base64::engine::general_purpose::STANDARD_NO_PAD.encode(b)
}

#[derive(Debug)]
pub struct No(pub StatusCode, pub Fault);
impl From<Fault> for No {
    fn from(f: Fault) -> No {
        let s = match f.code.as_str() {
            "Unreachable" => StatusCode::SERVICE_UNAVAILABLE,
            "NotFound" => StatusCode::NOT_FOUND,
            "NotAllowed" | "NotTrusted" => StatusCode::FORBIDDEN,
            "Outdated" | "BranchMoved" | "PlanChanged" | "Busy" => StatusCode::CONFLICT,
            _ => StatusCode::UNPROCESSABLE_ENTITY,
        };
        No(s, f)
    }
}
pub fn no(s: StatusCode, code: &str, text: &str) -> No {
    No(s, Fault::new(code, text))
}
pub fn reply(s: StatusCode, j: &Json) -> Answer {
    let mut r = Response::new(Full::new(Bytes::from(j.to_string())));
    *r.status_mut() = s;
    r.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json"));
    r
}

/// A page of somebody else can make a browser on this machine send requests here. It cannot choose
/// `Host` and `Origin`, so those two keep it out, also when a foreign name suddenly points to
/// 127.0.0.1.
fn from_our_page(c: &Console, h: &HeaderMap, strict: bool) -> Result<(), No> {
    let text = |k| h.get(k).and_then(|v: &HeaderValue| v.to_str().ok()).map(str::to_ascii_lowercase);
    let host = text(header::HOST).unwrap_or_default();
    let (name, port) = match host.rsplit_once(':') {
        Some((n, p)) if !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()) => (n, true),
        _ => (host.as_str(), false),
    };
    let local = ["localhost", "127.0.0.1", "[::1]"].contains(&name);
    if !local && !c.config.names.iter().any(|n| *n == host || (port && n == name)) {
        let f = Fault::new("WrongHost", "this console does not go by that name")
            .fix("use http://127.0.0.1:<port>, or add the name to `names` in /etc/kermanich/ui.yaml");
        return Err(No(StatusCode::FORBIDDEN, f));
    }
    let wrong = || no(StatusCode::FORBIDDEN, "WrongOrigin", "this request comes from another page");
    match text(header::ORIGIN) {
        Some(o) => {
            let from = o.strip_prefix("http://").or_else(|| o.strip_prefix("https://"));
            if from != Some(host.as_str()) {
                return Err(wrong());
            }
        }
        None if strict => return Err(wrong()),
        None => {}
    }
    let site = h.get("sec-fetch-site").and_then(|v| v.to_str().ok());
    if strict && site.is_some_and(|s| s != "same-origin") {
        return Err(wrong());
    }
    Ok(())
}

async fn route(c: Arc<Console>, r: Request<Incoming>, nonce: &str) -> Result<Answer, No> {
    let path = r.uri().path().to_owned();
    let post = r.method() == Method::POST;
    let stream = path.strip_prefix("/ws/").map(str::to_owned);
    from_our_page(&c, r.headers(), post || stream.is_some())?;
    if let Some(what) = stream {
        return streams::open(c, &what, r);
    }
    if let Some(what) = path.strip_prefix("/api/") {
        if !post {
            return Err(no(StatusCode::METHOD_NOT_ALLOWED, "BadRequest", "use POST"));
        }
        let what = what.to_owned();
        return call(c, &what, r).await;
    }
    if r.method() != Method::GET && r.method() != Method::HEAD {
        return Err(no(StatusCode::METHOD_NOT_ALLOWED, "BadRequest", "use GET"));
    }
    page(&path, r.headers(), nonce)
}

fn page(path: &str, h: &HeaderMap, nonce: &str) -> Result<Answer, No> {
    // The sign-in provider sends browsers to the second one.
    if path == "/" || path == "/signin" {
        let mut a = Response::new(Full::new(Bytes::from(INDEX.replace("@NONCE@", nonce))));
        a.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static(HTML));
        return Ok(a);
    }
    let file = FILES.iter().find(|f| path.strip_prefix('/') == Some(f.0));
    let (_, kind, body) =
        file.ok_or_else(|| no(StatusCode::NOT_FOUND, "NotFound", "there is no such page"))?;
    let tag =
        format!("\"{}\"", &base64::engine::general_purpose::STANDARD.encode(Sha256::digest(body))[..22]);
    let same = h.get(header::IF_NONE_MATCH).is_some_and(|t| t.as_bytes() == tag.as_bytes());
    let mut a = Response::new(Full::new(if same { Bytes::new() } else { Bytes::from_static(body) }));
    if same {
        *a.status_mut() = StatusCode::NOT_MODIFIED;
    }
    let m = a.headers_mut();
    m.insert(header::CONTENT_TYPE, HeaderValue::from_static(kind));
    m.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    if let Ok(t) = HeaderValue::from_str(&tag) {
        m.insert(header::ETAG, t);
    }
    Ok(a)
}

async fn call(c: Arc<Console>, what: &str, r: Request<Incoming>) -> Result<Answer, No> {
    let kind = r.headers().get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or_default();
    // Forms and plain text can be sent across sites without a question, JSON cannot.
    if !kind.split(';').next().is_some_and(|k| k.trim().eq_ignore_ascii_case("application/json")) {
        return Err(no(StatusCode::UNSUPPORTED_MEDIA_TYPE, "BadRequest", "send application/json"));
    }
    let token = r.headers().get(header::AUTHORIZATION).and_then(|v| v.to_str().ok());
    let token = token.and_then(|t| t.strip_prefix("Bearer ")).unwrap_or_default().to_owned();
    let session: Option<Arc<Session>> = c.sessions.find(&token);
    // A new link counts also in a browser that is signed in, perhaps as somebody else.
    let stranger = ["login", "signin", "signin-begin", "signin-finish"].contains(&what);
    let session = session.filter(|_| !stranger);
    if session.is_none() && !stranger {
        return Err(signed_out());
    }
    let most = if api::takes_drafts(what) { DRAFT } else { SMALL };
    let read = Limited::new(r.into_body(), most).collect();
    let late = |_| no(StatusCode::REQUEST_TIMEOUT, "BadRequest", "the request did not arrive in time");
    let body = tokio::time::timeout(Duration::from_secs(30), read)
        .await
        .map_err(late)?
        .map_err(|_| no(StatusCode::PAYLOAD_TOO_LARGE, "TooLarge", "this request is too large"))?
        .to_bytes();
    let j: Json = serde_json::from_slice(&body)
        .map_err(|_| no(StatusCode::BAD_REQUEST, "BadRequest", "this is not valid JSON"))?;
    let Some(s) = session else {
        if let Some(r) = crate::signin::stranger(&c, what, &j).await {
            return r.map(|j| reply(StatusCode::OK, &j));
        }
        let code = j["code"].as_str().unwrap_or_default();
        let (token, s) = c.sessions.sign_in(code).ok_or_else(|| {
            let f = Fault::new("BadCode", "this link has been used or is too old")
                .fix("run `kermanich ui` again");
            No(StatusCode::UNAUTHORIZED, f)
        })?;
        let left = s.left().as_secs();
        return Ok(reply(StatusCode::OK, &json!({"token": token, "person": s.person.name, "seconds": left})));
    };
    if what == "logout" {
        c.sessions.end(&token);
        return Ok(reply(StatusCode::OK, &json!({})));
    }
    api::call(&c, &s, what, &j).await.map(|j| reply(StatusCode::OK, &j))
}
pub fn signed_out() -> No {
    let f = Fault::new("SignedOut", "you are not signed in").fix("run `kermanich ui` on the server");
    No(StatusCode::UNAUTHORIZED, f)
}
