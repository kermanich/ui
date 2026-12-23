// Changing files. A draft lives in this browser only. The server is asked what it would do, and the one
// thing that is ever written is a commit. What follows is the work of Git sync.
import { pulls } from "./pulls.js";
import { ask, change as send } from "./api.js";
import { act, count, empty, fault, fill, flat, h, link, loading, short, sign, ticks, toast, when } from "./dom.js";
import { plan } from "./plan.js";
import { now, problems } from "./store.js";

const keep = (repository, folder) => `draft ${repository} ${folder}`;
const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const save = (k, d) => { if (d && Object.keys(d.changes).length) localStorage.setItem(k, JSON.stringify(d)); else localStorage.removeItem(k); };

/** Lines that differ, with three around them. Myers' way would be shorter for some texts; this one is
 *  easy to trust: equal ends are cut off, and the middle is compared by the longest common lines. */
export function lines(old, young) {
  const a = old === null ? [] : old.split("\n"), b = young === null ? [] : young.split("\n");
  if (a.at(-1) === "") a.pop();
  if (b.at(-1) === "") b.pop();
  let s = 0, e = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  while (e < a.length - s && e < b.length - s && a.at(-1 - e) === b.at(-1 - e)) e++;
  const x = a.slice(s, a.length - e), y = b.slice(s, b.length - e), mid = [];
  if (x.length * y.length > 4e6) mid.push(...x.map((t) => ["-", t]), ...y.map((t) => ["+", t]));
  else {
    const w = y.length + 1, best = new Uint32Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) best[i * w + j] = x[i] === y[j] ? best[(i + 1) * w + j + 1] + 1 : Math.max(best[(i + 1) * w + j], best[i * w + j + 1]);
    for (let i = 0, j = 0; i < x.length || j < y.length;) {
      if (i < x.length && j < y.length && x[i] === y[j]) { mid.push([" ", x[i]]); i++; j++; } else if (i < x.length && (j === y.length || best[(i + 1) * w + j] >= best[i * w + j + 1])) mid.push(["-", x[i++]]);
      else mid.push(["+", y[j++]]);
    }
  }
  return [...a.slice(0, s).map((t) => [" ", t]), ...mid, ...a.slice(a.length - e).map((t) => [" ", t])];
}
export function diff(path, old, young) {
  const all = lines(old, young), near = new Set();
  all.forEach((l, i) => { if (l[0] !== " ") for (let k = i - 3; k <= i + 3; k++) near.add(k); });
  let i = 0, j = 0, gap = false;
  const out = [];
  all.forEach(([s, t], n) => {
    if (s !== "+") i++;
    if (s !== "-") j++;
    if (!near.has(n)) { gap = true; return; }
    if (gap && out.length) out.push(h("div", { class: "gap" }, "⋯"));
    gap = false;
    out.push(h("div", { class: s === "+" ? "new" : s === "-" ? "old" : null }, h("i", {}, s === "+" ? "" : i), h("i", {}, s === "-" ? "" : j), h("span", {}, `${s} ${t}`)));
  });
  return h("div", { class: "diff" }, h("b", {}, path, old === null ? " (new)" : young === null ? " (removed)" : ""), h("div", { class: "x" }, h("div", {}, out.length ? out : "no difference")));
}

