//! WebSockets: live changes, logs and terminals. Each ends with its session, with its browser, and when
//! the browser is silent. What a browser does not take in is not sent: it confirms what it has shown.
use crate::{
    Console,
    session::Stream,
    web::{Answer, No, no},
};
use futures_util::{SinkExt, StreamExt};
use http_body_util::Full;
use hyper::{
    Request, Response, StatusCode,
    body::{Bytes, Incoming},
    header::{self, HeaderValue},
};
use hyper_util::rt::TokioIo;
use kermanich_proto::{
    Fault,
    client::{Input, Reply, Request as Ask},
    node::{SessionEvent, Size},
    wire,
};
use serde_json::{Value as Json, json};
use std::{sync::Arc, time::Duration};
use tokio::{sync::broadcast::error::RecvError, time::Instant};
use tokio_tungstenite::{
    WebSocketStream,
    tungstenite::{
        self, Message, Utf8Bytes,
        handshake::derive_accept_key,
        protocol::{CloseFrame, Role, WebSocketConfig, frame::coding::CloseCode},
    },
};

type Socket = WebSocketStream<TokioIo<hyper::upgrade::Upgraded>>;
const PING: Duration = Duration::from_secs(15);
const SILENT: Duration = Duration::from_secs(45);
/// A terminal in which nobody types for so long is closed.
const UNUSED: Duration = Duration::from_secs(3600);
/// Bytes on their way to the browser that it has not confirmed.
const WINDOW: usize = 1 << 20;

pub fn open(c: Arc<Console>, what: &str, mut r: Request<Incoming>) -> Result<Answer, No> {
    let bad = |t: &str| no(StatusCode::BAD_REQUEST, "BadRequest", t);
    if !["live", "logs", "terminal"].contains(&what) {
        return Err(no(StatusCode::NOT_FOUND, "NotFound", "there is no such stream"));
    }
    let has = |k, v: &str| {
        let h = r.headers().get(k).and_then(|x: &HeaderValue| x.to_str().ok()).unwrap_or_default();
        h.split(',').any(|w| w.trim().eq_ignore_ascii_case(v))
    };
    if !has(header::UPGRADE, "websocket") || !has(header::SEC_WEBSOCKET_VERSION, "13") {
        return Err(bad("this is a WebSocket"));
    }
    let key = r.headers().get(header::SEC_WEBSOCKET_KEY).ok_or_else(|| bad("no key"))?;
    let accept = derive_accept_key(key.as_bytes());
    let what = what.to_owned();
    // The connection itself no longer counts once it is a stream.
    let Ok(place) = c.strangers.clone().try_acquire_owned() else {
        return Err(no(StatusCode::SERVICE_UNAVAILABLE, "Busy", "too many streams begin at once"));
    };
    let up = hyper::upgrade::on(&mut r);
    tokio::spawn(async move {
        let Ok(u) = up.await else { return };
        let mut limits = WebSocketConfig::default();
        (limits.max_message_size, limits.max_frame_size) = (Some(256 << 10), Some(256 << 10));
        let mut s = WebSocketStream::from_raw_socket(TokioIo::new(u), Role::Server, Some(limits)).await;
        let end = conversation(&c, &what, &mut s, place).await;
        let (code, why) = match end {
            End::SignedOut => (4001, "signed out".to_owned()),
            End::Left => (1000, String::new()),
        };
        let reason: Utf8Bytes = why.into();
        let _ = tokio::time::timeout(
            Duration::from_secs(2),
            s.close(Some(CloseFrame { code: CloseCode::from(code), reason })),
        )
        .await;
    });
    let mut a = Response::new(Full::new(Bytes::new()));
    *a.status_mut() = StatusCode::SWITCHING_PROTOCOLS;
    let h = a.headers_mut();
    h.insert(header::UPGRADE, HeaderValue::from_static("websocket"));
    h.insert(header::CONNECTION, HeaderValue::from_static("upgrade"));
    if let Ok(v) = HeaderValue::from_str(&accept) {
        h.insert(header::SEC_WEBSOCKET_ACCEPT, v);
    }
    Ok(a)
}

enum End {
    Left,
    SignedOut,
}
impl From<tungstenite::Error> for End {
    fn from(_: tungstenite::Error) -> End {
        End::Left
    }
}
/// The first message holds the token, because a browser can put nothing else into this request, and an
/// address ends up in logs.
async fn conversation(
    c: &Arc<Console>,
    what: &str,
    s: &mut Socket,
    place: tokio::sync::OwnedSemaphorePermit,
) -> End {
    let first = tokio::time::timeout(Duration::from_secs(10), s.next()).await;
    let Ok(Some(Ok(Message::Text(t)))) = first else { return End::Left };
    let j: Json = serde_json::from_str(&t).unwrap_or_default();
    let Some(session) = c.sessions.find(j["token"].as_str().unwrap_or_default()) else {
        return End::SignedOut;
    };
    let Ok(_mine) = c.streams.try_acquire() else { return End::Left };
    drop(place);
    let stream = session.stream();
    let work = async {
        match what {
            "live" => live(c, s).await,
            "logs" => logs(c, &stream, &j, s).await,
            _ => terminal(c, &stream, &j, s).await,
        }
    };
    tokio::select! {
        r = work => r.err().unwrap_or(End::Left),
        () = session.ended() => End::SignedOut,
    }
}

