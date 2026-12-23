//! Changes that people make in the console. The one thing written is a commit. Drafts live in the
//! browser, the core applies what it finds in Git, and nothing here ever asks it to apply anything.
//!
//! A commit stands on the commit that was planned, and the plan is made again right before it. If
//! either has changed, nothing is written and the person looks again.
use crate::{Console, config::Writable, json, session::Who, web::No};
use kermanich_file::{Files, Read, edit};
use kermanich_gitsync::git::{Entry, Failed, HEAD, Mirror, is_commit};
use kermanich_model::Value;
use kermanich_proto::{
    Fault,
    client::{Commit, Reply, Request, Source, SourceTarget},
    look::{Question, Told},
};
use serde::Deserialize;
use serde_json::{Value as Json, json};
use std::{
    collections::{BTreeMap, BTreeSet},
    time::Duration,
};

const MOST_FILES: usize = 20;
const LARGEST: usize = 1 << 20;
const LOCAL: Duration = Duration::from_secs(60);
const PUSH: Duration = Duration::from_secs(120);
/// How long the core may think about a role. It only has to look into its memory.
const ANSWER: Duration = Duration::from_secs(5);

type Result<T> = std::result::Result<T, No>;
fn bad<T>(code: &str, text: impl Into<String>) -> Result<T> {
    Err(Fault::new(code, text).into())
}

/// What the browser has: where it began, and files as they should be. `None` removes a file.
#[derive(Debug, Deserialize)]
pub struct Draft {
    repository: String,
    folder: String,
    #[serde(default)]
    base: String,
    #[serde(default)]
    branch: Option<String>,
    #[serde(default)]
    changes: BTreeMap<String, Option<String>>,
}
fn draft(j: &Json) -> Result<Draft> {
    let d = Draft::deserialize(j).map_err(|_| Fault::new("BadRequest", "this is not a draft"))?;
    if d.changes.len() > MOST_FILES {
        return bad("TooLarge", format!("one commit from here changes at most {MOST_FILES} files"));
    }
    for (p, t) in &d.changes {
        if !plain_path(p) {
            return bad("BadPath", "this is not the path of a YAML file inside the repository");
        }
        if t.as_ref().is_some_and(|t| t.len() > LARGEST) {
            return bad("TooLarge", format!("{p} is larger than 1 MiB"));
        }
        if t.as_ref().is_some_and(|t| t.contains('\0')) {
            return bad("BadFile", format!("{p} is not text"));
        }
    }
    Ok(d)
}
fn plain_path(p: &str) -> bool {
    p.len() <= 300
        && (p.ends_with(".yaml") || p.ends_with(".yml"))
        && !p.split('/').any(|x| x.is_empty() || x.starts_with('.') || x.starts_with('-') || x.ends_with('~'))
        && p.chars().all(|c| c.is_alphanumeric() || "/._- +".contains(c))
}
fn inside(path: &str, folder: &str) -> bool {
    path.strip_prefix(folder).is_some_and(|r| r.is_empty() || r.starts_with('/'))
}

async fn load(c: &Console, d: &Draft, folder: &str, branch: Option<&String>, fresh: bool) -> Result<Source> {
    let (repository, folder, branch) = (d.repository.clone(), folder.into(), branch.cloned());
    match c.live.ask(&Request::Source { repository, folder, branch, fresh }).await? {
        Reply::Source(s) => Ok(*s),
        _ => bad("Protocol", "the core gave an answer of another kind"),
    }
}
fn writable<'a>(c: &'a Console, repository: &str) -> Option<&'a Writable> {
    c.config.commits.iter().find(|w| w.source.repository == repository)
}
/// How a change gets into this repository, in words for the page.
fn way(c: &Console, repository: &str) -> Json {
    match writable(c, repository) {
        None => json!({"allowed": false, "direct": false,
            "why": "This console may not write to the repository. Name it under `commits` in /etc/kermanich/ui.yaml"}),
        Some(w) => json!({"allowed": true, "direct": w.direct, "folders": w.source.folders}),
    }
}
/// Folders of packages that this target takes from the same commit.
fn packages<'a>(s: &'a Source, folder: &str) -> Vec<&'a str> {
    let mine = s.targets.iter().filter(|t| t.folder == folder);
    mine.flat_map(|t| t.packages.iter().filter(|p| p.1.is_none()).map(|p| p.0.as_str())).collect()
}
fn users(s: &Source, path: &str) -> Json {
    let uses = |t: &&SourceTarget| {
        inside(path, &t.folder) || t.packages.iter().any(|p| p.1.is_none() && inside(path, &p.0))
    };
    let one = |t: &SourceTarget| json!({"folder": t.folder, "installation": t.installation, "namespace": t.namespace});
    s.targets.iter().filter(uses).map(one).collect()
}

