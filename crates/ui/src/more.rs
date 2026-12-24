//! Questions of the pages of builds 2 to 4: rollouts, runs, machines, clouds and the network.
use crate::{Console, json, session::Session, web::No};
use kermanich_proto::{
    Fault,
    change::{Asked, AskedFrom, ClaimKind, RolloutOrder, RunView, Step},
    client::{Reply, Request},
    cloud::{CloudReply, CloudRequest, CloudStatus},
    cluster::{ClusterReply, ClusterRequest, GrantView},
    look::{Question, Told},
};
use serde::Serialize;
use serde_json::{Value as Json, json};
use std::collections::BTreeMap;

const HOUR: u64 = 3_600_000;

fn unexpected() -> No {
    Fault::new("Protocol", "the core gave an answer of another kind")
        .fix("use the same version of both")
        .into()
}
fn bad(text: String) -> No {
    Fault::new("BadRequest", text).into()
}
fn text(j: &Json, k: &str) -> Result<String, No> {
    j[k].as_str().map(str::to_owned).ok_or_else(|| bad(format!("`{k}` is missing")))
}
/// Texts by name, such as labels and inputs.
fn pairs(j: &Json) -> BTreeMap<String, String> {
    let all = j.as_object().into_iter().flatten();
    all.filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_owned()))).collect()
}
/// For views that hold nothing but plain data.
fn plain(v: &impl Serialize) -> Result<Json, No> {
    serde_json::to_value(v).map_err(|e| Fault::new("Bug", e.to_string()).into())
}