/// Notices browsers that went away without a word.
struct Pulse {
    heard: Instant,
    tick: tokio::time::Interval,
}
impl Pulse {
    fn new() -> Pulse {
        Pulse { heard: Instant::now(), tick: tokio::time::interval(PING) }
    }
    async fn beat(&mut self) -> Result<Message, End> {
        self.tick.tick().await;
        if self.heard.elapsed() > SILENT {
            return Err(End::Left);
        }
        Ok(Message::Ping(Bytes::new()))
    }
}

async fn live(c: &Arc<Console>, s: &mut Socket) -> Result<(), End> {
    let mut pulse = Pulse::new();
    'again: loop {
        let (now, mut news) = c.live.join();
        for m in now {
            s.send(Message::Text((&*m).into())).await?;
        }
        loop {
            tokio::select! {
                m = news.recv() => match m {
                    Ok(m) => s.send(Message::Text((&*m).into())).await?,
                    // Too slow for every single change: the whole picture is shorter.
                    Err(RecvError::Lagged(_)) => continue 'again,
                    Err(RecvError::Closed) => return Ok(()),
                },
                m = s.next() => match m {
                    Some(Ok(Message::Close(_))) | None => return Ok(()),
                    Some(m) => drop((m?, pulse.heard = Instant::now())),
                },
                m = pulse.beat() => s.send(m?).await?,
            }
        }
    }
}

fn text(j: &Json, k: &str) -> Option<String> {
    j[k].as_str().filter(|s| !s.is_empty()).map(str::to_owned)
}
fn over(f: &Fault) -> Message {
    Message::Text(json!({"end": {"code": null, "why": f.text, "fix": f.fix}}).to_string().into())
}

async fn logs(c: &Arc<Console>, stream: &Stream, j: &Json, s: &mut Socket) -> Result<(), End> {
    let q = Ask::Logs {
        namespace: text(j, "ns").unwrap_or_default(),
        label: text(j, "label").unwrap_or_default(),
        container: text(j, "container"),
        copy: text(j, "copy"),
        tail: j["tail"].as_u64().unwrap_or(1000).min(100_000) as u32,
        follow: j["follow"].as_bool().unwrap_or(true),
    };
    let q = Console::as_person(&stream.session.person, q);
    let mut a = match wire::ask::<_, Reply>(&c.live.socket, &q).await {
        Ok(a) => a,
        Err(f) => return Ok(s.send(over(&f)).await?),
    };
    // Reading an answer must not be broken off in the middle, so it happens elsewhere.
    let (to, mut lines) = tokio::sync::mpsc::channel(256);
    let _reader = Abort(tokio::spawn(async move {
        loop {
            let r = a.next().await;
            let end = !matches!(r, Ok(Some(Reply::Session(SessionEvent::Output { .. }))));
            if to.send(r).await.is_err() || end {
                return;
            }
        }
    }));
    let (mut pulse, mut sent) = (Pulse::new(), 0usize);
    let mut batch: Vec<Json> = vec![];
    loop {
        tokio::select! {
            r = lines.recv(), if sent < WINDOW => {
                let mut next = r;
                let mut end = None;
                let mut size = 0;
                // Many lines in one message: a browser handles that much faster.
                loop {
                    match next {
                        Some(Ok(Some(Reply::Session(SessionEvent::Output { error, bytes, at })))) => {
                            size += bytes.len() + 40;
                            batch.push(json!([at, u8::from(error), String::from_utf8_lossy(&bytes)]));
                        }
                        Some(Ok(Some(Reply::Session(SessionEvent::Ended { exit_code, why })))) => {
                            end = Some(Message::Text(
                                json!({"end": {"code": exit_code, "why": why, "fix": ""}}).to_string().into(),
                            ));
                        }
                        Some(Err(f)) => end = Some(over(&f)),
                        _ => end = Some(over(&Fault::new("Interrupted", "the core ended the stream"))),
                    }
                    if end.is_some() || size > 64 << 10 {
                        break;
                    }
                    match lines.try_recv() {
                        Ok(r) => next = Some(r),
                        Err(_) => break,
                    }
                }
                if !batch.is_empty() {
                    let t = json!({"lines": std::mem::take(&mut batch)}).to_string();
                    sent += t.len();
                    s.send(Message::Text(t.into())).await?;
                }
                if let Some(e) = end {
                    s.send(e).await?;
                    return Ok(());
                }
            }
            m = s.next() => match m {
                Some(Ok(Message::Close(_))) | None => return Ok(()),
                Some(m) => {
                    pulse.heard = Instant::now();
                    if let Message::Text(t) = m? {
                        sent = sent.saturating_sub(taken(&t));
                    }
                }
            },
            m = pulse.beat() => s.send(m?).await?,
        }
    }
}
/// `{"took": n}`: the browser has shown so many characters.
fn taken(t: &str) -> usize {
    let j: Json = serde_json::from_str(t).unwrap_or_default();
    j["took"].as_u64().unwrap_or(0) as usize
}
struct Abort(tokio::task::JoinHandle<()>);
impl Drop for Abort {
    fn drop(&mut self) {
        self.0.abort();
    }
}