export function change(el, q) {
  const repository = q.get("repository") ?? "", folder = q.get("folder") ?? "", label = q.get("label"), branch = q.get("branch") || undefined;
  const k = keep(repository, folder);
  let source = null, draft = { base: "", changes: {}, message: "" }, planned = null, open = null, gone = false;
  const files = new Map(); // path -> text at the base
  const say = h("div"), form = h("section"), editor = h("section"), result = h("section"), commit = h("section");
  const here = { repository, folder };
  const body = (more) => ({ ...here, base: draft.base, branch, changes: draft.changes, ...more });
  const changed = () => Object.keys(draft.changes);

  const load = async (fresh) => {
    fill(say, loading("Reading the files…"));
    try { source = await ask("source", { ...here, branch, fresh }); } catch (e) { return fill(say, fault(e, () => load(true))); }
    if (gone) return;
    files.clear();
    for (const f of source.files) files.set(f.path, f.text);
    const old = branch ? null : read(k);
    if (old && changed().length === 0) draft = old;
    if (branch || !changed().length) draft = { base: source.commit, changes: branch ? {} : draft.changes, message: draft.message };
    if (draft.base !== source.commit) {
      // A plan of this draft would be refused, so there is nothing to show before a person decides.
      fill(say, movedOn());
      for (const x of [form, editor, result, commit]) fill(x);
      return;
    }
    fill(say);
    frame();
    if (label && !branch) fields();
    if (branch || changed().length) look();
    else { planned = null; fill(result); fill(commit); }
  };
  // Nobody's work is mixed silently: a person sees what came in, and looks at a new plan.
  const movedOn = () => h("div", { class: "card wait" }, h("b", {}, "The branch has new commits since you began."), h("p", {}, `Your draft stands on ${short(draft.base)}, the newest commit is ${short(source.commit)}.`),
    h("div", { class: "buttons" }, act("Put my changes on the newest commit", async () => {
      const bad = [];
      let before = null;
      try { before = await ask("commits", { ...here, limit: 50 }); } catch { /* only for the text below */ }
      const since = before ? before.slice(0, Math.max(0, before.findIndex((c) => c.id === draft.base))) : [];
      for (const p of changed()) if (draft.old?.[p] !== undefined && (files.get(p) ?? null) !== draft.old[p]) bad.push(p);
      if (bad.length) {
        fill(say, h("div", { class: "card bad" }, h("b", {}, "Both sides changed the same files: "), bad.join(", "), since.length ? h("ul", {}, since.map((c) => h("li", {}, h("code", {}, short(c.id)), ` ${c.subject} `, h("span", { class: "dim" }, c.author)))) : null,
          h("p", {}, "Choose for each file, then look at the plan again."), bad.map((p) => h("div", {}, diff(p, files.get(p) ?? null, draft.changes[p]), h("div", { class: "buttons" },
            act("Use theirs", async () => { delete draft.changes[p]; next(p); }), act("Use mine", async () => { draft.old[p] = files.get(p) ?? null; next(p); }))))));
        const next = (p) => { bad.splice(bad.indexOf(p), 1); if (!bad.length) settle(); else toast(`${p} is decided. ${count(bad.length, "file")} left`); };
        return;
      }
      settle();
    }, { class: "main" }), act("Throw my draft away", async () => { forget(); load(); })));
  const settle = () => { draft.base = source.commit; save(k, draft); fill(say); frame(); if (label) fields(); if (changed().length) look(); else { fill(result); fill(commit); } };
  const forget = () => { draft = { base: source.commit, changes: {}, message: "" }; save(k, null); planned = null; };
  const put = (path, text) => { note(path, text); planned = null; frame(); };
  const note = (path, text) => {
    const before = files.has(path) ? files.get(path) : null;
    draft.old ??= {};
    if (!(path in draft.old)) draft.old[path] = before;
    if (text === before) { delete draft.changes[path]; delete draft.old[path]; } else draft.changes[path] = text;
    save(k, draft);
  };

  // One field after the other, each in the file that a person chooses.
  let edits = Promise.resolve();
  const fields = async () => {
    fill(form, loading());
    let f;
    try { f = await ask("form", body({ label })); } catch (e) { return fill(form, h("h2", {}, label), fault(e)); }
    if (gone) return;
    const shared = f.files.find((x) => !x.own), many = (shared?.users.length ?? 0) > 1;
    const own = h("select", { "aria-label": "Where to write" }, shared ? h("option", { value: "" }, `${shared.path}: ${many ? `for all ${shared.users.length} targets` : "the package"}`) : null, h("option", { value: "own" }, `only for ${folder}`));
    if (f.files.some((x) => x.own)) own.value = "own";
    const list = [], at = (p) => p.reduce((v, n) => v?.[n], f.spec);
    const walk = (defs, path) => {
      for (const d of defs) {
        const p = [...path, d.name];
        if (d.is === "object" && path.length < 2) walk(d.fields, p);
        else if (["int", "text", "enum", "size", "cpu", "duration", "count", "bool"].includes(d.is)) list.push({ p, d });
      }
    };
    walk(f.definition?.spec.fields ?? [], []);
    const pod = (n, name, about, is) => ({ p: ["pod", "containers", n, ...name], d: { is, about, default: null } });
    for (const n of Object.keys(f.spec?.pod?.containers ?? {})) list.unshift(pod(n, ["image"], "What runs, with its digest.", "text"), pod(n, ["resources", "cpu"], "CPU that is kept free for it, such as 500m.", "cpu"), pod(n, ["resources", "memory"], "The most memory it may use, such as 256Mi.", "size"));
    const copies = list.findIndex((x) => x.p.join() === "copies");
    if (copies > 0) list.unshift(...list.splice(copies, 1));
    const row = ({ p, d }) => {
      const value = at(p), name = p.join("."), shown = p[1] === "containers" ? `${p.at(-1)} of ${p[2]}` : name, place = f.places[`spec.${name}`];
      const set = async (v) => {
        // One after the other: each begins with what the one before has left.
        const mine = edits.then(async () => {
          let r, was;
          do {
            was = JSON.stringify(draft.changes);
            r = await ask("edit", body({ label, path: ["spec", ...p], value: v, own: own.value === "own" }));
            // Somebody typed into the text meanwhile. The answer does not know that yet.
          } while (was !== JSON.stringify(draft.changes));
          put(r.file, r.text);
          open = r.file;
          const here = document.activeElement?.closest?.("form, .fields") ? document.activeElement : null;
          const typed = [...form.querySelectorAll("input")].filter((i) => i !== input && i.value !== i.was).map((i) => [i.getAttribute("aria-label"), i.value]);
          const at = here?.getAttribute("aria-label");
          await fields();
          const find = (n) => form.querySelector(`[aria-label="${CSS.escape(n)}"]`);
          for (const [n, t] of typed) if (find(n)) find(n).value = t;
          if (at) find(at)?.focus();
          look();
        });
        edits = mine.catch(() => {});
        return mine;
      };
      let input;
      if (d.is === "bool") input = h("select", { "aria-label": name, on: { change: () => set(input.value === "" ? null : input.value === "true").catch(sorry) } }, h("option", { value: "" }, `default: ${flat(d.default)}`), h("option", { value: "true" }, "true"), h("option", { value: "false" }, "false"));
      else if (d.is === "enum") input = h("select", { "aria-label": name, on: { change: () => set(input.value || null).catch(sorry) } }, h("option", { value: "" }, `default: ${flat(d.default)}`), d.values.map((v) => h("option", { value: v }, v)));
      else input = h("input", { "aria-label": name, spellcheck: "false", placeholder: d.default === null || d.default === undefined ? "" : `default: ${flat(d.default)}`, inputmode: d.is === "int" ? "numeric" : null, on: { change: () => {
        const t = input.value.trim();
        if (d.is === "int" && t && !/^-?\d+$/.test(t)) return toast(`${name} is a whole number`, null, true);
        set(t === "" ? null : d.is === "int" || (d.is === "count" && /^\d+$/.test(t)) ? Number(t) : t).catch(sorry);
      }, keydown: (e) => { if (e.key === "Enter") input.blur(); } } });
      input.value = value === undefined || value === null ? "" : String(value);
      input.was = input.value;
      return h("label", { class: "field" }, h("span", { title: name }, shown), input, h("small", {}, d.about, place ? h("span", { class: "dim" }, ` ${place[0]}:${place[1]}${place[2]}`) : null));
    };
    const basic = list.filter((x) => at(x.p) !== undefined), rest = list.filter((x) => at(x.p) === undefined);
    fill(form, h("h2", {}, "Fields of ", h("b", {}, label)), h("p", {}, "Write changes to ", own), many ? h("p", { class: "note" }, "These targets use the same package: ", shared.users.map((u) => `${u.folder} (${u.installation})`).join(", ")) : null,
      h("div", { class: "fields" }, basic.map(row)), rest.length ? h("details", {}, h("summary", {}, `${count(rest.length, "more field")} with their defaults`), h("div", { class: "fields" }, rest.map(row))) : null);
    const want = q.get("path");
    if (want) form.querySelector(`[aria-label="${CSS.escape(want)}"]`)?.focus();
  };
  const sorry = (e) => toast(e.text ?? e.message, e.fix, true);

  const frame = () => {
    const all = [...new Set([...files.keys(), ...changed()])].sort();
    if (!open || !all.includes(open)) open = changed()[0] ?? source.files.find((f) => label && f.objects.some((o) => o.label === label))?.path ?? all.find((f) => files.get(f) !== null) ?? null;
    const text = open in draft.changes ? draft.changes[open] : files.get(open);
    const area = h("textarea", { "aria-label": `Text of ${open}`, spellcheck: "false", wrap: "off", rows: Math.min(34, Math.max(10, (text ?? "").split("\n").length + 1)), readonly: Boolean(branch), on: {
      input: () => { clearTimeout(area.wait); area.wait = setTimeout(() => quiet(), 600); },
      blur: () => quiet(),
      keydown: (e) => { if (e.key === "Tab" && !e.shiftKey && !branch) { e.preventDefault(); area.setRangeText("  ", area.selectionStart, area.selectionEnd, "end"); quiet(); } },
    } });
    area.value = text ?? "";
    // Remembers the text without drawing the page again under the hands of a person.
    const quiet = () => {
      clearTimeout(area.wait);
      if (area.value === (open in draft.changes ? draft.changes[open] : files.get(open))) return;
      note(open, area.value);
      stale();
    };
    const info = source.files.find((f) => f.path === open);
    fill(editor, h("h2", {}, branch ? `Files of ${branch}` : "Files"), h("div", { class: "editor" }, h("ul", { class: "files" }, all.map((f) => h("li", {}, h("button", { class: f === open ? "on" : null, disabled: files.get(f) === null && !(f in draft.changes), on: { click: () => { open = f; frame(); } } }, f in draft.changes ? h("b", { title: "changed" }, "● ") : null, f.startsWith(`${folder}/`) ? f.slice(folder.length + 1) : f))),
      branch ? null : h("li", {}, h("button", { class: "quiet", on: { click: add } }, "+ new file"))),
      h("div", {}, h("p", { class: "dim" }, open, info && info.users.length > 1 ? `, used by ${info.users.length} targets` : "", info?.objects.length ? `: ${info.objects.map((o) => o.label).join(", ")}` : ""), text === null || text === undefined ? h("p", {}, "This file is removed. ", act("Keep it", async () => put(open, files.get(open)))) : area,
        branch ? null : h("div", { class: "buttons" }, h("button", { class: "main", on: { click: () => { quiet(); frame(); look(); } } }, "See what it does"), open in draft.changes ? act("Undo this file", async () => { put(open, files.get(open) ?? null); if (!files.has(open)) { delete draft.changes[open]; save(k, draft); } frame(); if (label) fields(); look(); }) : null, text !== null && files.has(open) ? act("Remove file", async () => { put(open, null); look(); }, { class: "quiet" }) : null))));
  };
  const stale = () => { if (planned) { planned = null; fill(commit, h("p", { class: "note" }, "The files have changed since this plan. Look again before you commit.")); } };
  const add = () => {
    const path = prompt("Path of the new file", `${folder}/new.yaml`);
    if (path) { open = path; put(path, "kind: \nname: \nspec: {}\n"); }
  };

  let turn = 0;
  const look = async () => {
    const mine = ++turn;
    if (!branch && !changed().length) { planned = null; fill(result); fill(commit); return; }
    const diffs = changed().map((p) => diff(p, files.get(p) ?? null, draft.changes[p]));
    fill(result, h("h2", {}, branch ? `What ${branch} would change` : "What your change does"), diffs, loading("Asking for the plan…"));
    fill(commit);
    let p;
    try { p = await ask("plan", body()); } catch (e) {
      if (mine !== turn || gone) return;
      if (e.code === "BranchMoved") return load(true);
      return fill(result, h("h2", {}, "What your change does"), diffs, fault(e, look));
    }
    if (mine !== turn || gone) return;
    planned = p;
    const bad = p.plans.some((x) => x.fault);
    fill(result, h("h2", {}, branch ? `What ${branch} would change` : "What your change does"), diffs, p.plans.map((x) => h("div", {}, h("h3", {}, "Plan of ", h("b", {}, x.target), h("span", { class: "dim" }, ` ${x.namespace}`)), x.fault ? h("div", { class: "fault" }, h("b", {}, x.fault.text), x.fault.fix ? h("pre", {}, x.fault.fix) : null) : plan(x.plan, x.namespace))),
      p.others.length ? h("p", { class: "note" }, "Other installations use this package too. What it does there is not known here: ", p.others.map((o) => `${o.folder} (${o.installation})`).join(", ")) : null);
    if (branch) return;
    if (bad) return fill(commit, h("p", { class: "note" }, "Correct the mistakes first. Nothing can be committed."));
    offer(p);
  };
  const offer = (p) => {
    const way = source.way, message = h("textarea", { rows: 3, "aria-label": "Why", placeholder: "Why you make this change", on: { input: () => { draft.message = message.value; save(k, draft); } } });
    message.value = draft.message ?? "";
    const direct = h("select", { "aria-label": "Where the commit goes" }, way.direct ? h("option", { value: "direct" }, `to ${p.branch}: it is applied at once`) : null, h("option", { value: "" }, "to a new branch: others look at it first"));
    const waits = p.plans.flatMap((x) => x.plan.waits);
    if (!way.allowed) return fill(commit, h("h2", {}, "Commit"), h("p", {}, way.why, ". Until then, take the change with you:"), h("div", { class: "buttons" }, act("Copy as a patch", async () => { await navigator.clipboard.writeText(patch()); toast("Copied", `Apply it with: git apply`); })));
    fill(commit, h("h2", {}, "Commit"), waits.length ? h("div", { class: "card wait" }, h("b", {}, "This change loses something. "), `The commit does not lose it yet: ${count(waits.length, "step")} will wait until a person permits the loss.`) : null,
      h("label", { class: "field tall" }, h("span", {}, "Why"), message), h("label", { class: "field" }, h("span", {}, "Where"), direct),
      h("div", { class: "buttons" }, act("Commit", async () => {
        try {
          const r = await ask("commit", body({ message: message.value, direct: direct.value === "direct", plans: Object.fromEntries(p.plans.map((x) => [x.target, x.plan.hash])) }));
          forget();
          location.hash = `#/follow?${new URLSearchParams({ ...here, commit: r.commit, branch: r.branch, into: r.into, direct: r.direct ? "1" : "" })}`;
        } catch (e) {
          if (e.code === "BranchMoved") { toast(e.text, "Nothing was committed", true); await load(true); } else if (e.code === "PlanChanged") { toast(e.text, e.fix, true); await look(); } else fill(failed, fault(e));
        }
      }, { class: "main" }), act("Throw the draft away", async () => { forget(); frame(); if (label) fields(); look(); }, { class: "quiet" })), failed,
      h("p", { class: "dim" }, "The commit carries your name as its author, and the hash of this plan. Nothing else is written. If the branch or the plan changes before that, nothing is committed."));
  };
  const failed = h("div");
  const patch = () => changed().map((p) => {
    const old = files.get(p) ?? null, young = draft.changes[p], all = lines(old, young), a = all.filter((l) => l[0] !== "+").length, b = all.filter((l) => l[0] !== "-").length;
    return `--- ${old === null ? "/dev/null" : `a/${p}`}\n+++ ${young === null ? "/dev/null" : `b/${p}`}\n@@ -${a ? 1 : 0},${a} +${b ? 1 : 0},${b} @@\n${all.map((l) => l.join("")).join("\n")}\n`;
  }).join("");

  const other = h("input", { placeholder: "another branch", "aria-label": "Plan another branch", spellcheck: "false", value: branch ?? "" });
  const targets = now.status?.sources ?? [];
  fill(el, h("h1", {}, branch ? "A branch" : "Change files"), repository ? null : h("p", {}, "Choose what to change:"), repository ? h("div", { class: "tools" }, h("b", {}, folder), h("span", { class: "dim cut" }, repository), h("form", { class: "tools right", on: { submit: (e) => { e.preventDefault(); location.hash = `#/change?${new URLSearchParams({ ...here, branch: other.value.trim() })}`; } } }, other, h("button", {}, "Plan it"))) : h("ul", {}, targets.map((s) => h("li", {}, h("a", { href: `#/change?${new URLSearchParams({ repository: s.repository, folder: s.folder })}` }, s.folder)))),
    say, branch ? [result, editor] : [form, editor, result, commit]);
  if (repository) load();
  return { title: "Change files", leave: () => { gone = true; } };
}

