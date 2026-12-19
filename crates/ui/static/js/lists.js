// Long lists: objects, activity, and the machine. Only rows in sight exist in the page.
import { ask } from "./api.js";
import { act, bytes, count, cpus, empty, fault, fill, h, link, loading, sign, to } from "./dom.js";
import { chart, column } from "./chart.js";
import { entry, matters } from "./overview.js";
import { label, look, now, word } from "./store.js";

/** Rows of one height. `row(item, index)` makes one. */
export function rows(height, row) {
  let items = [], drawn = [-1, -1];
  const inner = h("div", { class: "rows" }), el = h("div", { class: "scroll", on: { scroll: () => draw() } }, inner);
  const draw = (force) => {
    const from = Math.max(0, Math.floor(el.scrollTop / height) - 8), to = Math.min(items.length, from + Math.ceil(el.clientHeight / height) + 16);
    if (!force && from === drawn[0] && to === drawn[1]) return;
    drawn = [from, to];
    inner.style.setProperty("height", `${items.length * height}px`);
    const list = [];
    for (let i = from; i < to; i++) {
      const r = row(items[i], i);
      r.style.setProperty("top", `${i * height}px`);
      list.push(r);
    }
    inner.replaceChildren(...list);
  };
  const size = new ResizeObserver(() => draw(true));
  size.observe(el);
  return { el, draw, set: (l) => { items = l; draw(true); }, show: (i) => {
    const y = i * height;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + height > el.scrollTop + el.clientHeight) el.scrollTop = y + height - el.clientHeight;
    draw(true);
  }, end: () => { el.scrollTop = items.length * height; }, atEnd: () => el.scrollTop + el.clientHeight >= items.length * height - height, leave: () => size.disconnect() };
}

