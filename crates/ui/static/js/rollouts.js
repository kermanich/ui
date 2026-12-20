// Rollouts: what is being tried out, by which numbers it is judged, and which version is where.
import { ask, change } from "./api.js";
import { act, at, count, dialog, empty, fault, fill, h, link, loading, short, sign, ticks, when } from "./dom.js";
import { guard } from "./rights.js";
import { runs } from "./runs.js";
import { now } from "./store.js";

const seconds = (ms) => (ms >= 5400000 ? `${Math.round(ms / 360000) / 10} h` : ms >= 90000 ? `${Math.round(ms / 6000) / 10} min` : `${Math.round(ms / 1000)} s`);
/** Today as a time of day, later with its date. */
const NAMES = { Copies: "Copies that are not ready or started again", Errors: "Requests that failed", Time: "Time within which 95 of 100 requests were answered" };
const value = (m, v) => (m === "Time" ? `${v} ms` : `${(v / 10000).toFixed(2).replace(/\.?0+$/, "")} %`);
const JUDGED = { Good: ["ok", "good"], Bad: ["bad", "too much"], Unknown: ["busy", "cannot tell"] };
const WHY = { Failed: "nobody could measure it", NoData: "too few requests to judge", Stale: "the newest number is too old", Partial: "not every node has reported" };

/** Share, limit, and where the number comes from. Nothing here is ever drawn as 0 because it is missing. */
function measured(c, time) {
  const a = c.answer, [kind, text] = JUDGED[c.judgement];
  return h("tr", {}, h("td", {}, NAMES[c.measure] ?? c.measure), h("td", { class: "n" }, a.value === null ? h("span", { class: "dim" }, "unknown") : h("b", { class: kind === "bad" ? "bad" : null }, value(c.measure, a.value))), h("td", { class: "n" }, `${value(c.measure, c.limit)} at most`), h("td", {}, sign(kind, text)),
    h("td", { class: "dim" }, [a.state !== "Value" ? WHY[a.state] : null, c.quiet ? "this is no mistake of the version" : null, c.measure === "Copies" ? count(a.events, "copy", "copies") : count(a.events, "request"), `${a.seen} of ${count(c.reporters, "node")} reported`, a.newest ? `newest ${seconds(Math.max(0, time - a.newest))} old` : "no number yet", a.reason || null].filter(Boolean).join(", ")));
}

/** All stages in order, so that it is clear what is done and what still comes. */
function stages(r) {
  const run = r.run, s = r.rules, first = run.stage === "Begin" || !run.from;
  const list = [...s.before.map(([j], i) => ["Before", i, `job ${j}`]), ...(first ? [["Begin", 0, "all copies start"]] : [...(s.one_only ? [] : [["First", 0, "one copy"]]), ...s.steps.filter((p) => p < 100).map((p, i) => ["Step", i, `${p} %`]), ["Batch", 0, "all copies"]]), ...(s.watch_ms && !first ? [["Watch", 0, `watch for ${seconds(s.watch_ms)}`]] : []), ...s.after.map(([j], i) => ["After", i, `job ${j}`])];
  const here = ["Prepare", "Move", "Hold"].includes(run.stage) ? ["Step", run.step] : [run.stage, ["Before", "After"].includes(run.stage) ? run.step : 0];
  const i = list.findIndex((x) => x[0] === here[0] && x[1] === here[1]), back = run.stage === "Back";
  return h("ol", { class: "stages", "aria-label": "Steps of this rollout" }, list.map(([, , text], n) => h("li", { class: back ? null : n < i ? "done" : n === i ? "now" : null, "aria-current": !back && n === i ? "step" : null }, text)), back ? h("li", { class: "now back", "aria-current": "step" }, "goes back") : null);
}
/** What the next version has to pass, from the description. */
function rules(r) {
  const s = r.rules, list = [...s.before.map(([j]) => `job ${j}`), s.one_only ? "the old copies stop first" : `one copy for ${seconds(s.first_ms)}`, ...s.steps.filter((p) => p < 100).map((p) => `${p} % for ${seconds(s.hold_ms)}`), "all copies", `watch for ${seconds(s.watch_ms)}`, ...s.after.map(([j]) => `job ${j}`)];
  return h("div", {}, h("h2", {}, "What the next version has to pass"), h("ol", { class: "stages" }, list.map((t) => h("li", {}, t))), h("p", { class: "dim" }, s.goes_back ? "A bad version goes back by itself." : "A bad version stops, and a person sends it back."));
}
const DOING = { Prepare: "copies for this step start", Move: "every node confirms the new split", Hold: "the numbers are watched" };

