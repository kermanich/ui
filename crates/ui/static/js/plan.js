// Plans, and the one place where a person agrees to lose something.
import { ask, change } from "./api.js";
import { act, count, empty, fault, fill, flat, h, link, loading, sign, ticks } from "./dom.js";
import { find, now } from "./store.js";

const VERB = { Create: ["+", "create", "ok"], Change: ["~", "change", "busy"], Restart: ["↻", "restart", "busy"], Replace: ["±", "replace", "wait"], Delete: ["−", "delete", "bad"], Move: ["→", "move", "busy"], Detach: ["○", "detach", "off"], None: ["=", "nothing", "off"] };
const RANK = ["Delete", "Replace", "Restart", "Change", "Move", "Create", "Detach", "None"];
const AT_ONCE = 100;

/** Reads well with five lines and with thousands: numbers, then losses, then objects to open. */
export function plan(p, ns) {
  const groups = new Map();
  for (const l of p.lines) {
    if (!groups.has(l.object)) groups.set(l.object, []);
    groups.get(l.object).push(l);
  }
  const all = [...groups].map(([object, lines]) => ({ object, lines, action: RANK.find((a) => lines.some((l) => l.action === a)) ?? "None", loss: lines.some((l) => l.loss), unsure: lines.some((l) => l.certainty !== "exact"), down: Math.max(...lines.map((l) => l.downtime)) }));
  const real = all.filter((g) => g.action !== "None" || g.loss);
  if (!real.length && !p.waits.length) return h("div", { class: "plan" }, h("p", { class: "nothing" }, sign("ok", null, true), " Nothing would change."), p.notes.map((n) => h("p", { class: "dim" }, n)));
  real.sort((a, b) => Number(b.loss) - Number(a.loss) || RANK.indexOf(a.action) - RANK.indexOf(b.action) || a.object.localeCompare(b.object, "en", { numeric: true }));
  const n = (a) => real.filter((g) => g.action === a).length;
  const search = h("input", { type: "search", placeholder: "Filter objects and fields", "aria-label": "Filter the plan", on: { input: () => { most = AT_ONCE; draw(); } } });
  const list = h("div", { class: "stepsof" });
  let most = AT_ONCE, only = null;
  const chips = h("div", { class: "chips" });
  const draw = () => {
    const w = search.value.toLowerCase();
    const hits = real.filter((g) => (!only || g.action === only) && (!w || g.object.toLowerCase().includes(w) || g.lines.some((l) => l.path.toLowerCase().includes(w))));
    fill(chips, RANK.filter(n).map((a) => h("button", { class: `chip ${VERB[a][2]}${only === a ? " on" : ""}`, "aria-pressed": String(only === a), on: { click: () => { only = only === a ? null : a; draw(); } } }, `${VERB[a][0]} ${n(a)} ${VERB[a][1]}`)));
    fill(list, hits.slice(0, most).map((g) => group(g, ns, real.length <= 12 || g.loss)), hits.length ? null : empty("Nothing matches"),
      hits.length > most ? h("button", { on: { click: () => { most += 500; draw(); } } }, `Show more: ${hits.length - most} are left`) : null);
  };
  draw();
  const lost = real.filter((g) => g.loss);
  return h("div", { class: "plan" }, h("p", { class: "sum" }, count(real.length, "object"), real.some((g) => g.unsure) ? `, ${count(real.filter((g) => g.unsure).length, "is", "are")} not certain` : ", all certain"),
    p.waits.length ? h("div", { class: "card wait" }, h("b", {}, sign("wait", null, true), " This will wait for a person"), h("p", {}, "Nothing is lost by itself. After the change is applied, each of these waits until somebody permits it:"),
      p.waits.map((w) => h("div", {}, h("b", {}, w.object), ` ${w.step}`, h("ul", { class: "loses" }, w.loses.map((l) => h("li", {}, l)))))) : null,
    lost.length && !p.waits.length ? h("div", { class: "card bad" }, h("b", {}, `${count(lost.length, "object")} would lose data`)) : null,
    p.notes.map((t) => h("p", { class: "note" }, ticks(t))), h("div", { class: "tools" }, chips, real.length > 12 ? search : null), list);
}
const SURE = { exact: "certain", estimated: "estimated" };
function group(g, ns, open) {
  const [shape, verb, colour] = VERB[g.action];
  const body = () => h("table", {}, h("tbody", {}, g.lines.filter((l) => l.path || l.why || l.loss || l.downtime || l.certainty !== "exact").slice(0, 300).map((l) => h("tr", { class: l.loss ? "lost" : null },
    h("td", { class: "path" }, l.path || h("span", { class: "dim" }, "the object")), h("td", { class: "values" }, l.path ? [h("del", {}, cut(l.before)), " → ", h("ins", {}, cut(l.after))] : null, l.why ? h("div", { class: "dim" }, ticks(l.why)) : null,
      l.loss ? h("div", { class: "bad" }, h("b", {}, "Loses: "), l.loss === "data" ? "its data" : l.loss) : null, l.downtime ? h("div", { class: "wait" }, `Down for about ${l.downtime} s`) : null),
    h("td", { class: "sure" }, l.certainty in SURE ? h("span", { class: l.certainty === "exact" ? "dim" : "wait" }, SURE[l.certainty]) : h("span", { class: "wait" }, `${l.certainty} `, l.about))))));
  const d = h("details", { class: "step", open, on: { toggle: () => { if (d.open && !d.querySelector("table")) d.append(body()); } } },
    h("summary", {}, h("span", { class: `verb ${colour}` }, h("i", { "aria-hidden": "true" }, shape), verb), h("b", {}, g.object), ns && find(ns, g.object) ? link(ns, g.object, null, "open") : null,
      g.loss ? h("span", { class: "tag bad" }, "loses data") : null, g.down ? h("span", { class: "tag wait" }, `down ${g.down} s`) : null, g.unsure ? h("span", { class: "tag wait" }, "not certain") : null));
  if (open) d.append(body());
  return d;
}
const cut = (v) => { const t = flat(v); return t.length > 240 ? `${t.slice(0, 240)}…` : t; };
