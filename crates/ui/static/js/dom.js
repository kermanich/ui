// Builds pages out of nodes and text. Nothing in this program turns text into markup.

/** h("a", {href, class, on: {click}}, "text", node, [nodes], null) */
export function h(tag, props, ...inside) {
  const el = tag === "svg" || svg.has(tag)
    ? document.createElementNS("http://www.w3.org/2000/svg", tag)
    : document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "on") for (const [e, f] of Object.entries(v)) el.addEventListener(e, f);
    else if (k === "style") for (const [s, x] of Object.entries(v)) el.style.setProperty(s, x);
    else if (k === "value") el.value = v;
    else if (k === "href" && !/^(#|\/|https:\/\/)/.test(v)) throw new Error("odd link");
    else el.setAttribute(k, v === true ? "" : v);
  }
  add(el, inside);
  return el;
}
const svg = new Set(["path", "line", "g", "circle", "polyline", "polygon", "rect"]);
function add(el, inside) {
  for (const x of inside.flat(9)) {
    if (x === null || x === undefined || x === false) continue;
    el.append(x instanceof Node ? x : clean(x));
  }
}
export function fill(el, ...inside) {
  el.replaceChildren();
  add(el, inside);
  return el;
}

// Control characters, marks that turn the direction of text, and invisible ones are shown, not obeyed.
const ODD = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;
export function clean(t) {
  return String(t).replace(ODD, (c) => `\\u{${c.codePointAt(0).toString(16)}}`);
}
const ANSI = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[@-Z\\-_])/g;
export function plain(t) {
  return clean(t.replace(ANSI, "").replace(/\r?\n$/, ""));
}

export function ago(ms, now = Date.now()) {
  if (!ms) return "never";
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 5) return "just now";
  if (s < 90) return `${s} s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}
const two = (n) => String(n).padStart(2, "0");
export function clock(ms, withMs) {
  const d = new Date(ms);
  const t = `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
  return withMs ? `${t}.${String(d.getMilliseconds()).padStart(3, "0")}` : t;
}
export function stamp(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${clock(ms)}`;
}
/** A moment to come, with its day when that is not today. */
export const at = (ms) => (new Date(ms).toDateString() === new Date().toDateString() ? clock(ms) : stamp(ms)).slice(0, -3);
/** A time that stays right while the page is open. */
export const when = (ms) => h("time", { "data-at": ms, title: ms ? stamp(ms) : "" }, ago(ms));
setInterval(() => {
  for (const t of document.querySelectorAll("time[data-at]")) t.textContent = ago(Number(t.dataset.at));
}, 5000);

export function bytes(n) {
  if (n === null || n === undefined) return "unknown";
  const u = ["B", "KiB", "MiB", "GiB", "TiB"];
  let i = 0;
  while (n >= 1024 && i < 4) [n, i] = [n / 1024, i + 1];
  return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)} ${u[i]}`;
}
export const cpus = (milli) => (milli >= 10000 ? `${Math.round(milli / 1000)} CPU` : milli >= 1000 ? `${(milli / 1000).toFixed(1)} CPU` : milli === 0 ? "under 1m CPU" : `${milli}m CPU`);
export const count = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
export const short = (id) => (id ?? "").slice(0, 8);

/** Names between backticks, as code. */
export const ticks = (t) => String(t ?? "").split("`").map((x, i, all) => (i % 2 && i < all.length - 1 ? h("code", {}, x) : i % 2 ? `\`${x}` : x));
/** A value in one line. */
export function flat(v) {
  if (v === null || v === undefined) return "nothing";
  if (typeof v === "string") return v;
  if (v.unknownUntil) return "not known yet";
  return JSON.stringify(v);
}
/** Plain data as indented text, close to how the files write it. */
export function yaml(v, pad = "") {
  if (v === null || v === undefined) return "null";
  if (Array.isArray(v)) {
    if (!v.length) return "[]";
    return v.map((x) => `\n${pad}- ${yaml(x, pad + "  ").replace(/^\n\s*/, "")}`).join("");
  }
  if (typeof v === "object") {
    const k = Object.keys(v);
    if (!k.length) return "{}";
    return k.map((n) => `\n${pad}${n}: ${yaml(v[n], pad + "  ")}`).join("");
  }
  if (typeof v === "string") {
    if (v.includes("\n")) return `|\n${v.replace(/\n$/, "").split("\n").map((l) => pad + l).join("\n")}`;
    return v === "" || /^[\s\d>|*&!%@`'"{}[\],#?:-]|: | #|^(true|false|null|yes|no)$/i.test(v) ? JSON.stringify(v) : v;
  }
  return String(v);
}

const SIGNS = {
  ok: ["●", "works"], bad: ["■", "broken"], busy: ["◐", "in progress"], wait: ["▲", "waits for a person"],
  off: ["○", "detached"],
};
/** A state as a shape, a colour and a word. */
export function sign(kind, word, quiet) {
  const [shape, usual] = SIGNS[kind];
  return h("span", { class: `sign ${kind}`, title: word ?? usual }, h("i", { "aria-hidden": "true" }, shape),
    h("span", { class: quiet ? "hidden" : null }, word ?? usual));
}
export function link(ns, label, tab, text) {
  return h("a", { href: to(ns, label, tab), class: "label" }, text ?? label);
}
export function to(ns, label, tab) {
  const q = new URLSearchParams({ ns, label });
  if (tab) q.set("tab", tab);
  return `#/object?${q}`;
}
export function fault(f, again) {
  return h("div", { class: "fault", role: "alert" }, h("b", {}, f.text),
    f.fix ? h("pre", {}, f.fix) : null, again ? h("button", { on: { click: again } }, "Try again") : null);
}
export const empty = (text, ...more) => h("p", { class: "empty" }, text, ...more);
export const loading = (text = "Loading…") => h("p", { class: "empty loading" }, text);
/** A button that shows its work and what came of it. */
export function act(text, work, props = {}) {
  const b = h("button", {
    ...props, on: {
      click: async () => {
        b.disabled = true;
        b.classList.add("working");
        try { await work(); } catch (e) { toast(e.text ?? e.message, e.fix, true); }
        b.disabled = false;
        b.classList.remove("working");
      },
    },
  }, text);
  return b;
}
const toasts = h("div", { class: "toasts", role: "status", "aria-live": "polite" });
export function toast(text, more, bad) {
  const t = h("div", { class: bad ? "toast bad" : "toast" }, h("b", {}, ticks(text)), more ? h("div", {}, ticks(more)) : null,
    h("button", { class: "quiet", "aria-label": "Close", on: { click: () => t.remove() } }, "×"));
  t.at = Date.now();
  if (!toasts.isConnected) document.body.append(toasts);
  toasts.append(t);
  while (toasts.children.length > 4) toasts.firstChild.remove();
  setTimeout(() => t.remove(), bad ? 30000 : 8000);
}
/** Messages of the page before this one. One that came together with the change of the page stays. */
export const forget = () => { for (const t of [...toasts.children]) if (Date.now() - t.at > 1500) t.remove(); };
/** A modal window. Escape and a click beside it only ever mean no. */
export function dialog(title, ...inside) {
  const d = h("dialog", { "aria-label": title, on: {
    close: () => d.remove(), click: (e) => { if (e.target === d) d.close(); } } },
    h("div", { class: "inside" }, h("header", {}, h("h2", {}, title),
      h("button", { class: "quiet", "aria-label": "Close", on: { click: () => d.close() } }, "×")), ...inside));
  document.body.append(d);
  d.showModal();
  return d;
}