/** What became of a commit, until it is settled, refused or overtaken. */
export function followed(el, q) {
  const id = q.get("commit") ?? "", folder = q.get("folder"), repository = q.get("repository"), into = q.get("into"), direct = q.get("direct");
  const began = Date.now();
  let reached = false;
  const show = () => {
    const s = now.status?.sources.find((x) => x.repository === repository && x.folder === folder);
    const back = new URLSearchParams({ repository, folder });
    const step = (kind, text, more) => h("li", {}, sign(kind, null, true), h("div", {}, h("b", {}, text), more ? h("div", { class: "dim" }, more) : null));
    if (!direct) {
      return fill(el, h("h1", {}, "Your commit waits for others"), h("ol", { class: "steps" }, step("ok", "Committed and pushed", h("code", {}, short(id))), step("wait", `Now somebody merges the branch into ${into}`, "It is applied after that, and not before.")),
        h("p", {}, "The branch: ", h("code", {}, q.get("branch"))), h("p", { class: "dim" }, "Open a pull request for it where the repository lives."),
        h("div", { class: "buttons" }, act("Copy the name", () => navigator.clipboard.writeText(q.get("branch")).then(() => toast("Copied"))), h("a", { class: "button", href: `#/change?${new URLSearchParams({ repository, folder, branch: q.get("branch") })}` }, "Its plan now"), h("a", { class: "button", href: `#/commits?${back}` }, "Commits")));
    }
    const seen = s?.seen === id, applied = s?.commit === id, bad = seen && ["Held", "Refused", "HistoryChanged"].includes(s.state);
    const passed = reached && !seen && !applied;
    if (seen || applied) reached = true;
    const broken = problems(), waits = now.status?.waits ?? [], done = applied && now.status?.settled;
    const title = passed ? "A newer commit has taken its place" : bad ? "The commit is not applied" : !applied ? "On its way" : done && !broken.length && !waits.length ? "Done" : waits.length ? "It waits for a person" : broken.length && now.status.settled ? "Applied, and something is broken" : "Being carried out";
    fill(el, h("h1", {}, sign(bad || (applied && broken.length) ? "bad" : done && !waits.length ? "ok" : waits.length && applied ? "wait" : "busy", null, true), title), h("ol", { class: "steps" },
      step("ok", `Committed and pushed to ${into}`, h("code", {}, short(id))), step(seen || applied || passed ? "ok" : "busy", "Found by the core", seen || applied || passed ? null : s?.state === "Unreachable" ? [ticks(s.text), ". ", ticks(s.fix)] : Date.now() - began > 45000 ? "This takes longer than it should. Look at the source on the overview." : "It looks every 30 seconds, and was told to look now"),
      step(bad ? "bad" : applied ? "ok" : "busy",  bad ? ticks(s.text) : applied ? "Applied" : "Applied, when the files are right", bad ? [ticks(s.fix), h("ul", { class: "errors" }, s.errors.map((e) => h("li", {}, h("code", {}, `${e.file}:${e.line}`), " ", e.what)))] : null),
      step(!applied ? "off" : done ? (broken.length ? "bad" : "ok") : "busy", done ? "Settled" : "Settled, when everything is as described", applied && !done ? [...now.objects.values()].filter((o) => o.ready !== "yes").slice(0, 8).map((o) => h("div", {}, link(o.ns, `${o.kind}/${o.name}`), ` ${o.text ?? ""}`)) : null)),
      waits.map((w) => h("p", {}, sign("wait", null, true), " ", h("a", { href: `#/decide?id=${encodeURIComponent(w.id)}` }, `${w.object}: ${w.question ? "a question" : w.step}`))),
      applied ? broken.slice(0, 5).map((p) => h("div", { class: "card bad" }, link(p.namespace, p.object), h("p", {}, p.text), p.fix ? h("p", { class: "next" }, h("b", {}, "Next: "), p.fix) : null)) : null,
      h("div", { class: "buttons" }, bad ? h("a", { class: "button main", href: `#/change?${back}` }, "Correct the files") : null, h("a", { class: "button", href: `#/commits?${back}` }, "Commits, and taking one back")));
  };
  show();
  return { title: "Follow a commit", update: show };
}