pub async fn source(c: &Console, j: &Json) -> Result<Json> {
    let d = draft(j)?;
    let s = load(c, &d, &d.folder, d.branch.as_ref(), j["fresh"].as_bool().unwrap_or(false)).await?;
    let mut files = vec![];
    for (path, bytes) in &s.files {
        let yaml = path.ends_with(".yaml") || path.ends_with(".yml");
        let text = std::str::from_utf8(bytes).ok().filter(|_| yaml);
        let docs = text.and_then(|t| kermanich_file::parse(path, t.as_bytes()).ok()).unwrap_or_default();
        let objects = docs.iter().filter_map(|d| {
            let of = |k: &str| d.value.get(k).and_then(Value::as_text);
            Some(json!({"label": format!("{}/{}", of("kind")?, of("name")?), "line": d.line}))
        });
        let objects = objects.collect::<Json>();
        files.push(json!({"path": path, "text": text, "objects": objects, "users": users(&s, path)}));
    }
    Ok(json!({"repository": s.repository, "folder": s.folder, "branch": s.branch, "commit": s.commit,
        "files": files, "way": way(c, &d.repository)}))
}

/// The files of `s` with the changes of the draft.
fn with_changes(s: &Source, d: &Draft) -> Files {
    let mut files: Files = s.files.iter().cloned().collect();
    let reach = packages(s, &s.folder);
    for (p, t) in &d.changes {
        if inside(p, &s.folder) || reach.iter().any(|f| inside(p, f)) {
            match t {
                Some(t) => drop(files.insert(p.clone(), t.clone().into_bytes())),
                None => drop(files.remove(p)),
            }
        }
    }
    files
}
/// Files of the draft's target, with its changes. Refused when the branch has moved since.
async fn drafted(c: &Console, d: &Draft) -> Result<(Source, Files)> {
    let s = load(c, d, &d.folder, d.branch.as_ref(), false).await?;
    if !d.base.is_empty() && s.commit != d.base {
        return Err(moved(&s.branch));
    }
    let reach = packages(&s, &d.folder);
    if let Some(p) = d.changes.keys().find(|p| !inside(p, &d.folder) && !reach.iter().any(|f| inside(p, f))) {
        return bad("NotTrusted", format!("{p} belongs neither to this target nor to its packages"));
    }
    let files = with_changes(&s, d);
    Ok((s, files))
}
fn moved(branch: &str) -> No {
    Fault::new("BranchMoved", format!("`{branch}` has new commits since you began"))
        .fix("take in the new commits, and look at the plan again")
        .into()
}

