// Who may call an object and whom it may call, with the line in the files that says so.
import { ask } from "./api.js";
import { act, count, empty, fault, fill, h, link, loading, sign, ticks } from "./dom.js";
import { find, label as labelOf, now } from "./store.js";
import { steady } from "./rollouts.js";

function way(w) {
  const b = w.because;
  return h("tr", {}, h("td", {}, w.who ? [link(w.who[0], w.who[1], "network"), h("span", { class: "dim" }, ` ${w.who[0]}`)] : w.what), h("td", {}, w.port === null ? "every port" : `${w.port}${w.udp ? " udp" : ""}`),
    h("td", {}, b.object ? [link(b.namespace, b.object, "spec"), h("span", { class: "dim" }, ` ${b.path}`)] : ticks(b.path)), h("td", {}, b.file ? h("code", {}, `${b.file}:${b.line}`) : null));
}
const MOST = 200;
function side(title, list, none) {
  return h("section", {}, h("h2", {}, title), list.length ? h("div", { class: "x" }, h("table", {}, h("thead", {}, h("tr", {}, ["Who", "Port of the copy", "Because of", "Written in"].map((t) => h("th", {}, t)))), h("tbody", {}, list.slice(0, MOST).map(way)))) : empty(none), list.length > MOST ? h("p", { class: "dim" }, `and ${list.length - MOST} more`) : null);
}
export function networkTab(body, ns, label) {
  let gone = false, timer = 0;
  const box = h("div"), draw = steady(box), answer = h("div", { role: "status", "aria-live": "polite" });
  const list = h("datalist", { id: "ends" }), other = h("input", { list: "ends", "aria-label": "The other program", class: "wide", placeholder: "Service/shop, or /team/Service/shop", spellcheck: "false" });
  const turn = h("select", { "aria-label": "Direction" }, h("option", { value: "to" }, `${label} calls`), h("option", { value: "from" }, `${label} is called by`));
  const names = () => { const l = []; for (const o of now.objects.values()) if (["Service", "Postgres", "Job"].includes(o.kind)) { l.push(h("option", { value: o.ns === ns ? labelOf(o) : `${o.ns}/${labelOf(o)}` })); if (l.length > 500) break; } fill(list, l); };
  names();
  const check = async () => {
    const text = other.value.trim(), m = text.match(/^(?:(\/.*)\/)?([A-Za-z]+\/[^/]+)$/);
    if (!m) return fill(answer, h("p", { class: "note" }, "Write it as Kind/name, such as Service/shop"));
    const there = { ns: m[1] ?? ns, label: m[2] };
    const [from, to] = turn.value === "to" ? [{ ns, label }, there] : [there, { ns, label }];
    fill(answer, loading("Asking the core…"));
    try {
      const l = await ask("reach", { ns: from.ns, from: from.label, to: `${to.ns === "/" ? "" : to.ns}/${to.label}` }), no = l.some((w) => w.next);
      fill(answer, h("div", { class: `card ${no ? "bad" : ""}` }, h("div", {}, sign(no ? "bad" : "ok", no ? "refused" : "allowed"), h("b", {}, `${from.label} → ${to.label}`)), l.map((w) => h("p", {}, ticks(w.cause))), no ? h("p", { class: "next" }, h("b", {}, "Next: "), ticks(l[0].next)) : null,
        no && find(from.ns, from.label) ? h("div", { class: "buttons" }, link(from.ns, from.label, null, `To ${from.label}`)) : null));
    } catch (e) { fill(answer, fault(e)); }
  };
  fill(body, box, h("section", {}, h("h2", {}, "Ask about one way"), h("form", { class: "tools", on: { submit: (e) => { e.preventDefault(); check(); } } }, turn, other, list, h("button", { class: "main" }, "May it?")), h("p", { class: "dim" }, "For a connection that is refused: the answer names the line that is missing."), answer));
  fill(box, loading());
  const load = async () => {
    clearTimeout(timer);
    try {
      const n = await ask("network", { ns, label });
      if (gone) return;
      draw(n, () => n.enforced ? [h("p", {}, sign("ok", null, true), " Only what is written here may connect. Everything else is refused, ", ...n.by_default ? ["because this installation is closed by default"] : ["because of ", n.policies.slice(0, 6).map(([p, l], i) => [i ? ", " : "", link(p, l)]), n.policies.length > 6 ? ` and ${n.policies.length - 6} more` : ""], "."),
        side("Who may call it", n.callers, "Nobody may call it."), side("Whom it may call", n.callees, "It may call nobody.")]
        : [h("p", { class: "note" }, n.policies.length ? "No policy closes this namespace. Every program may reach it." : "There is no NetworkPolicy, so every program may reach every other, and everything outside."), h("p", { class: "dim" }, `With the first policy, only this would stay open: ${count(n.callers.length, "way")} to it and ${count(n.callees.length, "way")} from it.`), side("Would still call it", n.callers, "Nobody."), side("It would still call", n.callees, "Nobody.")]);
    } catch (e) { if (!gone) fill(box, fault(e, load)); }
    if (!gone) timer = setTimeout(load, 15000);
  };
  load();
  return { data: load, leave: () => { gone = true; clearTimeout(timer); } };
}
