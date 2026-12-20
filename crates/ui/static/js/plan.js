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

/** A step that loses something, or a question. */
export function decide(el, q) {
  const id = q.get("id") ?? "";
  let seen = null, done = false;
  const load = async () => {
    fill(el, h("h1", {}, "One moment"), loading());
    let o;
    try { o = await ask("operation", { id }); } catch (e) {
      return fill(el, h("h1", {}, "Nothing waits here"), e.code === "NotFound" ? h("p", {}, "This has been decided, or the plan has changed. ", h("a", { href: "#/" }, "Back to the overview")) : fault(e, load));
    }
    seen = o;
    const w = now.status?.waits?.find((x) => x.id === id), ns = w?.namespace;
    const top = [h("h1", {}, sign("wait", null, true), o.question ? "A question" : "Permit a loss"), h("p", { class: "big" }, ns ? link(ns, o.object) : h("b", {}, o.object), " ", h("span", { class: "dim" }, ns))];
    if (o.question) {
      return fill(el, top, h("p", { class: "big" }, o.question), o.loses.filter(Boolean).map((l) => h("p", { class: "dim" }, l)), h("div", { class: "answers" }, o.answers.map((a) => act(a, async () => { await change("answer", { id, choice: a }); away(); }))),
        h("p", { class: "dim" }, "The same on the command line: ", h("code", {}, `kermanich answer ${id} <choice>`)));
    }
    if (o.state === "Permitted") return fill(el, top, h("p", {}, "This is permitted already. The permit holds for one hour."));
    let a;
    try { a = await ask("approval", { id }); } catch (e) { return fill(el, top, h("ul", { class: "loses big" }, o.loses.map((l) => h("li", {}, l))), fault(e, load)); }
    const command = `kermanich sign ${a.content}`;
    const signature = h("textarea", { rows: 7, "aria-label": "Signature", placeholder: "-----BEGIN SSH SIGNATURE-----", spellcheck: "false", autocomplete: "off", on: { input: () => { go.disabled = !/BEGIN SSH SIGNATURE[^]+END SSH SIGNATURE/.test(signature.value); } } });
    const go = act("Permit the loss", async () => {
      try { await change("approve", { content: a.content, signature: signature.value }); } catch (e) {
        if (/plan has changed|not valid now|not the same/.test(e.text ?? "")) return fill(el, top, fault({ text: "The plan has changed while you looked. Nothing was permitted.", fix: "Look at it again, and sign again" }, load));
        throw e;
      }
      away();
    }, { class: "danger", disabled: true });
    fill(el, top, h("div", { class: "card bad" }, h("p", {}, "The step ", h("b", {}, o.step), " loses:"), h("ul", { class: "loses big" }, (a.lost.length ? a.lost.map((l) => `${l.object}: ${l.what}`) : ["It does not say what is lost, so count on everything"]).map((l) => h("li", {}, l)))),
      h("p", {}, "Nothing happens as long as nobody signs it. ", o.step === "delete" || o.step === "destroy" ? "If this delete is a mistake, take it back on the page of the object or put the object back into its files." : null),
      h("ol", {}, h("li", {}, "On the machine with your key, run this. It shows again what is lost, and prints a signature:", h("pre", { class: "command" }, command), act("Copy the command", () => navigator.clipboard.writeText(command))),
        h("li", {}, h("label", {}, "Put the signature here:", signature))),
      h("div", { class: "buttons" }, go, h("a", { class: "button", href: "#/" }, "Leave it as it is")),
      h("p", { class: "dim" }, "On the server itself: ", h("code", {}, `kermanich approve ${id}`), ". A signature is for exactly this plan, ", h("code", {}, o.planHash.slice(0, 12)), ", counts once, and permits the step for one hour. The audit log keeps your name."));
  };
  const away = () => { done = true; location.hash = "#/"; };
  load();
  return { title: "Decide", update: (w) => { if (!done && seen && w.has("status") && now.core.up && now.status && !now.status.waits.some((x) => x.id === id)) { seen = null; load(); } } };
}
