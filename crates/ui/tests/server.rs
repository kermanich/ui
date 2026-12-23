//! The console over real sockets, with a core made for the test and real Git repositories.
mod fake;
use fake::{Core, brief, git};
use futures_util::{SinkExt, StreamExt};
use kermanich_proto::cluster::{GrantView, Role};
use kermanich_ui::{Console, config, web};
use serde_json::{Value as Json, json};
use std::{
    path::PathBuf,
    sync::{Arc, atomic::*},
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
};
use tokio_tungstenite::{
    WebSocketStream, client_async,
    tungstenite::{Message, client::IntoClientRequest},
};

struct World {
    core: Arc<Core>,
    console: Arc<Console>,
    port: u16,
    dir: PathBuf,
    serving: tokio::task::JoinHandle<()>,
}
async fn world(name: &str, more: &str) -> World {
    let dir = std::env::temp_dir().join(format!("kerm-ui-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let core = Arc::new(Core::default());
    *core.plan_hash.lock().unwrap() = "h1".into();
    core.objects.lock().unwrap().push(brief(1, "/shop", "Service", "<b>shop</b>".into()));
    let serving = core.start(&dir.join("client.sock"));
    let c = config::read("ui.yaml", more.replace("DIR", &dir.to_string_lossy()).as_bytes()).unwrap();
    let console = Console::new(c, dir.join("client.sock"), dir.join("data"));
    tokio::spawn(console.live.clone().run());
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = l.local_addr().unwrap().port();
    tokio::spawn(web::serve(console.clone(), l));
    World { core, console, port, dir, serving }
}
impl World {
    async fn raw(&self, request: &str, body: &[u8]) -> (u16, String, String) {
        let mut s = TcpStream::connect(("127.0.0.1", self.port)).await.unwrap();
        // The server may refuse before it has read everything.
        let _ = s.write_all(request.replace('\n', "\r\n").as_bytes()).await;
        let _ = s.write_all(body).await;
        let mut b = vec![];
        let _ = tokio::time::timeout(Duration::from_secs(10), s.read_to_end(&mut b)).await;
        let t = String::from_utf8_lossy(&b).into_owned();
        let (head, body) = t.split_once("\r\n\r\n").unwrap_or((&t, ""));
        let code = head.split(' ').nth(1).and_then(|c| c.parse().ok()).unwrap_or(0);
        (code, head.to_lowercase(), body.to_owned())
    }
    async fn post(&self, what: &str, token: &str, extra: &str, body: &str) -> (u16, Json) {
        let p = self.port;
        let h = format!(
            "POST /api/{what} HTTP/1.1\nHost: 127.0.0.1:{p}\nOrigin: http://127.0.0.1:{p}\nContent-Type: application/json\n\
             Authorization: Bearer {token}\nConnection: close\nContent-Length: {}\n{extra}\n",
            body.len()
        );
        let (code, _, body) = self.raw(&h, body.as_bytes()).await;
        (code, serde_json::from_str(&body).unwrap_or_default())
    }
    async fn ask(&self, what: &str, token: &str, j: Json) -> (u16, Json) {
        self.post(what, token, "", &j.to_string()).await
    }
    async fn sign_in(&self, who: &str) -> String {
        let (code, j) = self.ask("login", "", json!({"code": self.console.sessions.code(who)})).await;
        assert_eq!((code, j["person"].as_str()), (200, Some(who)));
        j["token"].as_str().unwrap().to_owned()
    }
    async fn socket(&self, what: &str, origin: &str) -> Result<WebSocketStream<TcpStream>, u16> {
        let mut r = format!("ws://127.0.0.1:{}/ws/{what}", self.port).into_client_request().unwrap();
        if !origin.is_empty() {
            r.headers_mut().insert("origin", origin.parse().unwrap());
        }
        let s = TcpStream::connect(("127.0.0.1", self.port)).await.unwrap();
        match client_async(r, s).await {
            Ok((s, _)) => Ok(s),
            Err(tokio_tungstenite::tungstenite::Error::Http(r)) => Err(r.status().as_u16()),
            Err(e) => panic!("{e}"),
        }
    }
    async fn open(&self, what: &str, first: Json) -> WebSocketStream<TcpStream> {
        let mut s = self.socket(what, &format!("http://127.0.0.1:{}", self.port)).await.unwrap();
        s.send(Message::Text(first.to_string().into())).await.unwrap();
        s
    }
}
async fn until(what: &str, f: impl Fn() -> bool) {
    for _ in 0..200 {
        if f() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    panic!("never: {what}");
}
async fn text(s: &mut WebSocketStream<TcpStream>) -> Json {
    loop {
        match tokio::time::timeout(Duration::from_secs(5), s.next()).await.expect("no message") {
            Some(Ok(Message::Text(t))) => return serde_json::from_str(&t).unwrap(),
            Some(Ok(Message::Close(c))) => return json!({"closed": c.map(|c| u16::from(c.code))}),
            Some(Ok(_)) => {}
            _ => return json!({"closed": 0}),
        }
    }
}

#[tokio::test]
async fn who_is_kept_out() {
    let w = world("doors", "names: [ui.example.com]").await;
    let token = w.sign_in("alice").await;
    let p = w.port;
    let get = |host: &str| format!("GET / HTTP/1.1\nHost: {host}\nConnection: close\n\n");
    // A name that somebody else let point to 127.0.0.1.
    for host in [
        "evil.example",
        &format!("evil.example:{p}"),
        "",
        "127.0.0.1.evil.example",
        "localhost.",
        "localhost:x",
    ] {
        assert_eq!(w.raw(&get(host), b"").await.0, 403, "{host:?}");
    }
    for host in
        [format!("127.0.0.1:{p}"), format!("localhost:{p}"), "[::1]:80".into(), "ui.example.com".into()]
    {
        let (code, head, body) = w.raw(&get(&host), b"").await;
        assert_eq!(code, 200, "{host}");
        let nonce = head.split("'nonce-").nth(1).unwrap().split('\'').next().unwrap();
        assert!(body.to_lowercase().contains(nonce) && !body.contains("@NONCE@"));
        assert!(head.contains("script-src 'self';") && head.contains("frame-ancestors 'none'"));
        assert!(head.contains("x-frame-options: deny") && !head.contains("access-control-allow"));
    }
    let post = |origin: &str, more: &str| {
        format!(
            "POST /api/sync HTTP/1.1\nHost: 127.0.0.1:{p}\n{origin}Content-Type: application/json\n{more}\
             Authorization: Bearer {token}\nConnection: close\nContent-Length: 2\n\n"
        )
    };
    let ours = format!("Origin: http://127.0.0.1:{p}\n");
    assert_eq!(w.raw(&post(&ours, ""), b"{}").await.0, 200);
    // Another page, another program on another port of this machine, a sandboxed frame, none at all.
    for o in ["Origin: http://evil.example\n", "Origin: http://127.0.0.1:1\n", "Origin: null\n", ""] {
        assert_eq!(w.raw(&post(o, ""), b"{}").await.0, 403, "{o:?}");
    }
    assert_eq!(w.raw(&post(&ours, "Sec-Fetch-Site: same-site\n"), b"{}").await.0, 403);
    let form = post(&ours, "").replace("application/json", "text/plain");
    assert_eq!(w.raw(&form, b"{}").await.0, 415);
    // WebSockets know no same-origin policy: the server has to look.
    for o in ["http://evil.example", "", "http://127.0.0.1:1"] {
        assert_eq!(w.socket("terminal", o).await.err(), Some(403), "{o:?}");
    }
    // Without a session.
    for token in ["", "x", &token[1..]] {
        assert_eq!(w.ask("session", token, json!({})).await.0, 401);
        let mut s = w.open("terminal", json!({"token": token, "command": ["sh"]})).await;
        assert_eq!(text(&mut s).await["closed"], 4001);
    }
    assert_eq!(w.ask("login", "", json!({"code": "guess"})).await.0, 401);
    // A new link in a browser that is signed in as somebody else.
    let old = w.sign_in("alice").await;
    let (code, j) = w.ask("login", &old, json!({"code": w.console.sessions.code("bob")})).await;
    assert_eq!((code, &j["person"]), (200, &json!("bob")), "{j}");
    assert_eq!(*w.core.done.lock().unwrap(), ["alice: sync"]);

    // Too much of anything.
    assert_eq!(w.post("sync", &token, "", &format!("{{\"a\":\"{}\"}}", "x".repeat(200 << 10))).await.0, 413);
    assert_eq!(w.post("sync", &token, "", "{").await.0, 400);
    let long = format!("X: {}\n", "x".repeat(400 << 10));
    assert!(w.post("sync", &token, &long, "{}").await.0 != 200);
    let mut s = w.open("live", json!({"token": token})).await;
    let _ = s.send(Message::Text("x".repeat(300 << 10).into())).await;
    while !text(&mut s).await["closed"].is_number() {}
    for path in ["/../Cargo.toml", "/js/../../src/main.rs", "/js/%2e%2e/x", "/vendor/", "/api/session"] {
        let r = format!("GET {path} HTTP/1.1\nHost: localhost\nConnection: close\n\n");
        assert!([404, 405].contains(&w.raw(&r, b"").await.0), "{path}");
    }
    // Signed out means now, also for what is open.
    let mut s = w.open("terminal", json!({"token": token, "command": ["sh"], "rows": 24, "cols": 80})).await;
    until("a terminal", || w.core.terminals.load(Ordering::SeqCst) == 1).await;
    assert_eq!(w.ask("logout", &token, json!({})).await.0, 200);
    assert_eq!(text(&mut s).await["closed"], 4001);
    until("no terminal", || w.core.terminals.load(Ordering::SeqCst) == 0).await;
    assert_eq!(w.ask("session", &token, json!({})).await.0, 401);
}

#[tokio::test]
async fn a_loss_needs_a_signature_for_what_was_shown() {
    let w = world("loss", "").await;
    let token = w.sign_in("alice").await;
    assert_eq!(w.ask("allow", &token, json!({"id": "op-1", "planHash": "h1"})).await.0, 404);
    let (code, j) = w.ask("approval", &token, json!({"id": "op-1"})).await;
    assert_eq!((code, j["lost"][0]["object"].as_str()), (200, Some("Volume/uploads in /shop")));
    let approve = |content: &str, signature: &str| json!({"content": content, "signature": signature});
    let content = j["content"].as_str().unwrap().to_owned();
    assert_ne!(w.ask("approve", &token, approve("***", "signed")).await.0, 200);
    assert_ne!(w.ask("approve", &token, approve(&content, "wrong")).await.0, 200);
    assert!(w.core.done.lock().unwrap().is_empty());
    assert_eq!(w.ask("approve", &token, approve(&content, "signed")).await.0, 200);
    assert_eq!(*w.core.done.lock().unwrap(), ["alice: approve op-1"]);
    assert_eq!(w.ask("answer", &token, json!({"id": "q-1", "choice": "keep"})).await.0, 200);
    assert_eq!(w.core.done.lock().unwrap().last().unwrap(), "alice: answer q-1 keep");
    // A secret goes in and does not come back.
    let q = json!({"ns": "/shop", "label": "Secret/key", "keys": {"value": "hunter2-hunter2"}});
    let (code, j) = w.ask("secret", &token, q).await;
    assert!(code == 200 && !j.to_string().contains("hunter2"));
}

#[tokio::test]
async fn pages_of_rollouts_machines_and_clouds() {
    use kermanich_proto::cluster::{GrantView, Role};
    let w = world("pages", "").await;
    let token = w.sign_in("alice").await;
    let at = json!({"ns": "/shop", "label": "Service/shop"});
    let reads = ["rollouts", "versions", "workflows", "operations", "approvers", "nodes", "members", "cloud"];
    for what in reads.into_iter().chain(["network", "rights", "pulls", "alerts"]) {
        assert_eq!(w.ask(what, "", at.clone()).await.0, 401, "{what} without a session");
        assert_eq!(w.ask(what, &token, at.clone()).await.0, 200, "{what}");
    }
    assert!(w.core.done.lock().unwrap().is_empty(), "reading carries no name and changes nothing");

    // A number that is not known stays unknown, and text stays text.
    let (_, r) = w.ask("rollouts", &token, at.clone()).await;
    let new = &r[0]["versions"][0]["checks"];
    assert_eq!((&new[0]["answer"]["value"], &new[2]["answer"]["value"]), (&json!(2100), &Json::Null));
    assert_eq!(r[0]["says"], fake::pages::X);
    // Numbers of members are larger than a browser can count.
    let (_, m) = w.ask("members", &token, json!({})).await;
    assert_eq!(m[0]["id"], u64::MAX.to_string());

    // Whatever changes something carries the name of the person.
    let with = |more: Json| {
        let mut j = at.clone();
        j.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        j
    };
    let node = |more: Json| {
        with(json!({"name": "n4", "reason": "new disk", "hours": 2, "boot": "b1"})).as_object().map(|o| {
            let mut o = o.clone();
            o.extend(more.as_object().unwrap().clone());
            Json::from(o)
        })
    };
    let changes = [
        (
            "claim",
            with(json!({"kind": "Freeze", "hours": 1, "reason": "sale"})),
            "claim Service/shop Freeze 0 3600000 sale",
        ),
        ("rollout", with(json!({"order": "skip", "reason": "known"})), "rollout Service/shop Skip known"),
        ("cancel", json!({"id": "op-1"}), "cancel op-1"),
        ("start", json!({"ns": "/shop", "label": "release", "inputs": {"a": "b"}}), "start release"),
        ("node-drain", node(json!({})).unwrap(), "drain n4 7200000 new disk"),
        ("node-dead", node(json!({})).unwrap(), "dead n4 b1 new disk"),
        ("node-accept", node(json!({"fingerprint": "SHA256:1"})).unwrap(), "accept n4 SHA256:1"),
        ("node-add", node(json!({})).unwrap(), "token for n4"),
        ("cloud-doctor", json!({}), "doctor"),
        ("alert-test", json!({}), "alert test"),
        ("alert-quiet", json!({"hours": 2, "reason": "known"}), "quiet all 7200000 known"),
        ("alert-quiet", json!({"name": "machine:n4", "reason": ""}), "quiet machine:n4 0"),
    ];
    for (what, body, want) in changes {
        assert_eq!(w.ask(what, "", body.clone()).await.0, 401, "{what} without a session");
        let (code, j) = w.ask(what, &token, body).await;
        assert_eq!(code, 200, "{what}: {j}");
        let last = w.core.done.lock().unwrap().last().cloned().unwrap_or_default();
        assert!(last.starts_with(&format!("alice: {want}")), "{what}: {last}");
    }
    // Half an order is none.
    let n = w.core.done.lock().unwrap().len();
    for (what, body) in [
        ("rollout", with(json!({"order": "skip", "reason": " "}))),
        ("rollout", with(json!({"order": "other", "reason": "x"}))),
        ("claim", with(json!({"kind": "Freeze"}))),
        ("claim", with(json!({"kind": "Freeze", "hours": -1}))),
        ("claim", with(json!({"kind": "Nothing", "hours": 1}))),
        ("node-drain", json!({"name": "n4"})),
        ("node-dead", json!({"name": "n4"})),
        ("node-accept", json!({"name": "n4"})),
        ("alert-quiet", json!({"hours": -1, "reason": "x"})),
    ] {
        assert_ne!(w.ask(what, &token, body.clone()).await.0, 200, "{what} {body}");
    }
    assert_eq!(w.core.done.lock().unwrap().len(), n);

    // Roles: without any, everybody may do everything. With some, only one's own count.
    assert_eq!(w.ask("rights", &token, json!({})).await.1["open"], true);
    let grant = |person: &str, role| GrantView {
        person: person.into(),
        namespace: "/shop".into(),
        role,
        by: "root".into(),
        since: 1,
    };
    *w.core.grants.lock().unwrap() = vec![grant("bob", Role::Owner), grant("alice", Role::Viewer)];
    let (_, r) = w.ask("rights", &token, json!({})).await;
    assert_eq!((&r["open"], r["grants"].as_array().unwrap().len()), (&json!(false), 1));
    assert_eq!(r["grants"][0]["role"], "viewer");
}

#[tokio::test]
async fn logs_and_names_arrive_as_text_in_json() {
    let w = world("logs", "").await;
    let token = w.sign_in("alice").await;
    let mut s = w.open("logs", json!({"token": token, "ns": "/shop", "label": "Service/shop"})).await;
    let j = text(&mut s).await;
    let t = j["lines"][0][2].as_str().unwrap();
    assert!(t.starts_with("<img src=x onerror=alert(1)>\u{1b}]0;") && t.contains('\u{fffd}'));
    assert_eq!(text(&mut s).await["end"], json!({"code": 3, "why": "</script>", "fix": ""}));
    let mut s = w.open("live", json!({"token": token})).await;
    loop {
        let j = text(&mut s).await;
        if j["t"] == "objects" {
            assert_eq!(j["objects"][0]["name"], "<b>shop</b>");
            break;
        }
    }
}

#[tokio::test]
async fn pictures_stay_when_the_core_goes() {
    let w = world("away", "").await;
    let token = w.sign_in("alice").await;
    let mut s = w.open("live", json!({"token": token})).await;
    while text(&mut s).await["t"] != "objects" {}
    w.serving.abort();
    let _ = std::fs::remove_file(w.dir.join("client.sock"));
    w.core.objects.lock().unwrap()[0].restarts = 9;
    // Open questions end only when the core's program ends, so this one is told to go away.
    let again = w.console.live.clone();
    let mut late = w.open("live", json!({"token": token})).await;
    let j = text(&mut late).await;
    assert_eq!((j["t"].as_str(), j["known"].as_bool()), (Some("core"), Some(true)));
    assert!(again.ask(&kermanich_proto::client::Request::Status).await.is_err());
    let (code, j) = w.ask("usage", &token, json!({})).await;
    assert_eq!((code, j["code"].as_str()), (503, Some("Unreachable")));
}

#[tokio::test]
async fn a_core_that_hangs_is_not_called_well() {
    let w = world("hangs", "").await;
    let token = w.sign_in("alice").await;
    let mut s = w.open("live", json!({"token": token})).await;
    let mut until_up = async |up: bool| {
        loop {
            let Message::Text(t) = s.next().await.unwrap().unwrap() else { continue };
            let j: Json = serde_json::from_str(&t).unwrap();
            if j["t"] == "core" && j["up"] == up {
                return j;
            }
        }
    };
    let long = Duration::from_secs(40);
    tokio::time::timeout(long, until_up(true)).await.unwrap();
    w.core.hangs.store(true, Ordering::SeqCst);
    let j = tokio::time::timeout(long, until_up(false)).await.expect("it is noticed");
    assert_eq!(j["why"]["code"], "Silent");
    w.core.hangs.store(false, Ordering::SeqCst);
    tokio::time::timeout(long, until_up(true)).await.expect("it comes back");
}

#[tokio::test]
async fn a_terminal_ends_with_its_browser_and_waits_for_a_slow_one() {
    let w = world("terminal", "").await;
    let token = w.sign_in("bob").await;
    let first = json!({"token": token, "ns": "/shop", "label": "Service/shop", "command": ["sh"], "rows": 30, "cols": 100});
    let open = || w.core.terminals.load(Ordering::SeqCst);
    let mut s = w.open("terminal", first.clone()).await;
    s.send(Message::Binary(b"ls\r".to_vec().into())).await.unwrap();
    loop {
        match s.next().await.unwrap().unwrap() {
            Message::Binary(b) => break assert_eq!(b.as_ref(), b"ls\r"),
            m => assert!(m.is_ping()),
        }
    }
    s.send(Message::Text(json!({"rows": 50, "cols": 120}).to_string().into())).await.unwrap();
    s.send(Message::Text(json!({"rows": 70000, "cols": -1}).to_string().into())).await.unwrap();
    until("the new size", || w.core.sizes.lock().unwrap().len() == 2).await;
    assert_eq!(*w.core.sizes.lock().unwrap(), [(30, 100), (50, 120)]);
    assert_eq!(open(), 1);
    // Without a goodbye, as when a laptop is shut or a tab crashes.
    drop(s);
    until("the end of the command", || open() == 0).await;
    assert_eq!(*w.core.done.lock().unwrap(), ["bob: exec"]);

    // A browser that confirms nothing gets no more than the window.
    let mut s = w.open("terminal", first).await;
    s.send(Message::Binary(b"flood".to_vec().into())).await.unwrap();
    tokio::time::sleep(Duration::from_secs(1)).await;
    let sent = || w.core.typed.lock().unwrap().iter().filter(|b| **b == b'.').count();
    let before = sent();
    assert!(before < 200, "{before} parts of 32 KiB");
    let mut got = 0;
    while got < 1 << 20 {
        got += s.next().await.unwrap().unwrap().into_data().len();
    }
    s.send(Message::Text(json!({"took": got}).to_string().into())).await.unwrap();
    // Confirmed, so as much comes again, and then no more.
    while got < 2 << 20 {
        got += s.next().await.unwrap().unwrap().into_data().len();
    }
    let quiet = async {
        while got < 3 << 20 {
            got += s.next().await.unwrap().unwrap().into_data().len();
        }
    };
    assert!(tokio::time::timeout(Duration::from_millis(500), quiet).await.is_err());
    drop(s);
    until("the end of the flood", || open() == 0).await;
}

// ---- commits ----

const PACKAGE: &str = "# The shop itself.\nkind: Service\nname: shop\nspec:\n  copies: 3   # enough for a Monday\n  pod:\n    containers:\n      main:\n        image: x/shop@sha256:1\n";
async fn repository(name: &str, direct: bool) -> (World, String, String) {
    let w = world(
        name,
        &format!(
            "people: {{alice: {{name: Alice A, email: alice@example.com}}}}\n\
             commits:\n  - {{repository: \"file://DIR/shop.git\", folders: [targets, packages], direct: {direct}}}\n"
        ),
    )
    .await;
    let (bare, work) = (w.dir.join("shop.git"), w.dir.join("work"));
    git(&w.dir, &["init", "-q", "--bare", "-b", "main", "shop.git"]);
    git(&w.dir, &["init", "-q", "-b", "main", "work"]);
    for (k, v) in [("user.name", "t"), ("user.email", "t@example.invalid"), ("commit.gpgsign", "false")] {
        git(&work, &["config", k, v]);
    }
    for d in ["targets/dev", "targets/prod", "packages/shop"] {
        std::fs::create_dir_all(work.join(d)).unwrap();
    }
    std::fs::write(work.join("packages/shop/shop.yaml"), PACKAGE).unwrap();
    std::fs::write(work.join("targets/dev/target.yaml"), "kind: Target\nname: dev\n").unwrap();
    std::fs::write(work.join("targets/prod/target.yaml"), "kind: Target\nname: prod\n").unwrap();
    git(&work, &["remote", "add", "origin", &bare.to_string_lossy()]);
    push(&w, "First");
    *w.core.repository.lock().unwrap() = bare;
    let head = git(&work, &["rev-parse", "HEAD"]);
    let token = w.sign_in("alice").await;
    (w, head, token)
}
fn push(w: &World, subject: &str) {
    let work = w.dir.join("work");
    git(&work, &["add", "-A"]);
    git(&work, &["commit", "-qm", subject]);
    git(&work, &["push", "-q", "origin", "main"]);
}
fn bare(w: &World, args: &[&str]) -> String {
    git(&w.dir.join("shop.git"), args)
}
fn body(w: &World, base: &str, changes: Json) -> Json {
    json!({"repository": format!("file://{}/shop.git", w.dir.display()), "folder": "targets/dev", "base": base,
        "changes": changes, "message": "More copies\n\nFor the winter."})
}
/// Looks at the plan, as a person does, and then commits.
async fn commit(w: &World, token: &str, mut b: Json, direct: bool) -> (u16, Json) {
    let (code, p) = w.ask("plan", token, b.clone()).await;
    if code != 200 {
        return (code, p);
    }
    let of = |x: &Json| (x["target"].as_str().unwrap().to_owned(), x["plan"]["hash"].clone());
    b["plans"] = p["plans"].as_array().unwrap().iter().map(of).collect::<serde_json::Map<_, _>>().into();
    b["direct"] = direct.into();
    w.ask("commit", token, b).await
}
const FILE: &str = "packages/shop/shop.yaml";

/// Another number in the package would be the same for every target.
#[tokio::test]
async fn a_parameter_is_not_written_over() {
    let (w, head, token) = repository("parameter", true).await;
    let head_of = "parameters: {copies: {type: number, default: 3}}\n";
    let shop = PACKAGE.replace("copies: 3", "copies: \"{copies}\"");
    let target = "target: 01k9x3m7q2v8r4t6w0y1z5abcd\ninstallation: home\nnamespace: /shop\npackages: [{from: packages/shop}]\n";
    let files = json!({FILE: shop, "packages/shop/package.yaml": head_of, "targets/dev/target.yaml": target});
    let mut q = body(&w, &head, files);
    q["label"] = "Service/shop".into();
    let (code, f) = w.ask("form", &token, q.clone()).await;
    assert_eq!((code, &f["spec"]["copies"]), (200, &json!(3)), "{f}");
    assert_eq!(f["places"]["spec.copies"][2], ", copies set in packages/shop/package.yaml:1");
    (q["path"], q["value"]) = (json!(["spec", "copies"]), json!(5));
    let (code, e) = w.ask("edit", &token, q.clone()).await;
    assert!(code >= 400 && e.to_string().contains("the parameter `copies` of packages/shop"), "{e}");
    q["own"] = true.into();
    let (code, e) = w.ask("edit", &token, q).await;
    assert!(code == 200 && e["file"].as_str().unwrap().starts_with("targets/dev/"), "{e}");
}

#[tokio::test]
async fn a_field_becomes_a_commit() {
    let (w, head, token) = repository("commit", true).await;
    let mut q = body(&w, &head, json!({}));
    (q["label"], q["path"], q["value"]) = ("Service/shop".into(), json!(["spec", "copies"]), json!(5));
    let (code, e) = w.ask("edit", &token, q).await;
    assert_eq!((code, e["file"].as_str()), (200, Some(FILE)), "{e}");
    assert_eq!(e["text"].as_str().unwrap(), PACKAGE.replace("copies: 3", "copies: 5"));
    let (code, r) = commit(&w, &token, body(&w, &head, json!({FILE: e["text"]})), true).await;
    assert_eq!((code, r["branch"].as_str()), (200, Some("main")), "{r}");
    let id = r["commit"].as_str().unwrap();
    assert_eq!(bare(&w, &["rev-parse", "main"]), id);
    assert_eq!(bare(&w, &["rev-parse", "main~1"]), head);
    assert_eq!(
        bare(&w, &["log", "-1", "--format=%an <%ae>|%cn|%s", "main"]),
        "Alice A <alice@example.com>|kermanich console|More copies"
    );
    assert!(bare(&w, &["log", "-1", "--format=%b", "main"]).contains("Kermanich-Plan: targets/dev "));
    let diff = bare(&w, &["diff", "--numstat", "main~1", "main"]);
    assert_eq!(diff, format!("1\t1\t{FILE}"));
    until("a look at Git", || w.core.done.lock().unwrap().iter().any(|d| d == "alice: sync")).await;

    // And back again.
    let mut q = body(&w, "", json!({}));
    q["commit"] = id.into();
    let (code, r) = w.ask("revert", &token, q).await;
    assert_eq!((code, r["changes"][FILE].as_str()), (200, Some(PACKAGE)), "{r}");
    let (code, _) = commit(&w, &token, body(&w, id, r["changes"].clone()), true).await;
    assert_eq!(code, 200);
    assert_eq!(bare(&w, &["show", &format!("main:{FILE}")]) + "\n", PACKAGE);
}

/// Alice gets exactly these roles. Bob has one as well, so that roles count at all.
fn roles(w: &World, of_alice: &[(&str, Role)]) {
    let one = |person: &str, namespace: &str, role| GrantView {
        person: person.into(),
        namespace: namespace.into(),
        role,
        by: "root".into(),
        since: 0,
    };
    let mut all = vec![one("bob", "/", Role::Owner)];
    all.extend(of_alice.iter().map(|(n, r)| one("alice", n, *r)));
    *w.core.grants.lock().unwrap() = all;
}
#[tokio::test]
async fn nobody_commits_without_the_role() {
    let (w, head, token) = repository("roles", true).await;
    const MINE: &str = "targets/dev/new.yaml";
    const CONFIG: &str = "kind: Config\nname: a\n";
    let refused = async |what: &str, changes: Json| {
        let b = body(&w, &head, changes);
        let (code, r) = commit(&w, &token, b, true).await;
        assert_eq!((code, r["code"].as_str()), (403, Some("NotAllowed")), "{what}: {r}");
        assert_eq!(bare(&w, &["rev-parse", "main"]), head, "{what}");
    };
    roles(&w, &[]);
    refused("no role", json!({MINE: CONFIG})).await;
    roles(&w, &[("/shop", Role::Viewer), ("/ops", Role::Owner)]);
    refused("may only look", json!({MINE: CONFIG})).await;
    refused("may only look, and deletes", json!({FILE: null})).await;
    // The target was in /shop before, whatever the change makes of it.
    let moved = "kind: Target\nname: dev\nnamespace: /ops\n";
    refused("takes a target over", json!({"targets/dev/target.yaml": moved})).await;

    roles(&w, &[("/shop", Role::Developer)]);
    refused("moves its target elsewhere", json!({"targets/dev/target.yaml": moved})).await;
    let inner = "targets/dev/inner/target.yaml";
    refused("a new target inside its own", json!({inner: moved, MINE: CONFIG})).await;
    refused("the target of another installation", json!({FILE: PACKAGE.replace("3", "4")})).await;

    // And what the role allows goes through, so the refusals above say something.
    let (code, r) = commit(&w, &token, body(&w, &head, json!({MINE: CONFIG})), true).await;
    assert_eq!(code, 200, "{r}");
    assert_eq!(bare(&w, &["rev-parse", "main"]), r["commit"].as_str().unwrap());
}
#[tokio::test]
async fn nobody_commits_when_the_core_does_not_say_yes() {
    let (w, head, token) = repository("unsure", true).await;
    let changes = json!({FILE: PACKAGE.replace("3", "4")});
    w.core.unsure.store(true, Ordering::SeqCst);
    let (code, r) = commit(&w, &token, body(&w, &head, changes.clone()), true).await;
    assert_eq!((code, r["code"].as_str()), (503, Some("Unreachable")), "{r}");
    assert_eq!(bare(&w, &["rev-parse", "main"]), head);
    w.core.unsure.store(false, Ordering::SeqCst);
    assert_eq!(commit(&w, &token, body(&w, &head, changes), true).await.0, 200);
}

#[tokio::test]
async fn a_new_branch_is_the_rule() {
    let (w, head, token) = repository("branch", false).await;
    let b = body(
        &w,
        &head,
        json!({FILE: PACKAGE.replace("3", "4"), "targets/dev/new.yaml": "kind: Config\nname: a\n"}),
    );
    let (code, r) = commit(&w, &token, b.clone(), true).await;
    assert_eq!((code, r["code"].as_str()), (403, Some("NotAllowed")));
    let (code, r) = commit(&w, &token, b, false).await;
    assert_eq!(code, 200, "{r}");
    let branch = r["branch"].as_str().unwrap();
    assert!(branch.starts_with("kermanich/alice/more-copies-"), "{branch}");
    assert_eq!(bare(&w, &["rev-parse", "main"]), head);
    assert_eq!(bare(&w, &["rev-parse", branch]), r["commit"].as_str().unwrap());
    assert!(w.core.done.lock().unwrap().is_empty());
}

#[tokio::test]
async fn nothing_is_written_over_somebody_else() {
    let (w, head, token) = repository("race", true).await;
    let other = w.sign_in("bob").await;
    let b = |n: &str| body(&w, &head, json!({FILE: PACKAGE.replace('3', n)}));
    // Two people at once: one wins, the other looks again.
    let (x, y) = tokio::join!(commit(&w, &token, b("4"), true), commit(&w, &other, b("5"), true));
    let codes = [x.0, y.0];
    assert!(codes.contains(&200) && codes.contains(&409), "{x:?} {y:?}");
    let lost = if x.0 == 409 { x.1 } else { y.1 };
    assert_eq!(lost["code"], "BranchMoved");
    assert_eq!(bare(&w, &["rev-list", "--count", "main"]), "2");

    // The installation changed after the look: another plan, so another look.
    let head = bare(&w, &["rev-parse", "main"]);
    let mut q = body(&w, &head, json!({FILE: PACKAGE.replace('3', "6")}));
    let (_, p) = w.ask("plan", &token, q.clone()).await;
    q["plans"] = json!({"targets/dev": p["plans"][0]["plan"]["hash"]});
    q["direct"] = true.into();
    w.core.salt.store(1, Ordering::SeqCst);
    let (code, r) = w.ask("commit", &token, q).await;
    assert_eq!((code, r["code"].as_str()), (409, Some("PlanChanged")));
    assert_eq!(bare(&w, &["rev-parse", "main"]), head);
}

#[tokio::test]
async fn a_server_that_says_no_is_obeyed() {
    use std::os::unix::fs::PermissionsExt;
    let (w, head, token) = repository("hook", true).await;
    let hook = w.dir.join("shop.git/hooks/pre-receive");
    std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
    std::fs::write(&hook, "#!/bin/sh\necho 'main is protected' >&2\nexit 1\n").unwrap();
    std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
    let (code, r) = commit(&w, &token, body(&w, &head, json!({FILE: PACKAGE.replace('3', "4")})), true).await;
    assert_eq!((code, r["code"].as_str()), (422, Some("PushRefused")), "{r}");
    assert!(r["fix"].as_str().unwrap().contains("main is protected"), "{r}");
    assert_eq!(bare(&w, &["rev-parse", "main"]), head);
}

#[tokio::test]
async fn drafts_that_are_refused() {
    let (w, head, token) = repository("refused", true).await;
    let work = w.dir.join("work");
    std::os::unix::fs::symlink("/etc/passwd", work.join("targets/dev/link.yaml")).unwrap();
    std::fs::create_dir_all(work.join("other")).unwrap();
    std::os::unix::fs::symlink("../../other", work.join("targets/dev/far")).unwrap();
    push(&w, "Links");
    let head = {
        let _ = head;
        git(&work, &["rev-parse", "HEAD"])
    };
    let token_of_gitlab = format!("{}{}", "glpat-", "a".repeat(20));
    let code = |r: &Json| r["code"].as_str().unwrap_or_default().to_owned();
    for (path, text, want) in [
        ("../x.yaml", "a: 1\n", "BadPath"),
        ("targets/dev/../../x.yaml", "a: 1\n", "BadPath"),
        (".git/x.yaml", "a: 1\n", "BadPath"),
        ("other/x.yaml", "a: 1\n", "NotTrusted"),
        ("targets/prod/x.yaml", "a: 1\n", "NotTrusted"),
        ("targets/dev/link.yaml", "a: 1\n", "BadPath"),
        ("targets/dev/far/x.yaml", "a: 1\n", "BadPath"),
        ("targets/dev/k.yaml", &format!("a: {token_of_gitlab}\n"), "LooksLikeASecret"),
        (FILE, PACKAGE, "NoChange"),
        (FILE, "kind: [\n", "Broken"),
    ] {
        let (_, r) = commit(&w, &token, body(&w, &head, json!({path: text})), true).await;
        assert_eq!(code(&r), want, "{path}: {r}");
        assert!(!r.to_string().contains(&token_of_gitlab));
    }
    let large = "#".repeat((1 << 20) + 1);
    assert_eq!(code(&w.ask("plan", &token, body(&w, &head, json!({FILE: large}))).await.1), "TooLarge");
    let many: serde_json::Map<_, _> =
        (0..21).map(|i| (format!("targets/dev/{i}.yaml"), "a: 1".into())).collect();
    assert_eq!(code(&w.ask("plan", &token, body(&w, &head, many.into())).await.1), "TooLarge");
    let mut silent = body(&w, &head, json!({FILE: PACKAGE.replace('3', "4")}));
    silent["message"] = " \n".into();
    assert_eq!(code(&commit(&w, &token, silent, true).await.1), "NoMessage");
    assert_eq!(bare(&w, &["rev-parse", "main"]), head);
    // A repository that nobody configured.
    let mut foreign = body(&w, &head, json!({FILE: PACKAGE.replace('3', "4")}));
    foreign["repository"] = "file:///elsewhere.git".into();
    assert_eq!(code(&commit(&w, &token, foreign, true).await.1), "NotAllowed");
}

#[tokio::test]
async fn people_of_the_provider_come_in_and_go_out() {
    let w = world("signin", "").await;
    let watch = tokio::spawn(kermanich_ui::signin::watch(w.console.clone()));
    let host = format!("127.0.0.1:{}", w.port);
    let ok = |(code, j): (u16, Json)| {
        assert_eq!(code, 200, "{j}");
        j
    };
    // Without a provider there is only the other way.
    assert_eq!(ok(w.ask("signin", "", json!({})).await)["issuer"], Json::Null);
    *w.core.provider.lock().unwrap() = format!("http://{host}");
    assert_eq!(ok(w.ask("signin", "", json!({})).await)["console"], format!("http://{host}"));
    // Where the provider sends the browser there is our page, and another page cannot ask for it.
    let page =
        |site: &str| format!("GET /signin?state=x&code=y HTTP/1.1\nHost: {site}\nConnection: close\n\n");
    let (code, head, body) = w.raw(&page(&host), b"").await;
    assert!(code == 200 && head.contains("referrer-policy: no-referrer") && body.contains("/js/main.js"));
    assert!(!body.contains("state=x"));
    assert_eq!(w.raw(&page("evil.example"), b"").await.0, 403);

    let word = "w".repeat(64);
    let proof: String =
        sha2::Digest::finalize(sha2::Digest::chain_update(<sha2::Sha256 as sha2::Digest>::new(), &word))
            .iter()
            .map(|b: &u8| format!("{b:02x}"))
            .collect();
    let to =
        ok(w.ask("signin-begin", "", json!({"proof": proof})).await)["address"].as_str().unwrap().to_owned();
    assert!(to.contains(&proof) && !to.contains(&word));
    let back = json!({"state": proof, "code": "c", "proof": word});
    let mut other = back.clone();
    other["proof"] = "mine".into();
    assert_eq!(w.ask("signin-finish", "", other).await.1["code"], "SignInEnded");
    w.core.unknown.store(true, Ordering::SeqCst);
    let j = ok(w.ask("signin-finish", "", back.clone()).await);
    assert_eq!((&j["waits"], &j["token"]), (&json!("BCDF-GHJK"), &Json::Null));
    w.core.unknown.store(false, Ordering::SeqCst);

    let j = ok(w.ask("signin-finish", "", back.clone()).await);
    assert!(!j.to_string().contains("core-"), "the browser never sees the word of the core");
    let a = j["token"].as_str().unwrap().to_owned();
    let s = ok(w.ask("session", &a, json!({})).await);
    assert!(s["sso"] == true && s["person"] == "ann" && s["seconds"].as_u64().unwrap() <= 3600, "{s}");
    // Whatever changes something carries the sign-in, and the core says who that is.
    ok(w.ask("cancel", &a, json!({"id": "op-1"})).await);
    assert_eq!(w.core.done.lock().unwrap().last().unwrap(), "ann (sso): cancel op-1");
    // Only what a role gives, also through a group. That there are no roles opens nothing.
    assert_eq!(ok(w.ask("rights", &a, json!({})).await)["open"], false);
    let (person, namespace, by) = ("group:ops".into(), "/".into(), "root".into());
    *w.core.grants.lock().unwrap() =
        vec![GrantView { person, namespace, role: Role::Operator, by, since: 1 }];
    assert_eq!(ok(w.ask("rights", &a, json!({})).await)["grants"][0]["role"], "operator");

    // Another computer.
    let code = |c: &str| json!({"code": c});
    assert_eq!(ok(w.ask("computer", &a, code("BCDF-GHJK")).await)["name"], "laptop");
    assert_ne!(w.ask("computer", &a, code("x")).await.0, 200);
    assert_eq!(ok(w.ask("computer-allow", &a, code("BCDF-GHJK")).await)["person"], "ann");
    let local = w.sign_in("alice").await;
    assert_eq!(w.ask("computer", &local, code("BCDF-GHJK")).await.0, 403);
    for what in ["computer", "computer-allow"] {
        assert_eq!(w.ask(what, "", code("BCDF-GHJK")).await.0, 401);
    }

    // An owner removes them: the next change is refused, and what only looks ends within seconds.
    let b = ok(w.ask("signin-finish", "", back.clone()).await)["token"].as_str().unwrap().to_owned();
    let mut live = w.open("live", json!({"token": a})).await;
    w.core.signed_in.lock().unwrap().remove(0);
    assert_ne!(w.ask("cancel", &a, json!({"id": "op-1"})).await.0, 200);
    let closed = tokio::time::timeout(Duration::from_secs(8), async {
        loop {
            let j = text(&mut live).await;
            if !j["closed"].is_null() {
                return j;
            }
        }
    });
    assert_eq!(closed.await.unwrap()["closed"], 4001);
    assert_eq!(w.ask("session", &a, json!({})).await.0, 401);
    // The others stay. `kermanich ui --end` of a login with the same name is not theirs.
    w.console.sessions.sign_out(Some("ann"));
    ok(w.ask("session", &b, json!({})).await);
    // Signing out here ends it in the core as well.
    ok(w.ask("logout", &b, json!({})).await);
    for _ in 0..80 {
        if w.core.signed_in.lock().unwrap().is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert!(w.core.signed_in.lock().unwrap().is_empty());
    // A core that is away throws nobody out.
    let c = ok(w.ask("signin-finish", "", back).await)["token"].as_str().unwrap().to_owned();
    w.serving.abort();
    tokio::time::sleep(Duration::from_secs(6)).await;
    ok(w.ask("session", &c, json!({})).await);
    watch.abort();
}
