//! A core that answers what a test wants. It speaks the real protocol on a real socket.
#![allow(dead_code)]
pub mod pages;
use kermanich_model::{Action, Answer, Id, PlanLine, State, Value, definition::Loss};
use kermanich_proto::{
    Fault,
    approval::{Content, Lost},
    client::*,
    look::{Question, Told},
    node::SessionEvent,
    signin,
    wire::{self, Early},
};
use sha2::{Digest, Sha256};
use std::{
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, Mutex, atomic::*},
    time::Duration,
};
use tokio::{net::UnixListener, sync::mpsc};

#[derive(Default)]
pub struct Core {
    pub objects: Mutex<Vec<Brief>>,
    /// Who did what, as `As` said it.
    pub done: Mutex<Vec<String>>,
    pub plan_hash: Mutex<String>,
    pub terminals: AtomicUsize,
    pub typed: Mutex<Vec<u8>>,
    pub sizes: Mutex<Vec<(u16, u16)>>,
    pub repository: Mutex<PathBuf>,
    /// Goes into plans, as if the installation had changed.
    pub salt: AtomicUsize,
    pub plan_lines: AtomicUsize,
    /// Has no answer to whether somebody may deploy.
    pub unsure: std::sync::atomic::AtomicBool,
    /// Takes questions about the status and never answers, as a program that hangs.
    pub hangs: std::sync::atomic::AtomicBool,
    pub grants: Mutex<Vec<kermanich_proto::cluster::GrantView>>,
    /// Address of the console. Empty: there is no sign-in provider.
    pub provider: Mutex<String>,
    /// The provider knows the person at the browser, and the core does not.
    pub unknown: std::sync::atomic::AtomicBool,
    /// Sign-ins that hold.
    pub signed_in: Mutex<Vec<String>>,
}
pub fn git(dir: &Path, args: &[&str]) -> String {
    let o = Command::new("git").arg("-C").arg(dir).args(args).output().expect("git");
    assert!(o.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&o.stderr));
    String::from_utf8_lossy(&o.stdout).trim_end().to_owned()
}
pub fn brief(i: u64, ns: &str, kind: &str, name: String) -> Brief {
    Brief {
        id: Id::from_parts(1, i.into()),
        namespace: ns.into(),
        kind: kind.into(),
        name,
        state: State::Wanted,
        ready: Answer::Yes,
        reason: "Ready".into(),
        text: String::new(),
        since: 1,
        owner: None,
        children: vec![],
        uses: vec![],
        target: None,
        commit: "c".repeat(40),
        version: "v".repeat(16),
        copies: (kind == "Service").then_some((3, 3)),
        restarts: 0,
        created: 1,
        waits: false,
    }
}
fn done(t: &str) -> Result<Reply, Fault> {
    Ok(Reply::Done(t.into()))
}
impl Core {
    pub fn start(self: &Arc<Core>, socket: &Path) -> tokio::task::JoinHandle<()> {
        let _ = std::fs::remove_file(socket);
        let l = UnixListener::bind(socket).unwrap();
        let me = self.clone();
        tokio::spawn(async move {
            let f = move |_, q: Request, e, more| {
                let me = me.clone();
                async move { me.answer(q, e, more).await }
            };
            let _ = wire::serve_talk::<Request, Input, Reply, _, _>(l, f).await;
        })
    }
    fn sign_in(&self, q: signin::Request) -> Result<signin::Reply, Fault> {
        use signin::{Reply, Request, Word};
        let (console, mut all) = (self.provider.lock().unwrap().clone(), self.signed_in.lock().unwrap());
        let has = |w: &Word| all.contains(&w.0);
        let gone = || Fault::new("SignedOut", "this sign-in has ended");
        Ok(match q {
            Request::Offer => {
                Reply::Offer((!console.is_empty()).then(|| ("https://id.example.com".into(), console)))
            }
            // The provider sends the browser back at once.
            Request::Begin { proof } => Reply::Go {
                address: format!("{console}/signin?state={proof}&code=c&iss=https%3A%2F%2Fid.example.com"),
            },
            Request::Finish { state, code, proof, .. } => {
                let hash: String = Sha256::digest(&proof.0).iter().map(|b| format!("{b:02x}")).collect();
                if state != hash || code.0 != "c" {
                    return Err(Fault::new("SignInEnded", "this sign-in began in another browser")
                        .fix("sign in again"));
                }
                if self.unknown.load(Ordering::SeqCst) {
                    return Ok(Reply::Unknown { code: "BCDF-GHJK".into() });
                }
                let session = Word(format!("core-{}", all.len()));
                all.push(session.0.clone());
                let until =
                    std::time::SystemTime::UNIX_EPOCH.elapsed().unwrap().as_millis() as u64 + 3_600_000;
                let groups = vec!["ops".into()];
                Reply::In { session, person: "ann".into(), groups, until, token: Some("kj1.where".into()) }
            }
            Request::Ended { sessions } => {
                Reply::Ended(sessions.iter().enumerate().filter(|(_, w)| !has(w)).map(|x| x.0).collect())
            }
            Request::End { session } => {
                all.retain(|w| *w != session.0);
                Reply::Done
            }
            Request::LookAt { session, code } => match (has(&session), code == "BCDF-GHJK") {
                (false, _) => return Err(gone()),
                (_, false) => return Err(Fault::new("BadCode", "no computer waits with this code")),
                _ => Reply::Computer { name: "laptop".into(), fingerprint: "SHA256:x".into() },
            },
            Request::Allow { session, .. } if has(&session) => {
                Reply::Allowed { person: "ann".into(), until: 1 }
            }
            _ => return Err(gone()),
        })
    }
    /// As `people.rs` of the core decides it.
    fn need_developer(&self, who: &str, namespace: &str) -> Result<(), Fault> {
        let grants = self.grants.lock().unwrap();
        let covers = |n: &str| n == "/" || namespace == n || namespace.starts_with(&format!("{n}/"));
        let fine = |g: &kermanich_proto::cluster::GrantView| {
            g.person == who && covers(&g.namespace) && g.role >= kermanich_proto::cluster::Role::Developer
        };
        if grants.is_empty() || grants.iter().any(fine) {
            return Ok(());
        }
        Err(Fault::new("NotAllowed", format!("{who} needs the role `developer` in {namespace}")))
    }
    fn operation(&self) -> Operation {
        Operation {
            id: "op-1".into(),
            object: "Volume/uploads".into(),
            step: "delete".into(),
            plan_hash: self.plan_hash.lock().unwrap().clone(),
            loses: vec!["all 3 files of the volume uploads, 12 MiB".into()],
            state: "Waits".into(),
            question: String::new(),
            answers: vec![],
            details: Default::default(),
        }
    }
    async fn answer(
        &self,
        q: Request,
        early: Early<Reply>,
        mut more: mpsc::Receiver<Input>,
    ) -> Result<Reply, Fault> {
        let (who, q) = match q {
            Request::As { person, request } => (person, *request),
            Request::AsSignedIn { session, request } => {
                if !self.signed_in.lock().unwrap().contains(&session.0) {
                    return Err(Fault::new("SignedOut", "this sign-in has ended"));
                }
                ("ann (sso)".into(), *request)
            }
            Request::SignIn(q) => return self.sign_in(q).map(Reply::SignIn),
            q => (String::new(), q),
        };
        let note = |t: &str| self.done.lock().unwrap().push(format!("{who}: {t}"));
        match q {
            Request::Watch => {
                let mut last: Vec<Brief> = vec![];
                let mut first = true;
                loop {
                    let all = self.objects.lock().unwrap().clone();
                    let new: Vec<Brief> = if first {
                        all.clone()
                    } else {
                        all.iter().zip(&last).filter(|(a, b)| a != b).map(|x| x.0.clone()).collect()
                    };
                    if first || !new.is_empty() {
                        let parts: Vec<_> = if new.is_empty() {
                            vec![vec![]]
                        } else {
                            new.chunks(500).map(<[_]>::to_vec).collect()
                        };
                        for (i, p) in parts.iter().enumerate() {
                            let c = Changes {
                                revision: 1,
                                restart: first && i == 0,
                                more: i + 1 < parts.len(),
                                objects: p.clone(),
                                gone: vec![],
                            };
                            if !early.send(Reply::Changes(c)).await {
                                return done("");
                            }
                        }
                    }
                    (last, first) = (all, false);
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
            }
            Request::Status if self.hangs.load(Ordering::SeqCst) => {
                while self.hangs.load(Ordering::SeqCst) {
                    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                }
                Err(Fault::new("Late", "too late"))
            }
            Request::Status => {
                let n = self.objects.lock().unwrap().len() as i64;
                let count = Value::map([
                    ("total", Value::Int(n)),
                    ("ready", Value::Int(n)),
                    ("detached", Value::Int(0)),
                ]);
                let none = || Value::List(vec![]);
                Ok(Reply::Status(Value::map([
                    ("installation", Value::text("test")),
                    ("settled", true.into()),
                    ("revision", Value::Int(7)),
                    ("objects", count),
                    ("waits", none()),
                    ("problems", none()),
                    ("sources", none()),
                    ("nodes", none()),
                    ("notes", none()),
                    (
                        "alerts",
                        Value::from_json(&serde_json::json!(pages::alerts().alerts[..2].iter().map(|a| {
                            serde_json::json!({"name": a.name, "text": a.text, "next": a.next, "urgent": a.urgent,
                                "since": a.since})
                        }).collect::<Vec<_>>())),
                    ),
                ])))
            }
            Request::Operation { .. } => Ok(Reply::Operation(Box::new(self.operation()))),
            Request::Approval { id } => Ok(Reply::Approval(
                Content {
                    installation: "i".into(),
                    operation: id,
                    plan_hash: self.plan_hash.lock().unwrap().clone(),
                    lost: vec![Lost {
                        object: Id::from_parts(1, 1),
                        namespace: "/shop".into(),
                        kind: "Volume".into(),
                        name: "uploads".into(),
                        what: "everything on the disk. There will be no backup".into(),
                    }],
                    not_before: 1,
                    not_after: 2,
                }
                .encode(),
            )),
            Request::Approve { content, signature } => {
                let c = Content::decode(&content).unwrap();
                if c.plan_hash != *self.plan_hash.lock().unwrap() || signature != "signed" {
                    return Err(Fault::new("NotApproved", "this signature does not fit"));
                }
                note(&format!("approve {}", c.operation));
                done("permitted")
            }
            Request::Answer { question, choice } => {
                note(&format!("answer {question} {choice}"));
                done("answered")
            }
            Request::SetSecret { name, keys, .. } => {
                note(&format!("secret {name} {}", keys.iter().map(|k| k.0.as_str()).collect::<String>()));
                done("stored")
            }
            Request::Sync { .. } => {
                note("sync");
                done("looked")
            }
            Request::Logs { .. } => {
                let odd = b"<img src=x onerror=alert(1)>\x1b]0;title\x07\x1b[2J\xff\xe2\x80\xae\n".to_vec();
                let _ = early
                    .send(Reply::Session(SessionEvent::Output { error: false, bytes: odd, at: 5 }))
                    .await;
                Ok(Reply::Session(SessionEvent::Ended { exit_code: Some(3), why: "</script>".into() }))
            }
            Request::Exec { terminal, .. } => {
                struct Open<'a>(&'a AtomicUsize);
                impl Drop for Open<'_> {
                    fn drop(&mut self) {
                        self.0.fetch_sub(1, Ordering::SeqCst);
                    }
                }
                note("exec");
                self.sizes.lock().unwrap().extend(terminal.map(|s| (s.rows, s.cols)));
                self.terminals.fetch_add(1, Ordering::SeqCst);
                let _open = Open(&self.terminals);
                while let Some(i) = more.recv().await {
                    match i {
                        Input::Bytes(b) if b == b"flood" => {
                            for _ in 0..100_000 {
                                let o =
                                    SessionEvent::Output { error: false, bytes: vec![b'x'; 32 << 10], at: 0 };
                                if !early.send(Reply::Session(o)).await {
                                    return done("");
                                }
                                self.typed.lock().unwrap().push(b'.');
                            }
                        }
                        Input::Bytes(bytes) => {
                            self.typed.lock().unwrap().extend(&bytes);
                            let _ = early
                                .send(Reply::Session(SessionEvent::Output { error: false, bytes, at: 0 }))
                                .await;
                        }
                        Input::Size(s) => self.sizes.lock().unwrap().push((s.rows, s.cols)),
                        Input::End => break,
                    }
                }
                Ok(Reply::Session(SessionEvent::Ended { exit_code: Some(0), why: String::new() }))
            }
            Request::Source { repository, folder, .. } => {
                let dir = self.repository.lock().unwrap().clone();
                let commit = git(&dir, &["rev-parse", "main"]);
                let names = git(&dir, &["ls-tree", "-r", "--name-only", "main"]);
                let target = |f: &str, i: &str| SourceTarget {
                    folder: f.into(),
                    installation: i.into(),
                    namespace: "/shop".into(),
                    packages: vec![("packages/shop".into(), None)],
                };
                let near = |n: &&str| n.starts_with(&format!("{folder}/")) || n.starts_with("packages/shop/");
                let read = |n: &str| {
                    (n.to_owned(), (git(&dir, &["show", &format!("main:{n}")]) + "\n").into_bytes())
                };
                Ok(Reply::Source(Box::new(Source {
                    repository,
                    branch: "main".into(),
                    commit,
                    files: names.lines().filter(near).map(read).collect(),
                    targets: vec![target("targets/dev", "test"), target("targets/prod", "other")],
                    folder,
                })))
            }
            Request::Look(Question::MayDeploy { namespaces }) => {
                if self.unsure.load(Ordering::SeqCst) {
                    std::future::pending::<()>().await;
                }
                namespaces.iter().try_for_each(|n| self.need_developer(&who, n))?;
                Ok(Reply::Look(Told::Allowed))
            }
            Request::Plan { mut files, target } => {
                let name = format!("{target}/target.yaml");
                let text =
                    files.iter().find(|f| f.0 == name).map(|f| String::from_utf8_lossy(&f.1).into_owned());
                let at = text
                    .as_deref()
                    .unwrap_or_default()
                    .lines()
                    .find_map(|l| l.trim().strip_prefix("namespace: "));
                self.need_developer(&who, at.unwrap_or("/shop"))?;
                files.sort();
                let mut h = Sha256::new();
                for (n, b) in &files {
                    if let Err(e) = kermanich_file::parse(n, b) {
                        return Err(Fault::new("Broken", e.to_string()));
                    }
                    h.update(n);
                    h.update(b);
                }
                h.update(self.salt.load(Ordering::SeqCst).to_le_bytes());
                let hash = h.finalize().iter().map(|b| format!("{b:02x}")).collect();
                let n = self.plan_lines.load(Ordering::SeqCst);
                let line = |i: usize| {
                    let action = [Action::Change, Action::Create, Action::Restart, Action::Delete][i % 4];
                    let mut l = PlanLine::new(format!("Service/worker-{}", i / 3), action);
                    l.path = if action == Action::Change { "spec.copies".into() } else { String::new() };
                    (l.before, l.after) = (Value::Int(2), Value::Int(3));
                    if i % 97 == 3 {
                        l.loss = Loss::Named("the volume of this copy".into());
                    }
                    l
                };
                Ok(Reply::Plan(Plan {
                    hash,
                    target,
                    lines: (0..n).map(line).collect(),
                    waits_for: vec![],
                    notes: vec![],
                }))
            }
            Request::Usage { .. } => Ok(Reply::Usage(Usage::default())),
            Request::Activity { .. } | Request::History { .. } => Ok(Reply::History(vec![])),
            q => pages::answer(&q, &self.grants.lock().unwrap().clone(), &note)
                .unwrap_or_else(|| Err(Fault::new("NotFound", "the test core does not do this"))),
        }
    }
}
