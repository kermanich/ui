//! `/etc/kermanich/ui.yaml`. Without the file everything has its default, and nothing can commit.
//!
//! ```yaml
//! listen: 127.0.0.1:7600            # only addresses of this machine itself
//! names: [console.example.com]      # host names that a TLS proxy on this machine passes on
//! people:                           # authors of commits
//!   alice: {name: Alice, email: alice@example.com}
//! commits:                          # repositories that may be written to
//!   - repository: https://git.example.com/shop.git
//!     folders: [targets, packages]
//!     direct: false                 # true: people may commit to the branch that is applied
//!     credentials: /etc/kermanich/ui/shop.credentials
//! ```
use kermanich_file::known;
use kermanich_gitsync::trust::{Source, read_sources};
use kermanich_model::{Value, value::Map};
use std::{collections::BTreeMap, net::SocketAddr};

#[derive(Clone, Debug)]
pub struct Config {
    pub listen: SocketAddr,
    pub names: Vec<String>,
    pub people: BTreeMap<String, Person>,
    pub commits: Vec<Writable>,
    /// Names that nobody knows, one sentence for each. They do nothing.
    pub unknown: Vec<String>,
}
#[derive(Clone, Debug, PartialEq)]
pub struct Person {
    pub name: String,
    pub email: String,
}
#[derive(Clone, Debug)]
pub struct Writable {
    /// The branch in here means nothing: it is always the one that the core applies.
    pub source: Source,
    pub direct: bool,
}
impl Default for Config {
    fn default() -> Config {
        Config {
            listen: SocketAddr::from(([127, 0, 0, 1], 7600)),
            names: vec![],
            people: BTreeMap::new(),
            commits: vec![],
            unknown: vec![],
        }
    }
}

pub fn read(name: &str, text: &[u8]) -> Result<Config, String> {
    let docs = kermanich_file::parse(name, text).map_err(|e| e.to_string())?;
    let mut c = Config::default();
    let Some(doc) = docs.first() else { return Ok(c) };
    let bad = |what: String| format!("{name}: {what}");
    c.unknown = known::unknown(name, doc, known::UI);
    let top = doc.value.as_map().filter(|_| docs.len() == 1);
    for (k, v) in top.ok_or_else(|| bad("needs one document with named settings".into()))? {
        match k.as_str() {
            "listen" => {
                let a = v.as_text().and_then(|t| t.parse::<SocketAddr>().ok());
                c.listen = a.ok_or_else(|| bad("`listen` is an address with a port".into()))?;
                if !c.listen.ip().is_loopback() {
                    let why = "`listen` must be an address of this machine itself, such as 127.0.0.1:7600. \
                               The console has no TLS. Use ssh -L, or a proxy with TLS and `names`";
                    return Err(bad(why.into()));
                }
            }
            "names" => {
                let one = |v: &Value| {
                    let n = v.as_text()?.to_ascii_lowercase();
                    let ok =
                        !n.is_empty() && n.chars().all(|c| c.is_ascii_alphanumeric() || ".-:".contains(c));
                    ok.then_some(n)
                };
                let l = v.as_list().and_then(|l| l.iter().map(one).collect::<Option<Vec<_>>>());
                c.names = l.ok_or_else(|| bad("`names` is a list of host names".into()))?;
            }
            "people" => {
                let of = |v: &Value, k: &str| {
                    let t = v.get(k)?.as_text()?.trim().to_owned();
                    (!t.is_empty() && !t.contains(['<', '>', '\n', '\0'])).then_some(t)
                };
                for (login, p) in v.as_map().ok_or_else(|| bad("`people` maps logins".into()))? {
                    let (Some(name), Some(email)) = (of(p, "name"), of(p, "email")) else {
                        return Err(bad(format!("people.{login}: write {{name: …, email: …}}")));
                    };
                    c.people.insert(login.clone(), Person { name, email });
                }
            }
            "commits" => {
                for w in v.as_list().ok_or_else(|| bad("`commits` is a list".into()))? {
                    c.commits.push(writable(name, w)?);
                }
            }
            _ => {} // It is in `unknown`.
        }
    }
    Ok(c)
}
/// The rules for addresses, folders and paths are those of `sources.yaml`.
fn writable(name: &str, v: &Value) -> Result<Writable, String> {
    let mut m: Map = v.as_map().cloned().ok_or(format!("{name}: an entry of `commits` is a map"))?;
    // The others are in `unknown`. Without `direct` there is a pull request, so nothing opens by a slip.
    m.retain(|k, _| known::UI.contains(&format!("commits.*.{k}").as_str()) || k == "folders");
    let direct = match m.remove("direct") {
        None => false,
        Some(d) => d.as_bool().ok_or(format!("{name}: `direct` is true or false"))?,
    };
    if m.contains_key("branch") {
        return Err(format!("{name}: `branch` belongs into sources.yaml: commits go where the core reads"));
    }
    let list = Value::map([("sources", Value::List(vec![Value::Map(m)]))]);
    let source = read_sources(name, &kermanich_file::format::write(&list, None).into_bytes())?.remove(0);
    Ok(Writable { source, direct })
}

#[cfg(test)]
mod tests {
    use super::*;
    /// The core lies beside this repository, with the docs of all of them.
    #[test]
    fn docs_show_a_file_that_can_be_read() {
        let page = include_str!("../../../../core/docs/reference/settings.md");
        let part = page.split_once("\n## /etc/kermanich/ui.yaml\n").unwrap().1;
        let yaml = part.split_once("```yaml part\n").unwrap().1.split_once("```").unwrap().0;
        let c = read("ui.yaml", yaml.as_bytes()).unwrap();
        assert_eq!(
            (c.listen, c.names.len(), c.people.len(), c.commits.len()),
            (Config::default().listen, 1, 1, 1)
        );
    }
    #[test]
    fn what_is_accepted() {
        let ok = |t: &str| read("ui.yaml", t.as_bytes()).unwrap();
        assert_eq!(ok("").listen.port(), 7600);
        let c = ok("listen: \"[::1]:80\"\nnames: [UI.example.com]\npeople: {a: {name: A B, email: a@x}}\n\
                    commits:\n  - {repository: \"file:///srv/x.git\", folders: [targets], direct: true}\n");
        assert_eq!((c.names[0].as_str(), c.people["a"].name.as_str()), ("ui.example.com", "A B"));
        assert!(c.commits[0].direct && c.unknown.is_empty());
        let c = ok("lisen: 1\ncommits:\n  - {repository: \"file:///x\", folders: [a], direkt: true}\n");
        assert!(!c.commits[0].direct && c.listen.port() == 7600);
        assert_eq!(
            c.unknown,
            [
                "ui.yaml:1: `lisen` is not known here. Did you mean `listen`?",
                "ui.yaml:3: `commits.0.direkt` is not known here. Did you mean `direct`?"
            ]
        );
        for bad in [
            "listen: 0.0.0.0:7600",
            "listen: 192.168.1.2:7600",
            "listen: \"[::]:7600\"",
            "listen: 7600",
            "names: [a b]",
            "people: {a: {name: \"x <y>\", email: z}}",
            "commits:\n  - {repository: \"ext::sh\", folders: [a]}",
            "commits:\n  - {repository: \"file:///x\", folders: [..]}",
            "commits:\n  - {repository: \"file:///x\", folders: [a], branch: b}",
            "commits:\n  - {repository: \"file:///x\", folders: [a], direct: 1}",
        ] {
            assert!(read("ui.yaml", bad.as_bytes()).is_err(), "{bad}");
        }
    }
}
