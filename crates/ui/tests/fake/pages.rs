//! Answers for the pages of rollouts, machines, clouds and the network. `X` stands in every text that
//! somebody else could have written.
use kermanich_model::{Object, Origin, Value};
use kermanich_proto::{
    Fault,
    approval::Approver,
    change::*,
    client::{Listed, Reply, Request, WhyLine},
    cloud::*,
    cluster::*,
    exchange::TargetStatus,
    health::{Answer, Judgement, Measure, State},
    look::*,
};
use std::collections::BTreeMap;

pub const X: &str = "<img src=x onerror=alert(1)>\u{202e}\"'&{{1}}";
fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64
}
const NS: &str = "/team-0/shop-0";
const SHOP: &str = "Service/service-1";
const MIN: u64 = 60_000;

fn shop() -> Listed {
    let id = |n: u128| kermanich_model::Id::from_parts(1, n);
    let (kind, name) = SHOP.split_once('/').unwrap();
    let object = Object {
        id: id(1),
        kind: kind.into(),
        definition: "core/Service@1.0.0".into(),
        namespace: id(2),
        name: name.into(),
        owner: None,
        origin: Origin { file: X.into(), line: 1, ..Origin::default() },
        spec: Value::Text(X.into()),
        spec_version: 1,
        status: Value::Null,
        engine_state: Value::Null,
        state: kermanich_model::State::Wanted,
        conditions: vec![],
        revision: 1,
        created: now() - MIN,
    };
    Listed { namespace: NS.into(), object }
}
fn rollout() -> RolloutView {
    let n = now();
    let answer = |state, value, events, seen| Answer {
        state,
        value,
        events,
        seen,
        newest: n - 4_000,
        source: "live".into(),
        reason: if state == State::Partial { X.into() } else { String::new() },
    };
    let check = |measure, limit, judgement, a: Answer| CheckView {
        measure,
        limit,
        reporters: 4,
        early: a.clone(),
        answer: a,
        judgement,
        quiet: false,
    };
    let version = |v: &str, weight, checks| VersionView {
        version: v.repeat(16),
        weight,
        live: 3,
        ready: 3,
        trouble: X.into(),
        checks,
    };
    let new = vec![
        check(Measure::Errors, 10_000, Judgement::Good, answer(State::Value, Some(2_100), 4_812, 4)),
        check(Measure::Time, 1_000, Judgement::Unknown, answer(State::Partial, Some(180), 900, 3)),
        check(Measure::Copies, 0, Judgement::Unknown, answer(State::NoData, None, 0, 0)),
    ];
    RolloutView {
        namespace: NS.into(),
        object: SHOP.into(),
        now: n,
        run: Some(RolloutRun {
            id: "r1".into(),
            to: "a".repeat(16),
            from: Some("b".repeat(16)),
            stage: "Hold".into(),
            step: 1,
            since: n - 20_000,
            started: n - 2 * MIN,
            stuck: Some((X.into(), n - 15_000)),
        }),
        rules: RolloutRules {
            steps: vec![5, 25, 50],
            first_ms: 15_000,
            hold_ms: MIN,
            watch_ms: 3 * MIN,
            deadline_ms: 10 * MIN,
            goes_back: true,
            one_only: false,
            before: vec![(format!("Job/{X}"), Some("Succeeded".into()))],
            after: vec![],
        },
        says: X.into(),
        fix: String::new(),
        wanted_copies: 3,
        versions: vec![version("a", Some(25), new), version("b", Some(75), vec![])],
        stable: Some("b".repeat(16)),
        previous: Some("c".repeat(16)),
        rejected: vec![RejectedView { version: "d".repeat(16), why: X.into(), at: n - 90 * MIN }],
        untested: None,
        last: X.into(),
        claims: vec![ClaimView {
            id: "op-c".into(),
            kind: ClaimKind::Pause,
            value: 0,
            until: n + 50 * MIN,
            by: X.into(),
            reason: X.into(),
        }],
    }
}
fn network() -> NetworkView {
    let way = |who: Option<&str>, what: &str, port| Way {
        who: who.map(|w| (NS.into(), w.into())),
        what: what.into(),
        port,
        udp: false,
        because: Because {
            namespace: NS.into(),
            object: SHOP.into(),
            path: X.into(),
            file: format!("packages/{X}.yaml"),
            line: 12,
        },
    };
    NetworkView {
        enforced: true,
        by_default: false,
        policies: vec![(NS.into(), format!("NetworkPolicy/{X}"))],
        callers: vec![way(Some(SHOP), "", Some(8080)), way(None, X, None)],
        callees: vec![way(Some("Postgres/postgres-0"), "", Some(5432))],
    }
}
fn versions() -> Versions {
    let n = now();
    let target = |folder: &str, health: &str| TargetStatus {
        folder: folder.into(),
        namespace: "/web".into(),
        commit: "e".repeat(40),
        health: health.into(),
        since: n - 5 * MIN,
        versions: BTreeMap::from([("Service/web".into(), "a".repeat(16))]),
        rejected: match health {
            "broken" => BTreeMap::from([("d".repeat(16), X.into())]),
            _ => BTreeMap::new(),
        },
    };
    let group = |name: &str, targets: &[(&str, &str)]| GroupView {
        name: name.into(),
        policy: "auto".into(),
        targets: targets.iter().map(|(f, i)| ((*f).into(), (*i).into())).collect(),
    };
    let one = |name: &str, targets| InstallationView { name: name.into(), told: n - 3 * MIN, targets };
    Versions {
        installation: "dev".into(),
        installations: vec![
            one("dev", vec![target("targets/dev", "healthy")]),
            one("eu", vec![target("targets/eu", "broken")]),
        ],
        promotions: vec![PromotionView {
            namespace: NS.into(),
            object: "Promotion/web".into(),
            package: "packages/web".into(),
            newest: "e".repeat(40),
            groups: vec![
                group("canary", &[("targets/dev", "dev")]),
                group(X, &[("targets/eu", "eu")]),
                group("rest", &[("targets/us", "us")]),
            ],
            trouble: X.into(),
            pins: BTreeMap::from([
                ("targets/dev".into(), "e".repeat(40)),
                ("targets/eu".into(), "f".repeat(40)),
            ]),
        }],
    }
}
fn runs() -> Vec<RunView> {
    let n = now();
    let step = |id: &str, phase, text: &str| Step {
        id: id.into(),
        phase,
        started: if phase == Phase::Planned { 0 } else { n - 2 * MIN },
        ended: if phase == Phase::Done { n - MIN } else { 0 },
        text: text.into(),
    };
    let run = |id: &str, object: &str, phase, waits_for: Vec<String>| RunView {
        id: id.into(),
        namespace: NS.into(),
        object: object.into(),
        phase,
        inputs: Value::map([("version", Value::text(X))]),
        steps: vec![
            step("tell", Phase::Done, ""),
            step("smoke", Phase::Running, X),
            step("rest", Phase::Planned, ""),
        ],
        text: X.into(),
        started: n - 3 * MIN,
        ended: if phase == Phase::Failed { n - MIN } else { 0 },
        asked: Asked { by: X.into(), from: AskedFrom::Person, reason: String::new() },
        home: "dev".into(),
        waits_for,
    };
    vec![
        run("run-1", "Promotion/web", Phase::Running, vec!["us".into()]),
        run("run-2", "Workflow/release", Phase::Failed, vec![]),
    ]
}
pub fn nodes() -> Vec<NodeView> {
    let states = [
        "ready",
        "ready",
        "joining",
        "draining",
        "silent",
        "unreachable",
        "lost",
        "dead",
        "blocked",
        "locked",
    ];
    let node = |(i, s): (usize, &&str)| NodeView {
        name: format!("n{}", i + 1),
        id: format!("id-{i}"),
        state: (*s).into(),
        why: if *s == "ready" { String::new() } else { X.into() },
        since: now() - 7 * MIN,
        labels: BTreeMap::from([("zone".into(), X.into())]),
        copies: i as u32,
        cpu_milli: (500 * i as u64, 4_000),
        memory_bytes: (i as u64 * (1 << 29), 8 << 30),
        address: format!("100.64.{}.1", i + 1),
        boot: format!("boot-{i}"),
        fingerprint: format!("SHA256:{}", (0..32).map(|i| format!("{:02x}", i * 7 + 3)).collect::<String>()),
        left: if *s == "draining" { vec![X.into(), "Volume/uploads stays here".into()] } else { vec![] },
        program: Default::default(),
        processor: "amd64".into(),
    };
    states.iter().enumerate().map(node).collect()
}
fn cloud() -> CloudStatus {
    let n = now();
    let place =
        |account: &str| Place { cloud: "aws".into(), account: account.into(), region: "eu-north-1".into() };
    let account = |a: &str, manage| AccountUse {
        place: place(a),
        folder: "targets/aws".into(),
        manage,
        correct: false,
        objects: 41,
        oldest_look: n - 4 * MIN,
        kinds: Default::default(),
        missing: vec![X.into()],
    };
    let drift = |path: &str, correctable| Drift {
        path: path.into(),
        wanted: Value::text(X),
        found: Value::List(vec![Value::text("0.0.0.0/0")]),
        since: n - 30 * MIN,
        by: Some(X.into()),
        correctable,
    };
    CloudStatus {
        accounts: vec![account("000000000001", true), account("000000000002", false)],
        budgets: vec![BudgetUse {
            place: place("000000000001"),
            api: "ec2".into(),
            rate_milli: 4_500,
            calls: 1_204,
            throttled: 3,
            waiting: 2,
            waited_ms: 9_000,
        }],
        drift: vec![
            (SHOP.into(), vec![drift("spec.tags.team", true), drift("spec.ingress.0", false)], 2),
            (format!("Bucket/{X}"), vec![], 1),
        ],
        strays: vec![Stray {
            place: place("000000000001"),
            what: X.into(),
            object: X.into(),
            since: n - 50 * MIN,
        }],
        swept: vec![],
    }
}