const CHIPS = [["", "All"], ["bad", "Broken"], ["wait", "Waits"], ["busy", "In progress"], ["off", "Detached"]];
export function objects(el, q) {
  const closed = new Set();
  let shown = [], at = 0, only = q.get("show") ?? "", text = q.get("q") ?? "", timer = 0;
  const search = h("input", { type: "search", value: text, placeholder: "Filter: shop Service", "aria-label": "Filter", spellcheck: "false", on: { input: () => { text = search.value; at = 0; keep(); show(); } } });
  const chips = h("div", { class: "chips", role: "group", "aria-label": "Show" }), total = h("span", { class: "dim" });
  const keep = () => {
    const n = new URLSearchParams();
    if (text) n.set("q", text);
    if (only) n.set("show", only);
    history.replaceState(null, "", `#/objects${n.size ? `?${n}` : ""}`);
  };
  const toggle = (r) => { if (!r.kids) return; closed.has(r.key) ? closed.delete(r.key) : closed.add(r.key); show(); };
  const list = rows(34, (r, i) => {
    const fold = h("button", { class: "fold", tabindex: "-1", "aria-label": r.open ? "Close" : "Open", style: { "margin-left": `${r.depth * 18}px` }, on: { click: (e) => { e.preventDefault(); toggle(r); } } }, r.kids ? (r.open ? "▾" : "▸") : "");
    if (!r.o) return h("div", { class: `row group${i === at ? " at" : ""}` }, fold, h("b", {}, r.name), h("span", { class: "dim" }, r.about));
    const o = r.o;
    return h("div", { class: `row${i === at ? " at" : ""}` }, fold, sign(look(o), word(o), true), h("a", { href: to(o.ns, label(o)), class: "label" }, label(o)),
      h("span", { class: `st ${look(o)}` }, o.copies ? `${o.copies[0]}/${o.copies[1]}` : "", " ", word(o)), h("span", { class: "why" }, o.ready === "yes" && !o.waits ? "" : o.text || o.reason || ""));
  });
  const show = () => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    const all = [...now.objects.values()], n = { "": all.length, bad: 0, wait: 0, busy: 0, off: 0, ok: 0 };
    for (const o of all) n[look(o)]++;
    fill(chips, CHIPS.map(([k, t]) => h("button", { class: only === k ? "chip on" : "chip", "aria-pressed": String(only === k), on: { click: () => { only = k; at = 0; keep(); show(); } } }, t, " ", h("b", {}, n[k]))));
    const hit = (o) => (!only || look(o) === only) && words.every((w) => `${o.ns}/${label(o)} ${o.reason ?? ""}`.toLowerCase().includes(w));
    const hits = new Set(), seen = new Set();
    for (const o of all) {
      if (!hit(o)) continue;
      hits.add(o.id);
      // Parents stay in sight, so that the place in the tree is clear.
      for (let p = o; p && !seen.has(p.id); p = now.objects.get(p.owner)) seen.add(p.id);
    }
    const spaces = new Map();
    for (const o of all) {
      if (!seen.has(o.id) || now.objects.has(o.owner)) continue;
      if (!spaces.has(o.ns)) spaces.set(o.ns, []);
      spaces.get(o.ns).push(o);
    }
    const by = (a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : a.name.localeCompare(b.name, "en", { numeric: true }));
    shown = [];
    const walk = (o, depth, up) => {
      const kids = (o.children ?? []).map((c) => now.objects.get(c)).filter((c) => c && seen.has(c.id) && !up.has(c.id)).sort(by);
      const open = kids.length > 0 && !closed.has(o.id);
      shown.push({ key: o.id, o, depth, kids: kids.length, open });
      if (open) for (const k of kids) walk(k, depth + 1, new Set([...up, o.id]));
    };
    for (const [ns, tops] of [...spaces].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      const open = !closed.has(ns);
      shown.push({ key: ns, name: ns, depth: 0, kids: tops.length, open, about: count(tops.length, "object") });
      if (open) for (const o of tops.sort(by)) walk(o, 1, new Set());
    }
    fill(total, hits.size === all.length ? "" : `${hits.size} of ${all.length}`);
    nothing.hidden = shown.length > 0;
    fill(nothing, !now.complete ? (now.online && !now.core.up ? "The core does not answer, and nothing is known yet" : "Loading…") : all.length ? "Nothing matches" : "There are no objects yet. They come from Git.");
    at = Math.min(at, Math.max(0, shown.length - 1));
    list.set(shown);
  };
  const nothing = h("p", { class: "empty" });
  fill(el, h("div", { class: "tools" }, h("h1", {}, "Objects"), search, chips, total), nothing, list.el);
  show();
  return {
    title: "Objects", leave: list.leave,
    // Filtering ten thousand takes some milliseconds: not more than twice a second.
    update: (w) => { if ((w.has("objects") || w.has("core")) && !timer) timer = setTimeout(() => { timer = 0; show(); }, now.objects.size > 2000 ? 500 : 50); },
    key: (e) => {
      const r = shown[at];
      if (e.key === "j" || e.key === "ArrowDown") at = Math.min(shown.length - 1, at + 1);
      else if (e.key === "k" || e.key === "ArrowUp") at = Math.max(0, at - 1);
      else if (e.key === "ArrowRight" && r?.kids && !r.open) return toggle(r);
      else if (e.key === "ArrowLeft" && r?.open) return toggle(r);
      else if (e.key === "Enter" && r && e.target.tagName !== "A" && e.target.tagName !== "BUTTON") { if (r.o) location.hash = to(r.o.ns, label(r.o)).slice(1); else toggle(r); return; } else return;
      e.preventDefault();
      list.show(at);
    },
  };
}