/** Traffic by version. The split is what the rollout wrote, not what was measured. */
function split(r) {
  const all = r.versions.filter((v) => v.weight !== null || v.ready), weighted = all.some((v) => v.weight !== null);
  const sum = all.reduce((n, v) => n + (weighted ? v.weight ?? 0 : v.ready), 0);
  if (!sum) return h("p", { class: "wait" }, "No copy serves.");
  const part = (v) => Math.round((weighted ? v.weight ?? 0 : v.ready) / sum * 100);
  return [h("div", { class: "split", role: "img", "aria-label": all.map((v) => `${part(v)} % to ${short(v.version)}`).join(", ") }, all.filter(part).map((v) => h("i", { class: v.version === r.run?.to ? "new" : null, style: { width: `${part(v)}%` } }, part(v) > 11 ? `${part(v)} % ${short(v.version)}` : ""))),
    weighted ? null : h("p", { class: "dim" }, "Every copy that serves gets the same.")];
}
const CLAIMS = { Pause: "Paused", Freeze: "Frozen", Hold: "Nothing is deleted", Scale: "Keeps copies" };
export function claimed(list, ns, again) {
  return list.map((c) => h("div", { class: "card wait" }, h("div", {}, sign("wait", null, true), h("b", {}, c.kind === "Scale" ? `At least ${count(c.value, "copy", "copies")}` : CLAIMS[c.kind] ?? c.kind), h("span", {}, `ends by itself at ${at(c.until)}`), h("span", { class: "dim right" }, c.by)),
    c.reason ? h("p", {}, c.reason) : null, c.kind === "Pause" ? h("p", { class: "dim" }, "A version that turns out bad still goes back.") : null, h("div", { class: "buttons" }, guard(act("End it now", async () => { await change("cancel", { id: c.id }); again(); }), "operator", ns))));
}