pub async fn plan(c: &Console, person: &Who, j: &Json) -> Result<Json> {
    let d = draft(j)?;
    let (s, files) = drafted(c, &d).await?;
    let mut out = plans(c, person, &d, &s, files).await?;
    out["commit"] = s.commit.clone().into();
    out["branch"] = s.branch.clone().into();
    Ok(out)
}
/// The targets that the change reaches: those of this installation, and all others.
fn reached<'a>(d: &Draft, s: &'a Source) -> Result<(Vec<&'a SourceTarget>, Vec<&'a SourceTarget>)> {
    let Some(mine) = s.targets.iter().find(|t| t.folder == d.folder) else {
        return bad("NotFound", "this target is not in the repository");
    };
    let hits = |f: &str| d.changes.keys().any(|p| inside(p, f));
    let reached = |t: &&SourceTarget| {
        t.folder == d.folder || hits(&t.folder) || t.packages.iter().any(|p| p.1.is_none() && hits(&p.0))
    };
    Ok(s.targets.iter().filter(reached).partition(|t| t.installation == mine.installation))
}
/// A commit carries the credentials of the console, so the core has to say that this person may deploy.
/// This is about the targets as they are now. For the files as they will be, the core looks at the role
/// when it plans them in the name of the person.
async fn may_deploy(c: &Console, person: &Who, d: &Draft, s: &Source) -> Result<()> {
    let (mine, others) = reached(d, s)?;
    let mut namespaces: BTreeSet<String> = mine.iter().map(|t| t.namespace.clone()).collect();
    let known = |p: &str| s.targets.iter().any(|t| p.strip_prefix(&t.folder) == Some("/target.yaml"));
    // Nobody here knows the roles of another installation, and a new target can name any namespace.
    let unknown = d.changes.keys().any(|p| p.ends_with("/target.yaml") && !known(p));
    if unknown || !others.is_empty() || namespaces.remove("") {
        namespaces.insert("/".into());
    }
    let q = Request::Look(Question::MayDeploy { namespaces: namespaces.into_iter().collect() });
    let q = Console::as_person(person, q);
    match tokio::time::timeout(ANSWER, c.live.ask(&q)).await {
        Ok(Ok(Reply::Look(Told::Allowed))) => Ok(()),
        Ok(Ok(_)) => bad("Protocol", "the core gave an answer of another kind"),
        Ok(Err(f)) => Err(f.into()),
        Err(_) => bad("Unreachable", "the core did not say whether you may do this. Nothing was committed"),
    }
}
/// Plans of every target of this installation that the change reaches. Others are only named.
/// They are asked for in the name of the person, because planning needs the role for it.
async fn plans(c: &Console, person: &Who, d: &Draft, s: &Source, files: Files) -> Result<Json> {
    let (mine, others) = reached(d, s)?;
    let mut all = vec![];
    for t in mine {
        let files = if t.folder == d.folder {
            files.clone()
        } else {
            let other = load(c, d, &t.folder, d.branch.as_ref(), false).await?;
            if other.commit != s.commit {
                return Err(moved(&s.branch));
            }
            with_changes(&other, d)
        };
        let q = Request::Plan { files: files.into_iter().collect(), target: t.folder.clone() };
        let q = Console::as_person(person, q);
        all.push(match c.live.ask(&q).await {
            Ok(Reply::Plan(p)) => {
                json!({"target": t.folder, "namespace": t.namespace, "plan": json::plan(&p)})
            }
            Ok(_) => return bad("Protocol", "the core gave an answer of another kind"),
            Err(f) if f.code == "Unreachable" || f.code == "NotAllowed" => return Err(f.into()),
            Err(f) => json!({"target": t.folder, "namespace": t.namespace, "fault": json::fault(&f)}),
        });
    }
    let others = others.iter().map(|t| json!({"folder": t.folder, "installation": t.installation}));
    Ok(json!({"plans": all, "others": others.collect::<Json>()}))
}

fn label(j: &Json) -> Result<(String, String)> {
    let l = j["label"].as_str().and_then(|l| l.split_once('/'));
    match l {
        Some((k, n)) if !k.is_empty() && !n.is_empty() => Ok((k.into(), n.into())),
        _ => bad("BadRequest", "`label` is missing"),
    }
}
fn documents(files: &Files, kind: &str, name: &str) -> Vec<String> {
    let has = |(p, t): &(&String, &Vec<u8>)| {
        let docs = kermanich_file::parse(p, t).unwrap_or_default();
        let is = |v: &Value, k: &str, t: &str| v.get(k).and_then(Value::as_text) == Some(t);
        docs.iter().any(|d| is(&d.value, "kind", kind) && is(&d.value, "name", name))
    };
    files.iter().filter(has).map(|f| f.0.clone()).collect()
}

