//! People who come from the sign-in provider of the core. The core talks to the provider and decides who
//! somebody is and how long. The console passes on, and keeps a word for each of its browsers.
use crate::{
    Console,
    live::now_ms,
    session::{Session, Who},
    web::No,
};
use kermanich_proto::{
    Fault,
    client::{Reply as Said, Request},
    signin::{Reply, Request as Ask, Word},
};
use serde_json::{Value as Json, json};
use std::{sync::Arc, time::Duration};

/// How often the core is asked which sign-ins have ended.
const EVERY: Duration = Duration::from_secs(5);

async fn ask(c: &Console, q: Ask) -> Result<Reply, Fault> {
    match c.live.ask(&Request::SignIn(q)).await? {
        Said::SignIn(r) => Ok(r),
        _ => Err(odd()),
    }
}
fn odd() -> Fault {
    Fault::new("Protocol", "the core gave an answer of another kind")
}
fn text(j: &Json, k: &str) -> Result<String, Fault> {
    let t = j[k].as_str().filter(|t| t.len() <= 4096).map(str::to_owned);
    t.ok_or_else(|| Fault::new("BadRequest", format!("`{k}` is missing")))
}

/// Questions of a browser that is not signed in. `None`: this is no such question.
pub async fn stranger(c: &Console, what: &str, j: &Json) -> Option<Result<Json, No>> {
    let done = match what {
        "signin" => offer(c).await,
        "signin-begin" => begin(c, j).await,
        "signin-finish" => finish(c, j).await,
        _ => return None,
    };
    Some(done.map_err(No::from))
}
async fn offer(c: &Console) -> Result<Json, Fault> {
    Ok(match ask(c, Ask::Offer).await {
        Ok(Reply::Offer(Some((issuer, console)))) => json!({"issuer": issuer, "console": console}),
        // The core is away or older. The other way in is still shown.
        _ => json!({"issuer": null}),
    })
}
async fn begin(c: &Console, j: &Json) -> Result<Json, Fault> {
    match ask(c, Ask::Begin { proof: text(j, "proof")? }).await? {
        Reply::Go { address } => Ok(json!({"address": address})),
        _ => Err(odd()),
    }
}
async fn finish(c: &Console, j: &Json) -> Result<Json, Fault> {
    let q = Ask::Finish {
        state: text(j, "state")?,
        code: Word(text(j, "code")?),
        proof: Word(text(j, "proof")?),
        issuer: j["issuer"].as_str().map(str::to_owned),
    };
    match ask(c, q).await? {
        Reply::In { session, person, groups, until, token } => {
            let left = Duration::from_millis(until.saturating_sub(now_ms()));
            let who = Who { name: person, groups, session: Some(session), token };
            let (token, s) = c.sessions.open(who, left).ok_or_else(|| {
                Fault::new("Busy", "too many people are signed in here").fix("try again later")
            })?;
            Ok(json!({"token": token, "person": s.person.name, "seconds": s.left().as_secs()}))
        }
        Reply::Unknown { code } => Ok(json!({"waits": code})),
        _ => Err(odd()),
    }
}

/// Another computer of somebody who is signed in here.
pub async fn computer(c: &Console, s: &Session, what: &str, j: &Json) -> Option<Result<Json, No>> {
    if !["computer", "computer-allow"].contains(&what) {
        return None;
    }
    let work = async {
        let session = s.person.session.clone().ok_or_else(|| {
            Fault::new("NotAllowed", "this is for people who signed in with the provider")
                .fix("kermanich key new, on the other computer")
        })?;
        let code = text(j, "code")?;
        let q = match what {
            "computer" => Ask::LookAt { session, code },
            _ => Ask::Allow { session, code },
        };
        match ask(c, q).await? {
            Reply::Computer { name, fingerprint } => Ok(json!({"name": name, "key": fingerprint})),
            Reply::Allowed { person, until } => Ok(json!({"person": person, "until": until})),
            _ => Err(odd()),
        }
    };
    Some(work.await.map_err(No::from))
}

/// Ends here what has ended in the core, with its streams, and tells the core what has ended here.
pub async fn watch(c: Arc<Console>) {
    loop {
        tokio::time::sleep(EVERY).await;
        for w in c.sessions.take_ended() {
            if let Err(f) = ask(&c, Ask::End { session: w.clone() }).await
                && f.code != "SignedOut"
            {
                c.sessions.again(w);
            }
        }
        let all = c.sessions.from_provider();
        for some in all.chunks(200) {
            let sessions = some.iter().map(|(_, w)| w.clone()).collect();
            // Without an answer nobody is thrown out. What changes something asks the core anyway.
            if let Ok(Reply::Ended(l)) = ask(&c, Ask::Ended { sessions }).await {
                l.into_iter().filter_map(|n| some.get(n)).for_each(|(key, _)| c.sessions.drop_one(key));
            }
        }
    }
}
