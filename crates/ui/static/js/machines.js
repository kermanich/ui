// Machines: which one is in trouble and what follows from it, what stands on it, and how to take it away or add one.
import { ask, change } from "./api.js";
import { act, at, bytes, count, cpus, dialog, empty, fault, fill, h, link, loading, sign, ticks, toast, when } from "./dom.js";
import { chart, column } from "./chart.js";
import { guard } from "./rights.js";
import { steady } from "./rollouts.js";
import { label, now } from "./store.js";

// state: sign, word, and what the core does about it or leaves alone.
const STATE = {
  ready: ["ok", "ready", ""],
  joining: ["wait", "wants to join", "It gets nothing until you have compared its key."],
  draining: ["busy", "being emptied", "It gets nothing new. Copies move one after the other, so that every service keeps enough of them."],
  drained: ["off", "empty", "No program runs on it, so you may switch it off for your work. Volumes stay on its disks: do not erase them. It stays empty until the drain ends."],
  silent: ["busy", "silent", "The core has not heard it for a moment. Its programs go on, and nothing is moved yet."],
  unreachable: ["wait", "not reachable", "The core does not hear it, but another machine still does. So it is running, and nothing is moved."],
  lost: ["bad", "lost", "Programs without a disk have been started on other machines. Whatever has a volume here waits: it could still be running."],
  dead: ["off", "off, says a person", "Its volumes count as free. If it comes back, its old copies are stopped first."],
  locked: ["bad", "keys do not open", "It gets nothing new, and nothing is moved. It has no new secrets or certificates, and may not reach other machines. This ends by itself when its keys open."],
  blocked: ["bad", "shut out", "It is not let in until a person ends this."],
};
const known = (n) => STATE[n.state] ?? ["busy", n.state, ""];
const room = (name, [used, all], show) => {
  const part = all ? used / all : 0;
  return h("div", { class: "meter" }, h("span", {}, name), h("div", { class: `bar${part > 0.9 ? " bad" : ""}`, role: "img", "aria-label": `${Math.round(part * 100)} % is promised` }, h("i", { style: { width: `${Math.min(100, part * 100)}%` } })), h("span", {}, all ? `${show(used)} of ${show(all)}` : "unknown"));
};
const field = (text, input, about) => h("label", { class: "field" }, h("span", {}, text), input, about ? h("small", {}, about) : null);
const cancel = (d) => h("button", { on: { click: () => d().close() } }, "Cancel");