/// The fields of one object: what they mean, what is written, and in which file.
pub async fn form(c: &Console, j: &Json) -> Result<Json> {
    let d = draft(j)?;
    let (kind, name) = label(j)?;
    let (s, files) = drafted(c, &d).await?;
    let here = documents(&files, &kind, &name);
    let read = kermanich_file::load(&d.folder, &mut |commit| match commit {
        None => Ok(files.clone()),
        Some(_) => Err("a package of this target is pinned to a commit. Its files are not shown here".into()),
    });
    let l = match read {
        Read::Complete(l) => l,
        Read::Broken(e) => return bad("Broken", e.first().map_or_else(String::new, ToString::to_string)),
        Read::Unreadable(e) => return bad("Unreadable", e),
    };
    let Some(o) = l.objects.iter().find(|o| o.kind == kind && o.name == name) else {
        return bad("NotFound", format!("{kind}/{name} is not in the files of this target"));
    };
    let places: BTreeMap<&String, Json> =
        o.sources.iter().map(|(k, (f, l))| (k, json!([f, l, o.set_in(k)]))).collect();
    let files = here.iter().map(|f| json!({"path": f, "own": inside(f, &d.folder), "users": users(&s, f)}));
    Ok(json!({"spec": json::of(&o.spec), "file": o.file, "line": o.line, "places": places,
        "files": files.collect::<Json>(), "definition": kermanich_types::get(&kind).map(json::definition)}))
}

/// Sets one field in a file of the draft, in the package or only for this target.
pub async fn edit(c: &Console, j: &Json) -> Result<Json> {
    let d = draft(j)?;
    let (kind, name) = label(j)?;
    let path: Vec<String> = serde_json::from_value(j["path"].clone()).unwrap_or_default();
    if path.first().map(String::as_str) != Some("spec") || path.len() < 2 {
        return bad("BadRequest", "`path` begins with `spec`");
    }
    let value = (!j["value"].is_null()).then(|| Value::from_json(&j["value"]));
    let own = j["own"].as_bool().unwrap_or(false);
    let (_, files) = drafted(c, &d).await?;
    let here = documents(&files, &kind, &name);
    let broken = |e: kermanich_file::FileError| No::from(Fault::new("CannotEdit", e.to_string()));
    let (file, text) = match here.iter().find(|f| inside(f, &d.folder) == own) {
        Some(f) => {
            let old = std::str::from_utf8(&files[f]);
            let old = old.map_err(|_| Fault::new("Broken", format!("{f} is not text")))?;
            let p: Vec<&str> = path.iter().map(String::as_str).collect();
            // Written over, it would be the same for every target, and the parameter would do nothing any more.
            let package = f.rsplit_once('/').map_or("", |x| x.0);
            let seen =
                if own { Default::default() } else { kermanich_file::look_at_package(package, &files) };
            let o = seen.objects.iter().find(|o| o.kind == kind && o.name == name);
            if let Some(g) = o.and_then(|o| o.given_at(&path.join(".")).first().map(|g| g.name.clone())) {
                let what = format!("`{}` comes from the parameter `{g}` of {package}", path[1..].join("."));
                let fix = format!(
                    "set `{g}` in {}/target.yaml, or change the value only for this target",
                    d.folder
                );
                return Err(Fault::new("CannotEdit", what).fix(fix).into());
            }
            let definition = kermanich_types::get(&kind);
            let new = edit::set(f, old, (&kind, &name), &p, value.as_ref(), definition).map_err(broken)?;
            (f.clone(), new)
        }
        None if own => {
            let Some(v) = value else { return bad("NotFound", "this target says nothing about that field") };
            let inner = path.iter().rev().fold(v, |v, k| Value::map([(k.clone(), v)]));
            let mut doc = inner.as_map().cloned().unwrap_or_default();
            doc.insert("kind".into(), kind.as_str().into());
            doc.insert("name".into(), name.as_str().into());
            let f = format!("{}/{}-{}.yaml", d.folder, kind.to_lowercase(), name);
            if files.contains_key(&f) {
                return bad("CannotEdit", format!("{f} exists and describes something else"));
            }
            (f, kermanich_file::format::write(&Value::Map(doc), kermanich_types::get(&kind)))
        }
        None => return bad("NotFound", format!("no package of this target brings {kind}/{name}")),
    };
    Ok(json!({"file": file, "text": text}))
}