const ORDERS = { back: ["Go back", "The version before this one gets all traffic again. The new one counts as rejected until you ask for another try.", "danger"], retry: ["Try again", "The rejected version is tried once more from the first step.", "main"], skip: ["Go on anyway", "Goes to the next step now, also when the numbers are bad or unknown. More requests reach the new version then. From the next step on it is judged again, and can still go back.", "danger"] };
function order(what, ns, label, again) {
  const [text, about, colour] = ORDERS[what], why = h("input", { "aria-label": "Why", placeholder: "Others will read this in the audit log", maxlength: 300 });
  const d = dialog(`${text}: ${label}`, h("p", {}, about), h("label", { class: "field" }, h("span", {}, "Why"), why), h("div", { class: "buttons" }, act(text, async () => {
    await change("rollout", { ns, label, order: what, reason: why.value });
    d.close();
    again();
  }, { class: colour }), h("button", { on: { click: () => d.close() } }, "Cancel")));
  why.focus();
}
const HOLDS = { Pause: "A rollout or run stays at its step. A version that turns out bad still goes back.", Freeze: "No new version and no other planned change. What runs is kept running.", Hold: "Nothing of it is deleted.", Scale: "It keeps at least this many copies." };
export function claim(ns, label, again, kinds = Object.keys(HOLDS)) {
  const about = h("p", { class: "dim" }), kind = h("select", { "aria-label": "What", on: { change: () => show() } }, kinds.map((k) => h("option", { value: k }, { Pause: "Pause", Freeze: "Freeze", Hold: "Do not delete", Scale: "At least so many copies" }[k])));
  const hours = h("select", { "aria-label": "For how long" }, [["0.25", "15 minutes"], ["1", "1 hour"], ["4", "4 hours"], ["24", "1 day"], ["168", "7 days"]].map(([v, t]) => h("option", { value: v, selected: v === "1" }, t)));
  const many = h("input", { type: "number", min: 1, value: 3, "aria-label": "Copies" }), row = h("label", { class: "field" }, h("span", {}, "Copies"), many), why = h("input", { "aria-label": "Why", placeholder: "Others will read this", maxlength: 300 });
  const show = () => { fill(about, HOLDS[kind.value]); row.hidden = kind.value !== "Scale"; };
  show();
  const d = dialog(`Hold ${label}`, h("label", { class: "field" }, h("span", {}, "What"), kind), about, row, h("label", { class: "field" }, h("span", {}, "For"), hours), h("label", { class: "field" }, h("span", {}, "Why"), why),
    h("p", { class: "dim" }, "It ends by itself. Everybody sees it, and an operator can end it earlier."), h("div", { class: "buttons" }, act("Hold it", async () => {
      await change("claim", { ns, label, kind: kind.value, value: kind.value === "Scale" ? Number(many.value) : 0, hours: Number(hours.value), reason: why.value });
      d.close();
      again();
    }, { class: "main" }), h("button", { on: { click: () => d.close() } }, "Cancel")));
}

