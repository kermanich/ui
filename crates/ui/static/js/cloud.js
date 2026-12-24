// Clouds: does everything there look as the files say, and who puts it right if not.
import { ask } from "./api.js";
import { act, count, empty, fault, fill, flat, h, link, loading, sign, ticks, when } from "./dom.js";
import { guard } from "./rights.js";
import { steady } from "./rollouts.js";
import { label, now } from "./store.js";

const cut = (v) => { const t = flat(v); return t.length > 300 ? `${t.slice(0, 300)}…` : t; };
/** The status names objects without their namespace. A link is only made when there is no doubt which one it is. */
function objectsNamed(name) {
  const l = [];
  for (const o of now.objects.values()) if (label(o) === name) l.push(o);
  return l;
}
function drift(d) {
  const all = objectsNamed(d.object), o = all.length === 1 ? all[0] : null;
  const people = d.lines.filter((l) => !l.correctable).length;
  return h("section", { class: "card" }, h("div", {}, sign(people ? "wait" : "busy", null, true), o ? link(o.ns, d.object) : h("b", {}, d.object), h("span", { class: "dim" }, o?.ns ?? (all.length ? `one of ${all.length} with this name` : "")), d.corrected ? h("span", { class: "dim right" }, `put right ${count(d.corrected, "time")} in the last day`) : null),
    d.lines.length ? h("div", { class: "x" }, h("table", {}, h("thead", {}, h("tr", {}, ["Field", "The files say", "Found", "Since", ""].map((t) => h("th", {}, t)))), h("tbody", {}, d.lines.map((l) => h("tr", {}, h("td", { class: "path" }, l.path), h("td", { class: "values half" }, h("ins", {}, cut(l.wanted))), h("td", { class: "values half" }, h("del", {}, cut(l.found))), h("td", {}, when(l.since), l.by ? h("div", { class: "dim" }, `by ${l.by}`) : null), h("td", {}, l.correctable ? "is put right by itself" : h("span", { class: "wait" }, "a person decides"))))))) : h("p", { class: "dim" }, "Nothing differs now."));
}
function account(a, budgets) {
  const mine = budgets.filter((b) => b.place === a.place), old = a.oldestLook && Date.now() - a.oldestLook > 3600000;
  return h("section", { class: "card" }, h("div", {}, sign(!a.manage ? "off" : a.missing.length ? "wait" : "ok", !a.manage ? "only observed" : a.missing.length ? "a share is missing" : "managed"), h("b", {}, `${a.cloud} ${a.account}`), h("span", { class: "dim" }, a.region), h("span", { class: "dim right" }, a.folder)),
    h("p", {}, a.manage ? ["Changes in the files are made in this account. ", a.correct ? "What somebody changes by hand is put back." : "What somebody changes by hand is shown, and not put back."] : "Nothing is ever changed or deleted here. Objects are read and compared with the files."),
    a.missing.length ? h("p", { class: "next" }, h("b", {}, "Nothing is changed for a namespace without a share. An owner of / gives it: "), a.missing.map((c) => [h("code", {}, c), " "])) : null,
    h("p", { class: "facts" }, h("span", {}, count(a.objects, "object")), h("span", { class: old ? "wait" : null }, a.oldestLook ? ["every one was looked at since ", when(a.oldestLook)] : "not all of them have been looked at yet")),
    mine.length ? h("details", { open: mine.some((b) => b.waiting || b.throttled) }, h("summary", {}, `Calls to ${count(mine.length, "API")}`), h("div", { class: "x" }, h("table", {}, h("thead", {}, h("tr", {}, ["API", "Allowed a second", "Made", "Refused as too many", "Waiting now", "Waited so far"].map((t, i) => h("th", { class: i ? "n" : null }, t)))), h("tbody", {}, mine.map((b) => h("tr", {}, h("td", {}, b.api), h("td", { class: "n" }, (b.rate / 1000).toFixed(b.rate < 10000 ? 1 : 0)), h("td", { class: "n" }, b.calls), h("td", { class: "n" }, b.throttled ? h("b", { class: "bad" }, b.throttled) : 0), h("td", { class: "n" }, b.waiting), h("td", { class: "n" }, `${Math.round(b.waited / 1000)} s`)))))), h("p", { class: "dim" }, "Since the core started. When the cloud refuses a call as too many, the allowed number goes down by itself, and comes back slowly.")) : null);
}
export function cloud(el) {
  let gone = false, timer = 0;
  const body = h("div"), draw = steady(body), found = h("div", { role: "status", "aria-live": "polite" });
  const doctor = async () => {
    fill(found, loading("Trying the permissions of each account…"));
    try {
      const l = await ask("cloud-doctor");
      fill(found, h("h2", {}, "Permissions"), l.map((r) => h("div", { class: `card ${r.problem ? "bad" : r.missing.length ? "wait" : ""}` }, h("div", {}, sign(r.problem ? "bad" : r.missing.length ? "wait" : "ok", r.problem ? "does not work" : r.missing.length ? `${r.missing.length} missing` : "complete"), h("b", {}, r.place), h("span", { class: "dim" }, r.role)), r.problem ? [h("p", {}, ticks(r.problem.text)), r.problem.fix ? h("p", { class: "next" }, h("b", {}, "Next: "), ticks(r.problem.fix)) : null] : null, r.missing.length ? h("p", {}, r.missing.slice(0, 40).map((m) => [h("code", {}, m), " "])) : null)), l.length ? null : empty("There is no account"));
    } catch (e) { fill(found, fault(e, doctor)); }
  };
  const check = h("div", { class: "right", hidden: true }, guard(act("Check permissions", doctor), "operator", "/"));
  fill(el, h("div", { class: "tools" }, h("h1", {}, "Clouds"), check), found, body);
  fill(body, loading());
  const load = async () => {
    clearTimeout(timer);
    try {
      const s = await ask("cloud");
      if (gone) return;
      check.hidden = !s.accounts.length;
      const open = s.drift.filter((d) => d.lines.length), past = s.drift.filter((d) => !d.lines.length && d.corrected);
      const imported = [...now.objects.values()].filter((o) => o.imported);
      draw([s, imported.length], () => s.accounts.length ? [h("p", { class: "big" }, sign(open.length || s.strays.length ? "wait" : "ok", null, true), open.length ? ` ${count(open.length, "object")} ${open.length === 1 ? "does" : "do"} not look as the files say` : s.strays.length ? " Everything looks as the files say, and there is something that no file names" : " Everything looks as the files say"),
        open.length ? h("h2", {}, "Differences") : null, open.slice(0, 100).map(drift), open.length > 100 ? h("p", { class: "dim" }, `and ${open.length - 100} more`) : null,
        (s.swept ?? []).length ? h("section", {}, h("h2", {}, "Looked for things that no object knows"), h("ul", {}, s.swept.map((x) => h("li", {}, x.place, ": ", x.at ? ["last on ", when(x.at)] : "never finished", x.error ? h("span", { class: "note" }, ` The last try failed: ${x.error}`) : null)))) : null,
        s.strays.length ? h("section", {}, h("h2", {}, "In the cloud, and in no file"), h("p", { class: "dim" }, "They carry the mark of this installation, but nothing here knows them. Nobody deletes them by itself. Import them, or delete them in the cloud."), h("div", { class: "x" }, h("table", {}, h("thead", {}, h("tr", {}, ["What", "Where", "Made for", "Seen since"].map((t) => h("th", {}, t)))), h("tbody", {}, s.strays.slice(0, 200).map((x) => h("tr", {}, h("td", {}, h("code", {}, x.what)), h("td", {}, x.place), h("td", {}, x.object || "–"), h("td", {}, when(x.since)))))))) : null,
        h("h2", {}, "Accounts"), s.accounts.map((a) => account(a, s.budgets)),
        past.length ? h("p", { class: "dim" }, `Put right in the last day: ${past.slice(0, 20).map((d) => `${d.object} (${count(d.corrected, "time")})`).join(", ")}`) : null,
        h("p", { class: "dim" }, "To bring what exists under these files: ", h("code", {}, "kermanich import"), ". It writes files and changes nothing in the cloud.")]
        : empty("No cloud account belongs to this installation. A target gets one with ", h("code", {}, "account:"), " in its target.yaml."));
    } catch (e) { if (!gone) fill(body, fault(e, load)); }
    if (!gone) timer = setTimeout(load, 5000);
  };
  load();
  return { title: "Clouds", leave: () => { gone = true; clearTimeout(timer); } };
}