export function activity(el) {
  const list = h("ol", { class: "log wide" }), more = h("div"), say = h("div");
  const news = h("button", { hidden: true, on: { click: () => load(0) } }, "Something happened since. Show it");
  const steps = h("input", { type: "checkbox", on: { change: () => draw() } });
  let first = 0, all = [], revision = now.status?.revision;
  const load = async (before) => {
    if (!before) fill(say, loading());
    try {
      const l = await ask("activity", { before, limit: 400 });
      if (!before) { all = []; news.hidden = true; revision = now.status?.revision; }
      all = [...l, ...all];
      first = l[0]?.at ?? 0;
      fill(say, all.length ? null : empty("Nothing has happened yet"));
      draw();
      fill(more, l.length === 400 ? act("Earlier", () => load(first)) : h("p", { class: "dim" }, "This is where it began"));
    } catch (e) { fill(say, fault(e, () => load(before))); }
  };
  const draw = () => {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    fill(list, [...all].reverse().filter((e) => (steps.checked || matters(e)) && words.every((w) => `${e.who} ${e.label} ${e.what}`.toLowerCase().includes(w))).map(entry));
  };
  const search = h("input", { type: "search", placeholder: "Filter: a person, an object", "aria-label": "Filter", on: { input: draw } });
  fill(el, h("div", { class: "tools" }, h("h1", {}, "Activity"), search, h("label", { class: "check" }, steps, "also every step of programs"), news), h("p", { class: "dim" }, "Who did what. Every change of the installation is in here, also those of programs."), say, list, more);
  load(0);
  return { title: "Activity", update: () => { if (revision && now.status?.revision !== revision) news.hidden = false; } };
}

export function machine(el) {
  let timer = 0, gone = false;
  const body = h("div", {}, loading());
  fill(el, h("h1", {}, "Machine"), body);
  const load = async () => {
    try {
      const u = await ask("usage");
      if (gone) return;
      const of = new Map();
      for (const c of u.copies) {
        const k = of.get(c.object) ?? { cpu: 0, memory: 0, most: 0, killed: 0, n: 0 };
        k.cpu += c.points.cpu.at(-1) ?? 0;
        k.memory += c.points.memory.at(-1) ?? 0;
        k.most += c.memoryMax ?? 0;
        k.killed += c.outOfMemory;
        k.n += 1;
        of.set(c.object, k);
      }
      const table = [...of].sort((a, b) => b[1].memory - a[1].memory).slice(0, 100);
      fill(body, u.nodes.map((n) => {
        const st = now.status?.nodes.find((x) => x.name === n.name);
        return h("section", {}, h("h2", {}, n.name, " ", st ? sign(st.connected ? "ok" : "bad", st.connected ? "connected" : "not connected") : null), h("div", { class: "charts" },
          chart("CPU", column(n.points, "cpu"), cpus, n.cpuMax, "of"), chart("Memory", column(n.points, "memory"), bytes, n.memoryMax, "of"), chart("Disk", column(n.points, "disk"), bytes, n.diskMax, "of")));
      }), h("h2", {}, "What uses it"), table.length ? h("div", { class: "x" }, h("table", {}, h("thead", {}, h("tr", {}, ["Object", "Copies", "CPU", "Memory", "Memory limit", "Out of memory"].map((t, i) => h("th", { class: i ? "n" : null }, t)))),
        h("tbody", {}, table.map(([id, k]) => {
          const o = now.objects.get(id);
          return h("tr", {}, h("td", {}, o ? link(o.ns, label(o)) : h("code", {}, id)), h("td", { class: "n" }, k.n), h("td", { class: "n" }, cpus(k.cpu)), h("td", { class: "n" }, bytes(k.memory)), h("td", { class: "n" }, k.most ? bytes(k.most) : "none"), h("td", { class: "n" }, k.killed ? h("b", { class: "bad" }, count(k.killed, "time")) : "never"));
        })))) : empty("Nothing has been measured yet. The first numbers come after 15 seconds."),
        h("p", { class: "dim" }, "The last hour, one point every 15 seconds, kept in the memory of the core. A restart of the core begins a new hour. For longer times use a monitoring system."));
    } catch (e) { if (!gone) fill(body, fault(e, load)); }
    if (!gone) timer = setTimeout(load, 15000);
  };
  load();
  return { title: "Machine", leave: () => { gone = true; clearTimeout(timer); } };
}