/** The whole rollout of one service. `full` is the tab of the object, otherwise a card of the list. */
export function rollout(r, again, full) {
  const ns = r.namespace, label = r.object, run = r.run, bad = r.rejected.at(-1), name = (v) => h("code", { title: v }, short(v));
  const back = run?.stage === "Back", stuck = run?.stuck, broken = !run && r.fix;
  const title = back ? ["Goes back to ", name(run.from?.version ?? run.from ?? "")] : run ? ["Version ", name(run.to), run.from ? " is tried out" : " starts"] : broken && bad && r.stable ? ["Version ", name(bad.version), " went back, version ", name(r.stable), " runs"] : broken ? "It stands still until a person decides" : r.stable ? ["Version ", name(r.stable), " is stable"] : "No version yet";
  const kind = back || broken ? "bad" : stuck ? "wait" : run ? "busy" : r.stable ? "ok" : "off";
  const orders = [run && !back ? ["skip"] : [], (run && !back && run.from) || (!run && r.previous) ? ["back"] : [], (broken && bad) || (!run && r.untested) ? ["retry"] : []].flat();
  const fresh = r.versions.filter((v) => v.checks.length);
  return h("section", { class: full ? "rollout" : "card rollout" }, h("div", {}, sign(kind, null, true), full ? h("h2", {}, title) : [link(ns, label, "rollout"), h("span", {}, title), h("span", { class: "dim right" }, ns)]),
    r.says ? h("p", {}, DOING[run?.stage] && !r.says.includes(DOING[run.stage]) && full ? h("span", { class: "dim" }, `${DOING[run.stage]}: `) : null, ticks(r.says)) : null, r.fix ? h("p", { class: "next" }, h("b", {}, "Next: "), ticks(r.fix)) : null,
    stuck ? h("div", { class: "card wait" }, h("b", {}, "Nobody can tell whether it is good"), h("p", {}, `${stuck[0]}, since ${at(stuck[1])}. It neither goes on nor back by itself until there are numbers, or the deadline passes.`)) : null,
    run ? stages(r) : null, claimed(r.claims, ns, again), r.versions.length > 1 || run ? split(r) : null,
    full && fresh.length ? h("div", { class: "x" }, h("h2", {}, "By what it is judged"), h("table", {}, h("tbody", {}, fresh.flatMap((v) => [h("tr", {}, h("th", { colspan: 5 }, v.version === run?.to ? "New version " : "Version before ", name(v.version))), v.checks.map((c) => measured(c, r.now))].flat()))), h("p", { class: "dim" }, "Since this step began. Only fresh and complete numbers let a version pass. Without numbers it waits.")) : null,
    full && r.versions.length ? h("div", { class: "x" }, h("h2", {}, "Versions with copies"), h("table", {}, h("thead", {}, h("tr", {}, ["Version", "", "Traffic", "Ready", "Trouble"].map((t) => h("th", {}, t)))), h("tbody", {}, r.versions.map((v) => h("tr", {}, h("td", {}, name(v.version)), h("td", {}, v.version === run?.to ? "new" : v.version === r.stable ? "stable" : ""), h("td", {}, v.weight === null ? "by copies" : `${v.weight} %`), h("td", {}, `${v.ready} of ${v.live}`), h("td", { class: "wrap" }, ticks(v.trouble))))))) : null,
    !full && bad && !run && !r.says.includes(bad.why) ? h("p", { class: "dim" }, name(bad.version), " went back ", when(bad.at), ": ", bad.why) : null,
    full && r.rejected.length ? h("div", {}, h("h2", {}, "Versions that went back"), h("ul", { class: "plain" }, [...r.rejected].reverse().map((x) => h("li", {}, sign("bad", null, true), name(x.version), " ", when(x.at), ": ", h("b", {}, ticks(x.why)))))) : null,
    full && !run ? rules(r) : null,
    r.untested ? h("p", { class: "note" }, "Version ", name(r.untested[0]), ` could not be tested, ${count(r.untested[1], "time")} so far. The next try is at ${at(r.untested[2])}.`) : null,
    h("div", { class: "buttons" }, full ? null : h("a", { class: "button", href: `#/object?${new URLSearchParams({ ns, label, tab: "rollout" })}` }, "Numbers"), orders.map((o) => guard(h("button", { on: { click: () => order(o, ns, label, again) } }, o === "back" && !run ? `Back to ${short(r.previous)}` : ORDERS[o][0]), "operator", ns)), full ? guard(h("button", { on: { click: () => claim(ns, label, again, ["Pause", "Freeze", "Hold", "Scale"]) } }, "Hold…"), "operator", ns) : null));
}
/** Draws again only when something is different, and never takes the focus away. */
export function steady(el) {
  let last = "";
  return (data, make) => {
    const text = JSON.stringify(data);
    if (text === last) return;
    const held = el.contains(document.activeElement) ? document.activeElement.textContent : null;
    last = text;
    fill(el, make());
    if (held) [...el.querySelectorAll("button, a")].find((b) => b.textContent === held)?.focus({ preventScroll: true });
  };
}

export function rolloutTab(body, ns, label) {
  let gone = false, timer = 0, data = null;
  const box = h("div"), draw = steady(box);
  fill(body, box);
  fill(box, loading());
  const load = async () => {
    clearTimeout(timer);
    try {
      const [r] = await ask("rollouts", { ns, label });
      if (gone) return;
      data = r;
      // Numbers move every few seconds while a version is tried out.
      draw({ ...r, now: r.run ? r.now : 0 }, () => rollout(r, load, true));
    } catch (e) { if (!gone && (!data || now.core.up)) fill(box, fault(e, load)); }
    if (!gone) timer = setTimeout(load, data?.run ? 2000 : 10000);
  };
  load();
  return { data: load, leave: () => { gone = true; clearTimeout(timer); } };
}

// ---- which version is where ----

