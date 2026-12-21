//! The console's own picture of the installation, kept current by the core, for any number of browsers.
//! When the core is away the last picture stays, with its age.
use crate::json;
use kermanich_proto::{
    Fault,
    client::{Reply, Request},
    wire,
};
use serde_json::{Value as Json, json};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime},
};
use tokio::{
    sync::{Notify, broadcast},
    time::Instant,
};

pub type Message = Arc<str>;
const AT_ONCE: usize = 1000;
/// A core that hangs keeps its connections open. Only a question without an answer shows it.
pub const LATE: Duration = Duration::from_secs(10);

pub fn now_ms() -> u64 {
    SystemTime::UNIX_EPOCH.elapsed().map_or(0, |d| d.as_millis() as u64)
}

pub struct Live {
    pub socket: PathBuf,
    all: Mutex<Picture>,
    news: broadcast::Sender<Message>,
    /// Something changed, or somebody came: the status may be old.
    poke: Notify,
}
#[derive(Default)]
struct Picture {
    objects: BTreeMap<String, Message>,
    /// The first complete list has arrived.
    known: bool,
    up: bool,
    /// It is connected, and does not answer.
    mute: bool,
    /// When one of these last changed.
    since: u64,
    why: Option<Fault>,
    status: Option<Json>,
    status_at: u64,
}
impl Picture {
    fn core(&self) -> Message {
        json!({"t": "core", "up": self.up && !self.mute, "known": self.known, "since": self.since, "at": self.status_at,
            "why": self.why.as_ref().map(json::fault)})
        .to_string()
        .into()
    }
    fn status(&self) -> Option<Message> {
        let s = self.status.as_ref()?;
        Some(json!({"t": "status", "at": self.status_at, "status": s}).to_string().into())
    }
}
/// `changed` are complete JSON texts already.
fn objects(changed: &[&str], gone: &[&str], restart: bool, more: bool) -> Message {
    let gone = serde_json::to_string(gone).unwrap_or_default();
    let list = changed.join(",");
    format!(
        "{{\"t\":\"objects\",\"restart\":{restart},\"more\":{more},\"gone\":{gone},\"objects\":[{list}]}}"
    )
    .into()
}

impl Live {
    pub fn new(socket: PathBuf) -> Arc<Live> {
        let all = Mutex::new(Picture { since: now_ms(), ..Picture::default() });
        Arc::new(Live { socket, all, news: broadcast::channel(256).0, poke: Notify::new() })
    }
    /// Everything known now, and what follows it without a gap.
    pub fn join(&self) -> (Vec<Message>, broadcast::Receiver<Message>) {
        let p = self.all.lock().unwrap();
        let rx = self.news.subscribe();
        let mut out = vec![p.core()];
        out.extend(p.status());
        if p.known {
            let list: Vec<&str> = p.objects.values().map(|m| &**m).collect();
            let mut parts = list.chunks(AT_ONCE).peekable();
            let mut first = true;
            loop {
                let part = parts.next().unwrap_or_default();
                let more = parts.peek().is_some();
                out.push(objects(part, &[], first, more));
                first = false;
                if !more {
                    break;
                }
            }
        }
        self.poke.notify_one();
        (out, rx)
    }
    pub async fn ask(&self, q: &Request) -> Result<Reply, Fault> {
        // A core that hangs keeps its connections open, and people would wait without a word.
        tokio::time::timeout(Duration::from_secs(120), wire::call(&self.socket, q)).await.unwrap_or_else(
            |_| Err(Fault::new("Timeout", "the core did not answer within 2 minutes. It may still do this")),
        )
    }
    pub fn up(&self) -> bool {
        let p = self.all.lock().unwrap();
        p.up && !p.mute
    }
    pub fn installation(&self) -> Option<String> {
        let p = self.all.lock().unwrap();
        p.status.as_ref()?.get("installation")?.as_str().map(str::to_owned)
    }

