//! The web console of kermanich. It speaks the client protocol of the core, like the command line,
//! and keeps no state of its own that matters.
pub mod api;
pub mod change;
pub mod config;
pub mod json;
pub mod live;
pub mod more;
pub mod session;
pub mod streams;
pub mod web;

use config::Config;
use kermanich_proto::{Fault, client::Request, web as sign, wire};
use live::Live;
use session::{CODE_SECONDS, Sessions};
use std::{path::PathBuf, sync::Arc};
use tokio::net::UnixListener;

pub struct Console {
    pub config: Config,
    pub live: Arc<Live>,
    pub sessions: Sessions,
    /// Where copies of writable repositories are.
    pub data: PathBuf,
    /// One change of a repository at a time.
    pub writing: tokio::sync::Mutex<()>,
}
impl Console {
    pub fn new(config: Config, client: PathBuf, data: PathBuf) -> Arc<Console> {
        let live = Live::new(client);
        Arc::new(Console { config, live, sessions: Sessions::default(), data, writing: Default::default() })
    }
    /// The question in the name of the person who is signed in. The core checks that we may do this.
    pub fn as_person(person: &str, request: Request) -> Request {
        Request::As { person: person.into(), request: Box::new(request) }
    }
}

/// `kermanich ui` asks here. Whoever may open the socket may use the core, and the kernel says who it is.
pub async fn sign_in(c: Arc<Console>, l: UnixListener) -> std::io::Result<()> {
    wire::serve(l, move |who, q: sign::Request, _: wire::Early<sign::Reply>| {
        let c = c.clone();
        async move {
            let person = name_of(who.uid())
                .ok_or_else(|| Fault::new("Nobody", format!("the user {} has no name", who.uid())))?;
            Ok(match q {
                sign::Request::Login => {
                    let address = match c.config.names.first() {
                        Some(n) => format!("https://{n}"),
                        None => format!("http://{}", c.config.listen),
                    };
                    sign::Reply::Open { address, code: c.sessions.code(&person), seconds: CODE_SECONDS }
                }
                sign::Request::SignOut => {
                    let whose = (who.uid() != 0).then_some(person.as_str());
                    sign::Reply::Done(format!("{} sessions ended", c.sessions.sign_out(whose)))
                }
            })
        }
    })
    .await
}
fn name_of(uid: u32) -> Option<String> {
    let all = std::fs::read_to_string("/etc/passwd").unwrap_or_default();
    let found = all.lines().find_map(|l| {
        let mut w = l.split(':');
        let name = w.next()?;
        (w.nth(1)?.parse() == Ok(uid)).then(|| name.to_owned())
    });
    // macOS, where only tests run, keeps its users elsewhere.
    found.or_else(|| cfg!(target_os = "macos").then(|| "tester".to_owned()))
}