function versions(v) {
  if (!v.promotions.length && !v.installations.length) return null;
  const said = new Map();
  for (const i of v.installations) for (const t of i.targets) said.set(`${i.name} ${t.folder}`, { ...t, told: i.told });
  const table = (p) => {
    const rows = p.groups.flatMap((g) => Object.entries(g.targets).map(([folder, inst], n) => {
      const t = said.get(`${inst} ${folder}`), pin = p.pins[folder], here = v.installation === inst;
      const newest = pin && pin === p.newest;
      return h("tr", {}, h("td", {}, n ? "" : h("b", {}, g.name)), h("td", {}, folder, h("span", { class: "dim" }, ` ${inst}${here ? ", this one" : ""}`)), h("td", {}, pin ? [h("code", { title: pin }, short(pin)), newest ? h("span", { class: "dim" }, " newest") : null] : h("span", { class: "dim" }, "not known")),
        h("td", {}, t ? said1(t) : h("span", { class: "dim" }, "it has said nothing yet")));
    }));
    return h("section", {}, h("h2", {}, link(p.namespace, p.object), h("span", { class: "dim" }, ` ${p.package}`)), p.trouble ? h("p", { class: "note" }, ticks(p.trouble)) : null, p.newest ? h("p", { class: "dim" }, "The last run brings ", h("code", { title: p.newest }, short(p.newest)), ".") : null,
      rows.length ? h("div", { class: "x" }, h("table", {}, h("thead", {}, h("tr", {}, ["Group", "Target", "Asked for", "What it says itself"].map((t) => h("th", {}, t)))), h("tbody", {}, rows))) : empty("It has no groups"));
  };
  return h("div", {}, v.promotions.map(table), v.installations.length ? h("details", {}, h("summary", {}, `All ${count(v.installations.length, "installation")}`), h("div", { class: "x" }, h("table", {}, h("tbody", {}, v.installations.flatMap((i) => i.targets.map((t, n) => h("tr", {}, h("td", {}, n ? "" : h("b", {}, i.name)), h("td", {}, t.folder), h("td", {}, said1({ ...t, told: i.told }))))))))) : null);
}
const HEALTH = { healthy: "ok", changing: "busy", broken: "bad", detached: "off" };
function said1(t) {
  const back = Object.entries(t.rejected ?? {});
  return [sign(HEALTH[t.health] ?? "busy", t.health || "unknown"), " ", h("code", { title: t.commit }, short(t.commit)), h("span", { class: "dim" }, " said ", when(t.told)), back.map(([v, why]) => h("div", {}, sign("bad", null, true), " ", h("code", { title: v }, short(v)), ` went back: ${why}`))];
}

export function rollouts(el) {
  let gone = false, timer = 0;
  const open = h("div"), table = h("div"), list = h("div"), drawOpen = steady(open), drawTable = steady(table);
  const r = runs(list);
  fill(el, h("h1", {}, "Rollouts"), open, table, list);
  fill(open, loading());
  const load = async () => {
    clearTimeout(timer);
    try {
      const [l, v] = await Promise.all([ask("rollouts"), ask("versions")]);
      if (gone) return;
      const active = l.filter((x) => x.run || x.fix);
      drawOpen(l.map((x) => ({ ...x, now: 0, versions: x.versions.map((y) => ({ ...y, checks: [] })) })), () => (l.length ? [h("p", { class: "dim" }, active.length ? `${count(active.length, "rollout needs", "rollouts need")} your eyes. The rest is news of the last 7 days.` : "Nothing is being rolled out. This is news of the last 7 days."), [...l].sort((a, b) => Number(Boolean(b.run || b.fix)) - Number(Boolean(a.run || a.fix))).map((x) => rollout(x, load, false))] : empty("Nothing is being rolled out, and nothing went back in the last 7 days.")));
      drawTable(v, () => versions(v));
    } catch (e) { if (!gone) fill(open, fault(e, load)); }
    if (!gone) timer = setTimeout(load, 4000);
  };
  load();
  return { title: "Rollouts", leave: () => { gone = true; clearTimeout(timer); r.leave(); } };
}