// ---- writing ----

fn git(e: Failed) -> No {
    let mut f = Fault::new("GitFailed", format!("git: {}", e.text));
    if !e.said.is_empty() && e.said != e.text {
        f = f.fix(e.said);
    }
    f.into()
}
/// Our own copy of the repository, with credentials that the core does not have.
fn mirror(c: &Console, w: &Writable, branch: &str) -> Mirror {
    let mut s = w.source.clone();
    s.branch = branch.into();
    Mirror::new(&c.data.join("git"), &s, 2 << 30).with_hooks()
}
fn may_write<'a>(c: &'a Console, repository: &str) -> Result<&'a Writable> {
    writable(c, repository).ok_or_else(|| {
        Fault::new("NotAllowed", "this console may not write to the repository")
            .fix("name it under `commits` in /etc/kermanich/ui.yaml, then: systemctl restart kermanich-ui")
            .into()
    })
}

/// Things that look like a key of a known service. A value in Git stays there for ever.
fn secret_in(new: &str, old: &str) -> Option<&'static str> {
    let known: BTreeSet<&str> = old.lines().collect();
    new.lines().filter(|l| !known.contains(l)).find_map(kermanich_file::secret::known_key)
}

/// Everything above a file is an ordinary folder, and the file itself is an ordinary file.
async fn ordinary(m: &Mirror, base: &str, path: &str) -> Result<Option<Entry>> {
    let parts: Vec<&str> = path.split('/').collect();
    for n in 1..=parts.len() {
        let p = parts[..n].join("/");
        let found = m.list(base, &p, false).await.map_err(git)?.into_iter().find(|e| e.path == p);
        let Some(e) = found else { return Ok(None) };
        let last = n == parts.len();
        let fine = if last { e.mode == "100644" || e.mode == "100755" } else { e.mode == "040000" };
        if !fine {
            return bad("BadPath", format!("{p} is a link or something else that is no ordinary file"));
        }
        if last {
            return Ok(Some(e));
        }
    }
    Ok(None)
}