export function commits(el, q) {
  const sources = () => now.status?.sources.filter((s) => s.folder) ?? [];
  const box = h("div");
  let key = "";
  const load = () => {
    const want = q.get("folder"), l = sources().filter((s) => !want || (s.folder === want && s.repository === q.get("repository")));
    const k = JSON.stringify(l.map((s) => [s.folder, s.seen, s.commit, s.state]));
    if (k === key) return;
    key = k;
    if (!l.length) return fill(box, now.status ? empty("No repository is applied yet") : loading());
    fill(box, l.map((s) => {
      const list = h("div", {}, loading()), here = { repository: s.repository, folder: s.folder };
      ask("commits", { ...here, limit: 50 }).then((all) => {
        const applied = all.findIndex((c) => c.id === s.commit);
        fill(list, h("ol", { class: "commitlist" }, all.map((c, i) => h("li", {}, h("code", {}, short(c.id)), h("div", {}, h("b", {}, c.subject), h("div", { class: "dim" }, c.author, c.committer !== c.author ? ` through ${c.committer}` : "", ", ", when(c.at), `, ${count(c.files.length, "file")}`), h("div", { class: "out" })),
          c.id === s.commit ? sign("ok", "applied") : applied >= 0 && i < applied ? sign(["Held", "Refused"].includes(s.state) ? "bad" : "busy", "not applied") : null,
          h("div", { class: "buttons" }, h("button", { class: "quiet", on: { click: (e) => show(e, here, c) } }, "What changed"), act("Take back", async () => {
            const r = await ask("revert", { ...here, commit: c.id });
            const files = (await ask("source", here)).files, old = {};
            for (const p of Object.keys(r.changes)) old[p] = files.find((f) => f.path === p)?.text ?? null;
            const kept = keep(s.repository, s.folder);
            if (read(kept) && !confirm("There is a draft for this target. Throw it away?")) return;
            save(kept, { base: r.base, changes: r.changes, message: r.message, old });
            location.hash = `#/change?${new URLSearchParams(here)}`;
          }, { class: "quiet", title: "Makes a draft that undoes this commit. You see its plan before anything is written" }))))), all.length ? null : empty("No commit touches this target"));
      }, (e) => fill(list, fault(e, () => { key = ""; load(); })));
      return h("section", {}, h("h2", {}, s.folder, " ", sign({ Applied: "ok", Detached: "off", HistoryChanged: "wait" }[s.state] ?? (s.state === "New" ? "busy" : "bad"), s.state === "HistoryChanged" ? "History rewritten" : s.state)), h("p", { class: "dim" }, s.repository), s.text ? h("p", {}, ticks(s.text)) : null, s.errors?.length ? h("ul", { class: "errors" }, s.errors.map((e) => h("li", {}, h("code", {}, `${e.file}:${e.line}`), " ", e.what))) : null,
        s.state === "HistoryChanged" ? accept(s) : null, h("div", { class: "buttons" }, s.state === "Detached" ? null : h("a", { class: "button main", href: `#/change?${new URLSearchParams(here)}` }, "Change files"), act("Look now", () => send("sync", {}))), list);
    }));
  };
  const accept = (s) => {
    const typed = h("input", { "aria-label": "First eight characters of the commit", placeholder: short(s.seen), on: { input: () => { go.disabled = typed.value.trim() !== short(s.seen); } } });
    const go = act("Accept this history", () => send("accept", { target: s.folder, commit: s.seen }), { class: "danger", disabled: true });
    return h("div", { class: "card wait" }, h("b", {}, "Somebody rewrote the history of this branch."), h("p", {}, "Nothing was applied. If you know why, accept the new history. Type the beginning of the commit:"), typed, go);
  };
  const show = async (e, here, c) => {
    const out = e.target.closest("li").querySelector(".out");
    if (out.childNodes.length) return fill(out);
    fill(out, loading());
    try { const r = await ask("show", { ...here, commit: c.id }); fill(out, r.files.map((f) => f.odd ? h("p", { class: "note" }, `${f.odd}. Look at it with git`) : diff(f.path, f.old, f.new))); } catch (x) {
      fill(out, h("ul", { class: "errors" }, c.files.map((f) => h("li", {}, h("code", {}, f)))), x.code === "NotAllowed" ? h("p", { class: "dim" }, "To show the content, this console needs its own copy of the repository: name it under commits in ui.yaml.") : fault(x));
    }
  };
  const open = h("div"), p = pulls(open);
  fill(el, h("h1", {}, "Changes"), open, box);
  load();
  return { title: "Changes", update: load, leave: p.leave };
}