/// `None`: there is no such question here.
pub async fn call(c: &Console, s: &Session, what: &str, j: &Json) -> Option<Result<Json, No>> {
    let q = match request(what, j) {
        Ok(Some(q)) => q,
        Ok(None) => return None,
        Err(no) => return Some(Err(no)),
    };
    Some(answer(c, s, q).await)
}
/// Reading is done in the name of the console. Whatever changes something, or gives a secret, carries
/// the name of the person.
fn reads(q: &Request) -> bool {
    match q {
        Request::Look(_)
        | Request::Reach { .. }
        | Request::WorkflowRuns { .. }
        | Request::Operations { .. }
        | Request::Approvers => true,
        Request::Cloud(q) => matches!(q, CloudRequest::Status),
        Request::Cluster(q) => {
            matches!(
                q,
                ClusterRequest::Nodes
                    | ClusterRequest::Members
                    | ClusterRequest::Grants
                    | ClusterRequest::Alerts
            )
        }
        _ => false,
    }
}
fn request(what: &str, j: &Json) -> Result<Option<Request>, No> {
    let object = || Ok::<_, No>((text(j, "ns")?, text(j, "label")?));
    let name = || text(j, "name");
    let reason = || j["reason"].as_str().unwrap_or_default().trim().to_owned();
    // A claim or drain without an end would be forgotten.
    let hours = |most: u64| {
        let h = j["hours"].as_f64().filter(|h| *h > 0.0).ok_or_else(|| bad("`hours` is missing".into()))?;
        Ok::<_, No>(((h * HOUR as f64) as u64).min(most))
    };
    let cluster = |q| Ok(Some(Request::Cluster(q)));
    Ok(Some(match what {
        "rollouts" => {
            let of = if j["label"].is_string() { Some(object()?) } else { None };
            Request::Look(Question::Rollouts { of })
        }
        "network" => {
            let (namespace, label) = object()?;
            Request::Look(Question::Network { namespace, label })
        }
        "reach" => Request::Reach { namespace: text(j, "ns")?, from: text(j, "from")?, to: text(j, "to")? },
        "machine" => Request::Look(Question::Machine { name: name()? }),
        "pulls" => Request::Look(Question::Pulls),
        "rights" => return cluster(ClusterRequest::Grants),
        "versions" => Request::Look(Question::Versions),
        "workflows" => {
            let of = if j["label"].is_string() { Some(object()?) } else { None };
            Request::WorkflowRuns { of }
        }
        "operations" => Request::Operations { all: j["all"] == true },
        "approvers" => Request::Approvers,
        "claim" => {
            let (namespace, label) = object()?;
            let kind = text(j, "kind")?.to_lowercase();
            let kind =
                ClaimKind::ALL.iter().find(|k| k.0 == kind).ok_or_else(|| bad(format!("no `{kind}`")))?.1;
            let value = j["value"].as_u64().unwrap_or(0).min(100_000) as u32;
            let for_ms = hours(kermanich_proto::change::CLAIM_MAX_MS)?;
            Request::Claim { namespace, label, kind, value, for_ms, reason: reason() }
        }
        "cancel" => Request::Cancel { id: text(j, "id")? },
        "rollout" => {
            let (namespace, label) = object()?;
            let order = match text(j, "order")?.as_str() {
                "back" => RolloutOrder::Back,
                "retry" => RolloutOrder::Retry,
                "skip" => RolloutOrder::Skip,
                x => return Err(bad(format!("no order `{x}`"))),
            };
            if reason().is_empty() {
                return Err(Fault::new("NoReason", "say why: others will read it").into());
            }
            Request::Rollout { namespace, label, order, reason: reason() }
        }
        "start" => {
            let inputs = pairs(&j["inputs"]).into_iter().collect();
            Request::StartWorkflow { namespace: text(j, "ns")?, name: text(j, "label")?, inputs }
        }
        "nodes" => return cluster(ClusterRequest::Nodes),
        "members" => return cluster(ClusterRequest::Members),
        "node-add" => {
            return cluster(ClusterRequest::AddNode { name: name()?, labels: pairs(&j["labels"]) });
        }
        "node-accept" => {
            return cluster(ClusterRequest::AcceptNode {
                name: name()?,
                fingerprint: text(j, "fingerprint")?,
            });
        }
        "node-drain" => {
            return cluster(ClusterRequest::Drain {
                name: name()?,
                reason: reason(),
                for_ms: hours(720 * HOUR)?,
            });
        }
        "node-undrain" => return cluster(ClusterRequest::Undrain { name: name()? }),
        "node-dead" => {
            return cluster(ClusterRequest::ConfirmDead {
                name: name()?,
                boot: text(j, "boot")?,
                reason: reason(),
            });
        }
        "node-remove" => return cluster(ClusterRequest::RemoveNode { name: name()? }),
        "member-add" => return cluster(ClusterRequest::AddMember { name: name()? }),
        "member-retire" => return cluster(ClusterRequest::RetireMember { name: name()? }),
        "hand-over" => return cluster(ClusterRequest::HandOver),
        "alerts" => return cluster(ClusterRequest::Alerts),
        "alert-test" => return cluster(ClusterRequest::TestAlerts),
        "alert-quiet" => {
            let alert = j["name"].as_str().map(str::to_owned);
            // Without a time it ends.
            let for_ms = if j["hours"].is_null() { 0 } else { hours(720 * HOUR)? };
            return cluster(ClusterRequest::QuietAlerts { alert, for_ms, reason: reason() });
        }
        "cloud" => Request::Cloud(CloudRequest::Status),
        "cloud-doctor" => Request::Cloud(CloudRequest::Doctor { place: None }),
        _ => return Ok(None),
    }))
}