function drain(n, again) {
  const why = h("input", { "aria-label": "Why", maxlength: 300, placeholder: "new disk, kernel update" }), hours = h("select", { "aria-label": "Ends after" }, [["1", "1 hour"], ["4", "4 hours"], ["24", "1 day"], ["168", "7 days"]].map(([v, t]) => h("option", { value: v, selected: v === "4" }, t)));
  const d = dialog(`Empty ${n.name}`, h("p", {}, "Copies move to other machines one after the other. A service never loses more copies at once than its description allows. What has a volume on this machine cannot move: it is shown as what is left."), field("Why", why), field("Ends after", hours, "Then the machine gets copies again, also if nobody remembers."),
    h("div", { class: "buttons" }, act("Empty it", async () => { await ask("node-drain", { name: n.name, reason: why.value, hours: Number(hours.value) }); toast(`${n.name} is being emptied`); d.close(); again(); }, { class: "main" }), cancel(() => d)));
  why.focus();
}
/** A wrong word here lets two programs write to the same data, so it takes the name, and shows what follows. */
function dead(n, again) {
  const typed = h("input", { "aria-label": "Name of the machine", spellcheck: "false", autocomplete: "off", on: { input: () => { go.disabled = typed.value.trim() !== n.name; } } }), why = h("input", { "aria-label": "How do you know", maxlength: 300, placeholder: "I pulled its power cable" });
  const go = act("It is off", async () => { await ask("node-dead", { name: n.name, boot: n.boot, reason: why.value }); toast(`${n.name} counts as off`); d.close(); again(); }, { class: "danger", disabled: true });
  const d = dialog(`Is ${n.name} really off?`, h("div", { class: "card bad" }, h("b", {}, "Only say this if its power is off."), h("p", {}, "What has a volume there is started elsewhere then. If the machine still runs, two programs may write the same data, and the data is damaged.")),
    h("p", {}, "Not heard since ", at(n.since), ". This is about its boot ", h("code", {}, n.boot || "unknown"), ": if it has started again since, the word does not count."), field("How do you know", why), field("Type its name", typed), h("div", { class: "buttons" }, go, cancel(() => d)));
  typed.focus();
}
function accept(n, again) {
  const groups = n.fingerprint.replace(/^SHA256:/, "").match(/.{1,8}/g) ?? [], last = groups.at(-1) ?? "";
  const typed = h("input", { "aria-label": "Last eight characters", spellcheck: "false", autocomplete: "off", maxlength: 8, on: { input: () => { go.disabled = !last || typed.value.trim().toLowerCase() !== last; } } });
  const go = act("It is the same: let it in", async () => { await ask("node-accept", { name: n.name, fingerprint: n.fingerprint }); toast(`${n.name} may join`); d.close(); again(); }, { class: "main", disabled: true });
  const d = dialog(`Let ${n.name} in?`, h("p", {}, "Compare this with the screen of the machine. It prints “Waiting for a person to accept”, and then its key:"), h("p", { class: "print", "aria-label": `Fingerprint of ${n.name}` }, "SHA256: ", groups.slice(0, -1).map((g) => h("span", {}, g)), h("span", { class: "unsaid" }, "????????")),
    field("The last eight", typed, "Read them from the screen of the machine. They are left out here on purpose."), h("p", { class: "dim" }, `It asks from ${n.address || "an unknown address"}. If the rest is not the same, somebody else is asking: close this, and make a new token.`), h("div", { class: "buttons" }, go, cancel(() => d)));
  typed.focus();
}
const command = (text) => [h("pre", { class: "command" }, text), act("Copy", () => navigator.clipboard.writeText(text).then(() => toast("Copied")))];
/** The token is in this window and nowhere else. It is gone when the window closes. */
function add(kind, again) {
  const node = kind === "node", name = h("input", { "aria-label": "Name", spellcheck: "false", autocomplete: "off", placeholder: node ? "n4" : "core-2" }), labels = h("input", { "aria-label": "Labels", spellcheck: "false", placeholder: "zone=a disk=fast" });
  const body = h("div"), make = act("Make a token", async () => {
    const pairs = labels.value.trim().split(/\s+/).filter(Boolean).map((l) => l.split(/=(.*)/s));
    if (pairs.some((p) => p.length < 2)) return toast("Write labels as key=value", null, true);
    const r = await ask(`${node ? "node" : "member"}-add`, { name: name.value.trim(), ...(node ? { labels: Object.fromEntries(pairs) } : {}) });
    fill(body, h("p", {}, "This is shown once, and is good once, for 15 minutes."), h("ol", { class: "todo" }, node ? [h("li", {}, "Run this on the new machine, as root:", command(`kermanich-node join ${r.token}`)), h("li", {}, "It prints its key. Come back to this page: the machine appears under “wants to join”. Compare the key there, and let it in.")]
      : [h("li", {}, "On a machine that is a member already, write the keys into a file, and carry it over:", command("kermanich member kit member.kit")), h("li", {}, "On the new machine, as root, with its own address:", command(`kermanich setup --address <its address> --kit member.kit --member ${r.token}`)), h("li", {}, "Delete the file. Whoever has it and a disk reads every secret."), h("li", {}, "The new member catches up first. Two that have caught up begin to vote together.")]),
      h("div", { class: "buttons" }, h("button", { on: { click: () => d.close() } }, "I have it")));
    again();
  }, { class: "main" });
  const d = dialog(node ? "Add a machine" : "Add a member of the store", body);
  fill(body, h("p", {}, node ? "It will run copies. It has to reach 14610/tcp of the core, and 14600/udp of every other machine." : "Three members keep working when one is lost, five when two are. An even number is no safer than one less."), field("Name", name), node ? field("Labels", labels, "They decide where copies may go. Only people change them.") : null, h("div", { class: "buttons" }, make, cancel(() => d)));
  name.focus();
}

