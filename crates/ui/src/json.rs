//! What the browser gets. Everything in here is text for `textContent`; nothing is markup.
use crate::more;
use kermanich_model::definition::{BUILD, Definition, Loss};
use kermanich_model::{Answer, Field, Object, PlanLine, State, Type, Value, plan::Certainty};
use kermanich_proto::{Fault, client::*};
use serde_json::{Value as Json, json};

pub fn of(v: &Value) -> Json {
    match v {
        Value::List(l) => l.iter().map(of).collect(),
        Value::Map(m) => Json::Object(m.iter().map(|(k, v)| (k.clone(), of(v))).collect()),
        Value::Bytes(b) => json!({"bytes": b.len()}),
        Value::Unknown { until, why } => json!({"unknownUntil": until, "why": why}),
        Value::Secret { secret, version, key } => json!({"secret": secret, "version": version, "key": key}),
        plain => plain.to_json().unwrap_or_default(),
    }
}
pub fn fault(f: &Fault) -> Json {
    json!({"code": f.code, "text": f.text, "fix": f.fix})
}
pub fn answer(a: Answer) -> &'static str {
    match a {
        Answer::Yes => "yes",
        Answer::No => "no",
        Answer::Unknown => "unknown",
    }
}
pub fn state(s: State) -> &'static str {
    match s {
        State::Wanted => "Wanted",
        State::Retiring => "Retiring",
        State::Detached => "Detached",
        State::Gone => "Gone",
    }
}
/// Short names and no empty fields: there can be ten thousand of these.
pub fn brief(b: &Brief) -> Json {
    let mut j = json!({"id": b.id, "ns": b.namespace, "kind": b.kind, "name": b.name, "ready": answer(b.ready),
        "since": b.since, "created": b.created});
    let mut put = |k: &str, v: Json, there: bool| {
        if there {
            j[k] = v;
        }
    };
    put("state", state(b.state).into(), b.state != State::Wanted);
    put("reason", b.reason.clone().into(), !b.reason.is_empty());
    put("text", b.text.clone().into(), !b.text.is_empty());
    put("owner", json!(b.owner), b.owner.is_some());
    put("children", json!(b.children), !b.children.is_empty());
    put("uses", json!(b.uses), !b.uses.is_empty());
    put("target", json!(b.target), b.target.is_some());
    put("commit", b.commit.clone().into(), !b.commit.is_empty());
    put("version", b.version.clone().into(), !b.version.is_empty());
    put("copies", json!(b.copies), b.copies.is_some());
    put("restarts", b.restarts.into(), b.restarts > 0);
    put("waits", true.into(), b.waits);
    j
}
/// Without `engine_state`: that is private to the controller.
pub fn object(namespace: &str, o: &Object) -> Json {
    let conditions = o.conditions.iter().map(|c| {
        json!({"name": c.name, "answer": answer(c.answer), "reason": c.reason, "text": c.text, "fix": c.fix,
            "since": c.since})
    });
    json!({"id": o.id, "kind": o.kind, "name": o.name, "ns": namespace, "definition": o.definition,
        "state": state(o.state), "owner": o.owner, "specVersion": o.spec_version, "created": o.created,
        "origin": {"target": o.origin.target, "commit": o.origin.commit, "file": o.origin.file,
            "line": o.origin.line, "by": o.origin.by},
        "spec": of(&o.spec), "status": of(&o.status), "conditions": conditions.collect::<Json>()})
}
fn loss(l: &Loss) -> Json {
    match l {
        Loss::Nothing => Json::Null,
        Loss::Data => "data".into(),
        Loss::Named(t) => t.clone().into(),
    }
}
fn line(l: &PlanLine) -> Json {
    let (certainty, about) = match &l.certainty {
        Certainty::Exact => ("exact", ""),
        Certainty::Estimated => ("estimated", ""),
        Certainty::UnknownUntil(w) => ("unknown until", w.as_str()),
        Certainty::CannotCheck(w) => ("cannot check", w.as_str()),
    };
    json!({"object": l.object, "action": format!("{:?}", l.action), "path": l.path, "before": of(&l.before),
        "after": of(&l.after), "certainty": certainty, "about": about, "why": l.why,
        "downtime": l.downtime_seconds, "loss": loss(&l.loss)})
}
pub fn operation(o: &Operation) -> Json {
    json!({"id": o.id, "object": o.object, "step": o.step, "planHash": o.plan_hash, "loses": o.loses,
        "state": o.state, "question": o.question, "answers": o.answers,
        "phase": format!("{:?}", o.details.phase), "name": o.details.name, "result": o.details.result,
        "asked": more::asked(&o.details.asked), "created": o.details.created, "ended": o.details.ended,
        "expires": o.details.expires, "signedBy": o.details.signed_by})
}
pub fn plan(p: &Plan) -> Json {
    json!({"hash": p.hash, "target": p.target, "lines": p.lines.iter().map(line).collect::<Json>(),
        "waits": p.waits_for.iter().map(operation).collect::<Json>(), "notes": p.notes})
}
pub fn entry(e: &AuditEntry) -> Json {
    json!({"number": e.number, "at": e.at, "who": e.who, "id": e.object, "label": e.label, "what": e.what,
        "detail": of(&e.detail)})
}
pub fn commit(c: &Commit) -> Json {
    json!({"id": c.id, "author": c.author, "committer": c.committer, "at": c.at, "subject": c.subject,
        "files": c.files})
}
pub fn usage(u: &Usage) -> Json {
    // Columns instead of rows: a sixth of the size.
    let points = |p: &[Point]| {
        json!({"at": p.iter().map(|p| p.at).collect::<Json>(), "cpu": p.iter().map(|p| p.cpu_milli).collect::<Json>(),
            "memory": p.iter().map(|p| u64::from(p.memory_kib) << 10).collect::<Json>(),
            "requests": p.iter().map(|p| p.requests_milli).collect::<Json>(),
            "failed": p.iter().map(|p| p.failed_milli).collect::<Json>(),
            "disk": p.iter().map(|p| p.disk_kib << 10).collect::<Json>()})
    };
    let node = |n: &NodeUsage| {
        json!({"name": n.name, "cpuMax": n.cpu_milli, "memoryMax": n.memory, "diskMax": n.disk,
            "points": points(&n.points)})
    };
    let copy = |c: &CopyUsage| {
        json!({"copy": c.copy, "object": c.object, "cpuMax": c.cpu_max_milli, "memoryMax": c.memory_max,
            "outOfMemory": c.out_of_memory, "points": points(&c.points)})
    };
    json!({"every": u.every, "nodes": u.nodes.iter().map(node).collect::<Json>(),
        "copies": u.copies.iter().map(copy).collect::<Json>()})
}

