// The first page answers four questions: is everything fine, what waits for me, what is broken and why,
// and what has just changed.
import { ask, change } from "./api.js";
import { act, at, bytes, count, cpus, empty, fault, fill, h, link, loading, short, sign, ticks, when } from "./dom.js";
import { label, look, now, problems } from "./store.js";
import { column } from "./chart.js";
import { alarm } from "./alerts.js";

export function overview(el) {
  const lead = h("section", { class: "lead" }), waits = h("section"), broken = h("section"), alarms = h("section"), moving = h("section");
  const sources = h("section"), machines = h("section"), patched = h("section"), news = h("section");
  fill(el, lead, h("div", { class: "columns" }, h("div", {}, patched, waits, alarms, broken, moving, sources), h("div", {}, machines, news)));
  let timer = 0, usage = null, entries = null, revision = null, gone = false;

  const slow = async () => {
    clearTimeout(timer);
    const s = now.status;
    if (now.core.up && now.online) {
      try {
        usage = await ask("usage");
        // The audit log only grows when something is written.
        if (s?.revision !== revision) [entries, revision] = [await ask("activity", { limit: 300 }), s?.revision];
      } catch { /* the notice above says what is wrong */ }
      if (gone) return;
      showMachines(machines, usage);
      showNews();
    }
    timer = setTimeout(slow, 15000);
  };
  const showNews = () => fill(news, h("h2", {}, "Lately ", h("a", { href: "#/activity", class: "more" }, "all")), entries === null ? loading()
    : entries.length ? h("ol", { class: "log" }, digest([...entries].reverse().filter(matters)).slice(0, 12).map(entry)) : empty("Nothing has happened yet"));
  const show = () => {
    const s = now.status;
    if (!s) {
      fill(lead, h("h1", {}, now.online && !now.core.up ? "The core does not answer" : "Looking…"),
        now.online && !now.core.up ? fault({ text: now.core.why?.text ?? "", fix: "On the server:\nsystemctl status kermanich-core\njournalctl -u kermanich-core -n 50" }) : loading("Asking for the state of the installation"));
      return;
    }
    const w = s.waits ?? [], p = problems();
    const active = [...now.objects.values()].filter((o) => look(o) === "busy");
    const gone = (s.sources ?? []).filter((x) => x.state === "Detached");
    const held = (s.sources ?? []).filter((x) => !["Applied", "New", "Detached", "Patched"].includes(x.state));
    const away = !now.core.up;
    const title = away ? "This is what was seen last" : p.length ? `${count(p.length, "object")} ${p.length === 1 ? "is" : "are"} broken`
      : w.length ? `${count(w.length, "thing")} ${w.length === 1 ? "waits" : "wait"} for you`
        : held.length ? held.every((x) => x.state === "HistoryChanged") ? "Somebody rewrote the history of a branch" : "Some files are not applied" : !s.settled ? "Work is in progress" : gone.length ? `${count(gone.length, "target")} left Git and ${gone.length === 1 ? "is" : "are"} detached` : s.alerts?.length ? `${count(s.alerts.length, "alert")}` : s.objects.total ? "Everything is as described" : "Nothing is described yet";
    fill(lead, h("h1", {}, sign(away ? "off" : p.length ? "bad" : w.length || held.length || (s.settled && s.alerts?.length) ? "wait" : !s.settled ? "busy" : gone.length ? "off" : "ok", null, true), title),
      h("p", { class: "facts" }, h("a", { href: "#/objects" }, `${s.objects.ready} of ${count(s.objects.total, "object")} ready`),
        s.objects.detached ? h("a", { href: "#/objects?show=off" }, `${s.objects.detached} detached`) : null, h("span", {}, `revision ${s.revision}`), h("span", {}, "seen ", when(now.core.at))));
    fill(patched, (s.patched ?? []).map(patch));
    fill(waits, w.length ? [h("h2", {}, "Waits for you"), w.map(waiting)] : null);
    fill(broken, p.length ? [h("h2", {}, "Broken"), h("ul", { class: "cards" }, p.slice(0, 50).map((x) => h("li", { class: "card bad" },
      h("div", {}, sign("bad", null, true), link(x.namespace, x.object), h("span", { class: "dim" }, x.namespace)),
      h("p", {}, ticks(x.text)), x.fix ? h("p", { class: "next" }, h("b", {}, "Next: "), ticks(x.fix)) : null,
      h("div", { class: "buttons" }, link(x.namespace, x.object, null, "Why"), ["Service", "Job", "Postgres"].includes(x.object.split("/")[0]) ? link(x.namespace, x.object, "logs", "Logs") : null)))),
      p.length > 50 ? h("p", {}, h("a", { href: "#/objects?show=bad" }, `and ${p.length - 50} more`)) : null] : null);
    fill(alarms, h("h2", {}, "Alerts ", h("a", { href: "#/alerts", class: "more" }, "who is told")), (s.alerts ?? []).length ? [h("ul", { class: "cards" }, s.alerts.slice(0, 5).map((a) => alarm(a))), s.alerts.length > 5 ? h("p", {}, h("a", { href: "#/alerts" }, `and ${s.alerts.length - 5} more`)) : null] : empty("No alert"));
    fill(moving, active.length ? [h("h2", {}, "In progress"), h("ul", { class: "plainlist" }, active.slice(0, 8).map((o) => h("li", {}, sign("busy", null, true), link(o.ns, label(o)), h("span", { class: "dim" }, o.text || o.reason)))),
      active.length > 8 ? h("p", {}, h("a", { href: "#/objects?show=busy" }, `and ${active.length - 8} more`)) : null] : null);
    fill(sources, h("h2", {}, "What Git says"), (s.sources ?? []).length ? s.sources.map(source) : empty("No repository is applied yet. On the server: ", h("code", {}, "kermanich setup --source <address>")));
  };
  fill(machines, loading());
  showNews();
  show();
  slow();
  return { title: "Overview", update: (what) => { show(); if (what.has("status") && now.status?.revision !== revision) { clearTimeout(timer); timer = setTimeout(slow, 1000); } }, leave: () => { gone = true; clearTimeout(timer); } };
}

