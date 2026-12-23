// What needs a person, who is told of it, and a time in which nobody is.
import { ask } from "./api.js";
import { act, at, dialog, empty, fault, fill, h, loading, sign, ticks, toast, when } from "./dom.js";
import { guard } from "./rights.js";

/** One alert, here and on the first page. */
export function alarm(a, ...buttons) {
  const kind = a.ended ? "off" : a.urgent ? "bad" : "wait";
  return h("li", { class: `card ${kind === "off" ? "" : kind}` },
    h("div", {}, sign(kind, a.ended ? "over" : a.urgent ? "urgent" : null, !a.ended && !a.urgent), h("b", {}, ticks(a.text)), h("span", { class: "dim right" }, when(a.since))),
    !a.ended && a.away ? h("p", { class: "dim" }, "Not seen any more since ", at(a.away), ". It is over when that lasts five minutes.") : null,
    a.ended ? null : h("p", { class: "next" }, h("b", {}, "Next: "), ticks(a.next), a.docs ? [" ", h("a", { href: a.docs, target: "_blank", rel: "noopener noreferrer" }, "More about this alert")] : null),
    buttons.length ? h("div", { class: "buttons" }, buttons) : null);
}
const WAY = { webhook: "webhook", mail: "e-mail", alive: "is called as long as the core works" };

export function alerts(el) {
  const list = h("section"), told = h("section"), hush = h("section");
  fill(el, h("h1", {}, "Alerts"), list, hush, told);
  fill(list, loading());
  let timer = 0, gone = false;
  const show = (a) => {
    fill(list, a.alerts.length ? h("ul", { class: "cards" }, a.alerts.map((x) => (x.ended ? alarm(x) : alarm(x, guard(h("button", { on: { click: () => quiet(x) } }, "Quiet for a time"), "operator", "/")))))
      : empty("Nothing needs a person"));
    fill(hush, a.quiet.length ? [h("h2", {}, "Quiet now"), a.quiet.map((q) => h("div", { class: "card" }, h("div", {}, h("b", {}, q.alert ?? "All alerts")), h("p", {}, "Until ", at(q.until), `, says ${q.by}: ${q.reason || "no reason given"}`),
      h("div", { class: "buttons" }, guard(act("End it", async () => { show(await ask("alert-quiet", { name: q.alert ?? undefined })); }), "operator", "/"))))] : null);
    fill(told, h("h2", {}, "Who is told"), a.receivers.length ? a.receivers.map((r) => h("div", { class: `card ${r.wrong ? "bad" : ""}` },
      h("div", {}, sign(r.wrong ? "bad" : "ok", r.wrong ? "does not work" : null, !r.wrong), h("b", {}, r.name), h("span", { class: "dim" }, WAY[r.kind] ?? r.kind)),
      r.wrong ? h("p", {}, ticks(r.wrong)) : null, h("p", { class: "facts" }, h("span", {}, r.last ? ["last message ", when(r.last)] : "no message yet"))))
      : empty("Nobody. Write ", h("code", {}, "alerts"), " into the Telemetry of the installation: ", h("code", {}, "kermanich explain Telemetry.alerts")),
    h("div", { class: "buttons" }, a.receivers.length ? guard(act("Send a test", async () => {
      const after = await ask("alert-test"), bad = after.receivers.filter((r) => r.wrong);
      show(after);
      toast(bad.length ? `It did not reach ${bad.map((r) => r.name).join(", ")}` : "Everybody got it", bad[0]?.wrong, Boolean(bad.length));
    }), "operator", "/") : null, guard(h("button", { on: { click: () => quiet(null) } }, "Make all quiet for a time"), "operator", "/")));
  };
  const quiet = (x) => {
    const why = h("input", { "aria-label": "Why", maxlength: 300, placeholder: "we move the rack" });
    const hours = h("select", { "aria-label": "Ends after" }, [["1", "1 hour"], ["2", "2 hours"], ["8", "8 hours"], ["24", "1 day"], ["168", "7 days"]].map(([v, t]) => h("option", { value: v, selected: v === "2" }, t)));
    const d = dialog(x ? "Quiet for a time" : "Make all alerts quiet", h("p", {}, x ? ticks(x.text) : "Nobody is told of anything in this time, also not of something new. What still goes on after it is told then."),
      h("label", { class: "field" }, h("span", {}, "Why"), why), h("label", { class: "field" }, h("span", {}, "Ends after"), hours),
      h("div", { class: "buttons" }, act("Make it quiet", async () => { const a = await ask("alert-quiet", { name: x?.name, hours: Number(hours.value), reason: why.value }); d.close(); show(a); }, { class: "main" }), h("button", { on: { click: () => d.close() } }, "Cancel")));
    why.focus();
  };
  const load = async () => {
    clearTimeout(timer);
    try { const a = await ask("alerts"); if (!gone) show(a); } catch (e) { if (!gone) fill(list, fault(e)); }
    if (!gone) timer = setTimeout(load, 15000);
  };
  load();
  return { title: "Alerts", leave: () => { gone = true; clearTimeout(timer); } };
}