pub async fn commit(c: &Console, person: &Who, j: &Json) -> Result<Json> {
    let d = draft(j)?;
    let w = may_write(c, &d.repository)?;
    let direct = j["direct"].as_bool().unwrap_or(false);
    if direct && !w.direct {
        return bad("NotAllowed", "here a commit goes to a new branch, for others to look at");
    }
    if d.branch.is_some() || !is_commit(&d.base) || d.changes.is_empty() {
        return bad("BadRequest", "there is nothing to commit");
    }
    if let Some(p) = d.changes.keys().find(|p| !w.source.folders.iter().any(|f| inside(p, f))) {
        return bad("NotAllowed", format!("this console may not write to {p}"));
    }
    let message = j["message"].as_str().unwrap_or_default().trim().replace("\r\n", "\n");
    let subject = message.lines().next().unwrap_or_default().trim().to_owned();
    if subject.is_empty() || message.len() > 4000 || message.contains('\0') {
        return bad("NoMessage", "say in a few words why you make this change");
    }
    let shown: BTreeMap<String, String> = serde_json::from_value(j["plans"].clone()).unwrap_or_default();

    let _one = c.turn(&d.repository).await?;
    let (s, files) = drafted(c, &d).await?;
    let m = mirror(c, w, &s.branch);
    let head = m.fetch().await.map_err(git)?;
    if head != d.base {
        return Err(moved(&s.branch));
    }
    // What is committed is what was seen: the same files on the same commit, with the same plan.
    let again = plans(c, person, &d, &s, files).await?;
    let hash = |p: &Json| {
        let of = |v: &Json| v.as_str().unwrap_or_default().to_owned();
        (of(&p["target"]), of(&p["plan"]["hash"]))
    };
    let now: BTreeMap<String, String> = again["plans"].as_array().into_iter().flatten().map(hash).collect();
    if now.values().any(String::is_empty) {
        return bad("Broken", "the plan finds mistakes in these files. Correct them first");
    }
    if now != shown {
        let f = Fault::new("PlanChanged", "the plan is another one by now. Nothing was committed");
        return Err(f.fix("look at the new plan").into());
    }

    let mut text = format!("{message}\n\n");
    for (target, hash) in &now {
        text += &format!("Kermanich-Plan: {target} {hash}\n");
    }
    let id = write(c, &m, &d, &person.name, &text).await?;
    let branch = if direct { s.branch.clone() } else { branch_for(&person.name, &subject, &id[..8]) };
    let to = format!("{id}:refs/heads/{branch}");
    if direct {
        // As late as possible: nothing can be taken back after the push.
        may_deploy(c, person, &d, &s).await?;
    }
    // Never with force. If somebody was faster, the server refuses, and so do hooks and protected branches.
    let pushed = m.run(&["push", "--porcelain", "--", &d.repository, &to], None, PUSH).await;
    if let Err(e) = pushed {
        let late = ["[rejected]", "non-fast-forward", "fetch first", "cannot lock ref"];
        if direct && late.iter().any(|l| e.said.contains(l)) && !e.said.contains("hook declined") {
            return Err(moved(&s.branch));
        }
        let f = Fault::new("PushRefused", "the repository did not take the commit. Nothing was changed");
        return Err(f.fix(said_by_server(&e.said)).into());
    }
    if direct {
        // Only so that nobody waits half a minute. The core would find the commit by itself.
        let q = Console::as_person(person, Request::Sync { target: None });
        let live = c.live.clone();
        tokio::spawn(async move { live.ask(&q).await });
    }
    Ok(json!({"commit": id, "branch": branch, "direct": direct, "into": s.branch}))
}
/// What a hook or a protected branch says to people. Without such words, all that git said.
fn said_by_server(all: &str) -> String {
    let words = all.lines().filter_map(|l| l.strip_prefix("remote:")).map(str::trim);
    let words: Vec<&str> = words.filter(|l| !l.is_empty()).collect();
    if words.is_empty() { all.to_owned() } else { words.join("\n") }
}
/// `kermanich/alice/more-copies-1a2b3c4d`: says who and what, and never meets another branch.
fn branch_for(person: &str, subject: &str, short: &str) -> String {
    let plain = |t: &str, most: usize| {
        let (l, mut out) = (t.to_lowercase(), String::new());
        for w in l.split(|c: char| !c.is_ascii_alphanumeric()).filter(|w| !w.is_empty()) {
            if out.len() + w.len() >= most {
                break;
            }
            out += if out.is_empty() { "" } else { "-" };
            out += w;
        }
        if out.is_empty() { "change".into() } else { out }
    };
    format!("kermanich/{}/{}-{short}", plain(person, 40), plain(subject, 50))
}

