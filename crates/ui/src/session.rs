//! Who is signed in. In memory only, so a restart of the console signs everybody out.
//!
//! There are no cookies. A browser sends those by itself, also when another page asks it to, and it
//! shares them between all ports of `localhost`. The token travels only where our own page puts it.
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use kermanich_proto::signin::Word;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{sync::watch, time::Instant};

pub const CODE_SECONDS: u32 = 120;
/// The longest session, and how long one lives that nobody uses.
pub const LONGEST: Duration = Duration::from_secs(12 * 3600);
const UNUSED: Duration = Duration::from_secs(30 * 60);
const MOST: usize = 1000;

pub type Key = [u8; 32];
fn key(secret: &str) -> Key {
    Sha256::digest(secret.as_bytes()).into()
}
fn random() -> String {
    let mut b = [0; 32];
    getrandom::fill(&mut b).expect("the kernel has random numbers");
    URL_SAFE_NO_PAD.encode(b)
}

/// Who sits at a browser.
pub struct Who {
    pub name: String,
    pub groups: Vec<String>,
    /// For somebody from the sign-in provider: what the core knows this sign-in by. It is never shown.
    pub session: Option<Word>,
    /// Where other computers find the cores.
    pub token: Option<String>,
}

pub struct Session {
    pub person: Who,
    started: Instant,
    longest: Duration,
    used: Mutex<Instant>,
    /// Open streams. While there are some, the session is in use.
    streams: Arc<()>,
    over: watch::Sender<bool>,
}
impl Session {
    pub fn left(&self) -> Duration {
        self.longest.saturating_sub(self.started.elapsed())
    }
    fn valid(&self) -> bool {
        let idle = self.used.lock().unwrap().elapsed() > UNUSED && Arc::strong_count(&self.streams) == 1;
        !*self.over.borrow() && !self.left().is_zero() && !idle
    }
    /// Keeps the session in use until it is dropped.
    pub fn stream(self: &Arc<Session>) -> Stream {
        Stream { session: self.clone(), _alive: self.streams.clone() }
    }
    /// Returns when the session has ended, for whatever reason.
    pub async fn ended(&self) {
        let mut over = self.over.subscribe();
        tokio::select! {
            _ = over.wait_for(|o| *o) => {}
            () = tokio::time::sleep(self.left()) => {}
        }
    }
}
pub struct Stream {
    pub session: Arc<Session>,
    _alive: Arc<()>,
}
impl Drop for Stream {
    fn drop(&mut self) {
        *self.session.used.lock().unwrap() = Instant::now();
    }
}