export function waiting(w) {
  return h("div", { class: "card wait" }, h("div", {}, sign("wait", null, true), w.namespace ? link(w.namespace, w.object) : h("b", {}, w.object), h("span", { class: "dim" }, w.namespace), h("span", { class: "dim right" }, when(w.since))),
    w.question ? h("p", {}, w.text || "This is a question") : [h("p", {}, "The step ", h("b", {}, w.step), " loses:"), h("ul", { class: "loses" }, (w.loses.length ? w.loses : ["it does not say what, so count on everything"]).map((l) => h("li", {}, l)))],
    h("div", { class: "buttons" }, h("a", { class: "button", href: `#/decide?id=${encodeURIComponent(w.id)}` }, w.question ? "Answer" : "Look and decide")));
}

/** Said before anything else about a target: what runs there is not what Git says. */
function patch(x) {
  return h("div", { class: "card patched" }, h("div", {}, h("b", {}, "Patched "), h("a", { href: `#/objects?q=${encodeURIComponent(x.namespace)}` }, x.namespace)),
    h("p", {}, x.by ? `${count(x.changes, "change")} by ${x.by} until ${at(x.until)}. New commits wait until then.` : "Nobody can read what was changed. The target stays as it is."),
    x.problem ? h("p", {}, x.problem) : null,
    h("p", { class: "next" }, h("b", {}, "Next: "), h("code", {}, x.by ? "kermanich patch list" : "kermanich patch drop")));
}