/// Makes the commit in our own copy. Nobody else sees it before the push.
async fn write(c: &Console, m: &Mirror, d: &Draft, person: &str, text: &str) -> Result<String> {
    let mut b = [0; 8];
    getrandom::fill(&mut b).expect("the kernel has random numbers");
    let index = m.dir.join(format!("index-{:016x}", u64::from_ne_bytes(b)));
    let made = write_with(c, m, d, person, text, &index.to_string_lossy()).await;
    let _ = std::fs::remove_file(&index);
    made
}
async fn write_with(
    c: &Console,
    m: &Mirror,
    d: &Draft,
    person: &str,
    text: &str,
    index: &str,
) -> Result<String> {
    let run = async |args: &[&str], input: Option<String>| -> Result<String> {
        let o = m.run_with(args, input, LOCAL, &[("GIT_INDEX_FILE", index)]).await.map_err(git)?;
        Ok(String::from_utf8_lossy(&o).trim().to_owned())
    };
    run(&["read-tree", &d.base], None).await?;
    let mut changed = false;
    for (path, new) in &d.changes {
        let there = ordinary(m, &d.base, path).await?;
        let Some(new) = new else {
            if there.is_some() {
                run(&["update-index", "--force-remove", "--", path], None).await?;
                changed = true;
            }
            continue;
        };
        let old = match &there {
            Some(e) => m.read(&[e]).await.map_err(git)?.remove(0),
            None => vec![],
        };
        if let Some(what) = secret_in(new, &String::from_utf8_lossy(&old)) {
            let f = Fault::new("LooksLikeASecret", format!("{path} seems to hold {what}"));
            let fix = "nothing was committed. Describe a `Secret`, and give its value on its page";
            return Err(f.fix(fix).into());
        }
        if there.is_some() && old == new.as_bytes() {
            continue;
        }
        changed = true;
        let blob = run(&["hash-object", "-w", "--stdin"], Some(new.clone())).await?;
        let mode = there.map_or("100644".into(), |e| e.mode);
        run(&["update-index", "--add", "--cacheinfo", &format!("{mode},{blob},{path}")], None).await?;
    }
    if !changed {
        return bad("NoChange", "these files are the same as in the repository");
    }
    let tree = run(&["write-tree"], None).await?;
    let installation = c.live.installation().unwrap_or_else(|| "kermanich".into());
    let (name, email) = match c.config.people.get(person) {
        Some(p) => (p.name.clone(), p.email.clone()),
        None => (person.to_owned(), format!("{person}@{installation}.invalid")),
    };
    let env = [
        ("GIT_AUTHOR_NAME", name.as_str()),
        ("GIT_AUTHOR_EMAIL", email.as_str()),
        ("GIT_COMMITTER_NAME", "kermanich console"),
        ("GIT_COMMITTER_EMAIL", &format!("ui@{installation}.invalid")),
    ];
    let args = ["commit-tree", &tree, "-p", &d.base, "-F", "-"];
    let o = m.run_with(&args, Some(text.into()), LOCAL, &env).await.map_err(git)?;
    let id = String::from_utf8_lossy(&o).trim().to_owned();
    if is_commit(&id) { Ok(id) } else { bad("GitFailed", "git made no commit") }
}

