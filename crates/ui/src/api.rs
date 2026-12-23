//! What pages ask for. Each name is one question to the core or to `change`, and the answer as JSON.
use crate::{Console, change, json, more, session::Session, web::No};
use base64::{Engine, prelude::BASE64_URL_SAFE_NO_PAD};
use kermanich_proto::{
    Fault,
    approval::Content,
    client::{Reply, Request},
    secrets::Hidden,
};
use serde_json::{Value as Json, json};

pub fn takes_drafts(what: &str) -> bool {
    matches!(what, "plan" | "edit" | "form" | "commit")
}
fn unexpected() -> No {
    Fault::new("Protocol", "the core gave an answer of another kind")
        .fix("use the same version of both")
        .into()
}
fn text(j: &Json, k: &str) -> Result<String, No> {
    let t = j[k].as_str().map(str::to_owned);
    t.ok_or_else(|| Fault::new("BadRequest", format!("`{k}` is missing")).into())
}
fn number(j: &Json, k: &str, default: u64) -> u64 {
    j[k].as_u64().unwrap_or(default)
}

pub async fn call(c: &Console, s: &Session, what: &str, j: &Json) -> Result<Json, No> {
    let object = || Ok::<_, No>((text(j, "ns")?, text(j, "label")?));
    let ask = |q: Request| async move { c.live.ask(&q).await.map_err(No::from) };
    // Everything that changes something carries the name of the person.
    let act = |q: Request| async move {
        match c.live.ask(&Console::as_person(&s.person, q)).await? {
            Reply::Done(t) => {
                c.live.look_again();
                Ok::<_, No>(json!({"text": t}))
            }
            _ => Err(unexpected()),
        }
    };
    Ok(match what {
        "session" => {
            json!({"person": s.person.name, "sso": s.person.session.is_some(), "token": s.person.token, "seconds": s.left().as_secs(), "version": kermanich_proto::version::shown()})
        }
        "object" => {
            let (namespace, label) = object()?;
            let of = || (namespace.clone(), label.clone());
            let get = Request::Get { namespace: of().0, label: of().1 };
            let copies = Request::Copies { namespace: of().0, label: of().1 };
            let why = Request::Why { namespace: of().0, label: of().1 };
            let (o, copies, why) = tokio::join!(ask(get), ask(copies), ask(why));
            let (Reply::Objects { mut objects, .. }, Reply::Copies(copies), Reply::Why(why)) =
                (o?, copies?, why?)
            else {
                return Err(unexpected());
            };
            let l = objects.pop().ok_or_else(unexpected)?;
            let why = why.iter().map(|w| json!({"what": w.what, "cause": w.cause, "next": w.next}));
            json!({"object": json::object(&l.namespace, &l.object),
                "copies": copies.iter().map(json::of).collect::<Json>(),
                "why": why.collect::<Json>(),
                "definition": kermanich_types::get(&l.object.kind).map(json::definition)})
        }
        "history" => {
            let (namespace, label) = object()?;
            let limit = number(j, "limit", 100).min(1000) as u32;
            history(ask(Request::History { namespace, label, limit }).await?)?
        }
        "activity" => {
            let (before, limit) = (number(j, "before", 0), number(j, "limit", 100).min(1000) as u32);
            history(ask(Request::Activity { before, limit }).await?)?
        }
        "runs" => {
            let (namespace, label) = object()?;
            match ask(Request::Runs { namespace, label }).await? {
                Reply::Runs(l) => l.iter().map(json::of).collect(),
                _ => return Err(unexpected()),
            }
        }
        "usage" => {
            let of = if j["label"].is_string() { Some(object()?) } else { None };
            match ask(Request::Usage { of }).await? {
                Reply::Usage(u) => json::usage(&u),
                _ => return Err(unexpected()),
            }
        }
        "operation" => match ask(Request::Operation { id: text(j, "id")? }).await? {
            Reply::Operation(o) => json::operation(&o),
            _ => return Err(unexpected()),
        },
        "explain" => match ask(Request::Explain { path: text(j, "path")? }).await? {
            Reply::Text(t) => json!({"text": t}),
            _ => return Err(unexpected()),
        },
        // The bytes to sign, for `kermanich sign` on the machine with the key. What the page shows is
        // decoded from them as well, and the person sees it again there.
        "approval" => match ask(Request::Approval { id: text(j, "id")? }).await? {
            Reply::Approval(b) => {
                let c = Content::decode(&b).map_err(|e| Fault::new("Protocol", e))?;
                let lost = c
                    .lost
                    .iter()
                    .map(|l| json!({"object": format!("{}/{} in {}", l.kind, l.name, l.namespace), "what": l.what}));
                json!({"content": BASE64_URL_SAFE_NO_PAD.encode(&b), "lost": lost.collect::<Json>(),
                    "until": c.not_after})
            }
            _ => return Err(unexpected()),
        },
        // This console cannot permit anything by itself: only the signature counts.
        "approve" => {
            let content = BASE64_URL_SAFE_NO_PAD.decode(text(j, "content")?.trim());
            let content =
                content.map_err(|_| Fault::new("BadRequest", "this is not what was to be signed"))?;
            act(Request::Approve { content, signature: text(j, "signature")? }).await?
        }
        "answer" => act(Request::Answer { question: text(j, "id")?, choice: text(j, "choice")? }).await?,
        "operate" => {
            let (namespace, label) = object()?;
            act(Request::Operate { namespace, label, operation: text(j, "operation")? }).await?
        }
        "undelete" => {
            let (namespace, label) = object()?;
            act(Request::Undelete { namespace, label }).await?
        }
        "run" => {
            let (namespace, job) = object()?;
            let p = j["parameters"].as_object().cloned().unwrap_or_default();
            let pair = |(k, v): (String, Json)| Some((k, v.as_str()?.to_owned()));
            act(Request::Run { namespace, job, parameters: p.into_iter().filter_map(pair).collect() }).await?
        }
        "secret" => {
            // The values go to the core and nowhere else: not into a message, not into a log.
            let (namespace, name) = object()?;
            let keys = j["keys"].as_object().cloned().unwrap_or_default();
            let pair = |(k, v): (String, Json)| match v {
                Json::String(v) => Some((k, Hidden::new(v.into_bytes()))),
                _ => None,
            };
            let keys = keys.into_iter().filter_map(pair).collect();
            act(Request::SetSecret { namespace, name, keys }).await?
        }
        "sync" => act(Request::Sync { target: j["target"].as_str().map(str::to_owned) }).await?,
        "accept" => {
            act(Request::AcceptHistory { target: text(j, "target")?, commit: text(j, "commit")? }).await?
        }
        "commits" => {
            let (repository, folder) = (text(j, "repository")?, text(j, "folder")?);
            let limit = number(j, "limit", 20).min(200) as u32;
            match ask(Request::Commits { repository, folder, limit }).await? {
                Reply::Commits(l) => l.iter().map(json::commit).collect(),
                _ => return Err(unexpected()),
            }
        }
        "source" => change::source(c, j).await?,
        "form" => change::form(c, j).await?,
        "edit" => change::edit(c, j).await?,
        "plan" => change::plan(c, &s.person, j).await?,
        "commit" => change::commit(c, &s.person, j).await?,
        "show" => change::show(c, j).await?,
        "revert" => change::revert(c, j).await?,
        _ if let Some(r) = crate::signin::computer(c, s, what, j).await => r?,
        _ => match more::call(c, s, what, j).await {
            Some(r) => r?,
            None => return Err(Fault::new("NotFound", "there is no such question").into()),
        },
    })
}
fn history(r: Reply) -> Result<Json, No> {
    match r {
        Reply::History(l) => Ok(l.iter().map(json::entry).collect()),
        _ => Err(unexpected()),
    }
}