    pub async fn run(self: Arc<Live>) {
        let me = self.clone();
        tokio::spawn(async move { me.status().await });
        loop {
            let why =
                self.follow().await.err().unwrap_or_else(|| Fault::new("Interrupted", "the core stopped"));
            {
                let mut p = self.all.lock().unwrap();
                if p.up {
                    (p.up, p.mute, p.since) = (false, false, now_ms());
                }
                if p.why.as_ref() != Some(&why) {
                    p.why = Some(why);
                    let _ = self.news.send(p.core());
                }
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    }
    async fn follow(&self) -> Result<(), Fault> {
        let mut a = wire::ask::<_, Reply>(&self.socket, &Request::Watch).await?;
        // A list that begins anew is compared with the old one, so browsers only hear of differences.
        let mut fresh: Option<BTreeSet<String>> = None;
        while let Some(r) = a.next().await? {
            let Reply::Changes(c) = r else {
                return Err(Fault::new("Protocol", "the core said something odd"));
            };
            let mut p = self.all.lock().unwrap();
            if c.restart {
                fresh = Some(BTreeSet::new());
            }
            let first = !p.known;
            let mut changed: Vec<Message> = vec![];
            for b in &c.objects {
                let (id, text): (String, Message) = (b.id.to_string(), json::brief(b).to_string().into());
                if let Some(f) = &mut fresh {
                    f.insert(id.clone());
                }
                if p.objects.get(&id) != Some(&text) {
                    p.objects.insert(id, text.clone());
                    changed.push(text);
                }
            }
            let mut gone: Vec<String> = c.gone.iter().map(|g| g.to_string()).collect();
            gone.iter().for_each(|g| drop(p.objects.remove(g)));
            if !c.more
                && let Some(f) = fresh.take()
            {
                gone = p.objects.keys().filter(|k| !f.contains(*k)).cloned().collect();
                gone.iter().for_each(|g| drop(p.objects.remove(g)));
                p.known = true;
                if !p.up {
                    (p.up, p.since, p.why) = (true, now_ms(), None);
                }
                let _ = self.news.send(p.core());
            }
            if first && p.known {
                // Whoever was here before the first list has nothing yet.
                let list: Vec<&str> = p.objects.values().map(|m| &**m).collect();
                let parts: Vec<_> = list.chunks(AT_ONCE).collect();
                for (i, part) in parts.iter().enumerate() {
                    let _ = self.news.send(objects(part, &[], i == 0, i + 1 < parts.len()));
                }
                if parts.is_empty() {
                    let _ = self.news.send(objects(&[], &[], true, false));
                }
            } else if p.known && !(changed.is_empty() && gone.is_empty()) {
                let (changed, gone): (Vec<&str>, Vec<&str>) =
                    (changed.iter().map(|m| &**m).collect(), gone.iter().map(String::as_str).collect());
                let _ = self.news.send(objects(&changed, &gone, false, false));
            }
            self.poke.notify_one();
        }
        Ok(())
    }
    /// After something that a person did. Not everything that it changes is in the list of objects.
    pub fn look_again(&self) {
        self.poke.notify_one();
    }
    /// The status counts over every object, so it is asked for only while somebody looks, at most once a
    /// second, and less often when it takes long.
    async fn status(&self) {
        loop {
            tokio::select! {
                () = self.poke.notified() => {}
                () = tokio::time::sleep(Duration::from_secs(5)) => {}
            }
            if self.news.receiver_count() == 0 || !self.all.lock().unwrap().up {
                continue;
            }
            let begin = Instant::now();
            let answer = tokio::time::timeout(LATE, self.ask(&Request::Status)).await;
            let late = answer.is_err();
            {
                let mut p = self.all.lock().unwrap();
                if p.up && p.mute != late {
                    let why = || Fault::new("Silent", "it is connected, but has not answered for 10 s");
                    (p.mute, p.since, p.why) = (late, now_ms(), late.then(why));
                    let _ = self.news.send(p.core());
                }
            }
            if let Ok(Ok(Reply::Status(v))) = answer {
                let new = json::of(&v);
                let mut p = self.all.lock().unwrap();
                p.status_at = now_ms();
                let same = p.status.as_ref() == Some(&new);
                p.status = Some(new);
                let m = if same { Some(p.core()) } else { p.status() };
                let _ = m.map(|m| self.news.send(m));
            }
            // Slow means busy, and gets a rest. Silence is asked again soon, to see its end.
            let rest = if late { Duration::ZERO } else { begin.elapsed() * 5 };
            tokio::time::sleep(rest.max(Duration::from_secs(1))).await;
        }
    }
}