/// One side of a change. What cannot be read is not the same as what is not there.
#[derive(Clone, Debug, PartialEq)]
enum Side {
    Absent,
    Text(String),
    Odd(String),
}
impl Side {
    fn text(&self) -> Option<&str> {
        match self {
            Side::Text(t) => Some(t),
            _ => None,
        }
    }
    fn odd(&self) -> Option<&str> {
        match self {
            Side::Odd(why) => Some(why),
            _ => None,
        }
    }
}
async fn side(m: &Mirror, at: &str, f: &str) -> Result<Side> {
    let e = match ordinary(m, at, f).await {
        Ok(None) => return Ok(Side::Absent),
        Ok(Some(e)) => e,
        Err(no) if no.1.code == "BadPath" => return Ok(Side::Odd(no.1.text)),
        // Git has failed, and that says nothing about the file.
        Err(no) => return Err(no),
    };
    if e.size > LARGEST as u64 {
        return bad("TooLarge", format!("{f} is too large to show"));
    }
    let b = m.read(&[&e]).await.map_err(git)?.remove(0);
    Ok(String::from_utf8(b).map_or_else(|_| Side::Odd(format!("{f} is not UTF-8 text")), Side::Text))
}
type Changed = (String, Side, Side);
/// Files before and after one commit.
async fn difference(m: &Mirror, id: &str) -> Result<(Commit, Vec<Changed>)> {
    if !is_commit(id) || !m.has(id).await.map_err(git)? {
        return bad("NotFound", "there is no such commit on this branch");
    }
    let mut l = m.log(id, &[], 1).await.map_err(git)?;
    let Some(commit) = l.pop() else { return bad("NotFound", "there is no such commit") };
    let parents = m.text(&["rev-list", "--parents", "-n1", id]).await.map_err(git)?;
    let parents: Vec<&str> = parents.split(' ').skip(1).collect();
    if parents.len() > 1 {
        return bad("Merge", "this commit joins two branches. Look at the commits that it brought");
    }
    let mut out = vec![];
    for f in commit.files.iter().take(MOST_FILES) {
        let old = match parents.first() {
            Some(p) => side(m, p, f).await?,
            None => Side::Absent,
        };
        let new = side(m, id, f).await?;
        out.push((f.clone(), old, new));
    }
    Ok((commit, out))
}
async fn seen(c: &Console, d: &Draft) -> Result<(Mirror, String, Source)> {
    let w = may_write(c, &d.repository)?;
    let s = load(c, d, &d.folder, None, false).await?;
    let m = mirror(c, w, &s.branch);
    let head = match m.newest(HEAD).await {
        Ok(h) if h == s.commit => h,
        _ => m.fetch().await.map_err(git)?,
    };
    Ok((m, head, s))
}
pub async fn show(c: &Console, j: &Json) -> Result<Json> {
    let d = draft(j)?;
    let _one = c.turn(&d.repository).await?;
    let (m, _, _) = seen(c, &d).await?;
    let (commit, files) = difference(&m, j["commit"].as_str().unwrap_or_default()).await?;
    let files = files.iter().map(|(p, old, new)| {
        json!({"path": p, "old": old.text(), "new": new.text(), "odd": old.odd().or(new.odd())})
    });
    Ok(json!({"commit": json::commit(&commit), "files": files.collect::<Json>()}))
}
/// A draft that takes one commit back. It is planned and committed like any other change.
pub async fn revert(c: &Console, j: &Json) -> Result<Json> {
    let d = draft(j)?;
    let _one = c.turn(&d.repository).await?;
    let (m, head, s) = seen(c, &d).await?;
    let id = j["commit"].as_str().unwrap_or_default();
    let (commit, files) = difference(&m, id).await?;
    if commit.files.len() > MOST_FILES {
        return bad("TooLarge", "this commit changed too many files. Use git");
    }
    let mut changes = BTreeMap::new();
    for (path, old, new) in files {
        if !plain_path(&path) {
            return bad("BadPath", format!("{path} is no YAML file. Use git"));
        }
        if let Some(why) = old.odd().or(new.odd()) {
            return bad("CannotRead", format!("{why}, so it cannot be taken back here. Use git"));
        }
        let now = side(&m, &head, &path).await?;
        if now != new {
            return bad("Changed", format!("{path} has been changed again since. Take it back by hand"));
        }
        changes.insert(path, old.text().map(str::to_owned));
    }
    let message = format!("Revert \"{}\"\n\nThis reverts commit {id}.", commit.subject);
    Ok(json!({"base": head, "branch": s.branch, "changes": changes, "message": message}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn paths() {
        for ok in ["targets/dev/a.yaml", "packages/shop/ä b.yml", "a.yaml"] {
            assert!(plain_path(ok), "{ok}");
        }
        let odd = ["a\n.yaml", "a\0.yaml", "a:b.yaml", "a\\b.yaml", "", "-a.yaml", "a/.x.yaml"];
        let ways = ["../a.yaml", "a/../b.yaml", "/a.yaml", "a//b.yaml", "a.sh", ".git/x.yaml"];
        for no in odd.iter().chain(&ways) {
            assert!(!plain_path(no), "{no:?}");
        }
        assert!(inside("a/b", "a") && inside("a", "a") && !inside("ab/c", "a"));
    }
    #[test]
    fn secrets_are_noticed_in_new_lines_only() {
        let key = format!("t: {}{}", "glpat-", "a".repeat(20));
        assert_eq!(secret_in(&key, ""), Some("a token of GitLab"));
        assert_eq!(secret_in(&key, &key), None);
        assert_eq!(secret_in("image: x/sk_live\nnote: ghp_short", ""), None);
    }
    #[test]
    fn names_of_branches() {
        let b = branch_for("Alice B.", "More copies, for ~winter~!", "1a2b3c4d");
        assert_eq!(b, "kermanich/alice-b/more-copies-for-winter-1a2b3c4d");
        assert_eq!(branch_for("ж", "ж", "1"), "kermanich/change/change-1");
        assert!(branch_for(&"x".repeat(99), &"y ".repeat(99), "1").len() < 120);
        assert!(kermanich_gitsync::trust::branch_name(&branch_for("a", "b..c.lock", "1")));
    }
}