async fn answer(c: &Console, s: &Session, q: Request) -> Result<Json, No> {
    let only_reads = reads(&q);
    let r = if only_reads {
        c.live.ask(&q).await?
    } else {
        let r = c.live.ask(&Console::as_person(&s.person, q)).await?;
        c.live.look_again();
        r
    };
    match r {
        Reply::Done(t) => Ok(json!({"text": t})),
        Reply::Look(Told::Rollouts(l)) => plain(&l),
        Reply::Look(Told::Network(n)) => plain(&n),
        Reply::Look(Told::Versions(v)) => plain(&v),
        Reply::Look(Told::Machine(l)) => plain(&l),
        Reply::Look(Told::Pulls(l)) => plain(&l),
        Reply::WorkflowRuns(l) => Ok(l.iter().map(run).collect()),
        Reply::Operations(l) => Ok(l.iter().map(json::operation).collect()),
        Reply::Approvers(l) => Ok(l
            .iter()
            .map(|a| json!({"name": a.name, "namespaces": a.namespaces, "hardware": a.hardware}))
            .collect()),
        Reply::Cluster(ClusterReply::Nodes(l)) => plain(&l),
        Reply::Cluster(ClusterReply::Alerts(a)) => plain(&a),
        Reply::Cluster(ClusterReply::Members(l)) => Ok(l
            .iter()
            .map(|m| {
                // Their numbers have 64 bits, more than a browser can count.
                json!({"name": m.name, "id": m.id.to_string(), "address": m.address, "leads": m.leads,
                    "votes": m.votes, "applied": m.applied.map(|a| a.0), "ago": m.applied.map(|a| a.1),
                    "secrets": m.secrets.map(|s| s.to_string())})
            })
            .collect()),
        Reply::Why(l) => {
            Ok(l.iter().map(|w| json!({"what": w.what, "cause": w.cause, "next": w.next})).collect())
        }
        // Only for what the pages explain. The core looks at the grants itself at every request.
        Reply::Cluster(ClusterReply::Grants(l)) => {
            let grant = |g: &GrantView| {
                json!({"person": g.person, "namespace": g.namespace, "role": g.role.name(), "by": g.by,
                    "since": g.since})
            };
            let of = |g: &&GrantView| {
                let group = g.person.strip_prefix("group:");
                g.person == s.person.name || group.is_some_and(|n| s.person.groups.iter().any(|x| x == n))
            };
            // Somebody from the provider has only what a role gives.
            let open = s.person.session.is_none() && (l.is_empty() || s.person.name == "root");
            let mine: Json = l.iter().filter(of).map(grant).collect();
            Ok(json!({"person": s.person.name, "open": open, "grants": mine,
                "all": l.iter().map(grant).collect::<Json>()}))
        }
        Reply::Cluster(ClusterReply::Token(t)) => Ok(json!({"token": t})),
        Reply::Cloud(CloudReply::Status(s)) => Ok(cloud(&s)),
        Reply::Cloud(CloudReply::Doctor(l)) => Ok(l
            .iter()
            .map(|r| {
                json!({"place": r.place.to_string(), "role": format!("{:?}", r.role), "missing": r.missing,
                    "problem": r.problem.as_ref().map(json::fault)})
            })
            .collect()),
        _ => Err(unexpected()),
    }
}

pub fn asked(a: &Asked) -> Json {
    let from = match a.from {
        AskedFrom::Person => "person",
        AskedFrom::Commit => "commit",
        AskedFrom::Run => "run",
        AskedFrom::Controller => "controller",
    };
    json!({"by": a.by, "from": from, "reason": a.reason})
}
pub fn step(s: &Step) -> Json {
    json!({"id": s.id, "phase": format!("{:?}", s.phase), "started": s.started, "ended": s.ended, "text": s.text})
}
fn run(r: &RunView) -> Json {
    json!({"id": r.id, "ns": r.namespace, "object": r.object, "phase": format!("{:?}", r.phase),
        "inputs": json::of(&r.inputs), "steps": r.steps.iter().map(step).collect::<Json>(), "text": r.text,
        "started": r.started, "ended": r.ended, "asked": asked(&r.asked), "home": r.home, "waitsFor": r.waits_for})
}
fn cloud(s: &CloudStatus) -> Json {
    let account = |a: &kermanich_proto::cloud::AccountUse| {
        json!({"place": a.place.to_string(), "cloud": a.place.cloud, "account": a.place.account,
            "region": a.place.region, "folder": a.folder, "manage": a.manage, "correct": a.correct,
            "objects": a.objects, "oldestLook": a.oldest_look, "missing": a.missing})
    };
    let budget = |b: &kermanich_proto::cloud::BudgetUse| {
        json!({"place": b.place.to_string(), "api": b.api, "rate": b.rate_milli, "calls": b.calls,
            "throttled": b.throttled, "waiting": b.waiting, "waited": b.waited_ms})
    };
    let drift = |d: &kermanich_proto::cloud::Drift| {
        json!({"path": d.path, "wanted": json::of(&d.wanted), "found": json::of(&d.found), "since": d.since,
            "by": d.by, "correctable": d.correctable})
    };
    json!({"accounts": s.accounts.iter().map(account).collect::<Json>(),
        "budgets": s.budgets.iter().map(budget).collect::<Json>(),
        "drift": s.drift.iter().map(|(o, l, n)| json!({"object": o, "corrected": n,
            "lines": l.iter().map(drift).collect::<Json>()})).collect::<Json>(),
        "strays": s.strays.iter().map(|x| json!({"place": x.place.to_string(), "what": x.what,
            "object": x.object, "since": x.since})).collect::<Json>(),
        "swept": s.swept.iter().map(|x| json!({"place": x.place.to_string(), "at": x.at, "tried": x.tried,
            "error": x.error})).collect::<Json>()})
}