/// What the test core says to the questions of these pages, and which changes it takes note of.
pub fn answer(q: &Request, grants: &[GrantView], note: &dyn Fn(&str)) -> Option<Result<Reply, Fault>> {
    let done = |t: String| {
        note(&t);
        Some(Ok(Reply::Done(t)))
    };
    Some(Ok(match q {
        Request::Get { .. } => Reply::Objects { revision: 1, objects: vec![shop()] },
        Request::Copies { .. } => Reply::Copies(vec![]),
        Request::Why { .. } => Reply::Why(vec![WhyLine { what: X.into(), cause: X.into(), next: X.into() }]),
        Request::Look(Question::Rollouts { .. }) => Reply::Look(Told::Rollouts(vec![rollout()])),
        Request::Look(Question::Network { .. }) => Reply::Look(Told::Network(network())),
        Request::Look(Question::Versions) => Reply::Look(Told::Versions(versions())),
        Request::Look(Question::Machine { .. }) => Reply::Look(Told::Machine(vec![OnMachine {
            namespace: NS.into(),
            object: SHOP.into(),
            copy: "copy-1".into(),
            state: X.into(),
            ready: false,
            created: now() - 5 * MIN,
            volumes: vec![format!("Volume/{X}")],
        }])),
        Request::Look(Question::Pulls) => Reply::Look(Told::Pulls(vec![PullView {
            repository: "example/shop".into(),
            number: 12,
            head: "e".repeat(40),
            branch: X.into(),
            planned_at: now() - MIN,
            targets: vec![kermanich_proto::exchange::PlannedTarget {
                folder: "targets/dev".into(),
                hash: "h".into(),
                broken: vec![X.into()],
                lines: vec![X.into(), "change Service/shop spec.copies".into()],
                counts: BTreeMap::new(),
                loses: vec![X.into()],
                risky: vec![],
                happened: vec![],
            }],
            merged: None,
            merged_at: 0,
        }])),
        Request::WorkflowRuns { .. } => Reply::WorkflowRuns(runs()),
        Request::Operations { .. } => Reply::Operations(vec![]),
        Request::Approvers => Reply::Approvers(vec![Approver {
            name: X.into(),
            key: "ssh-ed25519 AAAA".into(),
            namespaces: vec!["/".into()],
            hardware: false,
        }]),
        Request::Reach { from, to, .. } => Reply::Why(vec![WhyLine {
            what: format!("{from} does not reach {to}"),
            cause: X.into(),
            next: format!("add `- {{ref: {to}}}` to `uses` of {from}"),
        }]),
        Request::Cloud(CloudRequest::Status) => Reply::Cloud(CloudReply::Status(cloud())),
        Request::Cloud(CloudRequest::Doctor { .. }) => {
            note("doctor");
            Reply::Cloud(CloudReply::Doctor(vec![RoleCheck {
                place: cloud().accounts[0].place.clone(),
                role: kermanich_proto::cloud::Role::Writer,
                problem: Some(Fault::new("Denied", X).fix(X)),
                missing: vec![X.into()],
            }]))
        }
        Request::Cluster(q) => Reply::Cluster(match q {
            ClusterRequest::Grants => ClusterReply::Grants(grants.to_vec()),
            ClusterRequest::Members => ClusterReply::Members(
                ["alpha", X, "gamma"]
                    .iter()
                    .enumerate()
                    .map(|(i, name)| MemberView {
                        name: (*name).into(),
                        id: u64::MAX - i as u64,
                        address: X.into(),
                        leads: i == 0,
                        votes: true,
                        applied: (i < 2).then_some((1_000, 40)),
                        program: None,
                        secrets: None,
                    })
                    .collect(),
            ),
            ClusterRequest::Nodes => ClusterReply::Nodes(nodes()),
            ClusterRequest::Alerts => ClusterReply::Alerts(alerts()),
            ClusterRequest::TestAlerts => {
                note("alert test");
                ClusterReply::Alerts(alerts())
            }
            ClusterRequest::QuietAlerts { alert, for_ms, reason } => {
                note(&format!("quiet {} {for_ms} {reason}", alert.as_deref().unwrap_or("all")));
                ClusterReply::Alerts(alerts())
            }
            ClusterRequest::AddNode { name, .. } | ClusterRequest::AddMember { name } => {
                note(&format!("token for {name}"));
                ClusterReply::Token("kj1.secret-token".into())
            }
            ClusterRequest::Drain { name, reason, for_ms } => {
                note(&format!("drain {name} {for_ms} {reason}"));
                ClusterReply::Nodes(nodes())
            }
            ClusterRequest::ConfirmDead { name, boot, reason } => {
                note(&format!("dead {name} {boot} {reason}"));
                ClusterReply::Nodes(nodes())
            }
            ClusterRequest::AcceptNode { name, fingerprint } => {
                note(&format!("accept {name} {fingerprint}"));
                ClusterReply::Nodes(nodes())
            }
            _ => return None,
        }),
        Request::Claim { label, kind, value, for_ms, reason, .. } => {
            return done(format!("claim {label} {kind:?} {value} {for_ms} {reason}"));
        }
        Request::Cancel { id } => return done(format!("cancel {id}")),
        Request::Rollout { label, order, reason, .. } => {
            return done(format!("rollout {label} {order:?} {reason}"));
        }
        Request::StartWorkflow { name, inputs, .. } => return done(format!("start {name} {inputs:?}")),
        _ => return None,
    }))
}