function machineCard(n, u, st, again, alone = false) {
  const [kind, text, about] = known(n), G = (b, role = "operator") => guard(b, role, "/"), button = (t, f, c) => h("button", { class: c, on: { click: f } }, t);
  const gone = ["silent", "unreachable", "lost"].includes(n.state), drains = ["draining", "drained"].includes(n.state), labels = Object.entries(n.labels);
  return h("section", { class: `card machine ${kind === "bad" ? "bad" : kind === "wait" ? "wait" : ""}`, "aria-label": n.name }, h("div", {}, sign(kind, text), h("b", {}, n.name), h("span", { class: "dim" }, n.address), drains || n.state === "blocked" ? null : h("span", { class: "dim right" }, `${text} since `, at(n.since))),
    n.why ? h("p", {}, ticks(n.why)) : null, about ? h("p", { class: "dim" }, about) : null,
    n.left.length ? h("div", {}, h("b", {}, `${count(n.left.length, "thing")} still there:`), h("ul", { class: "plain" }, n.left.slice(0, 20).map((x) => h("li", {}, ticks(x)))), n.left.length > 20 ? h("p", { class: "dim" }, `and ${n.left.length - 20} more`) : null) : null,
    n.state === "joining" ? null : [room("CPU", n.cpu_milli, cpus), room("Memory", n.memory_bytes, bytes)],
    h("p", { class: "facts" }, h("span", {}, count(n.copies, "copy", "copies")), st?.platform ? h("span", {}, st.platform) : null, labels.map(([k, v]) => h("span", {}, h("code", {}, `${k}=${v}`)))),
    h("div", { class: "buttons" }, n.state === "joining" ? G(button("Compare its key…", () => accept(n, again), "main"), "owner") : alone ? null : h("a", { class: "button", href: `#/machines?${new URLSearchParams({ name: n.name })}` }, "What runs on it"),
      drains || n.state === "blocked" ? G(act(drains ? "End the drain" : "Let it in again", async () => { await ask("node-undrain", { name: n.name }); toast(`${n.name} gets copies again`); again(); }), "operator") : n.state === "ready" || gone ? G(button("Empty it…", () => drain(n, again))) : null,
      ["silent", "lost"].includes(n.state) ? G(button("It is off…", () => dead(n, again), "danger"), "owner") : null, ["dead", "drained"].includes(n.state) && !n.copies ? G(button("Remove…", () => remove(n, again)), "owner") : null));
}
function remove(n, again) {
  const d = dialog(`Remove ${n.name}?`, h("p", {}, "The core forgets this machine and its key. To bring it back, it has to join again with a new token. The core refuses this as long as a copy or a volume is on it."), h("div", { class: "buttons" }, act("Remove it", async () => { await ask("node-remove", { name: n.name }); toast(`${n.name} is removed`); d.close(); again(); }, { class: "danger" }), cancel(() => d)));
}
function membersOf(l, again) {
  const newest = l.reduce((m, x) => Math.max(m, x.applied ?? 0), 0), votes = l.filter((m) => m.votes).length, heard = l.filter((m) => m.votes && m.applied !== null && m.ago < 5000).length, need = Math.floor(votes / 2) + 1, spare = heard - need;
  const state = (m) => m.applied === null ? ["bad", "not heard"] : m.ago >= 5000 ? ["bad", `silent for ${Math.round(m.ago / 1000)} s`] : newest - m.applied > 100 ? ["busy", `${newest - m.applied} records behind`] : ["ok", "up to date"];
  return [h("p", {}, sign(spare > 0 || votes === 1 ? "ok" : "bad", null, true), votes === 1 ? " One machine keeps the state. If it is lost, only a backup helps. Add two more for an installation that has to survive that." : spare > 0 ? ` ${heard} of ${votes} members answer. ${count(spare, "more")} may fail, and everything still works.` : ` Only ${heard} of ${votes} members answer. If one more fails, nothing can be changed until it is back. Programs keep running.`),
    h("div", { class: "x" }, h("table", {}, h("thead", {}, h("tr", {}, ["Member", "Role", "State", "Address", ""].map((t) => h("th", {}, t)))), h("tbody", {}, l.map((m) => h("tr", {}, h("td", {}, h("b", {}, m.name)), h("td", {}, m.leads ? "leads" : m.votes ? "votes" : "catches up"), h("td", {}, sign(...state(m))), h("td", {}, m.address),
      h("td", { class: "links" }, m.leads && votes > 1 ? guard(act("Let another one lead", async () => { await ask("hand-over"); toast("Another member leads now"); again(); }, { title: "Before work on this machine" }), "operator", "/") : !m.leads ? guard(h("button", { on: { click: () => retire(m, votes, again) } }, "Take out…"), "owner", "/") : null)))))),
    h("div", { class: "buttons" }, guard(h("button", { on: { click: () => add("member", again) } }, "Add a member…"), "owner", "/"))];
}
function retire(m, votes, again) {
  const typed = h("input", { "aria-label": "Name of the member", spellcheck: "false", on: { input: () => { go.disabled = typed.value.trim() !== m.name; } } }), go = act("Take it out for good", async () => { await ask("member-retire", { name: m.name }); toast(`${m.name} is no member any more`); d.close(); again(); }, { class: "danger", disabled: true });
  const d = dialog(`Take ${m.name} out?`, h("p", {}, `${count(votes - (m.votes ? 1 : 0), "voting member")} will be left${votes - 1 === 2 && m.votes ? ". With two, both have to work: add another one soon" : ""}. Its copy of the state is not used again. To come back it needs a new token.`), field("Type its name", typed), h("div", { class: "buttons" }, go, cancel(() => d)));
  typed.focus();
}