fn size(j: &Json) -> Option<Size> {
    let of = |k: &str| j[k].as_u64().and_then(|n| u16::try_from(n).ok()).filter(|n| (1..=1000).contains(n));
    Some(Size { rows: of("rows")?, cols: of("cols")? })
}
async fn terminal(c: &Arc<Console>, stream: &Stream, j: &Json, s: &mut Socket) -> Result<(), End> {
    let command: Vec<String> = serde_json::from_value(j["command"].clone()).unwrap_or_default();
    if command.is_empty() {
        return Ok(s.send(over(&Fault::new("BadRequest", "no command was given"))).await?);
    }
    let q = Ask::Exec {
        namespace: text(j, "ns").unwrap_or_default(),
        label: text(j, "label").unwrap_or_default(),
        container: text(j, "container"),
        copy: text(j, "copy"),
        command,
        input: vec![],
        terminal: Some(size(j).unwrap_or(Size { rows: 24, cols: 80 })),
        more: true,
    };
    let q = Console::as_person(&stream.session.person, q);
    let (mut say, mut hear) = match wire::talk::<_, Input, Reply>(&c.live.socket, &q).await {
        Ok(x) => x,
        Err(f) => return Ok(s.send(over(&f)).await?),
    };
    let (to, mut out) = tokio::sync::mpsc::channel(8);
    let _reader = Abort(tokio::spawn(async move {
        loop {
            let r = hear.next().await;
            let end = !matches!(r, Ok(Some(Reply::Session(SessionEvent::Output { .. }))));
            if to.send(r).await.is_err() || end {
                return;
            }
        }
    }));
    // Keys go out on their own, so that Ctrl-C works while output waits.
    let (keys, mut typed) = tokio::sync::mpsc::channel::<Input>(64);
    let _writer = Abort(tokio::spawn(async move {
        while let Some(i) = typed.recv().await {
            if say.send(&i).await.is_err() {
                return;
            }
        }
        // Dropping `say` ends the command and all that it started.
    }));
    let (mut pulse, mut sent, mut typed_at) = (Pulse::new(), 0usize, Instant::now());
    let mut waits: Option<Input> = None;
    loop {
        tokio::select! {
            r = out.recv(), if sent < WINDOW => match r {
                Some(Ok(Some(Reply::Session(SessionEvent::Output { bytes, .. })))) => {
                    sent += bytes.len();
                    s.send(Message::Binary(bytes.into())).await?;
                }
                Some(Ok(Some(Reply::Session(SessionEvent::Ended { exit_code, why })))) => {
                    let t = json!({"end": {"code": exit_code, "why": why, "fix": ""}}).to_string();
                    return Ok(s.send(Message::Text(t.into())).await?);
                }
                Some(Err(f)) => return Ok(s.send(over(&f)).await?),
                _ => {
                    let f = Fault::new("Interrupted", "the core ended the session");
                    return Ok(s.send(over(&f)).await?);
                }
            },
            // While a program takes no input, nothing more is read from the browser. If that lasts, the
            // browser counts as silent and the session ends.
            r = keys.reserve(), if waits.is_some() => {
                let (Ok(room), Some(i)) = (r, waits.take()) else { return Ok(()) };
                room.send(i);
            }
            m = s.next(), if waits.is_none() => {
                let Some(m) = m else { return Ok(()) };
                pulse.heard = Instant::now();
                waits = match m? {
                    Message::Close(_) => return Ok(()),
                    Message::Binary(b) => {
                        typed_at = Instant::now();
                        Some(Input::Bytes(b.to_vec()))
                    }
                    Message::Text(t) => {
                        sent = sent.saturating_sub(taken(&t));
                        size(&serde_json::from_str(&t).unwrap_or_default()).map(Input::Size)
                    }
                    _ => None,
                };
            }
            m = pulse.beat() => {
                if typed_at.elapsed() > UNUSED {
                    let f = Fault::new("Unused", "nobody typed for an hour, so the terminal was closed");
                    return Ok(s.send(over(&f)).await?);
                }
                s.send(m?).await?;
            }
        }
    }
}