pub fn alerts() -> AlertsView {
    let now = now();
    let alert = |name: &str, text: &str, next: &str, urgent, ended| AlertView {
        name: name.into(),
        text: text.into(),
        next: next.into(),
        urgent,
        since: now - 3_600_000,
        ended,
        away: 0,
        docs: "https://kermanich.github.io/docs/next/alerts/machine-lost".into(),
    };
    let to = |name: &str, kind: &str, last, wrong: Option<&str>| ReceiverView {
        name: name.into(),
        kind: kind.into(),
        last,
        wrong: wrong.map(str::to_owned),
    };
    AlertsView {
        alerts: vec![
            alert(
                "machine:n3",
                "the machine n3 is lost",
                "kermanich node list, and look at the machine itself",
                true,
                0,
            ),
            alert(
                "full:n1/volumes",
                "the disk for volumes of n1 is 84 % full. At 100 % every volume there fails",
                "make room, or add a disk",
                false,
                0,
            ),
            alert(
                "ready:/shop/Service/checkout",
                "/shop/Service/checkout is not ready (CheckFailed)",
                "kermanich why Service/checkout -n /shop",
                true,
                now - 60_000,
            ),
        ],
        receivers: vec![
            to("chat", "webhook", now - 600_000, None),
            to("oncall", "mail", 0, Some("the mail server refuses the login with 535")),
            to("alive", "alive", now - 20_000, None),
        ],
        quiet: vec![QuietView {
            alert: Some("full:n1/volumes".into()),
            until: now + 7_200_000,
            by: "ann (ui)".into(),
            reason: "a new disk comes tomorrow".into(),
        }],
    }
}
