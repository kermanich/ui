// Runs of workflows and promotions, with their steps.
import { ask, change } from "./api.js";
import { act, at, count, dialog, empty, fault, fill, h, link, sign, ticks, when, flat } from "./dom.js";
import { guard } from "./rights.js";
import { now } from "./store.js";

const PHASE = { Planned: ["off", "not yet"], WaitsForPerson: ["wait", "waits for a person"], Running: ["busy", "runs"], Done: ["ok", "done"], Failed: ["bad", "failed"], Unknown: ["wait", "nobody knows"], Cancelled: ["off", "cancelled"] };
const phase = (p) => sign(...(PHASE[p] ?? ["busy", p]));
const took = (a, b) => { const s = Math.max(0, Math.round((b - a) / 1000)); return s < 90 ? `${s} s` : `${Math.round(s / 60)} min`; };
export function run(r, again, open) {
  const over = ["Done", "Failed", "Cancelled"].includes(r.phase), inputs = Object.entries(r.inputs ?? {});
  const asks = (now.status?.waits ?? []).filter((w) => w.question && w.object === r.object && w.namespace === r.ns);
  const d = h("details", { class: "run", open, "data-id": r.id }, h("summary", {}, phase(r.phase), h("b", {}, r.object), h("span", { class: "dim" }, r.ns), h("span", { class: "dim right" }, over && r.ended ? `took ${took(r.started, r.ended)}, ` : "", when(r.started))),
    r.text ? h("p", {}, ticks(r.text)) : null, r.waitsFor.length && !over ? h("p", { class: "note" }, "No answer yet from ", h("b", {}, r.waitsFor.join(", ")), ". Silence never counts as good.") : null,
    over ? null : asks.map((w) => h("p", {}, sign("wait", null, true), " ", h("a", { href: `#/decide?id=${encodeURIComponent(w.id)}` }, "It asks a question. Look and answer"))),
    h("ol", { class: "steps small" }, r.steps.map((s) => h("li", {}, sign((PHASE[s.phase] ?? ["busy"])[0], (PHASE[s.phase] ?? [0, s.phase])[1], true), h("div", {}, h("b", {}, s.id), h("span", { class: "dim" }, ` ${(PHASE[s.phase] ?? [0, s.phase])[1]}${s.started ? `, ${s.ended ? `took ${took(s.started, s.ended)}` : `since ${at(s.started)}`}` : ""}`), s.text ? h("div", { class: "dim" }, ticks(s.text)) : null)))),
    h("p", { class: "facts" }, inputs.map(([k, v]) => h("span", {}, `${k} `, h("code", {}, flat(v)))), h("span", {}, `${r.asked.from === "person" ? "started by" : "because of"} ${r.asked.by}`), r.home ? h("span", {}, `decided by ${r.home}`) : null, h("span", {}, h("code", {}, r.id))),
    h("div", { class: "buttons" }, link(r.ns, r.object, null, "Its description"), over ? null : guard(act("Cancel the run", async () => { await change("cancel", { id: r.id }); again(); }), "operator", r.ns)));
  return d;
}
/** `of`: only those of one object. Open ones stay open when the list is drawn again. */
export function runs(el, of) {
  let gone = false, timer = 0, last = "";
  const load = async () => {
    clearTimeout(timer);
    try {
      const l = await ask("workflows", of ?? {});
      const text = JSON.stringify([l, now.status?.waits]);
      if (gone) return;
      if (text !== last) {
        const seen = last !== "", was = new Set([...el.querySelectorAll("details[open]")].map((d) => d.dataset.id)), held = el.contains(document.activeElement) ? document.activeElement.closest("details")?.dataset.id : null;
        last = text;
        const sorted = [...l].sort((a, b) => b.started - a.started);
        const over = (r) => ["Done", "Failed", "Cancelled"].includes(r.phase);
        if (of || l.length) fill(el, h("h2", {}, "Runs"), sorted.slice(0, 60).map((r) => run(r, load, seen ? was.has(r.id) : !over(r))), sorted.length > 60 ? h("p", { class: "dim" }, `and ${sorted.length - 60} older ones`) : null, l.length ? null : empty("It has not run yet"));
        else fill(el);
        if (held) [...el.querySelectorAll("details")].find((d) => d.dataset.id === held)?.querySelector("summary")?.focus({ preventScroll: true });
      }
    } catch (e) { if (!gone && !last) fill(el, fault(e, load)); }
    if (!gone) timer = setTimeout(load, 5000);
  };
  load();
  return { load, leave: () => { gone = true; clearTimeout(timer); } };
}
export function start(ns, label, spec) {
  const inputs = Object.entries(spec?.inputs ?? {}).map(([k, v]) => {
    const def = v?.default, choices = v?.values;
    const field = choices ? h("select", { "aria-label": k }, choices.map((c) => h("option", { value: c, selected: c === def }, c))) : h("input", { "aria-label": k, placeholder: def === undefined ? "needed" : `default: ${flat(def)}`, required: def === undefined });
    return [k, field, v?.about ?? v?.type];
  });
  const d = dialog(`Start ${label}`, inputs.length ? inputs.map(([k, f, about]) => h("label", { class: "field" }, h("span", {}, k), f, about ? h("small", {}, flat(about)) : null)) : h("p", {}, "It takes no inputs."),
    h("div", { class: "buttons" }, act("Start", async () => {
      await change("start", { ns, label: label.split("/")[1], inputs: Object.fromEntries(inputs.filter((f) => f[1].value).map(([k, f]) => [k, f.value])) });
      d.close();
      location.hash = `#/object?${new URLSearchParams({ ns, label, tab: "runs" })}`;
    }, { class: "main" }), h("button", { on: { click: () => d.close() } }, "Cancel")));
}
export function runsTab(body, ns, label) {
  const box = h("div");
  fill(body, box);
  const r = runs(box, { ns, label });
  return { data: r.load, leave: r.leave };
}
