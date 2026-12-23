// Where an address leads, the frame around every page, keys, and signing in.
import { ask, onSignedOut, signIn, signedOut, token } from "./api.js";
import { act, ago, count, dialog, fill, forget, h, sign, toast, when } from "./dom.js";
import { connect, disconnect, label, listen, look, now, problems } from "./store.js";
import { overview } from "./overview.js";
import { activity, objects } from "./lists.js";
import { alerts } from "./alerts.js";
import { cloud } from "./cloud.js";
import { decide } from "./decide.js";
import { machines } from "./machines.js";
import { learn, role, roles } from "./rights.js";
import { rollouts } from "./rollouts.js";
import { object } from "./object.js";
import { change, commits, followed } from "./change.js";
import { back, computer, offer, waits } from "./signin.js";

const PAGES = { "": overview, objects, object, change, commits, follow: followed, activity, rollouts, machines, machine: machines, cloud, decide, alerts };
const NAV = [["", "Overview", "o"], ["objects", "Objects", "b"], ["commits", "Changes", "c"], ["rollouts", "Rollouts", "r"], ["machines", "Machines", "m"], ["cloud", "Clouds", "l"], ["activity", "Activity", "a"]];

const main = h("main", { id: "main", tabindex: "-1" });
const state = h("div", { class: "state", role: "status" });
const notice = h("div", { class: "notice", role: "alert", hidden: true });
const person = h("span");
const nav = h("nav", { "aria-label": "Pages" });
const head = h("header", { class: "top" }, h("a", { href: "#/", class: "brand" }, h("img", { src: "/icon.svg", alt: "", width: 22, height: 22 }), h("span", {}, "kermanich")),
  state, h("button", { class: "find", on: { click: finder } }, "Find", h("kbd", {}, "/")),
  h("button", { class: "quiet", title: "Keys and session", "aria-label": "Keys and session", on: { click: help } }, person));
let page = null;

function where() {
  const [path, query] = location.hash.replace(/^#\/?/, "").split("?");
  return { name: path, q: new URLSearchParams(query ?? "") };
}
function go() {
  if (!token()) return;
  const { name, q } = where();
  if (!document.querySelector("header.top")) frame();
  // The same page with other words in its address decides itself what to do.
  if (page?.name === name && page.moved?.(q)) return paint();
  page?.leave?.();
  page = null;
  const make = PAGES[name];
  const el = h("div", { class: `page ${name || "overview"}` });
  fill(main, el);
  page = { name, ...(make ? make(el, q) : { title: "Not here" }) };
  if (!make) fill(el, h("h1", {}, "There is no such page"), h("p", {}, h("a", { href: "#/" }, "Back to the overview")));
  main.scrollTo(0, 0);
  main.focus({ preventScroll: true });
  paint();
}
function frame() {
  fill(document.body, h("a", { class: "skip", href: "#main", on: { click: (e) => { e.preventDefault(); main.focus(); } } }, "To the content"), head, nav, notice, main);
}
function paint() {
  const s = now.status, waits = s?.waits?.length ?? 0;
  const broken = problems().length;
  fill(nav, NAV.map(([p, t]) => h("a", { href: `#/${p}`, "aria-current": page?.name === p ? "page" : null }, t,
    p === "" && waits ? h("b", { class: "wait", title: `${count(waits, "thing")} waiting for a person` }, waits) : null)));
  const title = page?.title ?? "Overview";
  document.title = `${waits ? `▲${waits} ` : broken ? "■ " : ""}${title} – ${s?.mode === "test" ? "TEST " : ""}${s?.installation ?? "kermanich"}`;
  document.body.classList.toggle("test", s?.mode === "test");
  // A restart of the core or another leader takes a second or two, and is no news.
  const lost = now.online && !now.core.up && Date.now() - now.core.since > 2500;
  if (!now.online) fill(state, sign("busy", "connecting"));
  else if (!now.core.up) fill(state, lost ? sign("bad", "core not reachable") : sign("busy", "connecting"));
  else if (!s) fill(state, sign("busy", "loading"));
  else {
    fill(state, s.mode === "test" ? h("b", { class: "testing", title: "This installation is for tests" }, "TEST") : null, h("span", { class: "installation" }, s.installation), waits ? sign("wait", `${waits} for you`) : null, broken ? sign("bad", `${broken} broken`) : null,
      s.settled ? sign("ok", "settled") : sign("busy", "working"));
  }
  const away = !now.online && now.status;
  notice.hidden = !(lost || away);
  if (lost) {
    fill(notice, h("b", {}, "The core does not answer. "),
      now.status ? ["What you see is from ", when(now.core.at), ". Running programs are not affected. "] : null,
      h("code", {}, now.core.why?.text), " On the server: ", h("code", {}, "systemctl status kermanich-core"));
  } else if (away) fill(notice, h("b", {}, "No connection to the console. "), "Trying again. What you see is from ", when(now.core.at), ".");
  else if (now.online && !now.core.up) setTimeout(paint, 2600);
}

function finder() {
  if (document.querySelector("dialog")) return;
  const list = h("ul", { class: "found", role: "listbox" });
  let at = 0, found = [];
  const show = () => {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    found = [];
    for (const o of now.objects.values()) {
      const t = `${o.ns}/${label(o)}`.toLowerCase();
      if (words.every((w) => t.includes(w))) found.push(o);
      if (found.length > 400) break;
    }
    found.sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name));
    found = found.slice(0, 12);
    at = Math.min(at, Math.max(0, found.length - 1));
    fill(list, found.map((o, i) => h("li", { role: "option", "aria-selected": String(i === at), on: { click: () => open(o) } }, sign(look(o), null, true), h("b", {}, label(o)), h("span", { class: "dim" }, o.ns))),
      found.length ? null : h("li", { class: "dim" }, "Nothing has this name"));
  };
  const open = (o) => {
    d.close();
    location.hash = `#/object?${new URLSearchParams({ ns: o.ns, label: label(o) })}`;
  };
  const input = h("input", { type: "search", placeholder: "Name, kind or namespace", "aria-label": "Find an object", spellcheck: "false", on: {
    input: () => { at = 0; show(); },
    keydown: (e) => {
      if (e.key === "ArrowDown") at = Math.min(at + 1, found.length - 1);
      else if (e.key === "ArrowUp") at = Math.max(at - 1, 0);
      else if (e.key === "Enter" && found[at]) return open(found[at]);
      else return;
      e.preventDefault();
      show();
    },
  } });
  const d = dialog("Find", input, list);
  d.classList.add("finder");
  show();
  input.focus();
}
async function help() {
  if (document.querySelector("dialog")) return;
  const row = (k, t) => [h("dt", {}, k.split(" ").map((x) => h("kbd", {}, x))), h("dd", {}, t)];
  const who = h("p", {}, "…");
  const other = h("button", { hidden: true }, "Another computer");
  const d = dialog("Keys and session", h("dl", { class: "keys" }, row("/", "find an object"),
    NAV.map(([, t, k]) => row(`g ${k}`, t.toLowerCase())), row("j k", "down and up in a list"), row("Enter", "open"), row("Esc", "close, or leave a field"), row("?", "this window")),
    who, h("div", { class: "buttons" }, other, act("Sign out", async () => { await ask("logout").catch(() => {}); d.close(); signedOut(); })));
  const s = await ask("session").catch(() => null);
  if (s?.sso) {
    other.hidden = false;
    other.addEventListener("click", () => { d.close(); computer(s.token); });
  }
  if (s) fill(who, `You are ${s.person}. The audit log shows you as “${s.person} (${s.sso ? "sso" : "ui"})”. This session ends in ${Math.round(s.seconds / 360) / 10} h at the latest. `, rights());
}
function rights() {
  const l = roles();
  if (!l) return "";
  if (role("/") === "everything") return "You may do everything: there are no roles yet, or you are root.";
  return l.length ? `Your roles: ${l.map((r) => `${r.role} in ${r.namespace}`).join(", ")}.` : "You have no role, so you may only look.";
}
// Roles change rarely. The core asks again at every request, so an old answer only explains badly.
setInterval(() => { if (token() && now.online) learn(); }, 60000);
let g = 0;
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const field = e.target.closest?.("input, textarea, select, .xterm, dialog");
  if (field) {
    if (e.key === "Escape" && field.matches("input, textarea, select") && !field.closest("dialog")) field.blur();
    return;
  }
  if (g && Date.now() - g < 1500) {
    g = 0;
    const p = NAV.find((n) => n[2] === e.key);
    if (p) location.hash = `#/${p[0]}`;
    return;
  }
  if (e.key === "g") g = Date.now();
  else if (e.key === "/") { e.preventDefault(); finder(); } else if (e.key === "?") help();
  else page?.key?.(e);
});

