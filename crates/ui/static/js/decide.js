// The one place where a person agrees to lose something. There is no button that permits a loss: the page shows
// what has to be signed, takes a signature that was made elsewhere, and shows what the core says about it.
import { ask, change } from "./api.js";
import { act, at, count, fault, fill, h, link, loading, sign, ticks, toast, when } from "./dom.js";
import { guard } from "./rights.js";
import { now } from "./store.js";

const PEM = /-----BEGIN SSH SIGNATURE-----[^]+?-----END SSH SIGNATURE-----/;
const END = ["Done", "Failed", "Cancelled"];

export function decide(el, q) {
  const id = q.get("id") ?? "";
  let gone = false, timer = 0, shown = "";
  const ns = () => now.status?.waits?.find((x) => x.id === id)?.namespace;
  let space = ns();
  const top = (o, text) => [h("h1", {}, sign(o.state === "Permitted" ? "busy" : "wait", null, true), text), h("p", { class: "big" }, space ? link(space, o.object) : h("b", {}, o.object), " ", h("span", { class: "dim" }, space ?? ""))];
  const load = async () => {
    clearTimeout(timer);
    let o;
    try { o = await ask("operation", { id }); } catch (e) {
      if (gone) return;
      // Nothing is known: what is on the page stays, with the notice above it.
      if (shown && e.code !== "NotFound") { timer = setTimeout(load, 3000); return; }
      shown = "gone";
      return fill(el, h("h1", {}, "Nothing waits here"), e.code === "NotFound" ? [h("p", {}, "This has been decided, or the plan has changed and another decision has taken its place."), others(), h("p", {}, h("a", { href: "#/" }, "Back to the overview"))] : fault(e, load));
    }
    if (gone) return;
    space ??= ns();
    const now1 = JSON.stringify([o.state, o.phase, o.planHash, o.steps]);
    if (now1 !== shown) {
      shown = now1;
      if (o.question) question(o);
      else if (o.state === "Permitted" || END.includes(o.phase) || o.phase === "Running") after(o);
      else await loss(o);
    }
    if (!gone) timer = setTimeout(load, 3000);
  };
  const others = () => { const l = (now.status?.waits ?? []).filter((w) => w.id !== id); return l.length ? h("p", {}, `${count(l.length, "other decision")} waiting: `, l.slice(0, 5).map((w, i) => [i ? ", " : "", h("a", { href: `#/decide?id=${encodeURIComponent(w.id)}` }, w.object)])) : null; };

  const question = (o) => fill(el, top(o, "A question"), h("p", { class: "big" }, o.question), (o.loses ?? []).filter(Boolean).map((l) => h("p", { class: "dim" }, l)),
    h("div", { class: "answers" }, o.answers.map((a) => guard(act(a, async () => { await change("answer", { id, choice: a }); leave(); }), "operator", space ?? "/"))),
    h("p", { class: "dim" }, "Your answer and your name go into the audit log. On the command line: ", h("code", {}, `kermanich answer ${id} <choice>`)));

  const after = (o) => {
    const over = END.includes(o.phase);
    fill(el, top(o, over ? { Done: "It is done", Failed: "It failed", Cancelled: "It was taken back" }[o.phase] : "Permitted"), over && o.phase !== "Done" ? null : steps(over ? 5 : 4), h("p", {}, `The loss in the step ${o.step} is permitted${o.signedBy?.length ? ` by ${o.signedBy.join(", ")}` : ""}. `, over ? (o.result ? ticks(o.result) : "") : "The core does it now. The permit holds for one hour and for this plan only."),
      o.steps?.length ? h("ol", { class: "steps small" }, o.steps.map((s) => h("li", {}, sign({ Done: "ok", Failed: "bad", Running: "busy" }[s.phase] ?? "off", s.phase, true), h("div", {}, s.id, s.text ? h("div", { class: "dim" }, ticks(s.text)) : null)))) : null,
      others(), h("div", { class: "buttons" }, space ? h("a", { class: "button main", href: `#/object?${new URLSearchParams({ ns: space, label: o.object })}` }, `To ${o.object}`) : null, h("a", { class: "button", href: "#/" }, "Overview")));
  };
  const steps = (at) => h("ol", { class: "stages", "aria-label": "From the loss to the end" }, ["What is lost", "Sign it with your key", "Give the signature", "The core does it"].map((t, i) => h("li", { class: i + 1 < at ? "done" : i + 1 === at ? "now" : null, "aria-current": i + 1 === at ? "step" : null }, t)));

  const loss = async (o) => {
    const lines = (l) => h("ul", { class: "loses big" }, l.map((x) => h("li", {}, x)));
    let a, who;
    try { [a, who] = await Promise.all([ask("approval", { id }), ask("approvers").catch(() => null)]); } catch (e) { if (!gone) fill(el, top(o, "Permit a loss"), steps(1), lines(o.loses), fault(e, () => { shown = ""; load(); })); return; }
    if (gone) return;
    const stage = h("div", {}, steps(1));
    const command = `kermanich sign ${a.content}`, say = h("div", { role: "status", "aria-live": "polite" });
    // Only those who may sign for this namespace. The core checks it again.
    const signers = (who ?? []).filter((w) => space && w.namespaces.some((n) => n === "/" || space === n || space.startsWith(`${n}/`)));
    const signature = h("textarea", { rows: 6, "aria-label": "Signature", placeholder: "-----BEGIN SSH SIGNATURE-----", spellcheck: "false", autocomplete: "off", on: { input: () => check() } });
    const check = () => {
      const ok = PEM.test(signature.value);
      go.disabled = !ok;
      fill(stage, steps(ok ? 3 : signature.value.trim() ? 2 : 1));
      fill(say, !signature.value.trim() ? null : /BEGIN OPENSSH PRIVATE KEY/.test(signature.value) ? h("p", { class: "fault" }, "This is a private key, not a signature. Remove it from here. It was not sent.") : ok ? h("p", { class: "dim" }, "This looks like a signature. The core checks whose it is, and whether it is for exactly this plan.") : h("p", { class: "dim" }, "Not complete yet: it begins with BEGIN SSH SIGNATURE and ends with END SSH SIGNATURE."));
    };
    const go = act("Give it to the core", async () => {
      fill(say, loading("The core checks the signature…"));
      try {
        // Only the signature itself leaves this page, whatever else was pasted with it.
        const r = await ask("approve", { content: a.content, signature: `${signature.value.match(PEM)[0]}\n` });
        toast(r.text);
        shown = "";
        load();
      } catch (e) {
        fill(say, h("div", { class: "fault", role: "alert" }, h("b", {}, "The core did not accept it"), h("p", {}, ticks(e.text)), e.fix ? h("p", {}, ticks(e.fix)) : null, h("p", {}, "Nothing was permitted, and nothing was lost. "), h("button", { on: { click: () => { shown = ""; load(); } } }, "Look at the plan again")));
      }
    }, { class: "danger", disabled: true });
    const until = a.until ? h("span", {}, " It has to arrive before ", h("b", {}, at(a.until)), "; after that this page shows a new command.") : null;
    fill(el, top(o, "Permit a loss"), stage, h("div", { class: "card bad" }, h("p", {}, "The step ", h("b", {}, o.step), " loses:"), lines(a.lost.length ? a.lost.map((l) => `${l.object}: ${l.what}`) : ["It does not say what is lost, so count on everything"])),
      o.asked?.by ? h("p", { class: "dim" }, `Asked by ${o.asked.by}${o.asked.reason ? `: ${o.asked.reason}` : ""}, `, when(o.created)) : null,
      h("p", {}, "Nothing happens as long as nobody signs. ", ["delete", "destroy"].includes(o.step) ? "If this delete is a mistake, take it back on the page of the object, or put the object back into its files." : null),
      h("ol", { class: "todo" }, h("li", {}, h("b", {}, "Sign it. "), "Run this on the machine that has your key. It shows once more what is lost, and prints a signature.", until, h("pre", { class: "command" }, command), act("Copy the command", () => navigator.clipboard.writeText(command).then(() => toast("Copied")))),
        h("li", {}, h("label", {}, h("b", {}, "Paste the signature. "), "Not your key: the key stays where it is.", signature), say, h("div", { class: "buttons" }, go, h("a", { class: "button", href: "#/" }, "Leave it as it is")))),
      who === null ? null : signers.length ? h("p", { class: "dim" }, "Who may sign this: ", signers.map((s) => `${s.name}${s.hardware ? "" : " (a key in a file)"}`).join(", "), ".") : h("p", { class: "note" }, who.length ? "None of the approvers may sign for this namespace. " : "Nobody may permit a loss yet. ", "As root on the server: ", h("code", {}, "kermanich approver add <name> <key.pub>")),
      h("p", { class: "dim" }, "On the server itself: ", h("code", {}, `kermanich approve ${id}`), ". A signature is for exactly this plan, ", h("code", {}, o.planHash.slice(0, 12)), ", and counts once. The audit log keeps the name of the key."), others());
  };
  const leave = () => { location.hash = "#/"; };
  fill(el, h("h1", {}, "One moment"), loading());
  load();
  // A change of the plan is seen by the next look, within three seconds.
  return { title: "Decide", leave: () => { gone = true; clearTimeout(timer); } };
}