#[derive(Default)]
pub struct Sessions {
    /// Only hashes are kept, so a picture of this memory lets nobody in.
    codes: Mutex<HashMap<Key, (String, Instant)>>,
    open: Mutex<HashMap<Key, Arc<Session>>>,
    /// Sign-ins that have ended here, and the core does not know it yet.
    ended: Mutex<Vec<Word>>,
}
impl Sessions {
    /// A code that signs this person in, once.
    pub fn code(&self, person: &str) -> String {
        let (code, mut all) = (random(), self.codes.lock().unwrap());
        all.retain(|_, (_, at)| at.elapsed().as_secs() < CODE_SECONDS.into());
        if all.len() < MOST {
            all.insert(key(&code), (person.into(), Instant::now()));
        }
        code
    }
    pub fn sign_in(&self, code: &str) -> Option<(String, Arc<Session>)> {
        let (person, at) = self.codes.lock().unwrap().remove(&key(code))?;
        if at.elapsed().as_secs() >= CODE_SECONDS.into() {
            return None;
        }
        self.open(Who { name: person, groups: vec![], session: None, token: None }, LONGEST)
    }
    pub fn open(&self, person: Who, longest: Duration) -> Option<(String, Arc<Session>)> {
        let token = random();
        let now = Instant::now();
        let s = Session {
            person,
            longest,
            started: now,
            used: Mutex::new(now),
            streams: Arc::default(),
            over: watch::channel(false).0,
        };
        let s = Arc::new(s);
        let mut all = self.open.lock().unwrap();
        all.retain(|_, s| s.valid() || self.over(s));
        if all.len() >= MOST {
            return None;
        }
        all.insert(key(&token), s.clone());
        Some((token, s))
    }
    pub fn find(&self, token: &str) -> Option<Arc<Session>> {
        let mut all = self.open.lock().unwrap();
        let k = key(token);
        let s = all.get(&k)?.clone();
        if !s.valid() {
            self.over(&s);
            all.remove(&k);
            return None;
        }
        *s.used.lock().unwrap() = Instant::now();
        Some(s)
    }
    /// Ends the sessions of one person, or of everybody, with all that runs in them.
    pub fn sign_out(&self, person: Option<&str>) -> usize {
        let mut all = self.open.lock().unwrap();
        let before = all.len();
        all.retain(|_, s| {
            let stays = person.is_some_and(|p| p != s.person.name || s.person.session.is_some());
            if !stays {
                self.over(s);
            }
            stays
        });
        self.codes.lock().unwrap().retain(|_, (p, _)| person.is_some_and(|x| x != p));
        before - all.len()
    }
    pub fn end(&self, token: &str) {
        if let Some(s) = self.open.lock().unwrap().remove(&key(token)) {
            self.over(&s);
        }
    }
    /// Ends what runs in it. Always false.
    fn over(&self, s: &Session) -> bool {
        s.over.send_replace(true);
        s.person.session.iter().for_each(|w| self.again(w.clone()));
        false
    }
    /// The core will hear that this has ended. It would also end there by itself, later.
    pub fn again(&self, w: Word) {
        let mut l = self.ended.lock().unwrap();
        if l.len() < MOST {
            l.push(w);
        }
    }
    pub fn take_ended(&self) -> Vec<Word> {
        std::mem::take(&mut self.ended.lock().unwrap())
    }
    /// Everybody from the sign-in provider. Those that nobody uses any more end here.
    pub fn from_provider(&self) -> Vec<(Key, Word)> {
        let mut all = self.open.lock().unwrap();
        all.retain(|_, s| s.valid() || self.over(s));
        all.iter().filter_map(|(k, s)| Some((*k, s.person.session.clone()?))).collect()
    }
    /// The core has ended it already.
    pub fn drop_one(&self, k: &Key) {
        if let Some(s) = self.open.lock().unwrap().remove(k) {
            s.over.send_replace(true);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test(start_paused = true)]
    async fn codes_work_once_and_sessions_end() {
        let s = Sessions::default();
        let code = s.code("alice");
        let (token, a) = s.sign_in(&code).unwrap();
        assert!(s.sign_in(&code).is_none() && s.sign_in("").is_none());
        assert_eq!(s.find(&token).unwrap().person.name, "alice");
        assert!(s.find("other").is_none());
        let late = s.code("alice");
        tokio::time::advance(Duration::from_secs(121)).await;
        assert!(s.sign_in(&late).is_none());

        // Unused for long: gone. With an open stream it lives on, but not for ever.
        let (idle, _) = s.sign_in(&s.code("bob")).unwrap();
        let stream = a.stream();
        tokio::time::advance(Duration::from_secs(31 * 60)).await;
        assert!(s.find(&idle).is_none());
        assert!(s.find(&token).is_some());
        tokio::time::timeout(LONGEST, stream.session.ended()).await.unwrap();
        assert!(s.find(&token).is_none());

        let (t1, x) = s.sign_in(&s.code("bob")).unwrap();
        let (t2, _) = s.sign_in(&s.code("eve")).unwrap();
        let waiting = s.code("bob");
        assert_eq!(s.sign_out(Some("bob")), 1);
        tokio::time::timeout(Duration::from_secs(1), x.ended()).await.unwrap();
        assert!(s.find(&t1).is_none() && s.find(&t2).is_some() && s.sign_in(&waiting).is_none());
        assert_eq!(s.sign_out(None), 1);
    }
}