/// Descriptions of a cloud can contain themselves, so they end at some depth.
const DEPTH: u32 = 6;
fn kind_of(f: &Field, depth: u32) -> Json {
    match f.shape() {
        _ if depth == 0 => json!({"is": "any"}),
        Type::Number => json!({"is": "number"}),
        Type::Any | Type::Shared(_) | Type::Either(_) => json!({"is": "any"}),
        Type::Bool => json!({"is": "bool"}),
        Type::Int { min, max } => json!({"is": "int", "min": min, "max": max}),
        Type::Text { max } => json!({"is": "text", "max": max}),
        Type::Enum(v) => json!({"is": "enum", "values": v}),
        Type::Size => json!({"is": "size"}),
        Type::Cpu => json!({"is": "cpu"}),
        Type::Duration => json!({"is": "duration"}),
        Type::Count => json!({"is": "count"}),
        Type::Ref(k) => json!({"is": "ref", "kinds": k}),
        Type::List(f) => json!({"is": "list", "of": kind_of(f, depth - 1)}),
        Type::Map(f) => json!({"is": "map", "of": kind_of(f, depth - 1)}),
        Type::Object(m) => {
            let mut all: Vec<_> = m.iter().filter(|(_, f)| f.since <= BUILD).collect();
            all.sort_by_key(|(_, f)| f.order);
            json!({"is": "object", "fields": all.iter().map(|(k, f)| field(k, f, depth - 1)).collect::<Json>()})
        }
    }
}
fn field(name: &str, f: &Field, depth: u32) -> Json {
    let mut j = kind_of(f, depth);
    j["name"] = name.into();
    j["about"] = f.about.clone().into();
    j["required"] = f.required.into();
    j["growOnly"] = f.grow_only.into();
    j["default"] = f.default.as_ref().map_or(Json::Null, of);
    j
}
pub fn definition(d: &Definition) -> Json {
    let ops = d.operations.iter().filter(|(_, o)| o.since <= BUILD);
    json!({"about": d.about, "holdsData": d.holds_data, "spec": kind_of(&d.spec, DEPTH),
        "operations": ops.map(|(k, o)| json!({"name": k, "loss": loss(&o.loss)})).collect::<Json>()})
}