function welcome(why, more, now) {
  page?.leave?.();
  page = null;
  document.querySelectorAll("dialog").forEach((d) => d.close());
  const provider = h("div");
  if (!more) offer(provider, now);
  const code = h("input", { placeholder: "Code", "aria-label": "Code from the command line", spellcheck: "false", autocomplete: "off" });
  fill(document.body, h("main", { class: "welcome" }, h("img", { src: "/icon.svg", alt: "", width: 44, height: 44 }), h("h1", {}, "Sign in to kermanich"),
    why ? h("p", { class: "fault" }, why) : null, more ?? null, provider,
    h("p", {}, "On the server, as root or as a member of the group ", h("code", {}, "kermanich"), ":"), h("pre", {}, "kermanich ui"),
    h("p", {}, "Open the link that it prints, or paste the code here. There is no password: the server knows who runs the command."),
    h("form", { on: { submit: (e) => { e.preventDefault(); enter(code.value.trim().replace(/^.*#login=/, "")); } } }, code, h("button", { class: "main" }, "Sign in"))));
  document.title = "Sign in – kermanich";
  if (!matchMedia("(pointer: coarse)").matches) code.focus();
}
async function enter(code) {
  try {
    await signIn(code);
    history.replaceState(null, "", "#/");
    start();
  } catch (e) { welcome(`${e.text}. ${e.fix ?? ""}`); }
}
async function start() {
  connect();
  // Asked first, so that no button is drawn as allowed and refused a moment later.
  await learn();
  go();
  try { fill(person, (await ask("session")).person); } catch { /* signed out, or offline: shown elsewhere */ }
}
onSignedOut(() => { disconnect(); welcome("Your session has ended"); });
listen((what) => { if (token() && page) { paint(); page.update?.(what); } });
window.addEventListener("hashchange", () => {
  forget();
  const code = location.hash.match(/^#login=(.+)$/);
  if (code) enter(code[1]);
  else go();
});
window.addEventListener("error", (e) => toast("Something went wrong in this page", e.message, true));
window.addEventListener("unhandledrejection", (e) => { if (e.reason?.name !== "AbortError") toast(e.reason?.text ?? "Something went wrong in this page", e.reason?.fix ?? e.reason?.message, true); });
const code = location.hash.match(/^#login=(.+)$/);
if (code) enter(code[1]);
else if (location.pathname === "/signin") {
  welcome(null, h("p", { class: "loading" }, "Signing in…"));
  back().then((r) => {
    if (!r) start();
    else if (r.waits) welcome(null, waits(r.waits));
    else welcome(r.why);
  });
} else if (token()) start();
else welcome(null, null, location.hash === "#signin");
