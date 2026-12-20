// Everything about one object.
import { ask, change } from "./api.js";
import { act, bytes, count, cpus, dialog, empty, fault, fill, h, link, loading, short, sign, stamp, ticks, toast, when, yaml } from "./dom.js";
import { chart, column } from "./chart.js";
import { entry } from "./overview.js";
import { find, key, label as labelOf, look, now, word } from "./store.js";
import { logs } from "./logs.js";
import { terminal } from "./terminal.js";
import { networkTab } from "./network.js";
import { guard } from "./rights.js";
import { claim, rolloutTab } from "./rollouts.js";
import { runsTab, start } from "./runs.js";

// Times in a status are milliseconds. People read dates.
const dates = (v) => (Array.isArray(v) ? v.map(dates) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, /(At|since)$/i.test(k) && x > 1e12 ? stamp(x) : dates(x)])) : v);
const RUNS = new Set(["Service", "Job", "Postgres"]);
const FLOWS = new Set(["Workflow", "Promotion"]);
export function object(el, first) {
  let q = first, ns = q.get("ns") ?? "", label = q.get("label") ?? "", tab = q.get("tab") ?? "", data = null, view = null, gone = false, timer = 0, stale = false, last = "";
  const kind = label.split("/")[0];
  const top = h("div", { class: "head" }), tabs = h("div", { class: "tabs", role: "tablist" }), body = h("div", { class: "body" });
  fill(el, top, tabs, body);
  const TABS = [["", "State"], ...(kind === "Service" ? [["rollout", "Rollout"]] : []), ...(FLOWS.has(kind) ? [["runs", "Runs"]] : []), ...(RUNS.has(kind) ? [["logs", "Logs"], ["terminal", "Terminal"], ["network", "Network"]] : []), ["history", "History"], ["spec", "Description"]];

  const head = () => {
    const o = find(ns, label), d = data;
    const ops = d?.definition?.operations.filter((x) => (x.name === "destroy" ? o?.state === "Retiring" : o?.state !== "Retiring")) ?? [];
    const imported = d?.object.spec?.source?.import, retiring = o?.state === "Retiring";
    fill(top, h("div", { class: "title" }, h("h1", {}, o ? sign(look(o), word(o), true) : null, label), o ? h("span", { class: `st ${look(o)}` }, word(o)) : null, h("span", { class: "dim" }, ns)),
      h("div", { class: "buttons" },
        kind === "Job" && !retiring ? guard(h("button", { class: "main", on: { click: run } }, "Run"), "developer", ns) : null,
        kind === "Workflow" && !retiring && d ? guard(h("button", { class: "main", on: { click: () => start(ns, label, d.object.spec) } }, "Start"), "developer", ns) : null,
        kind === "Secret" && imported ? guard(h("button", { class: "main", on: { click: secret } }, "Set a value"), "operator", ns) : null,
        retiring ? guard(act("Take the delete back", async () => { await change("undelete", { ns, label }); load(); }, { class: "main" }), "developer", ns) : null,
        ops.map((x) => guard(h("button", { on: { click: () => operate(x) } }, x.name), "operator", ns)),
        o && !retiring && kind !== "Service" ? guard(h("button", { on: { click: () => claim(ns, label, load, FLOWS.has(kind) ? ["Pause"] : ["Freeze", "Hold"]) } }, "Hold…"), "operator", ns) : null,
        d?.object.origin.file && !d.object.owner ? h("a", { class: "button", href: edit() }, "Change") : null));
    fill(tabs, TABS.map(([k, t]) => h("a", { role: "tab", "aria-selected": String(tab === k), href: `#/object?${new URLSearchParams({ ns, label, ...(k ? { tab: k } : {}) })}` }, t)));
  };
  const edit = (path) => {
    const s = now.status?.sources.find((x) => x.target === data.object.origin.target);
    const p = new URLSearchParams({ repository: s?.repository ?? "", folder: s?.folder ?? "", label });
    if (path) p.set("path", path);
    return `#/change?${p}`;
  };
  const load = async () => {
    stale = false;
    try {
      const d = await ask("object", { ns, label });
      if (gone) return;
      data = d;
      head();
      view?.data?.();
    } catch (e) {
      if (gone || data) return;
      fill(body, e.code === "NotFound" ? empty(`There is no ${label} in ${ns}. It may have been deleted. `, h("a", { href: "#/objects" }, "Objects")) : fault(e, load));
    }
  };
  const open = () => {
    view?.leave?.();
    fill(body, data ? null : loading());
    const make = { "": state, rollout: () => rolloutTab(body, ns, label), runs: () => runsTab(body, ns, label), network: () => networkTab(body, ns, label), logs: () => logs(body, ns, label, q, () => data), terminal: () => terminal(body, ns, label, q, () => data), history, spec }[tab] ?? state;
    view = make();
    if (data) view?.data?.();
  };

  const state = () => {
    const usage = h("section");
    let u = null, runs = null, t = 0, left = false;
    const slow = async () => {
      if (RUNS.has(kind) && now.core.up) {
        u = await ask("usage", { ns, label }).catch(() => u);
        if (left) return;
        fill(usage, u?.copies.length ? [h("h2", {}, "What it uses"), u.copies.slice(0, 6).map((c) => h("div", { class: "use" }, h("h3", {}, "Copy ", h("code", {}, c.copy.slice(-6)), c.outOfMemory ? h("span", { class: "tag bad" }, `out of memory ${count(c.outOfMemory, "time")}`) : null), h("div", { class: "charts" },
          chart("CPU", column(c.points, "cpu"), cpus, c.cpuMax), chart("Memory", column(c.points, "memory"), bytes, c.memoryMax),
          c.points.requests.some((x) => x !== null) ? chart("Requests", column(c.points, "requests"), (n) => `${(n / 1000).toFixed(n < 10000 ? 1 : 0)} a second`, null) : null,
          c.points.failed.some((x) => x) ? chart("Failed requests", column(c.points, "failed"), (n) => `${(n / 1000).toFixed(1)} a second`, null) : null))),
          u.copies.length > 6 ? h("p", { class: "dim" }, `and ${u.copies.length - 6} more copies`) : null] : null);
      }
      t = setTimeout(slow, 15000);
    };
    const draw = async () => {
      if (kind === "Job" && data) runs = await ask("runs", { ns, label }).catch(() => runs);
      if (left || !data) return;
      const o = data.object, b = find(ns, label), waits = now.status?.waits.filter((w) => w.object === label && w.namespace === ns) ?? [];
      const reach = (l) => (l?.length ? h("ul", { class: "plainlist" }, l.slice(0, 30).map((x) => h("li", {}, x.o ? [sign(look(x.o), word(x.o), true), link(x.o.ns, labelOf(x.o)), h("span", { class: "dim" }, x.about ?? (look(x.o) === "ok" ? "" : word(x.o)))] : [sign("bad", "missing", true), h("b", {}, x.name), h("span", { class: "dim" }, " not there yet")])), l.length > 30 ? h("li", { class: "dim" }, `and ${l.length - 30} more`) : null) : h("p", { class: "dim" }, "nothing"));
      const uses = (b?.uses ?? []).map((n) => ({ o: find(ns, n), name: n })), users = [...(now.users.get(key(ns, label)) ?? [])].map((id) => ({ o: now.objects.get(id) })).filter((x) => x.o);
      const kids = (b?.children ?? []).map((id) => ({ o: now.objects.get(id) })).filter((x) => x.o), parent = now.objects.get(b?.owner);
      // Keeps the place of the reader when numbers change under the pointer.
      fill(info, waits.map((w) => h("div", { class: "card wait" }, h("b", {}, sign("wait", null, true), w.question ? ` ${w.text}` : ` The step ${w.step} waits for a person`), w.question ? null : h("ul", { class: "loses" }, w.loses.map((l) => h("li", {}, l))), h("div", { class: "buttons" }, h("a", { class: "button", href: `#/decide?id=${encodeURIComponent(w.id)}` }, "Look and decide")))),
        b && look(b) !== "ok" && data.why.length ? h("section", {}, h("h2", {}, "Why"), data.why.map((w) => h("div", { class: `why card ${look(b) === "bad" ? "bad" : ""}` }, h("p", {}, h("b", {}, w.what)), h("p", {}, ticks(w.cause)), w.next ? h("p", { class: "next" }, h("b", {}, "Next: "), ticks(w.next)) : null))) : null,
        h("div", { class: "relations" }, parent ? h("section", {}, h("h2", {}, "Part of"), reach([{ o: parent }])) : null, h("section", {}, h("h2", {}, "Used by"), reach(users)), h("section", {}, h("h2", {}, "Uses"), reach(uses)), kids.length ? h("section", {}, h("h2", {}, "Made of"), reach(kids)) : null),
        data.copies.length ? h("section", {}, h("h2", {}, "Copies", b?.copies ? h("span", { class: "dim" }, ` ${b.copies[0]} of ${b.copies[1]} serve`) : null), copies(data.copies)) : null,
        runs?.length ? h("section", {}, h("h2", {}, "Runs"), h("div", { class: "x" }, h("table", {}, h("thead", {}, h("tr", {}, ["Began", "Took", "Result", "Started by", ""].map((x) => h("th", {}, x)))), h("tbody", {}, [...runs].reverse().slice(0, 30).map((r) => h("tr", {}, h("td", {}, when(r.started)), h("td", {}, r.ended ? `${Math.round((r.ended - r.started) / 1000)} s` : "–"),
          h("td", {}, sign({ Succeeded: "ok", Active: "busy", Failed: "bad", Unknown: "wait", Skipped: "off" }[r.state] ?? "busy", r.state)), h("td", {}, r.cause.startsWith("by:") ? "a person" : r.cause.startsWith("at:") ? "the clock" : "its description"), h("td", { class: "dim" }, r.text || Object.entries(r.parameters ?? {}).map(([k, v]) => `${k}=${v}`).join(" ")))))))) : null,
        h("section", {}, h("h2", {}, "Conditions"), o.conditions.length ? h("div", { class: "x" }, h("table", {}, h("tbody", {}, o.conditions.map((c) => h("tr", {}, h("td", {}, h("b", {}, c.name)), h("td", {}, c.answer), h("td", {}, ticks(c.text || c.reason)), h("td", { class: "dim" }, when(c.since))))))) : empty("Nobody has looked at it yet")),
        o.status && typeof o.status === "object" && Object.keys(o.status).length ? h("section", {}, h("h2", {}, "Status"), h("pre", { class: "yaml" }, yaml(dates(o.status)).trim())) : null);
    };
    const info = h("div");
    fill(body, info, usage);
    slow();
    return { data: draw, leave: () => { left = true; clearTimeout(t); } };
  };
  const copies = (all) => h("div", { class: "x" }, h("table", {}, h("thead", {}, h("tr", {}, ["Copy", "State", "Version", "Restarts", "Node", "Address", "Started", ""].map((t) => h("th", { class: t === "Restarts" ? "n" : null }, t)))), h("tbody", {}, [...all].sort((a, b) => b.created - a.created).slice(0, 100).flatMap((c) => {
    const over = c.state === "Gone", bad = !c.ready && (c.restarts > 0 || c.reason);
    return [h("tr", { class: over ? "dim" : null }, h("td", {}, h("code", { title: c.id }, c.id.slice(-6))), h("td", {}, sign(c.ready ? "ok" : over || c.state === "Finished" ? "off" : bad ? "bad" : "busy", c.ready ? "serves" : (bad && c.reason ? c.reason : c.state).toLowerCase())), h("td", {}, h("code", {}, short(c.version))), h("td", { class: "n" }, c.restarts), h("td", {}, c.node), h("td", {}, c.address ?? "–"), h("td", { title: stamp(c.created) }, when(c.created)),
      h("td", { class: "links" }, h("a", { href: `#/object?${new URLSearchParams({ ns, label, tab: "logs", copy: c.id })}` }, "logs"), c.state === "Running" ? h("a", { href: `#/object?${new URLSearchParams({ ns, label, tab: "terminal", copy: c.id })}` }, "terminal") : null)),
    c.text || (c.lastOutput && !c.ready) ? h("tr", { class: "under" }, h("td", {}), h("td", { colspan: 7 }, c.text ? h("p", {}, ticks(c.text)) : null, c.lastOutput && !c.ready ? h("details", { open: bad && !over }, h("summary", {}, "Last output"), h("pre", {}, c.lastOutput.trimEnd())) : null)) : null];
  }))));
  const history = () => {
    const draw = async () => {
      try {
        const l = await ask("history", { ns, label, limit: 500 });
        if (!gone && tab === "history") fill(body, l.length ? h("ol", { class: "log wide" }, l.reverse().map(entry)) : empty("Nothing has happened to it yet"));
      } catch (e) { if (!gone) fill(body, fault(e, draw)); }
    };
    return { data: draw };
  };
  const spec = () => ({ data: () => {
    const o = data.object, f = o.origin;
    fill(body, h("p", {}, f.file ? ["From ", h("code", {}, `${f.file}:${f.line}`), " at commit ", h("code", {}, short(f.commit)), ". "] : f.by ? `Made by ${f.by}. ` : parent(), h("a", { href: "#", on: { click: (e) => { e.preventDefault(); navigator.clipboard.writeText(yaml(o.spec).trim()).then(() => toast("Copied")); } } }, "Copy")),
      h("p", { class: "dim" }, data.definition?.about, " Values that the files leave out are filled in."), h("pre", { class: "yaml" }, yaml(o.spec).trim()), h("p", { class: "facts" }, h("span", {}, "ID ", h("code", {}, o.id)), h("span", {}, `version ${o.specVersion} of the description`), h("span", {}, o.definition), h("span", {}, "made ", when(o.created))));
  } });
  const parent = () => { const p = now.objects.get(data.object.owner); return p ? ["Made by ", link(p.ns, labelOf(p)), ". "] : null; };

  const operate = (x) => {
    const loses = x.loss ? h("div", { class: "card bad" }, h("b", {}, "This loses "), x.loss === "data" ? "data" : x.loss, h("p", {}, "It will wait until it is permitted, and will then say exactly what is lost.")) : h("p", {}, "This loses no data.");
    const d = dialog(`${x.name} ${label}`, loses, h("div", { class: "buttons" }, act(x.loss ? "Ask for it" : `Start ${x.name}`, async () => {
      const r = await change("operate", { ns, label, operation: x.name });
      d.close();
      const id = r.text.match(/\bop-[0-9a-f]+\b/)?.[0];
      if (id) location.hash = `#/decide?id=${id}`;
    }, { class: "main" }), h("button", { on: { click: () => d.close() } }, "Cancel")));
  };
  const run = () => {
    const p = data?.object.spec?.parameters ?? {}, fields = Object.entries(p).map(([k, v]) => [k, h("input", { "aria-label": k, value: typeof v?.default === "string" ? v.default : "" }), v?.about]);
    const d = dialog(`Run ${label}`, fields.length ? fields.map(([k, f, about]) => h("label", { class: "field" }, h("span", {}, k), f, about ? h("small", {}, about) : null)) : h("p", {}, "It takes no parameters."),
      h("div", { class: "buttons" }, act("Run", async () => {
        await change("run", { ns, label, parameters: Object.fromEntries(fields.filter((f) => f[1].value).map(([k, f]) => [k, f.value])) });
        d.close();
        load();
      }, { class: "main" })));
  };
  const secret = () => {
    const keys = data.object.spec.source.import.keys ?? [];
    const fields = keys.map((k) => [k, h("input", { type: "password", autocomplete: "new-password", "aria-label": k })]);
    const d = dialog(`Set ${label}`, h("p", {}, "The value goes to the secret store of this installation. It is never shown again, also not here. A new version begins, and programs that use it get it."), fields.map(([k, f]) => h("label", { class: "field" }, h("span", {}, k), f)),
      h("div", { class: "buttons" }, act("Store", async () => {
        const body = { ns, label, keys: Object.fromEntries(fields.map(([k, f]) => [k, f.value])) };
        fields.forEach((f) => { f[1].value = ""; });
        await change("secret", body);
        d.close();
      }, { class: "main" })));
  };

  head();
  open();
  load();
  const me = { title: label, moved: (n) => {
    if (n.get("ns") !== ns || n.get("label") !== label) return false;
    const before = `${tab} ${q.get("copy")}`;
    q = n;
    tab = n.get("tab") ?? "";
    if (before !== `${tab} ${q.get("copy")}`) { head(); open(); }
    return true;
  }, update: (w) => {
    const o = find(ns, label), text = JSON.stringify(o);
    if (w.has("status") || text !== last) head();
    if ((text !== last || (w.has("core") && now.core.up && !data)) && !timer) timer = setTimeout(() => { timer = 0; if (!gone) load(); }, 300);
    last = text;
  }, leave: () => { gone = true; clearTimeout(timer); view?.leave?.(); }, key: (e) => view?.key?.(e) };
  last = JSON.stringify(find(ns, label));
  return me;
}