export function machines(el, q) {
  let gone = false, timer = 0, only = q.get("name"), usage = null, turn = 0, usedAt = 0;
  const title = h("h1"), top = h("div"), members = h("div"), nodes = h("div"), uses = h("div"), say = h("div"), dm = steady(members), dn = steady(nodes), du = steady(uses);
  const head = () => fill(title, only ? [h("a", { href: "#/machines" }, "Machines"), h("span", { class: "dim" }, " / "), only] : "Machines");
  const load = async () => {
    clearTimeout(timer);
    const mine = ++turn;
    try {
      if (Date.now() - usedAt > 14000) { usage = await ask("usage").catch(() => usage); usedAt = Date.now(); }
      const [n, m, on] = await Promise.all([ask("nodes"), only ? null : ask("members").catch((e) => e), only ? ask("machine", { name: only }) : null]);
      if (gone || mine !== turn) return;
      fill(say);
      draw(n, m, on);
    } catch (e) { if (!gone && mine === turn) fill(say, fault(e, load)); }
    if (!gone && mine === turn) timer = setTimeout(load, 3000);
  };
  const draw = (all, m, on) => {
    const order = ["lost", "barred", "blocked", "locked", "joining", "unreachable", "silent", "draining", "drained", "ready", "off", "dead"], list = all.filter((n) => !only || n.name === only).sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || a.name.localeCompare(b.name, "en", { numeric: true }));
    const nodeOf = (n) => now.status?.nodes?.find((x) => x.name === n.name);
    const ready = all.filter((n) => n.state === "ready").length;
    dn([list, list.map((n) => nodeOf(n)?.platform)], () => [only ? null : h("div", { class: "tools" }, h("h2", {}, `${count(all.length, "machine")} for copies, ${ready} ready`), h("div", { class: "right" }, guard(h("button", { on: { click: () => add("node", load) } }, "Add a machine…"), "owner", "/"))),
      list.length ? h("div", { class: only ? null : "grid" }, list.map((n) => machineCard(n, usage, nodeOf(n), load, Boolean(only)))) : only ? empty("There is no machine with this name. ", h("a", { href: "#/machines" }, "All machines")) : empty("No machine has joined yet")]);
    if (!only) dm(m instanceof Error ? m.text : m.map((x) => ({ ...x, ago: Math.floor((x.ago ?? 0) / 5000) })), () => [h("h2", {}, "Where the state is kept"), m instanceof Error ? fault(m) : membersOf(m, load)]);
    const key = usage ? [on, only, usage.nodes.map((n) => n.points.at.at(-1)), usage.copies.length] : null;
    du(key, () => (usage ? used(usage, only, on) : null));
  };
  head();
  fill(el, title, say, members, nodes, uses);
  fill(nodes, loading());
  load();
  return { title: "Machines", moved: (n) => { only = n.get("name"); head(); fill(members); dm(0, () => null); load(); return true; }, leave: () => { gone = true; clearTimeout(timer); } };
}
function standing(on) {
  return on.length ? h("div", { class: "x" }, h("table", {}, h("thead", {}, h("tr", {}, ["Object", "Copy", "State", "Started", "Cannot move, because of"].map((t) => h("th", {}, t)))), h("tbody", {}, on.slice(0, 300).map((c) => h("tr", {}, h("td", {}, link(c.namespace, c.object), h("span", { class: "dim" }, ` ${c.namespace}`)), h("td", {}, h("code", { title: c.copy }, c.copy.slice(-6))), h("td", {}, sign(c.ready ? "ok" : "busy", c.ready ? "serves" : c.state)), h("td", {}, when(c.created)), h("td", {}, c.volumes.join(", "))))))) : empty("Nothing runs on it");
}
function used(u, only, on) {
  const of = new Map();
  for (const c of u.copies) {
    const k = of.get(c.object) ?? { cpu: 0, memory: 0, most: 0, killed: 0, n: 0 };
    k.cpu += c.points.cpu.at(-1) ?? 0; k.memory += c.points.memory.at(-1) ?? 0; k.most += c.memoryMax ?? 0; k.killed += c.outOfMemory; k.n += 1;
    of.set(c.object, k);
  }
  const nodes = u.nodes.filter((n) => !only || n.name === only), table = [...of].sort((a, b) => b[1].memory - a[1].memory).slice(0, 100);
  return [nodes.length <= 12 ? nodes.map((n) => h("section", {}, h("h2", {}, only ? "The last hour" : `${n.name} in the last hour`), h("div", { class: "charts" }, chart("CPU", column(n.points, "cpu"), cpus, n.cpuMax, "of"), chart("Memory", column(n.points, "memory"), bytes, n.memoryMax, "of"), chart("Disk", column(n.points, "disk"), bytes, n.diskMax, "of")))) : h("p", { class: "dim" }, "Open one machine to see its last hour."),
    h("h2", {}, only ? "What runs on it" : "What uses the machines"), only ? standing(on ?? []) : table.length ? h("div", { class: "x" }, h("table", {}, h("thead", {}, h("tr", {}, ["Object", "Copies", "CPU", "Memory", "Memory limit", "Out of memory"].map((t, i) => h("th", { class: i ? "n" : null }, t)))),
      h("tbody", {}, table.map(([id, k]) => { const o = now.objects.get(id); return h("tr", {}, h("td", {}, o ? [link(o.ns, label(o)), h("span", { class: "dim" }, ` ${o.ns}`)] : h("code", {}, id)), h("td", { class: "n" }, k.n), h("td", { class: "n" }, cpus(k.cpu)), h("td", { class: "n" }, bytes(k.memory)), h("td", { class: "n" }, k.most ? bytes(k.most) : "none"), h("td", { class: "n" }, k.killed ? h("b", { class: "bad" }, count(k.killed, "time")) : "never")); })))) : empty("Nothing has been measured yet. The first numbers come after 15 seconds."),
    h("p", { class: "dim" }, "The bars show what is promised to copies, the lines what is used. One point every 15 seconds, kept in the memory of the core. For longer times use a monitoring system.")];
}