const NAME = { HistoryChanged: "History rewritten" };
const KIND = { Applied: "ok", New: "busy", Held: "bad", Refused: "bad", HistoryChanged: "wait", Detached: "off", Patched: "wait", Unreachable: "bad" };
function source(s) {
  const q = new URLSearchParams({ repository: s.repository, folder: s.folder });
  return h("div", { class: "card" },
    h("div", {}, sign(KIND[s.state] ?? "busy", NAME[s.state] ?? s.state), h("b", {}, s.folder || s.repository), h("span", { class: "dim cut", title: s.repository }, s.repository)),
    s.text ? h("p", {}, ticks(s.text)) : null, s.fix ? h("p", { class: "next" }, h("b", {}, "Next: "), ticks(s.fix)) : null,
    s.errors?.length ? h("ul", { class: "errors" }, s.errors.map((e) => h("li", {}, h("code", {}, `${e.file}:${e.line}`), " ", e.what))) : null,
    h("p", { class: "facts" }, h("span", {}, "applied ", h("code", {}, short(s.commit) || "nothing")), s.seen && s.seen !== s.commit ? h("span", {}, "newest ", h("code", {}, short(s.seen))) : null),
    h("div", { class: "buttons" }, h("a", { class: "button", href: `#/commits?${q}` }, s.state === "HistoryChanged" ? "Look and decide" : "Commits"), s.state === "Detached" ? null : h("a", { class: "button", href: `#/change?${q}` }, "Change files"), act("Look now", () => change("sync", {}), { title: "Fetch now instead of within 30 seconds" })));
}

function meter(name, used, all, show) {
  const part = all ? used / all : 0;
  return h("div", { class: "meter" }, h("span", {}, name), h("div", { class: `bar${part > 0.9 ? " bad" : ""}`, role: "img", "aria-label": `${Math.round(part * 100)} %` }, h("i", { style: { width: `${Math.min(100, part * 100)}%` } })), h("span", {}, `${show(used)} of ${show(all)}`));
}
export function showMachines(el, u) {
  fill(el, h("h2", {}, "Machine ", h("a", { href: "#/machines", class: "more" }, "more")), (now.status?.nodes ?? []).map((n) => {
    const m = u?.nodes.find((x) => x.name === n.name), last = (k) => column(m.points, k).at(-1)?.[1];
    return h("div", { class: "card" }, h("div", {}, sign(n.connected ? "ok" : "bad", n.connected ? "connected" : "not connected"), h("b", {}, n.name), h("span", { class: "dim" }, n.platform)),
      m?.points.at.length ? [meter("CPU", last("cpu"), m.cpuMax, cpus), meter("Memory", last("memory"), m.memoryMax, bytes), meter("Disk", last("disk"), m.diskMax, bytes)] : h("p", { class: "dim" }, "Not measured yet"));
  }), (now.status?.notes ?? []).map((t) => h("p", { class: "card wait" }, t)));
}

/** Single steps of programs are noise until something goes wrong. */
export const matters = (e) => !/^calls `|` done$/.test(e.what);
/** Many objects to which the same happened at once become one line. */
function digest(all) {
  const out = [];
  for (const e of all) {
    const l = out.at(-1);
    if (l && l.who === e.who && l.what === e.what && l.label && e.label && Math.abs(l.at - e.at) < 3000) l.more = (l.more ?? 0) + 1;
    else out.push({ ...e });
  }
  return out;
}
const brief = (v) => (typeof v !== "string" ? JSON.stringify(v) : /^([0-9a-f]{32,}|[0-9a-z]{26})$/.test(v) ? v.slice(0, 8) : v.length > 90 ? `${v.slice(0, 90)}…` : v);
/** One line of the audit log. */
export function entry(e) {
  const o = now.objects.get(e.id);
  const d = e.detail && typeof e.detail === "object" && !Array.isArray(e.detail) ? Object.entries(e.detail).map(([k, v]) => `${k} ${brief(v)}`).join(", ")
    : Array.isArray(e.detail) ? e.detail.join(" ") : e.detail;
  return h("li", {}, when(e.at), h("span", {}, o ? link(o.ns, label(o)) : h("b", {}, e.label), e.more ? ` and ${e.more} more ` : " ", ticks(e.what), d ? h("span", { class: "dim" }, ` ${d}`) : null), h("span", { class: "who" }, e.who));
}
